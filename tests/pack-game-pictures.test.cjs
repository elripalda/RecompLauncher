// The player's own pictures for one game of a pack (Customize): the game wears them, not the pack and
// not the pack's other games. games.js, the picture rules of app.js and customize.js run as they are,
// over a stand-in for the core that keeps pictures as art.rs does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

const entry = (id, more = {}) => ({ id, name: `Game ${id}`, cover: `${id}.jpg`, ...more });
const THREE = [entry('one'), entry('two'), entry('three')];
// Game one for two consoles, beside game two.
const IN_EDITIONS = [entry('one', { console: 'switch' }), entry('oneps', { console: 'ps4', edition_of: 'one' }), entry('two')];

// The launcher with the pack installed. `packPics`: what the player picked for the pack itself.
// `arts`: the pictures kept beside the Library, by id. `editions`: the edition played, by its game's
// first entry.
function start({ packPics = {}, arts = {}, games = THREE, editions = {} } = {}) {
  const installed = { pack: { id: 'pack', name: 'Pack', path: '/games/pack', ...packPics } };
  const asked = [];
  const core = {
    // Back to the usual picture. The answer is the installed game, or the kept pictures alone.
    art_save({ id, kind }) {
      delete (installed[id] || arts[id] || {})[`${kind}_file`];
      return installed[id] ? { ...installed[id] } : { ...arts[id], art_only: true };
    },
  };
  const ids = new Map([['pack', { id: 'pack', name: 'Pack', games }]]);
  const c = vm.createContext({
    S: { library: { pack: { ...installed.pack } }, gameSets: { pack: { games, editions } }, arts: structuredClone(arts), os: 'windows', settings: { ui: {} } },
    T: { core: { invoke: async (cmd, args) => { asked.push([cmd, args.id]); return core[cmd](args); } } },
    window: {}, ids, index: () => ({ ids }), verGroup: () => null, t: (s) => s, N_: (s) => s,
  });
  vm.runInContext([line('invoke'), read('games.js'), between('// The pictures Customize changes', 'const byId = '), line('byId'), between('function isPackPage(', 'const PICK_ICON'), read('customize.js')].join('\n'), c);
  vm.runInContext('addGameApps(ids); expandLib();', c);
  const run = (code) => vm.runInContext(code, c);
  return {
    asked, S: c.S, clear: (id, kind) => c.window.ownArt.clear(id, kind),
    cover: (id) => run(`byId('${id}').cover`), collage: () => [...run("packWall(byId('pack'))")], library: () => run('libRecs().map((g) => g.id).join()'),
    sentTo: (cmd, id) => run(`gameArgs('${cmd}', { id: '${id}' }).id`),
  };
}
const MINE = { cover_file: '/covers/mine.jpg' };

for (const cmd of ['art_open', 'art_source', 'art_save']) {
  test(`Customize on a pack's game asks for that game's own pictures (${cmd})`, () => {
    assert.equal(start().sentTo(cmd, 'pack--two'), 'pack--two');
  });
}

test('Customize on the pack asks for the pack\'s', () => {
  assert.equal(start().sentTo('art_save', 'pack'), 'pack');
});

test('a game in several editions keeps one set of pictures, under the recomp\'s id', () => {
  const x = start();
  x.S.gameSets.duo = { games: [{ id: 'sw', name: 'Duo (Switch)', console: 'switch' }, { id: 'ps', name: 'Duo (PS4)', console: 'ps4', edition_of: 'sw' }] };
  assert.equal(x.sentTo('game_setup', 'duo'), 'duo--sw', 'it is one');
  assert.equal(x.sentTo('art_save', 'duo'), 'duo');
});

for (const cmd of ['art_open', 'art_source', 'art_save']) {
  test(`every edition of a pack's game has the same pictures, under its first entry (${cmd})`, () => {
    assert.equal(start({ games: IN_EDITIONS, editions: { one: 'oneps' } }).sentTo(cmd, 'pack--oneps'), 'pack--one');
  });
}

test('a pack\'s game shows the picked cover whichever edition is played', () => {
  const arts = { 'pack--one': { ...MINE } };
  assert.equal(start({ games: IN_EDITIONS, arts }).cover('pack--one'), 'local:/covers/mine.jpg', 'none yet');
  assert.equal(start({ games: IN_EDITIONS, arts, editions: { one: 'oneps' } }).cover('pack--oneps'), 'local:/covers/mine.jpg', 'the second');
});

test('taking the picture off an edition of a pack\'s game brings the usual one back', async () => {
  const x = start({ games: IN_EDITIONS, arts: { 'pack--one': { ...MINE } }, editions: { one: 'oneps' } });
  await x.clear('pack--oneps', 'cover');
  assert.equal(x.cover('pack--oneps'), 'oneps.jpg');
});

test('a pack\'s game shows the cover the player picked for it', () => {
  assert.equal(start({ arts: { 'pack--two': { ...MINE } } }).cover('pack--two'), 'local:/covers/mine.jpg');
});

test('the pack\'s other games keep theirs', () => {
  assert.equal(start({ arts: { 'pack--two': { ...MINE } } }).cover('pack--one'), 'one.jpg');
});

test('the pack\'s collage has that cover in it', () => {
  assert.deepEqual(start({ arts: { 'pack--two': { ...MINE } } }).collage(), ['one.jpg', 'local:/covers/mine.jpg', 'three.jpg']);
});

test('a cover picked for the pack is the pack\'s alone', () => {
  const x = start({ packPics: MINE });
  assert.equal(x.cover('pack'), 'local:/covers/mine.jpg');
  assert.equal(x.cover('pack--two'), 'two.jpg');
});

test('a change to a game\'s picture leaves the game in the Library', async () => {
  const x = start({ arts: { 'pack--two': { ...MINE } } });
  await x.clear('pack--two', 'cover');
  assert.equal(x.library(), 'pack--one,pack--two,pack--three');
  assert.equal(x.cover('pack--two'), 'two.jpg');
});

test('and leaves the pack\'s own picture alone', async () => {
  const x = start({ packPics: MINE, arts: { 'pack--two': { ...MINE } } });
  await x.clear('pack--two', 'cover');
  assert.deepEqual(x.asked, [['art_save', 'pack--two']]);
  assert.equal(x.cover('pack'), 'local:/covers/mine.jpg');
});
