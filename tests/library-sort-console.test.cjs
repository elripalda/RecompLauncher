// The Library sorted by console (ui/app.js libList), with the real console names of ui/games.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
// A function, or nothing when it isn't there.
const fn = (name) => (app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm')) || [''])[0];

const NAMES = { n64: 'Nintendo 64', gc: 'GameCube', x360: 'Xbox 360' };
const GAMES = [
  { id: 'attic', name: 'Attic Build', origin: '' },
  { id: 'reef', name: 'Reef Racer', origin: 'x360' },
  { id: 'moss', name: 'Moss Quest', origin: 'n64' },
  { id: 'ash', name: 'Ash Valley', origin: 'n64' },
  { id: 'dune', name: 'Dune Post', origin: 'gc' },
];

function library(games = GAMES, { sort = 'console', titles = new Map(), played = {} } = {}) {
  const ids = new Map(games.map((a) => [a.id, { ...a }]));
  const S = { jobs: {}, lib: { filter: 'all', sort, origin: '' }, lq: '', library: Object.fromEntries(games.map((a) => [a.id, { id: a.id, last_played: played[a.id] || 0 }])), updates: {}, settings: { ui: {} }, gameSets: {}, cat: { origins: Object.entries(NAMES).map(([id, name]) => ({ id, name })) } };
  const c = vm.createContext({ S, byId: (id) => ids.get(id), libApp: (g) => ids.get(g.id), index: () => ({ ids, titles }), savedItems: () => [], N_: (s) => s, gameCount: (l) => l.length, parentId: (id) => id, needsCopySetup: () => false, favs: () => [], isPackPage: () => false, gamePlaytime: () => null });
  c.window = c;
  vm.runInContext(`${app.slice(app.indexOf('const CONSOLES = '), app.indexOf('const consoleColor = '))}\n${line('originName')}`, c);
  vm.runInContext(read('games.js'), c);
  vm.runInContext([require('./library-tabs.cjs'), line('libConsoles'), fn('libFilterOk'), fn('sortByConsole'), fn('sortLib'), fn('libList')].join('\n'), c);
  return [...c.libList().map((x) => x.a.id)];
}

test('games go by the name of their console, then by their own', () => {
  assert.deepEqual(library().slice(0, 4), ['dune', 'ash', 'moss', 'reef']);
});

test('a game with no console known goes last', () => {
  assert.equal(library().at(-1), 'attic');
});

// One tile for the versions of one game, wearing the one played last.
test('versions on different consoles go where the tile\'s own console does', () => {
  const games = [{ id: 'gc-one', name: 'Twin Isles', origin: 'gc', title: 'twin' }, { id: 'x-one', name: 'Twin Isles', origin: 'x360', title: 'twin' }, GAMES[2]];
  const order = library(games, { titles: new Map([['twin', {}]]), played: { 'x-one': 5 } });
  assert.deepEqual(order, ['moss', 'x-one']);
});

// Before the player picks an edition the tile names the editions' consoles, not the listing's own.
test('a game in several editions goes where the first console on its tile does', () => {
  const editions = { id: 'isle', name: 'Isle Trip', origin: '', _consoles: ['gc', 'x360'] };
  assert.deepEqual(library([GAMES[1], editions, GAMES[2]]), ['isle', 'moss', 'reef']);
});

test('the other sorts stay as they were', () => {
  assert.deepEqual(library(GAMES, { sort: 'az' }), ['ash', 'attic', 'dune', 'moss', 'reef']);
  assert.deepEqual(library(GAMES, { sort: 'played', played: { moss: 9, dune: 4 } }).slice(0, 2), ['moss', 'dune']);
});

// What the launcher starts with for the sort kept in the player's settings.
function startsWith(kept) {
  const S = { lib: { sort: 'played' }, settings: { ui: { lib_sort: kept } } };
  vm.runInNewContext(app.match(/^ *if \(\[.*\.lib_sort\)\) S\.lib\.sort = .*$/m)[0], { S });
  return S.lib.sort;
}

test('sorted by console is kept for the next start', () => {
  assert.equal(startsWith('console'), 'console');
});

test('a sort this launcher doesn\'t know, from a newer one, is left at Recently Played', () => {
  assert.equal(startsWith('by-moon-phase'), 'played');
  assert.equal(startsWith(undefined), 'played');
});
