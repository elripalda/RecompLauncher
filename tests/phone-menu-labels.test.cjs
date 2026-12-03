const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
// The production rule for Menu Labels, run against a player's saved settings.
const labels = (saved) => new Function('ui', `return (${phone.match(/^\s*labels: (\(\) => .*),$/m)[1]})()`)(() => saved);

test('the menu shows its names until the player turns them off', () => {
  assert.equal(labels({}), true, 'a new install, or a player who never touched the switch');
  assert.equal(labels({ phone_labels: true }), true);
  assert.equal(labels({ phone_labels: false }), false, 'turned off stays off');
});
