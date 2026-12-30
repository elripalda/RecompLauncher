// Big Picture's Catalog on a handheld (ui/tv.js discoverFound): the games handheld players say run
// well come first, until the player picks a sort.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8').replace(/\r\n/g, '\n');
const discoverFound = tv.match(/^  function discoverFound\([^]*?^  }/m)[0];

// "zebra" is the one that runs well on a handheld, and "ash" the most played.
const GAMES = [{ id: 'zebra', name: 'Zebra Run', plays: 1, handheld: true }, { id: 'moss', name: 'Moss Quest', plays: 2 }, { id: 'ash', name: 'Ash Valley', plays: 3 }];

function catalog(sort, handheld = true) {
  const yes = () => true, same = (l) => l;
  const c = vm.createContext({
    S: { handheld }, TV: { dsort: sort }, withGames: same, pool: () => [...GAMES], showOk: yes, runsFits: yes, runsNow: () => '', isEnded: () => false,
    shownName: (a) => a.name, byDlConsolesFirst: (x, y) => y.plays - x.plays, oneEach: same, turnkeyFirst: same, greatHandheld: (a) => !!a.handheld,
    soonLast: () => 0, recompCount: (l) => l.length,
  });
  c.window = c;
  vm.runInContext(discoverFound, c);
  return [...c.discoverFound('').list.map((a) => a.id)];
}

test('A to Z on a handheld is A to Z', () => {
  assert.deepEqual(catalog('az'), ['ash', 'moss', 'zebra']);
});

test('most popular, picked on a handheld, is most popular first', () => {
  assert.deepEqual(catalog('popular'), ['ash', 'moss', 'zebra']);
});

test('with no sort picked, a handheld shows what runs well on it first', () => {
  assert.deepEqual(catalog(undefined), ['zebra', 'ash', 'moss']);
});

test('with no sort picked, any other PC shows the most popular first', () => {
  assert.deepEqual(catalog(undefined, false), ['ash', 'moss', 'zebra']);
});
