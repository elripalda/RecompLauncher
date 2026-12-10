// Big Picture on a phone or tablet: opening a game lifts its cover and fades the page in, and no
// page change lets the dark screen behind show through (it blinked on every page change).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const js = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.css'), 'utf8');

test('a phone or tablet opens a game with the light lift, not straight away', () => {
  assert.match(js, /if \(android\(\) && !calm\(\)(?: && !cpuDraw\(\))? && old && r\.width\) return flyLight\(el, id, old, r\);/);
  const body = js.slice(js.indexOf('function flyLight('), js.indexOf('function fly(el, id)'));
  assert.match(body, /shelfCard\(el, r\) \|\| tileCard\(el, r\)/);
  assert.match(body, /im\.decode/, 'the art is decoded on the way');
  assert.match(body, /go\('game', id, \{ quiet: true \}\)/);
  assert.doesNotMatch(body, /camera\(/, 'the page itself is never blown up on a phone');
});

test('Reduce Motion or Lighter Launcher still opens the page at once', () => {
  const at = js.indexOf('return flyLight(');
  assert.ok(js.slice(at - 80, at).includes('!calm()'));
});

test('the new page fades in over the old one, which stays until it is all there', () => {
  const at = js.indexOf("} else if (old && !keep && android() && !calm()) {");
  const part = js.slice(at, at + 900);
  assert.match(part, /(?:fresh\.animate|animateEl)\((?:fresh, )?\[\{ opacity: 0 \}, \{ opacity: 1 \}\]/);
  assert.match(part, /onfinish = a\.oncancel = \(\) => old\.remove\(\)/);
  assert.doesNotMatch(part, /old\.animate\(/, 'the old page no longer fades out under it');
});

test('on Android a backdrop does not fade in again inside the page', () => {
  assert.match(css, /html\.droid \.tv-stage\[class\*=tvx-\]>\.tv-full\{animation:none\}/);
  assert.match(css, /html\.droid \.tv-stage\.tvx-game>\.tv-full\{animation:tv-settle/);
  assert.match(css, /@keyframes tv-settle\{from\{transform:scale\(1\.05\)\}to\{transform:none\}\}/);
});
