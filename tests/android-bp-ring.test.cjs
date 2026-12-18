const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'phone.css'), 'utf8');

test('Phone Big Picture: the focus ring is one teal stroke, no white one inside it', () => {
  assert.ok(!/0 0 0 3px #F4F8FC,0 0 0 6px #34F2E8/.test(css));
  // One stroke in the accent (teal, the launcher's own, unless Accent Color picks another).
  assert.match(css, /\.ph-bpshelf button\.f\{width:92px;box-shadow:0 0 0 3px var\(--acc\),/);
  assert.match(css, /--acc:#34F2E8;--accg:/);
});

test('Phone Big Picture: the Home shelf button has the cover\'s corners, so the ring follows the cover', () => {
  assert.match(css, /\.ph-bpshelf button\{flex:none;width:72px;border-radius:8px;/);
  assert.match(css, /\.ph-bpshelf button \.ph-cover\{border-radius:8px\}/);
});
