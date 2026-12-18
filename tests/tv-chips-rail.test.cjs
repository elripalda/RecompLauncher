const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.css'), 'utf8');

test('Big Picture: the filter chips stop before the scroll rail on the right', () => {
  assert.match(css, /\.tv-rowview\.chips\{clip-path:inset\(-20px calc\(var\(--sx,96px\) - 40px\) -20px 0\)\}/);
});
