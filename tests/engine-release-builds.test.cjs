// A prepared engine game is built on this PC: no release file the store scanned, no other build to change to.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js');
const tv = read('tv.js');
const lineOf = (source, name) => source.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0].trim();

function canSwitch(game) {
  const c = vm.createContext({ S: { os: 'linux', settings: { proton: true }, library: { g: game } } });
  return vm.runInContext(`${lineOf(app, 'canSwitchSystem')} canSwitchSystem('g')`, c);
}

function bigPictureScan(a, g) {
  const c = vm.createContext({ a, g, itsFile: { tag: 'v1' }, scanInfo: () => ({}), scanTag: () => 'Not Scanned' });
  return vm.runInContext(`${lineOf(tv, 'ownBuild')} ${lineOf(tv, 'fileScan')} fileScan`, c);
}

test('Change Build is asked about for a downloaded game only', () => {
  assert.equal(canSwitch({ tag: 'v1' }), true);
  assert.equal(canSwitch({ tag: 'v1', engine_build: {} }), false);
});

test('Big Picture shows no store check on an installed engine game', () => {
  assert.equal(bigPictureScan({}, { tag: 'v1' }), 'Not Scanned');
  assert.equal(bigPictureScan({}, { tag: 'v1', engine_build: {} }), '');
});

test('Big Picture shows no store check on an engine game before it is installed', () => {
  assert.equal(bigPictureScan({ engine: 'example' }, undefined), '');
});
