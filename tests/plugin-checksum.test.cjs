const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// rl.install.zip's sha256 on its way to the core: from the SDK to the window, and from the window's
// plugins.js to plugin_install_zip, which checks the file.
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sdk = read('src-tauri/src/plugins.rs').match(/pub const SDK: &str = r#"([^]*?)"#;/)[1];
const SUM = 'a'.repeat(64);

// What the SDK sends the window for rl.install.zip with these options.
function sent(options) {
  const out = [];
  const ctx = vm.createContext({ parent: { postMessage: (m) => out.push(m) }, window: {}, addEventListener() {} });
  vm.runInContext(sdk, ctx);
  ctx.window.rl.install.zip('https://example.com/a.zip', 'Toolkit', options);
  return out.find((m) => m.call === 'install.zip').args;
}

test('the SDK passes the checksum on', () => {
  assert.equal(sent({ sha256: SUM }).sha256, SUM);
});

test('without a checksum there is none', () => {
  assert.equal(sent().sha256, null);
  assert.equal(sent({ game: 'hopper' }).sha256, null);
});

test('a checksum that came out empty is still sent, so the core refuses it', () => {
  assert.equal(sent({ sha256: undefined }).sha256, 'undefined');
  assert.equal(sent({ sha256: '' }).sha256, '');
});

// plugins.js's own answer to install.zip, for a plugin that may install without asking.
async function installed(args, library = {}) {
  const calls = [];
  const never = new Promise(() => {});
  const invoke = (cmd, a) => { calls.push([cmd, a]); return cmd === 'plugins' || cmd === 'plugin_list' ? never : Promise.resolve({ id: 'own-toolkit', name: 'Toolkit' }); };
  const S = { os: 'linux', library, settings: { ui: { plug_noask: { tools: true } }, library_dir: '/games' } };
  const doc = { addEventListener() {}, getElementsByClassName: () => [] };
  const ctx = vm.createContext({ S, window: {}, t: String, tf: String, esc: String, N_: String, libApp: () => null, invoke, URL, document: doc, toast() {}, refreshState: async () => {}, T: { event: { listen() {} } }, addEventListener() {}, MutationObserver: class { observe() {} } });
  vm.runInContext(read('ui/plugins.js'), ctx);
  const manifest = { id: 'tools', name: 'Tools', permissions: ['install'], sites: ['example.com'] };
  await vm.runInContext('PLUG_CALLS', ctx)['install.zip'](manifest, Object.assign({ url: 'https://example.com/a.zip', name: 'Toolkit' }, args));
  return calls.find(([cmd]) => cmd === 'plugin_install_zip')[1];
}

test('the window hands the checksum to the core', async () => {
  assert.equal((await installed({ sha256: SUM })).sha256, SUM);
});

test('the window hands on an empty checksum too, and none as none', async () => {
  assert.equal((await installed({ sha256: '' })).sha256, '');
  assert.equal((await installed({})).sha256, null);
});

test('the recomplauncher.json a plugin brings goes from the SDK through the window to the core', async () => {
  assert.equal(sent({ manifest: 'tool.json' }).manifest, 'tool.json');
  assert.equal((await installed({ manifest: 'tool.json' })).manifest, 'tool.json');
  assert.equal((await installed(sent())).manifest, null);
});

test('the player reads about the wrong file in their language', async () => {
  const window = {};
  const fetch = async () => ({ ok: true, json: async () => JSON.parse(read('ui/i18n/de.json')) });
  vm.runInNewContext(read('ui/i18n.js'), { window, navigator: { languages: ['en-US'] }, document: { documentElement: {} }, fetch });
  await window.loadLang('de');
  assert.equal(window.t('engine.zip isn\'t the file PS2 Engine expected, so nothing was installed.'), 'engine.zip ist nicht die Datei, die PS2 Engine erwartet hat, deshalb wurde nichts installiert.');
});

test('an update goes from the SDK through the window to the core, with the program it is for', async () => {
  assert.deepEqual([sent({ game: 'own-toolkit', update: true }).update, sent().update], [true, false]);
  const library = { 'own-toolkit': { id: 'own-toolkit', name: 'Toolkit' } };
  const args = await installed({ game: 'own-toolkit', update: true }, library);
  assert.deepEqual([args.game, args.update, args.dir], ['own-toolkit', true, null]);
});

test('an update of something that isn\'t in the Library never downloads', async () => {
  await assert.rejects(installed({ game: 'own-toolkit', update: true }), /That game isn't installed\./);
  await assert.rejects(installed({ update: true }), /That game isn't installed\./);
});
