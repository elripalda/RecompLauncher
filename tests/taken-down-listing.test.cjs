// An installed game whose listing was taken off the store (ui/app.js index): still itself in the
// Library and on its page, by what it kept of the listing, and never back in Discover.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
// app.js's own catalog section, whole: from its heading to the function after it.
const catalog = app.slice(app.indexOf('// ---------- the catalog ----------'), app.indexOf('// The developer behind a recomp'));

const LISTING = { id: 'gone', name: 'Gone Recomp', cover: '/gone.jpg', origin: 'n64' };
function launcher(listing = LISTING) {
  const S = { cat: { apps: [{ id: 'here', name: 'Here' }] }, library: { gone: { id: 'gone', name: 'Gone Recomp', listing } }, settings: { ui: {} }, gameSets: {}, os: 'windows', running: new Set() };
  const c = vm.createContext({ S, isAI: () => false, sfold: (s) => s, byDl: () => 0, forOS: () => true, t: (s) => s, esc: String });
  c.window = c;
  vm.runInContext(read('games.js'), c);
  vm.runInContext(catalog, c);
  return { S, run: (code) => vm.runInContext(code, c) };
}

test('its pictures and console stay', () => {
  const a = launcher().run("libApp(S.library.gone)");
  assert.deepEqual([a.cover, a.origin, a.delisted], ['/gone.jpg', 'n64', true]);
});

test('Discover does not list it', () => {
  assert.equal(launcher().run("visible().map((a) => a.id).join()"), 'here');
});

test('once uninstalled it is gone', () => {
  const { S, run } = launcher();
  run("byId('gone')");
  delete S.library.gone;
  assert.equal(run("byId('gone')"), undefined);
});

test('a listing kept after the window read the list counts', () => {
  const { S, run } = launcher(undefined);
  S.library.gone.listing = undefined;
  run("byId('gone')");
  S.library.gone = { ...S.library.gone, listing: LISTING };
  assert.equal(run("byId('gone').cover"), '/gone.jpg');
});

test('back in the catalog, the catalog says how it looks', () => {
  const { S, run } = launcher();
  run("byId('gone')");
  S.cat = { apps: [{ id: 'gone', name: 'Gone Recomp', cover: '/new.jpg' }] };
  assert.deepEqual(run("[byId('gone').cover, byId('gone').delisted].join()"), '/new.jpg,');
});

test('a game that leaves the list while the launcher is open keeps its pictures', async () => {
  const { S, run } = launcher(undefined);
  delete S.library.gone.listing;
  S.cat = { apps: [{ id: 'gone', name: 'Gone Recomp', cover: '/gone.jpg' }] };
  run("byId('gone')");
  const c = run('globalThis');
  // The core kept the listing when it handed the first list over.
  Object.assign(c, {
    invoke: async () => ({ data: { apps: [] } }), anotherList: () => false, ownedHere: (o) => o, uniq: (l) => l,
    refreshState: async () => { S.library = { gone: { id: 'gone', name: 'Gone Recomp', listing: LISTING } }; },
  });
  run(app.match(/^async function loadCatalog\([^]*?^}/m)[0]);
  await run('loadCatalog(false)');
  assert.equal(run("byId('gone').cover"), '/gone.jpg');
});
