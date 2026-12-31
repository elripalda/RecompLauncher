// Easy Setup's copy box shows the file types the project's own file names for the copy. A
// recomplauncher.json whose copy is a named input taking an .apk must show .apk, never .iso.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const games = fs.readFileSync(path.join(__dirname, '../ui/games.js'), 'utf8');
const setupFileOf = games.match(/^const setupFileOf = .*$/m)[0];
const inputsBeforeInstall = games.match(/^function inputsBeforeInstall\([^]*?^}/m)[0];
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

// copyFormats and copyPickOpts for one game: `setup` is what game_setup says, `entry` its catalog entry.
function forGame({ setup = null, entry = {}, sup = {} } = {}) {
  const c = vm.createContext({
    S: { setup: setup ? { g: setup } : {}, sup, fileTypes: { consoles: { nes: ['nes'], n64: ['z64'] }, disc: ['iso', 'rvz', 'gdi'], archives: ['zip', '7z', 'rar'], madePlain: ['rvz'] } },
    byId: () => ({ id: 'g', ...entry }),
    t: (s) => s, tf: (s) => s, originName: (o) => o,
  });
  vm.runInContext(`${setupFileOf}; ${inputsBeforeInstall} ${line('extsFor')}; ${line('n64Exts')}; ${line('discShown')}; ${line('copyDrop')}; ${fn('inputCopyExts')} ${fn('copyFormats')} ${fn('copyPickOpts')}; this.copyFormats = copyFormats; this.copyPickOpts = copyPickOpts; this.copyDrop = copyDrop;`, c);
  return { formats: c.copyFormats('g'), picker: c.copyPickOpts('g'), drop: c.copyDrop(c.copyFormats('g')) };
}

// Slingshot Animals Recomp: no `game` block, a named input per game that takes an .apk. Installed,
// game_setup gives that input as the main one: kind "iso" (it takes a file) and its types.
const APK_SETUP = { kind: 'iso', needs: 'Your Angry Birds Classic APK: version 8.0.3 (build 8031), package com.rovio.angrybirds, with the armeabi-v7a library.', copy_extensions: ['apk'], inputs: [] };

test('an installed game whose copy is a named .apk input shows .apk, not .iso', () => {
  const { formats } = forGame({ setup: APK_SETUP });
  assert.deepEqual(Array.from(formats.exts), ['apk']);
  assert.equal(formats.type, 'file');
});

test('its picker offers .apk files and the archives one can be in, nothing else', () => {
  const { picker } = forGame({ setup: APK_SETUP });
  assert.equal(picker.filters.length, 1);
  assert.deepEqual(Array.from(picker.filters[0].extensions), ['apk', 'zip', '7z', 'rar']);
});

test('its drop area asks for a game file, not a disc image', () => {
  assert.equal(forGame({ setup: APK_SETUP }).drop, 'Drop your game file here');
});

test('before install the catalog\'s named input gives the same .apk', () => {
  const entry = { launcher: { inputs: [{ id: 'apk-classic', label: 'Your APK', formats: [{ type: 'file', extensions: ['apk'] }] }] } };
  assert.deepEqual(Array.from(forGame({ entry }).formats.exts), ['apk']);
});

test('before install the file for the build Install gets here gives the same .apk', () => {
  const file = { inputs: [{ id: 'apk-classic', label: 'Your APK', formats: [{ type: 'file', extensions: ['apk'] }] }] };
  assert.deepEqual(Array.from(forGame({ entry: { launcher: null }, sup: { g: { file } } }).formats.exts), ['apk']);
});

test('declared disc image types still read as a disc', () => {
  const { formats, drop } = forGame({ setup: { kind: 'iso', copy_extensions: ['ISO', '.rvz'], inputs: [] } });
  assert.deepEqual(Array.from(formats.exts), ['iso', 'rvz']);
  assert.equal(formats.type, 'disc');
  assert.equal(drop, 'Drop your disc image here');
});

test('a copy that is only a .gdi is asked for as a disc image', () => {
  assert.equal(forGame({ setup: { kind: 'iso', copy_extensions: ['gdi'], inputs: [] } }).drop, 'Drop your disc image here');
});

test('a `game` block, which names no types, is worked out as before (a disc image)', () => {
  const { formats } = forGame({ setup: { kind: 'iso', needs: 'Your disc image', copy_extensions: [], inputs: [] }, entry: { boot: { files: { what: 'Your disc' } } } });
  assert.deepEqual(Array.from(formats.exts), ['iso']);
  assert.equal(formats.type, 'disc');
});

test('declared types win over the console\'s own files', () => {
  const { formats } = forGame({ setup: { kind: 'iso', copy_extensions: ['zip'], inputs: [] }, entry: { origin: 'nes' } });
  assert.deepEqual(Array.from(formats.exts), ['zip']);
});
