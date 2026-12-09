// Boxes that show a cover small ask for the site's small copy of it, not the 600 x 900 original.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), adopt = read('adopt.js'), firstrun = read('firstrun.js'), tv = read('tv.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (src, re) => src.match(re)[0];
// A function inside tv.js's wrapper, two spaces in.
const inner = (src, name) => src.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

// Every cover on the site is a 600 x 900 picture in its /media folder.
const COVER = 'https://recomplauncher.com/media/pc-game-cover-1a2b3c4d.jpg';
const small = (w) => `https://recompstore.com/api/thumb.php?f=pc-game-cover-1a2b3c4d.jpg&w=${w}`;

// The real picture helpers from app.js, on a screen with `dpr` pixels per CSS pixel.
function context(dpr, more) {
  const c = vm.createContext(Object.assign({
    S: { site: 'https://recomplauncher.com', thumbs: 'https://recompstore.com/api/thumb.php', library: {}, setup: {}, settings: { ui: {} } },
    window: { devicePixelRatio: dpr }, devicePixelRatio: dpr, LOADED: new Set(), T: { core: {} },
    t: (s) => s, tf: (s) => s, tn: (n, one, many) => (n === 1 ? one : many), N_: (s) => s,
  }, more));
  for (const name of ['esc', 'webUrl', 'THUMB_RE', 'THUMB_W', 'thumbW', 'thumbOf', 'sharpOf', 'media', 'cssUrl', 'pic']) {
    vm.runInContext(line(app, new RegExp(`^const ${name} = .*$`, 'm')), c);
  }
  return c;
}
// The pictures a piece of the page asks for: its images and CSS backgrounds.
const pictures = (html) => [...html.matchAll(/<img src="([^"]*)"|url\('([^']*)'\)/g)].map((m) => (m[1] || m[2]).replace(/&amp;/g, '&'));
const game = (cover) => (id) => (id === 'game' ? { id, name: 'Game', cover, repo: 'dev/game' } : null);

