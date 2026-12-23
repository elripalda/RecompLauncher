#!/usr/bin/env node
// Plays the test games inside the test launcher on a simulator, the way a player would: get a game,
// play it, leave it, come back. Says what worked and leaves pictures and logs.
//
//   node tools/ios-games/test.cjs --built <build.sh's folder> --out <folder for the results> [--device "iPhone 17"] [--games <folder of real games>]
//
// What it can't tell: whether a real iPhone takes the signature. A simulator runs what a phone
// wouldn't, so here only the signing's own steps are checked.
'use strict';

const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const devices = require('../ios-sim/devices.cjs');
const { certificate: makeCertificate } = require('./cert.cjs');

const arg = (name, or = '') => { const at = process.argv.indexOf('--' + name); return at >= 0 ? process.argv[at + 1] || '' : or; };
const built = path.resolve(arg('built'));
const out = path.resolve(arg('out'));
fs.mkdirSync(out, { recursive: true });
const APP = 'com.recomplauncher.test';

const lines = [];
const say = (s) => { const t = `${new Date().toISOString().slice(11, 19)} ${s}`; console.log(t); lines.push(t); fs.writeFileSync(path.join(out, 'result.txt'), lines.join('\n') + '\n'); };
let bad = 0;
const check = (ok, what, more = '') => { if (!ok) bad++; say(`${ok ? 'OK     ' : 'NOT OK '} ${what}${more !== '' && !ok ? `  (${typeof more === 'string' ? more : JSON.stringify(more)})` : ''}`); return ok; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sim = (args, o = {}) => {
  const r = spawnSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: o.timeout || 120000, env: { ...process.env, ...(o.env || {}) } });
  if (r.status !== 0 && !o.mayFail) throw new Error(`simctl ${args.join(' ')}: ${r.status} ${r.stderr || r.error || ''}`);
  return (r.stdout || '').trim();
};
async function until(what, secs, look) {
  const end = Date.now() + secs * 1000;
  for (;;) {
    let v;
    try { v = look(); } catch (_) { v = null; }
    if (v) return v;
    if (Date.now() > end) { say(`        waited ${secs} s for ${what}`); return null; }
    await wait(300);
  }
}
const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch (_) { return ''; } };

let udid = '', home = '', shots = 0;
const docs = (...p) => path.join(home, 'Documents', ...p);
const gameHome = (game, ...p) => docs('Data', 'Application', game, ...p);
const said = (game) => read(gameHome(game, 'Documents', 'said.txt'));
const shot = (name) => sim(['io', udid, 'screenshot', '--type=png', path.join(out, `${String(++shots).padStart(2, '0')}-${name}.png`)], { mayFail: true, timeout: 60000 });
const pid = () => { const m = /^(\d+)\s+\S+\s+UIKitApplication:com\.recomplauncher\.test\b/m.exec(sim(['spawn', udid, 'launchctl', 'list'], { mayFail: true })); return m ? Number(m[1]) : 0; };
const hostPid = () => Number((/^(\d+) /.exec(read(docs('host-ready.txt'))) || [])[1] || 0);

