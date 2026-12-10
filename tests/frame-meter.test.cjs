const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// frame-meter.js in a sandbox: frames are run by hand at the times a test gives, and what the
// counter shows, draws and writes to the trail is kept for the test to read. There's no timer in
// it: the counter must never need one.
function meter(opts = {}) {
  const notes = [];
  const bars = [];
  const observers = [];
  const shown = []; // visibilitychange listeners
  let frameCb = null, rafAsks = 0;
  const node = (tag) => {
    const n = {
      tag, className: '', textContent: '', children: [], removed: false, attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { this.children.push(c); return c; },
      remove() { this.removed = true; },
      getContext: tag === 'canvas' && opts.canvas ? () => ({
        clearRect() { bars.length = 0; },
        fillRect(x, y, w, h) { bars.push({ x, h, color: this.fillStyle }); },
      }) : undefined,
    };
    n.classList = {
      contains: (c) => n.className.split(' ').includes(c),
      toggle(c, on) {
        const all = new Set(n.className.split(' ').filter(Boolean));
        if (on) all.add(c); else all.delete(c);
        n.className = [...all].join(' ');
      },
    };
    return n;
  };
  // The body's marks: 'tv-on' in Big Picture, and the resting ones app.js sets.
  const marks = new Set(opts.tv ? ['tv-on'] : []);
  const body = node('body');
  body.classList = { contains: (c) => marks.has(c) };
  const document = {
    body, hidden: false, createElement: node,
    addEventListener(type, cb) { if (type === 'visibilitychange') shown.push(cb); },
    removeEventListener(type, cb) { const i = shown.indexOf(cb); if (i >= 0) shown.splice(i, 1); },
  };
  class MutationObserver {
    constructor(cb) { this.cb = cb; this.on = false; observers.push(this); }
    observe() { this.on = true; }
    disconnect() { this.on = false; }
  }
  const S = { view: 'home', settings: opts.settings || {} };
  const ctx = vm.createContext({
    document, S, MutationObserver,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)),
    invoke: (cmd, args) => { notes.push({ cmd, text: args.text }); return Promise.resolve(); },
    requestAnimationFrame: (cb) => { rafAsks++; frameCb = cb; return rafAsks; },
    cancelAnimationFrame: () => { frameCb = null; },
  });
  ctx.window = ctx;
  if (opts.tv) ctx.tvWhere = () => opts.tv;
  // app.js's own applyFrameMeter, which runs before this file does.
  if (opts.app) vm.runInContext(app.match(/^function applyFrameMeter\([^]*?^}/m)[0], ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../ui/frame-meter.js'), 'utf8'), ctx);
  const box = () => body.children.find((c) => c.classList.contains('fmeter'));
  return {
    S, document, notes, bars, box, ctx,
    on: (v) => ctx.frameMeter(v),
    asks: () => rafAsks,
    waiting: () => !!frameCb,
    watching: () => observers.some((o) => o.on) || shown.length > 0,
    // One frame at `t` ms.
    at(t) { const cb = frameCb; frameCb = null; assert.ok(cb, `a frame was asked for before ${t} ms`); cb(t); },
    // Frames every `step` ms from `from` up to `to`.
    run(from, to, step) { for (let t = from; t <= to; t += step) this.at(t); },
    // app.js putting a resting mark on the body, or taking it off.
    mark(c, on) {
      if (on) marks.add(c); else marks.delete(c);
      observers.filter((o) => o.on).forEach((o) => o.cb([]));
    },
    // The window hidden or shown.
    seen(v) { document.hidden = !v; shown.slice().forEach((cb) => cb()); },
    text: () => box().children.map((c) => c.textContent),
  };
}

test('off, nothing runs and nothing is on the page', () => {
  const m = meter();
  m.on(false);
  assert.equal(m.asks(), 0);
  assert.equal(m.box(), undefined);
});

test('on, the counter goes on the page, out of the way of clicks and screen readers', () => {
  const m = meter();
  m.on(true);
  assert.equal(m.box().attrs['aria-hidden'], 'true');
  assert.ok(m.waiting());
});

test('it redraws its numbers once a second', () => {
  const m = meter();
  m.on(true);
  m.run(0, 980, 20);
  assert.deepEqual(m.text(), ['', '', '', '']);
});

test('it shows the frames drawn in the last second', () => {
  const m = meter();
  m.on(true);
  m.run(0, 2000, 20);
  assert.equal(m.text()[0], '50 fps');
});

