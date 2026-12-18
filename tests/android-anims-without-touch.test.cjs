// On Android the web view only gets focus with the first touch. The desktop pauses every animation
// while its window isn't focused (body.unfocused), so on a phone nothing moved until a finger came
// down: the start-up wall of covers stood still, its loading bar didn't sweep, and pages that slide
// or fade in just appeared. On Android, being on the screen is enough.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8');
const line = app.match(/^const windowInFront = .*$/m)[0];

function inFront({ droid, hidden = false, focus = false }) {
  const document = { hidden, hasFocus: () => focus, documentElement: { classList: { contains: (c) => c === 'droid' && droid } } };
  return new Function('document', `${line} return windowInFront();`)(document);
}

test('on Android the launcher is in front while it can be seen, touched yet or not', () => {
  assert.equal(inFront({ droid: true, focus: false }), true);
  assert.equal(inFront({ droid: true, hidden: true }), false);
});

test('on a PC it still goes by focus', () => {
  assert.equal(inFront({ droid: false, focus: false }), false);
  assert.equal(inFront({ droid: false, focus: true }), true);
  assert.equal(inFront({ droid: false, focus: true, hidden: true }), false);
});
