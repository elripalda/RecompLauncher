// Home's title block in Big Picture where the web view draws on the processor (body.cpu-draw): it
// paints its whole area again on every frame of its motion there, so its new words are simply there,
// and it (with the arrow under the dock) is gone or back at once. With a graphics card it keeps its motion.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const KEYFRAMES = /@keyframes [\w-]+\{(?:[^{}]*\{[^{}]*\})*\}/g;
const rules = [...css.replace(KEYFRAMES, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].trim().split(','), body: m[2] }));
const CPU = 'body.cpu-draw ';
// What fades as the page leaves the dock and comes back to it: the title block, the arrow under the dock.
const FADES = ['.tv-hero', '.tv-down'];
// The title block's words, which rise in again at each stop along the dock.
const WORDS = '.tv-hero.swap>*';

// Every value tv.css gives one selector for one property, in the file's order.
function declared(sel, prop) {
  const value = new RegExp(`(?:^|;)${prop}:([^;]+)`);
  return rules.filter((r) => r.selectors.includes(sel)).map((r) => (r.body.match(value) || [])[1]).filter(Boolean);
}

test('the title block and the arrow fade with a graphics card', () => {
  for (const sel of FADES) {
    const fades = declared(sel, 'transition');
    assert.ok(fades.length && !fades.includes('none'), sel);
  }
});

test('drawn on the processor, the title block and the arrow are gone or back at once', () => {
  for (const sel of FADES) assert.deepEqual(declared(CPU + sel, 'transition'), ['none'], sel);
});

test('the title block\'s words rise in with a graphics card', () => {
  const rise = declared(WORDS, 'animation');
  assert.ok(rise.length && !rise.includes('none'));
});

test('drawn on the processor, the title block\'s new words are simply there', () => {
  assert.deepEqual(declared(CPU + WORDS, 'animation'), ['none']);
});
