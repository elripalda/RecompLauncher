const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js'), css = read('ui/phone.css');
const screen = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ScreenPlugin.kt');

test('Phone Big Picture: a shade sits under the top bar, so what scrolls up never runs into it', () => {
  assert.match(phone, /<div class="ph-bpshade" data-key="shade"><\/div><div class="ph-bptop"/);
  assert.match(css, /\.ph-bpshade\{position:absolute;left:0;right:0;top:0;/);
  assert.match(phone, /el\.bp\.classList\.toggle\('sct', n\.scrollTop > 6\)/);
});

test('Phone Big Picture: a page pulled past its end stretches its content, not its box (no dark strip)', () => {
  assert.match(phone, /if \(inner\(n\)\) n\.style\.setProperty\('--band'/);
  assert.match(css, /\.ph-bpscroll\[style\*="--band"\]>\*\{translate:0 var\(--band\)\}/);
});

test('Phone Big Picture draws under the camera hole and keeps its words clear of it', () => {
  assert.match(phone, /const insets = bp \? \{ top: 0, right: edges\.right, bottom: 0, left: edges\.left \} : edges;/);
});

test('Phone Big Picture: pages change with a fade of a still copy, never by blurring the art', () => {
  for (const f of ['bpTab', 'bpGame', 'bpMenu']) {
    const body = phone.slice(phone.indexOf(`function ${f}(`), phone.indexOf('\n  }\n', phone.indexOf(`function ${f}(`)));
    assert.match(body, /bpTurn\(/, f);
  }
  assert.ok(!/\.ph-bp\.dim \.ph-bpbg\{[^}]*filter:blur/.test(css));
  assert.match(css, /\.ph-bpghost,\.ph-bpghost \*\{animation:none !important;transition:none !important\}/);
});

test('Vibration has its own feel for moving, opening, going back, switches and the end of a row', () => {
  for (const k of ['tick', 'tab', 'open', 'back', 'on', 'off', 'ok', 'bump']) assert.match(screen, new RegExp(`"${k}" -> `));
  assert.match(phone, /if \(!best\) return buzz\('bump'\);/);
  assert.match(phone, /buzz\('tick'\);\n    bpFocus\(best\);/);
});