// A launcher counts what it's asked from one, each time it starts.
let asked = 0, asks = 0;
function askFrom(host) {
  if (host !== asks) asked = 0;
  asks = host;
}
async function launcherUp(secs = 90) {
  // One that iOS stopped as it started isn't waited for all that time.
  let gone = 0;
  const p = await until('the launcher to be up', secs, () => {
    const now = pid();
    gone = now ? 0 : gone + 1;
    return gone > 60 ? -1 : now && now === hostPid() ? now : 0;
  });
  askFrom(p);
  return p > 0 ? p : 0;
}
async function start() {
  sim(['launch', udid, APP], { mayFail: true, timeout: 240000 });
}
// After something that went wrong: the launcher, whatever is on the screen now, so that what comes
// next is still tested.
async function recover() {
  const now = pid();
  // It can be back by itself: iOS opens an app again that closed as it started.
  if (now && now === hostPid()) return askFrom(now);
  sim(['terminate', udid, APP], { mayFail: true });
  await start();
  await launcherUp();
}
async function ask(cmd, args = {}, secs = 90) {
  const n = ++asked;
  const file = docs(`ask-${n}.json`);
  // One from the launcher's last time open isn't this one's.
  fs.rmSync(docs(`answer-${n}.json`), { force: true });
  fs.writeFileSync(file + '.new', JSON.stringify({ cmd, args }));
  fs.renameSync(file + '.new', file);
  const text = await until(`an answer to ${cmd}`, secs, () => read(docs(`answer-${n}.json`)));
  const a = text ? JSON.parse(text) : { answer: null, error: 'no answer', steps: [] };
  say(`        ${cmd} -> ${JSON.stringify({ ...a, steps: a.steps.length }).slice(0, 600)}`);
  return a;
}
// Play, and the wait until the game itself has written that it's drawn something.
async function play(game, args = {}, secs = 90) {
  await recover();
  const before = said(game).length, was = pid(), t = Date.now();
  await ask('launch', { game, name: game, back: 'Back To RecompLauncher', ...args });
  const drew = await until(`${game} to draw`, secs, () => said(game).slice(before).includes('drew'));
  const now = pid();
  return { drew: !!drew, changed: !!now && now !== was, ms: Date.now() - t, text: said(game).slice(before) };
}
const tell = (game, what) => fs.writeFileSync(gameHome(game, 'Documents', 'do.txt'), what);
const session = () => { const f = path.join(home, 'Library', 'rl-session.plist'); return fs.existsSync(f) ? JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', f], { encoding: 'utf8' })) : null; };

// What Get leaves for the games part: the .ipa's insides, in the launcher's own folders.
function unpacked(from, game) {
  const to = path.join(home, 'Library', 'Caches', 'get', `${game}-${Date.now()}`);
  fs.mkdirSync(to, { recursive: true });
  execFileSync('cp', ['-R', path.join(from, 'Payload'), to]);
  return to;
}

const certificate = (name, team, pass) => makeCertificate(path.join(out, 'work'), name, team, pass);

async function main() {
  const types = devices.offered(JSON.parse(sim(['list', 'runtimes', '--json'])), JSON.parse(sim(['list', 'devicetypes', '--json'])), devices.readSize);
  const type = types.find((t) => t.name === arg('device')) || devices.pick(types)[0];
  say(`${type.name}, iOS ${type.os}`);
  udid = sim(['create', 'games', type.id, type.runtime]).split('\n').pop();
  sim(['boot', udid], { timeout: 300000 });
  sim(['bootstatus', udid, '-b'], { timeout: 900000 });
  // iOS asks the player before a link opens an app, and there's no hand here to say yes: the
  // question would stay on top of every game after it.
  sim(['spawn', udid, 'defaults', 'write', 'com.apple.launchservices.schemeapproval', 'com.apple.CoreSimulator.CoreSimulatorBridge-->recomplauncher', APP], { mayFail: true });
  const all = path.join(out, 'log-all.txt');
  const log = fs.openSync(all, 'w');
  const stream = spawn('xcrun', ['simctl', 'spawn', udid, 'log', 'stream', '--level', 'info', '--style', 'compact', '--predicate', 'process == "Host" OR (process == "SpringBoard" AND eventMessage CONTAINS "com.recomplauncher.test") OR eventMessage CONTAINS "Host.app" OR process == "lsd"'], { stdio: ['ignore', log, log] });
  try {
    sim(['install', udid, path.join(built, 'Host.app')], { timeout: 300000 });
    home = sim(['get_app_container', udid, APP, 'data']);
    // Nobody here can answer when iOS asks whether screenshots may go to the photos.
    sim(['privacy', udid, 'grant', 'photos-add', APP], { mayFail: true });
    fs.mkdirSync(docs(), { recursive: true });
    await start();
    if (!check(await launcherUp(300), 'the launcher starts with the games part in it', read(docs('host-ready.txt')))) return;
    check(/loaded=1/.test(read(docs('host-ready.txt'))), 'its games part loads', read(docs('host-ready.txt')));
    shot('launcher');

    // ---- The certificate
    const pass = 'p+q/ r&s=ü';
    const cert = certificate('one', 'TEAM123456', pass);
    let a = await ask('status', { last: true });
    check(a.answer && a.answer.certificate === false, 'a new launcher says it has no certificate', a);
    a = await ask('install', { game: 'older', name: 'Older', dir: unpacked(path.join(built, 'older'), 'older') });
    check(a.error === 'no-certificate', 'Get without one says so', a);
    a = await ask('keep', { cert, password: 'wrong' });
    check(a.answer && a.answer.why === 'password', 'a wrong password is told apart', a);
    a = await ask('keep', { cert: 'bm90IGEgY2VydGlmaWNhdGU=', password: pass });
    check(a.answer && a.answer.ok === false, "something that isn't a certificate is refused", a);
    // As a link brings it: the + of its base64 read as a space.
    a = await ask('keep', { cert: cert.replace(/\+/g, ' '), password: pass });
    check(a.answer && a.answer.ok === true, 'the right one is kept and signs', a);
    a = await ask('status');
    check(a.answer && a.answer.certificate === true && a.answer.until > Date.now() / 1000, 'the launcher says it has one, and until when', a);
    const own = read(path.join(home, 'Library', 'Preferences', `${APP}.plist`));
    check(!own.includes(pass), "the password isn't in the launcher's settings");

    // ---- Get
    for (const [game, name] of [['older', 'An Older Game'], ['newer', 'A Newer Game'], ['turned', 'A Landscape Game'], ['broken', 'A Broken Game']]) {
      const from = unpacked(path.join(built, game), game);
      a = await ask('install', { game, name, dir: from }, 180);
      check(a.answer && a.answer.bundle === `test.${game}` && a.answer.version === '1.2.3' && a.answer.size > 1000, `Get: ${game}`, a);
      check(!fs.existsSync(docs('Applications', `${game}.app`, 'PlugIns')) && fs.existsSync(docs('Applications', `${game}.app`, 'LCAppInfo.plist')), `${game} is in its place, without its widgets`);
    }
    a = await ask('install', { game: 'future', name: 'Future', dir: unpacked(path.join(built, 'future'), 'future') });
    check(/^old-ios 99/.test(a.error || ''), 'a game for a later iOS is refused with the version it needs', a);
    a = await ask('install', { game: '../out', name: 'x', dir: '/tmp' });
    check(!!a.error, "a game's id can't point outside its folder", a);
    a = await ask('list');
    check(a.answer && a.answer.games.length === 4, 'the list has the four', a);

    // ---- Play
    fs.writeFileSync(gameHome('older', 'Documents', 'game.rom'), 'a file the player added');
    await menuOver('newer', 'pad');
    await menuOver('turned', 'stick');

    return await reopenings();
    let p = await play('older');
    check(p.text.includes('start 2\n'), "a game's settings are there the next time", p.text);
    // ---- Away and back: the button to the launcher
    sim(['launch', udid, 'com.apple.Preferences'], { mayFail: true });
    await until('the game to go to the background', 30, () => said('older').trim().endsWith('away'));
    await wait(1500);
    let s = session();
    check(s && s.state === 'away', 'a game left with the Home button is known as left', s);
    const same = pid();
    await start();
    await until('the game to come back', 30, () => said('older').trim().endsWith('active'));
    await wait(1600);
    shot('older-came-back-with-button');
    check(pid() === same, "the launcher's icon brings back the same game");
    // ---- A link to the launcher while a game is on
    sim(['openurl', udid, 'recomplauncher://install/some-game?x=1'], { mayFail: true });
    await wait(2500);
    shot('older-link');
    check(read(path.join(home, 'Library', 'rl-link.txt')) === 'recomplauncher://install/some-game?x=1', "a launcher link during a game is kept for the launcher", read(path.join(home, 'Library', 'rl-link.txt')));
    check(!said('older').includes('recomplauncher://install'), "and the game doesn't get it");
    // ---- Back to the launcher
    await back('older', 'the button opens the launcher again');
    shot('launcher-again');
    a = await ask('status', { last: true });
    check(a.answer && a.answer.last && a.answer.last.game === 'older' && a.answer.last.state === 'quit' && a.answer.last.played >= 1, 'and it knows what was played, for how long, and that it ended well', a);
    check(a.answer && a.answer.link === 'recomplauncher://install/some-game?x=1', 'and has the link', a);
    a = await ask('status', { last: true });
    check(a.answer && !a.answer.last && !a.answer.link, 'told once', a);

    // ---- Games that end by themselves
    for (const [what, state] of [['exit', 'quit'], ['crash', 'on'], ['throw', 'on']]) {
      p = await play('newer');
      check(p.drew, `newer starts, to ${what}`, p.text);
      tell('newer', what);
      await until('the game to end', 30, () => !pid());
      await start();
      check(await launcherUp(), `after a game's ${what} the icon opens the launcher`);
      a = await ask('status', { last: true });
      check(a.answer && a.answer.last && a.answer.last.state === state, `its ${what} is known (${state})`, a);
      if (what === 'throw') check(/thrown by the test game/.test((a.answer && a.answer.last && a.answer.last.error) || ''), 'with what it said', a);
    }
    // ---- Closed from the app switcher
    p = await play('newer');
    sim(['terminate', udid, APP], { mayFail: true });
    await wait(800);
    await start();
    check(await launcherUp(), 'after closing a game the icon opens the launcher');
    a = await ask('status', { last: true });
    check(a.answer && a.answer.last && a.answer.last.game === 'newer', 'and it knows which was on', a);

    // ---- One that can't start
    await ask('launch', { game: 'broken', name: 'Broken', back: 'Back' });
    await wait(1500);
    check(await launcherUp(), "a game that can't start gives the launcher back by itself");
    a = await ask('status', { last: true });
    check(a.answer && a.answer.last && a.answer.last.state === 'none' && /Part/.test(a.answer.last.error || ''), 'and it says why', a);

    // ---- A new version, then a renewed certificate
    fs.writeFileSync(docs('Applications', 'older.app', 'old-version.txt'), 'x');
    a = await ask('install', { game: 'older', name: 'An Older Game', dir: unpacked(path.join(built, 'older'), 'older') }, 180);
    check(a.answer && !fs.existsSync(docs('Applications', 'older.app', 'old-version.txt')), 'a new version replaces the old one', a);
    check(read(gameHome('older', 'Documents', 'game.rom')) === 'a file the player added', "and the player's files stay");
    const two = certificate('two', 'TEAM123456', 'second');
    a = await ask('keep', { cert: two, password: 'second' });
    check(a.answer && a.answer.ok, 'a renewed certificate takes the place of the first', a);
    p = await play('older');
    check(p.drew && p.text.includes('start 4\n') === false, 'and a game signed with the first still starts', p.text);
    await back('older', 'and gives the launcher back');

    // ---- Real games, when there are some
    const real = arg('games');
    if (real) await realGames(path.resolve(real));

    // ---- Remove
    a = await ask('remove', { game: 'older' });
    check(a.answer && a.answer.left === true && !fs.existsSync(docs('Applications', 'older.app')) && fs.existsSync(gameHome('older', 'Documents', 'game.rom')), 'Uninstall leaves the saves', a);
    a = await ask('remove', { game: 'newer', data: true });
    check(a.answer && a.answer.left === false && !fs.existsSync(gameHome('newer')), 'or takes them too when asked', a);
    a = await ask('launch', { game: 'older' });
    check(a.error === 'no-app', "a game that's gone doesn't start", a);
  } finally {
    stream.kill();
    fs.closeSync(log);
    // The whole log is far too long to read: what it says about starts, ends and errors is.
    const lines = fs.readFileSync(all, 'utf8');
    fs.writeFileSync(path.join(out, 'log.txt'), lines.split('\n').filter((l) => /\[(RL|LC\w*)\]| [EF] +Host\[|FrontBoard:Process\]|SpringBoard:Workspace\]|request to open/.test(l)).join('\n'));
    fs.writeFileSync(all + '.gz', zlib.gzipSync(lines));
    fs.rmSync(all);
    const reports = path.join(os.homedir(), 'Library', 'Logs', 'DiagnosticReports');
    try {
      for (const f of fs.readdirSync(reports)) if (/^Host/.test(f)) { fs.mkdirSync(path.join(out, 'crashes'), { recursive: true }); fs.copyFileSync(path.join(reports, f), path.join(out, 'crashes', f)); }
    } catch (_) { /* none */ }
    sim(['shutdown', udid], { mayFail: true });
    sim(['delete', udid], { mayFail: true });
  }
}

