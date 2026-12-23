const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const appFn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
// What the desktop Check for Updates button says, shared with Big Picture's Downloads line.
const { scanCode } = require('./scan-context.cjs');
const { tvDownloadsCode, tvDownloadsParts } = require('./tv-downloads-context.cjs');
const looks = [appFn('checkedAgo'), appFn('checkAllState'), app.match(/^const CHECK_ALL_P = \{[^]*?^\};/m)[0], app.match(/^const checkAllIcon = .*$/m)[0]].join('\n');

function downloadsContext(launcherUpd) {
  const c = vm.createContext({
    ...tvDownloadsParts,
    S: { running: new Set(), jobs: {}, recent: [], updates: {}, library: {}, dlHist: [], launcherUpd, version: '0.90.0-beta.39', buildQ: [] },
    // No builds here: these tests are about downloads and the launcher's own update.
    buildsNow: () => [], buildBar: () => '',
    TV: {},
    t: (s) => s, esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n),
    Date, CSS: { escape: String }, invoke: async () => null, storeTag: (a) => a.tag, byId: () => null, N_: (s) => s,
    verName: (v) => v,
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s) => s,
    hints: (list) => `<footer>${list.map(([k, l]) => `[${k}] ${l}`).join(' · ')}</footer>`,
    libAppOf: (id) => ({ id, name: id }), SCAN_TIP: 'Scanned before release and checked by the RecompStore team.', progress: () => '', cleanMsg: String,
    sfx: () => {}, calls: [],
  });
  c.selfUpdate = () => c.calls.push('selfUpdate');
  vm.runInContext(looks + scanCode + tvDownloadsCode, c);
  vm.runInContext(fn(tv, 'activate'), c);
  return c;
}

test('Big Picture Downloads lists the launcher update the badge counts', () => {
  const html = downloadsContext({ version: '0.90.0-beta.40' }).pageDownloads();
  assert.match(html, /data-key="u:@launcher" data-tvact="selfupdate"><span class="tv-dlpic"><img class="mark" src="img\/mark.svg"/);
  assert.match(html, /RecompLauncher 0.90.0-beta.40 is ready<small>You have 0.90.0-beta.39\./);
  assert.doesNotMatch(html, /Nothing downloading\./);
});

test('Big Picture Downloads has no launcher row without a launcher update', () => {
  const html = downloadsContext(null).pageDownloads();
  assert.doesNotMatch(html, /u:@launcher/);
  assert.match(html, /Nothing downloading\./);
});

test('pressing A on the launcher row starts the same selfUpdate as the desktop', async () => {
  const c = downloadsContext({ version: '0.90.0-beta.40' });
  await c.activate({ dataset: { tvact: 'selfupdate', key: 'u:@launcher' }, closest: () => null });
  assert.deepEqual(c.calls, ['selfUpdate']);
});

function checkedRow(check) {
  const c = downloadsContext(null);
  c.S.dlHist = [{ id: 'prime', tag: 'v0.0.11', file: 'prime.zip', sha256: 'aa' }];
  c.S.scans['prime@v0.0.11|have|prime.zip|aa'] = { check, link: 'https://www.virustotal.com/gui/file/aa' };
  return c.pageDownloads();
}

// A checked mark is only for what can be started from here, so the history can't look like an update.
test('a Recent row opens the game and has no Safe mark, also for a checked download', () => {
  const html = checkedRow('ok');
  assert.doesNotMatch(html, /scan-pill/);
  assert.match(html, /<small>Installed v0\.0\.11<\/small>/);
  assert.match(html, /data-go-game="prime"/);
  assert.doesNotMatch(html, /data-tvact="scan"/);
});

test('an update-ready row shows how the new version was checked', () => {
  const c = downloadsContext(null);
  c.S.library = { prime: { tag: 'v0.0.10' } };
  c.S.updates = { prime: 'v0.0.11' };
  c.S.library.prime.asset = 'prime-0.0.10.zip';
  c.S.scans['prime@v0.0.11|next||prime-0.0.10.zip'] = { check: 'ok', link: '' };
  const html = c.pageDownloads();
  assert.match(html, /<small>v0\.0\.10 → <span class="gs-new">v0\.0\.11<\/span><\/small><\/span><span class="scan-pill ok"[^>]*><i>.*?<\/i>Safe Update</);
});

