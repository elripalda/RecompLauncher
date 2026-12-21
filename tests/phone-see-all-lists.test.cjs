// Home's See All buttons open that row's whole list, not the Catalog tab: Recently Updated went
// to the Catalog's search box and Just Added to its Popular order.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const body = (name) => phone.match(new RegExp(`function ${name}\\([^)]*\\) \\{[^]*?\\n  \\}\\n`))[0];

test('each row of Home has its own See All list', () => {
  const home = body('viewHome');
  assert.doesNotMatch(home, /data-tab="catalog">\$\{esc\(t\('See All'\)\)\}/);
  assert.match(home, /data-sub="list" data-k="\$\{k\}"/);
  // The rows come in the player's order (Settings, Home Rows), each list row with its See All.
  assert.match(home, /\$\{shownRows\('home'\)\.map\(\(k\) => \{/);
  assert.match(home, /const L = rowList\(k\);\n        return row\(k, L\.name, L\.list, L\.sub, seeAll\(k\)\);/);
  assert.match(phone, /home: \['continue', 'trend', 'popular', 'easy', 'updated', 'new', 'played', 'genres'\]/);
});

test('the lists are the rows themselves, in the same order', () => {
  const rl = body('rowList');
  assert.match(rl, /k === 'updated'\) return \{ name: t\('Recently Updated'\), list: recentlyUpdated\(all\)/);
  assert.match(rl, /k === 'new'\) return \{ name: t\('Just Added'\), list: \[\.\.\.all\]\.sort\(byNew\)/);
  assert.match(rl, /name: t\(IOS \? 'Popular' : 'Popular on Android'\), list: \[\.\.\.all\]\.sort\(byDl\)/);
});

test('a list page shows every game, a few rows at a time', () => {
  const sub = body('subHTML');
  assert.match(sub, /s\.t === 'list'/);
  assert.match(sub, /L\.list\.slice\(0, s\.n \|\| ALL_STEP\)/);
  const more = body('moreList');
  assert.match(more, /s\.n = \(s\.n \|\| ALL_STEP\) \+ ALL_STEP/);
  assert.match(phone, /if \(n === el\.sp\) \{ subBar\(\); moreList\(\); \}/);
});

test('a See All button passes its row to the page it opens', () => {
  assert.match(phone, /return openSub\(d\.k \? \{ t: d\.sub, k: d\.k \} : \{ t: d\.sub \}\);/);
});
