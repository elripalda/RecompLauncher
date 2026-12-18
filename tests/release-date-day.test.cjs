// A recomp released on Nov 29 read "Nov 28" on its game page but "Nov 29" in its Updates tab, west of
// UTC. The catalog gives a bare day ("2026-11-29"), which Date reads as midnight UTC. date() now
// keeps a bare day as that day wherever the player is.
process.env.TZ = 'America/Denver';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8');

const src = app.match(/^const DAY_ONLY = .*$/m)[0] + '\n' + app.match(/^const date = \(s\) => \{[\s\S]*?^\};$/m)[0];
const date = new Function('curLocale', `${src} return date;`)(() => 'en-US');

test('a bare day stays that day west of UTC', () => {
  assert.equal(date('2026-11-29'), 'Nov 29, 2026');
});

test('a full time still reads in local time', () => {
  // 22:06 UTC on Nov 29 is 15:06 the same day in Denver.
  assert.equal(date('2026-11-29T22:06:01Z'), 'Nov 29, 2026');
  // 03:00 UTC on Nov 30 is still Nov 29 in Denver.
  assert.equal(date('2026-11-30T03:00:00Z'), 'Nov 29, 2026');
});

test('nothing or nonsense reads as nothing', () => {
  assert.equal(date(''), '');
  assert.equal(date('soon'), '');
});
