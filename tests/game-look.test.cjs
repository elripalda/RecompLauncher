const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// feature-icons.js on its own, as the page loads it.
function icons() {
  const c = vm.createContext({ window: {} });
  vm.runInContext(read('feature-icons.js'), c);
  return c.window.FeatIcons;
}

test('a feature gets its icon from its own words, and a tick when no rule knows it', () => {
  const F = icons();
  assert.equal(F.feat('Widescreen'), 'rectangle-horizontal');
  assert.equal(F.feat('60 FPS'), 'gauge');
  assert.equal(F.feat('High FPS'), 'gauge');
  assert.equal(F.feat('Rumble'), 'gamepad-2');
  assert.equal(F.feat('Haptics'), 'gamepad-2');
  assert.equal(F.feat('Something nobody has heard of'), 'check');
  assert.match(F.svg(F.feat('Mods'), 15), /^<svg class="fi" viewBox="0 0 24 24" width="15" height="15"/);
});

test('a long feature line is shown by its label', () => {
  const F = icons();
  assert.equal(F.short('Controls: remappable keyboard, mouse and controller buttons'), 'Controls');
  assert.equal(F.short('Mod support'), 'Mod support');
});
