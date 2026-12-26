// Big Picture covers the whole window, so the desktop page isn't built behind it: not when something
// changes, and not while the launcher starts into it. The page is there again once Big Picture is
// left, and when it couldn't open.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8');
const app = read('app.js'), tv = read('tv.js');

function between(src, from, to) {
  const at = src.indexOf(from), end = to ? src.indexOf(to, at) : src.length;
  assert.ok(at >= 0 && end > at, from);
  return src.slice(at, end);
}
const fn = (name) => between(app, `function ${name}(`, '\n}\n') + '\n}';
const DRAWS = ['render', 'startDraw', 'pageError'].map(fn).join('\n');
// The way into Big Picture and out of it, up to where the start scene begins.
const TV_WAYS = between(tv, '  async function enter() {', '  function boot() {');
// The launcher's start, which runs as soon as the file is read, and what comes after it.
const START = between(app, 'const starting = (async function start() {');

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'await', 'async']);

// A launcher set to open in Big Picture. `pages` has every desktop page it drew: 'Loading' before the
// list of games is in, 'Home' after it. What isn't replaced through `parts` does nothing.
function launcher(parts = {}) {
  const main = { dataset: {}, scrollTop: 0, innerHTML: '' };
  const el = { classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, style: {} };
  const c = {
    pages: [], themes: 0, TV: { on: false },
    S: { os: 'linux', view: 'home', settings: { setup_done: true, start_in_tv: true }, library: {}, lib: {} },
    window: {}, root: el, document: { readyState: 'complete', body: el }, console: { error() {}, warn() {} },
    $: (sel) => (sel === '#main' ? main : sel === '#offline' ? {} : null),
    pageHome: () => { const page = c.S.cat ? 'Home' : 'Loading'; c.pages.push(page); return page; },
    morph: (box, html) => { box.innerHTML = html; },
    paintTheme: () => { c.themes++; },
    startsInTV: () => c.S.settings.start_in_tv,
    loadCatalog: async () => { c.S.cat = { apps: [] }; },
    W: { setFullscreen: async () => {} }, performance, setTimeout() {}, askData() {},
    ...parts,
  };
  for (const [, name] of `${DRAWS}\n${TV_WAYS}\n${START}`.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (!KEYWORDS.has(name) && !(name in c) && !(name in globalThis)) c[name] = async () => null;
  }
  c.phoneBp = c.android = c.scrollAnchor = () => null;
  vm.createContext(c);
  vm.runInContext(`${DRAWS}\n${TV_WAYS}`, c);
  c.main = main;
  c.start = () => vm.runInContext(`${START}\nstarting`, c);
  return c;
}
const settle = () => new Promise((done) => setImmediate(done));

test('something changing behind Big Picture draws no desktop page, and the theme is kept', async () => {
  const c = launcher();
  await c.window.enterTV();
  c.render(true);
  assert.deepEqual(c.pages, []);
  assert.equal(c.themes, 1);
});

test('leaving Big Picture draws the desktop page, once', async () => {
  const c = launcher();
  await c.window.enterTV();
  c.render(true);
  await c.window.leaveTV();
  assert.deepEqual(c.pages, ['Loading']);
});

test('a start into Big Picture doesn\'t draw the desktop page with the games on it', async () => {
  const c = launcher({ homeSync: () => c.render(true) });
  await c.start();
  await settle();
  assert.equal(c.TV.on, true);
  assert.deepEqual(c.pages, ['Loading']);
});

test('a start without Big Picture to open draws the desktop page after all', async () => {
  const c = launcher();
  delete c.window.startTV;
  await c.start();
  await settle();
  assert.equal(c.main.innerHTML, 'Home');
});

test('a start that stops before Big Picture opens draws the desktop page after all', async () => {
  const c = launcher({ loadTrending: () => { throw new Error('no chart'); } });
  await assert.rejects(c.start(), /no chart/);
  await settle();
  assert.equal(c.main.innerHTML, 'Home');
});

test('Big Picture that can\'t start goes back to the desktop page', async () => {
  const c = launcher({ boot: () => { throw new Error('no scene'); } });
  await c.window.enterTV();
  assert.equal(c.TV.on, false);
  assert.equal(c.window.tvWhere().starting, false);
  assert.deepEqual(c.pages, ['Loading']);
});

test('Big Picture left during its start scene isn\'t starting anymore', async () => {
  const c = launcher();
  await c.window.enterTV();
  assert.equal(c.window.tvWhere().starting, true);
  await c.window.leaveTV();
  assert.equal(c.window.tvWhere().starting, false);
});

test('the same on Android, where the phone layout comes back', async () => {
  const c = launcher({ touchHere: () => true });
  c.android = () => true;
  await c.window.enterTV();
  assert.equal(c.window.tvWhere().starting, true);
  await c.window.leaveTV();
  assert.equal(c.window.tvWhere().starting, false);
});