test('a frame rate under 30 shows as bad', () => {
  const m = meter();
  m.on(true);
  m.run(0, 2000, 50);
  assert.equal(m.box().children[0].className, 'bad');
});

test('it shows the slowest frame on the page', () => {
  const m = meter();
  m.on(true);
  m.run(0, 400, 20);
  m.at(480);
  m.at(600);
  m.run(620, 1000, 20);
  assert.equal(m.text()[1], 'Slowest frame: 120 ms');
});

test('it counts the frames over 50 ms on the page', () => {
  const m = meter();
  m.on(true);
  m.run(0, 400, 20);
  m.at(480);
  m.at(600);
  m.at(650);
  m.run(670, 1010, 20);
  assert.equal(m.text()[2], 'Slow frames: 2');
});

test('a freeze of a few seconds counts as one slow frame', () => {
  const m = meter();
  m.on(true);
  m.run(0, 400, 20);
  m.at(2400);
  m.run(2420, 2800, 20);
  assert.equal(m.text()[1], 'Slowest frame: 2000 ms');
});

test('a gap of ten seconds or more isn\'t counted as a frame', () => {
  const m = meter();
  m.on(true);
  m.run(0, 400, 20);
  m.run(10400, 10800, 20);
  assert.equal(m.text()[1], 'Slowest frame: 20 ms');
});

test('leaving a page writes its numbers to the trail', () => {
  const m = meter();
  m.on(true);
  m.S.view = 'library';
  m.run(0, 800, 20);
  m.S.view = 'home';
  m.at(820);
  assert.deepEqual(m.notes, [{ cmd: 'ui_note', text: 'Frames on library: 50 fps over 0.8 s, slowest 20 ms, 0 over 50 ms' }]);
});

test('a page left after a few frames writes nothing', () => {
  const m = meter();
  m.on(true);
  m.S.view = 'library';
  m.run(0, 200, 20);
  m.S.view = 'home';
  m.at(220);
  assert.deepEqual(m.notes, []);
});

test('the frame that changes the page counts for the new page', () => {
  const m = meter();
  m.on(true);
  m.S.view = 'library';
  m.run(0, 800, 20);
  m.S.view = 'game';
  m.at(1000);
  assert.equal(m.notes[0].text, 'Frames on library: 50 fps over 0.8 s, slowest 20 ms, 0 over 50 ms');
});

test('the frame that built a page is that page\'s slowest', () => {
  const m = meter();
  m.on(true);
  m.S.view = 'library';
  m.run(0, 800, 20);
  m.S.view = 'game';
  m.at(1000);
  m.run(1020, 1300, 20);
  assert.equal(m.text()[1], 'Slowest frame: 200 ms');
});

test('Big Picture\'s pages are named as its own', () => {
  const m = meter({ tv: { view: 'library', arg: null } });
  m.on(true);
  m.run(0, 800, 20);
  m.on(false);
  assert.match(m.notes[0].text, /^Frames on Big Picture library: /);
});

test('a game\'s page in Big Picture is named with its game', () => {
  const m = meter({ tv: { view: 'game', arg: 'sm64' } });
  m.on(true);
  m.run(0, 800, 20);
  m.on(false);
  assert.match(m.notes[0].text, /^Frames on Big Picture game sm64: /);
});

test('hidden, it stops asking for frames', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.seen(false);
  m.at(220);
  assert.equal(m.waiting(), false);
});

test('shown again, it asks for frames at once', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.seen(false);
  m.at(220);
  m.seen(true);
  assert.equal(m.waiting(), true);
});

test('shown again, the time it was hidden isn\'t counted as a frame', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.seen(false);
  m.seen(true);
  m.run(3000, 3500, 20);
  assert.equal(m.text()[1], 'Slowest frame: 20 ms');
});

test('in the tray or minimized, it stops asking for frames', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.mark('away', true);
  m.at(220);
  assert.equal(m.waiting(), false);
});

test('behind another window, it stops asking for frames', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.mark('unfocused', true);
  m.at(220);
  assert.equal(m.waiting(), false);
});

test('untouched for a minute, it stops asking for frames', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.mark('idle', true);
  m.at(220);
  assert.equal(m.waiting(), false);
});

test('resting, the bar dims', () => {
  const m = meter();
  m.on(true);
  m.mark('unfocused', true);
  assert.equal(m.box().classList.contains('rest'), true);
});

