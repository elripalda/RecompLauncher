const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// An installed mod with a newer version on its store: the Update button, who it asks first, and when
// it waits. The real functions from app.js run against small stand-ins.
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const cool = { full: 'A-Cool', name: 'Cool', version: '1.0.0' };
const lib = { full: 'B-Lib', name: 'Lib', version: '2.0.0', needed: true, needed_by: ['A-Cool'] };

function state(over = {}) {
  return {
    mods: { g: { installed: [cool, lib] } },
    modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 }, 'B-Lib': { version: '2.1.0', file: 0 } } },
    running: new Set(), jobs: {}, setupJobs: {}, uninstalling: new Set(),
    ...over,
  };
}

// updateMod with what it calls written down. `answer`: the needed-mod question's answer.
async function update(full, { S = state(), answer = true, install = async () => [{ ...cool, version: '1.1.0' }] } = {}) {
  const did = { asked: 0, invoked: [], toasts: [], failed: [], gb: [], opened: [], updChecks: 0 };
  const stubs = {
    S, modBusy: {}, modWork: {}, window: {}, tf, t: (s) => s, render() {}, inTV: () => false, gbChoose: () => null,
    parentId: (id) => id, loadMods: async () => {},
    loadModUpdates: async () => { did.updChecks++; },
    okToUpdateNeeded: async () => { did.asked++; return answer; },
    tsInstall: async (id, full, update, ask) => { did.invoked.push(['tsInstall', { id, full, update, ask }]); return install(); },
    storeFail: (store, e) => did.failed.push(String(e)),
    toast: (s, bad) => did.toasts.push([s, !!bad]),
    fail: (e) => did.failed.push(String(e)),
    gbInstallFile: async (...a) => { did.gb.push(a); },
    gbOpen: (...a) => { did.opened.push(a); },
  };
  const src = `${fn('modsBlocked')}; ${fn('modsBusyHere')}; ${line('modWorkStart')}; ${line('modWorkEnd')}; ${fn('updateMod')}; return updateMod;`;
  const run = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  await run('g', full);
  return did;
}

test('updating a mod the player picked installs it and says the new version', async () => {
  const did = await update('A-Cool');
  assert.deepEqual(did.invoked, [['tsInstall', { id: 'g', full: 'A-Cool', update: true, ask: true }]]);
  assert.deepEqual(did.toasts, [['Updated Cool to 1.1.0.', false]]);
  assert.equal(did.asked, 0);
});

test('updating a mod another mod needs asks first', async () => {
  const did = await update('B-Lib', { install: async () => [{ ...lib, version: '2.1.0' }] });
  assert.equal(did.asked, 1);
  assert.equal(did.invoked.length, 1);
});

test('saying no to the question leaves the needed mod as it is', async () => {
  const did = await update('B-Lib', { answer: false });
  assert.equal(did.asked, 1);
  assert.deepEqual(did.invoked, []);
});

test('no update while the game runs, and the player is told why', async () => {
  const did = await update('A-Cool', { S: state({ running: new Set(['g']) }) });
  assert.deepEqual(did.invoked, []);
  assert.deepEqual(did.toasts, [['Close the game first.', true]]);
});

test('no update while the game installs', async () => {
  const did = await update('A-Cool', { S: state({ jobs: { g: {} } }) });
  assert.deepEqual(did.invoked, []);
  assert.deepEqual(did.toasts, [['Wait until the game finishes installing or setting up, then try again.', true]]);
});

test('no update while the game sets up', async () => {
  const did = await update('A-Cool', { S: state({ setupJobs: { g: {} } }) });
  assert.deepEqual(did.invoked, []);
  assert.deepEqual(did.toasts, [['Wait until the game finishes installing or setting up, then try again.', true]]);
});

test('a failed update says so and asks the store again, so the Update button stays', async () => {
  const did = await update('A-Cool', { install: async () => { throw new Error('no space'); } });
  assert.deepEqual(did.failed, ['Error: no space']);
  assert.deepEqual(did.toasts, []);
  assert.equal(did.updChecks, 1);
});