// The Check for Updates line under the title: the same state and words as the desktop button.
const line = (html) => html.match(/<div class="tv-chk[^"]*">.*?<\/div>/)[0];

test('Big Picture Downloads shows when updates were last looked at', () => {
  const c = downloadsContext(null);
  assert.equal(line(c.pageDownloads()), '<div class="tv-chk"></div>');
  c.S.updLookedAt = Date.now() - 3 * 60e3;
  assert.equal(line(c.pageDownloads()), '<div class="tv-chk"><span>Checked 3 min ago</span></div>');
});

test('Big Picture Downloads says what the check is doing and what it found', () => {
  const c = downloadsContext(null);
  c.S.updLookedAt = Date.now();
  c.S.updBtn = { busy: true };
  assert.match(line(c.pageDownloads()), /^<div class="tv-chk is-busy"><svg [^>]+>.*<\/svg><b>Checking…<\/b><span>Checked just now<\/span><\/div>$/);
  c.S.updBtn = { found: 2 };
  assert.match(line(c.pageDownloads()), /class="tv-chk is-found".*<b>2 Updates Found<\/b>/);
  c.S.updBtn = { found: 0 };
  assert.match(line(c.pageDownloads()), /class="tv-chk is-ok".*<b>Up to Date<\/b>/);
  c.S.updBtn = { bad: true };
  assert.match(line(c.pageDownloads()), /class="tv-chk is-bad".*<b>Couldn't Check<\/b>/);
});

test('Big Picture Downloads hints that Y checks for updates', () => {
  assert.match(downloadsContext(null).pageDownloads(), /\[Y\] Check for Updates/);
});

// Big Picture's real controller press, on Downloads with nothing open on top.
function pressOn(view) {
  const c = downloadsContext(null);
  c.TV = { on: true, view, back: [] };
  c.document = { querySelectorAll: () => [] };
  c.$ = () => null; c.root = {}; c.focused = () => null; c.performance = { now: () => 0 };
  c.checks = 0; c.checkAll = () => { c.checks += 1; };
  c.saverClose = () => false; // no screensaver up
  vm.runInContext(fn(tv, 'press'), c);
  return c;
}

test('Y on Big Picture Downloads checks for updates', () => {
  const c = pressOn('downloads');
  c.press('y');
  assert.equal(c.checks, 1);
});

test('Y on other Big Picture pages does not check for updates', () => {
  const c = pressOn('library');
  try { c.press('y'); } catch (e) { /* the rest of Y needs more of Big Picture */ }
  assert.equal(c.checks, 0);
});

// Two games with an update, and the launcher's own.
function twoReady() {
  const c = downloadsContext({ version: '0.90.0-beta.40' });
  c.S.library = { prime: { tag: 'v1' }, zelda: { tag: 'v5' } };
  c.S.updates = { prime: 'v2', zelda: 'v6' };
  c.S.uninstalling = new Set();
  c.parentId = String;
  c.buildsAfterUpdate = () => false;
  c.draw = () => {};
  c.startInstall = async (id, exe, tag) => { c.calls.push(`${id} ${tag}`); };
  vm.runInContext(appFn('updateGame') + appFn('updateAllGames'), c);
  return c;
}
// Presses A on a row or button of the page as it's drawn.
function pressA(c, key) {
  const button = c.pageDownloads().match(new RegExp(`<button[^>]*data-key="${key}"[^>]*>`))[0];
  const of = (name) => (button.match(new RegExp(`data-${name}="([^"]*)"`)) || [])[1];
  return c.activate({ dataset: { key, tvact: of('tvact'), id: of('id'), goGame: of('go-game') }, closest: () => null });
}

test("A on an update starts that row's game, at the version the row shows", async () => {
  const c = twoReady();
  await pressA(c, 'u:zelda');
  assert.deepEqual(c.calls, ['zelda v6']);
});

test("Update All starts every game's update and leaves the launcher's own out", async () => {
  const c = twoReady();
  await pressA(c, 'u:@all');
  assert.deepEqual(c.calls, ['prime v2', 'zelda v6']);
});

test('Update All says how many games it updates, without the launcher', () => {
  assert.match(twoReady().pageDownloads(), /data-tvact="dl-update-all">Update All 2 Games<\/button>/);
});

test('Update All counts and starts the same games: one that is running is left out', async () => {
  const c = twoReady();
  c.S.library.luigi = { tag: 'v8' };
  c.S.updates.luigi = 'v9';
  c.S.running.add('prime');
  assert.match(c.pageDownloads(), />Update All 2 Games</);
  await pressA(c, 'u:@all');
  assert.deepEqual(c.calls, ['zelda v6', 'luigi v9']);
});

test('with only one game that can start, there is no Update All', () => {
  const c = twoReady();
  c.S.running.add('prime');
  assert.doesNotMatch(c.pageDownloads(), /u:@all/);
});

test('one game with an update has no Update All', () => {
  const c = twoReady();
  delete c.S.updates.zelda;
  assert.doesNotMatch(c.pageDownloads(), /u:@all/);
});

test("Update on a game's own page starts the version the page shows", async () => {
  const c = twoReady();
  await c.activate({ dataset: { tvact: 'install', id: 'zelda' }, closest: () => null });
  assert.deepEqual(c.calls, ['zelda v6']);
});

test("Install on a game that isn't installed lets the install pick the version", async () => {
  const c = twoReady();
  await c.activate({ dataset: { tvact: 'install', id: 'newgame' }, closest: () => null });
  assert.deepEqual(c.calls, ['newgame undefined']);
});

// The pictures of a row, in the order they're drawn.
const picsOf = (a) => [...downloadsContext(null).dlPic(a).matchAll(/src="([^"]*)"/g)].map((m) => m[1]);

test("a row's picture is the game's Grid picture first", () => {
  assert.deepEqual(picsOf({ grid: 'grid', hero: 'hero', cover: 'cover' }), ['grid']);
});

test('without a Grid picture it is the background', () => {
  assert.deepEqual(picsOf({ hero: 'hero', cover: 'cover' }), ['hero']);
});

test('with only a cover it is the cover, over a blurred copy of itself', () => {
  assert.deepEqual(picsOf({ cover: 'cover' }), ['cover', 'cover']);
});

// draw's own line for where focus starts, on the page as it's drawn. The stand-in for $ knows only
// what that line asks for: a button with data-f, and what it leaves out with :not([...]).
function startsOn(html) {
  const buttons = html.match(/<button[^>]*\bdata-f\b[^>]*>/g);
  const $ = (selector) => {
    if (selector.includes('.tv-btn.main')) return null;
    const left = [...selector.matchAll(/:not\(\[([^\]]+)\]\)/g)].map((m) => m[1].replace('^="note:"', '="note:'));
    return buttons.find((b) => !left.some((attr) => b.includes(attr)));
  };
  const line = tv.match(/^    const first = \$\(.*$/m)[0];
  return vm.runInNewContext(`${line}\nfirst`, { $, fresh: {} }).match(/data-key="([^"]*)"/)[1];
}

test('the page starts on the first update, not on Update All above it', () => {
  const html = twoReady().pageDownloads();
  assert.ok(html.indexOf('u:@all') < html.indexOf('u:prime'), 'Update All is drawn first');
  assert.equal(startsOn(html), 'u:prime');
});

// Where focus goes after an update starts, with `keys` the updates still listed.
function focusAfter(key, keys) {
  const c = vm.createContext({ stage: () => null, $$: () => keys.map((k) => ({ dataset: { key: k } })) });
  vm.runInContext(fn(tv, 'upsAfter'), c);
  return [...c.upsAfter({ dataset: { key } })];
}

test("after the last game's update starts, focus never goes on to the launcher's own", () => {
  assert.deepEqual(focusAfter('u:zelda', ['u:prime', 'u:zelda']), ['u:prime', 'd:zelda']);
});

test('after Update All, focus goes to the downloads it started', () => {
  assert.deepEqual(focusAfter('u:@all', ['u:prime', 'u:zelda']), ['d:prime', 'd:zelda']);
});
