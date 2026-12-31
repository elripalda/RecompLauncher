const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Settings > Plugins: the whole of plugins.js, as the window loads it, against small stand-ins.
const src = fs.readFileSync(path.join(__dirname, '../ui/plugins.js'), 'utf8');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);
// plugins.js reads the plugins once it's loaded. Here that read never answers, so the plugins a
// test puts in place stay.
const invoke = () => new Promise(() => {});

const emptyDoc = { addEventListener() {}, getElementsByClassName: () => [] };

// plugins.js loaded in a sandbox of its own, with S and the window's other parts it uses.
function load(S, extra = {}) {
  const watcher = class { observe() {} };
  const ctx = vm.createContext(Object.assign({ S, window: {}, t: String, tf, esc, N_: String, invoke, MutationObserver: watcher, document: emptyDoc, T: { event: { listen() {} } }, addEventListener() {}, PUZZLE: '' }, extra));
  vm.runInContext(src, ctx);
  return ctx;
}

const plugin = { enabled: true, here: true, sites: [], manifest: { id: 'saves-sync', name: 'Saves Sync', version: '1.0.0', author: 'Ada', permissions: ['notify'] } };
const group = (title, inner, extra = '') => `<section data-group="${title}"><h3>${title}</h3>${extra}${inner}</section>`;
const row = (b, s, ctl) => `<div class="set-row"><b>${b}</b><span>${s}</span>${ctl}</div>`;
const sw = (k, on, label, act = 'toggle') => `<button class="switch" aria-checked="${on}" data-act="${act}" data-k="${k}"></button>`;

// The page drawn, and the fold's toggle, with this document behind them.
// `installed`: the plugins installed; `cat`: the signed list as kept; `tab`, `kind`, `q`: what the
// player picked on the page; `auto`: Update Plugins Automatically.
function settings(doc = {}, { installed = [plugin], cat = { state: 'ok', plugins: [] }, tab = 'inst', kind = '', q = '', auto = false } = {}) {
  const S = { os: 'linux', view: 'home', settings: { ui: {}, library_dir: '/games', plugins_auto: auto } };
  const ctx = load(S, { document: Object.assign({}, emptyDoc, doc) });
  S.plugins = { all_off: false, plugins: installed };
  S.plugCat = cat;
  vm.runInContext(`plugTab = ${JSON.stringify(tab)}; plugKind = ${JSON.stringify(kind)}; plugQ = ${JSON.stringify(q)};`, ctx);
  const api = vm.runInContext('({ plugCanToggle, listedLines, moreLines })', ctx);
  return { draw: () => ctx.window.pluginSettings(group, row, sw), toggle: api.plugCanToggle, listedLines: api.listedLines, moreLines: api.moreLines };
}
// One section of the page, by its heading.
const section = (html, title) => html.match(new RegExp(`<section data-group="${title}">[^]*?</section>`))[0];

test('what a plugin can do is folded away at first', () => {
  const html = settings().draw();
  assert.match(html, /data-act="plug-can" data-id="saves-sync" aria-expanded="false" aria-controls="plug-can-saves-sync"/);
  assert.match(html, /<ul class="plug-perms" id="plug-can-saves-sync" hidden>/);
});

test('its button opens the list where it is, and the page keeps it open when drawn again', () => {
  const list = { hidden: true };
  const el = { attrs: { 'aria-controls': 'plug-can-saves-sync' }, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; } };
  const s = settings({ getElementById: (id) => (id === 'plug-can-saves-sync' ? list : null) });
  s.toggle(el, 'saves-sync');
  assert.equal(list.hidden, false);
  assert.equal(el.attrs['aria-expanded'], 'true');
  assert.match(s.draw(), /aria-expanded="true"[^]*<ul class="plug-perms" id="plug-can-saves-sync">/);
});

test('a second press folds it away again', () => {
  const list = { hidden: true };
  const el = { attrs: { 'aria-controls': 'plug-can-saves-sync' }, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = v; } };
  const s = settings({ getElementById: () => list });
  s.toggle(el, 'saves-sync');
  s.toggle(el, 'saves-sync');
  assert.equal(list.hidden, true);
  assert.equal(el.attrs['aria-expanded'], 'false');
});

