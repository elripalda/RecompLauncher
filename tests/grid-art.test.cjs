const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), games = read('games.js');

// The picture rules out of app.js (pickArt, usualArt, applyCover), run against a recomp that has
// both Grid pictures (the game's and its project's) and one that has only the game's.
function load(ui, arts = {}, library = {}) {
  const start = app.indexOf('// The pictures Customize changes');
  const end = app.indexOf('const byId = ');
  assert.ok(start >= 0 && end > start);
  const zel = { id: 'zelda', name: 'Zelda Recomp', game: 'Zelda', cover: 'game-cover', grid: 'game-grid', project_grid: 'proj-grid' };
  const mar = { id: 'mario', name: 'Mario Port', game: 'Mario', cover: 'mario-cover', grid: 'mario-grid' };
  const ids = new Map([[zel.id, zel], [mar.id, mar]]);
  const S = { settings: { ui }, arts, library };
  const f = new Function('S', 'verGroup', 'index', 'isPackPage', `${app.slice(start, end)} return { applyCover, catalogArt };`);
  return Object.assign(f(S, () => null, () => ({ ids }), () => false), { zel, mar, S });
}

test('A recomp shows its project\'s Grid picture over the game\'s', () => {
  const x = load({});
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'proj-grid');
});

test('A recomp with no project Grid picture shows the game\'s', () => {
  const x = load({});
  assert.equal(x.applyCover(x.mar, 'mario').grid, 'mario-grid');
});

test('Show Game Names shows the game\'s own Grid picture, to match the name', () => {
  const x = load({ game_names: true });
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'game-grid');
});

test('Turning Show Game Names off brings the project\'s Grid picture back', () => {
  const x = load({ game_names: true });
  x.applyCover(x.zel, 'zelda');
  x.S.settings.ui = {};
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'proj-grid');
});

test('The game\'s own Grid picture can still be read while the project\'s shows', () => {
  const x = load({});
  x.applyCover(x.zel, 'zelda');
  assert.equal(x.catalogArt(x.zel, 'grid'), 'proj-grid');
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'proj-grid');
});

test('A background the player picked in Customize beats the catalog\'s Grid picture', () => {
  const x = load({}, {}, { zelda: { hero_file: 'my-hero.png' } });
  assert.equal(x.applyCover(x.zel, 'zelda').grid, '');
});

test('A logo the player picked for every version beats the catalog\'s Grid picture too', () => {
  const x = load({}, { 'game--zelda': { logo_file: 'my-logo.png' } });
  x.zel.title = 'zelda';
  assert.equal(x.applyCover(x.zel, 'zelda').grid, '');
});

test('Taking the player\'s own background off brings the Grid picture back', () => {
  const x = load({}, {}, { zelda: { hero_file: 'my-hero.png' } });
  x.applyCover(x.zel, 'zelda');
  x.S.library = {};
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'proj-grid');
});

// games.js: one game of a recomp with several, made into an app of its own.
function childOf(a, g) {
  const c = vm.createContext({ S: { gameSets: {} }, gameArt: (x, k) => x[k] || '', GAME_SEP: '::' });
  const start = games.indexOf('function childArt(');
  const end = games.indexOf('// The games of every recomp with several');
  assert.ok(start >= 0 && end > start);
  vm.runInContext(games.match(/^const conIdOk = .*$/m)[0] + games.match(/^function gameConsole\([^]*?^}/m)[0], c);
  vm.runInContext(games.slice(start, end), c);
  c.a = a; c.g = g;
  return vm.runInContext('childApp(a, g)', c);
}

test('A game of a multi-game recomp takes its own Grid picture from the catalog', () => {
  const a = { id: 'pack', name: 'Pack', grid: 'pack-grid', games: [{ id: 'one', grid: 'one-grid' }] };
  assert.equal(childOf(a, { id: 'one', name: 'One' }).grid, 'one-grid');
});

test('A game with no Grid picture of its own shows its project\'s, never the recomp\'s', () => {
  const a = { id: 'pack', name: 'Pack', grid: 'pack-grid', project_grid: 'pack-proj', games: [] };
  const c = childOf(a, { id: 'two', name: 'Two' });
  assert.equal(c.grid, '');
  assert.equal(c.project_grid, 'pack-proj');
});

// app.js poster(): the desktop's tile picture, with everything around it stubbed.
function tile(a, wide) {
  const start = app.indexOf('function poster(a, mine, inst, wide');
  assert.ok(start >= 0);
  const src = app.slice(start, app.indexOf('\n}', start) + 2);
  const same = (x) => x;
  const c = vm.createContext({
    S: { library: {}, owned: {}, jobs: {}, missing: new Set() }, status: () => 'none', esc: same, t: same, tf: same, tn: same,
    packWall: () => [], packFour: () => '', gridOf: (a) => a.grid || '', logoOf: (a) => a.logo || '', media: same, thumbOf: same, pct: () => 0, verGroup: () => null, easyTag: () => false, needsSetup: () => false, setupDone: () => true,
    isSaved: () => false, savedSoon: () => false, favMark: () => '', coverLabelPush: () => '', coverLabel: () => '', pic: (u) => `<img src="${u}">`,
    tileThumb: () => 160, fmtNum: same,
  });
  vm.runInContext(src, c);
  c.a = a; c.wide = wide;
  return vm.runInContext('poster(a, false, 0, wide, 300)', c);
}

test('The desktop\'s wide tiles show a game\'s Grid picture', () => {
  const html = tile({ id: 'z', name: 'Zelda', grid: 'z-grid', hero: 'z-hero', logo: 'z-logo' }, true);
  assert.match(html, /class="wgrid" src="z-grid"/);
  assert.doesNotMatch(html, /wlogo|wbg/);
});

test('A game with no Grid picture keeps its blurred art and logo on a wide tile', () => {
  const html = tile({ id: 'm', name: 'Mario', hero: 'm-hero', logo: 'm-logo' }, true);
  assert.match(html, /class="wbg" src="m-hero"/);
  assert.match(html, /class="wlogo" src="m-logo"/);
});

test('Covers stay covers when a game has a Grid picture', () => {
  const html = tile({ id: 'z', name: 'Zelda', cover: 'z-cover', grid: 'z-grid' }, false);
  assert.match(html, /src="z-cover"/);
  assert.doesNotMatch(html, /z-grid/);
});
