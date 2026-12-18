// A saved game's bookmark fills in on the phone, so saved and not saved don't look the same.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('the saved bookmark is filled', () => {
  assert.match(css, /\[data-act="save"\]\.on svg path\{fill:currentColor\}/);
  assert.match(phone, /class="ph-ibtn solid ph-press\$\{isSaved\(a\.id\) \? ' on' : ''\}" data-act="save"/);
});
