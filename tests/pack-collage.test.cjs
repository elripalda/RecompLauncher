// What a pack (a release that carries several games) shows as its picture: a collage of its games'
// covers, unless it has a picture of its own. The one rule is app.js packWall(); here the real tile,
// page, Big Picture and phone pieces run on it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), games = read('games.js'), tv = read('tv.js'), phone = read('phone.js');
const line = (src, name) => src.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0];
const fn = (src, name) => src.match(new RegExp(`^( *)function ${name}\\([^]*?^\\1}`, 'm'))[0];
const none = () => '';

// A pack of `n` games, each with a cover (c0, c1, …), and the catalog's cover and background on it.
const pack = (n = 4, more = {}) => ({
  id: 'p', name: 'Pack', cover: 'one-game.jpg', hero: 'one-game-hero.jpg', grid: 'one-game-grid.jpg', logo: 'one-game-logo.png',
  games: Array.from({ length: n }, (_, i) => ({ id: 'g' + i, name: 'Game ' + i, cover: `c${i}.jpg` })), ...more,
});

// The app's own picture rules and drawing, over a catalog of the entries given.
function load(apps, { ui = {}, library = {}, arts = {} } = {}) {
  const ids = new Map(apps.map((a) => [a.id, a]));
  const quiet = ['wantCounts', 'gameTitle', 'actions', 'replacedNote', 'betterNote', 'badNote', 'stateNote', 'soonNote', 'includesBox', 'gameBody',
    'coverLabel', 'coverLabelPush', 'sreqBadge', 'consoleLine', 'newConId', 'svg', 'easyDot', 'favMark'];
  const c = vm.createContext({
    S: { settings: { ui }, library, arts, gameSets: {}, mods: {}, setup: {}, owned: {}, jobs: {}, running: new Set(), updates: {}, missing: new Set(), site: 'https://recomplauncher.com', thumbs: '' },
    T: { core: {} }, TV: { view: 'home' }, window: { devicePixelRatio: 1 }, devicePixelRatio: 1, LOADED: new Set(), GENRES: {}, OS_NAME: {}, CHEV_L: '', TICK: none,
    t: (x) => x, tf: (x) => x, tn: (n, one, many) => many, fmtNum: String, index: () => ({ ids }), verGroup: () => null, fileSrc: (p) => 'file:' + p,
    status: () => 'get', isSaved: () => false, easyTag: () => false, needsSetup: () => false, setupDone: () => true, devOf: () => null,
    android: () => false, gameTabs: () => [], bgMode: () => 'art', loadMods: none, loadSetup: none, setUpByYou: none, savedSoon: () => false, originName: none, ...Object.fromEntries(quiet.map((k) => [k, none])),
  });
  const run = (src) => vm.runInContext(src, c);
  for (const name of ['esc', 'webUrl', 'THUMB_RE', 'THUMB_W', 'thumbW', 'thumbOf', 'sharpOf', 'tileThumb', 'media', 'cssUrl', 'pic']) run(line(app, name));
  run(games);
  run(app.slice(app.indexOf('// The pictures Customize changes'), app.indexOf('const byId = ')) + line(app, 'byId'));
  run(app.slice(app.indexOf('function isPackPage('), app.indexOf('const PICK_ICON')));
  for (const name of ['poster', 'pageWall', 'pageGame']) run(fn(app, name));
  run('addGameApps(index().ids);');
  // Big Picture and the phone keep theirs apart: both have a poster of their own.
  run(`const bp = (() => { ${['heroOf', 'wideArt', 'gridArt', 'wallOf'].map((k) => line(tv, k)).join('\n')}
    ${tv.slice(tv.indexOf('  const backdrop = '), tv.indexOf('  // A pack with no background of its own'))} ${fn(tv, 'poster')} return { poster, backdrop, heroOf }; })();`);
  run(`const ph = (() => { const ui = () => S.settings.ui, img = (u) => (u ? '<img src="' + u + '">' : ''), screenW = () => 400;
    ${line(phone, 'coverUrl')} ${line(phone, 'heroUrl')} ${line(phone, 'pageArt')} ${phone.slice(phone.indexOf('  const gridUrl = '), phone.indexOf('  // The green disc in a cover'))}
    return { coverBox, wideBox, pageArt }; })();`);
  return c;
}
// Every picture a piece of a page asks for, without the site's address.
const pics = (html) => [...html.matchAll(/<img [^>]*?src="([^"]*)"|url\('([^']*)'\)/g)].map((m) => (m[1] || m[2]).replace('https://recomplauncher.com/', ''));
const FOUR = ['c0.jpg', 'c1.jpg', 'c2.jpg', 'c3.jpg'];
const draw = (c, id = 'p') => {
  c.a = vm.runInContext(`byId('${id}')`, c);
  const page = c.pageGame(id);
  return {
    wall: [...c.packWall(c.a)], tile: pics(c.poster(c.a)), wide: pics(c.poster(c.a, false, 0, true)),
    cover: pics(page.match(/<div class="gp-cover">([^]*?)<\/div>/)[1]), back: pics(page.match(/<div class="gp-hero">([^]*?)<\/div>\s*<div class="gp-top">/)[1]),
    tv: pics(vm.runInContext("bp.poster(a, 'k')", c)).slice(1), tvWide: pics(vm.runInContext("bp.poster(a, 'k', '', 0, '', true)", c)).slice(1),
    tvBack: pics(vm.runInContext("bp.backdrop(a, 'game')", c)),
    phone: pics(vm.runInContext('ph.coverBox(a)', c)), phoneWide: pics(vm.runInContext('ph.wideBox(a)', c)),
  };
};

