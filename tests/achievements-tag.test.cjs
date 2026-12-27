const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8');
const app = read('app.js');
const fable = { id: 'fable2', tags: Object.freeze(['Online']) };
const listed = { id: fable.id, achievements: 50 };
const tag = 'Achievements';

function launcher(apps = [fable]) {
  const c = vm.createContext({
    S: { view: 'home', arg: fable.id }, draws: [],
    visible: () => apps, byId: (id) => apps.find((a) => a.id === id),
    forOS: () => true, isPackPage: () => false,
    N_: String, t: String, esc: String, T: { event: { listen() {} } },
    document: { addEventListener() {} },
    setTimeout(fn, ms) { if (ms === 1500) c.start = fn; }, setInterval() {},
    invoke: async (cmd) => (cmd === 'ach_games' ? { games: c.list } : { signed_in: false }),
    refreshGame: () => c.draws.push('game'), render: () => c.draws.push('discover'),
    window: { tvRefresh: () => c.draws.push('tv'), phoneRefresh: () => c.draws.push('phone') },
  });
  vm.runInContext(read('games.js'), c);
  for (const name of ['uniq', 'storeTags', 'hasAchievements', 'tagsOf']) vm.runInContext(app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0], c);
  c.tagsOf = vm.runInContext('tagsOf', c);
  vm.runInContext(app.match(/^function allTags\([^]*?^}/m)[0], c);
  vm.runInContext(app.match(/^function moreLike\([^]*?^}/m)[0], c);
  vm.runInContext(read('achievements.js'), c);
  c.load = async (...games) => {
    c.list = games;
    c.start();
    await new Promise(setImmediate);
  };
  return c;
}

test('signed out, only a nonempty list adds a tag and the store keeps its tags', async () => {
  const c = launcher();
  await c.load(listed, { id: 'empty', achievements: 0 });
  assert.deepEqual([...c.tagsOf(fable)], ['Online', tag]);
  assert.deepEqual(fable.tags, ['Online']);
  assert.deepEqual([...c.tagsOf({ id: 'empty' })], []);
  assert.deepEqual([...c.tagsOf({ id: fable.id, tags: [tag] })], [tag]);
});

test('the tag follows the edition the player picked', async () => {
  const a = { id: 'duo', _consoles: ['dc', 'ps'] };
  const c = launcher([a]);
  const set = { games: [{ id: 'one' }, { id: 'two', edition_of: 'one' }], editions: { one: 'two' } };
  c.S.gameSets = { duo: set };
  await c.load({ id: 'duo--two', achievements: 1 });
  assert.deepEqual([...c.tagsOf(a)], [tag]);
  set.editions.one = 'one';
  assert.deepEqual([...c.tagsOf(a)], []);
});

test('a listed pack tags every game in Discover', async () => {
  const pack = { id: 'pack', games: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }] };
  const c = launcher([pack]);
  const ids = new Map([[pack.id, pack]]);
  c.addGameApps(ids);
  c.byId = (id) => ids.get(id);
  c.isHidden = () => false;
  await c.load({ id: pack.id, achievements: 1 });
  const found = c.withGames([pack]).filter((a) => c.tagsOf(a).includes(tag));
  assert.deepEqual(Array.from(found, (a) => a.id), ['pack--one', 'pack--two']);
});

test('a listed game puts the pack in the tag menu and leaves its sibling out', async () => {
  const pack = { id: 'pack', games: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }] };
  const c = launcher([pack]);
  await c.load({ id: 'pack--one', achievements: 1 });
  assert.deepEqual([...c.allTags()], [tag]);
  assert.deepEqual([...c.tagsOf({ id: 'pack--two', parent: 'pack' })], []);
});

test('More Like This scores only the tags in the store', async () => {
  const other = { id: 'other', tags: ['Online'] };
  const c = launcher([fable, other]);
  await c.load(listed, { id: other.id, achievements: 1 });
  assert.equal(c.moreLike(fable).length, 0);
});

test('a late list redraws the page that is open', async () => {
  const c = launcher();
  await c.load();
  c.draws.length = 0;
  c.S.view = 'game';
  await c.load(listed);
  await c.load(listed);
  c.S.view = 'discover';
  await c.load();
  assert.deepEqual(c.draws, ['tv', 'phone', 'game', 'tv', 'phone', 'discover']);
});
