// Achievements are open to everyone signed in: the game page's tab carries no Dev or Beta badge,
// and players aren't labelled Tester on the desktop, phone or Big Picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');

test("the game page's Achievements tab has no badge", () => {
  assert.match(read('achievements.js'), /\[\['ach', t\('Achievements'\), ''\]\]/);
});

test('nobody is labelled Tester', () => {
  for (const f of ['achievements.js', 'phone.js', 'tv.js']) assert.doesNotMatch(read(f), /t\('Tester'\)/, f);
});
