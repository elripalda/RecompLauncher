const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { withKeyboard } = require('./osk-context.cjs');

// Issue #1177: holding Start for 3 seconds turns an 8BitDo controller off. Holding Menu switches
// between the desktop view and Big Picture mode as it's let go (after a second or two), not while
// it's held. This is the window's own controller reading (the fallback); the core's is
// pads::MenuHold.
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const start = tv.indexOf('  const STD = ');
const end = tv.indexOf('  // F11 switches', start);
assert.ok(start >= 0 && end > start, 'the controller fallback is present');

const MENU = 9;

async function controller() {
  let time = 0, focused = true, here = true;
  const timers = [], presses = [];
  const gp = { index: 0, id: 'standard controller', axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  const listeners = {};
  const context = vm.createContext({
    S: { settings: {}, running: new Set() }, TV: { on: true }, android: () => false,
    nativeSeen: false, padsWindowOff: false, padsSaid: null, padsAnswer: Promise.resolve(false),
    invoke: async () => false,
    T: { event: { listen: (name, fn) => { listeners[name] = fn; return Promise.resolve(() => {}); } } },
    window: { addEventListener: (name, fn) => { listeners['window:' + name] = fn; } },
    navigator: { getGamepads: () => (here ? [gp] : [null]) }, document: { hasFocus: () => focused },
    performance: { now: () => time }, setTimeout: fn => timers.push(fn),
    pad: button => presses.push(button),
  });
  withKeyboard(context);
  vm.runInContext(tv.slice(start, end), context);
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  return {
    presses,
    tick(ms = 33) { time += ms; assert.equal(timers.length, 1); timers.shift()(); },
    hold() { gp.buttons[MENU].pressed = true; },
    letGo() { gp.buttons[MENU].pressed = false; },
    off() { here = false; },
    on() { here = true; },
    focus(on) { focused = on; },
  };
}

test('holding Menu a second switches the view as it is let go, not while it is held', async () => {
  const c = await controller();
  c.hold();
  c.tick();
  c.tick(1000);
  c.tick(500);
  assert.deepEqual(c.presses, ['menu']);
  c.letGo();
  c.tick();
  assert.deepEqual(c.presses, ['menu', 'menu-hold']);
});

test('a tap on Menu switches nothing', async () => {
  const c = await controller();
  c.hold();
  c.tick();
  c.letGo();
  c.tick(300);
  assert.deepEqual(c.presses, ['menu']);
});

test('holding Start for 3 seconds to turn the controller off switches nothing', async () => {
  const c = await controller();
  c.hold();
  c.tick();
  for (let i = 0; i < 3; i++) c.tick(1000);
  // It's gone, and later comes back with nothing held.
  c.off();
  c.tick();
  c.tick(5000);
  c.letGo();
  c.on();
  c.tick();
  assert.deepEqual(c.presses, ['menu']);
});

test('a controller that lets go of Start as it turns off switches nothing', async () => {
  const c = await controller();
  c.hold();
  c.tick();
  c.tick(3000);
  c.letGo();
  c.tick();
  assert.deepEqual(c.presses, ['menu']);
});

test('a hold the window lost focus during switches nothing', async () => {
  const c = await controller();
  c.hold();
  c.tick();
  c.focus(false);
  c.tick(500);
  c.letGo();
  c.tick(500);
  c.focus(true);
  c.tick();
  assert.deepEqual(c.presses, ['menu']);
});

test('a Menu that went down while the window wasn\'t reading isn\'t timed as a hold', async () => {
  const c = await controller();
  c.tick();
  c.focus(false);
  c.tick(500);
  c.hold();
  c.tick(500);
  // Back to the window with Menu still down (on its way to turning the controller off).
  c.focus(true);
  c.tick();
  c.tick(1000);
  c.letGo();
  c.tick();
  assert.ok(!c.presses.includes('menu-hold'), c.presses.join());
});

test('after that, a whole hold the window sees switches the view again', async () => {
  const c = await controller();
  c.tick();
  c.focus(false);
  c.hold();
  c.tick(500);
  c.focus(true);
  c.tick();
  c.letGo();
  c.tick();
  c.hold();
  c.tick();
  c.tick(1000);
  c.letGo();
  c.tick();
  assert.equal(c.presses.filter((p) => p === 'menu-hold').length, 1);
});

test('a controller gone and back during a press switches nothing as Menu is let go', async () => {
  const c = await controller();
  c.hold();
  c.tick();
  c.tick(500);
  c.off();
  c.tick(200);
  // Back in the same place in the list, with Menu up.
  c.letGo();
  c.on();
  c.tick(500);
  assert.deepEqual(c.presses, ['menu']);
});