test('used again, it asks for frames at once', () => {
  const m = meter();
  m.on(true);
  m.mark('idle', true);
  m.at(0);
  m.mark('idle', false);
  assert.equal(m.waiting(), true);
});

test('used again, the bar brightens', () => {
  const m = meter();
  m.on(true);
  m.mark('idle', true);
  m.mark('idle', false);
  assert.equal(m.box().classList.contains('rest'), false);
});

test('used again, the time it rested isn\'t counted as a frame', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.mark('unfocused', true);
  m.mark('unfocused', false);
  m.run(5000, 5500, 20);
  assert.equal(m.text()[1], 'Slowest frame: 20 ms');
});

test('used again, the last second\'s count starts over', () => {
  const m = meter();
  m.on(true);
  m.run(0, 1900, 20);
  m.mark('idle', true);
  m.at(1920);
  m.mark('idle', false);
  m.at(2000);
  assert.equal(m.text()[0], '0 fps');
});

test('turned on while the launcher rests, it waits for it to be used', () => {
  const m = meter();
  m.mark('unfocused', true);
  m.on(true);
  assert.equal(m.waiting(), false);
});

test('turning it off takes the counter away and stops the frames', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.on(false);
  assert.equal(m.box().removed, true);
  assert.equal(m.waiting(), false);
});

test('turning it off leaves nothing watching the window', () => {
  const m = meter();
  m.on(true);
  m.on(false);
  assert.equal(m.watching(), false);
});

test('turning it off writes the page it was on to the trail', () => {
  const m = meter();
  m.on(true);
  m.S.view = 'saves';
  m.run(0, 800, 20);
  m.on(false);
  assert.equal(m.notes[0].text, 'Frames on saves: 50 fps over 0.8 s, slowest 20 ms, 0 over 50 ms');
});

test('turning it on twice puts one counter on the page', () => {
  const m = meter();
  m.on(true);
  m.on(true);
  assert.equal(m.document.body.children.length, 1);
});

test('the strip has a bar for each frame, red for one over 50 ms', () => {
  const m = meter({ canvas: true });
  m.on(true);
  m.run(0, 200, 20);
  m.at(280);
  m.run(300, 1000, 20);
  assert.equal(m.bars.filter((b) => b.color === '#ff6b6b').length, 1);
});

test('a frame shown as 50 ms isn\'t counted as over 50', () => {
  const m = meter();
  m.on(true);
  m.run(0, 200, 20);
  m.at(250.3);
  m.run(270.3, 1010.3, 20);
  assert.deepEqual(m.text().slice(1, 3), ['Slowest frame: 50 ms', 'Slow frames: 0']);
});

test('going from one game\'s page to another\'s starts the numbers over', () => {
  const m = meter();
  m.on(true);
  Object.assign(m.S, { view: 'game', arg: 'first' });
  m.run(0, 400, 20);
  m.at(600);
  m.run(620, 800, 20);
  m.S.arg = 'second';
  m.run(820, 2000, 20);
  assert.equal(m.notes[0].text, 'Frames on game first: 38 fps over 0.8 s, slowest 200 ms, 1 over 50 ms');
  assert.deepEqual(m.text().slice(1, 3), ['Slowest frame: 20 ms', 'Slow frames: 0']);
});

test('after a gap that isn\'t counted, the frame count doesn\'t show frames from before it', () => {
  const m = meter();
  m.on(true);
  m.run(0, 1000, 20);
  m.at(12000);
  assert.equal(m.text()[0], '0 fps');
});

test('turned on in Settings before its file runs, the counter comes on as it runs', () => {
  // The settings came in first (app.js asks for them as it starts), when frameMeter wasn't there yet.
  const m = meter({ app: true, settings: { ui: { frame_meter: true } } });
  assert.ok(m.box());
  assert.ok(m.waiting());
});

test('off in Settings, nothing comes on as its file runs', () => {
  const m = meter({ app: true, settings: { ui: {} } });
  assert.equal(m.box(), undefined);
  assert.equal(m.asks(), 0);
});

test('settings that come in after its file runs turn it on, as before', () => {
  const m = meter({ app: true });
  assert.equal(m.box(), undefined);
  m.S.settings = { ui: { frame_meter: true } };
  m.ctx.applyFrameMeter();
  assert.ok(m.box());
});
