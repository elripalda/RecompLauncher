const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

// The versions list of a game, desktop (verRow) and Big Picture (pickVersion), run as they are
// with the real name helpers (applyCover, byId, recompName). Two recomps of one game: with Show
// Game Names on, byId puts the game's name on both, and the list still has to tell them apart.
const slice = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return app.slice(start, end);
};
const NAMES = slice('// The pictures Customize changes', '// The developer behind a recomp');
const PICK_WHY = app.match(/^const pickWhy = .*$/m)[0] + '\n';
const VER_ROW = app.match(/^function verRow\([^]*?^}/m)[0];
const PICK_VERSION = tv.match(/^ {2}function pickVersion\([^]*?^ {2}}/m)[0];
const GAME = 'Pokémon Legends: Z-A';

function load(ui) {
  const a = { id: 'hex', name: 'Z-A Recomp', game: GAME, title: 'za', origin: 'switch', author: 'Hexveil404' };
  const b = { id: 'wifi', name: 'ZA Native', game: GAME, title: 'za', origin: 'switch', author: 'MrWifi1143' };
  const g = { id: 'za', name: GAME, pick: 'hex', list: [a, b] };
  const none = () => '';
  const shown = { sheet: null };
  const ctx = vm.createContext({
    S: { settings: { ui }, arts: {}, library: {}, running: new Set() }, TV: { sheet: {} },
    index: () => ({ ids: new Map([[a.id, a], [b.id, b]]) }), verGroup: () => g, isPackPage: () => false, artId: (id) => id,
    recompPlaytime: () => null, devOf: () => null, devName: none, updatedSay: none, packTag: none, packLine: none, runScore: none, OS_SHORT: () => [], OS_NAME: {},
    osIcon: none, verIcon: none, pic: none, fmtN: String, playedFor: none, TICK: none, t: (x) => x, tf: (x) => x,
    esc: (x) => String(x ?? ''), sheet: (title, items) => { shown.sheet = items; }, $: () => null, root: null,
  });
  vm.runInContext(NAMES + PICK_WHY + VER_ROW + PICK_VERSION, ctx);
  const x = vm.runInContext('({ S, byId, verRow, pickVersion })', ctx);
  // The Library and game pages have both versions through byId by the time the list opens.
  x.byId('hex');
  x.byId('wifi');
  return Object.assign(x, { g, shown });
}
const rowNames = (x) => x.g.list.map((v) => x.verRow(v, 'hex', x.g).match(/<b>([^<]*)<\/b>/)[1]);
const sheetNames = (x) => { x.pickVersion('hex'); return x.shown.sheet.map((it) => it.label); };

test('with game names on, the desktop versions list shows each recomp\'s own name', () => {
  const x = load({ game_names: true });
  assert.equal(x.byId('hex').name, GAME);
  assert.deepEqual(rowNames(x), ['Z-A Recomp', 'ZA Native']);
});

test('with game names on, Big Picture\'s versions list shows each recomp\'s own name', () => {
  const x = load({ game_names: true });
  assert.deepEqual(sheetNames(x), ['Z-A Recomp', 'ZA Native']);
});

test('a name the player gave one version shows in the desktop versions list', () => {
  const x = load({ game_names: true, names: { wifi: 'My Z-A' } });
  assert.deepEqual(rowNames(x), ['Z-A Recomp', 'My Z-A']);
});

test('a name the player gave one version shows in Big Picture\'s versions list', () => {
  const x = load({ game_names: true, names: { wifi: 'My Z-A' } });
  assert.deepEqual(sheetNames(x), ['Z-A Recomp', 'My Z-A']);
});

test('with game names off, both versions lists show the recomps\' own names', () => {
  const x = load({});
  assert.deepEqual(rowNames(x), ['Z-A Recomp', 'ZA Native']);
  assert.deepEqual(sheetNames(x), ['Z-A Recomp', 'ZA Native']);
});
