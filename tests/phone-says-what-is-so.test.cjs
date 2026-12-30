// The phone layout's labels and lists: the version a game has, what the banner's button says while a
// game downloads, new versions in Just Added, and what a check for updates answers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), phone = read('phone.js');
const line = (src, start) => src.split('\n').find((l) => l.trim().startsWith(start));
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];

function phoneWith(library, extra = {}) {
  const c = vm.createContext({ S: { library, jobs: {} }, t: (s) => s, esc: String, ic: () => '', sizeOf: () => '20 MB', ...extra });
  vm.runInContext([line(app, 'const verText ='), line(phone, 'const versionOf ='), line(phone, 'const comingWord ='), fn(phone, 'heroWord', '  ')].join('\n'), c);
  return c;
}

test('an installed game shows the version it has, not the newest one', () => {
  const c = phoneWith({ banjo: { version: '1.0', tag: 'v1.0' } });
  assert.equal(vm.runInContext("versionOf({ id: 'banjo', version: '1.2' })", c), 'v1.0');
});

test('a game that is not installed shows the version Install gets', () => {
  assert.equal(vm.runInContext("versionOf({ id: 'banjo', version: '1.2' })", phoneWith({})), 'v1.2');
});

const heroOf = (state, library = {}) => vm.runInContext("heroWord({ id: 'banjo' })", phoneWith(library, { stateOf: () => state }));

test('the banner says Downloading for a game on its way', () => {
  assert.equal(heroOf('busy'), 'Downloading');
});

test('the banner says Updating for an installed game on its way', () => {
  assert.equal(heroOf('busy', { banjo: {} }), 'Updating');
});

test('the banner says Paused for a stopped download', () => {
  assert.equal(heroOf('paused'), 'Paused');
});

test('the banner still says Get for a game to install', () => {
  assert.equal(heroOf('get'), 'Get · 20 MB');
});

test('Just Added lists a game by its new version', () => {
  const old = { id: 'old', title: 'kart', added: '2025-01-01' }, fresh = { id: 'fresh', title: 'kart', added: '2026-12-01' }, other = { id: 'other', added: '2026-06-01' };
  const all = [old, fresh, other];
  const c = vm.createContext({
    S: { library: {}, settings: {} }, ui: () => ({}), index: () => c.idx, idx: {}, hiddenSet: () => c.idx, visible: () => all, forOS: () => true, byId: () => null,
    verGroup: (a) => (a.title ? { id: 'kart', pick: 'old', list: [old, fresh] } : null),
  });
  const pools = phone.slice(phone.indexOf('  let poolMemo = null;'), phone.indexOf('  // ---------- PC Discovery'));
  vm.runInContext([fn(app, 'leadOf'), fn(app, 'oneEach'), line(app, 'const byNew ='), pools, line(phone, 'const addedRow =')].join('\n'), c);
  assert.equal(vm.runInContext("addedRow().map((a) => a.id).join()", c), 'fresh,other');
});

function answerTo(ok, off = false) {
  const said = [];
  const c = vm.createContext({ t: (s) => s, toast: (s) => said.push(s), offNow: () => off });
  vm.runInContext(fn(app, 'noUpdatesSaid'), c);
  c.noUpdatesSaid(ok);
  return said;
}

test('a check that failed never says everything is up to date', () => {
  assert.deepEqual(answerTo(false), []);
});

test('a check overtaken by a newer one says nothing', () => {
  assert.deepEqual(answerTo('stale'), []);
});

test('a check that found nothing says so', () => {
  assert.deepEqual(answerTo(true), ['Everything is up to date.']);
});

test('the phone asks the same function as the desktop', () => {
  assert.match(phone, /else noUpdatesSaid\(ok\);/);
});
