// Big Picture's Settings, Cover Size: how many covers a row of the Library grid fits. Smaller fits
// 9 at full size, Medium (the default) 7 as before, Larger 5. Only the Library: the Catalog's grids
// keep their own size.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';

// The Library's grid as libView draws it, at a stage width, with this many games and this setting.
function libraryGrid(covers, games = 40, width = 1920) {
  const c = vm.createContext({
    S: { settings: { ui: covers === undefined ? {} : { tv_covers: covers } } },
    TV: { w: width, view: 'library' }, SX: 96, LAZY: new Map(), lazyN: 0, ios: () => false,
    stageSize: () => [width, 1080],
    poster: (a) => `<i>${a.id}</i>`,
  });
  vm.runInContext(line('const COVER_MIN =') + line('const coverMin =') + fn('evenCols') + fn('grid'), c);
  const list = Array.from({ length: games }, (_, i) => ({ id: 'g' + i }));
  const html = vm.runInContext('(list) => grid(list, "L", { min: coverMin() })', c)(list);
  return Number(html.match(/repeat\((\d+),/)[1]);
}

test('Medium, the default, fits 7 a row as before', () => {
  assert.equal(libraryGrid(undefined), 7);
  assert.equal(libraryGrid(''), 7);
});

test('Smaller fits 9 a row, Larger 5', () => {
  assert.equal(libraryGrid('small'), 9);
  assert.equal(libraryGrid('large'), 5);
});

test('a setting it doesn\'t know is Medium', () => {
  assert.equal(libraryGrid('huge'), 7);
});

test('libView passes the size to the Library grid', () => {
  assert.match(fn('libView'), /return grid\(list, 'L', \{ min: coverMin\(\)[,}]/);
});
