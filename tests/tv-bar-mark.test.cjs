// Big Picture's bar: nothing at its left end. The mark there looked out of place next to the
// sections; the empty end keeps its place so the sections stay in the middle and the clock at the right.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

test('the bar\'s left end is empty, and still there', () => {
  const bar = tv.match(/^ {2}const bar = \(\) => `([^\n]*)/m)[1];
  assert.match(bar, /^<header class="tv-bar"><div class="tv-brand" aria-hidden="true"><\/div>$/);
  assert.doesNotMatch(bar, /MARK|tv-wm|wordmark/);
});
