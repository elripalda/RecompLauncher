// Big Picture on a phone or tablet: a refresh of the page that's up (the list, a download, the app
// coming back) waits while a new page is still coming in, instead of cutting its way in short and
// taking the page under it away at once. On a PC it draws at once, as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];

// draw() as far as building the page: VIEWS.home throws 'drew', so a draw that goes ahead shows.
function sandbox(droid) {
  let now = 1000;
  const timers = [];
  const c = vm.createContext({
    TV: { on: true, booting: false, flying: false, view: 'home', enter: null },
    LAZY: new Map(),
    expandLib: () => {},
    focused: () => null,
    android: () => droid,
    calm: () => false,
    VIEWS: { home: () => { throw new Error('drew'); } },
    pageHome: () => { throw new Error('drew'); },
    performance: { now: () => now },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: () => {},
  });
  vm.runInContext(fn(tv, 'draw', '  '), c);
  return { c, timers, later: (ms) => { now += ms; } };
}

test('on a phone, a refresh while a new page comes in waits until it is in', () => {
  const { c, timers, later } = sandbox(true);
  c.TV.inUntil = 1600;
  c.draw(true);
  assert.equal(timers.length, 1);
  assert.ok(timers[0].ms >= 600);
  later(700);
  assert.throws(() => c.draw(true), /drew/);
});

test('on a phone, a new page sets how long it takes to come in', () => {
  const { c } = sandbox(true);
  assert.throws(() => c.draw(), /drew/);
  assert.equal(c.TV.inUntil, 1600);
});

test('on a PC a refresh draws at once', () => {
  const { c, timers } = sandbox(false);
  c.TV.inUntil = 1600;
  assert.throws(() => c.draw(true), /drew/);
  assert.equal(timers.length, 0);
});
