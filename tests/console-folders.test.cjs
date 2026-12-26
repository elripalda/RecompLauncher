const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^async function ${name}\\([^]*?^}`, 'm'))[0];

// Settings' console folder functions, from the real file, with the core and the window stubbed.
// The list window answers with c.click (a data-x such as 'd0' or 'pick'), or closes when unset.
function ctx(core, romDirs = ['/mnt/other']) {
  const c = vm.createContext({
    S: { settings: { rom_dirs: romDirs } },
    t: (s) => s,
    tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]),
    esc: (s) => String(s),
    fail: (e) => { throw e; },
    originName: (id) => ({ saturn: 'Saturn', ps2: 'PlayStation 2', switch: 'Nintendo Switch' })[id] || id,
    // Copied out of the page's context, so they compare as plain values.
    invoke: async (cmd, args) => { c.asked.push(JSON.parse(JSON.stringify([cmd, args]))); return core(cmd, args); },
    pickFile: async () => '/mnt/picked',
    toast: (s, bad) => { c.toasts.push(bad ? `! ${s}` : s); },
    saveSettings: async (patch) => { c.saved = patch; },
    scanRoms: async () => { c.scanned = true; },
    document: { body: {} },
  });
  c.asked = [];
  c.toasts = [];
  c.ask = async (title, html) => { c.shown = html; return null; };
  c.MutationObserver = class { constructor(cb) { c.closed = () => cb([], this); } observe() {} disconnect() {} };
  c.modal = (html, onClick) => {
    c.shown = html;
    const box = { isConnected: true };
    const close = () => { box.isConnected = false; c.closed(); };
    setTimeout(() => (c.click ? onClick({ dataset: { x: c.click } }, close) : close()));
    return box;
  };
  vm.runInContext(`${fn('pickTreeFolder')}\n${fn('makeConsoleFolders')}\n${fn('consoleFolderNames')}`, c);
  return c;
}
// The core: each ROM folder's state, and what making the folders gives back.
const core = (states, made = (dir) => ({ dir, failed: [], rom_dirs: ['/mnt/other'] })) => (cmd, args) => {
  if (cmd === 'console_folders_targets') return args.folders.map((dir) => ({ dir, state: states[dir] || 'files' }));
  if (cmd === 'console_folders_make') return made(args.dir);
  return null;
};

const NAMES = [
  { console: 'saturn', name: 'saturn' },
  { console: 'ps2', name: 'playstation 2' },
  { console: 'ps2', name: 'ps2' },
  { console: 'playstation', name: 'playstation' },
  { console: 'switch', name: 'switch' },
];

test('the names window lists each console once, with all its names', async () => {
  const c = ctx(() => NAMES);
  await c.consoleFolderNames();
  assert.match(c.shown, /<b>PlayStation 2<\/b> <span class="muted">playstation 2, ps2<\/span>/);
});

test('the names window says which two consoles "playstation" fits', async () => {
  const c = ctx(() => NAMES);
  await c.consoleFolderNames();
  assert.match(c.shown, /<b>PlayStation or PlayStation 2<\/b> <span class="muted">playstation<\/span>/);
});

test('the names window names consoles by the core when the catalog isn\'t loaded', async () => {
  const c = ctx(() => [{ console: 'x360', name: 'xbox 360', label: 'Xbox 360' }, { console: 'arcade', name: 'mame', label: null }]);
  await c.consoleFolderNames();
  assert.match(c.shown, /<b>Xbox 360<\/b> <span class="muted">xbox 360<\/span>/);
  assert.match(c.shown, /<b>Arcade<\/b> <span class="muted">mame<\/span>/);
});

test('the names window says which cartridge files need a folder named for their console', async () => {
  const c = ctx(() => NAMES);
  await c.consoleFolderNames();
  assert.match(c.shown, /only decides for [^.]*\(like a \.chd\).* for an Atari 2600 \.bin or \.rom and a Genesis \/ Mega Drive \.bin\./);
});

test('every ROM folder is listed with what it holds; only an empty one or one of console folders can be picked', async () => {
  const dirs = ['/mnt/empty', '/mnt/tree', '/mnt/full', '/mnt/gone', '/'];
  const c = ctx(core({ '/mnt/empty': 'empty', '/mnt/tree': 'consoles', '/mnt/gone': 'missing', '/': 'drive' }), dirs);
  await c.pickTreeFolder();
  assert.match(c.shown, /<button[^>]*data-x="d0"><b class="path">\/mnt\/empty<\/b><span>Empty<\/span>/);
  assert.match(c.shown, /<button[^>]*data-x="d1"><b class="path">\/mnt\/tree<\/b><span>Has console folders\. The missing ones are added\.<\/span>/);
  assert.match(c.shown, /<div class="pick-card off" aria-disabled="true"><b class="path">\/mnt\/full<\/b><span>Has files in it, so it can't be used\.<\/span>/);
  assert.match(c.shown, /<div class="pick-card off"[^>]*><b class="path">\/mnt\/gone<\/b><span>Not found\. Is its drive connected\?<\/span>/);
  assert.match(c.shown, /<div class="pick-card off"[^>]*><b class="path">\/<\/b><span>A whole drive\. Use a folder on it\.<\/span>/);
  assert.doesNotMatch(c.shown, /data-x="d2"|data-x="d3"|data-x="d4"/);
  assert.match(c.shown, /data-x="pick"><b>Add an Empty Folder…<\/b>/);
  assert.deepEqual(c.asked, [['console_folders_targets', { folders: dirs }]]);
});

test('with no folder that can take them, the window says so and still offers to add one', async () => {
  const c = ctx(core({}), ['/mnt/full']);
  await c.pickTreeFolder();
  assert.match(c.shown, /None of your ROM folders is empty\. Add an empty one to make them in\./);
  assert.match(c.shown, /data-x="pick"/);
});

test('with no ROM folders the core isn\'t asked, and adding an empty one is offered', async () => {
  const c = ctx(core({}), []);
  await c.pickTreeFolder();
  assert.deepEqual(c.asked, []);
  assert.match(c.shown, /You have no ROM folders yet\. Add an empty one to make them in\./);
  assert.match(c.shown, /data-x="pick"/);
});

test('picking a listed folder makes them there; it\'s listed already, so nothing is saved or looked through', async () => {
  const c = ctx(core({ '/mnt/other': 'empty' }));
  c.click = 'd0';
  await c.makeConsoleFolders();
  assert.deepEqual(c.asked.at(-1), ['console_folders_make', { dir: '/mnt/other' }]);
  assert.equal(c.saved, undefined);
  assert.equal(c.scanned, undefined);
  assert.deepEqual(c.toasts, ['Console folders made in /mnt/other.']);
});

test('an empty folder added from the picker is checked, made in, saved as a ROM folder and said after the scan', async () => {
  const c = ctx(core({ '/mnt/picked': 'empty' }, (dir) => ({ dir, failed: [], rom_dirs: ['/mnt/other', dir] })));
  c.click = 'pick';
  c.scanRoms = async () => { c.toasts.push('Found 0 game files.'); };
  await c.makeConsoleFolders();
  assert.deepEqual(c.asked.slice(-2), [['console_folders_targets', { folders: ['/mnt/picked'] }], ['console_folders_make', { dir: '/mnt/picked' }]]);
  assert.deepEqual([...c.saved.rom_dirs], ['/mnt/other', '/mnt/picked']);
  assert.deepEqual(c.toasts, ['Found 0 game files.', 'Console folders made in /mnt/picked.']);
});

test('a picked folder with files in it is refused and nothing is made', async () => {
  const c = ctx(core({}));
  c.click = 'pick';
  await c.makeConsoleFolders();
  assert.ok(!c.asked.some(([cmd]) => cmd === 'console_folders_make'));
  assert.deepEqual(c.toasts, ['! That folder has files in it. Pick an empty one, or make a new folder in the picker.']);
});

test('folders that couldn\'t be made are named', async () => {
  const c = ctx(core({ '/mnt/other': 'empty' }, (dir) => ({ dir, failed: ['psx', 'ps2'], rom_dirs: ['/mnt/other'] })));
  c.click = 'd0';
  await c.makeConsoleFolders();
  assert.equal(c.toasts[0], 'Couldn\'t make psx, ps2 in /mnt/other. The other console folders are there.');
});

test('closing the window makes no folders', async () => {
  const c = ctx(core({ '/mnt/other': 'empty' }));
  await c.makeConsoleFolders();
  assert.ok(!c.asked.some(([cmd]) => cmd === 'console_folders_make'));
  assert.deepEqual(c.toasts, []);
});
