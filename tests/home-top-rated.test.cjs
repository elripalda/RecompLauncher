// Top Rated by Players, the website's row, on Home and in Big Picture: the core's ranking
// (top_rated: the overall score, 3 reports or more, 70 or more), of the recomps the page shows,
// one for each game, shown with 4 or more.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

// A top-level function or arrow of app.js, or one inside tv.js (two spaces in), as its source.
function fnApp(name) {
  const at = app.indexOf(`function ${name}(`);
  assert.ok(at >= 0, name);
  const start = app.startsWith('async ', at - 6) ? at - 6 : at;
  return app.slice(start, app.indexOf('\n}', at) + 2);
}
function arrowApp(name) {
  const start = app.indexOf(`const ${name} = `);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n};', start) + 3);
}
function fnTv(name) {
  const start = tv.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, name);
  return tv.slice(start, tv.indexOf('\n  }', start) + 4);
}
function line(src, start) {
  const i = src.indexOf(start);
  assert.ok(i >= 0, start);
  return src.slice(i, src.indexOf('\n', i));
}

// app.js's own topRated, with its own oneEach: the core's ranking, and the catalog's versions of
// each game (by title).
function ranked(top, pool) {
  const titles = new Map();
  for (const a of pool) if (a.title) {
    // The catalog's own pick for the game is its first version here, so the row shows it only when
    // players rate it best.
    if (!titles.has(a.title)) titles.set(a.title, { id: a.title, list: [], pick: a.id });
    titles.get(a.title).list.push(a);
  }
  const c = vm.createContext({ S: { topRated: top, library: {} }, index: () => ({ titles }) });
  vm.runInContext(require('./play-order.cjs') + arrowApp('verGroup') + fnApp('leadOf') + fnApp('oneEach') + fnApp('topRated'), c);
  c.pool = pool;
  // Copied out of the page's own realm, so the lists compare as plain lists.
  return Array.from(vm.runInContext('topRated(pool)', c), (a) => a.id);
}
const ids = (...list) => list.map((id) => ({ id, score: 90, n: 5 }));

test('Top Rated by Players keeps the core\'s order, of the games this Home shows', () => {
  const pool = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  assert.deepEqual(ranked(ids('c', 'gone', 'a', 'b'), pool), ['c', 'a', 'b']);
});

test('A game with two versions shows once in Top Rated, as the version players rate best', () => {
  const pool = [{ id: 'k1', title: 'kz' }, { id: 'k2', title: 'kz' }, { id: 'a' }];
  assert.deepEqual(ranked(ids('k2', 'a', 'k1'), pool), ['k2', 'a']);
});

test('Nothing ranked yet: Top Rated is empty', () => {
  assert.deepEqual(ranked(undefined, [{ id: 'a' }]), []);
});

// The desktop's Home, every row drawn as [its key] (Trending This Week always there), with the
// ranked games the stand-in gives.
function home(top, homeList, asked = []) {
  const a = { id: 'game', name: 'Game' };
  const list = () => [a];
  const none = () => [];
  const same = (x) => x;
  const c = vm.createContext({
    S: { settings: { ui: { hide_hero: true } }, library: {}, easy: new Set(), home: homeList },
    visible: list, forOS: () => true, bannerApps: none, turnkeyFirst: same, oneEach: same, uniq: same,
    notPC: () => true, byDl: () => 0, byNew: () => 0, byId: () => a, withGames: same, turnkey: () => false, easyTag: () => false,
    jumpRecs: none, libApp: same, foundInFolders: none, haveAny: () => false, favs: none, follows: none,
    recentlyUpdated: none, devOf: () => null, foundSection: () => '', foundCallout: () => '',
    trendShelf: () => '[trend]', topRated: () => top, wantCounts: () => asked.push('counts'), newsSection: () => '', offlineNote: () => '', sponsBand: () => '',
    t: same, tf: same, esc: same, ago: same, homeBanner: () => '', homeBox: () => '', slider: () => '',
    shelf: (key, title, items) => (items.length ? `[${key}${key === 'rated' ? ` ${title} ${items.length}` : ''}]` : ''),
  });
  vm.runInContext(require('./play-order.cjs') + fnApp('pageHome') + line(app, 'const HOME_ROWS') + fnApp('homePlan') + fnApp('homeLayout'), c);
  return vm.runInContext('pageHome()', c).replace(/\s+/g, ' ');
}
const games = (n) => Array.from({ length: n }, (_, i) => ({ id: 'g' + i }));

