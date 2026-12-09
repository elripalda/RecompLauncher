// Big Picture's sheets, file browser, screenshots and wait for a key where the web view draws on the
// processor (body.cpu-draw): a layer that slides or fades in over the page paints the whole window
// again on every frame there, so they're simply there, and gone at once. With a graphics card they
// keep their motion.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const KEYFRAMES = /@keyframes [\w-]+\{(?:[^{}]*\{[^{}]*\})*\}/g;
const rules = [...css.replace(KEYFRAMES, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].trim().split(','), body: m[2] }));
const CPU = 'body.cpu-draw ';
// What comes in over the page: the layers themselves and the parts of them that move on their own.
const OVER = ['.tv-sheet', '.tv-sheet-in', '.tb-in', '.tb-menu', '.tv-viewer', '.tv-viewer img', '.tv-capture'];

// Every value tv.css gives one selector for one property, in the file's order.
function declared(sel, prop) {
  const value = new RegExp(`(?:^|;)${prop}:([^;]+)`);
  return rules.filter((r) => r.selectors.includes(sel)).map((r) => (r.body.match(value) || [])[1]).filter(Boolean);
}

test('each layer that comes in over the page has an entrance of its own', () => {
  for (const sel of OVER) assert.ok(declared(sel, 'animation').some((v) => v !== 'none'), sel);
});

test('drawn on the processor, each of them is simply there', () => {
  for (const sel of OVER) assert.deepEqual(declared(CPU + sel, 'animation'), ['none'], sel);
});

test('drawn on the processor, a sheet or a screenshot that closes is gone at once', () => {
  const leaving = rules.flatMap((r) => r.selectors).filter((sel) => sel.endsWith('.out') && OVER.includes(sel.slice(0, -4)));
  assert.deepEqual(leaving, ['.tv-sheet.out', '.tv-viewer.out']);
  for (const sel of leaving) assert.deepEqual(declared(CPU + sel, 'display'), ['none'], sel);
});

test('with a graphics card they keep their motion', () => {
  for (const sel of OVER) assert.ok(!declared(sel, 'animation').includes('none'), sel);
  for (const sel of ['.tv-sheet.out', '.tv-viewer.out']) assert.deepEqual(declared(sel, 'display'), [], sel);
});