test('a GameBanana mod with one newer file installs that file', async () => {
  const S = state({ mods: { g: { installed: [{ full: 'gb:7', name: 'Skin', version: '1' }] } }, modUpd: { g: { 'gb:7': { version: '2', file: 99 } } } });
  const did = await update('gb:7', { S });
  assert.equal(did.gb.length, 1);
  assert.equal(did.gb[0][2], 99);
  assert.equal(typeof did.gb[0][4], 'function');
  assert.deepEqual(did.opened, []);
});

test('a GameBanana mod with a few newer files opens its window to pick one', async () => {
  const S = state({ mods: { g: { installed: [{ full: 'gb:7', name: 'Skin', version: '1' }] } }, modUpd: { g: { 'gb:7': { version: '3', file: 0 } } } });
  const did = await update('gb:7', { S });
  assert.deepEqual(did.opened.map((a) => a.slice(0, 2)), [['g', '7']]);
  assert.equal(typeof did.opened[0][2], 'function', 'the window says Updating and Updated');
  assert.deepEqual(did.gb, []);
});

// The Installed tab's rows, drawn by the real modsYours.
function rows(S, modWork = {}) {
  const stubs = { S, modBusy: {}, modWork, t: (s) => s, tf, esc, modMedia: (s) => s, MI: { file: '' }, parentId: (id) => id, modsAutoRow: () => '', modsUnchecked: () => '' };
  const src = [fn('modsInOrder'), fn('modLine'), fn('modsBlocked'), fn('modsBusyHere'), fn('modsYours'), line('modNewer'), line('modIcon'), line('modPic')].join('\n');
  const run = new Function(...Object.keys(stubs), `${src}; return modsYours;`)(...Object.values(stubs));
  const btn = (p) => `<bin ${p.full}>`;
  return run('g', S.mods.g, true, 'ts', btn);
}

test('a mod with a newer version says so and has an Update button', () => {
  const html = rows(state({ modUpd: { g: { 'A-Cool': { version: '1.1.0', file: 0 } } } }));
  assert.match(html, /1\.1\.0 is out/);
  assert.match(html, /data-act="mod-update" data-id="g" data-full="A-Cool">Update</);
  assert.doesNotMatch(html, /data-full="B-Lib">Update/);
});

test('a mod with no newer version has no Update button', () => {
  const html = rows(state({ modUpd: {} }));
  assert.doesNotMatch(html, /mod-update/);
  assert.doesNotMatch(html, /is out/);
});

test('while the game runs, Update is greyed out and its tip says why', () => {
  const html = rows(state({ running: new Set(['g']) }));
  assert.match(html, /data-full="A-Cool" disabled title="Close the game first.">Update</);
});

test('while another mod of the game goes in or comes out, no mod shows Update', () => {
  // Taking out Cool can take out Lib, and updating Lib then would put it back as the player's. A mod
  // from Browse isn't listed as installed yet: only the game's count of mod changes knows.
  const html = rows(state(), { g: 1 });
  assert.doesNotMatch(html, /mod-update/);
});

// The real loadModUpdates; each storeUpdates call waits until the test answers it.
function updatesLoader(S) {
  const pending = [];
  const stubs = { S, window: {}, refreshGame() {}, autoUpdateMods() {}, storeUpdates: () => new Promise((resolve) => pending.push(resolve)) };
  const src = `${line('modUpdAsk')}; ${line('modUpdRetry')}; ${fn('stillNewer')}; ${fn('loadModUpdates')}; return loadModUpdates;`;
  const load = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  return { load, pending };
}

test('on Android the mods\' updates are not looked for', async () => {
  const { load, pending } = updatesLoader(state({ os: 'android' }));
  await load('g', true);
  assert.equal(pending.length, 0);
});

test('an answer that asked before an update and comes after it is not used', async () => {
  const S = { modUpd: {}, mods: { g: { installed: [] } }, view: 'library' };
  const { load, pending } = updatesLoader(S);
  const early = load('g', true);
  const late = load('g', true);
  pending[1]({ found: {}, failed: [] });
  await late;
  pending[0]({ found: { 'A-Cool': { version: '1.1.0', file: 0 } }, failed: [] });
  await early;
  assert.deepEqual(S.modUpd.g, {});
});