async function play1(game) {
  const p = await play(game, { hint: 'To go back, tap the RecompLauncher icon again.' });
  const ran = check(p.drew && p.changed, `Play: ${game} starts as itself (${p.ms} ms)`, p.text || 'nothing was written');
  await wait(1200);
  shot(`${game}-playing`);
  if (!ran) return false;
  const t = p.text;
  check(t.includes(`bundle test.${game}\n`), 'it sees its own name', t);
  check(t.includes(`/Documents/Data/Application/${game}\n`), 'its own home folder', t);
  check(t.includes(`resource words of ${game}\n`), 'its own files', t);
  check(t.includes('part Part.framework\n'), 'its own library', t);
  check(t.includes('covered 1\n'), 'the launch screen is still over its first frame', t);
  check(t.includes('start 1\n'), 'and its own settings', t);
  if (game === 'older') check(t.includes('file a file the player added\n'), 'and the file the player added', t);
  if (game === 'turned') check(/drew \{\{0, 0\}, \{(\d+(?:\.\d+)?), (\d+(?:\.\d+)?)\}\}/.test(t) && Number(RegExp.$1) > Number(RegExp.$2), 'and is turned on its side', t);
  await wait(2000);
  shot(`${game}-hint`);
  return true;
}
// The menu a controller opens over a game, and its screenshots. `turned` hears from iOS as an app,
// `newer` as a scene.
const MENU = { padHint: 'Hold View for a menu.', resume: 'Resume', shot: 'Take a Screenshot', quit: 'Quit Game', select: 'Select', game: 'Back to Game', playing: 'Playing for {time} · {total} total', hours: '{h} h {m} min', minutes: '{m} min', saved: 'Saved to Photos', refused: 'Not saved' };
const photos = () => {
  const dir = path.join(os.homedir(), 'Library', 'Developer', 'CoreSimulator', 'Devices', udid, 'data', 'Media', 'DCIM', '100APPLE');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).map((f) => path.join(dir, f)) : [];
};
// The middle colour of a picture, [red, green, blue].
function colorOf(file) {
  const small = path.join(out, 'color.bmp');
  execFileSync('sips', ['-s', 'format', 'bmp', '-z', '1', '1', file, '--out', small], { stdio: 'ignore' });
  const b = fs.readFileSync(small), at = b.readUInt32LE(10);
  fs.rmSync(small);
  return [b[at + 2], b[at + 1], b[at]];
}
async function menuOver(game, hand) {
  const p = await play(game, { menu: MENU, total: 5400 });
  if (!check(p.drew, `${game} starts, for its menu`, p.text)) return;
  let from = 0;
  const heard = () => said(game).slice(from);
  const make = async (...all) => {
    for (const what of all) {
      const at = said(game).length;
      tell(game, what);
      await until(`${game} to do ${what}`, 10, () => said(game).slice(at).includes(`do ${what}`));
      await wait(250);
    }
  };
  await make(hand);
  await until('a controller', 20, () => /pad view/.test(heard()));
  check(/pad view:1/.test(heard()), 'a controller is there', heard());
  await wait(1000);
  await make('tap a', 'tap b', 'tap down');
  check(/saw a 1\n/.test(heard()) && /told b 1\n/.test(heard()) && /saw down 1\n/.test(heard()), 'the game feels it both ways', heard());
  const lit = async () => {
    await make('lit');
    return said(game).match(/^lit \w+/gm).pop().slice(4);
  };
  const longest = async () => {
    await make('wait');
    return said(game).match(/waited \d+ ms/g).pop();
  };
  await longest();
  await wait(1100);
  say(`        ${game} by itself: ${await longest()} for a frame`);
  from = said(game).length;
  // Where the game's time goes meanwhile, for when it's long.
  const watch = spawn('sudo', ['sample', String(pid()), '3', '1', '-mayDie', '-file', path.join(out, `${game}-menu-opens.txt`)], { stdio: 'ignore' });
  await wait(500);
  await make('hold view');
  await wait(2500);
  say(`        ${game} as its menu opens: ${await longest()} for a frame`);
  watch.kill();
  shot(`${game}-menu`);
  check(heard().includes('paused\n'), 'holding View opens the menu, and the game is paused', heard());
  await make('free view', 'tap down');
  shot(`${game}-menu-second`);
  await wait(1500);
  check(await lit() === '1', `one press down on the ${hand} moves one down, and stays there`, await lit());
  await make('hold up');
  await wait(1200);
  const held = await lit();
  await wait(600);
  check(await lit() !== held, 'held, it goes on through them', held);
  await make('free up');
  await wait(300);
  const rests = await lit();
  await wait(1500);
  check(await lit() === rests, 'until it is let go', { rests, now: await lit() });
  await make('tap b');
  await wait(600);
  check(heard().includes('active\n'), 'B closes it, and the game goes on', heard());
  check(!/told b 1|saw a 1|saw down 1/.test(heard()), 'the game felt none of that', heard());
  shot(`${game}-menu-closed`);
  from = said(game).length;
  await make('tap a', 'tap b');
  check(/saw a 1\n/.test(heard()) && /told b 1\n/.test(heard()), 'and has the controller again', heard());
  const before = photos().length;
  await make('hold view', 'hold rb', 'free rb', 'free view');
  const kept = await until('the screenshot', 20, () => (photos().length > before ? photos().pop() : ''));
  if (check(!!kept, 'View and RB take a screenshot, to the photos')) {
    const [r, g, b] = colorOf(kept);
    fs.copyFileSync(kept, path.join(out, `${game}-its-screenshot.png`));
    check(r > 200 && g > 90 && b < 110, 'with the game in it', [r, g, b]);
  }
  shot(`${game}-screenshot-said`);
  from = said(game).length;
  await longest();
  await make('hold view');
  await wait(1100);
  say(`        ${game} as its menu opens again: ${await longest()} for a frame`);
  await make('free view', 'tap down', 'tap down', 'tap a');
  check(await launcherUp(45), 'Quit Game opens the launcher', heard());
  check(heard().includes('away\n'), 'and the game was told, so it could save', heard());
  const a = await ask('status', { last: true });
  check(a.answer && a.answer.last && a.answer.last.state === 'quit', `${game} ended well`, a);
}
// Try-out: how long the app has to stay after iOS' first answer for the next one to be opened, and how
// often it has to ask.
async function reopenings() {
  for (const [stay, tries, rounds] of [[0, 2, 25], [5, 2, 25], [10, 2, 12], [20, 2, 12], [40, 2, 12], [5, 3, 25], [20, 3, 12], [80, 3, 8]]) {
    fs.writeFileSync(path.join(home, 'Library', 'rl-try.txt'), `${stay} ${tries}`);
    let noGame = 0, noLauncher = 0;
    for (let i = 0; i < rounds; i++) {
      const p = await play('older', {}, 20);
      if (!p.drew) { noGame++; say(`        no game: ${JSON.stringify(p)}`); await recover(); continue; }
      const was = pid();
      tell('older', 'back');
      if (await until('the launcher', 12, () => { const now = pid(); return now && now !== was && now === hostPid(); })) { askFrom(hostPid()); continue; }
      noLauncher++;
      say(`        no launcher, there is ${pid()}, there was ${was}`);
      await recover();
    }
    say(`REOPEN stay ${stay} ms, ${tries} asks, ${rounds} rounds: ${noGame} without a game, ${noLauncher} without the launcher`);
  }
}
// Back with the button, and when that doesn't work, the hard way: what comes after is still tested.
async function back(game, what) {
  tell(game, 'back');
  if (check(await launcherUp(45), what, said(game).split('\n').slice(-6).join(' | '))) return;
  shot(`${game}-not-back`);
  await recover();
}
async function back1(game) {
  await back(game, `back to the launcher from ${game}`);
  const a = await ask('status', { last: true });
  check(a.answer && a.answer.last && a.answer.last.state === 'quit', `${game} ended well`, a);
}

