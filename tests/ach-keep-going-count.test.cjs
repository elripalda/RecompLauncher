// Keep Going read only "5 pts" for Foxhound while the Games tab read "1 of 54": Keep Going used the
// player's profile alone, which doesn't carry the list's size. It now uses the Games tab's entries.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ach = fs.readFileSync(path.join(__dirname, '..', 'ui/achievements.js'), 'utf8');

const body = ach.match(/^ {2}function games\(\) \{[\s\S]*?^ {2}\}$/m)[0];
const games = (A) => new Function('A', `${body} return games();`)(A);

test("a game's list size comes from the website's list when the profile hasn't got it", () => {
  const A = { list: [{ id: 'fox', achievements: 54, points: 900 }], profile: { games: [{ id: 'fox', unlocked: 1, points: 5, last: 9 }] } };
  const fox = games(A).find((g) => g.id === 'fox');
  assert.equal(fox.achievements, 54);
  assert.equal(fox.unlocked, 1);
  assert.equal(fox.last, 9);
});

test('Keep Going shows the same entries as the Games tab', () => {
  const pane = ach.match(/^ {2}function paneOverview\(\) \{[\s\S]*?^ {2}\}$/m)[0];
  assert.match(pane, /const all = new Map\(games\(\)\.map\(\(g\) => \[g\.id, g\]\)\);/);
  assert.match(pane, /\.slice\(0, 3\)\.map\(\(g\) => all\.get\(g\.id\) \|\| g\);/);
});
