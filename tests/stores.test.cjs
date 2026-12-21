const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Mod stores from plugins: the real stores.js runs in a context of its own, with stand-in hidden
// pages that answer the way a store plugin's page does (store API 1).
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const src = read('stores.js');
const plugins = read('plugins.js');
const plugLine = (name) => plugins.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);
// What the context made, as this realm's plain values, for deepEqual.
const plain = (v) => JSON.parse(JSON.stringify(v));

const tsPlugin = { id: 'thunderstore', name: 'Thunderstore', version: '1.0.0', sites: ['thunderstore.io', '*.thunderstore.io'], stores: [{ store: 'thunderstore', entry: 'store.html' }] };
const gbPlugin = { id: 'gamebanana', name: 'GameBanana', version: '1.0.0', sites: ['*.gamebanana.com'], stores: [{ store: 'gamebanana', entry: 'store.html' }] };
const on = (manifest) => ({ enabled: true, manifest });

// stores.js with both store plugins installed and on, unless `installed` says otherwise.
// `page(msg, m)`: what a store's page answers ({ ok, value } or { ok: false, error }), or null for no
// answer at all. `did` writes down what the pages were asked and what the core was asked.
function stores({ page = () => ({ ok: true, value: {} }), installed = [on(tsPlugin), on(gbPlugin)], askSite = async () => 'once' } = {}) {
  const did = { sent: [], invoked: [], frames: [] };
  const S = { mods: { g: { community: 'banjo', gamebanana: 24169, installed: [] } }, plugins: { all_off: false, plugins: installed } };
  let listen = null;
  let ctx = null;
  const manifestOf = (id) => S.plugins.plugins.find((p) => p.manifest.id === id).manifest;
  const frame = () => {
    const f = { dataset: {}, style: {}, isConnected: false, setAttribute() {}, remove() { f.isConnected = false; } };
    f.contentWindow = {
      postMessage(msg) {
        did.sent.push({ id: f.dataset.id, ...msg });
        Promise.resolve(page(msg, manifestOf(f.dataset.id))).then((r) => {
          if (r) listen({ data: { rl: 1, sn: msg.sn, ...r }, source: f.contentWindow });
        });
      },
    };
    return f;
  };
  const document = {
    createElement: frame,
    // The page says it's ready as soon as it's in, the way the SDK's serve() does.
    body: { append(f) { f.isConnected = true; did.frames.push(f); Promise.resolve().then(() => ctx.window.storePageCall(f, manifestOf(f.dataset.id), 'ready')); } },
  };
  // A page left idle goes after two minutes, and a question waits up to a minute: those waits
  // mustn't keep the test run open. The short limits a test sets still count.
  const later = (f, ms) => { const h = setTimeout(f, ms); if (ms >= 10000) h.unref(); return h; };
  const invoke = async (cmd, args) => { did.invoked.push([cmd, args]); return null; };
  ctx = vm.createContext({
    S, window: {}, t: String, tf, URL, setTimeout: later, clearTimeout, document, invoke, askSite,
    addEventListener: (type, f) => { if (type === 'message') listen = f; },
    plugUrl: (id, entry) => `plugin://${id}/${entry}`,
    plugOn: () => S.plugins.plugins.filter((p) => p.enabled),
    PLUG_CALLS: { info: (m) => ({ id: m.id }) },
    withSites: async (m, cmd, args) => invoke(cmd, args), toast() {}, fail() {},
  });
  vm.runInContext(`${plugLine('plugFetchArgs')}; ${plugLine('plugSiteMatches')}`, ctx);
  vm.runInContext(src, ctx);
  return { ctx, S, did, run: (code) => vm.runInContext(code, ctx), hear: (e) => listen(e) };
}

// ---------- answers are cleaned ----------

test('an address on the plugin\'s own site is kept', () => {
  const { run } = stores();
  assert.equal(run('storeUrl')(gbPlugin, 'https://files.gamebanana.com/mods/a.zip'), 'https://files.gamebanana.com/mods/a.zip');
});

