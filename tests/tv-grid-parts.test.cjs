// Big Picture's long grids: they come in parts of three rows, and only the parts near the view hold
// their covers, so moving down a long Catalog stays as quick as at its top.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const covers = (html) => (html.match(/<i /g) || []).length;

const COLS = 7, PART = 1200.5, H = 1000;
const FUNCTIONS = ['grid', 'growGrid', 'gamesIn', 'emptyParts', 'refillPart', 'topIn', 'startGlideAt', 'keepNearbyCovers'];

function launcher() {
  const c = vm.createContext({
    TV: { w: 1900, view: 'discover' }, SX: 60, LAZY: new Map(), emptied: new Map(), cols: COLS, evenCols: () => c.cols, poster: (a, key) => `<i ${key}>`,
    $$: () => c.grids.flatMap((g) => g.children), $: () => c.focus, fitAll: (p) => { p.fitted = true; },
    getComputedStyle: (el) => ({ height: PART + 'px', transform: el.shown }), DOMMatrixReadOnly: function (t) { this.m42 = +t; },
    grids: [], focus: null,
  });
  vm.runInContext('let lazyN = 0;' + FUNCTIONS.map(fn).join('\n'), c);
  c.sc = { parentElement: { clientHeight: H }, style: { transition: 'glide' }, shown: '0', getBoundingClientRect() {} };
  return c;
}

function part(c, g, html) {
  const p = {
    innerHTML: html, style: {}, offsetHeight: PART, offsetParent: c.sc, parentElement: g, still: false,
    get childElementCount() { return covers(p.innerHTML); },
    get offsetTop() { return g.top + g.children.indexOf(p) * PART; },
    classList: { add: (x) => { p[x] = true; } }, closest: () => p,
  };
  g.children.push(p);
}

function put(c, n, key = 'D', top = 0) {
  const html = c.grid(Array.from({ length: n }, (_, i) => ({ id: 'g' + i })), key);
  const lazy = html.match(/data-lazy="(\w+)"/)[1];
  const drawn = [...html.matchAll(/<div class="tv-grid [^>]*?(?:;height:([\d.]+px))?">(.*?)<\/div>/g)];
  const g = { top, dataset: { lazy }, children: [], get lastElementChild() { return g.children.at(-1); }, insertAdjacentHTML: (_, x) => part(c, g, x) };
  for (const [, height, inside] of drawn) {
    part(c, g, inside);
    if (height) g.children.at(-1).style.height = height;
  }
  c.grids.push(g);
  return g;
}

const filled = (g) => g.children.flatMap((p, i) => (p.childElementCount ? [i] : []));
const focusOn = (c, g, i) => { c.focus = { offsetTop: 0, offsetParent: g.children[i] }; };

function deep() {
  const c = launcher();
  const g = put(c, 1000);
  for (let i = 3; i < 40; i++) c.growGrid(g.lastElementChild);
  assert.equal(g.children.length, 40);
  return { c, g };
}

function moveTo(c, g, y, instant = true) {
  focusOn(c, g, Math.floor(y / PART));
  c.keepNearbyCovers(c.sc, y, instant);
  c.sc.shown = String(-y);
}

test('a short grid holds all its covers', () => {
  const c = launcher();
  const html = c.grid(Array.from({ length: COLS * 10 }, (_, i) => ({ id: 'g' + i })), 'D');
  assert.equal(covers(html), COLS * 10);
  assert.equal(c.LAZY.size, 0);
});

test('a long grid starts with nine rows and gets three more in its last two parts', () => {
  const c = launcher();
  const g = put(c, 500);
  assert.equal(g.children.reduce((n, p) => n + p.childElementCount, 0), COLS * 9);
  c.growGrid(g.children[0]);
  assert.equal(g.children.length, 3);
  c.growGrid(g.children[1]);
  assert.equal(g.children.length, 4);
  assert.ok(g.children[3].fitted && g.children[3].still);
});

test('a grid stops growing at its last cover', () => {
  const c = launcher();
  const g = put(c, COLS * 11);
  for (let i = 0; i < 5; i++) c.growGrid(g.lastElementChild);
  assert.equal(g.children.reduce((n, p) => n + p.childElementCount, 0), COLS * 11);
});

