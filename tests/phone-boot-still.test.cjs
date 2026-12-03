// The start-up wall fades into Home as one still picture: everything in it stops moving when it
// starts to fade (moving columns inside a fading layer were drawn again every frame: the stutter),
// and the logo and name fade first so they aren't left over Home.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');

test('everything in the wall stands still once it fades', () => {
  assert.match(css, /\.ph-boot\.out \*,\.ph-boot\.out \*::before\{animation-play-state:paused !important\}/);
});

test('the logo, name and bar go first', () => {
  assert.match(css, /\.ph-boot\.out \.mid,\.ph-boot\.out \.ph-bootbar,\.ph-boot\.out \.ph-bootsay\{opacity:0;transition:opacity 200ms\}/);
});

test('the wall itself still fades and grows as before', () => {
  assert.match(css, /\.ph-boot\.out\{opacity:0;transform:scale\(1\.08\);pointer-events:none\}/);
});
