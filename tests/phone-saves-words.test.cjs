// The phone's Saves tab names the games it can't back up, and Account's cloud switch no longer
// points to a Manage tab (the phone has none).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('the games out of reach are named', () => {
  assert.match(phone, /const awayNames = games\.filter\(\(x\) => x\.known === false\)\.map\(\(x\) => x\.a\.name\)/);
  assert.match(phone, /<details class="ph-mut ph-padx ph-svout" data-key="out"><summary>/);
});

test('no Manage tab on the phone', () => {
  assert.doesNotMatch(phone, /Manage tab/);
  assert.match(phone, /t\('Off\. Saves stay on this phone\.'\)/);
});