test('a store that does not answer keeps the update known before, and the next look asks again', async () => {
  const S = state();
  const { load, pending } = updatesLoader(S);
  const first = load('g', true);
  pending[0]({ found: {}, failed: ['A-Cool'] });
  await first;
  assert.deepEqual(S.modUpd.g['A-Cool'], { version: '1.1.0', file: 0 });
  load('g');
  assert.equal(pending.length, 2);
});

// loadModUpdates and modsOpened together, the stores' answers held until the test gives them.
function openedLoader(S) {
  const pending = [];
  const stubs = { S, window: {}, refreshGame() {}, autoUpdateMods() {}, storeUpdates: () => new Promise((resolve) => pending.push(resolve)) };
  const src = `${line('modUpdAsk')}; ${line('modUpdRetry')}; ${fn('stillNewer')}; ${fn('loadModUpdates')}; ${fn('modsOpened')}; return { load: loadModUpdates, opened: modsOpened };`;
  const { load, opened } = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  return { load, opened, pending };
}

test('opening Mods again asks a store that did not answer the last time', async () => {
  const { load, opened, pending } = openedLoader(state());
  const first = load('g', true);
  pending[0]({ found: {}, failed: ['A-Cool'] });
  await first;
  opened('g');
  assert.equal(pending.length, 2);
});

test('opening Mods again asks nothing when every store answered', async () => {
  const { load, opened, pending } = openedLoader(state());
  const first = load('g', true);
  pending[0]({ found: {}, failed: [] });
  await first;
  opened('g');
  assert.equal(pending.length, 1);
});

// The desktop tab action (openTab) with the real loader behind it, the stores' answers held until
// the test gives them.
function desktopTabs(S) {
  const pending = [], shown = [];
  const stubs = { S, window: {}, refreshGame() {}, autoUpdateMods() {}, showTab: (k) => shown.push(k), storeUpdates: () => new Promise((resolve) => pending.push(resolve)) };
  const src = `${line('modUpdAsk')}; ${line('modUpdRetry')}; ${fn('stillNewer')}; ${fn('loadModUpdates')}; ${fn('modsOpened')}; ${fn('openTab')}; return { load: loadModUpdates, openTab };`;
  const { load, openTab } = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  return { load, openTab, pending, shown };
}

test('the desktop Mods tab, opened after a failed check, asks the store again', async () => {
  const { load, openTab, pending, shown } = desktopTabs(state({ arg: 'g' }));
  const first = load('g', true);
  pending[0]({ found: {}, failed: ['A-Cool'] });
  await first;
  openTab('mods');
  assert.equal(pending.length, 2);
  assert.deepEqual(shown, ['mods']);
});

test('another desktop tab, opened after a failed check, asks nothing', async () => {
  const { load, openTab, pending } = desktopTabs(state({ arg: 'g' }));
  const first = load('g', true);
  pending[0]({ found: {}, failed: ['A-Cool'] });
  await first;
  openTab('saves');
  assert.equal(pending.length, 1);
});

// Big Picture's go, by the real function, with what it opens written down.
function tvGo(view) {
  const opened = [];
  const TV = { sheet: null, back: [], view: 'game', arg: 'g', saves: {} };
  const stubs = { isComing: () => false, TV, root: null, $$: () => [], focused: () => null, GAMEVIEWS: ['game', 'mods'], sfx() {}, draw() {}, modsOpened: (id) => opened.push(id), S: {} };
  const tvSrc = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
  const own = tvSrc.match(/^ {2}function go\([^]*?^ {2}}/m)[0];
  new Function(...Object.keys(stubs), `${own}; return go;`)(...Object.values(stubs))(view, 'g');
  return opened;
}

test('Big Picture: going to a game\'s Mods page tells modsOpened', () => {
  assert.deepEqual(tvGo('mods'), ['g']);
});

test('Big Picture: going to another page of the game does not', () => {
  assert.deepEqual(tvGo('game'), []);
});

