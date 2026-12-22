#!/usr/bin/env node
// Gets, plays and uninstalls real games in the iPhone app on a simulator, the way a player does:
// through its own first-time setup, a game's page, Get and Play.
//
//   node tools/ios-sim/play.cjs --app <RecompLauncher.app built for the simulator> --out <folder>
//       --games "dusklight,techmino"
//
// The certificate that signs the games is made up for the test (tools/ios-games/cert.cjs) and comes in
// the way AltStore sends it, from a stand-in for AltStore (store.m). What a simulator can't tell: whether a real
// iPhone takes what it signs. Pictures and logs go to the folder; ends with 1 when something a
// player needs didn't work.
'use strict';

const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const control = require('./control.cjs');
const devices = require('./devices.cjs');
const steps = require('./steps.cjs');
const { certificate } = require('../ios-games/cert.cjs');

const arg = (name) => { const at = process.argv.indexOf('--' + name); return at >= 0 ? process.argv[at + 1] || '' : ''; };
const app = path.resolve(arg('app'));
const out = path.resolve(arg('out'));
const games = arg('games').split(',').map((g) => g.trim()).filter(Boolean);
// On a hosted Mac the first start of a new simulator has taken over two minutes.
const START_WAIT = 300;
// Like one a player would make up: with signs that mean something in a link.
const PASSWORD = 'my+pass&1';
const GET_WAIT = 420;
const at = { port: 47801, token: crypto.randomBytes(16).toString('hex') };

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const lines = [];
const say = (s) => { const l = `${new Date().toISOString().slice(11, 19)} ${s}`; console.log(l); lines.push(l); };
let bad = 0;
const check = (ok, what, more = '') => {
  if (!ok) { bad++; console.log(`::error title=iPhone games::${what}`); }
  say(`${ok ? 'OK     ' : 'NOT OK '} ${what}${more && !ok ? `  (${typeof more === 'string' ? more : JSON.stringify(more)})` : ''}`);
  return ok;
};
function run(cmd, args, o = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: o.timeout || 120000, maxBuffer: 64 * 1024 * 1024, env: o.env || process.env });
  if (r.status !== 0 && !o.mayFail) throw new Error(`${cmd} ${args.join(' ')}: ${r.status} ${r.stderr || r.error || ''}`);
  return (r.stdout || '').trim();
}
const sim = (args, o) => run('xcrun', ['simctl', ...args], o);
async function until(what, secs, look) {
  const end = Date.now() + secs * 1000;
  for (;;) {
    let v = null, why = '';
    try { v = await look(); } catch (e) { why = e.message.split('\n')[0]; }
    if (v) return v;
    if (Date.now() > end) { say(`        waited ${secs} s for ${what}${why ? `: ${why}` : ''}`); return null; }
    await sleep(500);
  }
}

let udid = '', bundle = '', home = '', shots = 0;
function shot(name) {
  const file = path.join(out, `${String(++shots).padStart(2, '0')}-${name}`);
  sim(['io', udid, 'screenshot', '--type=png', file + '.png'], { mayFail: true, timeout: 60000 });
  if (!fs.existsSync(file + '.png')) return;
  run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '75', '--resampleHeightWidthMax', '1300', file + '.png', '--out', file + '.jpg'], { mayFail: true });
  if (fs.existsSync(file + '.jpg')) fs.rmSync(file + '.png');
}
const page = (code, args, ms = 20000) => control.evalIn(at, steps.page(code), args, ms);
const pid = () => { const m = new RegExp(`^(\\d+)\\s+\\S+\\s+UIKitApplication:${bundle.replace(/\./g, '\\.')}\\b`, 'm').exec(sim(['spawn', udid, 'launchctl', 'list'], { mayFail: true })); return m ? Number(m[1]) : 0; };
const docs = (...p) => path.join(home, 'Documents', ...p);
// What the game writes as it runs (RLGuest.m): there from its first screen on.
function session() {
  const file = path.join(home, 'Library', 'rl-session.plist');
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', file])); } catch (e) { return null; }
}

// Starts the launcher and waits until its start-up screen has gone.
async function start() {
  const env = { ...process.env, SIMCTL_CHILD_RECOMPLAUNCHER_TEST_CONTROL: at.token, SIMCTL_CHILD_RECOMPLAUNCHER_TEST_CONTROL_PORT: String(at.port), SIMCTL_CHILD_RUST_BACKTRACE: '1' };
  sim(['launch', '--terminate-running-process', udid, bundle], { env, mayFail: true, timeout: 240000 });
  // One that iOS stopped as it started isn't waited for all that time.
  let gone = 0;
  const up = await until('the launcher to be up', START_WAIT, async () => {
    gone = pid() ? 0 : gone + 1;
    if (gone > 30) return { gone };
    const s = await control.evalIn(at, steps.PROBE, {}, 3000);
    return s && s.booted ? s : null;
  });
  if (up && up.gone) say('        it closed as it started');
  return up && !up.gone ? up : null;
}