test('an address that is not https is dropped', () => {
  const { run } = stores();
  assert.equal(run('storeUrl')(gbPlugin, 'http://files.gamebanana.com/mods/a.zip'), '');
});

test('an address on a site the plugin did not list is dropped', () => {
  const { run } = stores();
  assert.equal(run('storeUrl')(gbPlugin, 'https://example.com/a.zip'), '');
});

test('a row without an id is left out, and a field of the wrong kind is empty', () => {
  const { run } = stores();
  const rows = run('storeRows')(gbPlugin, { mods: [{ name: 'No id' }, { id: '7', name: 7, likes: -3 }] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, '');
  assert.equal(rows[0].likes, 0);
});

test('a file whose address is off the plugin\'s sites can\'t be installed', () => {
  const { run } = stores();
  const file = run('storeFile')(gbPlugin, { id: '1', ok: true, url: 'https://example.com/a.zip' });
  assert.equal(file.ok, false);
});

// ---------- both stores in one list (ported from the core's tests) ----------

const ts = (name, downloads, updated = 0) => ({ full: 'A-' + name, name, downloads, updated });
const gb = (id, name, updated = 0) => ({ id, name, updated });
const names = (rows) => rows.map((r) => (r.ts || r.gb).name);

test('a store with two mods keeps its second one below a big store\'s middle', () => {
  const { run } = stores();
  const tsMods = Array.from({ length: 100 }, (_, i) => ts('T' + String(i).padStart(3, '0'), 1000 - i));
  const order = names(run('allStores')(tsMods, [gb(1, 'G1'), gb(2, 'G2')], 'popular'));
  // G2's place is (1 + 1) / (2 + 1), 0.667: Thunderstore's 67th, at 67/101, comes before it, and its 68th, at 68/101, after.
  assert.ok(order.indexOf('T066') < order.indexOf('G2') && order.indexOf('G2') < order.indexOf('T067'), order.join());
});

test('two mods with the same place put Thunderstore first', () => {
  const { run } = stores();
  assert.deepEqual(names(run('allStores')([ts('Zed', 5)], [gb(1, 'Abe')], 'popular')), ['Zed', 'Abe']);
});

test('newest goes by the date each store gives, and a mod with no date comes last', () => {
  const { run } = stores();
  const tsMods = [ts('Old', 9, 1704067200), ts('NoDate', 8), ts('New', 7, 1780315200)];
  assert.deepEqual(names(run('allStores')(tsMods, [gb(1, 'Mid', 1735689600)], 'new')), ['New', 'Mid', 'Old', 'NoDate']);
});

// ---------- asking a store ----------

test('a store\'s answer comes back with the plugin that gave it', async () => {
  const { run } = stores({ page: () => ({ ok: true, value: { mods: [] } }) });
  const got = await run('storeAsk')('gamebanana', 'list', { game: '1' }, false);
  assert.equal(got.m.id, 'gamebanana');
  assert.deepEqual(got.value, { mods: [] });
});

test('a store whose plugin is off fails at once as no-plugin, with no page made', async () => {
  const { run, did } = stores({ installed: [on(tsPlugin), { enabled: false, manifest: gbPlugin }] });
  await assert.rejects(run('storeAsk')('gamebanana', 'list', {}, false), { code: 'no-plugin' });
  assert.equal(did.frames.length, 0);
});

test('every plugin turned off counts as no plugin', async () => {
  const { run, S } = stores();
  S.plugins.all_off = true;
  await assert.rejects(run('storeAsk')('gamebanana', 'list', {}, false), { code: 'no-plugin' });
});

test('a page that doesn\'t answer in time fails as time', async () => {
  const { run } = stores({ page: () => null });
  run('STORE_LIMITS.list = 20; STORE_LIMITS.first = 20');
  await assert.rejects(run('storeAsk')('gamebanana', 'list', {}, false), { code: 'time' });
});

test('a page\'s own failure keeps its code and status', async () => {
  const { run } = stores({ page: () => ({ ok: false, error: { code: 'http', status: 503 } }) });
  await assert.rejects(run('storeAsk')('gamebanana', 'list', {}, false), { code: 'http', status: 503, store: 'gamebanana' });
});

test('a second question of the same kind goes to the page once the first is answered', async () => {
  const order = [];
  const { run } = stores({ page: (msg) => { order.push('asked ' + msg.args.n); return { ok: true, value: msg.args.n }; } });
  const ask = run('storeAsk');
  await Promise.all([ask('gamebanana', 'list', { n: 1 }, false).then(() => order.push('answered 1')), ask('gamebanana', 'list', { n: 2 }, false)]);
  assert.deepEqual(order.slice(0, 3), ['asked 1', 'answered 1', 'asked 2']);
});

test('both stores share nothing: each plugin gets a page of its own', async () => {
  const { run, did } = stores();
  await run('storeAsk')('gamebanana', 'list', {}, false);
  await run('storeAsk')('thunderstore', 'all', {}, false);
  assert.deepEqual(did.frames.map((f) => f.dataset.id), ['gamebanana', 'thunderstore']);
});

test('an answer from another window is not taken', async () => {
  const { run, hear } = stores({ page: () => null });
  run('STORE_LIMITS.list = 50; STORE_LIMITS.first = 50');
  const asked = run('storeAsk')('gamebanana', 'list', {}, false);
  await new Promise((r) => setTimeout(r, 5));
  hear({ data: { rl: 1, sn: run('storeSn'), ok: true, value: 'forged' }, source: {} });
  await assert.rejects(asked, { code: 'time' });
});

test('a plugin turned off while it\'s asked fails the question as plugin-off', async () => {
  const { run, S } = stores({ page: () => null });
  const asked = run('storeAsk')('gamebanana', 'list', {}, false);
  await new Promise((r) => setTimeout(r, 5));
  S.plugins.plugins[1].enabled = false;
  run('storeSweep()');
  await assert.rejects(asked, { code: 'plugin-off' });
});

test('a site the player wasn\'t asked about is asked about, allowed, and the question goes again', async () => {
  let n = 0;
  const { run, did } = stores({ page: () => (++n === 1 ? { ok: false, error: { code: 'site', site: 'cdn.gamebanana.com' } } : { ok: true, value: 'fine' }) });
  const got = await run('storeAsk')('gamebanana', 'detail', {}, true);
  assert.equal(got.value, 'fine');
  assert.deepEqual(plain(did.invoked), [['plugin_allow_site', { id: 'gamebanana', host: 'cdn.gamebanana.com', always: false }]]);
});

test('an automatic question doesn\'t ask about a site: it fails', async () => {
  const { run, did } = stores({ page: () => ({ ok: false, error: { code: 'site', site: 'cdn.gamebanana.com' } }) });
  await assert.rejects(run('storeAsk')('gamebanana', 'updates', {}, false), { code: 'site' });
  assert.deepEqual(did.invoked, []);
});

// ---------- what a store's page may ask ----------

test('a store\'s page can\'t ask for anything that would show the player something', async () => {
  const { ctx } = stores();
  await assert.rejects(ctx.window.storePageCall({}, gbPlugin, 'open', {}), /A store's page can't do that\./);
});

test('a store\'s page fetches through the plugin\'s own fetch', async () => {
  const { ctx, did } = stores();
  await ctx.window.storePageCall({}, gbPlugin, 'net.fetch', { url: 'https://gamebanana.com/apiv11' });
  assert.equal(did.invoked[0][0], 'plugin_fetch');
  assert.equal(did.invoked[0][1].url, 'https://gamebanana.com/apiv11');
});

// ---------- what the Mods pages get ----------

const tsDetail = (name, deps = [], url = `https://thunderstore.io/${name}.zip`) => ({ ok: true, value: { id: name, name, files: [{ id: '1', version: '1.0.0', url, ok: true }], deps } });

test('a Thunderstore install takes the mod and the mods it needs', async () => {
  const pages = { 'A-Cool': tsDetail('A-Cool', ['B-Lib']), 'B-Lib': tsDetail('B-Lib') };
  const { run } = stores({ page: (msg) => pages[msg.args.id] });
  const got = await run('tsPkgs')('g', 'A-Cool', false);
  assert.deepEqual(plain(got.pkgs.map((p) => p.full)), ['A-Cool', 'B-Lib']);
});

test('a mod it needs that the store no longer has is left out', async () => {
  const pages = { 'A-Cool': tsDetail('A-Cool', ['B-Gone']), 'B-Gone': { ok: false, error: { code: 'gone' } } };
  const { run } = stores({ page: (msg) => pages[msg.args.id] });
  const got = await run('tsPkgs')('g', 'A-Cool', false);
  assert.deepEqual(plain(got.pkgs.map((p) => p.full)), ['A-Cool']);
});

test('a mod whose download is off the plugin\'s sites is gone', async () => {
  const { run } = stores({ page: () => tsDetail('A-Cool', [], 'https://example.com/a.zip') });
  await assert.rejects(run('tsPkgs')('g', 'A-Cool', false), { code: 'gone' });
});

test('a GameBanana mod\'s ids come as numbers', async () => {
  const { run } = stores({ page: () => ({ ok: true, value: { id: '7', name: 'Hats', files: [{ id: '42', url: 'https://files.gamebanana.com/a.zip', ok: true }] } }) });
  const d = await run('gbDetail')('g', 7, false);
  assert.equal(d.id, 7);
  assert.equal(d.files[0].id, 42);
});

test('updates are keyed by the records\' names, a GameBanana file as a number', async () => {
  const page = (msg, m) => ({ ok: true, value: m.id === 'gamebanana' ? { found: { 7: { version: 'v2', file: '42' } } } : { found: { 'A-Cool': { version: '1.1.0' } } } });
  const { run, S } = stores({ page });
  S.mods.g.installed = [{ full: 'A-Cool', version: '1.0.0' }, { full: 'gb:7', version: 'v1', added: 100 }];
  const got = await run('storeUpdates')('g');
  assert.deepEqual(plain(got.found), { 'gb:7': { version: 'v2', file: 42 }, 'A-Cool': { version: '1.1.0', file: '' } });
});

test('a store whose plugin is off isn\'t asked about updates', async () => {
  const { run, S, did } = stores({ installed: [on(tsPlugin), { enabled: false, manifest: gbPlugin }] });
  S.mods.g.installed = [{ full: 'gb:7', version: 'v1', added: 100 }];
  await run('storeUpdates')('g');
  assert.deepEqual(did.sent, []);
});

test('a store that couldn\'t answer about updates names its mods as failed', async () => {
  const { run, S } = stores({ page: () => ({ ok: false, error: { code: 'http', status: 500 } }) });
  S.mods.g.installed = [{ full: 'A-Cool', version: '1.0.0' }];
  const got = await run('storeUpdates')('g');
  assert.deepEqual([...got.failed], ['A-Cool']);
});

test('updates are asked about fifty mods at a time', async () => {
  const { run, S, did } = stores({ page: () => ({ ok: true, value: { found: {} } }) });
  S.mods.g.installed = Array.from({ length: 120 }, (_, i) => ({ full: 'A-M' + i, version: '1.0.0' }));
  await run('storeUpdates')('g');
  assert.deepEqual(did.sent.map((m) => m.args.mods.length), [50, 50, 20]);
});

test('All Stores goes without GameBanana when it has too many', async () => {
  const page = (msg, m) => (m.id === 'gamebanana' ? { ok: false, error: { code: 'too-big' } } : { ok: true, value: { mods: [] } });
  const { run } = stores({ page });
  assert.equal(await run('storesAll')('g', 'popular'), null);
});

// ---------- what the player reads ----------

test('a store with its plugin off says which plugin its mods come from', () => {
  const { run } = stores();
  assert.equal(run('storeWords')('gamebanana', { code: 'no-plugin' }), 'GameBanana mods come from the GameBanana plugin.');
});

test('a store that failed says it couldn\'t answer', () => {
  const { run } = stores();
  assert.equal(run('storeWords')('thunderstore', run('storeErr')('http')), 'Thunderstore couldn\'t answer. Try again in a moment.');
});

test('installed mods from a store whose plugin is off are named as unchecked', () => {
  const { run } = stores({ installed: [on(tsPlugin)] });
  assert.deepEqual([...run('storesUnchecked')({ community: 'banjo', gamebanana: 1, installed: [{ full: 'A-Cool' }, { full: 'gb:7', added: 5 }] })], ['gamebanana']);
});

test('no window file asks the core for the store lists it no longer has', () => {
  const gone = /'(mods_online|gb_mods|mods_all|gb_mod|mods_updates|gb_updates)'/;
  const files = fs.readdirSync(path.join(__dirname, '../ui')).filter((f) => f.endsWith('.js'));
  assert.deepEqual(files.filter((f) => gone.test(read(f))), []);
});

test('a GameBanana mod with no time for its file isn\'t named as unchecked: its updates are never asked about', () => {
  const { run } = stores({ installed: [on(tsPlugin)] });
  assert.deepEqual([...run('storesUnchecked')({ community: 'banjo', gamebanana: 1, installed: [{ full: 'gb:7', added: 0 }] })], []);
});

test('mods of a store the game no longer names aren\'t named as unchecked', () => {
  const { run } = stores({ installed: [] });
  assert.deepEqual([...run('storesUnchecked')({ community: '', gamebanana: 0, installed: [{ full: 'A-Cool' }] })], []);
});

test('a Thunderstore install of an id that isn\'t Owner-Name asks nothing and fails', async () => {
  const { run, did } = stores();
  await assert.rejects(run('tsPkgs')('g', 'gb:7', false), /That isn't a Thunderstore mod\./);
  assert.deepEqual(did.sent, []);
});

test('a mod it needs whose name isn\'t a Thunderstore id is left out', async () => {
  const pages = { 'A-Cool': tsDetail('A-Cool', ['gb:7', 'B-Lib']), 'B-Lib': tsDetail('B-Lib') };
  const { run, did } = stores({ page: (msg) => pages[msg.args.id] });
  const got = await run('tsPkgs')('g', 'A-Cool', false);
  assert.deepEqual(plain(got.pkgs[0].deps), ['B-Lib']);
  assert.ok(did.sent.every((m) => m.args.id !== 'gb:7'));
});

test('a Thunderstore mod that needs more than an install takes fails instead of leaving some out', async () => {
  const deps = Array.from({ length: 100 }, (_, i) => 'B-Lib' + i);
  const page = (msg) => (msg.args.id === 'A-Cool' ? tsDetail('A-Cool', deps) : tsDetail(msg.args.id));
  const { run } = stores({ page });
  await assert.rejects(run('tsPkgs')('g', 'A-Cool', false), /That mod needs too many others to install from here\./);
});

test('a page\'s first question may take longer, while it reads its store', async () => {
  const slow = () => new Promise((r) => setTimeout(() => r({ ok: true, value: 'late' }), 40));
  const { run } = stores({ page: slow });
  run('STORE_LIMITS.list = 20; STORE_LIMITS.first = 500');
  assert.equal((await run('storeAsk')('gamebanana', 'list', {}, false)).value, 'late');
});

test('a later question gets only its own limit', async () => {
  let n = 0;
  const page = () => (++n === 1 ? { ok: true, value: 'first' } : new Promise((r) => setTimeout(() => r({ ok: true, value: 'late' }), 60)));
  const { run } = stores({ page });
  run('STORE_LIMITS.list = 20; STORE_LIMITS.first = 500');
  await run('storeAsk')('gamebanana', 'list', {}, false);
  await assert.rejects(run('storeAsk')('gamebanana', 'list', {}, false), { code: 'time' });
});

test('turning a store plugin on tells the Mods pages', () => {
  const { run, S, ctx } = stores({ installed: [on(tsPlugin), { enabled: false, manifest: gbPlugin }] });
  let told = 0;
  run('storeSweep()');
  ctx.window.storesChanged = () => { told++; };
  S.plugins.plugins[1].enabled = true;
  run('storeSweep()');
  assert.equal(told, 1);
});

test('reading the plugins again with nothing changed tells nobody', () => {
  const { run, ctx } = stores();
  let told = 0;
  run('storeSweep()');
  ctx.window.storesChanged = () => { told++; };
  run('storeSweep()');
  assert.equal(told, 0);
});

test('the first read of the plugins tells the Mods pages when a store plugin is on', () => {
  const { run, ctx } = stores();
  let told = 0;
  ctx.window.storesChanged = () => { told++; };
  run('storeSweep()');
  assert.equal(told, 1);
});

test('the first read of the plugins tells nobody when no store plugin is on', () => {
  const { run, ctx } = stores({ installed: [] });
  let told = 0;
  ctx.window.storesChanged = () => { told++; };
  run('storeSweep()');
  assert.equal(told, 0);
});

test('a question that waited for a plugin turned off meanwhile fails as plugin-off, with no new page', async () => {
  const { run, S, did } = stores({ page: () => null });
  const ask = run('storeAsk');
  const first = ask('gamebanana', 'list', { n: 1 }, false);
  const second = ask('gamebanana', 'list', { n: 2 }, false);
  await new Promise((r) => setTimeout(r, 5));
  S.plugins.plugins[1].enabled = false;
  run('storeSweep()');
  await assert.rejects(first, { code: 'plugin-off' });
  await assert.rejects(second, { code: 'plugin-off' });
  assert.equal(did.frames.length, 1);
});

test('a Thunderstore file the store says doesn\'t install counts as gone', async () => {
  const page = () => ({ ok: true, value: { id: 'A-Cool', name: 'Cool', files: [{ id: '1', version: '1.0.0', url: 'https://thunderstore.io/a.zip', ok: false, why: 'Taken down' }] } });
  const { run } = stores({ page });
  await assert.rejects(run('tsPkgs')('g', 'A-Cool', false), { code: 'gone' });
});

test('a long id stays whole', () => {
  const { run } = stores();
  const id = 'A'.repeat(128) + '-' + 'B'.repeat(128);
  assert.equal(run('storeRows')(tsPlugin, { mods: [{ id }] })[0].id, id);
});

test('a list with more mods than one list takes fails as too big, rather than lose some', () => {
  const { run } = stores();
  const mods = Array.from({ length: 100001 }, (_, i) => ({ id: 'A-M' + i }));
  assert.throws(() => run('storeRows')(tsPlugin, { mods }), { code: 'too-big' });
});

test('a question caught by its plugin\'s update goes to the new version', async () => {
  let n = 0;
  const { run, S } = stores({ page: () => (++n === 1 ? null : { ok: true, value: 'from 1.1.0' }) });
  const asked = run('storeAsk')('gamebanana', 'list', {}, false);
  await new Promise((r) => setTimeout(r, 5));
  S.plugins.plugins[1] = on({ ...gbPlugin, version: '1.1.0' });
  run('storeSweep()');
  assert.equal((await asked).value, 'from 1.1.0');
});
