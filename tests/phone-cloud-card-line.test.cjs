// The Saves page's Cloud Saves card said "0 games back up to your account" beside the space a PC's
// copies already use. The count is this phone's games, so it says so.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('the cloud card counts this phone\'s games, and says so', () => {
  assert.match(phone, /tn\(inCloud, '1 game on this phone backs up', '\{n\} games on this phone back up'\)/);
  assert.doesNotMatch(phone, /games back up to your account/);
});
