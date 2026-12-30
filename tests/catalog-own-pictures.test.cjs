// A cover the player picked shows in the Catalog, on Home and in Big Picture from the first draw, not
// only once the game's page was opened. app.js's own code: the catalog's list (visible, index), the
// pictures (applyCover) and Discover's list, with Big Picture's list from tv.js. games.js and
// customize.js run as they are, and so does adopt.js's Project association window.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
const between = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return app.slice(start, end);
};
const CODE = [
  between('const all = () => (S.cat', 'async function hideGame('),
  between('let IDX = {', '// The developer behind a recomp'),
  between('const verGroup = (a)', '// Why the store recommends'),
  between('function leadOf(', 'const forOS = '),
  between('// Discover by game: one tile', 'const RUNS_ICO'),
  between('function isPackPage(', '// Whether the picture a pack'),
  read('app.js').match(/^const soonLast = .*$/m)[0],
  read('tv.js').match(/^ {2}const findable = .*\r?\n {2}const pool = .*$/m)[0],
  read('games.js'), read('customize.js'), read('adopt.js').match(/^function projectPicker\([\s\S]*?^}$/m)[0],
].join('\n');

// The catalog as the site sends it: Hopper, with a look of its project's own, two versions of Racer,
// and Duo with two games in it.
const list = () => ({
  apps: [
    { id: 'hopper', name: 'Hopper Recomp', game: 'Hopper', cover: 'hopper.jpg', project_cover: 'hopper-project.jpg' },
    { id: 'racer', name: 'Racer Recomp', game: 'Racer', title: 'racer', cover: 'racer.jpg' },
    { id: 'racer-neo', name: 'Racer Neo', game: 'Racer', title: 'racer', cover: 'neo.jpg' },
    { id: 'plain', name: 'Plain Recomp', game: 'Plain', cover: 'plain.jpg' },
    { id: 'duo', name: 'Duo Recomp', game: 'Duo', cover: 'duo.jpg', games: [{ id: 'sw', name: 'Duo' }, { id: 'ps', name: 'Duo' }] },
  ],
  titles: [{ id: 'racer', name: 'Racer', pick: 'pc:racer', pc: ['racer', 'racer-neo'] }],
  developers: [],
});

// The launcher just started, with these kept pictures (S.arts) and settings.
// `core` answers what the launcher asks its core.
function start({ arts = {}, ui = {}, core = {} } = {}) {
  const yes = () => true, same = (l) => l, nothing = () => {};
  // The window on screen: its buttons' handler, and the parts of it a test reads.
  let press = null;
  const part = () => ({ dataset: {}, classList: { add: nothing, toggle: nothing }, addEventListener(type, f) { this[type] = f; }, focus: nothing, value: '', innerHTML: '' });
  const parts = {};
  const c = vm.createContext({
    S: { os: 'windows', cat: list(), settings: { ui }, arts, library: {}, builds: {}, q: '', find: { sort: 'popular' } },
    isAI: () => false, forOS: yes, hiddenByProton: yes, showOk: yes, runsFits: yes, keepEnded: yes, runsPick: () => '', onConsole: yes, sfold: (s) => s,
    byDl: () => 0, byDlConsolesFirst: () => 0, recompCount: (l) => l.length, turnkeyFirst: same, N_: (s) => s,
    t: (s) => s, tf: (s) => s, esc: (s) => s, XMARK: '', window: {}, document: {}, addEventListener: nothing, MutationObserver: class { observe() {} }, toast: nothing, render: nothing, fail: (e) => { throw e; },
    invoke: async (cmd, args) => (core[cmd] ? core[cmd](args) : null),
    modal: (html, f) => { press = f; return part(); },
    // The frame a picture is dragged in isn't drawn here.
    $: (sel) => (sel === '#cz-stage' ? null : (parts[sel] = parts[sel] || part())), $$: () => [],
  });
  vm.runInContext(`${CODE}\nObject.assign(this, { visible, discoverList, pool, projectPicker });`, c);
  const cover = (apps, id) => apps.find((a) => a.id === id).cover;
  return {
    S: c.S, catalog: (id) => cover(c.discoverList(), id), home: (id) => cover(c.visible(), id), bigPicture: (id) => cover(c.pool(), id),
    customize: (id) => c.window.customizeModal(id), projectPicker: () => c.projectPicker('', '', nothing),
    part: (sel) => parts[sel], press: (x) => press({ dataset: { x } }, nothing),
  };
}

