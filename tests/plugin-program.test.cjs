// The program a plugin brings (an emulator): said before the press, downloaded only by one, and then
// in the Library. The whole of plugins.js against small stand-ins, with the parts of the Library it asks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../ui/plugins.js'), 'utf8');
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);
const doc = { addEventListener() {}, getElementsByClassName: () => [] };
const settled = () => new Promise((ok) => setTimeout(ok, 5));

const OLD = 'a'.repeat(64), NEW = 'b'.repeat(64);
const program = { kind: 'emulator', name: 'Emu', version: '2', url: 'https://dl.example.org/emu.7z', site: 'dl.example.org', sha256: NEW, size: 20, about: [{ title: 'Controllers', text: ['Plug one in.'] }] };
const plugin = (enabled = true) => ({ kind: 'emulator', enabled, here: true, sites: [], manifest: { id: 'emu-plugin', name: 'Emu Plugin', version: '1.0.0', author: 'Ada', permissions: ['install'], sites: ['*.example.org'], program } });
const inLibrary = (sha256) => ({ 'own-emu': { id: 'own-emu', name: 'Emu', sha256, added_by: { plugin: 'emu-plugin', name: 'Emu Plugin', kind: 'emulator' } } });
const row = (extra = {}) => Object.assign({ plugin: { id: 'emu-plugin', name: 'Emu Plugin', by: 'Ada', version: '1.1.0', description: '', permissions: ['install'], sites: ['*.example.org'] }, program, kind: 'emulator', ours: false, installed: null, update: false, needs_newer: false, more: { permissions: [], sites: [] } }, extra);
const LINE = 'Also downloads Emu 2 (20 B) from dl.example.org.';

function launcher({ installed = [plugin()], library = {}, listed = row(), allOff = false, jobs = {}, games = [], refuse = null } = {}) {
  const calls = [], toasts = [], heard = {};
  const S = { os: 'linux', view: 'settings', settings: { ui: {}, library_dir: '/games' }, library, jobs, gameSets: { 'own-emu': { takes: ['iso'] } } };
  const answers = {
    plugin_list: () => ({ all_off: allOff, plugins: installed }),
    plugin_catalog: () => ({ state: 'ok', plugins: [listed] }),
    plugin_program_install: () => { if (refuse) throw new Error(refuse); return { id: 'own-emu' }; },
  };
  const invoke = async (cmd, args) => { calls.push([cmd, args]); return answers[cmd] ? answers[cmd]() : null; };
  const ctx = vm.createContext({
    S, invoke, tf, window: {}, t: String, esc: String, N_: String, document: doc, addEventListener() {}, PUZZLE: '', ENDED: {},
    MutationObserver: class { observe() {} }, T: { event: { listen: (name, f) => { heard[name] = f; } } },
    parentId: (id) => id.split('--')[0], gamesOf: () => games, libApp: (g) => ({ id: g.id, name: g.name }), fmtB: (n) => `${n} B`,
    toast: (m) => toasts.push(m), fail: (e) => toasts.push(e.message), cleanMsg: String, render() {}, refreshState: async () => { calls.push(['refreshState']); }, saveUi: async (ui) => { calls.push(['saveUi', ui]); Object.assign(S.settings.ui, ui); },
    storeSweep() {}, $: () => null, $$: () => [],
  });
  vm.runInContext(require('./added-games.cjs') + src, ctx);
  S.plugins = { all_off: allOff, plugins: installed };
  S.plugCat = { state: 'ok', plugins: [listed] };
  const run = (code) => vm.runInContext(code, ctx);
  return { S, ctx, toasts, heard, run, calls, asked: () => calls.filter(([cmd]) => cmd === 'plugin_program_install').map(([, args]) => args) };
}

test('Get Plugins says before the press what else downloads, how big it is and from where', () => {
  const { run } = launcher({ installed: [] });
  assert.ok(run('getCard(S.plugCat.plugins[0])').includes(LINE));
});

const ADDONS = /Download and install add-ons/;
const own = { ...program, own_downloads: true };

