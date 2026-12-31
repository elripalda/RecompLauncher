// Big Picture: where focus goes on a new page is looked for on that page only. On a phone or tablet
// the page going away is still under the new one for a moment, and focus put there went with it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const tv = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8');

test('the first item and the fallbacks come from the new page, not the one leaving', () => {
  const at = tv.indexOf("const first = $('.tv-region .tv-btn.main");
  const part = tv.slice(at, tv.indexOf('TV.focusKey = null;', at));
  assert.match(part, /\$\('\.tv-region \.tv-btn\.main\[data-f\]:not\(\[disabled\]\)', fresh\) \|\| \$\('\.tv-region \[data-f\]:not\(\[disabled\]\):not\(\[data-key\^="note:"\]\):not\(\[data-key="u:@all"\]\):not\(\[data-libtab\]\):not\(\[data-tvact="getmore"\]\)', fresh\)/);
  assert.match(part, /want = \$\('\.tv-tab\.on', fresh\) \|\| \$\('\.tv-back', fresh\) \|\| \$\('\[data-f\]', fresh\)/);
  assert.doesNotMatch(part.split('\n').slice(0, 6).join('\n'), /, root\)/);
});

test('the Settings panel describes a row of the page that is up', () => {
  assert.match(tv, /el = \$\('\.tv-setwrap \.tv-list \[data-f\]', stage\(\) \|\| root\) \|\| el;/);
});
