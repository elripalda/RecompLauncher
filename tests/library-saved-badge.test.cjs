// #1049: a saved game that isn't installed said "In Library" on the Library page itself, where every
// game is. The label is for the Catalog and the other lists.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

// The real tiles and the real Library grid, with one saved game in the list.
function page({ game = {}, wide = false } = {}) {
  const a = Object.assign({ id: 'example', name: 'Example', cover: '' }, game);
  const S = { library: {}, owned: {}, jobs: {}, updates: {}, running: new Set(), uninstalling: new Set(), settings: { ui: { lib_view: wide ? 'wide' : '' } } };
  const c = vm.createContext({
    S, a, devicePixelRatio: 1,
    t: (s) => s, tf: (s) => s, tn: (n, one) => one, soonNoteText: () => '',
    parentId: (id) => id, forOS: () => true, isSaved: () => true, savedSoon: () => false,
    libList: () => [{ g: { id: a.id }, a, saved: true }],
    packWall: () => [], packFour: () => '', gridOf: () => '', logoOf: () => '', pic: () => '', thumbOf: String, media: String, cssUrl: String,
    verGroup: () => null, easyTag: () => false, needsSetup: () => false, setupDone: () => true, coverLabel: () => '', coverLabelPush: () => '',
    newConId: () => 'c', consoleLine: () => '', tileBasedOn: () => '', devOf: () => null, osMarks: () => '', shownName: () => a.name, shortName: String, DOWN: '', PLUS: '',
  });
  vm.runInContext(['esc', 'libTile', 'libWide', 'tileThumb', 'showVer', 'isMissing'].map(line).join('\n'), c);
  vm.runInContext(['status', 'poster', 'tile', 'libraryGrid'].map(fn).join('\n'), c);
  return c;
}
const library = (p) => vm.runInContext('libraryGrid()', p);
const catalog = (p) => vm.runInContext('tile(a, { quick: true })', p);

test('a saved game on the Library page says it is not installed, and not that it is in the Library', () => {
  const html = library(page());
  assert.match(html, /Not installed/);
  assert.doesNotMatch(html, /In Library/);
});

test('the same on a wide tile', () => {
  assert.doesNotMatch(library(page({ wide: true })), /In Library/);
});

test('the same game in the Catalog still says In Library', () => {
  assert.match(catalog(page()), /<span class="badge tl lib">In Library<\/span>/);
});

test('a saved game that is not out yet keeps its Soon label on the Library page', () => {
  assert.match(library(page({ game: { soon: true } })), /class="badge tr soon">Soon</);
});
