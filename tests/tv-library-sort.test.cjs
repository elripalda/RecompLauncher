// Big Picture's Library comes in the order the player picked for the Library on the desktop (#271):
// tv.js pageLibrary with app.js's own sorting and measuring.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
// A function of the two files, or nothing when it isn't there.
const fn = (src, name) => (src.match(new RegExp(`^( *)function ${name}\\([^]*?^\\1}`, 'm')) || [''])[0];
const line = (src, name) => src.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0];

const GAMES = {
  wit: { id: 'wit', name: 'Witch Port', game: 'Battle Two', origin: 'n64' },
  ash: { id: 'ash', name: 'Ash Valley', game: 'Valley of Ash', origin: 'switch' },
  mon: { id: 'mon', name: 'Monument', game: 'Chronicles', origin: 'n64' },
  zed: { id: 'zed', name: 'Zed Later', game: 'Zed' },
  bay: { id: 'bay', name: 'Bay Later', game: 'Bay' },
};
const PLAYED = { wit: { last_played: 20, played_secs: 5 }, ash: { last_played: 30, played_secs: 7 }, mon: { last_played: 10, played_secs: 9 } };

// `picked`: the sort the player saved. `now`: the one the desktop's Library has at the moment.
function bigPicture(picked, now = picked || 'played') {
  const library = Object.fromEntries(Object.entries(PLAYED).map(([id, g]) => [id, { id, ...g }]));
  const c = vm.createContext({
    S: { jobs: {}, library, lib: { sort: now }, settings: { ui: { saved: { zed: 1, bay: 2 }, lib_sort: picked } } },
    TV: {}, parentId: (id) => id, N_: (s) => s, gameCount: (l) => l.length,
    byId: (id) => GAMES[id], libApp: (g) => GAMES[g.id], libRecs: () => Object.values(library), consolesOf: (a) => [a.origin], originName: (o) => ({ n64: 'Nintendo 64', switch: 'Nintendo Switch' })[o] || '',
    gamePlaytime: (a) => library[a.id], backdrop: () => '', bar: () => '', hints: () => '', region: String, t: (s) => s, esc: String, libView: (list) => list.map((a) => a.id).join(' '),
  });
  vm.runInContext([require('./play-order.cjs'), require('./added-games.cjs'), require('./library-tabs.cjs'), line(app, 'saved'), ...['savedItems', 'sortByConsole', 'sortLib'].map((n) => fn(app, n)), line(tv, 'installed'), fn(tv, 'libTabRow'), fn(tv, 'pageLibrary')].join('\n'), c);
  return c.pageLibrary().trim().split(' ');
}
const installed = (...sorts) => bigPicture(...sorts).slice(0, 3);

test('sorted A to Z on the desktop, Big Picture\'s Library is too', () => {
  assert.deepEqual(installed('az'), ['ash', 'mon', 'wit']);
});

test('sorted by the game each recomp is of', () => {
  assert.deepEqual(installed('game'), ['wit', 'mon', 'ash']);
});

test('sorted by the time played', () => {
  assert.deepEqual(installed('time'), ['mon', 'ash', 'wit']);
});

test('sorted by console', () => {
  assert.deepEqual(installed('console'), ['mon', 'wit', 'ash']);
});

test('with no sort picked, the game played last comes first', () => {
  assert.deepEqual(installed(), ['ash', 'wit', 'mon']);
});

test('See all on Home sorts the desktop\'s Library by last played for one visit, Big Picture keeps the saved order', () => {
  assert.deepEqual(installed('az', 'played'), ['ash', 'mon', 'wit']);
});

test('games saved for later still come after the installed ones', () => {
  assert.deepEqual(bigPicture('az').slice(3), ['bay', 'zed']);
});

