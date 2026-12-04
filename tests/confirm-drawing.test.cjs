// The page tells the core it drew (ui_drew) only after a second of frames while in sight. On Linux
// a start by Steam that tried the graphics card keeps it then; a blank window never says so.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

function fn(head) {
  const start = app.indexOf(head);
  assert.ok(start >= 0, head);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}

// A window whose frames come every `gap` ms (none at all when gap is 0), hidden or in sight.
function page({ gap = 16, hidden = false, away = false } = {}) {
  const calls = [];
  const frames = [];
  const timers = [];
  const c = {
    S: { away },
    document: { hidden },
    invoke: (cmd) => { calls.push(cmd); return Promise.resolve(null); },
    requestAnimationFrame: (f) => { frames.push(f); return frames.length; },
    setTimeout: (f) => { timers.push(f); return timers.length; },
  };
  vm.runInNewContext(`${fn('function confirmDrawing() {')}; confirmDrawing();`, c);
  let now = 0;
  // Runs the page for `ms`: each frame waiting is drawn `gap` ms later, and timers fire.
  const run = (ms) => {
    for (const end = now + ms; now < end;) {
      now += gap || 1000;
      const due = frames.splice(0);
      if (gap) due.forEach((f) => f(now));
      timers.splice(0).forEach((f) => f());
    }
  };
  return { c, calls, run };
}

test('a second of frames in sight says it drew, once', () => {
  const p = page();
  p.run(500);
  assert.deepEqual(p.calls, [], 'half a second is too soon');
  p.run(2000);
  assert.deepEqual(p.calls, ['ui_drew']);
});

test('a window that never gets a frame never says it drew', () => {
  const p = page({ gap: 0 });
  p.run(10000);
  assert.deepEqual(p.calls, []);
});

test('a few slow frames are not enough', () => {
  const p = page({ gap: 400 });
  p.run(3000);
  assert.deepEqual(p.calls, [], 'under 20 frames');
  p.run(6000);
  assert.deepEqual(p.calls, ['ui_drew'], 'slow but steady drawing still counts');
});

test('out of sight it waits, and counts once it is back', () => {
  for (const hidden of [{ hidden: true }, { away: true }]) {
    const p = page(hidden);
    p.run(5000);
    assert.deepEqual(p.calls, [], JSON.stringify(hidden));
    p.c.document.hidden = false;
    p.c.S.away = false;
    p.run(3000);
    assert.deepEqual(p.calls, ['ui_drew'], JSON.stringify(hidden));
  }
});

test('the start asks for the check', () => {
  const start = app.slice(app.indexOf('(async function start() {'));
  assert.match(start.slice(0, start.indexOf('\n})();')), /\n  confirmDrawing\(\);\n/);
});
