// Cover Flow's Clean Case: the game in front shows as its cover alone, edge to edge, with a glow in
// the game's own colour, while the games beside it keep their 3D cases.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.css'), 'utf8');
const at = (rule) => {
  const i = css.indexOf(rule);
  assert.ok(i >= 0, `missing: ${rule}`);
  return i;
};

test('the game in front hides its sides and rim, and only it', () => {
  at('.tv-fcase.f .wl{visibility:hidden}');
  assert.doesNotMatch(css, /\.tv-fcase:not\(\.f\) \.wl\{[^}]*visibility:hidden/);
});

test('its cover fills the case, outlined and lit in the game\'s colour', () => {
  const rule = css.slice(at('.tv-fcase.f .front{'), css.indexOf('}', at('.tv-fcase.f .front{')));
  assert.match(rule, /inset:0/);
  assert.match(rule, /box-shadow:0 0 0 3px var\(--acc,#34F2E8\)/);
  assert.ok(at('.tv-fcase.f .front{') > at('.tv-fcase .front{inset:7px'), 'comes after the case\'s own inset');
});

test('the rim goes in the light theme too: the rule comes after both rims that light it', () => {
  const clean = at('.tv-fcase.f .plate,body.light .tv-fcase.f .plate{background:none;border-color:transparent;box-shadow:none}');
  assert.ok(clean > at('.tv-fcase.f .plate{border:2px solid'));
  assert.ok(clean > at('body.light .tv-fcase.f .plate{border-color:#077570'));
});

test('its reflection is as wide as the cover', () => {
  assert.ok(at('.tv-fcase.f .refl{left:0;right:0}') > at('.tv-fcase .refl{left:7px;right:7px}'));
});
