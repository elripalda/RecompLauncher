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

test("a game's page lists its achievements, under Play, and redraws when they come in", () => {
  assert.match(phone, /\$\{playBox\(a\)\}<\/div>\r?\n\s*<div class="ph-achbox" data-achbox="\$\{id\}">\$\{achBox\(a\)\}<\/div>/);
  assert.match(phone, /\[data-achbox\]/);
  assert.match(phone, /case 'ach-all': return achAllSheet\(id, !!b\.dataset\.offered\);/);
});

test("a game's achievements: the counted ones, the player's, and Mastered only when every one is theirs", () => {
  const body = phone.match(/^ {2}function achParts\(d\) \{[\s\S]*?^ {2}\}$/m)[0];
  const standing = new Function(`${ach.match(/^ {2}function standing\(d\) \{[\s\S]*?^ {2}\}$/m)[0]} return standing;`)();
  const AT = { isBonus: (x) => !!x.bonus, standing };
  const achParts = new Function('achAT', `${body} return achParts;`)(() => AT);
  const list = { achievements: [{ id: 1, points: 5 }, { id: 2, points: 10 }, { id: 3, points: 25, bonus: true }] };
  const p = achParts({ list, unlocked: [1, 3] });
  assert.equal(p.of, 2);
  assert.equal(p.got, 1);
  assert.equal(p.bonus.length, 1);
  assert.equal(p.mastered, false);
  assert.equal(achParts({ list, unlocked: [1, 2], mastered: true }).mastered, true);
  // The website's award alone (given when the list was shorter) doesn't make it Mastered here.
  assert.equal(achParts({ list, unlocked: [1], mine: { mastered: true } }).mastered, false);
});

test('the Big Picture page keeps its own box', () => {
  assert.match(phone, /\$\{pageRows\(a\)\}\$\{bpAchGame\(a\)\}/);
});

test('new achievement data redraws the phone layout', () => {
  assert.match(ach, /if \(window\.phoneRefresh\) window\.phoneRefresh\(\);/);
});
