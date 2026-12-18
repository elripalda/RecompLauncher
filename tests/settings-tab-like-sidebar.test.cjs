// The new look dropped the cyan bar on the left of the sidebar's picked page; Settings' own menu
// still had it. It's picked the same way as the sidebar now.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/app.css'), 'utf8');

test("Settings' picked page looks like the sidebar's", () => {
  const on = css.match(/^\.set-tab\.on\{[^}]*\}/m)[0];
  assert.doesNotMatch(on, /box-shadow/, 'no bar on the left');
  assert.match(on, /background:var\(--card2\)/);
  assert.match(css, /^\.set-tab\.on svg\{color:var\(--cyan\)\}/m);
  assert.match(css, /^\.nav\.on\{box-shadow:none\}/m, 'the sidebar has no bar either');
});
