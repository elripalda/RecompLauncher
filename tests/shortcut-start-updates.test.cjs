const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// The update check with one game that updates by itself and has a new release. `noWindow`: whether
// a shortcut started the launcher only to play.
function check(noWindow) {
  const started = [];
  const S = {
    library: { hopper: { repo: 'Studio/Hopper', path: 'C:/Games/Hopper', tag: 'v1' } }, noWindow,
    settings: { ui: {} }, running: new Set(), jobs: {}, paused: {}, dlArgs: {}, uninstalling: new Set(), view: 'library',
  };
  const c = vm.createContext({
    S, updateCheckRevision: 0, window: {}, invoke: async () => ({ hopper: 'v2' }),
    document: { body: { classList: { contains: () => false } } },
    holdUpdates() {}, renderSide() {}, render() {}, toast() {}, checkModUpdates() {},
    updatingLine: () => '', readyLine: () => '', badVersion: () => false,
    byId: (id) => ({ id }), parentId: (id) => id, autoUpdates: () => true,
    updateGame: (id) => { started.push(id); },
  });
  vm.runInContext(fn('checkUpdates') + '\n' + fn('settingUp') + '\n' + fn('stillChecked'), c);
  return { c, S, started };
}

test('a launcher a shortcut started with no window updates no game by itself', async () => {
  const { c, started } = check(true);
  await c.checkUpdates();
  assert.deepEqual(started, []);
});

test('a launcher a shortcut started with no window still knows which updates are out', async () => {
  const { c, S } = check(true);
  await c.checkUpdates();
  assert.equal(S.updates.hopper, 'v2');
});

test('a launcher opened as usual updates games by itself', async () => {
  const { c, started } = check(false);
  await c.checkUpdates();
  assert.deepEqual(started, ['hopper']);
});