test('a plugin is uninstalled with the red bin', () => {
  assert.match(settings().draw(), /class="icon-btn red-bin" data-act="plug-remove" data-id="saves-sync"/);
});

test('Install From File is in For Developers, above Making a Plugin, and not by the Plugins heading', () => {
  const html = settings().draw();
  const dev = section(html, 'For Developers');
  const fromFile = dev.indexOf('data-act="plug-add"');
  const guide = dev.indexOf('Making a Plugin');
  assert.ok(fromFile >= 0, 'Install From File is missing');
  assert.ok(guide >= 0, 'Making a Plugin is missing');
  assert.ok(fromFile < guide);
  assert.doesNotMatch(section(html, 'Plugins'), /plug-add/);
});

test('Safety holds only Turn Off Every Plugin', () => {
  const safety = section(settings().draw(), 'Safety');
  assert.equal(safety.match(/class="set-row"/g).length, 1);
  assert.match(safety, /Turn Off Every Plugin/);
});

test('Updates has Update Plugins Automatically, off at first', () => {
  const updates = section(settings().draw(), 'Updates');
  assert.match(updates, /Update Plugins Automatically[^]*aria-checked="false" data-act="toggle" data-k="plugins_auto"/);
});

test('Update Plugins Automatically shows on once it is on', () => {
  assert.match(section(settings({}, { auto: true }).draw(), 'Updates'), /aria-checked="true" data-act="toggle" data-k="plugins_auto"/);
});

test('Updates comes before Safety', () => {
  const html = settings().draw();
  assert.ok(html.indexOf('data-group="Updates"') < html.indexOf('data-group="Safety"'));
});

const settled = () => new Promise((ok) => setImmediate(ok));

// The plugin pages in the window, as plugins.js tells the launcher about them: `frames` changes, then
// `redrawn()` is the window noticing.
function pages(frames, answer = async () => null) {
  const told = [];
  const ears = {};
  const watcher = class { constructor(f) { ears.redrawn = f; } observe() {} };
  const say = (cmd, args) => { if (cmd !== 'plugin_pages_open') return new Promise(() => {}); told.push([...args.ids]); return answer(); };
  load({ os: 'linux', view: 'home', settings: { ui: {} } }, { invoke: say, MutationObserver: watcher, document: Object.assign({}, emptyDoc, { getElementsByClassName: () => frames }) });
  return { told, redrawn: () => ears.redrawn() };
}

test('the launcher is told at start that no plugin page is open', async () => {
  const p = pages([]);
  await settled();
  assert.deepEqual(p.told, [[]]);
});

test('the launcher is told of a page closing only once it has taken in the one before', async () => {
  const frames = [{ dataset: { id: 'saves-sync' } }];
  let taken;
  const p = pages(frames, () => new Promise((ok) => { taken = ok; }));
  frames.pop();
  p.redrawn();
  await settled();
  assert.deepEqual(p.told, [['saves-sync']]);
  taken();
  await settled();
  assert.deepEqual(p.told, [['saves-sync'], []]);
});

test('the launcher is told when a plugin page opens and closes', async () => {
  const frames = [];
  const p = pages(frames);
  frames.push({ dataset: { id: 'saves-sync' } });
  p.redrawn();
  frames.pop();
  p.redrawn();
  await settled();
  assert.deepEqual(p.told, [[], ['saves-sync'], []]);
});

test('a redraw with the same plugin pages tells the launcher nothing', async () => {
  const p = pages([{ dataset: { id: 'saves-sync' } }]);
  p.redrawn();
  await settled();
  assert.deepEqual(p.told, [['saves-sync']]);
});

test('For Developers comes after Safety', () => {
  const html = settings().draw();
  assert.ok(html.indexOf('data-group="Safety"') < html.indexOf('data-group="For Developers"'));
});

test('the top text promises only what plugins can add today', () => {
  assert.match(settings().draw(), /Plugins add pages, tools and mod stores\. Each one runs walled off/);
});

// ---------- Installed and Get Plugins ----------