test('a plugin that only brings a program isn\'t said to download add-ons', () => {
  const { run } = launcher();
  assert.doesNotMatch(run('listedLines(S.plugCat.plugins[0].plugin, S.plugCat.plugins[0].program).join()'), ADDONS);
  assert.doesNotMatch(run('installedCard(S.plugins.plugins[0])'), ADDONS);
});

test('one that downloads other things too is', () => {
  const p = plugin();
  p.manifest.program = own;
  const { run } = launcher({ installed: [p], listed: row({ program: own }) });
  assert.match(run('listedLines(S.plugCat.plugins[0].plugin, S.plugCat.plugins[0].program).join()'), ADDONS);
  assert.match(run('installedCard(S.plugins.plugins[0])'), ADDONS);
});

test('Install brings the plugin and then its program', async () => {
  const l = launcher();
  await l.ctx.window.plugGetListed('emu-plugin', false, async () => true);
  const order = l.calls.map(([cmd]) => cmd).filter((cmd) => ['plugin_get', 'plugin_program_install'].includes(cmd));
  assert.deepEqual(order, ['plugin_get', 'plugin_program_install']);
});

test('without the yes nothing downloads', async () => {
  const l = launcher();
  await l.ctx.window.plugGetListed('emu-plugin', false, async () => false);
  assert.deepEqual(l.asked(), []);
});

test('the program goes to the folder picked in the question', async () => {
  const l = launcher();
  await l.ctx.window.plugGetListed('emu-plugin', false, async (r, update, where) => { where.dir = '/big'; return true; });
  assert.equal(l.asked()[0].dir, '/big');
});

test('with every plugin off only the plugin goes in, and the question says so', async () => {
  const l = launcher({ allOff: true });
  await l.ctx.window.plugGetListed('emu-plugin', false, async () => true);
  assert.deepEqual(l.asked(), []);
  assert.equal(l.run('programLine("emu-plugin", S.plugCat.plugins[0].program, false)'), "Emu isn't downloaded while every plugin is turned off.");
});

test('a program other than the one the player was told of does not download', async () => {
  const l = launcher({ listed: row({ program: Object.assign({}, program, { sha256: OLD }) }) });
  await l.ctx.window.plugGetListed('emu-plugin', false, async () => true);
  assert.deepEqual(l.asked(), []);
});

test('Update at the plugin says and brings the program\'s newer version', async () => {
  const l = launcher({ library: inLibrary(OLD), listed: row({ installed: '1.0.0', update: true }) });
  assert.ok(l.run('plugNotes(S.plugins.plugins[0])').includes(`Version 1.1.0 is out. ${LINE}`));
  await l.ctx.window.plugGetListed('emu-plugin', true);
  assert.equal(l.asked().length, 1);
});

test('an update of the plugin leaves out a program the player removed', async () => {
  const l = launcher({ listed: row({ installed: '1.0.0', update: true }) });
  await l.ctx.window.plugGetListed('emu-plugin', true);
  assert.deepEqual(l.asked(), []);
});

test('an update of the plugin leaves the same version of the program alone', async () => {
  const l = launcher({ library: inLibrary(NEW), listed: row({ installed: '1.0.0', update: true }) });
  await l.ctx.window.plugGetListed('emu-plugin', true);
  assert.deepEqual(l.asked(), []);
});

test('a plugin the launcher added or updated on its own downloads nothing', async () => {
  const l = launcher({ library: inLibrary(OLD) });
  l.heard['plugins-changed']();
  await settled();
  assert.deepEqual(l.asked(), []);
});

test('the open game page follows a plugin that changed', async () => {
  const l = launcher({ library: inLibrary(OLD) });
  let drawn = 0;
  l.ctx.refreshGame = () => { drawn += 1; };
  l.run("S.view = 'game'");
  l.heard['plugins-changed']();
  await settled();
  assert.equal(drawn, 1);
});

test('why the program could not go in is said once', async () => {
  const l = launcher({ refuse: 'Close the game first.' });
  await l.run('getProgram("emu-plugin")');
  l.heard['plugin-progress']({ payload: { id: 'x', plugin: 'emu-plugin', name: 'Emu', kind: 'emulator', phase: 'error', msg: 'Close the game first.' } });
  assert.deepEqual(l.toasts, ['Emu: Close the game first.']);
});

