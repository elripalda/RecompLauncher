const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
// How the website stamps each list it builds (`updated`, gmdate('c')).
const STAMP = '2026-12-09T08:00:00+00:00';
const LATER = '2026-12-09T08:30:00+00:00';

function catalogFreshSource() {
  const from = app.indexOf("T.event.listen('catalog-fresh'");
  assert.ok(from >= 0);
  return app.slice(from, app.indexOf('\n});', from) + 4);
}

function afterCatalogSource() {
  const from = app.indexOf('function afterCatalog()');
  assert.ok(from >= 0);
  return app.slice(from, app.indexOf('\n}', from) + 2);
}

function anotherListSource() {
  const from = app.indexOf('const anotherList = ');
  assert.ok(from >= 0);
  return app.slice(from, app.indexOf('\n', from) + 1);
}

// The handler with the rest of the window faked: `was` is the list showing before, `now` the one
// loadCatalog leaves (the same object when the site couldn't send one). `bigPicture`: tv.js loaded.
function freshCatalog({ before, after, was = { updated: STAMP }, now = { updated: STAMP }, bigPicture = true }) {
  let handler;
  let tag = before;
  const seen = [];
  const ctx = vm.createContext({
    T: { event: { listen: (_name, fn) => { handler = fn; } } },
    S: { cat: was },
    window: bigPicture ? { tvRefresh: () => { seen.push('big picture'); } } : {},
    approvedReleases: () => tag,
    loadCatalog: async () => { tag = after; ctx.S.cat = now; },
    loadEasy: async () => { seen.push('easy setup'); },
    render: () => { seen.push('desktop'); },
    afterCatalog: async () => { seen.push('update check'); },
  });
  vm.runInContext(anotherListSource(), ctx);
  vm.runInContext(catalogFreshSource(), ctx);
  const count = (what) => seen.filter((x) => x === what).length;
  return {
    run: () => handler(),
    seen,
    get checks() { return count('update check'); },
    get redraws() { return count('big picture'); },
    get draws() { return count('desktop'); },
  };
}

function updateCheck({ checkUpdates = true }) {
  const ctx = vm.createContext({
    S: { settings: { check_updates: checkUpdates } },
    checks: 0,
    updateCheckRevision: 0,
    updFirst: () => {},
    updLatest: null,
  });
  vm.runInContext('function checkUpdates() { checks++; return Promise.resolve(true); }', ctx);
  vm.runInContext(afterCatalogSource(), ctx);
  return ctx;
}

test('another list has Easy Setup\'s games asked again before the page is drawn', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1', now: { updated: LATER } });
  await site.run();
  assert.deepEqual(site.seen, ['easy setup', 'desktop', 'big picture']);
});

test('the same list again leaves Easy Setup\'s games as they are', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1' });
  await site.run();
  assert.equal(site.seen.includes('easy setup'), false);
});

test('a newly approved release is checked when the fresh catalog arrives', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v2' });
  await site.run();
  assert.equal(site.checks, 1);
});

test('a fresh catalog with the same releases asks nothing more', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1' });
  await site.run();
  assert.equal(site.checks, 0);
});

// Big Picture draws its own pages, so the list that came in reaches it only through tvRefresh.
test('Big Picture draws a list the site built anew', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1', now: { updated: LATER } });
  await site.run();
  assert.equal(site.redraws, 1);
});

// The half-hourly look brings the same list back when nothing changed: Big Picture would build
// its whole page again for nothing.
test('Big Picture is left as it is when the same list comes again', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1', was: { updated: STAMP }, now: { updated: STAMP } });
  await site.run();
  assert.equal(site.redraws, 0);
});

test('Big Picture is left as it is when the site could not send the list', async () => {
  const list = { updated: STAMP };
  const site = freshCatalog({ before: 'v1', after: 'v1', was: list, now: list });
  await site.run();
  assert.equal(site.redraws, 0);
});

test('a list without a stamp counts as another one', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1', was: {}, now: {} });
  await site.run();
  assert.equal(site.redraws, 1);
});

test('a stamped list after one without a stamp is drawn in Big Picture', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1', was: { apps: [], origins: [] }, now: { updated: STAMP } });
  await site.run();
  assert.equal(site.redraws, 1);
});

test('the first list, after none at all, is drawn in Big Picture', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1', was: null, now: { updated: STAMP } });
  await site.run();
  assert.equal(site.redraws, 1);
});

test('the desktop page is drawn for every list that comes, changed or not', async () => {
  const same = freshCatalog({ before: 'v1', after: 'v1' });
  await same.run();
  const changed = freshCatalog({ before: 'v1', after: 'v1', now: { updated: LATER } });
  await changed.run();
  assert.equal(same.draws, 1);
  assert.equal(changed.draws, 1);
});