const store = { kind: 'mod-store', enabled: true, here: true, ours: true, checked: true, sites: [], manifest: { id: 'gamebanana', name: 'GameBanana', version: '1.0.0', author: 'RecompLauncher', permissions: ['network'], sites: ['*.gamebanana.com'], stores: [{ store: 'gamebanana', entry: 'store.html' }] } };
const listed = (id, extra = {}) => Object.assign({ plugin: { id, name: id, by: 'Ada', version: '1.0.0', description: '', permissions: ['network'], sites: ['*.example.com'], provides: [] }, ours: false, installed: null, update: false, needs_newer: false, more: { permissions: [], sites: [] } }, extra);
const storeListed = (id) => { const r = listed(id); r.plugin.provides = [{ kind: 'mod-store', api: 1, store: id, entry: 'store.html' }]; r.kind = 'mod-store'; return r; };

test('Installed lists mod stores first, each kind under its heading', () => {
  const html = settings({}, { installed: [plugin, store] }).draw();
  assert.ok(html.indexOf('Mod stores') < html.indexOf('GameBanana'));
  assert.ok(html.indexOf('GameBanana') < html.indexOf('Pages and tools'));
  assert.ok(html.indexOf('Pages and tools') < html.indexOf('Saves Sync'));
});

test('an emulator has a heading of its own on both tabs', () => {
  const mine = Object.assign({}, plugin, { kind: 'emulator' });
  assert.match(settings({}, { installed: [mine] }).draw(), /class="plug-kind">Emulators<[^]*Saves Sync/);
  const cat = { state: 'ok', plugins: [listed('example-player', { kind: 'emulator' })] };
  assert.match(settings({}, { cat, tab: 'get' }).draw(), /class="plug-kind">Emulators<[^]*data-plug="example-player"/);
});

test('a kind with no plugins has no heading', () => {
  assert.doesNotMatch(settings().draw(), /Mod stores/);
});

test('one of ours says it was made by RecompLauncher', () => {
  assert.match(settings({}, { installed: [store] }).draw(), /Version 1\.0\.0 · Made by RecompLauncher/);
});

test('one from the list says who made it and that it was checked', () => {
  const p = Object.assign({}, plugin, { checked: true });
  assert.match(settings({}, { installed: [p] }).draw(), /Version 1\.0\.0 · by Ada · Checked by RecompLauncher/);
});

test('one from a file says who made it and no more', () => {
  const html = settings().draw();
  assert.match(html, /Version 1\.0\.0 · by Ada</);
  assert.doesNotMatch(html, /Checked by RecompLauncher/);
});

test('an update in the list shows under the plugin, and as a dot on the Installed tab', () => {
  const cat = { state: 'ok', plugins: [listed('saves-sync', { installed: '1.0.0', update: true, plugin: Object.assign(listed('saves-sync').plugin, { version: '1.1.0' }) })] };
  const html = settings({}, { cat }).draw();
  assert.match(html, /<div class="plug-note"><i class="plug-dot"><\/i>Version 1\.1\.0 is out\.<\/div>/);
  assert.match(html, /data-k="inst">Installed \(1\)<i class="plug-dot"/);
});

test('an update that asks for more says so', () => {
  const cat = { state: 'ok', plugins: [listed('saves-sync', { installed: '1.0.0', update: true, more: { permissions: ['install'], sites: [] } })] };
  assert.match(settings({}, { cat }).draw(), /It wants to do more than this one\./);
});

test('an update that\'s out has its Update button on Installed too', () => {
  const cat = { state: 'ok', plugins: [listed('saves-sync', { installed: '1.0.0', update: true })] };
  cat.plugins[0].plugin.version = '1.1.0';
  assert.match(settings({}, { cat }).draw(), /data-act="plug-update" data-id="saves-sync">Update to 1\.1\.0</);
});

test('an installed plugin with no update has no Update button', () => {
  const cat = { state: 'ok', plugins: [listed('saves-sync', { installed: '1.0.0' })] };
  assert.doesNotMatch(settings({}, { cat }).draw(), /data-act="plug-update"|plug-have/);
});

test('an update for a newer launcher has no button on Installed', () => {
  const cat = { state: 'ok', plugins: [listed('saves-sync', { installed: '1.0.0', update: true, needs_newer: true })] };
  assert.doesNotMatch(settings({}, { cat }).draw(), /data-act="plug-update"|Needs a newer launcher/);
});

