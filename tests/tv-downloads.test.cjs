const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { withKeyboard } = require('./osk-context.cjs');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const appFn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
// What the desktop Check for Updates button says, shared with Big Picture's Downloads line.
const { scanCode } = require('./scan-context.cjs');
const { tvDownloadsCode, tvDownloadsParts } = require('./tv-downloads-context.cjs');
const looks = [appFn('checkedAgo'), appFn('checkAllState'), app.match(/^const CHECK_ALL_P = \{[^]*?^\};/m)[0], app.match(/^const checkAllIcon = .*$/m)[0]].join('\n');

function downloadsContext(launcherUpd, updatesItself = true) {
  const c = vm.createContext({
    ...tvDownloadsParts, parentId: (id) => id.split('--')[0], updateOf: (id) => c.S.updates[id.split('--')[0]],
    S: { running: new Set(), uninstalling: new Set(), jobs: {}, recent: [], updates: {}, library: {}, dlHist: [], launcherUpd, updatesItself, settings: {}, version: '0.90.0-beta.39', buildQ: [] },
    // No builds here: these tests are about downloads and the launcher's own update.
    buildsNow: () => [], buildBar: () => '',
    TV: {}, canSkip: () => false,
    t: (s) => s, esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n),
    Date, CSS: { escape: String }, invoke: async () => null, storeTag: (a) => a.tag, byId: (id) => ({ id, name: id }), N_: (s) => s,
    verName: (v) => v,
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s) => s,
    hints: (list) => `<footer>${list.map(([k, l]) => `[${k}] ${l}`).join(' · ')}</footer>`,
    SCAN_TIP: 'Scanned before release and checked by the RecompStore team.', progress: () => '', cleanMsg: String,
    sfx: () => {}, calls: [],
  });
  c.selfUpdate = () => c.calls.push('selfUpdate');
  vm.runInContext(looks + scanCode + tvDownloadsCode, c);
  vm.runInContext(tv.match(/^  const MAIN_DO = \{[^]*?^  };/m)[0] + fn(tv, 'activate'), c);
  return c;
}

test('Big Picture Downloads lists the launcher update the badge counts', () => {
  const html = downloadsContext({ version: '0.90.0-beta.40' }).pageDownloads();
  assert.match(html, /data-key="u:@launcher" data-tvact="selfupdate"><span class="tv-dlpic"><img class="mark" src="img\/mark.svg"/);
  assert.match(html, /RecompLauncher 0.90.0-beta.40 is ready<small>You have 0.90.0-beta.39\./);
  assert.doesNotMatch(html, /Nothing downloading\./);
});

