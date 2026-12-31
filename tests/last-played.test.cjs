// A game played on another PC of the account counts as played everywhere: in the lists that start with
// the game played last, and in the lines that say when it was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), phone = read('phone.js'), games = read('games.js');
const fn = (src, name, indent = '') => {
  const start = src.indexOf(`\n${indent}function ${name}(`) + 1;
  assert.ok(start > 0, name);
  return src.slice(start, src.indexOf(`\n${indent}}`, start) + indent.length + 2) + '\n';
};
const line = (src, name) => src.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0] + '\n';

// Played here: `here` last week, `away` never. On another PC: `away` yesterday, for two hours.
const LAST_WEEK = 1000, YESTERDAY = 2000;
function load() {
  const library = { here: { id: 'here', last_played: LAST_WEEK, played_secs: 600 }, away: { id: 'away' } };
  const c = vm.createContext({
    S: { library, running: new Set(), updates: {}, lib: {}, cloudPlay: { games: { away: { secs: 7200, last: YESTERDAY } }, titles: {} } },
    t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: String, ago: (at) => `at ${at}`, fmtTime: (s) => `${s / 3600} hours`,
    updateOf: () => '', index: () => ({ titles: new Map() }), gamesOf: () => [], bannerWords: () => '', stateOf: () => 'installed', libRecs: () => Object.values(library), hasGames: () => false, packPick: () => '',
  });
  const now = [require('./play-order.cjs'), fn(games, 'gamePlaytime'), fn(games, 'jumpRecs'), line(app, 'playedFor'), fn(app, 'sortLib'), fn(app, 'leadOf')];
  vm.runInContext(now.join('') + line(tv, 'installed').replace('libApp(g)', 'g') + line(tv, 'heroKick') + fn(phone, 'libLine', '  '), c);
  return (code) => vm.runInContext(code, c);
}

test('the Library sorted by last played starts with a game played on another PC', () => {
  const run = load();
  assert.equal(run(`sortLib([{ g: S.library.here, a: { id: 'here' } }, { g: S.library.away, a: { id: 'away' } }]).map((x) => x.a.id).join()`), 'away,here');
});

test('Big Picture\'s list starts with it too', () => {
  assert.equal(load()('installed().map((x) => x.g.id).join()'), 'away,here');
});

test('the version a tile stands for is the one played last on any PC', () => {
  assert.equal(load()(`leadOf({ list: [{ id: 'here' }, { id: 'away' }] }).id`), 'away');
});

test('Big Picture\'s line over the title says when, not only "In your library"', () => {
  assert.equal(load()(`heroKick({ id: 'away' }, S.library.away)`), 'Played at 2000');
});

test('with two versions of one game, Big Picture\'s tiles and covers say when each was played itself', () => {
  const run = load();
  run(`index = () => ({ titles: new Map([['Game', { every: [{ id: 'here' }, { id: 'away' }] }]]) });
    var byId = (id) => ({ id, title: 'Game' }), agoCap = ago, window = {}, flowSize = () => 0;`);
  const timeLine = tv.match(/^  const timeLine = [^]*?^  };/m)[0];
  run(`${timeLine}\n${fn(tv, 'flowFacts', '  ')}`);
  assert.match(run('timeLine(S.library.here)'), /^At 1000 · 2\.1\d* hours$/, 'the hours are of both');
  assert.equal(run('flowFacts(S.library.here)[0][1]'), 'at 1000');
  assert.equal(run('flowFacts(S.library.away)[0][1]'), 'at 2000');
});

test('the phone\'s Library says how long, not "Not played yet"', () => {
  assert.equal(load()(`libLine({ id: 'away' })`), '2 hours');
});

test('signed out, only this PC counts', () => {
  const run = load();
  run('S.cloudPlay = null');
  assert.equal(run('installed().map((x) => x.g.id).join()'), 'here,away');
  assert.equal(run(`heroKick({ id: 'away' }, S.library.away)`), 'In your library');
});

test('the phone\'s row stays at its start when another game comes to the front', () => {
  // The browser follows the tile that stood in front, so the redraw leaves the row scrolled.
  const redraw = (row) => {
    const node = { childNodes: [row], querySelectorAll: () => [row] };
    const c = vm.createContext({ node, morph: () => { row.scrollLeft += 236; }, watchMore: () => {} });
    vm.runInContext(fn(phone, 'paint', '  ') + "paint(node, '')", c);
    return row.scrollLeft;
  };
  assert.equal(redraw({ scrollLeft: 0 }), 0);
  assert.equal(redraw({ scrollLeft: 472 }), 708, 'a row the player scrolled is left alone');
});

test('with two versions of one game, each says when it was played itself', () => {
  // Same title: the total counts both, but the rows start with the version played last.
  const run = load();
  run(`index = () => ({ titles: new Map([['Game', { every: [{ id: 'here' }, { id: 'away' }] }]]) });
    var agoCap = ago, isBusy = () => false, window = {}, sizeOf = () => '', logoOf = () => '', fourBox = () => '', basedGame = () => '', consoleHTML = () => '', versionOf = () => '';`);
  run(fn(phone, 'flowFacts', '  ') + fn(phone, 'bpListPanel', '  '));
  assert.equal(run(`heroKick({ id: 'here', title: 'Game' }, S.library.here)`), 'Played at 1000');
  assert.equal(run(`flowFacts({ id: 'here', title: 'Game' })[0][1]`), 'at 1000');
  assert.match(run(`bpListPanel({ id: 'here', title: 'Game', name: 'Game' })`), /Played at 1000[^]*2\.1\d* hours/, 'the time is of both');
});