test('an expired list has no Update button on Installed', () => {
  const cat = { state: 'expired', plugins: [listed('saves-sync', { installed: '1.0.0', update: true })] };
  assert.doesNotMatch(settings({}, { cat }).draw(), /data-act="plug-update"/);
});

test('an expired list says no update is out, as there is none to press', () => {
  const cat = { state: 'expired', plugins: [listed('saves-sync', { installed: '1.0.0', update: true })] };
  assert.doesNotMatch(settings({}, { cat }).draw(), /plug-dot|is out\./);
});

// An installed plugin that connects to these sites, two of them allowed already.
const online = { ...plugin, sites: ['example.com', '*.example.org'], manifest: { ...plugin.manifest, permissions: ['network'], sites: ['example.com', '*.example.org', 'new.example.net'] } };

test('only a site that isn\'t allowed yet is said to ask the first time', () => {
  const html = settings({}, { installed: [online] }).draw();
  assert.match(html, /<li>Connect to example\.com, example\.org and its subdomains<\/li><li>Connect to new\.example\.net \(asks you the first time for each\)<\/li>/);
});

test('a plugin gets a game\'s name as the player sees it, in the Library list too', async () => {
  const S = { os: 'linux', view: 'home', settings: { ui: {} }, library: { g: { id: 'g', name: 'hopper-recomp' } } };
  const asked = (cmd) => (cmd === 'plugin_library' ? [{ id: 'g', name: 'hopper-recomp', folder: '/games/g' }] : new Promise(() => {}));
  const ctx = load(S, { invoke: async (cmd) => asked(cmd), libApp: () => ({ name: 'Hopper' }) });
  const games = await vm.runInContext("PLUG_CALLS['library.list']({ id: 'saves-sync' })", ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(games)), [{ id: 'g', name: 'Hopper', folder: '/games/g' }]);
});

test('a pulled version turned off says why and can be turned on anyway', () => {
  const p = Object.assign({}, plugin, { enabled: false, pulled: 'It deletes saves.' });
  const html = settings({}, { installed: [p] }).draw();
  assert.match(html, /Turned off: RecompLauncher pulled this version\.<\/b><span>It deletes saves\.<\/span>/);
  assert.match(html, /data-act="plug-enable" data-id="saves-sync">Turn On Anyway/);
});

