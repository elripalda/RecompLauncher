// Big Picture's moves where the web view draws on the processor (body.cpu-draw): anything that glides
// after the focus paints its part of the window again on every frame there, so it is in its new place
// at once, and what comes in with the focus is simply there. With a graphics card they keep their glide.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const KEYFRAMES = /@keyframes [\w-]+\{(?:[^{}]*\{[^{}]*\})*\}/g;
const rules = [...css.replace(KEYFRAMES, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].trim().split(','), body: m[2] }));
const CPU = 'body.cpu-draw ';
const RING = '.tv-stage [data-f]';
// What glides after the focus besides the ring: the row and the page that bring it into view, the
// highlight under the tabs and under the chips, the Settings panel beside its list, the scroll rail.
const GLIDES = ['.tv-row', '.tv-scroll', '.tv-tab-pill', '.tv-chip-pill', '.tv-setpanel', '.tv-rail i'];
// What comes in with the focus: the focused game's glow, the Settings panel's new words.
const COMES_IN = ['.tv-cell:has(.tv-poster.f) .aura', '.tv-setpanel.swap>*'];

// Every value tv.css gives one selector for one property, in the file's order.
function declared(sel, prop) {
  const value = new RegExp(`(?:^|;)${prop}:([^;]+)`);
  return rules.filter((r) => r.selectors.includes(sel)).map((r) => (r.body.match(value) || [])[1]).filter(Boolean);
}

test('the ring and everything that follows the focus glide with a graphics card', () => {
  for (const sel of [RING, ...GLIDES]) {
    const glides = declared(sel, 'transition');
    assert.ok(glides.length && !glides.includes('none'), sel);
  }
});

test('drawn on the processor, the ring is gone from where it was at once', () => {
  assert.deepEqual(declared(CPU + RING, 'transition'), ['none!important']);
});

test('the ring has to be important there, because the dock cards mark their own glide important', () => {
  assert.ok(declared('.tv-dk', 'transition').every((v) => v.endsWith('!important')));
});

test('drawn on the processor, the row, the page, the highlights, the panel and the rail move at once', () => {
  for (const sel of GLIDES) assert.deepEqual(declared(CPU + sel, 'transition'), ['none'], sel);
});

test('a finger fling still glides there: it is set on the row or the page, which wins over a rule that is not important', () => {
  for (const sel of ['.tv-row', '.tv-scroll']) assert.ok(declared(CPU + sel, 'transition').every((v) => !v.includes('!important')), sel);
});

test('the glow and the panel come in with an animation with a graphics card', () => {
  for (const sel of COMES_IN) assert.ok(declared(sel, 'animation').some((v) => v !== 'none'), sel);
});

test('drawn on the processor, the glow and the panel\'s new words are simply there', () => {
  for (const sel of COMES_IN) assert.deepEqual(declared(CPU + sel, 'animation'), ['none'], sel);
});
