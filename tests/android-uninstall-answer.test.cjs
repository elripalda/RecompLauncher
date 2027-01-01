// Android: a game leaves the Library once Android has uninstalled it, not while its question is
// still open. A no changes nothing, and going back to an older version installs it only after a yes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js');
const kt = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');
const STILL = 'It\'s still installed, so nothing changed.';

const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// An older version picked over v0.2.0, with the player's answer (`picks`) and Android's (`uninstall`)
// given by the test. The real startInstall, whichever page it was picked on. `waits`: the games whose
// own switch for automatic updates is off (ui.auto_update_skip).
async function goBack(uninstall, { tag = 'v0.1.11', os = 'android', picks = 'go', waits = [], store = '', still = () => true } = {}) {
  const said = [], installs = [], asked = [];
  const S = { os, library: { 'mkw-recomp': { tag: 'v0.2.0', repo: 'x/mkw' } }, updates: {}, jobs: {}, running: new Set(), settings: { asked_location: true, ui: { auto_update_skip: waits } } };
  const rels = { list: ['v0.3.0', 'v0.2.0', 'v0.1.11'].map((tag_name) => ({ tag_name })) };
  const c = vm.createContext({
    S, window: {}, installFile: () => null, readyFirst: (id, look) => look(still), redAgreed: async () => true, t: String, tf: (x, o) => x.replace('{v}', o.v), esc: String, render: () => {}, dlArgs: () => {},
    parentId: (id) => id, subOf: () => false, byId: () => ({ repo: 'x/mkw', tag: store }), viaPx: () => false, gamesOf: () => [], hasGames: () => false, relsFor: () => rels,
    ask: async (title) => { asked.push(title); return picks; },
    invoke: async (cmd, x) => { if (cmd === 'uninstall') return uninstall(S); installs.push([x.id, x.tag, !!S.library[x.id]]); },
    refreshState: async () => {}, fail: (e) => said.push(String(e)), toast: (x) => said.push(x),
    saveUi: async (patch) => { S.settings.ui = { ...S.settings.ui, ...patch }; },
  });
  vm.runInContext([app.match(/^const relKey = .*$/m)[0], app.match(/^const autoUpSkipped = .*$/m)[0], fn('storeTag'), fn('clearNewerApk'), fn('startInstall')].join('\n'), c);
  await c.startInstall('mkw-recomp', undefined, tag);
  return { said, installs, asked, waits: [...S.settings.ui.auto_update_skip] };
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
  const { waits } = await goBack(gone, { waits: ['other', 'mkw-recomp'] });
  assert.deepEqual(waits, ['other', 'mkw-recomp']);
});

test('a game that updates by itself isn\'t made to wait by going back', async () => {
  const { waits } = await goBack(gone, { waits: ['other'] });
  assert.deepEqual(waits, ['other']);
});

test('a no installs nothing and says so', async () => {
  const { said, installs } = await goBack(async () => { throw STILL; });
  assert.deepEqual(installs, []);
  assert.deepEqual(said, [STILL]);
});

test('Cancel keeps the newer one and installs nothing', async () => {
  let uninstalls = 0;
  const { asked, installs } = await goBack(async () => { uninstalls++; }, { picks: null });
  assert.deepEqual(asked, ['Go back to v0.1.11?']);
  assert.deepEqual([uninstalls, installs], [0, []]);
});

test('cancelled while the releases are read, it asks and uninstalls nothing', async () => {
  let uninstalls = 0;
  const { asked, installs } = await goBack(async () => { uninstalls++; }, { still: () => false });
  assert.deepEqual([asked, uninstalls, installs], [[], 0, []]);
});

test('cancelled while the question is up, a yes uninstalls nothing', async () => {
  let uninstalls = 0;
  const answers = [true, false];
  const { asked, installs } = await goBack(async () => { uninstalls++; }, { still: () => answers.shift() });
  assert.deepEqual([asked.length, uninstalls, installs], [1, 0, []]);
});

test('leaving a beta for an older release asks too', async () => {
  const { asked, installs } = await goBack(async (S) => { delete S.library['mkw-recomp']; }, { tag: null, store: 'v0.1.11' });
  assert.deepEqual(asked, ['Go back to v0.1.11?']);
  assert.deepEqual(installs, [['mkw-recomp', null, false]]);
});

test('a newer version goes over the one installed, with nothing asked', async () => {
  const { asked, installs } = await goBack(async () => {}, { tag: 'v0.3.0' });
  assert.deepEqual(asked, []);
  assert.deepEqual(installs, [['mkw-recomp', 'v0.3.0', true]]);
});

test('a PC installs an older version over a newer one, with nothing asked', async () => {
  const { asked, installs } = await goBack(async () => {}, { os: 'windows' });
  assert.deepEqual(asked, []);
  assert.deepEqual(installs, [['mkw-recomp', 'v0.1.11', true]]);
});

test('Android\'s question is answered when it is over, by whether the game is still there', () => {
  const ask = kt.slice(kt.indexOf('fun uninstall(invoke: Invoke)'), kt.indexOf('// Bring Your Own Recomps'));
  assert.match(ask, /putExtra\(Intent\.EXTRA_RETURN_RESULT, true\)\n    startActivityForResult\(invoke, i, "uninstalled"\)/);
  assert.match(ask, /if \(installedInfo\(args\.pkg\) == null\) invoke\.resolve\(\) else invoke\.reject\("CANCELLED"\)/);
  // A screen in a task of its own answers at once, before the player does.
  assert.doesNotMatch(ask, /FLAG_ACTIVITY_NEW_TASK/);
});
