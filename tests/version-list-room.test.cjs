const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// A row of the versions list, on a page too narrow for the name and its labels (Installed, a
// newer version, Recommended) side by side. The labels don't shrink, so on one line they squeezed
// the name down to nothing: it was the current version's, the one with most labels, that vanished.
const css = fs.readFileSync(path.join(__dirname, '../ui/app.css'), 'utf8');
const rule = (selector) => {
  const at = css.indexOf(`\n${selector}{`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf('}', at));
};

test('labels go to the next line of a versions row instead of squeezing the name out', () => {
  assert.match(rule('.v-n'), /flex-wrap:wrap/);
  assert.match(rule('.vtag'), /flex:none/);
});

test('a name longer than the row is cut with dots, not wider than the row', () => {
  const name = rule('.v-n b');
  assert.match(name, /max-width:100%/);
  assert.match(name, /text-overflow:ellipsis/);
});
