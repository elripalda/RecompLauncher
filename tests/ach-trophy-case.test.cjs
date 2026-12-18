// The Achievements page reads like a trophy case: the profile's numbers each have their own icon
// and colour (gold for Points and Mastered), unlocks get a gold star, and the leaderboard's top
// three get gold, silver and bronze medals.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ach = fs.readFileSync(path.join(__dirname, '..', 'ui/achievements.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/app.css'), 'utf8');

test('the top three on a leaderboard get a medal, nobody else', () => {
  const line = ach.match(/^ {4}const medal = .*$/m)[0];
  const medal = new Function(`${line.trim()} return medal;`)();
  assert.equal(medal(1), ' m1');
  assert.equal(medal(2), ' m2');
  assert.equal(medal(3), ' m3');
  assert.equal(medal(4), '');
  assert.equal(medal(undefined), '');
  assert.match(ach, /<div class="achp-lr\$\{you \? ' you' : ''\}\$\{medal\(r\.rank\)\}">/);
});

test("each of the profile's numbers has its icon and colour", () => {
  assert.match(ach, /t\('Points'\), rk\(p\.rank\), '', TROPHY, 'gold'\)/);
  assert.match(ach, /SCORE_NOTE, SPARK, 'cyan'\)/);
  assert.match(ach, /t\('Beaten'\), '', '', FLAGP, 'silver'\)/);
  assert.match(ach, /t\('Mastered'\), '', '', CROWN, 'gold'\)/);
  for (const k of ['gold', 'cyan', 'silver']) assert.match(css, new RegExp(`^\\.achp-stat\\.${k}\\{--tone:`, 'm'), k);
  for (const m of ['m1', 'm2', 'm3']) assert.match(css, new RegExp(`^\\.achp-lr\\.${m} \\.achp-rk\\{background:`, 'm'), m);
});