test('Home shows Top Rated by Players after Trending This Week, with 4 games or more', () => {
  assert.match(home(games(4), null), /\[trend\]\s*\[rated Top Rated by Players 4\]/);
});

test('Home asks for what players say when it\'s drawn', () => {
  const asked = [];
  home(games(4), null, asked);
  assert.deepEqual(asked, ['counts']);
});

test('Home leaves Top Rated by Players out with 3 games or fewer', () => {
  assert.doesNotMatch(home(games(3), null), /\[rated/);
});

test('A website list made before the row has it after Trending This Week', () => {
  const items = ['trend', 'played', 'new'].map((id) => ({ k: 'row', id }));
  assert.match(home(games(5), { v: 1, items, hide: [] }), /\[trend\]\s*\[rated Top Rated by Players 5\]/);
});

test('A row hidden on the website keeps Top Rated by Players off Home', () => {
  // The website leaves a hidden row out of its list and names it under hide.
  const items = ['trend', 'new'].map((id) => ({ k: 'row', id }));
  assert.doesNotMatch(home(games(5), { v: 1, items, hide: ['rated'] }), /\[rated/);
});

// Big Picture's Home under the dock, every row drawn as [its name].
function bigPicture(top) {
  const same = (x) => x;
  const c = vm.createContext({
    S: { settings: { ui: {} }, easy: new Set(), news: [], library: {} },
    esc: same, t: same, tf: same, row: (name, title, html) => `[${name} ${title} ${html.split('|').length - 1}]`, poster: () => '|',
    recent: () => [], foundInFolders: () => [], oneEach: same, easyTag: () => false, byNew: () => 0, haveAny: () => false,
    recentlyUpdated: () => [], turnkeyFirst: same, trendList: () => [], topRated: () => top, pool: () => [], notPC: () => true,
    byDl: () => 0, HOME_ROW: 14, favs: () => [], follows: () => [], tvFoundBox: () => '', DISC_L: '',
    homePlanMine: () => vm.runInContext("TV_HOME_ROWS.map((id) => ({ k: 'row', id }))", c),
  });
  vm.runInContext(fnApp('homePlan') + line(app, 'const HOME_ROWS') + line(tv, 'const TV_HOME_ROWS') + fnTv('tvHomeRows'), c);
  c.dock = { kind: 'top' };
  return vm.runInContext('tvHomeRows(dock, pool()).join("")', c);
}

test('Big Picture shows Top Rated by Players under the dock too, up to 14 games', () => {
  assert.equal(bigPicture(games(20)), '[new Just added 0][rated Top Rated by Players 14]');
});

test('Big Picture leaves it out with 3 games or fewer', () => {
  assert.equal(bigPicture(games(3)), '[new Just added 0]');
});

// app.js's own loadCounts: the ranking comes from the core with the counts, and Home is drawn again
// when it changes.
async function counts(view, answer) {
  const c = vm.createContext({
    S: { view, topRated: [] }, drawn: 0, asked: [],
    invoke: (cmd, args) => { c.asked.push(cmd); return Promise.resolve(cmd === 'top_rated' ? answer : {}); },
    keepGoneCounts: () => {}, refreshGame: () => {}, morphList: () => {}, $: () => null, discoverGrid: () => '',
    render: () => { c.drawn++; }, window: {}, document: { querySelectorAll: () => [] }, JSON,
  });
  vm.runInContext(fnApp('loadCounts'), c);
  await vm.runInContext('loadCounts()', c);
  return c;
}

test('Top Rated by Players comes with what players say, and Home is drawn again with it', async () => {
  const c = await counts('home', [{ id: 'a', score: 99, n: 9 }]);
  assert.deepEqual(c.S.topRated.map((x) => x.id), ['a']);
  assert.equal(c.drawn, 1);
  // Asked once the two that bring the site's scores have answered.
  assert.equal(c.asked[c.asked.length - 1], 'top_rated');
});

test('Top Rated by Players that couldn\'t come keeps the one there was', async () => {
  const c = await counts('library', null);
  assert.deepEqual(c.S.topRated, []);
  assert.equal(c.drawn, 0);
});
