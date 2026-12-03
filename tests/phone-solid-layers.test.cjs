// The search screen and the band behind the clock are solid, so the page under them never shows through.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.css'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.js'), 'utf8');

test('the search screen has a solid background', () => {
  assert.match(css, /\.ph-so\{[^}]*background:rgb\(var\(--bgc\)\);/);
});

test('the band behind the clock is solid down to the clock bar, then fades', () => {
  assert.match(css, /\.ph-safe-t\{[^}]*background:linear-gradient\(rgb\(var\(--bgc\)\) 0,rgb\(var\(--bgc\)\) var\(--pt\),rgba\(var\(--bgc\),0\) 100%\)/);
});

test('closing search clears the old results once it has faded out', () => {
  const close = js.slice(js.indexOf('function closeSearch()'), js.indexOf('// ---------- sheets'));
  assert.match(close, /setTimeout\(\(\) => \{ if \(!P\.search\) el\.so\.innerHTML = ''; \}, 300\)/);
});
