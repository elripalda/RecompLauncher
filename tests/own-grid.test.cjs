const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), cz = read('customize.js');
const lib = fs.readFileSync(path.join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');

// Customize's kinds of picture, out of customize.js.
function kinds() {
  const start = cz.indexOf('const KINDS = [');
  const end = cz.indexOf('];', start) + 2;
  return new Function('N_', `${cz.slice(start, end)} return KINDS;`)((s) => s);
}

test('Customize has a Grid tab, framed at Steam\'s wide size', () => {
  const g = kinds().find((k) => k.k === 'grid');
  assert.ok(g);
  assert.deepEqual([g.label, g.w, g.h, g.fill, g.type, g.sgdb], ['Grid', 920, 430, true, 'image/jpeg', 'grids']);
});

test('The Grid tab sits next to the cover', () => {
  assert.deepEqual(kinds().map((k) => k.k), ['cover', 'grid', 'hero', 'logo', 'icon']);
});

// made() out of customize.js, with the window around it stubbed: what it asks the core for.
function made({ ed = {}, urls = {}, answer = { src: '/c/z-grid-src-1.jpg', data: 'data:image/jpeg;base64,AA' } } = {}) {
  const start = cz.indexOf('    async function made(spec) {');
  const end = cz.indexOf('    // SteamGridDB: the game found by its name');
  assert.ok(start >= 0 && end > start);
  const calls = [], toasts = [], shown = [];
  const body = { classList: { add() {}, remove() {} } };
  const f = new Function('ed', 'current', 'renderArt', 'kindOf', 'webUrl', 'toast', 't', '$', 'box', 'invoke', 'loadImg', 'show', 'fail', 'id',
    `${cz.slice(start, end)} return made;`);
  const fn = f(ed, (k) => ({ url: urls[k] || '' }), (spec) => 'data:framed-' + spec.k, (k) => ({ k }), (u) => (!u ? '' : /^https?:/.test(u) ? u : 'https://site' + u),
    (m) => toasts.push(m), (s) => s, () => body, {}, async (cmd, args) => { calls.push([cmd, args]); return answer; }, async (d) => ({ d }), (k) => shown.push(k), (e) => { throw e; }, 'zelda');
  return { run: () => fn({ k: 'grid' }), calls, toasts, shown, ed };
}

test('Made From Its Background uses the background and logo that show now', async () => {
  const x = made({ urls: { hero: '/media/z-hero.jpg', logo: 'local:/data/covers/z-logo.png' } });
  await x.run();
  assert.deepEqual(x.calls, [['art_made', { id: 'zelda', hero: 'https://site/media/z-hero.jpg', logo: 'local:/data/covers/z-logo.png' }]]);
  assert.equal(x.ed.grid.src, '/c/z-grid-src-1.jpg');
  assert.equal(x.ed.grid.changed, true);
  assert.deepEqual(x.shown, ['grid']);
});

test('A background framed here and not saved yet is the one it\'s made from', async () => {
  const x = made({ ed: { hero: { img: {}, x: 0, y: 0, zoom: 1, changed: true } }, urls: { hero: '/media/old.jpg' } });
  await x.run();
  assert.equal(x.calls[0][1].hero, 'data:framed-hero');
  assert.equal(x.calls[0][1].logo, null);
});

test('A background put back to the usual one is made from the usual one', async () => {
  const x = made({ ed: { hero: { img: {}, reset: true } }, urls: { hero: 'https://cdn/z.jpg' } });
  await x.run();
  assert.equal(x.calls[0][1].hero, 'https://cdn/z.jpg');
});

test('A game with no background says so and asks for nothing', async () => {
  const x = made();
  await x.run();
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.toasts, ['It has no background to make one from.']);
});

test('The Grid tab offers Made From Its Background, the other tabs don\'t', () => {
  assert.match(cz, /k === 'grid' \? `<button type="button" class="btn made" data-x="made">/);
  assert.match(cz, /case 'made': return made\(spec\);/);
});

test('The core has the command that makes it', () => {
  assert.ok(lib.includes('art::art_made'));
});

// The picture rules out of app.js: the player's own Grid picture over everything else.
function load(arts = {}, library = {}) {
  const start = app.indexOf('// The pictures Customize changes');
  const end = app.indexOf('const byId = ');
  assert.ok(start >= 0 && end > start);
  const zel = { id: 'zelda', title: 'zelda', name: 'Zelda Recomp', grid: 'game-grid', project_grid: 'proj-grid' };
  const S = { settings: { ui: {} }, arts, library };
  const f = new Function('S', 'verGroup', 'index', 'artId', 'isPackPage', `${app.slice(start, end)} return { applyCover };`);
  return Object.assign(f(S, () => null, () => ({ ids: new Map([[zel.id, zel]]) }), (id) => id, () => false), { zel, S });
}

test('The player\'s own Grid picture shows on the game\'s wide tiles', () => {
  const x = load({}, { zelda: { grid_file: '/c/my-grid.jpg' } });
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'local:/c/my-grid.jpg');
});

test('Their own Grid picture still shows when they changed the background too', () => {
  const x = load({}, { zelda: { grid_file: '/c/my-grid.jpg', hero_file: '/c/my-hero.jpg' } });
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'local:/c/my-grid.jpg');
});

test('A Grid picture set for every version shows on each of them', () => {
  const x = load({ 'game--zelda': { grid_file: '/c/all-grid.jpg' } });
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'local:/c/all-grid.jpg');
});

test('Use the Usual brings the catalog\'s Grid picture back', () => {
  const x = load({}, { zelda: { grid_file: '/c/my-grid.jpg' } });
  x.applyCover(x.zel, 'zelda');
  x.S.library = {};
  assert.equal(x.applyCover(x.zel, 'zelda').grid, 'proj-grid');
});

test('A game the catalog doesn\'t have shows its own Grid picture too', () => {
  const start = app.indexOf('const libApp = (g) =>');
  const end = app.indexOf('\n', start);
  const f = new Function('S', 'byId', 'plugInfo', `${app.slice(start, end)} return libApp;`);
  const a = f({ settings: { ui: {} }, os: 'windows' }, () => null, () => ({}))({ id: 'mine', name: 'Mine', grid_file: '/c/mine-grid.jpg' });
  assert.equal(a.grid, 'local:/c/mine-grid.jpg');
});
