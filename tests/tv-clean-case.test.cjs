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
  at('.tv-fcase.f .wl{opacity:0}');
  assert.doesNotMatch(css, /\.tv-fcase:not\(\.f\) \.wl\{[^}]*(visibility:hidden|opacity:0)/);
});

test('a case fades in and out of it, never snapping, except where drawing is light or in software', () => {
  at('.tv-fcase .wl{transition:opacity .2s ease}');
  at('.tv-fcase .plate{transition:background-color .2s ease,border-color .2s ease}');
  at('.tv-fcase .front{transition:inset .2s ease,border-radius .2s ease,box-shadow .2s ease}');
  at('.tv-fcase .refl{transition:left .2s ease,right .2s ease}');
  at('body.lighter .tv-fcase :is(.wl,.plate,.front,.refl),body.cpu-draw .tv-fcase :is(.wl,.plate,.front,.refl){transition:none}');
  // Each fade comes after the rule it would otherwise lose to.
  assert.ok(at('.tv-fcase .front{transition:') > at('.tv-fcase .front{inset:7px'));
  // The rim only changes colour (background-color), so a fade has something to fade between.
  assert.doesNotMatch(css, /\.tv-fcase\.f \.plate[^{]*\{background:none/);
});

test('its cover fills the case, outlined and lit in the game\'s colour', () => {
  const rule = css.slice(at('.tv-fcase.f .front{'), css.indexOf('}', at('.tv-fcase.f .front{')));
  assert.match(rule, /inset:0/);
  assert.match(rule, /box-shadow:0 0 0 3px var\(--acc,#34F2E8\)/);
  assert.ok(at('.tv-fcase.f .front{') > at('.tv-fcase .front{inset:7px'), 'comes after the case\'s own inset');
});

test('the rim goes, in the light theme too, and nothing else lights the rim of the game in front', () => {
  at('.tv-fcase.f .plate,body.light .tv-fcase.f .plate{background-color:transparent;border-color:transparent}');
  // The only rules for its rim are that one: the old glow and light-theme rim are gone.
  assert.equal(css.match(/\.tv-fcase\.f \.plate[{,]/g).length, 2);
});

test('engines that cannot mix colours get the same outline and glow, without mixing', () => {
  const plain = css.slice(at('@supports not (color:color-mix(in srgb,red,blue)){'));
  assert.match(plain, /  \.tv-fcase\.f \.front\{box-shadow:0 0 0 3px var\(--acc,#34F2E8\),0 0 44px 6px rgba\(52,242,232,\.45\)/);
});

test('its reflection is as wide as the cover', () => {
  assert.ok(at('.tv-fcase.f .refl{left:0;right:0}') > at('.tv-fcase .refl{left:7px;right:7px}'));
});
