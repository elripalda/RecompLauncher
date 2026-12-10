// Cover Flow's Clean Case: the game in front keeps its 3D case (rim and sides) like the games beside
// it, turned a little so its depth shows, with a thin line and a soft light in the game's own colour.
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

test('the game in front keeps its sides, rim and the cover\'s inset', () => {
  assert.doesNotMatch(css, /\.tv-fcase\.f \.wl\{[^}]*(visibility:hidden|opacity:0)/);
  assert.doesNotMatch(css, /\.tv-fcase\.f \.plate[^{]*\{[^}]*(background-color:transparent|border-color:transparent)/);
  assert.doesNotMatch(css, /\.tv-fcase\.f \.front\{[^}]*inset:0/);
  assert.doesNotMatch(css, /\.tv-fcase\.f \.refl\{left:0;right:0\}/);
});

test('it\'s turned a little, after the rule that faced it straight on', () => {
  const turn = at('.tv-stage .tv-flow-row .tv-fcase.f .bx{transform:rotateY(-14deg) rotateX(2deg)}');
  assert.ok(turn > at('.tv-fcase.f .bx{transform:rotateY(-9deg) rotateX(-4deg)}'));
  // The straight-on rule later in the file is less specific, so it doesn't undo the turn.
  assert.match(css, /\n\.tv-fcase\.f \.bx\{transform:none\}/);
});

test('a thin line and a soft light in the game\'s colour, fading in and out', () => {
  assert.match(css.slice(at('.tv-fcase.f .front{box-shadow:')), /^\.tv-fcase\.f \.front\{box-shadow:0 0 0 2px color-mix\(in srgb,var\(--acc,#34F2E8\) 85%,transparent\)/);
  assert.match(css.slice(at('.tv-fcase.f .plate{box-shadow:')), /^\.tv-fcase\.f \.plate\{box-shadow:0 0 40px 6px color-mix\(in srgb,var\(--acc,#34F2E8\) 35%,transparent\)/);
  at('.tv-fcase .plate,.tv-fcase .front{transition:box-shadow .2s ease}');
  at('body.lighter .tv-fcase :is(.plate,.front),body.cpu-draw .tv-fcase :is(.plate,.front){transition:none}');
});

test('engines that cannot mix colours get the same line and light, without mixing', () => {
  const plain = css.slice(at('@supports not (color:color-mix(in srgb,red,blue)){'));
  assert.match(plain, /  \.tv-fcase\.f \.plate\{box-shadow:0 0 40px 6px rgba\(52,242,232,\.35\)/);
  assert.match(plain, /  \.tv-fcase\.f \.front\{box-shadow:0 0 0 2px rgba\(52,242,232,\.85\)/);
});
