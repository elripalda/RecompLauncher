const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

// Big Picture's Change Art, out of tv.js, with the window around it stubbed: what each choice
// shows and what it asks the core for. Drawing the sheet itself is left out (no page here).
function load(opts = {}) {
  const start = tv.indexOf("  // ---------- a game's pictures, with a controller ----------");
  const end = tv.indexOf('  window.tvArtSheet = artSheet;');
  assert.ok(start >= 0 && end > start);
  const calls = [], toasts = [], kept = [];
  const app = Object.assign({ id: 'zelda', name: 'Zelda', game: 'The Legend of Zelda' }, opts.app);
  const ctx = {
    S: { settings: { ui: opts.ui || {} }, library: opts.library || {}, arts: opts.arts || {} },
    N_: (x) => x, t: (x) => x, esc: (x) => String(x), media: (u) => u, thumbOf: (u) => u, svg: (n) => `<svg ${n}>`, glyph: () => '',
    usualArt: (a, k) => (opts.usual || {})[k] || '', webUrl: (u) => (!u ? '' : /^https?:/.test(u) ? u : 'https://site' + u), libAppOf: () => app,
    ownPics: (id) => (opts.library || {})[id] || (opts.arts || {})[id] || {},
    toast: (m) => toasts.push(m), fail: (e) => { throw e; }, sfx: () => {}, soon: () => {}, focused: () => null, $: () => null,
    stage: () => ({ append() {} }), document: { createElement: () => ({ classList: { add() {} }, remove() {} }) }, TV: {}, CSS: { escape: (x) => x },
    invoke: async (cmd, args) => { calls.push([cmd, args]); return (opts.answers || {})[cmd]; },
    pickFile: async () => opts.file || null, onThis: (pc) => pc,
    window: {
      ownArt: {
        save: async (id, k, pic) => { kept.push(['save', id, k, pic]); },
        clear: async (id, k) => { kept.push(['clear', id, k]); },
        open: async (id, k, p) => { calls.push(['art_source', { id, kind: k, path: p }]); return { src: p + '.src', data: 'data:file' }; },
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(`${tv.slice(start, end)}\nthis.out = { AS, artSheet, artTiles, artSgBody, artKind, artUse, artMade, artSgPick, artFile };`, ctx);
  return Object.assign(ctx.out, { calls, toasts, kept, app });
}
// The choices drawn for a kind: [{ key, html, run }].
function tiles(x, k) {
  const items = [];
  const item = (key, html, run) => { items.push({ key, html, run }); return ''; };
  x.artSheet(x.app.id, k);
  x.artTiles(x.app, k, x.AS.el && ((x.app.own || {})[k] || ''), item);
  return items;
}
// Objects made inside the page's realm, compared as plain data.
const plain = (v) => JSON.parse(JSON.stringify(v));
const keys = (items) => items.map((i) => i.key);
const tile = (items, key) => items.find((i) => i.key === key);

test('The Grid tab offers the one picked, one made from its background, SteamGridDB and a file', () => {
  const x = load({ app: { hero: 'h.jpg' } });
  assert.deepEqual(keys(tiles(x, 'grid')), ['as:usual', 'as:made', 'as:sgdb', 'as:file']);
});

test('The other tabs have no made one', () => {
  const x = load();
  for (const k of ['cover', 'hero', 'logo']) assert.deepEqual(keys(tiles(x, k)), ['as:usual', 'as:sgdb', 'as:file'], k);
});

test('The one RecompLauncher picked is marked In Use while the player has none of their own', () => {
  const x = load({ usual: { cover: 'c.jpg' } });
  const u = tile(tiles(x, 'cover'), 'as:usual');
  assert.match(u.html, /In Use/);
  assert.match(u.html, /The one picked for this game/);
});

test('With their own picture, the one RecompLauncher picked takes them back to it', async () => {
  const x = load({ usual: { cover: 'c.jpg' }, library: { zelda: { cover_file: '/c/mine.jpg' } } });
  x.artSheet('zelda', 'cover');
  const items = [];
  x.artTiles(x.app, 'cover', '/c/mine.jpg', (key, html, run) => { items.push({ key, html, run }); return ''; });
  const u = tile(items, 'as:usual');
  assert.doesNotMatch(u.html, /In Use/);
  assert.match(u.html, /Go back to the one picked for this game/);
  await u.run();
  assert.deepEqual(x.kept, [['clear', 'zelda', 'cover']]);
});

test('A Grid picture from RecompLauncher isn\'t In Use while their own background makes the wide tiles', () => {
  const x = load({ usual: { grid: 'g.jpg' }, app: { grid: '', hero: 'local:/c/my-hero.jpg' } });
  const u = tile(tiles(x, 'grid'), 'as:usual');
  assert.doesNotMatch(u.html, /In Use/);
  assert.match(u.html, /Your own background and logo show instead/);
});

test('Made From Its Background is made from the background and logo that show now', async () => {
  const pic = { src: '/c/zelda-grid-src.jpg', data: 'data:made' };
  const x = load({ app: { hero: '/media/z-hero.jpg', logo: 'local:/c/z-logo.png' }, answers: { art_made: pic } });
  await tile(tiles(x, 'grid'), 'as:made').run();
  assert.deepEqual(plain(x.calls), [['art_made', { id: 'zelda', hero: 'https://site/media/z-hero.jpg', logo: 'local:/c/z-logo.png' }]]);
  assert.deepEqual(x.kept, [['save', 'zelda', 'grid', pic]]);
});

test('A game with no background can\'t make one, and says so', async () => {
  const x = load();
  await tile(tiles(x, 'grid'), 'as:made').run();
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.toasts, ['It has no background to make one from.']);
});

test('SteamGridDB without a key says where to add one', async () => {
  const x = load();
  const sg = tile(tiles(x, 'grid'), 'as:sgdb');
  assert.match(sg.html, /set on the desktop/);
  await sg.run();
  assert.equal(x.AS.view, 'tiles');
  assert.deepEqual(x.toasts, ['Add your SteamGridDB key in Settings → Games and folders first.']);
});

test('With a key, SteamGridDB looks the game up by its name and opens its pictures', async () => {
  const x = load({ ui: { sgdb_key: 'k'.repeat(32) }, answers: { art_search: [{ id: 7, name: 'The Legend of Zelda' }], art_for: { grids: [{ url: 'https://sgdb/1.png', thumb: 'https://sgdb/1t.png' }] } } });
  await tile(tiles(x, 'grid'), 'as:sgdb').run();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(x.AS.view, 'sg');
  assert.deepEqual(x.calls.map((c) => c[0]), ['art_search', 'art_for']);
  assert.equal(x.calls[0][1].term, 'The Legend of Zelda');
});

test('SteamGridDB\'s list shows the pictures of the tab\'s kind, and a pick is kept', async () => {
  const x = load({ ui: { sgdb_key: 'k'.repeat(32) }, answers: { art_source: { src: '/c/s.png', data: 'data:sg' } } });
  x.artSheet('zelda', 'grid');
  Object.assign(x.AS.sg, { games: [{ id: 7, name: 'Zelda' }], sel: 0, art: { 7: { grids: [{ url: 'https://sgdb/g.png', thumb: 'https://sgdb/gt.png' }], covers: [{ url: 'https://sgdb/c.png', thumb: 'https://sgdb/ct.png' }] } } });
  const items = [];
  x.artSgBody('grid', (key, html, run) => { items.push({ key, html, run }); return ''; });
  const pick = tile(items, 'as:p:0');
  assert.match(pick.html, /sgdb\/gt\.png/);
  assert.ok(!items.some((i) => /sgdb\/ct\.png/.test(i.html)));
  await pick.run();
  assert.deepEqual(plain(x.calls.at(-1)), ['art_source', { id: 'zelda', kind: 'grid', url: 'https://sgdb/g.png' }]);
  assert.deepEqual(plain(x.kept), [['save', 'zelda', 'grid', { src: '/c/s.png', data: 'data:sg' }]]);
});

test('Your Own Picture reads the file picked and keeps it', async () => {
  const x = load({ file: 'D:/pics/zelda.png' });
  await tile(tiles(x, 'logo'), 'as:file').run();
  assert.deepEqual(plain(x.calls), [['art_source', { id: 'zelda', kind: 'logo', path: 'D:/pics/zelda.png' }]]);
  assert.deepEqual(plain(x.kept), [['save', 'zelda', 'logo', { src: 'D:/pics/zelda.png.src', data: 'data:file' }]]);
});

test('LB and RB go round the kinds', () => {
  const x = load();
  x.artSheet('zelda', 'cover');
  x.artKind(-1);
  assert.equal(x.AS.kind, 'logo');
  x.artKind(1);
  x.artKind(1);
  assert.equal(x.AS.kind, 'grid');
});

test('Any game\'s X sheet has Change Art', () => {
  const start = tv.indexOf('  function gameSheetParts(id) {');
  const body = tv.slice(start, tv.indexOf('\n  }', start));
  assert.match(body, /\{ label: t\('Change Art'\),[^\n]*run: \(\) => setTimeout\(\(\) => artSheet\(id\), 250\) \},/);
  // Not inside the installed-only part of the list.
  assert.ok(body.indexOf("t('Change Art')") < body.indexOf('...(g ? ['));
});