// Games from the Catalog (real.sh), a folder with its Payload for each: what a player would get.
async function realGames(dir) {
  // The heavy ones last: a Mac without an iPhone's graphics needs minutes for them, and is slow for a
  // while after.
  const size = (game) => fs.statSync(path.join(dir, `${game}.ipa`)).size;
  for (const game of fs.readdirSync(dir).filter((g) => fs.existsSync(path.join(dir, g, 'Payload'))).sort((a, b) => size(a) - size(b))) {
    let a = await ask('install', { game, name: game, dir: unpacked(path.join(dir, game), game) }, 600);
    if (!check(!!a.answer, `Get: ${game}`, a)) continue;
    const was = pid();
    await ask('launch', { game, name: game, back: 'Back To RecompLauncher' });
    await until(`${game} to take over`, 60, () => { const p = pid(); return p && p !== was; });
    await wait(9000);
    shot(`real-${game}`);
    await wait(9000);
    shot(`real-${game}-later`);
    const s = session();
    const up = pid();
    const ran = up && up !== was && up !== hostPid() && s && s.state === 'on';
    // Some games can't run on a simulator at all: a Mac's stand-in for the iPhone's graphics doesn't
    // do everything. Those aren't the launcher's to answer for.
    if (ran || !(await alone(dir, game))) check(ran, `${game} runs and stays up`, { pid: up, was, session: s, launcher: hostPid() });
    else say(`-        ${game} closes, and it does as an app of its own too`);
    // It says how long it's been played every 15 seconds. One that stopped saying so stands still: the
    // picture of it as an app of its own tells whether that's the launcher's doing.
    if (ran && Date.now() / 1000 - s.last > 17) {
      say(`-        ${game} stands still, see its picture as an app of its own`);
      await alone(dir, game);
    }
    await recover();
    a = await ask('status', { last: true });
    say(`        ${game}: files ${fs.existsSync(gameHome(game, 'Documents')) ? fs.readdirSync(gameHome(game, 'Documents')).slice(0, 20).join(', ') : 'none'}`);
  }
}

