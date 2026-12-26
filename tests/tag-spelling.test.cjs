// The store spells some tags in more than one way ("Ray Tracing", "Ray tracing"). The Tag filter,
// on the desktop and in Big Picture, has one entry for them, and it finds every game that has one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const line = (src, name) => src.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const fn = (src, name) => src.match(new RegExp(`^( *)(?:async )?function ${name}\\([^]*?^\\1}`, 'm'))[0];
const none = () => '';
const yes = () => true;

// The catalog comes in with these recomps' tags, through the real loadCatalog.
async function load(...tags) {
  const apps = tags.map((list, i) => ({ id: 'g' + i, name: 'Game ' + i, tags: list }));
  const sheets = [];
  const c = vm.createContext({
    S: { settings: {}, find: {}, q: '', os: 'windows', library: {}, cat: null }, TV: {}, GENRES: {},
    visible: () => apps, pool: () => apps, anotherList: none, ownedHere: none, withGames: (l) => l, byGame: () => false, forOS: yes, onConsole: yes, showOk: yes, runsPick: none, runsNow: none, runsFits: yes, keepEnded: yes,
    recompName: (a) => a.name, recompCount: (l) => l.length, byDlConsolesFirst: () => 0, oneEach: (l) => l, turnkeyFirst: (l) => l, asRecomp: (a) => a,
    t: (x) => x, tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n), consoleChoices: () => [], showsNow: () => [], SHOWS: [['', 'All']], runsList: () => [['', 'Any']], onHandheld: () => false, discoverRedraw: none, tvSearch: none,
    sheet: (title, items) => sheets.push(items),
  });
  c.window = c;
  vm.runInContext(['fold', 'uniq'].map((name) => line(app, name)).join('\n'), c);
  vm.runInContext(app.slice(app.indexOf('// A game\'s tags ('), app.indexOf('// Where the facts about the original game')), c);
  vm.runInContext(fn(app, 'loadCatalog'), c);
  vm.runInContext(`${fn(app, 'allTags')}\n${fn(app, 'discoverList')}\n${fn(tv, 'tvFilter')}`, c);
  await c.loadCatalog(false, Promise.resolve({ data: { apps } }));
  assert.equal(c.S.cat.apps, apps);
  // Big Picture's Tag sheet: [name, how many recomps] of each row after Any.
  c.tvTags = () => {
    c.tvFilter();
    sheets.pop().find((row) => row.label === 'Tag').run();
    return sheets.pop().slice(1);
  };
  return c;
}
const plain = (x) => JSON.parse(JSON.stringify(x));

test('a tag spelled in several ways is one entry, by its most used spelling', async () => {
  const c = await load(['60FPS'], ['60 FPS'], ['60 fps'], ['60 FPS', 'Split-Screen'], ['Split Screen'], ['Split Screen']);
  assert.deepEqual(plain(c.allTags()), ['60 FPS', 'Split Screen']);
});

test('two spellings used as often: the one with capitals', async () => {
  assert.deepEqual(plain((await load(['Ray tracing'], ['Ray Tracing'])).allTags()), ['Ray Tracing']);
});

test('picking a tag finds its games however each spells it', async () => {
  const c = await load(['4K'], ['4k'], ['Mods'], ['4K']);
  c.S.find.tag = '4K';
  assert.deepEqual(plain(c.discoverList().map((a) => a.id)), ['g0', 'g1', 'g3']);
});

test('Big Picture\'s Tag sheet has the same one entry and counts every game', async () => {
  const rows = (await load(['4K'], ['4k'], ['Mods'], ['4K'])).tvTags();
  assert.deepEqual(plain(rows.map((r) => [r.label, r.sub])), [['4K', '3 recomps'], ['Mods', '1 recomp']]);
});

test('a game that has both spellings shows and counts the tag once', async () => {
  const c = await load(['4K', '4k'], ['4K'], []);
  assert.deepEqual(plain(c.S.cat.apps.map((a) => a.tags)), [['4K'], ['4K'], []]);
});

test('tags that only look alike stay apart', async () => {
  assert.deepEqual(plain((await load(['60 FPS'], ['60+ FPS'], ['120 FPS'])).allTags()).sort(), ['120 FPS', '60 FPS', '60+ FPS']);
});
