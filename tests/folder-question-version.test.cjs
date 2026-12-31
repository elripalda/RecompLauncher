// "Where should it go?" keeps the version the install was asked for: the beta's test build, or a
// release picked by name. The question starts the install again with the folder the player picked.
// The real startInstall, question (desktop and Big Picture), beta button and build question run
// here, with the core (invoke) and the player's answer given by the test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), more = read('more.js'), tv = read('tv.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const MORE_ACT = more.match(/^window\.moreAct = [^]*?^};/m)[0];
const TV_LOCATION = tv.match(/^ {2}window\.tvLocation = [^]*?^ {2}};/m)[0];

const HOME = '/games', OTHER = '/drive/games';

// A PC with two library folders, so a new game's folder is asked for. bp: in Big Picture.
function world({ library = {}, bp = false } = {}) {
  const installs = [], shown = [];
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const S = {
    library, settings: { ui: {}, library_dir: HOME, library_dirs: [OTHER], asked_location: true }, os: 'linux',
    libs: [{ path: HOME, default: true }, { path: OTHER }], running: new Set(), jobs: {}, updates: {},
  };
  const c = vm.createContext({
    S, TV: { on: bp }, window: {}, document: { body: { classList: { contains: (k) => bp && k === 'tv-on' } } },
    t: (x) => x, tf: (x) => x, esc: String, byId: (id) => ({ id, name: id }), subOf: () => '', parentId: (id) => id, gamesOf: () => [], hasGames: () => false,
    askSwitch: async () => true, clearNewerApk: async () => true, installFile: () => null, readyFirst: (id, look) => look(() => true), redAgreed: async () => true, badVersion: () => null, loadLibs: async () => {}, libChoices: () => '', render() {}, draw() {}, toast() {}, fail: (e) => { throw e; },
    saveSettings: async (x) => Object.assign(S.settings, x), saveUi: async (x) => Object.assign(S.settings.ui, x),
    betaOf: (id) => ({ id: 'b1', app: id, name: id }), betaTag: async () => 'v2.0-test', buildPill: () => '', buildFile: () => null,
    // The folder picked in the desktop's window is its checked choice.
    $: (sel, m) => (sel === 'input[name=lib]:checked' ? { value: m.folder } : { checked: false }),
    modal: (html, press) => { const m = { folder: HOME, press: (x) => press({ dataset: x }, () => {}) }; shown.push(m); return m; },
    sheet: (title, items) => shown.push({ items }),
    invoke: async (cmd, args) => { if (cmd === 'install') installs.push(plain(args)); },
  });
  vm.runInContext(['startInstall', 'dlArgs', 'locationModal', 'pickBuild'].map(fn).join('\n') + '\n' + MORE_ACT + '\n' + TV_LOCATION, c);
  const settle = () => new Promise((ok) => setImmediate(ok));
  return {
    c, installs, shown, settle,
    installBeta: () => c.window.moreAct('beta-play', { dataset: { id: 'skyracer' } }),
    // Install here, with this folder picked.
    async installIn(folder) {
      const m = shown.pop();
      m.folder = folder;
      await m.press({ x: 'yes' });
      await settle();
    },
  };
}

test('Install the beta gets the test build, in the folder the player picks', async () => {
  const w = world();
  await w.installBeta();
  await w.installIn(OTHER);
  assert.deepEqual(w.installs, [{ id: 'skyracer', dir: OTHER, tag: 'v2.0-test' }]);
});

test('Big Picture\'s question keeps the version too', async () => {
  const w = world({ bp: true });
  await w.c.startInstall('skyracer', undefined, 'v1.0');
  await w.shown.pop().items.find((x) => x.label === OTHER).run();
  assert.deepEqual(w.installs, [{ id: 'skyracer', dir: OTHER, tag: 'v1.0' }]);
});

test('a release with two builds is still that release once the build is picked', async () => {
  const w = world();
  await w.c.startInstall('skyracer', undefined, 'v1.0');
  await w.installIn(OTHER);
  // The core found both builds in the release and asks which one.
  w.c.pickBuild('skyracer', { tag: 'v1.0', linux: 'sky-linux.zip', windows: 'sky-win.zip' });
  w.shown.pop().press({ x: 'b', system: 'windows' });
  await w.settle();
  assert.deepEqual(w.installs.pop(), { id: 'skyracer', dir: OTHER, tag: 'v1.0', system: 'windows' });
});

test('an install with no version named still goes to the store\'s', async () => {
  const w = world();
  await w.c.startInstall('skyracer');
  await w.installIn(OTHER);
  assert.deepEqual(w.installs, [{ id: 'skyracer', dir: OTHER, tag: null }]);
});

test('Cancel installs nothing', async () => {
  const w = world();
  await w.installBeta();
  await w.shown.pop().press({ x: 'no' });
  await w.settle();
  assert.deepEqual(w.installs, []);
});

test('Play the beta on a game that is installed asks for no folder', async () => {
  const w = world({ library: { skyracer: { id: 'skyracer', tag: 'v1.0' } } });
  await w.installBeta();
  assert.equal(w.shown.length, 0);
  assert.deepEqual(w.installs, [{ id: 'skyracer', dir: null, tag: 'v2.0-test' }]);
});
