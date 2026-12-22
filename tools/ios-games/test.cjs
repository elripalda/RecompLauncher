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
const { compareVersions } = require('../ios-sim/devices.cjs');

const arg = (name, or = '') => { const at = process.argv.indexOf('--' + name); return at >= 0 ? process.argv[at + 1] || '' : or; };
const built = path.resolve(arg('built'));
const out = path.resolve(arg('out'));
fs.mkdirSync(out, { recursive: true });
const APP = 'com.recomplauncher.test';

const lines = [];
const say = (s) => { const t = `${new Date().toISOString().slice(11, 19)} ${s}`; console.log(t); lines.push(t); };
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

let asked = 0;
async function launcherUp(secs = 90) {
  const p = await until('the launcher to be up', secs, () => { const h = hostPid(); return h && h === pid() ? h : 0; });
  asked = 0;
  return p;
}
async function start() {
  sim(['launch', udid, APP], { mayFail: true, timeout: 240000 });
}
async function ask(cmd, args = {}, secs = 90) {
  const n = ++asked;
  const file = docs(`ask-${n}.json`);
  fs.writeFileSync(file + '.new', JSON.stringify({ cmd, args }));
  fs.renameSync(file + '.new', file);
  const text = await until(`an answer to ${cmd}`, secs, () => read(docs(`answer-${n}.json`)));
  const a = text ? JSON.parse(text) : { answer: null, error: 'no answer', steps: [] };
  say(`        ${cmd} -> ${JSON.stringify({ ...a, steps: a.steps.length }).slice(0, 600)}`);
  return a;
}
// Play, and the wait until the game itself has written that it's drawn something.
async function play(game, args = {}, secs = 90) {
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

function certificate(name, team, pass) {
  const at = path.join(out, 'work'); fs.mkdirSync(at, { recursive: true });
  const f = (e) => path.join(at, `${name}.${e}`);
  const ssl = '/usr/bin/openssl';
  execFileSync(ssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('key'), '-out', f('pem'), '-days', '300', '-subj', `/CN=Apple Development: Test (${team})/OU=${team}/O=Test/C=US`], { stdio: 'pipe' });
  execFileSync(ssl, ['pkcs12', '-export', '-in', f('pem'), '-inkey', f('key'), '-out', f('p12'), '-passout', `pass:${pass}`], { stdio: 'pipe' });
  return fs.readFileSync(f('p12')).toString('base64');
}

async function main() {
  const types = JSON.parse(sim(['list', 'devicetypes', '--json'])).devicetypes;
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version'], { encoding: 'utf8' }).trim();
  const runtimes = JSON.parse(sim(['list', 'runtimes', '--json'])).runtimes.filter((r) => r.isAvailable && /iOS/.test(r.name));
  const runtime = runtimes.sort((a, b) => compareVersions(b.version, a.version)).find((r) => compareVersions(r.version, sdk) <= 0) || runtimes[0];
  const can = new Set((runtime.supportedDeviceTypes || []).map((t) => t.identifier));
  const phones = types.filter((t) => (!can.size || can.has(t.identifier)) && /^iPhone \d+$/.test(t.name)).sort((a, b) => Number(b.name.slice(7)) - Number(a.name.slice(7)));
  const type = types.find((t) => t.name === arg('device')) || phones[0];
  say(`${type.name}, ${runtime.name} ${runtime.version} (SDK ${sdk})`);
  udid = sim(['create', 'games', type.identifier, runtime.identifier]);
  sim(['boot', udid], { timeout: 300000 });
  sim(['bootstatus', udid, '-b'], { timeout: 900000 });
  const log = fs.openSync(path.join(out, 'log.txt'), 'w');
  const stream = spawn('xcrun', ['simctl', 'spawn', udid, 'log', 'stream', '--level', 'info', '--style', 'compact', '--predicate', 'process == "Host" OR (process == "SpringBoard" AND eventMessage CONTAINS "com.recomplauncher.test") OR eventMessage CONTAINS "Host.app"'], { stdio: ['ignore', log, log] });
  try {
    sim(['install', udid, path.join(built, 'Host.app')], { timeout: 300000 });
    home = sim(['get_app_container', udid, APP, 'data']);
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
    for (const game of ['older', 'newer', 'turned']) {
      await play1(game);
      await back1(game);
    }

    // ---- A second start keeps the game's own settings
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
    tell('older', 'back');
    check(await launcherUp(), 'the button opens the launcher again');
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
    tell('older', 'back');
    await launcherUp();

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
  check(p.drew && p.changed, `Play: ${game} starts as itself (${p.ms} ms)`, p.text || 'nothing was written');
  await wait(1200);
  shot(`${game}-playing`);
  const t = p.text;
  check(t.includes(`bundle test.${game}\n`), 'it sees its own name', t);
  check(t.includes(`/Documents/Data/Application/${game}\n`), 'its own home folder', t);
  check(t.includes(`resource words of ${game}\n`), 'its own files', t);
  check(t.includes('part Part.framework\n'), 'its own library', t);
  check(t.includes('start 1\n'), 'and its own settings', t);
  if (game === 'older') check(t.includes('file a file the player added\n'), 'and the file the player added', t);
  if (game === 'turned') check(/drew \{\{0, 0\}, \{(\d+(?:\.\d+)?), (\d+(?:\.\d+)?)\}\}/.test(t) && Number(RegExp.$1) > Number(RegExp.$2), 'and is turned on its side', t);
  await wait(3200);
  shot(`${game}-hint`);
}
async function back1(game) {
  tell(game, 'back');
  check(await launcherUp(), `back to the launcher from ${game}`);
  const a = await ask('status', { last: true });
  check(a.answer && a.answer.last && a.answer.last.state === 'quit', `${game} ended well`, a);
}

// Folders with a real game's Payload in each, made for the simulator (real.sh).
async function realGames(dir) {
  for (const game of fs.readdirSync(dir)) {
    if (!fs.existsSync(path.join(dir, game, 'Payload'))) continue;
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
    check(up && up !== was && s && s.state === 'on', `${game} runs and stays up`, { pid: up, was, session: s, launcher: hostPid() });
    if (up && up !== hostPid()) { sim(['terminate', udid, APP], { mayFail: true }); await wait(800); }
    await start();
    await launcherUp();
    a = await ask('status', { last: true });
    say(`        ${game}: files ${fs.existsSync(gameHome(game, 'Documents')) ? fs.readdirSync(gameHome(game, 'Documents')).slice(0, 20).join(', ') : 'none'}`);
  }
}

main().catch((e) => { bad++; say(`stopped: ${e.stack || e}`); }).then(() => {
  say(bad ? `${bad} NOT OK` : 'all OK');
  fs.writeFileSync(path.join(out, 'result.txt'), lines.join('\n') + '\n');
  process.exit(bad ? 1 : 0);
});