test('the catalog\'s cover on a pack is one game\'s art: the pack shows four of its games\' covers', () => {
  const d = draw(load([pack()]));
  for (const place of ['tile', 'wide', 'cover', 'tv', 'tvWide', 'phone', 'phoneWide']) assert.deepEqual(d[place], FOUR, place);
  assert.deepEqual([...new Set(d.back)].sort(), FOUR, 'the wall behind its page');
  assert.deepEqual([...new Set(d.tvBack)].sort(), FOUR, 'and behind its page in Big Picture');
});

test('project art wins, everywhere', () => {
  const d = draw(load([pack(4, { project_cover: 'mine.jpg', project_hero: 'mine-hero.jpg', project_grid: 'mine-grid.jpg' })]));
  assert.deepEqual([d.tile, d.cover, d.tv, d.phone], Array(4).fill(['mine.jpg']));
  assert.deepEqual([d.back, d.tvBack], Array(2).fill(['mine-hero.jpg']));
  assert.deepEqual([d.wide, d.tvWide, d.phoneWide], Array(3).fill(['mine-grid.jpg']));
});

test('art the player set wins, set for this pack or kept for one not installed', () => {
  for (const where of ['library', 'arts']) {
    const d = draw(load([pack()], { [where]: { p: { cover_file: 'my.png' } } }));
    assert.deepEqual([d.tile, d.cover, d.tv, d.phone], Array(4).fill(['file:my.png']), where);
  }
});

test('a pack Big Picture hands over straight from the catalog still shows its own picture', () => {
  const p = pack(4, { project_cover: 'mine.jpg' });
  const c = load([p]);
  c.raw = p;
  assert.deepEqual(pics(vm.runInContext("bp.poster(raw, 'k')", c)).slice(1), ['mine.jpg']);
});

const NAMES = { ui: { game_names: true } };
const PROJECT = { project_cover: 'mine.jpg', project_hero: 'mine-hero.jpg', project_grid: 'mine-grid.jpg' };

test('a pack keeps its project art with Show Game Names on, everywhere', () => {
  const d = draw(load([pack(4, PROJECT)], NAMES));
  assert.deepEqual([d.tile, d.cover, d.tv, d.phone], Array(4).fill(['mine.jpg']));
  assert.deepEqual([d.back, d.tvBack], Array(2).fill(['mine-hero.jpg']));
  assert.deepEqual([d.wide, d.tvWide, d.phoneWide], Array(3).fill(['mine-grid.jpg']));
});

test('a pack with no project art shows the collage with Show Game Names on too', () => {
  assert.deepEqual(draw(load([pack()], NAMES)).tile, FOUR);
});

test('a single game still shows its game\'s art with Show Game Names on', () => {
  const solo = { id: 's', name: 'Port', game: 'Game', cover: 'game.jpg', hero: 'game-hero.jpg', grid: 'game-grid.jpg', ...PROJECT };
  const d = draw(load([solo], NAMES), 's');
  assert.deepEqual([d.tile, d.back, d.wide], [['game.jpg'], ['game-hero.jpg'], ['game-grid.jpg']]);
});

