// The Library sorted by the room each game takes (ui/app.js libList and libraryGrid).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const line = (name) => (app.match(new RegExp(`^const ${name} = .*$`, 'm')) || [''])[0];
const fn = (name) => (app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm')) || [''])[0];

const GB = 1024 ** 3;
// `games`: id, name, size in GB (none: it can't be measured), title, folder, saved (not installed).
function library(games, sort = 'size') {
  const ids = new Map(games.map((g) => [g.id, { id: g.id, name: g.name || g.id, title: g.title }]));
  const here = games.filter((g) => !g.saved);
  const S = {
    jobs: {},
    view: 'library', running: new Set(), updates: {}, settings: { ui: {} }, lq: '', lib: { filter: 'all', sort, origin: '' },
    library: Object.fromEntries(here.map((g, i) => [g.id, { id: g.id, path: g.folder || `/games/${g.id}`, last_played: 100 - i }])),
  };
  const asked = [], drawn = [];
  const sizes = Object.fromEntries(here.filter((g) => g.size).map((g) => [g.id, g.size * GB]));
  const c = vm.createContext({
    S, devicePixelRatio: 1, libWide: () => false, libTile: () => 168, showVer: () => false, esc: String, ago: () => 'today',
    t: (s) => s, N_: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), fmtNum: String, replacedBy: () => null, gameTileLine: () => 'Part of a recomp',
    byId: (id) => ids.get(id), libApp: (g) => ids.get(g.id), libRecs: () => Object.values(S.library), libConsoles: () => [], gameCount: (l) => l.length, parentId: (id) => id.split('--')[0],
    index: () => ({ titles: new Map(games.filter((g) => g.title).map((g) => [g.title, {}])) }),
    savedItems: () => games.filter((g) => g.saved).map((g) => ({ g: { id: g.id }, a: ids.get(g.id), saved: true })),
    tile: (a, o) => { drawn.at(-1).push(`${a.name}: ${o.sub}`); return ''; },
    invoke: async (cmd) => { asked.push(cmd); return { sizes }; }, window: {},
  });
  vm.runInContext(line('roomOf'), c);
  c.updateLibrary = () => { drawn.push([]); c.libraryGrid(); };
  vm.runInContext([require('./play-order.cjs'), require('./added-games.cjs'), require('./library-tabs.cjs'), line('SIZE_UNITS'), line('fmtB'), line('MEASURE'), fn('measureGames'), fn('sortBySize'), fn('sizeLine'), fn('libFilterOk'), fn('sortLib'), fn('libList'), fn('libraryGrid')].join('\n'), c);
  c.updateLibrary();
  return { c, S, asked, drawn, done: () => new Promise(setImmediate) };
}
const GAMES = [{ id: 'Moss Quest', size: 2 }, { id: 'Ash Valley' }, { id: 'Reef Racer', size: 9 }, { id: 'Dune Post', size: 4 }];

test('the game that takes the most room comes first, with its size on its tile', async () => {
  const lib = library(GAMES);
  await lib.done();
  assert.deepEqual(lib.drawn.at(-1), ['Reef Racer: 9 GB', 'Dune Post: 4 GB', 'Moss Quest: 2 GB', 'Ash Valley: Size not known']);
});

test('while they are measured the tiles say so', () => {
  assert.equal(library(GAMES).drawn[0][0], 'Ash Valley: Loading…');
});

test('one that isn\'t installed goes last and says that', async () => {
  const lib = library([{ id: 'Attic Build', saved: true }, ...GAMES.slice(2)]);
  await lib.done();
  assert.equal(lib.drawn.at(-1).at(-1), 'Attic Build: Not installed');
});

test('the versions behind one tile count together', async () => {
  const lib = library([{ id: 'one', title: 'twin', size: 3 }, GAMES[3], { id: 'two', title: 'twin', size: 3 }]);
  await lib.done();
  assert.deepEqual(lib.drawn.at(-1), ['one: 6 GB', 'Dune Post: 4 GB']);
});

test('two versions in one folder count once', async () => {
  const lib = library([{ id: 'one', title: 'twin', size: 3, folder: '/games/twin' }, { id: 'two', title: 'twin', size: 3, folder: '/games/twin' }]);
  await lib.done();
  assert.deepEqual(lib.drawn.at(-1), ['one: 3 GB']);
});

