// The phone layout's labels and lists: the version a game has, what the banner's button says while a
// game downloads, new versions in Just Added, and what a check for updates answers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), phone = read('phone.js');
const line = (src, start) => src.split('\n').find((l) => l.trim().startsWith(start));
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];

function phoneWith(library, extra = {}) {
  const c = vm.createContext({ S: { library, jobs: {} }, t: (s) => s, esc: String, ic: () => '', sizeOf: () => '20 MB', ...extra });
  vm.runInContext([line(app, 'const verText ='), line(phone, 'const versionOf ='), line(phone, 'const comingWord ='), fn(phone, 'heroWord', '  ')].join('\n'), c);
  return c;
}

test('an installed game shows the version it has, not the newest one', () => {
  const c = phoneWith({ banjo: { version: '1.0', tag: 'v1.0' } });
  assert.equal(vm.runInContext("versionOf({ id: 'banjo', version: '1.2' })", c), 'v1.0');
});

test('a game that is not installed shows the version Install gets', () => {
  assert.equal(vm.runInContext("versionOf({ id: 'banjo', version: '1.2' })", phoneWith({})), 'v1.2');
});

const heroOf = (state, library = {}) => vm.runInContext("heroWord({ id: 'banjo' })", phoneWith(library, { stateOf: () => state }));

test('the banner says Downloading for a game on its way', () => {
  assert.equal(heroOf('busy'), 'Downloading');
});

test('the banner says Updating for an installed game on its way', () => {
  assert.equal(heroOf('busy', { banjo: {} }), 'Updating');
});

test('the banner says Paused for a stopped download', () => {
  assert.equal(heroOf('paused'), 'Paused');
});

test('the banner still says Get for a game to install', () => {
  assert.equal(heroOf('get'), 'Get · 20 MB');
});

// A game with two versions, the older of them recommended, one with a single version, one that only
// plays on a PC and one that isn't out yet. The ids the list in `code` has.
function listed(code) {
  const old = { id: 'old', title: 'kart', added: '2025-01-01', released: '2025-01-02', downloads: 9 }, fresh = { id: 'fresh', title: 'kart', added: '2026-12-01', released: '2026-12-02', downloads: 1 };
  const other = { id: 'other', added: '2026-06-01', released: '2026-06-02', downloads: 5 };
  const all = [old, fresh, other, { id: 'pc', pc_only: true }, { id: 'later', soon: true }];
  const c = vm.createContext({
    S: { library: {}, settings: {} }, ui: () => ({}), index: () => c.idx, idx: { titles: new Set() }, hiddenSet: () => c.idx, visible: () => all, forOS: (a) => !a.pc_only, byId: () => null,
    verGroup: (a) => (a.title ? { id: 'kart', pick: 'old', list: [old, fresh] } : null), notPC: () => true, wasUpdated: () => true, t: (s) => s, verLine: null,
  });
  const pools = phone.slice(phone.indexOf('  let poolMemo = null;'), phone.indexOf('  // ---------- PC Discovery'));
  const parts = [fn(app, 'leadOf'), fn(app, 'oneEach'), line(app, 'const byNew ='), line(app, 'const byDl ='), fn(app, 'recentlyUpdated'), pools, line(phone, 'const updatedRow ='), line(phone, 'const addedRow ='), fn(phone, 'rowList', '  ')];
  vm.runInContext(parts.join('\n'), c);
  return vm.runInContext(`(${code}).map((a) => a.id).join()`, c);
}

test('a list shows a game with two versions once, and only games for this phone that are out', () => {
  assert.equal(listed('pool()'), 'old,other');
});

test('the lists by date know each version', () => {
  assert.equal(listed('everyVersion()'), 'old,fresh,other');
});

test('Just Added lists a game by its new version', () => {
  assert.equal(listed("rowList('new').list"), 'fresh,other');
});

test('Recently Updated lists a game by its new version', () => {
  assert.equal(listed("rowList('updated').list").split(',')[0], 'fresh');
});

test('the most downloaded lists a game once', () => {
  assert.equal(listed("rowList('popular').list"), 'old,other');
});

test('the version on an open page follows an update', () => {
  const box = { dataset: { stats: 'banjo' } };
  const root = { querySelectorAll: (q) => (q === '[data-stats]' ? [box] : []) };
  const nothing = () => {};
  const c = phoneWith({ banjo: { version: '1.0', tag: 'v1.0' } }, {
    P: { on: true, stack: ['banjo'], panes: 1, subs: [] }, bp: null, pref: { tabs: () => [] }, stale: new Set(), el: {}, root,
    pcMix: nothing, drawLater: nothing, paneFill: nothing, easyPaint: nothing, drawMini: nothing, applyLook: nothing,
    appOf: (id) => ({ id, version: '1.2' }), paint: (node, html) => { node.html = html; }, fmtN: String,
  });
  vm.runInContext([fn(phone, 'statsHTML', '  '), fn(phone, 'refresh', '  ')].join('\n'), c);
  c.S.library.banjo = { version: '1.2', tag: 'v1.2' };
  c.refresh();
  assert.match(box.html, />v1\.2</);
});

function answerTo(ok, off = false) {
  const said = [];
  const c = vm.createContext({ t: (s) => s, toast: (s) => said.push(s), offNow: () => off });
  vm.runInContext(fn(app, 'noUpdatesSaid'), c);
  c.noUpdatesSaid(ok);
  return said;
}

test('a check that failed never says everything is up to date', () => {
  assert.deepEqual(answerTo(false), []);
});

test('a check overtaken by a newer one says nothing', () => {
  assert.deepEqual(answerTo('stale'), []);
});

test('a check that found nothing says so', () => {
  assert.deepEqual(answerTo(true), ['Everything is up to date.']);
});

// Two presses within a minute, with no list here and none to be had. What each one said.
async function twoFailedPresses(source, indent) {
  const said = [];
  const c = vm.createContext({
    S: { library: {}, settings: {}, updates: {} }, updateCheckRevision: 0, invoke: async () => { throw new Error("Can't reach GitHub."); },
    fail: (e) => said.push(e.message), toast: (s) => said.push(s), t: (s) => s, tn: (n, one) => one, offNow: () => false,
    loadCatalog: async () => {}, updatesList: () => [], refresh: () => {}, render: () => {}, buzz: () => {}, window: {}, document: { body: { classList: { contains: () => false } } },
  });
  const press = source.match(new RegExp(`^${indent}case 'check-upd': \\{[^]*?^${indent}\\}`, 'm'))[0];
  vm.runInContext(`${fn(app, 'checkUpdates')}\n${fn(app, 'noUpdatesSaid')}\nasync function press(b) { const el = b; switch ('check-upd') { ${press} } }`, c);
  await c.press({});
  await c.press({});
  return said;
}

test('each press of a check that fails says so on the phone, also within a minute', async () => {
  assert.deepEqual(await twoFailedPresses(phone, '      '), ["Can't reach GitHub.", "Can't reach GitHub."]);
});

test('each press of a check that fails says so on the desktop, also within a minute', async () => {
  assert.deepEqual(await twoFailedPresses(app, '    '), ["Can't reach GitHub.", "Can't reach GitHub."]);
});
