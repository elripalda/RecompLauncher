const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// rl.store.serve, the SDK half of store API 1: the real SDK text from plugins.rs runs in a context
// of its own, with a stand-in launcher as its parent window.
const rs = fs.readFileSync(path.join(__dirname, '../src-tauri/src/plugins.rs'), 'utf8');
const sdk = rs.match(/pub const SDK: &str = r#"([^]*?)"#;/)[1];
const plain = (v) => JSON.parse(JSON.stringify(v));

// The SDK loaded, with what it sends the launcher written down.
function page() {
  const sent = [];
  const parent = { postMessage: (msg) => sent.push(msg) };
  let listen = null;
  const ctx = vm.createContext({ parent, window: {}, console: { error() {} }, addEventListener: (type, f) => { if (type === 'message') listen = f; } });
  vm.runInContext(sdk, ctx);
  // A question from the launcher, as its message comes in.
  const ask = (sn, method, args, source = parent) => listen({ source, data: { rl: 1, sn, method, args } });
  const answers = () => plain(sent.filter((m) => m.sn != null));
  return { rl: ctx.window.rl, ask, answers };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test('a question answers with what the method gives', async () => {
  const p = page();
  p.rl.store.serve({ list: async (a) => ({ mods: [], game: a.game }) });
  p.ask(1, 'list', { game: '7' });
  await settle();
  assert.deepEqual(p.answers(), [{ rl: 1, sn: 1, ok: true, value: { mods: [], game: '7' } }]);
});

test('a question asked before serve() waits for it', async () => {
  const p = page();
  p.ask(1, 'list', {});
  p.rl.store.serve({ list: () => 'late' });
  await settle();
  assert.deepEqual(p.answers(), [{ rl: 1, sn: 1, ok: true, value: 'late' }]);
});

test('a method the page doesn\'t serve fails as unknown', async () => {
  const p = page();
  p.rl.store.serve({});
  p.ask(1, 'updates', {});
  await settle();
  assert.deepEqual(p.answers()[0].error, { code: 'unknown', status: 0, site: '' });
});

test('a site the player wasn\'t asked about fails as site, naming it', async () => {
  const p = page();
  p.rl.store.serve({ detail: async () => { throw new Error('ASK_SITE|cdn.example.com'); } });
  p.ask(1, 'detail', {});
  await settle();
  assert.deepEqual(p.answers()[0].error, { code: 'site', status: 0, site: 'cdn.example.com' });
});

test('a failure sends only its code and status back, not its message', async () => {
  const p = page();
  p.rl.store.serve({ list: async () => { throw Object.assign(new Error('secret words'), { code: 'http', status: 502 }); } });
  p.ask(1, 'list', {});
  await settle();
  assert.deepEqual(p.answers()[0], { rl: 1, sn: 1, ok: false, error: { code: 'http', status: 502, site: '' } });
});

test('a question from a window other than the launcher is not answered', async () => {
  const p = page();
  p.rl.store.serve({ list: () => 'x' });
  p.ask(1, 'list', {}, {});
  await settle();
  assert.deepEqual(p.answers(), []);
});