test('Big Picture Downloads offers the download where the launcher can\'t update itself', () => {
  const c = downloadsContext({ version: '0.90.0-beta.40' }, false);
  const html = c.pageDownloads();
  assert.match(html, /<small>You're on 0\.90\.0-beta\.39\.<\/small>/);
  assert.match(html, /Download It<\/span>/);
  assert.doesNotMatch(html, /opens again by itself/);
  assert.deepEqual([...c.dlHints({ dataset: { tvact: 'selfupdate' } })[0]], ['A', 'Download It']);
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
  c.S.dlHist = [{ id: 'prime', when: 1, tag: 'v0.0.11', file: 'prime.zip', sha256: 'aa' }];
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
  assert.match(line(c.pageDownloads()), /^<div class="tv-chk is-busy"><span class="spinr" aria-hidden="true"><\/span><b>Checking…<\/b><span>Checked just now<\/span><\/div>$/);
  c.S.updBtn = { found: 2 };
  // Updates found show in the list below, so the line only says when it looked.
  assert.equal(line(c.pageDownloads()), '<div class="tv-chk"><span>Checked just now</span></div>');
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
  withKeyboard(c);
  c.startTook = () => false; // its start scene is over
  vm.runInContext(fn(tv, 'dialogTook') + fn(tv, 'press'), c);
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

test('Update All leaves out a game that is being uninstalled', () => {
  const c = twoReady();
  c.S.uninstalling.add('prime');
  assert.deepEqual([...c.updatesForAll()], ['zelda']);
});

test('Update All leaves out a recomp while one of its games is being set up', () => {
  const c = twoReady();
  c.S.subs = { 'prime--one': { rid: 'prime' } };
  c.S.setupJobs = { 'prime--one': { step: 'extras' } };
  assert.deepEqual([...c.updatesForAll()], ['zelda']);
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

// Zelda's download stopped with an error. picked: what it was started with, when the player picked it.
function failedZelda({ update = '', picked = null } = {}) {
  const c = twoReady();
  c.S.recent = [{ id: 'zelda', phase: 'error', msg: 'The download stopped.', update }];
  c.S.dlArgs = picked ? { zelda: picked } : {};
  c.resumeDl = (id) => { c.calls.push(`${id} as picked`); };
  return c;
}

// Its update to v6 failed. written: whether the settings can be saved.
function skipZelda(written = true) {
  const c = failedZelda({ update: 'v6' });
  const toasts = [];
  return Object.assign(c, { saveUi: async (ui) => { c.saved = ui; return written; }, toasts, toast: (m) => toasts.push(m), renderSide() {}, render() {}, window: {} });
}

test('A on a download that failed tries it again', async () => {
  const c = failedZelda({ picked: { id: 'zelda', dir: 'E:/Games', tag: 'v4' } });
  await pressA(c, 'r:zelda');
  assert.deepEqual(c.calls, ['zelda as picked']);
});

test('A on an update that failed gets the one on offer', async () => {
  const c = failedZelda({ update: 'v5', picked: { id: 'zelda', dir: null, tag: 'v5' } });
  await pressA(c, 'r:zelda');
  assert.deepEqual(c.calls, ['zelda v6']);
});

test('a download that failed says what A does', () => {
  const c = failedZelda();
  assert.match(c.pageDownloads(), /data-key="r:zelda"[^>]*>.*<span>Try Again<\/span>/);
});

test('an update that failed can be skipped, and is gone from the page', async () => {
  const c = skipZelda();
  assert.equal(vm.runInContext("canSkipUpdate('zelda')", c), true);
  assert.equal(vm.runInContext("canSkipUpdate('prime')", c), false, 'nothing of it failed');
  await c.skipUpdate('zelda', 'v6');
  assert.deepEqual(JSON.parse(JSON.stringify(c.saved)), { skip_ver: { zelda: 'v6' } });
  assert.doesNotMatch(c.pageDownloads(), /zelda/);
});

test('an update that came on offer after the one that failed is not the one to skip', () => {
  const c = skipZelda();
  c.S.updates.zelda = 'v7';
  assert.equal(vm.runInContext("canSkipUpdate('zelda')", c), false);
});

test('a skip that could not be saved says nothing and stays to try again', async () => {
  const c = skipZelda(false);
  await c.skipUpdate('zelda', 'v6');
  assert.deepEqual(c.toasts, []);
  assert.equal(vm.runInContext("canSkipUpdate('zelda')", c), true);
});

test('skipping the version shown leaves a newer one that came on offer meanwhile', async () => {
  const c = skipZelda();
  c.S.updates.zelda = 'v7';
  await c.skipUpdate('zelda', 'v6');
  assert.deepEqual(JSON.parse(JSON.stringify(c.saved)), { skip_ver: { zelda: 'v6' } });
  assert.equal(c.S.updates.zelda, 'v7');
});

test('a cleared history stays cleared', () => {
  const c = downloadsContext(null);
  c.S.dlHist = [{ id: 'new', tag: 'v2', when: 200 }, { id: 'old', tag: 'v1', when: 100 }];
  c.S.settings = { ui: { dl_cleared: 150 } };
  const page = c.pageDownloads();
  assert.match(page, /data-go-game="new"/);
  assert.doesNotMatch(page, /data-go-game="old"/);
});

test('the page starts on the first update, not on Update All above it', () => {
  const html = twoReady().pageDownloads();
  assert.ok(html.indexOf('u:@all') < html.indexOf('u:prime'), 'Update All is drawn first');
  assert.equal(startsOn(html), 'u:prime');
});

// draw's own lines for where focus goes, run over the page before and after `change`. Focus is on
// `key`; an element is its key here. Returns the key focus ends on.
const drawBody = fn(tv, 'draw');
const before = drawBody.match(/^    const dlOn = [^]*?dlNext = .*$/m)[0];
const after = drawBody.slice(drawBody.indexOf('    const first = $('), drawBody.indexOf('    TV.focusKey = null;'));
function redraw(c, key, change) {
  const rowsOf = (html) => [...html.matchAll(/<button[^>]*data-key="([^"]*)"[^>]*>/g)].map((m) => ({ row: m[0].includes('tv-dlrow'), dataset: { key: m[1], goGame: (m[0].match(/data-go-game="([^"]*)"/) || [])[1], plug: (m[0].match(/data-plug="([^"]*)"/) || [])[1] } }));
  const old = rowsOf(c.pageDownloads()).filter((r) => r.row);
  vm.runInContext(['dlOwnRows', 'dlGame', 'dlAfter'].map((name) => fn(tv, name)).join('\n'), c);
  Object.assign(c.TV, { view: 'downloads' });
  Object.assign(c, { stage: () => null, $$: () => old, keep: true, prevKey: key, fresh: {}, topSheet: () => 'sheet' });
  change();
  c.keys = rowsOf(c.pageDownloads()).map((r) => r.dataset.key);
  c.$ = (selector, scope) => {
    if (scope === 'sheet') return 'sheet:0';
    if (selector === '.tv-tab.on') return 'tab:downloads';
    if (selector.includes('.tv-btn.main')) return null;
    return c.keys.find((k) => k !== 'u:@all');
  };
  return vm.runInContext(`(() => { ${before}
    const pick = (k) => k && (k === 'tab:downloads' || keys.includes(k)) ? k : null;
    ${after} return want; })()`, c);
}
// Prime downloads while Zelda's update and the launcher's own are listed.
function primeDownloads() {
  const c = twoReady();
  delete c.S.updates.prime;
  c.S.jobs = { prime: {} };
  return c;
}
const primeDone = (c) => () => { c.S.jobs = {}; };
const primeInRecent = (c) => () => { c.S.dlHist = [{ id: 'prime', tag: 'v2', when: 1 }]; };

test('the download in focus finishes: focus goes to its row in Recent, not to an update', () => {
  const c = primeDownloads();
  assert.equal(redraw(c, 'd:prime', () => { primeDone(c)(); primeInRecent(c)(); }), 'scan:prime@v2');
});

test('a plugin that finished downloading sends focus to the tab, not to a game\'s update', () => {
  const c = primeDownloads();
  Object.assign(c, { plugMan: () => null, PUZZLE: '' });
  c.S.jobs = { 'plugin:notes': { name: 'Notes', plug: { plugin: 'notes' } } };
  assert.equal(redraw(c, 'd:plugin:notes', primeDone(c)), 'tab:downloads');
});

test('until Recent has it, focus waits on the tab, then goes to its row there', () => {
  const c = primeDownloads();
  assert.equal(redraw(c, 'd:prime', primeDone(c)), 'tab:downloads');
  assert.equal(redraw(c, 'tab:downloads', () => {}), 'tab:downloads', 'a refresh in between leaves it there');
  assert.equal(redraw(c, 'tab:downloads', primeInRecent(c)), 'scan:prime@v2');
});

test('once the player has moved, focus does not go to Recent by itself', () => {
  const c = primeDownloads();
  redraw(c, 'd:prime', primeDone(c));
  Object.assign(c, { focused: () => null, $$: () => [] });
  vm.runInContext(fn(tv, 'move'), c);
  c.move('up');
  assert.equal(redraw(c, 'tab:downloads', primeInRecent(c)), 'tab:downloads');
});

test('a finished game that was in Recent before keeps focus when its row there gets the new version', () => {
  const c = primeDownloads();
  c.S.dlHist = [{ id: 'prime', tag: 'v1', when: 1 }];
  assert.equal(redraw(c, 'd:prime', primeDone(c)), 'scan:prime@v1');
  assert.equal(redraw(c, 'scan:prime@v1', primeInRecent(c)), 'scan:prime@v2');
});

test('with another download running, focus goes on to that one', () => {
  const c = primeDownloads();
  c.S.jobs.luigi = {};
  assert.equal(redraw(c, 'd:prime', () => { delete c.S.jobs.prime; }), 'd:luigi');
});

test('a build in focus finishes: focus goes to its row in Recent', () => {
  const c = primeDownloads();
  c.S.jobs = {};
  c.buildsNow = () => ['prime'];
  primeInRecent(c)();
  assert.equal(redraw(c, 'b:prime', () => { c.buildsNow = () => []; }), 'scan:prime@v2');
});

test('it finishes with its options open: closing them goes back to its row in Recent', () => {
  const c = primeDownloads();
  c.TV.sheet = { prev: 'd:prime' };
  assert.equal(redraw(c, 'sheet:0', () => { primeDone(c)(); primeInRecent(c)(); }), 'sheet:0');
  assert.equal(c.TV.sheet.prev, 'scan:prime@v2');
});

test("the last game's update starts: focus goes to an update before it, never the launcher's own", () => {
  const c = twoReady();
  assert.equal(redraw(c, 'u:zelda', () => { c.S.jobs = { zelda: {} }; }), 'u:prime');
});

test("the only game's update starts: focus goes to its download, never the launcher's own", () => {
  const c = twoReady();
  delete c.S.updates.prime;
  assert.equal(redraw(c, 'u:zelda', () => { c.S.jobs = { zelda: {} }; }), 'd:zelda');
});

test('after Update All, focus goes to the first download it started', () => {
  const c = twoReady();
  assert.equal(redraw(c, 'u:@all', () => { c.S.jobs = { prime: {}, zelda: {} }; }), 'd:prime');
});

test('two questions at once: the second waits, and both get their answer', async () => {
  const waiting = [];
  const c = vm.createContext({ TV: { on: true }, window: {}, $: () => null, topSheet: () => null, packStop: () => {}, setTimeout: (run) => waiting.push(run) });
  c.sheet = (title, items) => { c.TV.sheet = { title, items }; };
  vm.runInContext(tv.match(/^  window\.tvAsk = [^]*?^  }\);/m)[0], c);
  const answer = (i) => { const { items } = c.TV.sheet; c.TV.sheet = null; items[i].run(); };
  const first = c.window.tvAsk('First', [{}, {}]), second = c.window.tvAsk('Second', [{}, {}]);
  assert.equal(c.TV.sheet.title, 'First');
  answer(1);
  waiting.shift()();
  assert.equal(c.TV.sheet.title, 'Second');
  answer(0);
  assert.deepEqual([await first, await second], [1, 0]);
});