test('a plugin not made for this system says so and its switch is off limits', () => {
  const p = Object.assign({}, plugin, { enabled: false, here: false });
  const html = settings({}, { installed: [p] }).draw();
  assert.match(html, /This plugin isn't made for this system\./);
  assert.match(html, /data-act="plug-enable" data-id="saves-sync" disabled>/);
});

test('Get Plugins lists mod stores first, under headings', () => {
  const cat = { state: 'ok', plugins: [listed('example-tools'), storeListed('example-store')] };
  const html = settings({}, { cat, tab: 'get' }).draw();
  assert.ok(html.indexOf('Mod stores') < html.indexOf('data-plug="example-store"'));
  assert.ok(html.indexOf('Pages and tools') < html.indexOf('data-plug="example-tools"'));
});

test('the kind switch leaves only that kind', () => {
  const cat = { state: 'ok', plugins: [listed('example-tools'), storeListed('example-store')] };
  const html = settings({}, { cat, tab: 'get', kind: 'mod-store' }).draw();
  assert.match(html, /data-plug="example-store"/);
  assert.doesNotMatch(html, /data-plug="example-tools"/);
});

test('the search goes by name, description and who made it', () => {
  const cat = { state: 'ok', plugins: [listed('example-tools'), listed('other-tools', { plugin: Object.assign(listed('other-tools').plugin, { by: 'Rook' }) })] };
  const html = settings({}, { cat, tab: 'get', q: 'rook' }).draw();
  assert.match(html, /data-plug="other-tools"/);
  assert.doesNotMatch(html, /data-plug="example-tools"/);
});

test('a plugin you have says Installed in plain words', () => {
  const cat = { state: 'ok', plugins: [listed('example-tools', { installed: '1.0.0' })] };
  assert.match(settings({}, { cat, tab: 'get' }).draw(), /<span class="plug-have"><svg[^]*?<\/svg>Installed<\/span>/);
});

test('one you don\'t have has Install', () => {
  const cat = { state: 'ok', plugins: [listed('example-tools')] };
  assert.match(settings({}, { cat, tab: 'get' }).draw(), /data-act="plug-get" data-id="example-tools">Install</);
});

test('one with a newer version has Update to it', () => {
  const cat = { state: 'ok', plugins: [listed('example-tools', { installed: '0.9.0', update: true })] };
  assert.match(settings({}, { cat, tab: 'get' }).draw(), /data-act="plug-update" data-id="example-tools">Update to 1\.0\.0</);
});

test('one for a newer launcher can\'t be installed', () => {
  const cat = { state: 'ok', plugins: [listed('example-tools', { needs_newer: true })] };
  const html = settings({}, { cat, tab: 'get' }).draw();
  assert.match(html, /Needs a newer launcher/);
  assert.doesNotMatch(html, /data-act="plug-get"/);
});

test('an expired list is shown with nothing to install', () => {
  const cat = { state: 'expired', plugins: [listed('example-tools')] };
  const html = settings({}, { cat, tab: 'get' }).draw();
  assert.match(html, /too old to install from/);
  assert.doesNotMatch(html, /data-act="plug-get"/);
});

test('with no list yet it says so and offers to try again', () => {
  const html = settings({}, { cat: { state: 'none', plugins: [] }, tab: 'get' }).draw();
  assert.match(html, /couldn't be loaded/);
  assert.match(html, /data-act="plug-relist"/);
});

test('a plugin whose every version was pulled isn\'t offered', () => {
  const gone = listed('example-tools', { plugin: Object.assign(listed('example-tools').plugin, { version: '' }) });
  assert.doesNotMatch(settings({}, { cat: { state: 'ok', plugins: [gone] }, tab: 'get' }).draw(), /example-tools/);
});

test('the install sheet says a site covers its subdomains only when listed with *.', () => {
  const lines = settings().listedLines({ permissions: ['network'], sites: ['*.example.com', 'api.other.net'] });
  assert.equal(lines[0], 'Connect to example.com and its subdomains, api.other.net');
});

test('an update that adds the network says it connects to the sites, not that it asks first', () => {
  const r = listed('notes-plus', { more: { permissions: ['network'], sites: [] } });
  const lines = settings().moreLines(r);
  assert.deepEqual(lines, ['Connect to example.com and its subdomains']);
});

test('an update that adds the network names every site, the ones allowed before too', () => {
  const r = listed('notes-plus', { more: { permissions: ['network'], sites: ['other.net'] } });
  r.plugin.sites = ['example.com', 'other.net'];
  assert.deepEqual(settings().moreLines(r), ['Connect to example.com, other.net']);
});

test('an update that adds only a site names only that site', () => {
  const r = listed('notes-plus', { more: { permissions: [], sites: ['other.net'] } });
  r.plugin.sites = ['example.com', 'other.net'];
  assert.deepEqual(settings().moreLines(r), ['Connect to other.net']);
});

// Get Plugins' Install pressed, with a "don't ask" and a folder kept from an earlier install of
// notes-plus. What was saved, as JSON (the sandbox's objects aren't this file's).
async function getWithOldPrefs(update) {
  const saved = [];
  const ui = { plug_noask: { 'notes-plus': true, other: true }, plug_dirs: { 'notes-plus': '/old' } };
  const S = { os: 'linux', view: 'home', settings: { ui } };
  const ctx = load(S, { render() {}, saveUi: async (patch) => { saved.push(JSON.stringify(patch)); } });
  S.plugCat = { state: 'ok', plugins: [listed('notes-plus', { installed: update ? '0.9.0' : null, update })] };
  ctx.window.plugGetListed('notes-plus', update, async () => true);
  await new Promise((r) => setImmediate(r));
  return saved;
}

test('a fresh install from the list forgets an earlier install\'s "don\'t ask" and folder', async () => {
  assert.deepEqual(await getWithOldPrefs(false), [JSON.stringify({ plug_noask: { other: true }, plug_dirs: {} })]);
});

test('an update keeps the player\'s "don\'t ask" and folder', async () => {
  assert.deepEqual(await getWithOldPrefs(true), []);
});
