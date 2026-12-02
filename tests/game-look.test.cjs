const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// feature-icons.js on its own, as the page loads it.
function icons() {
  const c = vm.createContext({ window: {} });
  vm.runInContext(read('feature-icons.js'), c);
  return c.window.FeatIcons;
}

test('a feature gets its icon from its own words, and a tick when no rule knows it', () => {
  const F = icons();
  assert.equal(F.feat('Widescreen'), 'rectangle-horizontal');
  assert.equal(F.feat('60 FPS'), 'gauge');
  assert.equal(F.feat('High FPS'), 'gauge');
  assert.equal(F.feat('Something nobody has heard of'), 'check');
  assert.match(F.svg(F.feat('Mods'), 15), /^<svg class="fi" viewBox="0 0 24 24" width="15" height="15"/);
});

test('a long feature line is shown by its label', () => {
  const F = icons();
  assert.equal(F.short('Controls: remappable keyboard, mouse and controller buttons'), 'Controls');
  assert.equal(F.short('Mod support'), 'Mod support');
});

// The numbers beside Play: the strip's own boxes, plus the download's size and latest release.
function stats(a) {
  const c = vm.createContext({
    GS_IC: { size: '', cal: '' }, t: (x) => x, esc: (x) => String(x == null ? '' : x), date: (x) => (x ? 'on ' + x : ''),
    gameStatBoxes: () => [['', 'Version', 'v1', 'gs-ver'], ['', 'Players', '12']],
    gsBox: (ic, k, v, cls = '') => `<div class="${cls}">${k}=${v}</div>`,
  });
  vm.runInContext(fn('gameStrip') + fn('gameStats'), c);
  c.a = a;
  return { panel: vm.runInContext('gameStats(a)', c), strip: vm.runInContext('gameStrip(a)', c) };
}
const keys = (html) => [...html.matchAll(/<span class="gs-k">([^<]*)<\/span>/g)].map((m) => m[1]);

test('the panel beside Play lists the version, then size and latest release, then the rest', () => {
  assert.deepEqual(keys(stats({ size: '51 MB', released: '2025-04-03' }).panel), ['Version', 'Size', 'Latest release', 'Players']);
});

test('the panel leaves out a size or a release date the catalog does not have', () => {
  assert.deepEqual(keys(stats({}).panel), ['Version', 'Players']);
  assert.deepEqual(keys(stats({ size: '51 MB' }).panel), ['Version', 'Size', 'Players']);
});

test('the strip on Overview shows the same boxes as the panel', () => {
  const s = stats({}).strip;
  assert.match(s, /^<div class="gstrip" style="--gs-n:2">/);
  assert.match(s, /Version=v1/);
  assert.match(s, /Players=12/);
});
