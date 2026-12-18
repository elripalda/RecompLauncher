// Account's saved number is the same list Saved for Later shows: games this phone can get, not the
// account's saves from every system.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('one list for both', () => {
  assert.match(phone, /const savedHere = \(\) => savedItems\(\)\.map\(\(x\) => x\.a\)\.filter\(\(a\) => a && !a\.soon && forOS\(a\)\);/);
  assert.match(phone, /\[savedHere\(\)\.length, t\('saved'\), 'data-tab="library"'\]/);
  assert.match(phone, /const savedList = savedHere\(\);/);
  assert.doesNotMatch(phone, /Object\.keys\(saved\(\)\)\.length, t\('saved'\)/);
});
