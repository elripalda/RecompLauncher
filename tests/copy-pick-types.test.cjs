const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const games = fs.readFileSync(path.join(__dirname, '../ui/games.js'), 'utf8');
const setupFileOf = games.match(/^const setupFileOf = .*$/m)[0];
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// The copy picker for one game: `setup` is its installed setup, `entry` its catalog entry.
function pickerFor({ setup = null, entry = {} } = {}) {
  const c = vm.createContext({
    S: { setup: setup ? { g: setup } : {} },
    byId: () => ({ id: 'g', ...entry }),
    t: (s) => s,
    // A console with files of its own: used only when the project's file names no types.
    extsFor: (origin) => (origin === 'NES' ? ['nes'] : null),
    originName: (o) => o, tf: (s) => s, ROM_EXTS: { n64: [], disc: [] },
  });
  vm.runInContext(setupFileOf + app.match(/^const SAYS_DISC = .*$/m)[0] + fn('inputCopyExts') + fn('copyPickOpts'), c);
  return c.copyPickOpts('g');
}

const shown = (opts) => Array.from(opts.filters[0].extensions);
// Setup unpacks these for any copy that isn't an archive itself.
const ARCHIVES = ['zip', '7z', 'rar'];
// Setup offers to make a plain .iso of these.
const COMPRESSED = ['rvz', 'wia', 'gcz', 'wbfs', 'chd', 'cso', 'zso'];
const typed = (...copy_extensions) => ({ setup: { kind: 'iso', copy_extensions, inputs: [] } });

const JAR_INPUT = { id: 'jar', label: 'Your copy', role: 'game', formats: [{ type: 'file', extensions: ['jar'] }] };

test('the catalog manifest\'s named input types the copy picker before install', () => {
  const opts = pickerFor({ entry: { launcher: { inputs: [JAR_INPUT] } } });
  assert.deepEqual(shown(opts), ['jar', ...ARCHIVES]);
});

test('an installed game\'s setup rows type the copy picker', () => {
  const opts = pickerFor({ setup: { inputs: [{ id: 'jar', role: 'game', active: true, extensions: ['jar'] }] } });
  assert.deepEqual(shown(opts), ['jar', ...ARCHIVES]);
});

test('with declared types the copy picker has no All files', () => {
  const opts = pickerFor({ entry: { launcher: { inputs: [JAR_INPUT] } } });
  assert.equal(opts.filters.length, 1);
});

test('a ROM in an archive shows for a game that names its ROM types', () => {
  assert.deepEqual(shown(pickerFor(typed('z64', 'n64', 'v64'))), ['z64', 'n64', 'v64', ...ARCHIVES]);
});

test('a compressed disc image shows for a game that takes an .iso', () => {
  assert.deepEqual(shown(pickerFor(typed('iso'))), ['iso', ...ARCHIVES, ...COMPRESSED]);
});

test('a CD in a .chd shows for a game that takes a .cue', () => {
  assert.deepEqual(shown(pickerFor(typed('cue', 'bin'))), ['cue', 'bin', ...ARCHIVES, 'chd']);
});

test('compressed disc images stay hidden for a copy that isn\'t a disc image', () => {
  const exts = shown(pickerFor(typed('z64')));
  for (const e of COMPRESSED) assert.ok(!exts.includes(e), e);
});

test('a game that takes only archives gets no other kind of archive', () => {
  assert.deepEqual(shown(pickerFor(typed('zip'))), ['zip']);
});

test('a type the project names itself is listed once', () => {
  assert.deepEqual(shown(pickerFor(typed('iso', 'rvz', 'zip'))), ['iso', 'rvz', 'zip', '7z', 'rar', 'wia', 'gcz', 'wbfs', 'chd', 'cso', 'zso']);
});

test('a game block\'s copy is not typed by a named input of role game (installed)', () => {
  const setup = { kind: 'iso', inputs: [{ id: 'second', role: 'game', active: true, file: true, extensions: ['bin'] }] };
  assert.deepEqual(Array.from(pickerFor({ setup }).filters[0].extensions), ['*']);
});

test('a game block\'s copy is not typed by a named input of role game (catalog)', () => {
  const opts = pickerFor({ entry: { launcher: { game: { kind: 'iso' }, inputs: [JAR_INPUT] } } });
  assert.deepEqual(Array.from(opts.filters[0].extensions), ['*']);
});

test('a copy input that takes any file leaves the picker open to any file', () => {
  const inputs = [
    { id: 'jar', role: 'game', active: true, file: true, extensions: ['jar'] },
    { id: 'data', role: 'disc', active: true, file: true, extensions: [] },
  ];
  assert.deepEqual(Array.from(pickerFor({ setup: { inputs } }).filters[0].extensions), ['*']);
});

test('keys and other games\' inputs do not type the copy picker', () => {
  const inputs = [
    { id: 'keys', role: 'key', active: true, file: true, extensions: ['keys'] },
    { id: 'common', role: 'key', shared: 'wiiu.common-key', active: true, file: true, extensions: [] },
    { id: 'other', role: 'game', active: false, extensions: ['iso'] },
    { id: 'jar', role: 'game', active: true, extensions: ['.JAR'] },
  ];
  assert.deepEqual(shown(pickerFor({ setup: { inputs } })), ['jar', ...ARCHIVES]);
});

test('an optional disc input does not type the copy picker', () => {
  const inputs = [
    { id: 'jar', role: 'game', active: true, extensions: ['jar'] },
    { id: 'bonus', role: 'disc', optional: true, active: true, extensions: ['iso'] },
  ];
  assert.deepEqual(shown(pickerFor({ setup: { inputs } })), ['jar', ...ARCHIVES]);
});

test('without declared types the console\'s own files are used as before', () => {
  const opts = pickerFor({ entry: { origin: 'NES' } });
  assert.deepEqual(Array.from(opts.filters[0].extensions), ['nes']);
});

test('a console whose ROMs can come in a zip takes them in a 7z too', () => {
  const table = app.match(/^const SYSTEM_EXTS = \[[^]*?^\];/m)[0];
  const c = vm.createContext({});
  vm.runInContext(`${table}; this.lists = SYSTEM_EXTS.map(([, exts]) => exts);`, c);
  const zipped = c.lists.filter((exts) => exts.includes('zip'));
  assert.ok(zipped.length > 1);
  for (const exts of zipped) assert.ok(exts.includes('7z'), exts.join(','));
});

test('a console whose ROMs can come in a zip takes them in a rar too, and its tags show it', () => {
  const table = app.match(/^const SYSTEM_EXTS = \[[^]*?^\];/m)[0];
  const tags = app.match(/^const fmtTags = .*$/m)[0];
  const c = vm.createContext({ esc: (s) => s });
  vm.runInContext(`${table}; ${tags}; this.rows = SYSTEM_EXTS.map(([re, exts]) => [re.source, exts, fmtTags(exts)]);`, c);
  // Arcade sets are read packed, as .zip or .7z, by the emulator itself: a .rar set isn't one.
  const zipped = c.rows.filter(([re, exts]) => exts.includes('zip') && !re.includes('arcade'));
  assert.ok(zipped.length > 1);
  for (const [, exts, html] of zipped) {
    assert.ok(exts.includes('rar'), exts.join(','));
    assert.ok(html.includes('<span class="fmt">.rar</span>'), html);
  }
});