test('without Big Picture loaded, the desktop page still gets the new list', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1', now: { updated: LATER }, bigPicture: false });
  await site.run();
  assert.deepEqual(site.seen, ['easy setup', 'desktop']);
});

test('Big Picture shows the new list before the update check is done', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v2', now: { updated: LATER } });
  await site.run();
  assert.deepEqual(site.seen, ['easy setup', 'desktop', 'big picture', 'update check']);
});

// The real loadCatalog, forgetNoMods and loadMods, for a list that comes in by any road (in the
// background, Refresh). Then the page asks for a game's mods as both pages do: with no answer yet.
async function modsAfter(list, was) {
  const asked = [];
  const ctx = vm.createContext({
    S: { cat: { updated: STAMP }, mods: was, library: {}, view: 'home' },
    window: {},
    ownedHere: (x) => x,
    spellTagsAlike: () => {},
    uniq: (x) => x,
    invoke: async (cmd, { id }) => {
      if (cmd === 'get_catalog') return { data: { ...list, apps: [] } };
      asked.push(`${cmd} ${id}`);
      return null;
    },
  });
  for (const name of ['forgetNoMods', 'loadMods', 'loadCatalog']) vm.runInContext(app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0], ctx);
  vm.runInContext(anotherListSource(), ctx);
  await ctx.loadCatalog(false);
  for (const id of ['none', 'some']) if (ctx.S.mods[id] === undefined) await ctx.loadMods(id);
  return asked;
}

test('a game that had no mods is asked about again when another list comes in', async () => {
  assert.deepEqual(await modsAfter({ updated: LATER }, { none: null, some: { installed: [] } }), ['mods_state none']);
});

test('the same list again asks for no mods', async () => {
  assert.deepEqual(await modsAfter({ updated: STAMP }, { none: null, some: { installed: [] } }), []);
});

test('the update check for a catalog retires any older check', async () => {
  const ctx = updateCheck({});
  await vm.runInContext('afterCatalog()', ctx);
  assert.equal(ctx.checks, 1);
  assert.equal(ctx.updateCheckRevision, 1);
});

test('the update check for a catalog respects update checks being turned off', async () => {
  const ctx = updateCheck({ checkUpdates: false });
  await vm.runInContext('afterCatalog()', ctx);
  assert.equal(ctx.checks, 0);
});

test('startup checks the saved catalog through the same function', () => {
  const catalogIn = app.indexOf('  await loadCatalog(false, catAsk);');
  const startupCheck = app.indexOf('  const upd = afterCatalog();');
  assert.ok(catalogIn >= 0);
  assert.ok(startupCheck > catalogIn);
});

// #773: a Linux or Mac build can come from a release of its own (linux_tag, macos_tag), so the
// store moving one of those is a newly approved release too.
test('the store moving the Linux or Mac release changes the approved releases', () => {
  const from = app.indexOf('const approvedReleases = ');
  assert.ok(from >= 0);
  const src = app.slice(from, app.indexOf('\n}));', from) + 5);
  const list = { g: { id: 'g', tag: 'v1.0.2', linux_tag: 'v0.5.0-ports-preview.2', macos_tag: '', version: '1.0.2', repo: 'a/b' } };
  const ctx = vm.createContext({ S: { library: { g: {} } }, byId: (id) => list[id] });
  vm.runInContext(src, ctx);
  const before = vm.runInContext('approvedReleases()', ctx);
  list.g = { ...list.g, linux_tag: 'v0.5.0-ports-preview.3' };
  const linux = vm.runInContext('approvedReleases()', ctx);
  assert.notEqual(linux, before);
  list.g = { ...list.g, macos_tag: 'v0.5.0-mac.1' };
  assert.notEqual(vm.runInContext('approvedReleases()', ctx), linux);
});

// The real refreshGame, up to where it starts drawing. `mods`: the open game's answer. The games it
// asks about.
function modsAskedByOpenPage(mods) {
  const asked = [];
  const ctx = vm.createContext({
    S: { view: 'game', arg: 'g', library: {}, setup: {}, mods: { g: mods } },
    $: () => ({ dataset: { gp: 'g' } }),
    byId: () => ({ id: 'g' }),
    loadMods: (id) => asked.push(id),
    gameTabs: () => { throw new Error('drawing'); },
  });
  vm.runInContext(app.match(/^function refreshGame\([^]*?^}/m)[0], ctx);
  assert.throws(() => ctx.refreshGame(), /drawing/);
  return asked;
}

test('the open game page asks for its mods again once their answer was let go', () => {
  assert.deepEqual(modsAskedByOpenPage(undefined), ['g']);
});

test('the open game page keeps the answer it has', () => {
  assert.deepEqual(modsAskedByOpenPage(null), []);
});
