// The updates that are ready: one function gives them to the side bar, the Downloads pages, Big
// Picture and the phone, so every number is the same.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), phone = read('phone.js');
const appFn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const phoneFn = (name) => phone.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

// A pack of three games as the page keeps it: its own record, and one for each of its games.
const PACK = { pack: { id: 'pack' }, 'pack--a': { id: 'pack--a', _sub: true }, 'pack--b': { id: 'pack--b', _sub: true }, 'pack--c': { id: 'pack--c', _sub: true } };

function page(more = {}) {
  const c = vm.createContext({
    S: { library: PACK, updates: { pack: 'v2' }, jobs: {}, paused: {}, running: new Set(), uninstalling: new Set(), ...more },
    parentId: (id) => id.split('--')[0], appOf: (id) => ({ id }),
  });
  c.stateOf = (a) => (c.S.updates[c.parentId(a.id)] ? 'update' : 'installed');
  vm.runInContext([...['settingUp', 'readyUpdates', 'updatesForAll'].map(appFn), phoneFn('updatesList')].join('\n'), c);
  return c;
}

test('one update of a pack is one update on the phone', () => {
  assert.deepEqual([...page().updatesList()].map((a) => a.id), ['pack']);
});

test('a paused update is not counted as ready', () => {
  assert.deepEqual([...page({ paused: { pack: {} } }).readyUpdates()], []);
});

test('the side bar counts the updates that are ready', () => {
  assert.match(app, /const nu = readyUpdates\(\)\.length;/);
});
