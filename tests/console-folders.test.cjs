const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^async function ${name}\\([^]*?^}`, 'm'))[0];

// Settings' console folder functions, from the real file, with the core and the window stubbed.
function ctx(core) {
  const c = vm.createContext({
    S: { settings: { rom_dirs: ['/mnt/other'] } },
    t: (s) => s,
    tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]),
    esc: (s) => String(s),
    fail: (e) => { throw e; },
    originName: (id) => ({ saturn: 'Saturn', ps2: 'PlayStation 2', switch: 'Nintendo Switch' })[id] || id,
    invoke: async (cmd, args) => core(cmd, args),
    pickFile: async () => '/mnt/picked',
    toast: (s) => { c.toasts.push(s); },
    saveSettings: async (patch) => { c.saved = patch; },
    scanRoms: async () => { c.scanned = true; },
  });
  c.toasts = [];
  c.ask = async (title, html, buttons) => { c.shown = html; return c.answer; };
  vm.runInContext(`${fn('makeConsoleFolders')}\n${fn('consoleFolderNames')}`, c);
  return c;
}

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

test('making the folders in Games/ROMs saves the ROM folders the core gives back', async () => {
  const core = (cmd) => (cmd === 'games_rom_folder' ? '/home/me/Games/ROMs' : { failed: [], rom_dirs: ['/mnt/other', '/home/me/Games/ROMs'] });
  const c = ctx(core);
  c.answer = 'games';
  await c.makeConsoleFolders();
  assert.deepEqual([...c.saved.rom_dirs], ['/mnt/other', '/home/me/Games/ROMs']);
});

test('what was made is said after the scan, so the scan\'s message doesn\'t cover it', async () => {
  const c = ctx(() => ({ failed: [], rom_dirs: ['/mnt/other', '/mnt/picked'] }));
  c.scanRoms = async () => { c.toasts.push('Found 0 game files.'); };
  c.answer = 'pick';
  await c.makeConsoleFolders();
  assert.deepEqual(c.toasts, ['Found 0 game files.', 'Console folders made in /mnt/picked.']);
});

test('folders made inside one already listed leave the list as it is and look through nothing', async () => {
  const c = ctx(() => ({ failed: [], rom_dirs: ['/mnt/other'] }));
  c.answer = 'pick';
  await c.makeConsoleFolders();
  assert.equal(c.saved, undefined);
  assert.equal(c.scanned, undefined);
  assert.deepEqual(c.toasts, ['Console folders made in /mnt/picked.']);
});

test('the folders go where the player picks', async () => {
  const asked = [];
  const c = ctx((cmd, args) => { asked.push([cmd, args && args.dir]); return { failed: [], rom_dirs: ['/mnt/picked'] }; });
  c.answer = 'pick';
  await c.makeConsoleFolders();
  assert.deepEqual(asked, [['console_folders_make', '/mnt/picked']]);
});

test('the message names the place the core used, like a ROMs folder inside the one picked', async () => {
  const c = ctx(() => ({ dir: '/mnt/picked/ROMs', failed: [], rom_dirs: ['/mnt/other', '/mnt/picked/ROMs'] }));
  c.answer = 'pick';
  await c.makeConsoleFolders();
  assert.equal(c.toasts.at(-1), 'Console folders made in /mnt/picked/ROMs.');
});

test('the names window names consoles by the core when the catalog isn\'t loaded', async () => {
  const c = ctx(() => [{ console: 'x360', name: 'xbox 360', label: 'Xbox 360' }, { console: 'arcade', name: 'mame', label: null }]);
  await c.consoleFolderNames();
  assert.match(c.shown, /<b>Xbox 360<\/b> <span class="muted">xbox 360<\/span>/);
  assert.match(c.shown, /<b>Arcade<\/b> <span class="muted">mame<\/span>/);
});

test('folders that couldn\'t be made are named', async () => {
  const c = ctx(() => ({ failed: ['psx', 'ps2'], rom_dirs: ['/mnt/picked'] }));
  c.answer = 'pick';
  await c.makeConsoleFolders();
  assert.equal(c.toasts[0], 'Couldn\'t make psx, ps2 in /mnt/picked. The other console folders are there.');
});

test('closing the window makes no folders', async () => {
  const asked = [];
  const c = ctx((cmd) => { asked.push(cmd); });
  c.answer = null;
  await c.makeConsoleFolders();
  assert.deepEqual(asked, []);
});