// Sorted by size, with Big Picture's own draw() over a page that is only its text. `sizes`: what the
// core answers, in bytes, once arrive() is called. `known`: the sizes from an earlier look.
// `many`: that many games instead of the three, in the real grid() with its parts of three rows.
function sizedPage({ sizes = {}, known = null, view = 'library', many = 0 } = {}) {
  const added = Object.fromEntries(Array.from({ length: many }, (_, i) => [`g${1000 + i}`, {}]));
  const library = Object.fromEntries(Object.entries(many ? added : PLAYED).map(([id, g]) => [id, { id, path: '/games/' + id, ...g }]));
  const game = (id) => GAMES[id] || { id, name: id };
  const asked = [], drawn = [], scrolled = [], answers = [];
  const page = { html: '', on: null };
  const el = (key) => ({ dataset: { key }, closest: () => null, classList: { add: () => { page.on = key; }, remove: () => { page.on = null; }, contains: () => false } });
  const has = (key) => page.html.includes(`[${key}]`);
  const c = vm.createContext({
    S: { view: 'home', jobs: {}, library, disk: known, lib: { sort: 'size' }, settings: { ui: { saved: { zed: 1, bay: 2 }, lib_sort: 'size' } } },
    N_: (s) => s, gameCount: (l) => l.length,
    TV: { on: true, booting: false, flying: false, view, scrollY: 0, sheet: null, w: 1900 },
    byId: (id) => GAMES[id], libApp: (g) => game(g.id), libRecs: () => Object.values(library), parentId: (id) => id,
    invoke: (cmd) => { asked.push(cmd); return new Promise((ok, no) => answers.push({ ok, no })); },
    backdrop: () => '', bar: () => '', hints: () => '', region: String, t: (s) => s, esc: String, libView: (list) => (many ? c.grid(list, 'L') : list.map((a) => `[L:${a.id}]`).join(' ')),
    emptied: new Map(), SX: 60, evenCols: () => 7, poster: (a, key) => `[${key}]`,
    LAZY: new Map(), VIEWS: {}, pageHome: () => '[home]', GAMEVIEWS: [], root: {}, CSS: { escape: String }, performance: { now: () => 0 }, clearTimeout: () => {}, requestAnimationFrame: () => {},
    document: { createElement: () => ({ append: () => {}, set innerHTML(html) { page.html = html.trim(); drawn.push(page.html); } }) },
    stage: () => ({ replaceWith: () => {} }), $$: () => [], $: (q) => {
      const key = q.startsWith('.tv-region [data-f]') ? (page.html.match(/L:\w+/) || [])[0] : (q.match(/data-key="(L:\w+)"\]$/) || [])[1];
      return key && has(key) ? el(key) : null;
    },
    focused: () => page.on && el(page.on), setView: () => false, setScroll: (y) => scrolled.push(y),
    android: () => false, calm: () => true, entranceOf: () => '', libTone: () => null, sponsWatch: () => {},
    ...Object.fromEntries(['expandLib', 'ambient', 'fit', 'fitAll', 'movePill', 'moveTabPill', 'setTone', 'growGrid', 'edBar', 'keepInView', 'conTipSide', 'flowFront'].map((n) => [n, () => {}])),
  });
  c.window = c;
  const appCode = [line(app, 'saved'), line(app, 'MEASURE'), line(app, 'roomOf'), app.match(/^async function measureGames\([^]*?^}/m)[0], ...['savedItems', 'sortBySize', 'sortLib'].map((n) => fn(app, n))];
  const tvCode = [line(tv, 'installed'), fn(tv, 'libTabRow'), fn(tv, 'pageLibrary'), fn(tv, 'draw'), fn(tv, 'focus'), 'let lazyN = 0;', fn(tv, 'grid'), (tv.match(/^  window\.tvMeasured = [^]*?^  };$/m) || [''])[0], 'VIEWS.library = pageLibrary;'];
  vm.runInContext([require('./play-order.cjs'), require('./added-games.cjs'), require('./library-tabs.cjs'), ...appCode, ...tvCode].join('\n'), c);
  c.draw();
  const settled = () => new Promise(setImmediate);
  return {
    c, page, moveTo: (key) => c.focus(el(key)), asked, drawn, scrolled, order: () => page.html.replace(/\[L:(\w+)\]/g, '$1').split(' '),
    arrive: () => { answers.shift().ok({ sizes }); return settled(); },
    fail: () => { answers.shift().no(new Error('no')); return settled(); },
  };
}
const SIZES = { wit: 5, ash: 1, mon: 9 };

