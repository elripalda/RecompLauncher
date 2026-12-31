const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

function fnTv(name) {
  const start = tv.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, name);
  return tv.slice(start, tv.indexOf('\n  }', start) + 4);
}
function line(start) {
  const i = tv.indexOf(start);
  assert.ok(i >= 0, start);
  return tv.slice(i, tv.indexOf('\n', i));
}

// Big Picture's Library laid out the way Settings says, with the page around it stubbed.
function library(view, games) {
  const same = (x) => x;
  const c = vm.createContext({
    S: { settings: { ui: { tv_view: view } }, jobs: {}, library: {} }, TV: { w: 1920, h: 1080, view: 'library' }, SX: 96, LAZY: new Map(), lazyN: 0,
    stateBadge: () => '', plugIcon: () => '', packWall: () => [], packFour: () => '', gridOf: (a) => a.grid || '', esc: same, t: same, svg: () => '', media: same, thumbOf: same, sharpOf: same, android: () => false, cssUrl: same,
    status: () => 'installed', verGroup: () => null, savedSoon: () => false, fmtNum: same, easyTag: () => false,
    coverLabelPush: () => '', coverLabel: () => '[label]', devOf: () => null, TICK: () => '', pct: () => 0, shownName: (a) => a.name, consoleLine: () => '', newConId: () => 'con-1',
    stageSize: () => [1920, 1080], evenCols: (n, w, min, gap) => Math.max(1, Math.floor((w + gap) / (min + gap))),
  });
  vm.runInContext([line('const wideArt = '), line('const gridArt = '), line('const COVER_MIN = '), line('const coverMin = '), line('const coversOnly = '), fnTv('poster'), fnTv('grid'), fnTv('libView')].join('\n'), c);
  c.list = games;
  return vm.runInContext('libView(list)', c);
}
const zelda = { id: 'z', name: 'Zelda', cover: 'z-cover', hero: 'z-hero', grid: 'z-grid' };
const mario = { id: 'm', name: 'Mario', cover: 'm-cover', hero: 'm-hero' };

test('The Library\'s Wide view shows each game\'s Grid picture', () => {
  const html = library('wide', [zelda]);
  assert.match(html, /class="tv-poster wide"/);
  assert.match(html, /<img src="z-grid"/);
});

test('The Library\'s Wide view puts four games across', () => {
  assert.match(library('wide', [zelda, mario]), /repeat\(4,/);
});

test('A game with no Grid picture shows its background in the Wide view', () => {
  assert.match(library('wide', [mario]), /<img src="m-hero"/);
});

test('The Library\'s Covers view is unchanged', () => {
  const html = library('', [zelda]);
  assert.match(html, /<img src="z-cover"/);
  assert.match(html, /\[label\]/);
  assert.doesNotMatch(html, /z-grid/);
});

test("A wide tile's glow is wide like the tile, not a tall cover's glow hanging below it", () => {
  const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
  assert.match(library('wide', [zelda]), /<span class="aura wide" style="background-image:url\('z-grid'\)">/);
  assert.match(library('', [zelda]), /<span class="aura" style=/);
  assert.ok(css.includes('.tv-cell .aura.wide{aspect-ratio:920/430}'));
  assert.ok(css.includes('.tv-poster.wide{aspect-ratio:920/430;'), 'the same shape as the tile');
});
