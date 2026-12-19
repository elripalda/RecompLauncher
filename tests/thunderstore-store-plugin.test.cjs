const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// The Thunderstore store plugin (plugins/thunderstore) reads a community's package list the way the
// launcher's built-in store did: the same filters, names, needed mods and update rule.
const ts = require(path.join(__dirname, '../plugins/thunderstore/store.js'));

const version = (v, more = {}) => ({ version_number: v, downloads: 10, download_url: `https://gcdn.thunderstore.io/live/repository/packages/A-Cool-${v}.zip`, ...more });
const pkg = (name, more = {}) => ({ full_name: `A-${name}`, name, owner: 'A', versions: [version('1.0.0')], ...more });

test('deprecated packages are left out', () => {
  assert.deepEqual(ts.parse([pkg('Cool'), pkg('Old', { is_deprecated: true })]).map((p) => p.id), ['A-Cool']);
});

test('packages marked for mature content are left out', () => {
  assert.deepEqual(ts.parse([pkg('Cool'), pkg('Adult', { has_nsfw_content: true })]).map((p) => p.id), ['A-Cool']);
});

test('a package with no versions is left out', () => {
  assert.deepEqual(ts.parse([pkg('Cool', { versions: [] })]), []);
});

test('underscores in a name show as spaces', () => {
  assert.equal(ts.parse([pkg('Cool_Mod')])[0].name, 'Cool Mod');
});

test('downloads count every version', () => {
  const p = ts.parse([pkg('Cool', { versions: [version('2.0.0'), version('1.0.0', { downloads: 5 })] })])[0];
  assert.equal(p.downloads, 15);
});

test('the list is most downloaded first', () => {
  const few = pkg('Few');
  const many = pkg('Many', { versions: [version('1.0.0', { downloads: 99 })] });
  assert.deepEqual(ts.parse([few, many]).map((p) => p.id), ['A-Many', 'A-Few']);
});

test('needed mods drop the version they were made for', () => {
  const p = ts.parse([pkg('Cool', { versions: [version('1.0.0', { dependencies: ['B-Lib-1.2.3', 'Odd'] })] })])[0];
  assert.deepEqual(p.deps, ['B-Lib', 'Odd']);
});

test('a page of a search has every word in it', () => {
  const pkgs = ts.parse([pkg('Cool', { versions: [version('1.0.0', { description: 'Faster boats' })] }), pkg('Other')]);
  const got = ts.listPage(pkgs, { sort: 'popular', page: 1, q: 'cool BOATS' });
  assert.deepEqual([got.mods.map((m) => m.id), got.total], [['A-Cool'], 1]);
});

test('new puts the most recently changed first', () => {
  const pkgs = ts.parse([pkg('Old', { date_updated: '2024-01-01T00:00:00Z' }), pkg('New', { date_updated: '2025-01-01T00:00:00Z' })]);
  assert.deepEqual(ts.listPage(pkgs, { sort: 'new', page: 1 }).mods.map((m) => m.id), ['A-New', 'A-Old']);
});

test('pages are 30 mods each', () => {
  const pkgs = ts.parse(Array.from({ length: 45 }, (_, i) => pkg(`M${i}`)));
  const second = ts.listPage(pkgs, { sort: 'popular', page: 2 });
  assert.deepEqual([second.mods.length, second.total], [15, 45]);
});

test('a mod\'s one file is its newest version, from the store\'s address', () => {
  const d = ts.detailOf(ts.parse([pkg('Cool', { versions: [version('2.0.0'), version('1.0.0')] })])[0]);
  assert.equal(d.files.length, 1);
  assert.deepEqual([d.files[0].id, d.files[0].url], ['2.0.0', 'https://gcdn.thunderstore.io/live/repository/packages/A-Cool-2.0.0.zip']);
});

test('a community name that could change the address is refused', () => {
  assert.throws(() => ts.communityOf('../x'), { code: 'bad-game' });
  assert.throws(() => ts.communityOf('a/b'), { code: 'bad-game' });
  assert.equal(ts.communityOf('zelda-64-recompiled'), 'zelda-64-recompiled');
});

test('a date Thunderstore can\'t say is 0', () => {
  assert.equal(ts.secsOf('2025-01-01T00:00:00Z'), 1735689600);
  assert.equal(ts.secsOf('soon'), 0);
});

// Thunderstore's Cool at `newest`, listing `versions` (newest first).
const listed = (newest, versions) => ({ version: newest, versions });

test('a newer version on the store is an update', () => {
  assert.equal(ts.newer('1.0.0', listed('1.1.0', ['1.1.0', '1.0.0'])), '1.1.0');
});

test('the version installed is no update', () => {
  assert.equal(ts.newer('1.1.0', listed('1.1.0', ['1.1.0', '1.0.0'])), null);
});

test('an older version left after the installed one was taken down is no update', () => {
  assert.equal(ts.newer('2.0.0', listed('1.1.0', ['1.1.0', '1.0.0'])), null);
});

test('a newer version counts by its numbers when the installed one is gone', () => {
  assert.equal(ts.newer('1.0.0', listed('1.2.0', ['1.2.0'])), '1.2.0');
});

test('1.10 is newer than 1.9 by its numbers', () => {
  assert.equal(ts.newer('1.9', listed('1.10', ['1.10'])), '1.10');
});

test('versions that aren\'t numbers say nothing when the store can\'t tell', () => {
  assert.equal(ts.newer('beta', listed('1.2.0', ['1.2.0'])), null);
});

test('the list is asked for once while it is kept', async () => {
  let asks = 0;
  global.rl = { net: { fetch: async () => {
    asks += 1;
    return { status: 200, body: JSON.stringify([pkg('Cool')]) };
  } } };
  await ts.list({ game: 'kept-test', sort: 'popular', page: 1 });
  const got = await ts.updates({ game: 'kept-test', mods: [{ id: 'A-Cool', version: '0.9.0' }] });
  assert.equal(asks, 1);
  assert.deepEqual(got, { found: { 'A-Cool': { version: '1.0.0', file: '1.0.0' } } });
});

test('a mod no longer listed is "gone"', async () => {
  global.rl = { net: { fetch: async () => ({ status: 200, body: '[]' }) } };
  await assert.rejects(ts.detail({ game: 'gone-test', id: 'A-Cool' }), { code: 'gone' });
});

test('a list Thunderstore doesn\'t give is "http", with its status', async () => {
  global.rl = { net: { fetch: async () => ({ status: 503, body: '' }) } };
  await assert.rejects(ts.list({ game: 'down-test', sort: 'popular', page: 1 }), { code: 'http', status: 503 });
});
