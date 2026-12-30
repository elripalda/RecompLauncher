const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { withKeyboard } = require('./osk-context.cjs');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const start = tv.indexOf('  const STD = ');
const end = tv.indexOf('  // F11 switches', start);
assert.ok(start >= 0 && end > start, 'the controller fallback is present');

// The fallback starts once the core has said whether the window must leave controllers to it
// (`windowOff`, then `later`: its answer when asked again once the window listens), and follows what
// the core says after that (`say`). `plugged` false: no controller until `plug()`.
async function controller(settings = {}, windowOff = false, { os = 'linux', plugged = true, later = windowOff } = {}) {
  let time = 0;
  const timers = [], presses = [];
  const asked = { gamepads: 0, core: 0 };
  const gp = { index: 0, id: 'standard controller', axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  let here = plugged;
  const getGamepads = () => { asked.gamepads++; return here ? [gp] : []; };
  const listeners = {};
  const running = new Set();
  const context = vm.createContext({
    S: { settings, running }, TV: { on: true }, padsWindowOff: windowOff, padsSaid: null, padsAnswer: Promise.resolve(windowOff),
    android: () => os === 'android',
    invoke: async (name) => { assert.equal(name, 'pads_window_off'); asked.core++; return later; },
    T: { event: { listen: (name, fn) => { listeners[name] = fn; return Promise.resolve(() => {}); } } },
    window: { addEventListener: (name, fn) => { listeners['window:' + name] = fn; } },
    navigator: { getGamepads }, document: { hasFocus: () => true },
    performance: { now: () => time }, setTimeout: fn => timers.push(fn),
    pad: button => presses.push(button),
  });
  withKeyboard(context);
  vm.runInContext(tv.slice(start, end), context);
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  return {
    gp, settings, presses, asked, timers,
    gameStarts(id = 'game') { running.add(id); listeners.game({ payload: { id, state: 'running' } }); },
    comeBack() { listeners['window:focus'](); },
    tick(ms = 33) { time += ms; assert.ok(timers.length); timers.shift()(); },
    // The core: the window must leave controllers to it now (true) or may read them (false).
    say(off) { listeners['pads-window-off']({ payload: off }); },
    plug() { here = true; },
    unplug() { here = false; },
  };
}

test('disabled stick navigation ignores the fallback controller axes', async () => {
  const c = await controller({ pad_stick: false });
  c.gp.axes = [0.9, -0.9];
  c.tick();
  assert.deepEqual(c.presses, []);
});

test('the fallback D-pad still works with stick navigation disabled', async () => {
  const c = await controller({ pad_stick: false });
  c.gp.buttons[13].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['down']);
});

test('fallback stick navigation remains enabled by default', async () => {
  const c = await controller();
  c.gp.axes[0] = -0.9;
  c.tick();
  assert.deepEqual(c.presses, ['left']);
});

test('turning stick navigation off stops a held fallback direction from repeating', async () => {
  const c = await controller({ pad_stick: true });
  c.gp.axes[0] = 0.9;
  c.tick();
  assert.deepEqual(c.presses, ['right']);
  c.settings.pad_stick = false;
  c.tick(600);
  c.tick(600);
  assert.deepEqual(c.presses, ['right']);
});

test('on Windows the window never asks for gamepads while SDL reads controllers', async () => {
  const c = await controller({}, true);
  assert.equal(c.timers.length, 0);
  assert.equal(c.asked.gamepads, 0);
});

test('a game that starts leaves the fallback controller to the game', async () => {
  const c = await controller();
  c.gameStarts();
  c.gp.buttons[0].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, []);
});

test('switching back to the launcher during a game gives the fallback controller back', async () => {
  const c = await controller();
  c.gameStarts();
  c.comeBack();
  c.gp.buttons[0].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['a']);
});

test('outside Windows the window leaves controllers to SDL while it reads one', async () => {
  // A Switch Pro controller on a cable, read by SDL; the web view's own reading of it has LB and RB
  // going on and off by themselves.
  const c = await controller({}, true);
  assert.equal(c.timers.length, 0);
  assert.equal(c.asked.gamepads, 0);
  c.gp.buttons[4].pressed = true;
  c.say(true);
  assert.equal(c.timers.length, 0);
  assert.equal(c.asked.gamepads, 0);
  assert.deepEqual(c.presses, []);
});

test('the window stops reading as soon as SDL opens a controller', async () => {
  const c = await controller();
  c.gp.buttons[0].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['a']);
  c.say(true);
  c.gp.buttons[0].pressed = false;
  c.gp.buttons[5].pressed = true;
  const asked = c.asked.gamepads;
  c.tick();
  assert.deepEqual(c.presses, ['a']);
  assert.equal(c.asked.gamepads, asked);
  assert.equal(c.timers.length, 0, 'the timer stops');
});

test('the window reads again once SDL lets go of its last controller', async () => {
  const c = await controller({}, true);
  c.say(false);
  assert.ok(c.timers.length);
  c.gp.buttons[13].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['down']);
});

test('on Windows a window that read controllers while SDL was slow to start leaves them once SDL is up', async () => {
  const c = await controller({}, false, { os: 'windows' });
  c.gp.buttons[0].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['a']);
  c.say(true);
  const asked = c.asked.gamepads;
  c.tick();
  assert.equal(c.asked.gamepads, asked);
  assert.equal(c.timers.length, 0, 'the timer stops');
});

test('one timer, however often the core changes its mind', async () => {
  const c = await controller({}, true);
  c.say(false);
  c.say(true);
  c.say(false);
  assert.equal(c.timers.length, 1);
});

test('a controller SDL opened between the first answer and the window listening is left to SDL', async () => {
  const c = await controller({}, false, { later: true });
  assert.equal(c.asked.core, 1, 'asked again once listening');
  assert.equal(c.timers.length, 0);
  assert.equal(c.asked.gamepads, 0);
});

test('what the core says wins over a late second answer', async () => {
  // The core opens a controller and says so before the second answer comes back.
  let release;
  const c = await controller({}, false, { later: new Promise(r => { release = r; }) });
  c.say(true);
  release(false);
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  assert.equal(c.timers.length, 0);
  assert.equal(c.asked.gamepads, 0);
});

test('outside the launcher (no core to ask) the window reads controllers itself', async () => {
  const c = await controller({}, false, { later: Promise.reject(new Error('no core')) });
  c.gp.buttons[0].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['a']);
});

test('Menu held as SDL takes the controllers over isn\'t a hold when the window reads again', async () => {
  const c = await controller();
  c.gp.buttons[9].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['menu']);
  c.say(true);
  c.tick();
  // SDL lets go of its controller while Menu is still down here.
  c.say(false);
  c.tick(1000);
  c.tick(1000);
  assert.deepEqual(c.presses, ['menu']);
});

test('a button already down when the window reads again presses nothing until it is let go', async () => {
  const c = await controller();
  c.tick();
  c.say(true);
  c.tick();
  c.gp.buttons[0].pressed = true;
  c.say(false);
  c.tick();
  assert.deepEqual(c.presses, []);
  c.gp.buttons[0].pressed = false;
  c.tick();
  c.gp.buttons[0].pressed = true;
  c.tick();
  assert.deepEqual(c.presses, ['a']);
});

test('a direction held as SDL takes over doesn\'t go on repeating when the window reads again', async () => {
  const c = await controller();
  c.gp.buttons[13].pressed = true;
  c.tick();
  c.say(true);
  c.tick();
  c.say(false);
  c.tick(600);
  c.tick(600);
  assert.deepEqual(c.presses, ['down']);
});
