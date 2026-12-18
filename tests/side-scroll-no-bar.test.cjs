// In a short window the sidebar's scrollbar sat over its icons (76px wide when narrow). It still
// scrolls, but shows no bar.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/app.css'), 'utf8');

test('the sidebar scrolls without a scrollbar over its icons', () => {
  const rule = css.match(/^\.side-scroll\{[^}]*\}/m)[0];
  assert.match(rule, /overflow-y:auto/, 'short windows still reach every page');
  assert.match(rule, /scrollbar-width:none/);
  assert.match(css, /^\.side-scroll::-webkit-scrollbar\{display:none\}/m);
});
