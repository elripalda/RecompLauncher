const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const start = tv.indexOf('  // Android tells the page about a controller');
const end = tv.indexOf('  // Keep the pages current', start);
assert.ok(start >= 0 && end > start, 'the controller connection listeners are present');

// The controller events the window listens for, once the core has said whether the window must
// leave controllers to it (`windowOff`: true on Windows while SDL reads them).
async function listened(windowOff) {
  const types = [];
  const context = vm.createContext({ padsAnswer: Promise.resolve(windowOff), addEventListener: (type) => types.push(type) });
  vm.runInContext(tv.slice(start, end), context);
  await new Promise(setImmediate);
  return types.filter((t) => t.startsWith('gamepad'));
}

test('a window that leaves controllers to the core does not listen for them either', async () => {
  // Listening for gamepadconnected starts WebView2's own controller reading, as asking for them does.
  assert.deepEqual(await listened(true), []);
});

test('a window that reads controllers itself hears them come and go', async () => {
  assert.deepEqual(await listened(false), ['gamepadconnected', 'gamepaddisconnected']);
});
