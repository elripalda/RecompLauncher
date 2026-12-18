// The phone's Trending list is this week's chart: the line under each game says how it moved
// since last week, not its all-time player count (which made the order look wrong).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('chart games say how they moved, the ones that fill it up say how many play them', () => {
  const fn = phone.match(/function trendSub\(a\) \{[^]*?\n  \}\n/)[0];
  assert.match(fn, /if \(!e\) return listLine\(a, 'players'\);/);
  assert.match(fn, /e\.move === 'up' && last > rank/);
  assert.match(fn, /t\('Same as last week'\)/);
});

test('the Top 10 page uses it', () => {
  assert.equal((phone.match(/lrow\(a, \{ rank: i \+ 1, sub: trendSub\(a\) \}\)/g) || []).length, 1);
});

// The Catalog is Consoles, then All Games with its Sort: Trending is on Home (and its Top 10 page).
test('the Catalog has no Trending list', () => {
  const cat = phone.match(/function viewCatalog\(\) \{[^]*?\n  \}\n/)[0];
  assert.doesNotMatch(cat, /Trending This Week/);
  assert.match(cat, /data-key="cons"[^]*data-key="all"/);
});