test('parts far from the view give up their covers and keep their exact height', () => {
  const { c, g } = deep();
  moveTo(c, g, 12000);
  assert.deepEqual(filled(g), [8, 9, 10, 11, 12]);
  assert.equal(g.children[0].style.height, '1200.5px');
});

test('a part gets its own covers back, fitted and without playing its way in again', () => {
  const { c, g } = deep();
  moveTo(c, g, 12000);
  moveTo(c, g, 0);
  const [p] = g.children;
  assert.deepEqual(filled(g), [0, 1, 2]);
  assert.ok(p.innerHTML.startsWith('<i D:g0>'));
  assert.equal(p.style.height, '');
  assert.ok(p.fitted && p.still);
  assert.match(css, /\.tv-parts>\.tv-grid\.still>\*\{animation:none!important\}/);
});

test('covers a part gets back are loaded before their row comes into view', () => {
  const { c, g } = deep();
  c.poster = (a, key) => `<i ${key}><img src="${a.id}.jpg" loading="lazy">`;
  moveTo(c, g, 12000);
  moveTo(c, g, 0);
  assert.match(g.children[1].innerHTML, /<img src="g21\.jpg">/);
  assert.doesNotMatch(g.children[1].innerHTML, /lazy/);
});

test('games reached in a wide window are still there after it gets narrow again', () => {
  const c = launcher();
  c.cols = 5;
  for (let g = put(c, 80), i = 3; i < 5; i++) c.growGrid(g.lastElementChild);
  c.cols = 7;
  assert.equal(filled(put(c, 80)).length, 4);
  c.cols = 5;
  assert.equal(put(c, 80).children.reduce((n, p) => n + p.childElementCount, 0), 80);
});

test('games shown in a window wide enough for a short grid are still there after it gets narrow again', () => {
  const c = launcher();
  put(c, 89);
  c.cols = 9;
  c.grid(Array.from({ length: 89 }, (_, i) => ({ id: 'g' + i })), 'D');
  c.cols = 7;
  assert.equal(put(c, 89).children.reduce((n, p) => n + p.childElementCount, 0), 89);
});

test('a long grid is another element than a short one, so patching a page never mixes their cells', () => {
  const c = launcher();
  const html = (n) => c.grid(Array.from({ length: n }, (_, i) => ({ id: 'g' + i })), 'D');
  assert.notEqual(html(10).match(/^<(\w+)/)[1], html(500).match(/^<(\w+)/)[1]);
});

function drawnAgain(backTo, change = () => {}) {
  const { c, g } = deep();
  moveTo(c, g, 12000);
  c.LAZY.clear();
  c.grids.length = 0;
  c.focus = null;
  c.TV.backTo = backTo;
  change(c);
  return { c, g: put(c, 1000) };
}

test('a page drawn again holds only the covers it had near the game you come back to', () => {
  const { c, g } = drawnAgain('D:g215');
  assert.deepEqual(filled(g), [8, 9, 10, 11, 12]);
  assert.equal(g.children[0].style.height, PART + 'px');
  moveTo(c, g, 12000);
  assert.deepEqual(filled(g), [8, 9, 10, 11, 12]);
});

test('the game you come back to has its cover, however far away it is', () => {
  const { c, g } = drawnAgain('D:g800');
  assert.deepEqual(filled(g), [8, 9, 10, 11, 12, 38]);
  moveTo(c, g, 38 * PART);
  assert.deepEqual(filled(g), [36, 37, 38, 39]);
});

test('a page drawn again has all its covers when the focus goes elsewhere or their size is not known', () => {
  for (const [backTo, change] of [
    [null], ['g:@filter'], ['D:gone'],
    ['D:g215', (c) => { c.TV.w = 1200; }],
    ['D:g215', (c) => c.emptied.clear()],
  ]) assert.equal(filled(drawnAgain(backTo, change).g).length, 40);
});

