// The phone's Achievements page: a game played on a PC that the phone's list doesn't have (a
// Mastered game, a recent unlock) opens its page on the website instead of doing nothing, and the
// leaderboard's rows sit inside their panel instead of running to its edges.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const ach = phone.match(/function achHTML\(\) \{[^]*?\n  \}\n/)[0];

test('a game the phone doesn\'t list opens on the website', () => {
  assert.match(ach, /const web = \(id\) => `data-act="url" data-url="\$\{esc\(SITE \+ '\/game\/' \+ encodeURIComponent\(id\)\)\}"`;/);
  assert.match(ach, /if \(a\) return card\(a, sub\);/);
  assert.match(ach, /\$\{appOf\(r\.game\) \? `data-open="\$\{esc\(r\.game\)\}"` : web\(r\.game\)\}/);
});

test('the leaderboard has room at its sides', () => {
  assert.match(css, /\.ph-achlb\{padding:2px 16px\}/);
});
