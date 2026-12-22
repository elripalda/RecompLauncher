const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// A store's hidden page end to end: the real SDK (from plugins.rs) runs in the page's own context,
// and the real stores.js and plugins.js run in the window's, joined by stand-in postMessage. What
// the page may ask goes through plugins.js's own message listener, as in the launcher.
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sdk = read('src-tauri/src/plugins.rs').match(/pub const SDK: &str = r#"([^]*?)"#;/)[1];
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);
const esc = (s) => String(s);

const gbPlugin = { id: 'gamebanana', name: 'GameBanana', version: '1.0.0', permissions: ['network'], sites: ['*.gamebanana.com'], stores: [{ store: 'gamebanana', entry: 'store.html' }] };

// The window with the GameBanana plugin on. `pageCode` runs in the store's page once the SDK is in.
// `invoke` answers the core's commands the page's requests reach.
function launcher(pageCode, invoke = () => new Promise(() => {})) {
  const hostHears = [];
  const frames = [];
  const document = {
    addEventListener() {},
    createElement: () => frameFor(),
    getElementsByClassName: () => frames,
    body: { append(f) { f.isConnected = true; frames.push(f); f.start(); } },
  };
  // A frame whose page is the SDK and pageCode, in a context of its own.
  function frameFor() {
    const f = { dataset: {}, style: {}, className: '', isConnected: false, setAttribute() {}, remove() { f.isConnected = false; } };
    f.classList = { contains: (c) => f.className.split(' ').includes(c) };
    let pageHears = null;
    const parent = { postMessage: (data) => Promise.resolve().then(() => hostHears.forEach((h) => h({ data, source: f.contentWindow }))) };
    f.contentWindow = { postMessage: (data) => Promise.resolve().then(() => pageHears({ data, source: parent })) };
    f.start = () => {
      const page = vm.createContext({ parent, window: {}, console: { error() {} }, addEventListener: (type, h) => { if (type === 'message') pageHears = h; } });
      vm.runInContext(sdk, page);
      vm.runInContext(`const rl = window.rl; ${pageCode}`, page);
    };
    return f;
  }
  const S = { os: 'linux', view: 'home', settings: { ui: {} }, mods: { g: { community: '', gamebanana: 24169, installed: [] } } };
  // A page left idle goes after two minutes: that wait mustn't keep the test run open.
  const later = (f, ms) => { const h = setTimeout(f, ms); if (ms >= 10000) h.unref(); return h; };
  const ctx = vm.createContext({
    S, window: {}, t: String, tf, esc, N_: String, URL, setTimeout: later, clearTimeout, document, invoke,
    T: { event: { listen() {} } }, $$: () => frames, MutationObserver: class { observe() {} },
    addEventListener: (type, h) => { if (type === 'message') hostHears.push(h); },
  });
  vm.runInContext(read('ui/stores.js'), ctx);
  vm.runInContext(read('ui/plugins.js'), ctx);
  S.plugins = { all_off: false, plugins: [{ enabled: true, manifest: gbPlugin }] };
  return { ask: (method, args) => vm.runInContext('storeAsk', ctx)('gamebanana', method, args, false) };
}

test('a store\'s hidden page that asks to open a site is refused', async () => {
  const page = `rl.store.serve({ list: async () => { try { await rl.openUrl('https://gamebanana.com'); return 'opened'; } catch (e) { return 'refused: ' + e.message; } } });`;
  const got = await launcher(page).ask('list', {});
  assert.equal(got.value, 'refused: A store\'s page can\'t do that.');
});

test('a store\'s hidden page fetches through the plugin\'s own fetch', async () => {
  const page = `rl.store.serve({ list: async () => (await rl.net.fetch('https://gamebanana.com/apiv11')).body });`;
  const invoke = async (cmd, args) => (cmd === 'plugin_fetch' ? { status: 200, body: 'from ' + args.url } : new Promise(() => {}));
  const got = await launcher(page, invoke).ask('list', {});
  assert.equal(got.value, 'from https://gamebanana.com/apiv11');
});

test('a store\'s answer comes back through the hidden page\'s own frame', async () => {
  const page = `rl.store.serve({ detail: async ({ id }) => ({ id, name: 'Hats' }) });`;
  const got = await launcher(page).ask('detail', { id: '7' });
  assert.equal(JSON.stringify(got.value), '{"id":"7","name":"Hats"}');
});
