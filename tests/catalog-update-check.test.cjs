const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');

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

function freshCatalog({ before, after }) {
  let handler;
  let checks = 0;
  let tag = before;
  const order = [];
  const ctx = vm.createContext({
    T: { event: { listen: (_name, fn) => { handler = fn; } } },
    approvedReleases: () => tag,
    updateCheckRevision: 0,
    loadCatalog: async () => { tag = after; },
    loadEasy: async () => { const at = ctx.updateCheckRevision; await Promise.resolve(); order.push('easy@' + at); },
    render: () => { order.push('render'); },
    afterCatalog: () => { checks++; ctx.updateCheckRevision++; return Promise.resolve(); },
  });
  vm.runInContext(catalogFreshSource(), ctx);
  return { run: () => handler(), get checks() { return checks; }, order };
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

test('a newly approved release is checked when the fresh catalog arrives', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v2' });
  await site.run();
  assert.equal(site.checks, 1);
});

test('a fresh catalog reads Easy Setup again before it redraws', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1' });
  await site.run();
  assert.deepEqual(site.order, ['easy@0', 'render']);
});

test('new releases retire older update checks before Easy Setup is read again', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v2' });
  await site.run();
  assert.deepEqual(site.order, ['easy@1', 'render']);
});

test('a fresh catalog with the same releases asks nothing more', async () => {
  const site = freshCatalog({ before: 'v1', after: 'v1' });
  await site.run();
  assert.equal(site.checks, 0);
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
  const catalogIn = app.indexOf('await loadCatalog(false, catAsk);');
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
