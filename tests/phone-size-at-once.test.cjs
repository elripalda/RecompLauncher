// Display Size and Theme change the phone layout straight away; the save follows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('the layout changes before the save is waited for', () => {
  assert.match(phone, /if \(key === 'size'\) \{ const saving = save\('phone_size', SIZE_KEYS\[i\]\); fit\(\); return saving; \}/);
  assert.match(phone, /if \(key === 'bpsize'\) \{ const saving = save\('phone_bp_size', SIZE_KEYS\[i\]\); fit\(\); return saving; \}/);
  assert.match(phone, /const saving = saveUi\(\{ theme:[^\n]*\r?\n\s*paintTheme\(\);\r?\n\s*applyLook\(\);\r?\n\s*return saving;/);
  assert.doesNotMatch(phone, /await save\('phone_size'/);
});
