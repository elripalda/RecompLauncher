// The updates that are ready: one function gives them to the side bar, the Downloads pages, Big
// Picture and the phone, so every number is the same.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), phone = read('phone.js');
const appFn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const phoneFn = (name) => phone.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

// A pack of three games as the page keeps it: its own record, and one for each of its games.
const PACK = { pack: { id: 'pack' }, 'pack--a': { id: 'pack--a', _sub: true }, 'pack--b': { id: 'pack--b', _sub: true }, 'pack--c': { id: 'pack--c', _sub: true } };

function page(more = {}) {
  const c = vm.createContext({
    S: { library: PACK, updates: { pack: 'v2' }, jobs: {}, paused: {}, running: new Set(), uninstalling: new Set(), ...more },
    parentId: (id) => id.split('--')[0], appOf: (id) => ({ id }), N_: (s) => s, libRecs: () => Object.values(PACK), libApp: (g) => ({ id: g.id }), savedItems: () => [], gameCount: (list) => list.length,
  });
  c.stateOf = (a) => (c.S.updates[c.parentId(a.id)] ? 'update' : 'installed');
  vm.runInContext([...['settingUp', 'readyUpdates', 'updatesForAll'].map(appFn), phoneFn('updatesList')].join('\n'), c);
  return c;
}

test('one update of a pack is one update on the phone', () => {
  assert.deepEqual([...page().updatesList()].map((a) => a.id), ['pack']);
});

test('a paused update is not counted as ready', () => {
  assert.deepEqual([...page({ paused: { pack: {} } }).readyUpdates()], []);
});

// The side bar's Downloads number after the page's own renderSide draws it.
function sideBadge(more) {
  const c = page({ view: 'home', settings: { ui: {} }, buildQ: [], ...more });
  const els = {};
  const el = () => ({ dataset: {}, style: {}, textContent: '', title: '', classList: { toggle() {} }, getAttribute: () => '', setAttribute() {} });
  Object.assign(c, { window: {}, innerWidth: 1400, document: { body: el() }, $: (q) => (els[q] = els[q] || el()), $$: () => [],
    applySide() {}, paintStarCta() {}, paintTheme() {}, paintMacZoom() {}, buildsNow: () => [], pins: () => [],
    t: (s) => s, tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n) });
  vm.runInContext(appFn('renderSide'), c);
  c.renderSide();
  return { text: String(els['#n-dl'].textContent), title: els['#n-dl'].title };
}

test('the side bar counts the updates that are ready', () => {
  assert.deepEqual(sideBadge(), { text: '1', title: '1 update ready' });
});

test('the side bar leaves a paused update out', () => {
  assert.deepEqual(sideBadge({ paused: { pack: {} } }), { text: '', title: '' });
});

// The Library's Update ready filter, on, as libFilterOk leaves it.
function filterKept(more) {
  const c = page({ lib: { filter: 'update', origin: '' }, ...more });
  vm.runInContext([require('./added-games.cjs'), require('./library-tabs.cjs'), appFn('libFilterOk')].join('\n'), c);
  c.libFilterOk();
  return c.S.lib.filter;
}

test('the Library goes back to All when its only update is paused', () => {
  assert.equal(filterKept(), 'update');
  assert.equal(filterKept({ paused: { pack: {} } }), 'all');
});
