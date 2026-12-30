// The launcher's short messages ("Backed up.", why an install failed) show in the phone layout. They
// sit in the same box as the desktop's downloads button, and hiding that box hid them all.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const css = read('phone.css'), html = read('index.html');
const phoneRule = (what) => css.match(new RegExp(`^body\\.phone-on ${what}\\{([^}]*)\\}`, 'm'))[1];

test('the messages are in the box the phone layout changes', () => {
  assert.match(html, /<div class="island" id="island"[^>]*>\s*<div class="toasts" id="toasts">/);
});

test('that box is not hidden, and does not move them away from the screen it is placed by', () => {
  assert.equal(phoneRule('\\.island'), 'display:contents');
});

test('the desktop downloads button in it stays away', () => {
  assert.equal(phoneRule('#isl'), 'display:none');
});