// A stand-in for AltStore, with the certificate it signed the launcher with (store.m).
function standInStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-store-'));
  const store = path.join(dir, 'Store.app');
  fs.mkdirSync(store);
  const cert = certificate(path.join(dir, 'cert'), 'one', 'TEAM123456', PASSWORD);
  say(`        the certificate is ${cert.length} letters`);
  fs.writeFileSync(path.join(store, 'cert.txt'), cert);
  fs.writeFileSync(path.join(store, 'password.txt'), PASSWORD);
  fs.writeFileSync(path.join(store, 'Info.plist'), JSON.stringify({
    CFBundleIdentifier: 'test.store', CFBundleExecutable: 'Store', CFBundleName: 'Store', CFBundlePackageType: 'APPL', CFBundleVersion: '1', CFBundleShortVersionString: '1',
    CFBundleInfoDictionaryVersion: '6.0', LSRequiresIPhoneOS: true, MinimumOSVersion: '16.4', UIDeviceFamily: [1, 2], UILaunchScreen: {}, DTPlatformName: 'iphonesimulator',
    CFBundleSupportedPlatforms: ['iPhoneSimulator'], CFBundleURLTypes: [{ CFBundleURLName: 'store', CFBundleURLSchemes: ['altstore-classic'] }],
  }));
  run('plutil', ['-convert', 'binary1', path.join(store, 'Info.plist')]);
  const sdk = run('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path']);
  run('xcrun', ['clang', '-target', 'arm64-apple-ios16.4-simulator', '-isysroot', sdk, '-fobjc-arc', '-fmodules', path.join(__dirname, 'store.m'), '-o', path.join(store, 'Store')]);
  run('codesign', ['--force', '--sign', '-', store]);
  sim(['install', udid, store], { timeout: 300000 });
  // iOS asks the player before one app opens another. There's no hand here to say yes, so it's said
  // up front, both ways.
  for (const [from, scheme, to] of [[bundle, 'altstore-classic', 'test.store'], ['test.store', 'recomplauncher', bundle]]) sim(['spawn', udid, 'defaults', 'write', 'com.apple.launchservices.schemeapproval', `${from}-->${scheme}`, to], { mayFail: true });
}

// First-time setup, up to its page about games.
async function setUp() {
  const shows = await page('return await until(() => { const b = root.querySelector(".ph-fts .ph-ftsbody"); return b && b.dataset.step; }, 15000, "first-time setup to open");');
  check(shows === 'hello', 'first-time setup opens', shows);
  await page('root.querySelector(\'.ph-fts [data-act="fts-next"]\').click(); await until(() => root.querySelector(\'.ph-ftsbody[data-step="games"]\'), 5000, "the page about games"); await settle();');
  shot('setup-games');
  const title = () => page('return squash(root.querySelector(".ph-fts h1").innerText);');
  say(`        it says "${await title()}"`);
  // On a simulator no store is there to have signed the launcher, so it asks. AltStore isn't there
  // to open either: that's said, with a way on.
  await page('const b = root.querySelector(\'[data-act="ios-set"][data-k="how:altstore"]\'); if (b) b.click(); await until(() => root.querySelector(\'[data-act="ios-set"][data-k="store"]\'), 5000, "Connect AltStore"); await settle();');
  shot('setup-altstore');
  await page('root.querySelector(\'[data-act="ios-set"][data-k="store"]\').click(); await until(() => /didn.t open/.test(root.querySelector(".ph-fts").innerText), 10000, "word that AltStore isn\'t there"); await settle();');
  shot('setup-no-altstore');

  // Now with AltStore there: it opens, the player presses Export, and it opens the launcher again.
  standInStore();
  await page('root.querySelector(\'[data-act="ios-set"][data-k="store"]\').click();');
  await sleep(1500);
  shot('setup-in-altstore');
  const ready = await until('the certificate to be taken', 40, () => page('return window.iosGames.ready();'));
  if (!check(ready, 'the link a store sends sets games up', await page('return { view: window.iosGames.view(), line: window.iosGames.line() };').catch((e) => e.message))) { shot('setup-link'); return false; }
  await page('await settle();');
  shot('setup-ready');
  check(/Games Install Right Here/i.test(await title()), 'and first-time setup says so');
  await page(`
    for (let i = 0; i < 8 && setupBox(); i++) { const b = [...setupBox().querySelectorAll('.ph-ftsacts button')]; b[b.length - 1].click(); await sleep(700); }
    if (setupBox()) throw new Error('first-time setup did not close');
    await settle();`, {}, 30000);
  return true;
}

