// The phone layout has an Achievements page (Account > Shortcuts), as Big Picture has a tab, and a
// game's page shows its achievements.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const ach = fs.readFileSync(path.join(__dirname, '..', 'ui/achievements.js'), 'utf8');

test('Account opens it, and it is a page of its own', () => {
  assert.match(phone, /link\('trophy', t\('Achievements'\), [^\n]*'data-sub="ach"'\)/);
  assert.match(phone, /if \(s\.t === 'ach'\) return subHead\(t\('Achievements'\), ''\) \+ `<div class="ph-in">\$\{achHTML\(\)\}<\/div>`;/);
});

test('it explains Score next to Points, here and in Big Picture', () => {
  const fn = phone.match(/function achHTML\(\) \{[^]*?\n  \}\n/)[0];
  assert.match(fn, /Score is Points weighted by how rare each achievement is/);
  assert.match(phone, /data-key="anote">\$\{esc\(t\('Score is Points weighted/);
});

test("a game's page lists its achievements", () => {
  assert.match(phone, /\$\{revSection\(a\)\}<\/div>\r?\n\s*\$\{bpAchGame\(a\)\}\r?\n\s*\$\{pageRows\(a\)\}/);
});

test('new achievement data redraws the phone layout', () => {
  assert.match(ach, /if \(window\.phoneRefresh\) window\.phoneRefresh\(\);/);
});