test('a cover the player picked shows in the Catalog right after the start', () => {
  assert.equal(start({ arts: { plain: { cover_file: '/covers/plain.jpg' } } }).catalog('plain'), 'local:/covers/plain.jpg');
});

test('and on Home', () => {
  assert.equal(start({ arts: { plain: { cover_file: '/covers/plain.jpg' } } }).home('plain'), 'local:/covers/plain.jpg');
});

test('and in Big Picture', () => {
  assert.equal(start({ arts: { plain: { cover_file: '/covers/plain.jpg' } } }).bigPicture('plain'), 'local:/covers/plain.jpg');
});

test('a cover picked for every version shows on each of them', () => {
  const x = start({ arts: { 'game--racer': { cover_file: '/covers/racer.jpg' } } });
  assert.equal(x.home('racer'), 'local:/covers/racer.jpg');
  assert.equal(x.home('racer-neo'), 'local:/covers/racer.jpg');
});

test('a new list from the site wears it too', () => {
  const x = start({ arts: { plain: { cover_file: '/covers/plain.jpg' } } });
  x.catalog('plain');
  x.S.cat = list();
  assert.equal(x.catalog('plain'), 'local:/covers/plain.jpg');
});

test('a picture taken away again gives the catalog\'s back', () => {
  const x = start({ arts: { plain: { cover_file: '/covers/plain.jpg' } } });
  x.catalog('plain');
  x.S.arts = {};
  assert.equal(x.catalog('plain'), 'plain.jpg');
});

test('a game the player set nothing for keeps the catalog\'s cover', () => {
  assert.equal(start({ arts: { hopper: { cover_file: '/covers/hopper.jpg' } } }).catalog('plain'), 'plain.jpg');
});

test('a recomp\'s own look shows right after the start, as on its page', () => {
  assert.equal(start().catalog('hopper'), 'hopper-project.jpg');
});

test('turning Show Game Names on shows the games\' covers', () => {
  const x = start();
  x.home('hopper');
  x.S.settings = { ui: { game_names: true } };
  assert.equal(x.home('hopper'), 'hopper.jpg');
});

test('drawing again with nothing changed doesn\'t go through the whole catalog again', () => {
  const x = start();
  let looks = 0;
  Object.defineProperty(x.S.cat.apps[3], 'project_cover', { get: () => { looks++; return ''; } });
  x.home('plain');
  const first = looks;
  x.home('plain');
  assert.equal(looks, first);
});

// art.rs: the usual picture again. The kept record goes with its last picture, and so does its file.
const artSave = () => ({ art_only: true });

test('a cover taken away from every version is gone from each of them', async () => {
  const mine = { cover_file: '/covers/racer.jpg' };
  const x = start({ arts: { 'game--racer': { ...mine }, racer: { ...mine }, 'racer-neo': { ...mine } }, core: { art_save: artSave } });
  assert.equal(x.home('racer'), 'local:/covers/racer.jpg');
  await x.customize('racer-neo');
  x.part('#cz-every').checked = true;
  x.part('#cz-every').change();
  await x.press('reset');
  await x.press('save');
  assert.equal(x.home('racer-neo'), 'neo.jpg');
  assert.equal(x.home('racer'), 'racer.jpg');
  assert.equal(x.catalog('racer'), 'racer.jpg');
});

test('a cover taken away from a game in several editions doesn\'t come back with the next install', () => {
  const x = start({ arts: { duo: { cover_file: '/covers/duo.jpg' } } });
  assert.equal(x.home('duo'), 'local:/covers/duo.jpg');
  // That its two games are one in two editions is only known now, after the first draw.
  x.S.sup = { duo: { file: { games: [{ id: 'sw', name: 'Duo', console: 'switch' }, { id: 'ps', name: 'Duo', console: 'ps4', edition_of: 'sw' }] } } };
  x.S.supV = 1;
  assert.equal(x.home('duo'), 'local:/covers/duo.jpg');
  x.S.arts = {};
  assert.equal(x.home('duo'), 'duo.jpg');
  x.S.library = { hopper: { id: 'hopper' } };
  assert.equal(x.home('duo'), 'duo.jpg');
});

test('Project association lists the recomps by their own names with Show Game Names on', () => {
  const x = start({ ui: { game_names: true } });
  for (const a of x.S.cat.apps) a.repo = `someone/${a.id}`;
  x.home('racer');
  x.projectPicker();
  const shown = x.part('#project-choice').innerHTML;
  assert.match(shown, /Racer Neo — someone\/racer-neo/);
  assert.match(shown, /Racer Recomp — someone\/racer</);
});