// Get on the game's page, until it can be played.
async function get(id) {
  await page('window.phoneGame(args.id); await until(() => isOn("gp") && layer("gp").querySelector(\'[data-act="install"][data-id="\' + args.id + \'"]\'), 15000, "its page with a Get button"); await settle();', { id });
  shot(`${id}-page`);
  const from = Date.now();
  await page('layer("gp").querySelector(\'[data-act="install"][data-id="\' + args.id + \'"]\').click(); await sleep(2500);', { id });
  shot(`${id}-getting`);
  let last = '', put = false;
  const have = await until(`${id} to be installed`, GET_WAIT, async () => {
    const s = await page('const j = S.jobs[args.id], last = S.recent.find((r) => r.id === args.id); return { have: !!S.library[args.id], phase: j ? j.phase : last ? last.phase : "", msg: last && last.msg || "", window: inFront() };', { id });
    if (s.phase !== last) { say(`        ${last = s.phase} ${s.msg || s.window || ''}`); }
    if (s.phase === 'installing' && !put) { put = true; shot(`${id}-installing`); }
    if (s.phase === 'error') return { failed: s.msg };
    return s.have && s.phase !== 'installing' ? { ok: true } : null;
  });
  if (!check(have && have.ok, `Get installs ${id} inside the launcher (${Math.round((Date.now() - from) / 1000)} s)`, have)) { shot(`${id}-not-installed`); return false; }
  // A game that needs the player's own copy asks for it as soon as it's here.
  const asks = await page('await until(() => isOn("sheet"), 2500, "a sheet").catch(() => 0); await settle(); return isOn("sheet") ? squash(layer("sheet").innerText) : "";');
  if (asks) { say(`        it asks: ${asks.slice(0, 200)}`); shot(`${id}-asks`); await page('window.phoneBack(); await until(() => !isOn("sheet"), 5000, "the sheet to close"); await settle();'); }
  await page('await until(() => layer("gp").querySelector(\'[data-act="play"][data-id="\' + args.id + \'"]\'), 8000, "Play on its page"); await settle();', { id });
  shot(`${id}-ready`);
  return check(fs.existsSync(docs('Applications', `${id}.app`)), 'its files are in the launcher\'s own folder');
}

// Play, until the game is on the screen and has stayed there.
async function play(id) {
  const was = pid();
  // The page goes away under the question, so it isn't waited for.
  page('layer("gp").querySelector(\'[data-act="play"][data-id="\' + args.id + \'"]\').click(); await sleep(400);', { id }, 5000).catch(() => {});
  await sleep(450);
  shot(`${id}-starting`);
  let now = await until('iOS to open it again as the game', 20, () => { const p = pid(); return p && p !== was ? p : 0; });
  check(now, 'iOS opens the launcher again by itself, as the game');
  if (!now) { sim(['launch', udid, bundle], { mayFail: true, timeout: 120000 }); now = await until('the game to start', 20, pid); }
  await sleep(4000);
  shot(`${id}-playing`);
  await sleep(14000);
  shot(`${id}-playing-later`);
  const s = session();
  const runs = check(now && pid() === now && s && s.state === 'on', `${id} runs and stays up`, { pid: pid(), started: now, session: s });
  await sleep(12000);
  shot(`${id}-playing-30s`);
  return runs;
}

// The launcher after a game: where Play was pressed, with the time that was played.
async function back(id, ran) {
  // Closed the way a player closes one: left first, then swept away.
  sim(['launch', udid, 'com.apple.Preferences'], { mayFail: true });
  await sleep(2500);
  sim(['terminate', udid, bundle], { mayFail: true });
  await sleep(800);
  if (!check(await start(), 'after a game the launcher starts as itself')) return;
  await sleep(2500);
  shot(`${id}-back`);
  const s = await page('const g = S.library[args.id] || {}; return { page: window.phoneTop(), secs: g.played_secs || 0, last: g.last_played || 0, sheet: isOn("sheet") ? squash(layer("sheet").innerText).slice(0, 300) : "" };', { id });
  check(s.page === id, 'on the page Play was pressed on', s);
  if (ran) check(s.secs >= 10 && s.last > 0 && !s.sheet, `and knows it was played (${s.secs} s)`, s);
  else say(`        it says: ${s.sheet || 'nothing'}`);
  if (s.sheet) await page('window.phoneBack(); await settle();');
}

