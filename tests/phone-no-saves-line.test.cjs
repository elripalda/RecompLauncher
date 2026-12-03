// In Saves, a game without copies only says "Not played yet" when it hasn't been played.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const js = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.js'), 'utf8');

test('a played game without saves found says so', () => {
  const fn = js.slice(js.indexOf('function noSavesLine(x)'), js.indexOf('function viewSaves()'));
  assert.match(fn, /if \(x\.found\) return t\('Saves found, copied after you play'\);/);
  assert.match(fn, /\(S\.library\[x\.id\] \|\| \{\}\)\.played_secs > 0 \? t\('Played, but no saves found yet'\) : t\('Not played yet'\)/);
});

test('both Saves lists use it, and the copies sheet no longer says "Not played yet"', () => {
  assert.equal((js.match(/noSavesLine\(x\)\)/g) || []).length, 2);
  assert.doesNotMatch(js, /t\('Not played yet'\)\)/);
  assert.match(js, /t\('No copies yet\. One is made after you play\.'\)/);
});