test('a pack\'s games keep their own art with Show Game Names on', () => {
  const p = pack(2, PROJECT);
  p.games[0].project_cover = 'g0-project.jpg';
  assert.deepEqual(draw(load([p], NAMES), 'p--g0').tile, ['c0.jpg']);
});

test('project art for another spot doesn\'t bring one game\'s cover back on the tile', () => {
  const d = draw(load([pack(4, { project_hero: 'mine-hero.jpg' })]));
  assert.deepEqual(d.tile, FOUR);
  assert.deepEqual(d.back, ['mine-hero.jpg']);
});

test('fewer than two covers: the pack\'s cover as before, else its name', () => {
  const one = pack(3);
  delete one.games[1].cover; delete one.games[2].cover;
  assert.deepEqual(draw(load([one])).tile, ['one-game.jpg']);
  const bare = load([Object.assign({}, one, { cover: '', hero: '', grid: '' })]);
  const html = bare.poster(vm.runInContext("byId('p')", bare));
  assert.deepEqual(pics(html), []);
  assert.match(html, /<span class="ph">Pack<\/span>/);
});

test('one game in several editions keeps its cover, and so does a single game', () => {
  const eds = pack(2);
  eds.games[1].edition_of = 'g0';
  const c = load([eds]);
  c.S.gameSets.p = { games: eds.games };
  assert.deepEqual(draw(c).tile, ['one-game.jpg']);
  assert.deepEqual(draw(load([{ id: 'p', name: 'Solo', cover: 'solo.jpg' }])).tile, ['solo.jpg']);
});

test('a pack\'s game shows its own cover, and with none its name, never the pack\'s', () => {
  const p = pack(3);
  delete p.games[2].cover;
  const c = load([p]);
  assert.deepEqual(draw(c, 'p--g0').tile, ['c0.jpg']);
  const d = draw(c, 'p--g2');
  for (const place of ['tile', 'wide', 'cover', 'back', 'tv', 'tvWide', 'tvBack', 'phone', 'phoneWide']) assert.deepEqual(d[place], [], place);
  assert.match(c.poster(c.a), /<span class="ph">Game 2<\/span>/);
});

test('an edition with no cover of its own still takes the recomp\'s: it\'s the same game', () => {
  const eds = pack(2);
  eds.games[1].edition_of = 'g0';
  delete eds.games[1].cover;
  const c = load([eds]);
  c.S.gameSets.p = { games: eds.games, editions: { g0: 'g1' } };
  c.wearEdition(eds);
  assert.equal(eds._edition, 'g1');
  assert.equal(eds.cover, 'one-game.jpg');
});

test('two or three covers fill the four places with no two alike side by side', () => {
  const c = load([]);
  assert.deepEqual([...c.wallOrder(['a', 'b'], 4, 2)], ['a', 'b', 'b', 'a']);
  assert.deepEqual([...c.wallOrder(['a', 'b', 'c'], 4, 2)], ['a', 'b', 'c', 'a']);
  assert.notEqual(c.wallOrder(FOUR, 32, 8)[8], 'c0.jpg', 'nor one cover down a whole column of the wall');
});

test('at most eight different covers, each once', () => {
  assert.equal(draw(load([pack(11)])).wall.length, 8);
  const same = pack(4);
  same.games[1].cover = 'c0.jpg';
  assert.deepEqual(draw(load([same])).wall, ['c0.jpg', 'c2.jpg', 'c3.jpg']);
});

test('the collage asks for the site\'s small copies, only when they scroll in, and is hidden from screen readers', () => {
  const p = pack();
  for (const g of p.games) g.cover = `https://recomplauncher.com/media/${g.id}.jpg`;
  const c = load([p]);
  c.S.thumbs = 'https://recomplauncher.com/api/thumb.php';
  const html = c.packFour(vm.runInContext("byId('p')", c), 160);
  assert.match(html, /^<span class="pack-four" aria-hidden="true">/);
  assert.equal((html.match(/thumb\.php\?f=g\d\.jpg&amp;w=160" alt="" loading="lazy"/g) || []).length, 4);
});

test('a tile with a collage keeps the pack\'s name for a screen reader', () => {
  const c = load([pack()]);
  c.a = vm.runInContext("byId('p')", c);
  assert.match(vm.runInContext("bp.poster(a, 'k')", c), /aria-label="Pack"/);
});
