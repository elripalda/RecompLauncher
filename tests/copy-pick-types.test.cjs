const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const games = fs.readFileSync(path.join(__dirname, '../ui/games.js'), 'utf8');
const setupFileOf = games.match(/^const setupFileOf = .*$/m)[0];
const inputsBeforeInstall = games.match(/^function inputsBeforeInstall\([^]*?^}/m)[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
// What the core sends of its table (file_types.rs).
const FILE_TYPES = {
  consoles: { nes: ['nes', 'zip', '7z', 'rar'], n64: ['z64', 'n64', 'v64', 'zip', '7z', 'rar'] },
  disc: ['iso', 'cue', 'bin', 'gdi', 'rvz', 'wia', 'gcz', 'ciso', 'chd', 'cso', 'wua'],
  archives: ['zip', '7z', 'rar'],
  madePlain: ['chd', 'cso', 'rvz', 'wia', 'gcz', 'ciso'],
};
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// The copy picker for one game: `setup` is its installed setup, `entry` its catalog entry.
function pickerFor({ setup = null, entry = {} } = {}) {
  const c = vm.createContext({
    S: { setup: setup ? { g: setup } : {}, fileTypes: FILE_TYPES },
    byId: () => ({ id: 'g', ...entry }),
    t: (s) => s,
    originName: (o) => o, tf: (s) => s,
  });
  vm.runInContext([setupFileOf, inputsBeforeInstall, line('extsFor'), line('n64Exts'), fn('inputCopyExts'), fn('copyPickOpts')].join('\n'), c);
  return c.copyPickOpts('g');
}

const shown = (opts) => Array.from(opts.filters[0].extensions);
// Setup unpacks these for any copy that isn't an archive itself.
const ARCHIVES = FILE_TYPES.archives;
// Setup offers to make a plain .iso of these.
const COMPRESSED = FILE_TYPES.madePlain;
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
  assert.deepEqual(shown(pickerFor(typed('iso', 'rvz', 'zip'))), ['iso', 'rvz', 'zip', '7z', 'rar', 'chd', 'cso', 'wia', 'gcz', 'ciso']);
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
  const opts = pickerFor({ entry: { origin: 'nes' } });
  assert.deepEqual(shown(opts), ['nes', ...ARCHIVES]);
});

test('Disc images shows every disc type and archive the launcher knows', () => {
  const opts = pickerFor({ setup: { needs: 'Your disc image (.gdi) of the game', inputs: [] } });
  assert.deepEqual(shown(opts), [...FILE_TYPES.disc, ...ARCHIVES]);
});

test('N64 ROMs shows a ROM in any archive', () => {
  const opts = pickerFor({ setup: { needs: 'Your N64 ROM', inputs: [] }, entry: { origin: 'n64' } });
  assert.equal(opts.filters[0].name, 'N64 ROMs');
  assert.deepEqual(shown(opts), ['z64', 'n64', 'v64', ...ARCHIVES]);
});

// Two games in one recomp, each with a copy of its own, and a file both ask for.
const PACK = {
  games: [{ id: 'red', inputs: ['gb'] }, { id: 'firered', inputs: ['gba'] }],
  inputs: [
    { id: 'gb', formats: [{ type: 'file', extensions: ['gb'] }] },
    { id: 'gba', formats: [{ type: 'file', extensions: ['gba'] }] },
    { id: 'both', formats: [{ type: 'file', extensions: ['dat'] }] },
  ],
};

test('before install one game of several shows its own types, not the others\'', () => {
  const opts = pickerFor({ entry: { launcher: PACK, sub: 'firered' } });
  assert.deepEqual(shown(opts), ['gba', 'dat', ...ARCHIVES]);
});
