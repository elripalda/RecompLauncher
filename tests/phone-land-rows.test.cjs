// Held sideways, rows of covers on the tabs stop short of the side menu instead of running under it.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.css'), 'utf8');

test('a row on the tabs stops before the menu on the right', () => {
  assert.match(css, /\.ph-land:not\(\.ph-flip\) \.ph-view \.ph-hs\{margin-right:calc\(var\(--nvr\) \+ 12px\);padding-right:calc\(4px \+ var\(--pnr\)\)\}/);
});

test('with the menu on the left, a row starts after it', () => {
  assert.match(css, /\.ph-land\.ph-flip \.ph-view \.ph-hs\{margin-left:calc\(var\(--nvl\) \+ 12px\);padding-left:calc\(4px \+ var\(--pnl\)\);scroll-padding-left:calc\(4px \+ var\(--pnl\)\)\}/);
});

test('game pages, which hide the menu, keep full-width rows', () => {
  assert.doesNotMatch(css, /\.ph-land[^{]*\.ph-more \.ph-hs\{/);
});
