// Android: a controller's D-pad arrives as a controller button and again as an arrow key. Each
// press counts once, whichever arrives first; a held key's repeats are left to the controller reading.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const block = tv.slice(tv.indexOf('  const DIRS = '), tv.indexOf('  window.padKeyTwin = keyTwin;'));

function ctx(os, pads = true) {
  let now = 1000;
  const c = vm.createContext({ S: { os }, padHere: () => pads, performance: { now: () => now } });
  c.android = () => c.S.os === 'android';
  vm.runInContext(block + 'this.padTwin = padTwin; this.keyTwin = keyTwin;', c);
  c.wait = (ms) => { now += ms; };
  return c;
}
const key = (k, repeat = false) => ({ key: k, repeat });

test('A D-pad press that arrives as a button, then as an arrow key, counts once', () => {
  const c = ctx('android');
  assert.equal(c.padTwin('right', 'pad'), false);
  c.wait(20);
  assert.equal(c.keyTwin(key('ArrowRight'), 'right'), true);
});

test('The key first and the button after counts once too', () => {
  const c = ctx('android');
  assert.equal(c.keyTwin(key('ArrowDown'), 'down'), false);
  c.wait(30);
  assert.equal(c.padTwin('down', 'pad'), true);
});

test('Two real presses a moment apart both count', () => {
  const c = ctx('android');
  assert.equal(c.padTwin('right', 'pad'), false);
  c.wait(20);
  assert.equal(c.keyTwin(key('ArrowRight'), 'right'), true);
  c.wait(200);
  assert.equal(c.padTwin('right', 'pad'), false);
  c.wait(15);
  assert.equal(c.keyTwin(key('ArrowRight'), 'right'), true);
});

test('A held arrow key repeats nothing while a controller is read', () => {
  const c = ctx('android');
  assert.equal(c.keyTwin(key('ArrowLeft', true), 'left'), true);
});

test('Without a controller, a keyboard\'s arrows and their repeats work as before', () => {
  const c = ctx('android', false);
  assert.equal(c.keyTwin(key('ArrowLeft'), 'left'), false);
  assert.equal(c.keyTwin(key('ArrowLeft', true), 'left'), false);
});

test('On a PC nothing changes', () => {
  const c = ctx('windows');
  assert.equal(c.padTwin('right', 'pad'), false);
  assert.equal(c.keyTwin(key('ArrowRight'), 'right'), false);
  assert.equal(c.padTwin('a', 'pad'), false);
});
