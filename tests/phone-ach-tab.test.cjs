// Achievements can be a tab of its own in the phone's menu (Settings, Menu Bar), and Home has a
// trophy button for it otherwise. Before, it was only a shortcut on the Account page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test('Achievements is one of the tabs a player can pick, with its own page and icon', () => {
  assert.match(phone, /const TABS = \{[^}]*ach: N_\('Achievements'\)/);
  assert.match(phone, /const VIEW = \{[^}]*ach: viewAch/);
  assert.match(phone, /const viewAch = \(\) => `[^`]*\$\{achHTML\(\)\}/);
  assert.match(phone, /ICON\.ach = ICON\.trophy;/);
  // Not on the menu by default: the first five stay as they were.
  assert.match(phone, /const TABS_FIRST = \['home', 'catalog', 'library', 'saves', 'settings'\];/);
});

test('Home has a trophy button for it while it is not a tab', () => {
  const home = phone.match(/function viewHome\(\) \{[^]*?\n  \}\n/)[0];
  assert.match(home, /pref\.tabs\(\)\.includes\('ach'\) \? '' : `<button[^`]*data-sub="ach"/);
});