test('rows that hold other games now are drawn with their covers', () => {
  const { c } = drawnAgain('D:g215');
  c.grids.length = 0;
  const list = Array.from({ length: 1000 }, (_, i) => ({ id: 'g' + (i === 30 ? 'new' : i) }));
  const parts = c.grid(list, 'D').split('<div class="tv-grid').slice(1);
  assert.deepEqual(parts.flatMap((x, i) => (covers(x) ? [i] : [])), [1, 8, 9, 10, 11, 12]);
});

test('coming back to the page of an open sheet or a focus that was lost draws every cover', () => {
  assert.match(fn('draw'), /TV\.backTo = TV\.sheet \|\| TV\.parked \? null : prevKey \|\| TV\.focusKey;/);
});

test('a page drawn again fits only the names left once the far covers are gone', () => {
  const draw = fn('draw');
  const order = ["fitAll(root, '.tv-parts')", 'focus(want, true)', "$$('.tv-parts', fresh)) fitAll(g)"].map((x) => draw.indexOf(x));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2]);
  const name = (inGrid) => ({ closest: () => inGrid || null });
  const names = [name(false), name(true)], reset = [];
  const c = vm.createContext({ root: {}, FIT: [['.tv-name', 15]], $$: () => names, fitReset: (el) => reset.push(el), fitName() {} });
  vm.runInContext(fn('fitAll'), c);
  c.fitAll(c.root, '.tv-parts');
  assert.deepEqual(reset, [names[0]]);
  c.fitAll();
  assert.equal(reset.length, 3);
});

test('every part a fling passes holds its covers', () => {
  const { c, g } = deep();
  moveTo(c, g, 12000);
  moveTo(c, g, 5000, false);
  assert.deepEqual(filled(g), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(c.sc.style.transform, undefined);
});

test('a glide turned around halfway starts from what is on screen', () => {
  const { c, g } = deep();
  moveTo(c, g, 12000);
  moveTo(c, g, 5000, false);
  c.sc.shown = '-9000';
  moveTo(c, g, 12000, false);
  assert.deepEqual(filled(g), [5, 6, 7, 8, 9, 10, 11, 12]);
});

test('a jump across the list glides only the last eight screens', () => {
  const { c, g } = deep();
  moveTo(c, g, 40000);
  moveTo(c, g, 0, false);
  assert.deepEqual(filled(g), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(c.sc.style.transform, 'translateY(-8000px)');
  assert.equal(c.sc.style.transition, 'glide');
});

test('the rows around the focus stay when a finger drags the page away from it', () => {
  const { c, g } = deep();
  focusOn(c, g, 2);
  c.keepNearbyCovers(c.sc, 24000, true);
  assert.deepEqual(filled(g), [1, 2, 3, 18, 19, 20, 21, 22]);
});

test('every long grid on the page is kept light', () => {
  const c = launcher();
  const main = put(c, 200), ended = put(c, 200, 'DE', 20000);
  for (const g of [main, ended]) for (let i = 3; i < 10; i++) c.growGrid(g.lastElementChild);
  focusOn(c, ended, 5);
  c.keepNearbyCovers(c.sc, 26000, true);
  assert.deepEqual(filled(main), []);
  assert.deepEqual(filled(ended), [3, 4, 5, 6, 7]);
});

test('a page out of sight, with no height, is left as it is', () => {
  const { c, g } = deep();
  c.sc.parentElement.clientHeight = 0;
  moveTo(c, g, 12000);
  assert.equal(filled(g).length, 40);
});

test('the start-up screen draws a Japanese character, so its font is ready for the Catalog', () => {
  const root = {};
  const c = vm.createContext({ root, sfx() {}, esc: String, t: String, fit() {}, S: { news: [] }, TV: {}, performance, $: () => ({ isConnected: false }) });
  vm.runInContext(fn('boot'), c);
  c.boot();
  assert.match(root.innerHTML, /<span class="fontload" aria-hidden="true">[\u4e00-\u9fff]<\/span>/);
  assert.doesNotMatch(css.match(/\.tv-boot \.fontload\{([^}]*)\}/)[1], /display:none|visibility/);
});
