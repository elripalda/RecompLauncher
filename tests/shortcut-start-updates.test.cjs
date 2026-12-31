const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// The update check with games that update by themselves and each have a new release. `noWindow`:
// whether a shortcut started the launcher only to play.
function check(noWindow, ids = ['hopper'], setupJobs = {}) {
  const started = [];
  const library = Object.fromEntries(ids.map((id) => [id, { repo: `Studio/${id}`, path: `C:/Games/${id}`, tag: 'v1' }]));
  const releases = Object.fromEntries(ids.map((id) => [id, 'v2']));
  const S = {
    library, noWindow, setupJobs,
    settings: { ui: {} }, running: new Set(), jobs: {}, paused: {}, dlArgs: {}, uninstalling: new Set(), view: 'library',
  };
  const c = vm.createContext({
    S, updateCheckRevision: 0, window: {}, invoke: async () => ({ updates: releases, needs_files: [] }),
    document: { body: { classList: { contains: () => false } } },
    holdUpdates() {}, renderSide() {}, render() {}, toast() {}, checkModUpdates() {},
    updatingLine: () => '', readyLine: () => '', redUpdates: async () => new Set(), badVersion: () => false,
    byId: (id) => ({ id }), parentId: (id) => id.split('--')[0], autoUpdates: () => true,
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

test('with a window, a recomp being set up is skipped and the others update', async () => {
  const { c, started } = check(false, ['hopper', 'pogo'], { 'pogo--level': { step: 'extras' } });
  await c.checkUpdates();
  assert.deepEqual(started, ['hopper']);
});

test('with no window, neither a recomp being set up nor any other updates', async () => {
  const { c, started } = check(true, ['hopper', 'pogo'], { 'pogo--level': { step: 'extras' } });
  await c.checkUpdates();
  assert.deepEqual(started, []);
});