// The same game as an app of its own on this simulator, without the launcher: does it close there too?
async function alone(dir, game) {
  const from = fs.readdirSync(path.join(dir, game, 'Payload')).find((f) => f.endsWith('.app'));
  const to = path.join(home, 'Library', 'Caches', 'alone', `${game}.app`);
  const id = `test.alone.${game}`;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  execFileSync('cp', ['-R', path.join(dir, game, 'Payload', from), to]);
  try {
    execFileSync('bash', [path.join(__dirname, 'alone.sh'), to, id], { stdio: 'pipe', timeout: 240000 });
    sim(['install', udid, to], { timeout: 240000 });
    sim(['launch', udid, id], { timeout: 120000 });
    await wait(18000);
    shot(`alone-${game}`);
    const closed = !sim(['spawn', udid, 'launchctl', 'list'], { mayFail: true }).includes(`UIKitApplication:${id}`);
    sim(['terminate', udid, id], { mayFail: true });
    sim(['uninstall', udid, id], { mayFail: true });
    return closed;
  } catch (e) {
    say(`        ${game} as an app of its own: ${String(e.stderr || e.message || e).slice(0, 300)}`);
    return false;
  }
}

main().catch((e) => { bad++; say(`stopped: ${e.stack || e}`); }).then(() => {
  say(bad ? `${bad} NOT OK` : 'all OK');
  process.exit(bad ? 1 : 0);
});
