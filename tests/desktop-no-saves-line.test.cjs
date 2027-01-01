// In the desktop Saves page, a game without copies only says "Not played yet" when it hasn't been played.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const js = fs.readFileSync(path.join(__dirname, '..', 'ui', 'account.js'), 'utf8');

test('a played game without saves found says so', () => {
  const fn = js.slice(js.indexOf('function noSavesLine(x)'), js.indexOf('function pageSaves()'));
  assert.match(fn, /if \(x\.found\) return t\('Saves found, copied after you play'\);/);
  assert.match(fn, /\(S\.library\[x\.id\] \|\| \{\}\)\.played_secs > 0 \? t\('Played, but no saves found yet'\) : t\('Not played yet'\)/);
});

test('the No saves yet shelf uses it', () => {
  const page = js.slice(js.indexOf('function pageSaves()'));
  assert.match(page, /miniSlot\(.*, noSavesLine\(x\)\)/);
  assert.doesNotMatch(page, /x\.found \? t\('Saves found, copied after you play'\) : t\('Not played yet'\)/);
});