// Uninstall from the game's menu, with its saves kept.
async function uninstall(id) {
  await page('layer("gp").querySelector("[data-menu]").click(); await until(() => layer("sheet").querySelector(\'[data-act="uninstall"]\'), 5000, "Uninstall in its menu"); layer("sheet").querySelector(\'[data-act="uninstall"]\').click(); await until(() => layer("sheet").querySelector(\'[data-act="ios-uninstall"][data-keep="1"]\'), 5000, "the question about its saves"); await settle();', { id });
  shot(`${id}-uninstall`);
  await page('layer("sheet").querySelector(\'[data-act="ios-uninstall"][data-keep="1"]\').click(); await until(() => !S.library[args.id], 20000, "it to be out of the Library"); await settle();', { id }, 30000);
  check(!fs.existsSync(docs('Applications', `${id}.app`)) && fs.existsSync(docs('Data', 'Application', id)), 'Uninstall takes the game off and keeps its saves');
  shot(`${id}-uninstalled`);
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const plist = (k) => run('plutil', ['-extract', k, 'raw', '-o', '-', path.join(app, 'Info.plist')]);
  bundle = plist('CFBundleIdentifier');
  const types = devices.offered(JSON.parse(sim(['list', 'runtimes', '--json'])), JSON.parse(sim(['list', 'devicetypes', '--json'])), devices.readSize);
  const type = devices.pick(types)[0];
  say(`${type.name}, iOS ${type.os}`);
  udid = sim(['create', 'play', type.id, type.runtime]).split('\n').pop();
  sim(['boot', udid], { timeout: 300000, mayFail: true });
  sim(['bootstatus', udid, '-b'], { timeout: 900000 });
  sim(['ui', udid, 'appearance', 'dark'], { mayFail: true });
  const log = fs.openSync(path.join(out, 'log.txt'), 'w');
  const stream = spawn('xcrun', ['simctl', 'spawn', udid, 'log', 'stream', '--level', 'info', '--style', 'compact', '--predicate', `process == "${plist('CFBundleExecutable')}" OR (process == "SpringBoard" AND eventMessage CONTAINS "${bundle}")`], { stdio: ['ignore', log, log] });
  const from = Date.now();
  try {
    sim(['install', udid, app], { timeout: 300000 });
    home = sim(['get_app_container', udid, bundle, 'data']);
    if (!check(await start(), 'the launcher starts')) return shot('no-start');
    const st = await page('return await window.iosGames.look();');
    if (!check(st && st.part === true, 'it has the part that runs games', st)) return;
    if (!(await setUp())) return;
    for (const id of games) {
      say(`---- ${id}`);
      try {
        if (!(await get(id))) continue;
        const ran = await play(id);
        await back(id, ran);
      } catch (e) {
        check(false, `${id}: ${e.message}`);
        shot(`${id}-stopped`);
        await start();
      }
    }
    await page('await toTabs(); await openTab("library"); await settle();');
    shot('library');
    const first = await page('return Object.keys(S.library)[0] || "";');
    if (first) { await page('window.phoneGame(args.id); await until(() => isOn("gp"), 8000, "its page"); await settle();', { id: first }); await uninstall(first); }
    const logs = await control.call(at, 'read_logs', { log: 'console', lines: 300 });
    const wrong = ((logs && logs.console) || []).filter((l) => ['uncaught', 'unhandled-rejection'].includes(l.level));
    check(!wrong.length, 'no script in the page stopped', wrong.slice(0, 3));
  } catch (e) {
    check(false, `the test itself stopped: ${e.message}`);
    shot('stopped');
  } finally {
    stream.kill();
    fs.closeSync(log);
    const trail = home && run('find', [home, '-name', 'launcher-trail.log'], { mayFail: true }).split('\n')[0];
    if (trail) fs.copyFileSync(trail, path.join(out, 'launcher-trail.txt'));
    const reports = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
    const mine = fs.existsSync(reports) ? fs.readdirSync(reports).filter((f) => f.startsWith(path.basename(app, '.app')) && fs.statSync(path.join(reports, f)).mtimeMs >= from) : [];
    mine.slice(0, 6).forEach((f, i) => fs.copyFileSync(path.join(reports, f), path.join(out, `crash-${i + 1}.txt`)));
    if (mine.length) say(`        ${mine.length} crash report(s): ${mine.join(', ')}`);
    sim(['shutdown', udid], { mayFail: true });
    sim(['delete', udid], { mayFail: true });
  }
}

if (!arg('app') || !arg('out') || !games.length) {
  console.error('usage: play.cjs --app <the .app built for the simulator> --out <folder> --games <id,id>');
  process.exit(2);
}
main().catch((e) => { check(false, `stopped: ${e.stack || e}`); }).then(() => {
  say(bad ? `${bad} NOT OK` : 'all OK');
  fs.writeFileSync(path.join(out, 'result.txt'), lines.join('\n') + '\n');
  process.exit(bad ? 1 : 0);
});
