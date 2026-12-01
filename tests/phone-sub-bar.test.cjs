// Scrolled down a page, a solid bar with the page's name sits behind the back button, so the list never runs under it.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.css'), 'utf8');
const js = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.js'), 'utf8');

test('the page header carries its name for the bar', () => {
  assert.match(js, /const subHead = [^\r\n]*<b class="ph-ptt" aria-hidden="true">\$\{esc\(title\)\}<\/b><\/div>/);
});

test('the bar shows once the page is scrolled', () => {
  assert.match(js, /function subBar\(\) \{ el\.sp\.classList\.toggle\('up', el\.sp\.scrollTop > 40\); \}/);
  assert.match(js, /if \(n === el\.sp\) \{? ?subBar\(\);[^\n]*\r?\n(?:\s*if \(n\.id === 'ph-v-home'\)[^\n]*\r?\n)?\s*if \(still\(\)\) return;/);
  // Opening a page or going back sets it straight away, even with no scroll to report it.
  assert.ok((js.match(/subBar\(\);/g) || []).length >= 4);
});

test('the bar is solid and sits under the button', () => {
  assert.match(css, /\.ph-ptop::before\{content:"";position:absolute;z-index:-1;[^}]*background:rgb\(var\(--bgc\)\);[^}]*opacity:0;/);
  assert.match(css, /\.ph-sp\.up \.ph-ptop::before,\.ph-sp\.up \.ph-ptt\{opacity:1\}/);
});
