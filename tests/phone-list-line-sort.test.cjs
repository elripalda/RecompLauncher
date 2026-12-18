// The number under a game in a phone list is the one the list is sorted by: downloads for Popular
// (and console pages), players for Most Played.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('the line follows the sort', () => {
  assert.match(phone, /function listLine\(a, by = pref\.sort\(\) === 'played' \? 'players' : 'dl'\) \{/);
  assert.match(phone, /const who = by === 'players' \? pl \|\| dl : dl \|\| pl;/);
});

test('console pages are ranked by downloads and say downloads', () => {
  assert.match(phone, /c\.list\.map\(\(a\) => card\(a, listLine\(a, 'dl'\)\)\)/);
  assert.match(phone, /list: list\.sort\(byDl\)/);
});