const button = (options) => launcher(options).run('programButton("emu-plugin")');

test('its row adds a program that is not in the Library', () => {
  assert.match(button(), /data-act="plug-program"[^>]*>Add Emu</);
});

test('its row updates an older one', () => {
  assert.match(button({ library: inLibrary(OLD) }), /data-act="plug-program"[^>]*>Update Emu to 2</);
});

test('its row opens the one that is there', () => {
  assert.match(button({ library: inLibrary(NEW) }), /data-act="open" data-id="own-emu">Open Emu</);
});

test('its button waits while the program downloads', () => {
  assert.match(button({ jobs: { j: { plug: true, kind: 'emulator', plugin: 'emu-plugin' } } }), / disabled>Downloading…</);
});

test('a plugin that is off has no button for its program', () => {
  assert.equal(button({ installed: [plugin(false)] }), '');
});

test('the program\'s page has the update', () => {
  assert.match(launcher({ library: inLibrary(OLD) }).run('programUpdate("own-emu")'), />Update to 2</);
});

test('the program\'s page has no update when it is the newest', () => {
  assert.equal(launcher({ library: inLibrary(NEW) }).run('programUpdate("own-emu")'), '');
});

test('a game added to the program has none of its update or words', () => {
  const library = inLibrary(OLD);
  library['own-emu--ember'] = Object.assign({}, library['own-emu'], { id: 'own-emu--ember' });
  const l = launcher({ library });
  assert.equal(l.run('programUpdate("own-emu--ember")'), '');
  assert.equal(l.ctx.window.programAbout('own-emu--ember').length, 0);
});

test('the program\'s page has the plugin\'s words, until the plugin goes', () => {
  assert.equal(launcher({ library: inLibrary(NEW) }).ctx.window.programAbout('own-emu')[0].title, 'Controllers');
  assert.equal(launcher({ library: inLibrary(NEW), installed: [] }).ctx.window.programAbout('own-emu').length, 0);
});

test('uninstalling the plugin says that its program and the games added to it stay', () => {
  const said = launcher({ library: inLibrary(NEW), games: [{ id: 'ember', file: '/roms/ember.iso' }] }).run('programStays("emu-plugin")');
  assert.match(said, /Emu and the games you added to it stay too, but Emu gets no more updates\.$/);
});

const JOB = { 'plugin-emu': { plug: true, kind: 'emulator', plugin: 'emu-plugin', name: 'Emu' } };

test('while it downloads the first time the Library has a tile for it', () => {
  assert.deepEqual(launcher({ jobs: JOB }).run('comingItems().map((x) => x.a.name)').join(), 'Emu');
});

test('an update shows on the tile that is there already', () => {
  assert.equal(launcher({ jobs: JOB, library: inLibrary(OLD) }).run('comingItems().length'), 0);
});

test('another download of a plugin has no tile', () => {
  assert.equal(launcher({ jobs: { x: { plug: true, plugin: 'emu-plugin', name: 'A mod' } } }).run('comingItems().length'), 0);
});

test('a plugin with only a program has no question to turn off', () => {
  assert.doesNotMatch(launcher().run('installedCard(S.plugins.plugins[0])'), /plug-ask/);
});

test('a plugin put back finds its program in the Library and downloads nothing', async () => {
  const l = launcher({ library: inLibrary(NEW) });
  assert.equal(l.run('programLine("emu-plugin", S.plugCat.plugins[0].program, false)'), '');
  await l.ctx.window.plugGetListed('emu-plugin', false, async () => true);
  assert.deepEqual(l.asked(), []);
});

test('a plugin put back with a newer program updates it where it is, with no folder to pick', () => {
  const l = launcher({ library: inLibrary(OLD) });
  assert.equal(l.run('programLine("emu-plugin", S.plugCat.plugins[0].program, false)'), LINE);
  assert.equal(l.run('programFolder("emu-plugin", S.plugCat.plugins[0].program, {})'), '');
});

test('while the plugin\'s own update brings the newer program, the program has no button beside it', () => {
  const waiting = { library: inLibrary('c'.repeat(64)), listed: row({ installed: '1.0.0', update: true }) };
  assert.equal(button(waiting), '');
});
