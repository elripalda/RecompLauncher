// Big Picture's Library comes in the order the player picked for the Library on the desktop (#271):
// tv.js pageLibrary with app.js's own sorting.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
// A function of the two files, or nothing when it isn't there.
const fn = (src, name) => (src.match(new RegExp(`^( *)function ${name}\\([^]*?^\\1}`, 'm')) || [''])[0];
const line = (src, name) => src.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0];

const GAMES = {
  wit: { id: 'wit', name: 'Witch Port', game: 'Battle Two', origin: 'n64' },
  ash: { id: 'ash', name: 'Ash Valley', game: 'Valley of Ash', origin: 'switch' },
  mon: { id: 'mon', name: 'Monument', game: 'Chronicles', origin: 'n64' },
  zed: { id: 'zed', name: 'Zed Later', game: 'Zed' },
  bay: { id: 'bay', name: 'Bay Later', game: 'Bay' },
};
const PLAYED = { wit: { last_played: 20, played_secs: 5 }, ash: { last_played: 30, played_secs: 7 }, mon: { last_played: 10, played_secs: 9 } };

// `picked`: the sort the player saved. `now`: the one the desktop's Library has at the moment.
function bigPicture(picked, now = picked || 'played') {
  const library = Object.fromEntries(Object.entries(PLAYED).map(([id, g]) => [id, { id, ...g }]));
  const c = vm.createContext({
    S: { library, lib: { sort: now }, settings: { ui: { saved: { zed: 1, bay: 2 }, lib_sort: picked } } },
    byId: (id) => GAMES[id], libApp: (g) => GAMES[g.id], libRecs: () => Object.values(library), consolesOf: (a) => [a.origin], originName: (o) => ({ n64: 'Nintendo 64', switch: 'Nintendo Switch' })[o] || '',
    gamePlaytime: (a) => library[a.id], backdrop: () => '', bar: () => '', hints: () => '', region: String, t: (s) => s, esc: String, libView: (list) => list.map((a) => a.id).join(' '),
  });
  vm.runInContext([line(app, 'saved'), ...['savedItems', 'sortByConsole', 'sortLib'].map((n) => fn(app, n)), line(tv, 'installed'), fn(tv, 'pageLibrary')].join('\n'), c);
  return c.pageLibrary().trim().split(' ');
}
const installed = (...sorts) => bigPicture(...sorts).slice(0, 3);

test('sorted A to Z on the desktop, Big Picture\'s Library is too', () => {
  assert.deepEqual(installed('az'), ['ash', 'mon', 'wit']);
});

test('sorted by the game each recomp is of', () => {
  assert.deepEqual(installed('game'), ['wit', 'mon', 'ash']);
});

test('sorted by the time played', () => {
  assert.deepEqual(installed('time'), ['mon', 'ash', 'wit']);
});

test('sorted by console', () => {
  assert.deepEqual(installed('console'), ['mon', 'wit', 'ash']);
});

test('with no sort picked, the game played last comes first', () => {
  assert.deepEqual(installed(), ['ash', 'wit', 'mon']);
});

test('See all on Home sorts the desktop\'s Library by last played for one visit, Big Picture keeps the saved order', () => {
  assert.deepEqual(installed('az', 'played'), ['ash', 'mon', 'wit']);
});

test('games saved for later still come after the installed ones', () => {
  assert.deepEqual(bigPicture('az').slice(3), ['bay', 'zed']);
});