test('sorted by size with the sizes known, the biggest game comes first and the ones saved for later last', () => {
  assert.deepEqual(sizedPage({ known: SIZES }).order(), ['mon', 'wit', 'ash', 'bay', 'zed']);
});

test('the page is there before the sizes are, and puts itself in order once when they arrive', async () => {
  const p = sizedPage({ sizes: SIZES });
  assert.deepEqual(p.asked, ['game_sizes']);
  assert.deepEqual(p.order(), ['ash', 'mon', 'wit', 'bay', 'zed']);
  await p.arrive();
  assert.deepEqual(p.order(), ['mon', 'wit', 'ash', 'bay', 'zed']);
  assert.equal(p.drawn.length, 2);
  assert.equal(p.asked.length, 1);
});

test('the game the player is on and the scroll position stay when the sizes arrive', async () => {
  const p = sizedPage({ sizes: SIZES });
  p.moveTo('L:wit');
  p.c.TV.scrollY = 140;
  await p.arrive();
  assert.equal(p.order()[0], 'mon');
  assert.equal(p.page.on, 'L:wit');
  assert.deepEqual(p.scrolled, [140]);
});

test('a player who hasn\'t moved yet stays at the top, on the new first game', async () => {
  const p = sizedPage({ sizes: SIZES });
  assert.equal(p.page.on, 'L:ash');
  await p.arrive();
  assert.equal(p.page.on, 'L:mon');
});

test('a player who moved and came back to the first game stays on it', async () => {
  const p = sizedPage({ sizes: SIZES });
  p.moveTo('L:wit');
  p.moveTo('L:ash');
  await p.arrive();
  assert.equal(p.page.on, 'L:ash');
});

// Two hundred games, the last ones by name the biggest: the first ones go to the end of the list.
const MANY = { many: 200, sizes: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`g${1000 + i}`, i + 1])) };

test('in a long Library the player stays on their game, also when it goes far down the list', async () => {
  const p = sizedPage(MANY);
  p.moveTo('L:g1010');
  await p.arrive();
  assert.equal(p.page.on, 'L:g1010');
});

test('with the options of a game open, a long Library still has that game once they close', async () => {
  const p = sizedPage(MANY);
  p.moveTo('L:g1010');
  p.c.topSheet = () => null;
  p.c.TV.sheet = { prev: 'L:g1010' };
  await p.arrive();
  assert.match(p.page.html, /\[L:g1010\]/);
});

test('in a long Library a player who hasn\'t moved stays at the top, with only the first rows drawn', async () => {
  const p = sizedPage(MANY);
  await p.arrive();
  assert.equal(p.page.on, 'L:g1199');
  assert.equal(p.page.html.match(/\[L:/g).length, 7 * 9);
});

test('a game whose size can\'t be read comes after the others, still before the ones saved for later', async () => {
  const p = sizedPage({ sizes: { wit: 5, mon: 9 } });
  await p.arrive();
  assert.deepEqual(p.order(), ['mon', 'wit', 'ash', 'bay', 'zed']);
});

test('when nothing can be measured the page still has every game', async () => {
  const p = sizedPage();
  await p.fail();
  assert.deepEqual(p.order(), ['ash', 'mon', 'wit', 'bay', 'zed']);
});

test('sizes that arrive on another page leave it alone, and the Library is in order on the way back', async () => {
  const p = sizedPage({ sizes: SIZES });
  p.c.TV.view = 'home';
  p.c.draw();
  await p.arrive();
  assert.equal(p.drawn.length, 2);
  assert.equal(p.page.html, '[home]');
  p.c.TV.view = 'library';
  p.c.draw();
  assert.deepEqual(p.order(), ['mon', 'wit', 'ash', 'bay', 'zed']);
  assert.equal(p.asked.length, 1);
});

test('sizes that arrive after Big Picture was left draw nothing in it', async () => {
  const p = sizedPage({ sizes: SIZES });
  p.c.TV.on = false;
  await p.arrive();
  assert.equal(p.drawn.length, 1);
});

test('sorted any other way nothing is measured', () => {
  const p = sizedPage({ view: 'home' });
  p.c.S.settings.ui.lib_sort = 'az';
  p.c.TV.view = 'library';
  p.c.draw();
  assert.equal(p.asked.length, 0);
});
