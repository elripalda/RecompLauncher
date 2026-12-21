// Display size and Big Picture Size are three steps named by how big they draw: 90%, 100% and
// 110%. The old smallest (80%) was too small to use and the biggest (122%) pushed the menu off the
// bottom; a size saved as one of those is the nearest step.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const line = (name) => phone.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0];

test('three steps, labelled with what they draw', () => {
  const v = new Function(`${line('SIZES')} ${line('SIZE_KEYS')} ${line('SIZE_LABELS')} return { SIZES, SIZE_KEYS, SIZE_LABELS };`)();
  assert.deepEqual(v.SIZE_KEYS, ['s', 'm', 'l']);
  assert.deepEqual(v.SIZE_KEYS.map((k) => Math.round(v.SIZES[k] * 100) + '%'), v.SIZE_LABELS);
});

test('a size saved as one of the old end steps is the nearest one now', () => {
  const sizeKey = new Function(`${line('SIZES')} ${line('sizeKey')} return sizeKey;`)();
  assert.equal(sizeKey('xs'), 's');
  assert.equal(sizeKey('xl'), 'l');
  assert.equal(sizeKey('l'), 'l');
  assert.equal(sizeKey(undefined), 'm');
  assert.equal(sizeKey(undefined, 's'), 's', 'an iPhone starts at 90%');
  assert.equal(sizeKey('m', 's'), 'm', 'and keeps the size the player picked');
  assert.match(phone, /size: \(\) => sizeKey\(ui\(\)\.phone_size, IOS \? 's' : 'm'\),/);
  assert.match(phone, /bpSize: \(\) => sizeKey\(ui\(\)\.phone_bp_size\),/);
});