// The adopt window: one row per game found on the PC, its cover 44 px wide.
function adoptRow(dpr, cover = COVER) {
  const c = context(dpr, { byId: game(cover) });
  vm.runInContext([line(adopt, /^const FROM_WORD = .*$/m), line(adopt, /^function adoptName\(.*$/m), line(adopt, /^function adoptKey\(.*$/m), fn(adopt, 'adoptRow')].join('\n'), c);
  return pictures(c.adoptRow({ id: 'game', path: '/games/game', from: 'launcher', tag: 'v1.0', on: true }, 0));
}

test('the adopt window shows the small copy of each cover', () => {
  assert.deepEqual(adoptRow(1), [small(160)]);
});

test('the adopt window keeps the small copy on a high-DPI screen: 44 px at 3x is still under 160', () => {
  assert.deepEqual(adoptRow(3), [small(160)]);
});

test('a cover that is not on the site is shown as it is', () => {
  const own = 'https://raw.githubusercontent.com/dev/game/main/cover.png';
  assert.deepEqual(adoptRow(1, own), [own]);
});

// Settings, Bring Your Games: the games it's sure about, one row each, the cover 44 px wide.
function bringList(dpr) {
  const c = context(dpr, { byId: game(COVER), isSaved: () => false });
  vm.runInContext([line(adopt, /^const FROM_WORD = .*$/m), line(adopt, /^const MIG = .*$/m), line(adopt, /^function adoptKey\(.*$/m),
    fn(adopt, 'adoptRowKey'), fn(adopt, 'migGroups'), fn(adopt, 'migratePage')].join('\n'), c);
  vm.runInContext("MIG.list = [{ id: 'game', sure: true, path: '/games/game', from: 'launcher', tag: 'v1.0' }]", c);
  return pictures(c.migratePage((title, body) => body));
}

test('Bring Your Games lists each game with the small copy of its cover', () => {
  assert.deepEqual(bringList(1), [small(160)]);
});

// The first-run window: up to six covers, 94 px wide.
function firstRunCovers(dpr) {
  const c = context(dpr);
  vm.runInContext(line(firstrun, /^  const covers = .*$/m).trim(), c);
  return pictures(vm.runInContext('covers', c)([{ name: 'Game', cover: COVER }]));
}

test('the first-run window shows the small copy of each cover', () => {
  assert.deepEqual(firstRunCovers(1), [small(160)]);
});

test('the first-run window takes a larger copy on a high-DPI screen, still under the original', () => {
  assert.deepEqual(firstRunCovers(2), [small(256)]);
  assert.deepEqual(firstRunCovers(3), [small(320)]);
});

// The setup window: the cover, blurred, glows behind each of its pages.
function setupGlow(stage) {
  const box = { dataset: {}, classList: { add() {}, remove() {} }, innerHTML: '', firstChild: null };
  const c = context(1, {
    SU: { el: {}, stage, id: 'game', named: {}, result: {} },
    byId: game(COVER), document: { activeElement: null }, $: (sel) => (sel === '.modal' ? box : null),
    XMARK: '', CHECK: '', PLAY: '', ssFocusKey: () => '', stepsShell: () => '', runtimeFetch() {}, stepsCopySync() {},
    suDrive: { start() {}, stop() {} }, suTickStop() {}, gameMediaHtml: () => '',
  });
  vm.runInContext(fn(app, 'ssDraw') + fn(app, 'suDraw'), c);
  vm.runInContext('suDraw()', c);
  return pictures(box.innerHTML);
}

test('the setup window glows with the small copy', () => {
  assert.deepEqual(setupGlow('steps'), [small(160)]);
});

test('the game page behind the setup window glows with that same copy, so it is loaded already', () => {
  const amb = app.match(/<div class="gp-amb">\$\{(pic\(.*?\))\}<\/div>/)[1];
  const html = vm.runInContext(`(() => { const a = { cover: ${JSON.stringify(COVER)} }; return ${amb}; })()`, context(1));
  assert.deepEqual(pictures(html), [small(160)]);
});

test('every later page of the setup window glows with the same small copy', () => {
  assert.deepEqual(setupGlow('ready'), [small(160)]);
});

// Big Picture's profile pages: your own and another player's, each game's cover in a grid.
function profileCovers() {
  const c = context(1, { byId: (id) => (id === 'game' ? { id, cover: COVER } : null) });
  const arrows = [...tv.matchAll(/^    const cover = \(g\) => .*$/gm)].map((m) => m[0].trim());
  assert.equal(arrows.length, 2, 'your profile and another player\'s');
  return arrows.map((src) => vm.runInContext(`(() => { ${src} return cover; })()`, c));
}

test('Big Picture profiles show the copy its posters use, for a game in the catalog', () => {
  for (const cover of profileCovers()) assert.deepEqual(pictures(cover({ id: 'game' })), [small(400)]);
});

test('Big Picture profiles show the copy its posters use, for a cover only the website sent', () => {
  for (const cover of profileCovers()) assert.deepEqual(pictures(cover({ id: 'gone', cover: '/media/pc-game-cover-1a2b3c4d.jpg' })), [small(400)]);
});

// Big Picture's Storage: every installed game, its cover 58 px wide beside its size.
function storage() {
  const c = context(1, {
    TV: { sizes: { sizes: { game: 2e9 }, drives: [] }, on: true, view: 'storage' },
    installed: () => [{ a: { id: 'game', name: 'Game', cover: COVER }, g: { id: 'game', path: '/games/game' } }],
    invoke: async () => ({}), fmtB: (n) => `${n} B`, backdrop: () => '', gameBar: () => '', region: (h) => h, pageHead: () => '', hints: () => '', draw() {},
  });
  vm.runInContext(inner(tv, 'pageStorage'), c);
  return pictures(c.pageStorage());
}

test('Big Picture Storage shows the copy its posters use', () => {
  assert.deepEqual(storage(), [small(400)]);
});
