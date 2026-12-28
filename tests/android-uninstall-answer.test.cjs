// Android: a game leaves the Library once Android has uninstalled it, not while its question is
// still open. A no changes nothing, and going back to an older version installs it only after a yes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const phone = read('ui/phone.js');
const kt = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');
const STILL = 'It\'s still installed, so nothing changed.';

// Go Back to This Version, with Android's answer (`uninstall`) given by the test.
async function goBack(uninstall) {
  const said = [], installs = [];
  const S = { library: { 'mkw-recomp': { tag: 'v0.2.0' } } };
  const c = vm.createContext({
    S, P: {}, t: String, tf: (x, o) => x.replace('{v}', o.v), refresh: () => {},
    invoke: async (cmd) => { assert.equal(cmd, 'uninstall'); await uninstall(S); },
    refreshState: async () => {}, androidSync: async () => {},
    fail: (e) => said.push(String(e)), toast: (x) => said.push(x),
    startInstall: async (id, dir, tag) => { installs.push([id, tag, !!S.library[id]]); },
  });
  const from = phone.indexOf('  async function downGo(');
  vm.runInContext(phone.slice(from, phone.indexOf('\n  }\n', from) + 4), c);
  await c.downGo('mkw-recomp', 'v0.1.11');
  return { said, installs };
}

test('a yes installs the older version, once the newer one is gone', async () => {
  const { installs } = await goBack(async (S) => { delete S.library['mkw-recomp']; });
  assert.deepEqual(installs, [['mkw-recomp', 'v0.1.11', false]]);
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