test('with a version that can\'t be measured it\'s that much or more', async () => {
  const lib = library([{ id: 'one', title: 'twin', size: 3 }, { id: 'two', title: 'twin' }]);
  await lib.done();
  assert.deepEqual(lib.drawn.at(-1), ['one: 3 GB or more']);
});

test('a game of a recomp with several shows the room its recomp takes', async () => {
  const lib = library([GAMES[0]]);
  lib.S.library = { 'pack--one': { id: 'pack--one', path: '/games/pack' } };
  lib.c.libApp = () => ({ id: 'pack--one', name: 'Pack One', parent: 'pack' });
  lib.c.invoke = async () => ({ sizes: { pack: 5 * GB } });
  lib.c.updateLibrary();
  await lib.done();
  assert.deepEqual(lib.drawn.at(-1), ['Pack One: 5 GB']);
});

test('the folders are looked through again only once the list of games was read again', async () => {
  const lib = library(GAMES);
  await lib.done();
  lib.c.updateLibrary();
  assert.equal(lib.asked.length, 1);
  lib.S.library = { ...lib.S.library };
  lib.c.updateLibrary();
  assert.equal(lib.asked.length, 2);
});

// The Library without Reef Racer, which comes in later.
async function withoutReef() {
  const lib = library(GAMES), { 'Reef Racer': reef, ...rest } = lib.S.library;
  lib.S.library = rest;
  await lib.done();
  return { lib, reef };
}

test('a look still running when the list was read again doesn\'t put its older sizes over the newer ones', async () => {
  const { lib, reef } = await withoutReef();
  const answers = [];
  lib.c.invoke = () => new Promise((answer) => answers.push(answer));
  for (const added of [{}, { 'Reef Racer': reef }]) { lib.S.library = { ...lib.S.library, ...added }; lib.c.updateLibrary(); }
  const [older, newer] = answers;
  newer({ sizes: { 'Reef Racer': 9 * GB } });
  await lib.done();
  older({ sizes: {} });
  await lib.done();
  assert.equal(lib.drawn.at(-1)[0], 'Reef Racer: 9 GB');
});

test('while the newer look runs, the end of the older one doesn\'t say a size isn\'t known', async () => {
  const lib = library(GAMES);
  const answers = [];
  lib.c.invoke = () => new Promise((answer) => answers.push(answer));
  for (let i = 0; i < 2; i++) { lib.S.library = { ...lib.S.library }; lib.c.updateLibrary(); }
  answers[0]({ sizes: {} });
  await lib.done();
  assert.match(lib.drawn.at(-1).join(), /Loading…/);
  assert.doesNotMatch(lib.drawn.at(-1).join(), /Size not known/);
});

test('a local build that was just added is measured too', async () => {
  const { lib, reef } = await withoutReef();
  lib.c.updateLibrary();
  await lib.done();
  const before = lib.asked.length, invoke = lib.c.invoke;
  lib.c.invoke = async (cmd) => (cmd === 'dev_add' ? reef : invoke(cmd));
  Object.assign(lib.c, { pickFile: async () => reef.path, renewSupport: async () => {}, toast: () => {}, go: () => {}, fail: (e) => { throw e; } });
  vm.runInContext(fn('devAdd'), lib.c);
  await lib.c.devAdd();
  lib.c.updateLibrary();
  assert.equal(lib.S.library['Reef Racer'], reef);
  assert.equal(lib.asked.length, before + 1);
});

test('sorted any other way nothing is measured and the tiles stay as they were', async () => {
  const lib = library(GAMES, 'az');
  await lib.done();
  assert.equal(lib.asked.length, 0);
  assert.equal(lib.drawn.at(-1)[0], 'Ash Valley: Played today');
});

test('sorted by size is kept for the next start', () => {
  const S = { lib: { sort: 'played' }, settings: { ui: { lib_sort: 'size' } } };
  vm.runInNewContext(app.match(/^ *if \(\[.*\.lib_sort\)\) S\.lib\.sort = .*$/m)[0], { S });
  assert.equal(S.lib.sort, 'size');
});
