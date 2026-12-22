// Big Picture's Settings, Covers Only: the same switch as the desktop's and the phone's
// (ui.hide_names). On, the Library grid shows just the covers, with no name under any of them, not
// even the one you're on, and Home's wide row drops the names on its pictures.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';

// The Library's grid as libView draws it, with Covers Only on or off.
function library(ui) {
  const c = vm.createContext({
    S: { settings: { ui } },
    TV: { w: 1920, view: 'library' }, SX: 96, LAZY: new Map(), lazyN: 0, ios: () => false,
    stageSize: () => [1920, 1080],
    poster: (a) => `<div class="tv-cell"><button class="tv-poster"></button><span class="tv-name">${a.id}</span></div>`,
  });
  vm.runInContext(line('const COVER_MIN =') + line('const coverMin =') + line('const coversOnly =') + fn('evenCols') + fn('grid') + fn('libView'), c);
  return vm.runInContext('libView', c)([{ id: 'zelda' }, { id: 'sonic' }]);
}

test('Covers Only on: the Library grid is marked bare, and the bare grid hides every name', () => {
  assert.match(library({ hide_names: true }), /^<div class="tv-grid bare"/);
  assert.ok(css.includes('.tv-grid.bare .tv-name,.tv-grid.bare .tv-sub{display:none}'));
});

test('Covers Only off, or never set: the names stay', () => {
  assert.match(library({}), /^<div class="tv-grid "/);
  assert.match(library({ hide_names: false }), /^<div class="tv-grid "/);
});

test('the Wide view follows it too', () => {
  assert.match(library({ tv_view: 'wide', hide_names: true }), /^<div class="tv-grid bare"/);
  assert.match(library({ tv_view: 'wide' }), /^<div class="tv-grid "/);
});

test('the focused cover gets no name of its own either: nothing in the rule spares it', () => {
  assert.doesNotMatch(css, /\.tv-grid\.bare [^{]*\.f[^{]*\.tv-name/);
});

test('Home\'s wide row leaves the name off its pictures with Covers Only on', () => {
  assert.match(tv, /\$\{wide && !grid && !coversOnly\(\) \? `<span class="cap">/);
});
