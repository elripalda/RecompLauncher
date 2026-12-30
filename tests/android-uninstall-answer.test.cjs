// Android: a game leaves the Library once Android has uninstalled it, not while its question is
// still open. A no changes nothing, and going back to an older version installs it only after a yes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const phone = read('ui/phone.js');
const app = read('ui/app.js');
const kt = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');
const STILL = 'It\'s still installed, so nothing changed.';

// Go Back to This Version, with Android's answer (`uninstall`) given by the test. `waits`: the
// games whose own switch for automatic updates is off (ui.auto_update_skip).
async function goBack(uninstall, waits = []) {
  const said = [], installs = [];
  const S = { library: { 'mkw-recomp': { tag: 'v0.2.0' } }, settings: { ui: { auto_update_skip: waits } } };
  const c = vm.createContext({
    S, P: {}, t: String, tf: (x, o) => x.replace('{v}', o.v), refresh: () => {},
    invoke: async (cmd) => { assert.equal(cmd, 'uninstall'); await uninstall(S); },
    refreshState: async () => {}, androidSync: async () => {},
    fail: (e) => said.push(String(e)), toast: (x) => said.push(x),
    saveUi: async (patch) => { S.settings = { ui: { ...S.settings.ui, ...patch } }; },
    startInstall: async (id, dir, tag) => { installs.push([id, tag, !!S.library[id]]); },
  });
  vm.runInContext(app.match(/^const autoUpSkipped = .*$/m)[0], c);
  const from = phone.indexOf('  async function downGo(');
  vm.runInContext(phone.slice(from, phone.indexOf('\n  }\n', from) + 4), c);
  await c.downGo('mkw-recomp', 'v0.1.11');
  return { said, installs, waits: [...S.settings.ui.auto_update_skip] };
}

test('a yes installs the older version, once the newer one is gone', async () => {
  const { installs } = await goBack(async (S) => { delete S.library['mkw-recomp']; });
  assert.deepEqual(installs, [['mkw-recomp', 'v0.1.11', false]]);
});

// What the core does once the game is gone: it leaves the Library and the list of games that wait.
const gone = async (S) => {
  delete S.library['mkw-recomp'];
  S.settings = { ui: { auto_update_skip: S.settings.ui.auto_update_skip.filter((id) => id !== 'mkw-recomp') } };
};

test('a game that waits for the player with its updates still does after going back', async () => {
  const { waits } = await goBack(gone, ['other', 'mkw-recomp']);
  assert.deepEqual(waits, ['other', 'mkw-recomp']);
});

test('a game that updates by itself isn\'t made to wait by going back', async () => {
  const { waits } = await goBack(gone, ['other']);
  assert.deepEqual(waits, ['other']);
});

test('a no installs nothing and says so', async () => {
  const { said, installs } = await goBack(async () => { throw STILL; });
  assert.deepEqual(installs, []);
  assert.deepEqual(said, [STILL]);
});

test('Android\'s question is answered when it is over, by whether the game is still there', () => {
  const ask = kt.slice(kt.indexOf('fun uninstall(invoke: Invoke)'), kt.indexOf('// Bring Your Own Recomps'));
  assert.match(ask, /putExtra\(Intent\.EXTRA_RETURN_RESULT, true\)\n    startActivityForResult\(invoke, i, "uninstalled"\)/);
  assert.match(ask, /if \(installedInfo\(args\.pkg\) == null\) invoke\.resolve\(\) else invoke\.reject\("CANCELLED"\)/);
  // A screen in a task of its own answers at once, before the player does.
  assert.doesNotMatch(ask, /FLAG_ACTIVITY_NEW_TASK/);
});
