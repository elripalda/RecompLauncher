// Cover Flow's Clean Case: the game in front keeps its black 3D case (rim and sides) like the games
// beside it, facing the player, with a soft halo in the game's own colour around the whole case.
// The halo is a drop-shadow outside the case's 3D box: a shadow inside it got cut off square by the
// walls beside it, and the top and bottom walls drew over the cover's top edge in Chromium/WebView2.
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
const HALO = 'body .tv-stage .tv-flow-row .tv-fcase.f[data-f]{filter:';

test('the game in front keeps its sides, rim and the cover\'s inset', () => {
  assert.doesNotMatch(css, /\.tv-fcase\.f \.wl\{[^}]*(visibility:hidden|opacity:0)/);
  assert.doesNotMatch(css, /\.tv-fcase\.f \.wl\.(l|r)[,{]/);
  assert.doesNotMatch(css, /\.tv-fcase\.f \.plate[^{]*\{[^}]*(background-color:transparent|border-color:transparent)/);
  assert.doesNotMatch(css, /\.tv-fcase\.f \.front\{[^}]*inset:0/);
});

test('it faces the player, and its top and bottom walls never draw over the cover', () => {
  assert.doesNotMatch(css, /\.tv-flow-row \.tv-fcase\.f \.bx\{transform:rotate/);
  assert.match(css, /\n\.tv-fcase\.f \.bx\{transform:none\}/);
  at('.tv-fcase.f .wl.t,.tv-fcase.f .wl.b{opacity:0}');
});

test('the light is a halo around the whole case, in the game\'s colour, never a shadow inside the box', () => {
  // (An iPhone or iPad is the one exception, where the halo can't be a filter: see the test below.)
  assert.doesNotMatch(css, /(?<!html\.ios )\.tv-fcase\.f \.(plate|front)\{box-shadow/);
  const rule = css.slice(at(HALO)).split(/\r?\n/)[0];
  assert.match(rule, /drop-shadow\(0 0 44px color-mix\(in srgb,var\(--acc,#34F2E8\) 80%,transparent\)\)/);
  assert.match(rule, /!important;transition:filter \.2s ease!important\}$/);
  // It comes after (and is more specific than) the rule that turns filters off on every case.
  assert.ok(at(HALO) > at('body .tv-stage .tv-flow-row .tv-fcase[data-f]{'));
  at('body.lighter .tv-stage .tv-flow-row .tv-fcase.f[data-f],body.cpu-draw .tv-stage .tv-flow-row .tv-fcase.f[data-f]{transition:none!important}');
});

test('engines that cannot mix colours get the same halo, without mixing', () => {
  const plain = css.slice(at('@supports not (color:color-mix(in srgb,red,blue)){'));
  assert.match(plain, /  body \.tv-stage \.tv-flow-row \.tv-fcase\.f\[data-f\]\{filter:drop-shadow\(0 0 14px rgba\(150,250,245,\.9\)\)/);
});

test('an iPhone or iPad draws the same halo as a shadow of the face, with no filter on the case', () => {
  // Three drop-shadows in a row are worked out on the processor by its web engine, over the whole case.
  const off = 'html.ios body .tv-stage .tv-flow-row .tv-fcase.f[data-f]{filter:none!important;transition:none!important}';
  assert.ok(at(off) > at(HALO), 'after the halo rule, and more specific than it');
  const shadow = css.slice(at('html.ios .tv-fcase.f .plate{box-shadow:')).split(/\r?\n/)[0];
  const halo = css.slice(at(HALO)).split(/\r?\n/)[0];
  // The same three lights, in the same order, as the filter everywhere else.
  const lights = [...halo.matchAll(/drop-shadow\((.*?)\)(?= drop-shadow|!important)/g)].map((m) => m[1]);
  assert.equal(lights.length, 3);
  assert.ok(shadow.includes('box-shadow:' + lights.join(',') + '}'), shadow);
  const plain = css.slice(at('@supports not (color:color-mix(in srgb,red,blue)){'));
  assert.match(plain, /  html\.ios \.tv-fcase\.f \.plate\{box-shadow:0 0 14px rgba\(150,250,245,\.9\),0 0 44px rgba\(52,242,232,\.8\),0 24px 30px rgba\(0,0,0,\.5\)\}/);
});
