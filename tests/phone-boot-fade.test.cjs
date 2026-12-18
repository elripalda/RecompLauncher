// Start-up on the phone: nothing is drawn again while the wall fades into Home (data arriving then
// redrew Home under the fade, the stutter testers saw), and the name on the wall settles in with a
// transform, not its letter spacing, which was laid out again every frame.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js');
const css = read('ui/phone.css');

test('the fade holds redraws, then draws once after the wall is gone', () => {
  const end = phone.slice(phone.indexOf('function endBoot()'), phone.indexOf('function firstScreen('));
  assert.ok(end.indexOf('P.fading = true;') < end.indexOf("b.classList.add('out');"));
  assert.match(end, /P\.fading = false;\n {8}if \(P\.held\) \{ P\.held = false; refresh\(\); \}\n {8}drawLater\(\);/);
  assert.match(phone, /function refresh\(\) \{\n {4}if \(!P\.on\) return;\n {4}if \(P\.fading\) \{ P\.held = true; return; \}/);
  assert.match(phone, /if \(!P\.on \|\| bp \|\| P\.fading\) return;/);
});

test('the name on the wall moves in without animating its letter spacing', () => {
  const kf = css.match(/@keyframes ph-word\{[^\n]*\}\}/)[0];
  assert.doesNotMatch(kf, /letter-spacing/);
  assert.match(kf, /transform:scaleX\(1\.3\)/);
  assert.match(css, /\.ph-boot \.w\{font-size:27px;letter-spacing:\.01em;/);
});
