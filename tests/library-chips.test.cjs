const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

function fn(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}

// The Library page with one installed game and nothing else: no favorites, no copy to set up,
// nothing saved for later. `updates` is what S.updates holds.
function library(updates = {}, more = {}) {
  const game = { id: 'game', name: 'Game' };
  const S = { view: 'library', lq: '', lib: { filter: 'all', sort: 'played', origin: '' },
    library: { game }, updates, settings: { ui: {} }, jobs: {}, running: new Set(), uninstalling: new Set(), ...more };
  const c = vm.createContext({ S, N_: (s) => s, parentId: (id) => id,
    libFilterOk() {}, savedItems: () => [], libRecs: () => [game], libApp: (g) => g,
    gameCount: (list) => list.length, needsCopySetup: () => false, readyGames: () => [], favs: () => [],
    byId: () => null, libConsoles: () => [], originName: (o) => o, devOn: () => false, libraryGrid: () => '',
    libWide: () => false, libTile: () => 168, fmtNum: String, SEARCH: '', BRANCH_S: '', STAR: '',
    esc: String, t: (s) => s, tn: (n, one, many) => (n === 1 ? one : many), tf: (s, v) => s.replace('{n}', v.n) });
  vm.runInContext([require('./added-games.cjs'), require('./library-tabs.cjs'), fn('plugRecs'), fn('libCountLine'), fn('libChips'), fn('pageLibrary')].join('\n'), c);
  return vm.runInContext('pageLibrary()', c);
}

const chips = (html) => html.match(/<div class="chips" id="lchips">.*?<\/div>/s)?.[0];

test('a Library with no filters still has its chip row, with only All in it', () => {
  const row = chips(library());
  assert.ok(row, 'chip row');
  assert.equal(row.match(/data-act="libf"/g).length, 1);
  assert.match(row, /data-f="all">All <b>1<\/b>/);
});

test('Update All says how many games it starts: one that is downloading or running is left out', () => {
  const ids = ['one', 'two', 'three', 'four'];
  const all = Object.fromEntries(ids.map((id) => [id, { id }]));
  const row = chips(library(Object.fromEntries(ids.map((id) => [id, 'v2'])), { library: all, jobs: { one: {} }, running: new Set(['two']) }));
  assert.match(row, /Update All \(2\)/);
});

test('a paused update is not in the Update ready chip', () => {
  assert.doesNotMatch(chips(library({ game: 'v2' }, { paused: { game: {} } })), /data-f="update"/);
});

test('an update adds its Update ready chip next to All', () => {
  const row = chips(library({ game: {} }));
  assert.match(row, /data-f="all">All <b>1<\/b>/);
  assert.match(row, /data-f="update">Update ready <b>1<\/b>/);
});
