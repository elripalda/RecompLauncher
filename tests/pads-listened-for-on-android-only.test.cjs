// The page listens for controllers coming and going only on Android and on an iPhone or iPad. On a
// PC the core reads them, and listening would start the web view's own reading: on Windows that
// switched off an Xbox controller reconnecting through the Xbox Wireless Adapter (#1036).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];

// The events listenForPads asks to hear, on a page the launcher says runs on `os`.
function listenedFor(os) {
  const heard = [];
  const c = vm.createContext({ addEventListener: (type) => heard.push(type) });
  c.window = c;
  if (os) c.__RL_OS__ = os;
  vm.runInContext(fn(tv, 'listenForPads', '  '), c);
  c.listenForPads();
  return heard;
}

test('On Windows the page never listens for controllers', () => {
  assert.deepEqual(listenedFor('windows'), []);
});

test('On Linux the page never listens for controllers', () => {
  assert.deepEqual(listenedFor('linux'), []);
});

test('On a Mac the page never listens for controllers', () => {
  assert.deepEqual(listenedFor('macos'), []);
});

test('A page opened outside the launcher never listens for controllers', () => {
  assert.deepEqual(listenedFor(undefined), []);
});

test('On Android the page listens for a controller coming and going', () => {
  assert.deepEqual(listenedFor('android'), ['gamepadconnected', 'gamepaddisconnected']);
});

test('On an iPhone or iPad the page listens for a controller coming and going', () => {
  assert.deepEqual(listenedFor('ios'), ['gamepadconnected', 'gamepaddisconnected']);
});

// The page with a controller's Big Picture up, as its last controller goes. -> what happened, and
// the timers left to run.
function lastPadGone(os, { hidden = false, back = false } = {}) {
  const heard = {}, did = [], timers = [];
  let pads = 0;
  const c = vm.createContext({
    addEventListener: (type, f) => { heard[type] = f; },
    setTimeout: (f, ms) => timers.push([f, ms]),
    document: { hidden },
    PAD_GONE_MS: 1500,
    TV: { on: true },
    ios: () => os === 'ios', mobile: () => true,
    padHere: () => pads > 0,
    phoneBp: () => null,
    leave: () => did.push('leave'),
  });
  c.window = c;
  c.__RL_OS__ = os;
  vm.runInContext(fn(tv, 'listenForPads', '  '), c);
  c.listenForPads();
  heard.gamepaddisconnected();
  if (back) pads = 1;
  return { did, timers };
}

test('On Android the last controller going leaves Big Picture at once', () => {
  const { did, timers } = lastPadGone('android');
  assert.deepEqual(did, ['leave']);
  assert.equal(timers.length, 0);
});

test('On an iPhone it leaves a moment later, if the controller is still gone and the launcher is in front', () => {
  const { did, timers } = lastPadGone('ios');
  assert.deepEqual(did, []);
  assert.equal(timers.length, 1);
  assert.equal(timers[0][1], 1500);
  timers[0][0]();
  assert.deepEqual(did, ['leave']);
});

test('On an iPhone a controller that is back a moment later keeps Big Picture up', () => {
  const { did, timers } = lastPadGone('ios', { back: true });
  timers[0][0]();
  assert.deepEqual(did, []);
});

test('On an iPhone a controller that went while the launcher was at the back keeps Big Picture up', () => {
  const { did, timers } = lastPadGone('ios', { hidden: true });
  timers[0][0]();
  assert.deepEqual(did, []);
});
