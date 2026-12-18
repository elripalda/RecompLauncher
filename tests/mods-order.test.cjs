const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Both Mods pages show a needed mod right under the mod that needs it, and say so.
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);
const { modsInOrder, modLine } = new Function('tf', `${fn('modsInOrder')}; ${fn('modLine')}; return { modsInOrder, modLine };`)(tf);

const pack = { full: 'A-Pack', name: 'Pack', version: '1', needed: false };
const lib = { full: 'A-Lib', name: 'Lib', version: '2', needed: true, for: ['A-Pack'] };
const old = { full: 'A-Old', name: 'Old', version: '3', needed: true };

test('a needed mod comes right after the mod that needs it', () => {
  const order = modsInOrder({ installed: [lib, old, pack] }).map((r) => r.x.full);
  assert.deepEqual(order, ['A-Pack', 'A-Lib', 'A-Old']);
});

test('a needed mod says which mod needs it', () => {
  const r = modsInOrder({ installed: [pack, lib] }).find((y) => y.x.full === 'A-Lib');
  assert.equal(modLine(r), 'Version 2 · Pack needs it');
});

test('an old record that does not say who needs it says another mod does', () => {
  const r = modsInOrder({ installed: [old] })[0];
  assert.equal(modLine(r), 'Version 3 · another mod needs it');
});

test('a mod the player picked says where it came from', () => {
  assert.equal(modLine({ x: { full: 'gb:7', version: '4' }, by: '' }), 'Version 4 · from GameBanana');
  assert.equal(modLine({ x: pack, by: '' }), 'Version 1 · from Thunderstore');
});

test('a needed mod whose mod is gone still shows', () => {
  const orphan = { ...lib, for: ['A-Gone'] };
  assert.deepEqual(modsInOrder({ installed: [orphan] }).map((r) => r.by), ['']);
});
