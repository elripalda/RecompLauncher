// Big Picture's Cover Flow motion (Settings, Cover Flow Motion): how the row moves to the game you
// go to. Spring (the default) overshoots a touch and settles; Snap is fast with no overshoot; Ease
// takes the same eased time for one game. Runs tv.js's own flowTick frame by frame at 60 fps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';

// One press: the row at 0 heads for game 1 (or wherever `to` says). Returns where it was each frame.
function run(tv_motion, { to = 1, frames = 120, then } = {}) {
  let queued = null;
  const c = vm.createContext({
    S: { settings: { ui: { tv_motion } } },
    requestAnimationFrame: (f) => { queued = f; return 1; },
    cancelAnimationFrame: () => { queued = null; },
  });
  vm.runInContext(line('const FLOW =') + line('const flowMotion =') + line('const flowStop =') + 'function flowPaint() { return true; }\n' + fn('flowTick'), c);
  const F = vm.runInContext('FLOW', c);
  F.target = to;
  F.raf = 1;
  queued = c.flowTick;
  const at = [];
  for (let i = 0; i < frames && queued; i++) {
    const f = queued; queued = null;
    f(1000 + i * (1000 / 60));
    at.push(F.pos);
    if (then && then.frame === i) { F.target = then.to; }
  }
  return { at, F, done: !queued };
}
const firstNear = (at, to, tol) => at.findIndex((p) => Math.abs(p - to) < tol);

test('Spring is the default, and an unknown value is Spring too', () => {
  for (const v of [undefined, '', 'glide', 'bounce']) assert.deepEqual(run(v).at, run('').at);
});

test('Spring overshoots a touch, settles on the game, and stops', () => {
  const { at, F, done } = run('');
  const peak = Math.max(...at);
  assert.ok(peak > 1.02 && peak < 1.2, `overshoot ${peak}`);
  assert.equal(F.pos, 1);
  assert.ok(done, 'stops asking for frames');
  assert.ok(at.length < 75, `settles in about a second (${at.length} frames)`);
});

test('Snap gets there fast, with no overshoot', () => {
  const { at, done } = run('snap');
  assert.ok(Math.max(...at) <= 1);
  assert.ok(firstNear(at, 1, 0.05) <= 8, 'within 5% in about 130 ms');
  assert.ok(done);
});

test('Ease takes about a third of a second for one game, never overshooting or going back', () => {
  const { at, done } = run('ease');
  for (let i = 1; i < at.length; i++) assert.ok(at[i] >= at[i - 1] && at[i] <= 1);
  const end = at.findIndex((p) => p === 1);
  assert.ok(end >= 16 && end <= 22, `${end} frames`);
  assert.ok(done);
  // Further games take longer, but not in proportion.
  const far = run('ease', { to: 4 }).at.findIndex((p) => p === 4);
  assert.ok(far > end && far < end * 2.5, `${far} frames for four games`);
});

test('a new press part way through carries on from where the row is, without a jump', () => {
  for (const v of ['', 'snap', 'ease']) {
    const { at, F } = run(v, { then: { frame: 6, to: 2 } });
    for (let i = 1; i < at.length; i++) assert.ok(Math.abs(at[i] - at[i - 1]) < 0.4, `${v || 'spring'}: frame ${i}`);
    assert.equal(F.pos, 2, v);
  }
});

test('landing at once (no motion asked for, coming back to the page) clears any motion left', () => {
  assert.match(fn('flowLayout'), /if \(instant \|\| still\(\)(?: \|\| cpuDraw\(\))?\) \{ if \(FLOW\.raf\) cancelAnimationFrame\(FLOW\.raf\); FLOW\.pos = i; flowPaint\(\); flowStop\(\); \}/);
  assert.match(tv, /if \(FLOW\.raf\) cancelAnimationFrame\(FLOW\.raf\);\n        flowStop\(\);\n        at\.flow = /);
});

// flowLayout as tv.js runs it, with the page's classes: lighter by default (a phone, a handheld) or
// still (Lighter Launcher turned on by hand, Reduce Motion).
function layout(classes) {
  const c = vm.createContext({
    FLOW: { row: null, items: [], pos: 0, target: 0, raf: 0 }, TV: {},
    document: { body: { classList: { contains: (k) => classes.includes(k) } } },
    requestAnimationFrame: () => 7, cancelAnimationFrame: () => {},
    flowPaint: () => {}, flowStop: () => {}, flowTick: () => {}, preload: () => {}, heroOf: () => '', libAppOf: () => ({}), tiltStart: () => {},
  });
  const items = [{ dataset: { hero: 'a' } }, { dataset: { hero: 'b' } }];
  const row = {};
  for (const it of items) it.closest = () => row;
  c.$$ = () => items;
  vm.runInContext(line('const still = ') + (/cpuDraw\(\)/.test(fn('flowLayout')) ? line('const cpuDraw = ') : '') + fn('flowLayout').replace(/\n    const a = libAppOf[^]*$/, '\n  }'), c);
  c.flowLayout(items[0], true);
  c.flowLayout(items[1], false);
  return c.FLOW;
}

test('a phone or handheld that is lighter by default still moves the row', () => {
  const f = layout(['lighter']);
  assert.equal(f.raf, 7);
  assert.equal(f.pos, 0);
});

test('Lighter Launcher turned on by hand, or Reduce Motion, lands at once', () => {
  const f = layout(['lighter', 'still']);
  assert.equal(f.raf, 0);
  assert.equal(f.pos, 1);
});
