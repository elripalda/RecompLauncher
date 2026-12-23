// iPhone and iPad: the launcher's record says how the big-screen Big Picture keeps up, and how warm
// the device is (ui/ios-pace.js runs here, on a clock the test moves).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../ui/ios-pace.js'), 'utf8');
const tick = () => new Promise((ok) => setImmediate(ok));

function device(os, heat = { heat: 'warm', low: false, screen: 120 }) {
  const notes = [], frames = [], hidden = [];
  const clock = { now: 1000 };
  const invoke = async (cmd, args) => {
    if (cmd === 'ui_note') { notes.push(args.text); return null; }
    return heat;
  };
  const c = vm.createContext({
    window: { __RL_OS__: os, __TAURI__: { core: { invoke } } },
    document: { hidden: false, addEventListener: (_, f) => hidden.push(f) },
    performance: { now: () => clock.now }, requestAnimationFrame: (f) => frames.push(f),
    setTimeout: () => 0, clearTimeout() {},
  });
  vm.runInContext(code, c);
  const frame = (ms) => { clock.now += ms; for (const f of frames.splice(0)) f(); };
  // A page change ready after `ready` ms, with one frame that took `still` ms.
  const change = (ready, still, page = 'game') => {
    const began = clock.now, p = c.window.iosPace(page, began);
    frame(still);
    while (clock.now - began < ready) frame(Math.min(10, ready - (clock.now - began)));
    p.in();
    frame(10);
    p.end();
  };
  const leave = () => { c.document.hidden = true; hidden.forEach((f) => f()); };
  return { window: c.window, notes, change, leave, frame };
}

test('ten page changes make one line, with the usual time, the longest and the heat', async () => {
  const d = device('ios');
  for (let i = 0; i < 9; i++) d.change(100 + i, 20);
  await tick();
  assert.deepEqual(d.notes, []);
  d.change(300, 60);
  await tick();
  assert.deepEqual(d.notes, ['Big Picture: 10 page changes in 1 min, ready in 105 ms (longest 300), standing still 20 ms at most (longest 60), 100 pictures a second on a screen that does 120, heat: warm']);
});

test('a page change that took long says so by itself', () => {
  const d = device('ios');
  d.change(900, 400, 'discover');
  assert.equal(d.notes.length, 1);
  assert.match(d.notes[0], /^Big Picture: discover was ready in 900 ms and stood still for 400 ms$/);
});

test('leaving the launcher writes what there is so far, once', async () => {
  const d = device('ios', { heat: 'hot', low: true });
  d.change(120, 20);
  d.leave();
  d.leave();
  await tick();
  assert.equal(d.notes.length, 1);
  assert.match(d.notes[0], /^Big Picture: 1 page changes .*heat: hot, Low Power Mode$/);
});

test('a page another one took the place of isn\'t counted', async () => {
  const d = device('ios');
  d.window.iosPace('game', 1000);
  d.leave();
  await tick();
  assert.deepEqual(d.notes, []);
});

test('other systems have none of it', () => {
  assert.equal(device('android').window.iosPace, undefined);
  assert.equal(device('windows').window.iosPace, undefined);
});
