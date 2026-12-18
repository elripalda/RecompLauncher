// A game played only for a moment has no session the launcher could count yet: its phone page shows
// just the time played, not "Sessions 0" and "This Week: Not yet" beside "Under a minute".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const js = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const box = js.slice(js.indexOf('function playBox(a)'), js.indexOf('function gameAbout('));

test('without a counted session only the time played shows', () => {
  assert.match(box, /const nums = !count \? \[played\] : \[/);
});

test('with sessions it still shows all five numbers', () => {
  for (const k of ['This Week', 'This Month', 'Sessions', 'Longest']) assert.ok(box.includes(`t('${k}')`), k);
});

test('a lone tile spans the whole row', () => {
  assert.match(css, /\.ph-play>div:only-child\{grid-column:1\/-1\}/);
});

// On the game page the box is a 3-column table with a filler cell, so a lone tile sat in one
// column with an empty half beside it.
test("on the game page a lone tile isn't left beside an empty filler", () => {
  assert.match(box, /class="ph-play\$\{nums\.length === 1 \? ' one' : ''\}"/);
  assert.match(css, /\.ph-gpb>\.ph-play\.one\{grid-template-columns:1fr\}/);
  assert.match(css, /\.ph-gpb>\.ph-play\.one::after\{display:none\}/);
});