test('a store that does not answer drops what was known about a mod since updated to it', async () => {
  const S = state({ mods: { g: { installed: [{ ...cool, version: '1.1.0' }] } } });
  const { load, pending } = updatesLoader(S);
  const first = load('g', true);
  pending[0]({ found: {}, failed: ['A-Cool'] });
  await first;
  assert.equal(S.modUpd.g['A-Cool'], undefined);
});

// Big Picture's A on an installed mod, by the real tvInstalledMod.
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
function pressA(S, modWork = {}) {
  const did = { sheets: [], removed: [] };
  const stubs = {
    S, modWork, modBusy: {}, t: (s) => s, tf, parentId: (id) => id,
    sheet: (title, items) => did.sheets.push(items), removeMod: (id, full) => did.removed.push(full), updateMod() {},
    modHead: (name) => name,
  };
  const own = tv.match(/^ {2}function tvInstalledMod\([^]*?^ {2}}/m)[0];
  const src = [fn('modsBlocked'), fn('modsBusyHere'), line('modNewer'), own].join('\n');
  const run = new Function(...Object.keys(stubs), `${src}; return tvInstalledMod;`)(...Object.values(stubs));
  run('g', 'A-Cool');
  return did;
}

test('Big Picture: A on a mod with an update offers Update and Remove', () => {
  const did = pressA(state());
  assert.deepEqual(did.sheets[0].map((x) => x.label), ['Update to 1.1.0', 'Remove']);
  assert.deepEqual(did.removed, []);
});

test('Big Picture: while another mod goes in, A on a mod with an update still asks, with Update greyed out', () => {
  const did = pressA(state(), { g: 1 });
  const update = did.sheets[0][0];
  assert.equal(update.off, true);
  assert.equal(update.sub, 'Wait until the mod finishes going in or coming out, then try again.');
  assert.deepEqual(did.removed, []);
});

test('Big Picture: A on a mod with no update removes it, as before', () => {
  const did = pressA(state({ modUpd: {} }));
  assert.deepEqual(did.removed, ['A-Cool']);
});

// loadModUpdates, modsOpened and storesChanged together, the stores' answers held until the test
// gives them.
function changedLoader(S) {
  const pending = [];
  const stubs = { S, window: {}, refreshGame() {}, autoUpdateMods() {}, storeUpdates: () => new Promise((resolve) => pending.push(resolve)) };
  const src = `${line('modUpdAsk')}; ${line('modUpdRetry')}; ${fn('stillNewer')}; ${fn('loadModUpdates')}; ${fn('modsOpened')}; ${fn('storesChanged')}; ${fn('markModsUnchecked')}; return { load: loadModUpdates, opened: modsOpened, changed: storesChanged };`;
  return { ...new Function(...Object.keys(stubs), src)(...Object.values(stubs)), pending };
}

test('turning a store plugin on makes opening Mods ask the stores again', async () => {
  const { load, opened, changed, pending } = changedLoader(state({ modList: {}, allSt: {}, gb: {} }));
  const first = load('g', true);
  pending[0]({ found: {}, failed: [] });
  await first;
  changed();
  opened('g');
  assert.equal(pending.length, 2);
});

test('turning a store plugin on forgets a list that failed, so it is read again', () => {
  const S = state({ modList: { g: { list: [], error: 'Thunderstore couldn\'t answer.' } }, allSt: {}, gb: {} });
  changedLoader(S).changed();
  assert.equal(S.modList.g, undefined);
});

test('a forced check while the mods are first read asks once they are in', async () => {
  const S = state();
  const mods = S.mods.g;
  S.mods.g = 'loading';
  const { load, pending } = changedLoader(S);
  await load('g', true);
  assert.equal(pending.length, 0);
  S.mods.g = mods;
  load('g');
  assert.equal(pending.length, 1);
});

test('a check under way when a store plugin is turned on doesn\'t keep Mods from asking again', async () => {
  const { load, opened, changed, pending } = changedLoader(state({ modList: {}, allSt: {}, gb: {} }));
  const first = load('g', true);
  changed();
  pending[0]({ found: {}, failed: [] });
  await first;
  opened('g');
  assert.equal(pending.length, 2);
});
