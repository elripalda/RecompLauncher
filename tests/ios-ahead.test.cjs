// On an iPhone or iPad the big-screen Big Picture fetches its covers before they come on the screen
// (ui/ios-ahead.js): a screen further down the page, and a screen further along the rows that are near.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../ui/ios-ahead.js'), 'utf8');

const cover = (row = null) => ({ tagName: 'IMG', loading: 'lazy', unpacked: 0, closest: () => row, decode() { this.unpacked += 1; return Promise.resolve(); } });
const waiting = (list) => list.filter((x) => x.loading === 'lazy');

function open(os = 'ios') {
  const watchers = [], timers = [];
  class IntersectionObserver {
    constructor(tell, { root, rootMargin }) { Object.assign(this, { tell, root, rootMargin, on: new Set() }); watchers.push(this); }
    observe(x) { this.on.add(x); }
    unobserve(x) { this.on.delete(x); }
    disconnect() { this.on.clear(); }
    comes(...list) { this.tell(list.filter((x) => this.on.has(x)).map((target) => ({ target, isIntersecting: true }))); }
  }
  const c = { window: { __RL_OS__: os }, IntersectionObserver, clearTimeout: (n) => { timers[n - 1] = null; }, setTimeout: (f, ms) => timers.push({ f, ms }) };
  vm.runInContext(code, vm.createContext(c));
  const row = { tagName: 'DIV' };
  const grid = [cover(), cover(), cover()], along = [cover(row), cover(row)];
  row.querySelectorAll = () => waiting(along);
  const page = { isConnected: true, querySelectorAll: (sel) => (sel === '.tv-rowview' ? [row] : waiting([...grid, ...along])) };
  const go = () => timers.splice(0).forEach((x) => x && x.f());
  return { ahead: c.window.iosAhead, watchers, timers, row, grid, along, page, go };
}

test('a cover is fetched and unpacked once it is within a screen and a half of the page', () => {
  const it = open();
  it.ahead(it.page);
  it.go();
  const [down] = it.watchers;
  assert.deepEqual([down.root, down.rootMargin], [it.page, '150% 0px']);
  down.comes(it.grid[0]);
  assert.deepEqual(it.grid.map((x) => x.loading), ['eager', 'lazy', 'lazy']);
  assert.equal(it.grid[0].unpacked, 1);
});

test('a row fetches its next screenful, and only once the row itself is near', () => {
  const it = open();
  it.ahead(it.page);
  it.go();
  const [down] = it.watchers;
  assert.ok(!down.on.has(it.along[0]), 'its covers aren\'t looked for down the page');
  down.comes(it.row);
  const along = it.watchers[1];
  assert.deepEqual([along.root, along.rootMargin], [it.row, '0px 100%']);
  along.comes(it.along[0]);
  assert.deepEqual(it.along.map((x) => x.loading), ['eager', 'lazy']);
});

test('a page still coming in fetches its own covers first', () => {
  const it = open();
  it.ahead(it.page, 700);
  assert.equal(it.timers[0].ms, 700);
  assert.equal(it.watchers.length, 0);
});

test('the next page takes over: nothing is fetched for the last one any more', () => {
  const it = open(), next = { ...it.page };
  it.ahead(it.page);
  it.go();
  it.ahead(next);
  it.go();
  assert.equal(it.watchers[0].on.size, 0);
  assert.equal(it.watchers[1].root, next);
});

test('a page that has gone by then is left alone', () => {
  const it = open();
  it.ahead(it.page, 700);
  it.page.isConnected = false;
  it.go();
  assert.equal(it.watchers.length, 0);
});

test('on every other system it does nothing', () => {
  for (const os of ['android', 'windows', 'macos', 'linux']) assert.equal(open(os).ahead, undefined);
});
