// The page listens for controllers coming and going only on Android. On a PC the core reads them,
// and listening would start the web view's own reading: on Windows that switched off an Xbox
// controller reconnecting through the Xbox Wireless Adapter (#1036).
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
