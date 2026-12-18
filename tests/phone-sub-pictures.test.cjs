// Pages that slide in from the side (Consoles, Top 10...) load the pictures on their first screen
// once they're in, instead of waiting for a scroll.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('pictures on screen turn eager once a page is in', () => {
  const fn = phone.match(/function wakePics\(box\) \{[^]*?\n  \}\n/)[0];
  assert.match(fn, /img\[loading="lazy"\]/);
  assert.match(fn, /i\.loading = 'eager'/);
});

test('opening a page and moving between pages both wake them', () => {
  assert.match(phone, /setTimeout\(\(\) => \{ consFlow\(\); wakePics\(sp\);( moreList\(\);)? \}, 580\)/);
  assert.match(phone, /setTimeout\(\(\) => wakePics\(sp\), dir > 0 \? 560 : 480\)/);
});
