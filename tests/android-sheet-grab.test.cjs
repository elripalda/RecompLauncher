const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js'), css = read('ui/phone.css');

test('Phone sheets: the handle stays at the top of a scrolled sheet', () => {
  assert.match(css, /\.ph-grab\{position:sticky;top:0;[^}]*touch-action:none/);
});

test('Phone sheets: a pull down on the handle closes a sheet however far it has scrolled', () => {
  assert.match(phone, /grab: !!t0\.closest\('\.ph-grab'\)/);
  assert.match(phone, /G\.sheet && !flat && dy > 0 && \(G\.sheet\.scrollTop <= 0 \|\| G\.grab\)/);
});
