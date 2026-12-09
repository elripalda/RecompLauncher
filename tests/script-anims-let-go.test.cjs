// Animations the page's script starts are let go once they're over (animateEl in app.js). WebKit,
// the engine on Linux and Mac, keeps a finished animation, and the element it moved with everything
// in it, until it's cancelled: every page left behind stayed in memory. These tests run the real
// helper (and the real back()) with a clock the test moves by hand.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js');
const helper = app.slice(app.indexOf('// ---------- animations the script starts ----------'), app.indexOf('// ---------- smooth changes ----------'));
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// Timers that only run when the test moves the clock.
function clock() {
  let now = 0, last = 0;
  const due = new Map();
  return {
    setTimeout(f, ms) { due.set(++last, { at: now + ms, f }); return last; },
    clearTimeout(id) { due.delete(id); },
    // Moves the clock on by `ms`, running each timer that comes due, in order.
    tick(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...due].filter(([, t]) => t.at <= end).sort((x, y) => x[1].at - y[1].at)[0];
        if (!next) break;
        due.delete(next[0]);
        now = next[1].at;
        next[1].f();
      }
      now = end;
    },
    // How long until the next look, or null when nothing is waiting.
    nextIn: () => (due.size ? Math.min(...[...due.values()].map((t) => t.at)) - now : null),
  };
}

// An element on the page whose animate() gives an animation that ends when the test says, as an
// engine ends one: its state first, then its finish handlers in the order they were added (the
// onfinish property last, as callers set it after animateEl returns).
function element() {
  const el = { isConnected: true };
  el.animate = (frames, opts) => {
    const handlers = [];
    const a = {
      playState: 'running', onfinish: null, oncancel: null, cancels: 0,
      effect: { target: el, getTiming: () => ({ fill: (opts && opts.fill) || 'auto' }) },
      addEventListener(type, f) { if (type === 'finish') handlers.push(f); },
      cancel() {
        if (a.playState === 'idle') return;
        a.playState = 'idle';
        a.cancels++;
        if (a.oncancel) a.oncancel();
      },
      end() {
        a.playState = 'finished';
        for (const f of handlers) f();
        if (a.onfinish) a.onfinish();
      },
    };
    return a;
  };
  return el;
}

function page(extra = {}) {
  const time = clock();
  const c = vm.createContext({ setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, ...extra });
  vm.runInContext(helper, c);
  return { c, time, waiting: () => vm.runInContext('ANIMS_ENDED.size', c) };
}

test('an animation that leaves nothing behind is let go just after it ends, once its own finish handler has run', () => {
  const { c, time, waiting } = page();
  const a = c.animateEl(element(), [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  let seen = null;
  a.onfinish = () => { seen = a.playState; };
  a.end();
  assert.equal(seen, 'finished');
  assert.equal(a.cancels, 0);
  time.tick(0);
  assert.equal(a.cancels, 1);
  assert.equal(waiting(), 0);
  assert.equal(time.nextIn(), null);
});

test('an entrance that fills backwards (a tile waiting for its turn) is let go the same way', () => {
  const { c, time } = page();
  const a = c.animateEl(element(), [{ opacity: 0 }, { opacity: 1 }], { duration: 280, delay: 140, fill: 'backwards' });
  a.end();
  time.tick(0);
  assert.equal(a.cancels, 1);
});

test('one that holds its last frame keeps holding it while its element is on the page', () => {
  const { c, time, waiting } = page();
  const el = element();
  const a = c.animateEl(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' });
  a.end();
  time.tick(0);
  time.tick(10000);
  assert.equal(a.cancels, 0);
  assert.equal(waiting(), 1);
});

test('one that holds its last frame is let go at the next look once its element has left the page', () => {
  const { c, time, waiting } = page();
  const el = element();
  const a = c.animateEl(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' });
  a.end();
  time.tick(0);
  // Big Picture takes the page it flew out of away a moment later, on a timer of its own.
  time.tick(300);
  el.isConnected = false;
  time.tick(700);
  assert.equal(a.cancels, 1);
  assert.equal(waiting(), 0);
  assert.equal(time.nextIn(), null);
});

test('one whose own finish handler takes the element off the page is let go at once', () => {
  const { c, time } = page();
  const card = element();
  const a = c.animateEl(card, [{ opacity: 1 }, { opacity: 0 }], { duration: 110, fill: 'forwards' });
  a.onfinish = () => { card.isConnected = false; };
  a.end();
  time.tick(0);
  assert.equal(a.cancels, 1);
});

test('fill both holds its last frame like fill forwards', () => {
  const { c, time } = page();
  const card = element();
  const a = c.animateEl(card, [{ opacity: 0 }, { opacity: 1 }], { duration: 238, delay: 24, fill: 'both' });
  a.end();
  time.tick(0);
  assert.equal(a.cancels, 0);
  card.isConnected = false;
  time.tick(1000);
  assert.equal(a.cancels, 1);
});

test('another animation ending looks at the held ones straight away', () => {
  const { c, time } = page();
  const old = element();
  const out = c.animateEl(old, [{ opacity: 1 }, { opacity: 0 }], { duration: 126, fill: 'forwards' });
  out.end();
  time.tick(0);
  time.tick(100);
  old.isConnected = false;
  const next = c.animateEl(element(), [{ opacity: 0 }, { opacity: 1 }], { duration: 230 });
  next.end();
  time.tick(0);
  assert.equal(out.cancels, 1);
  assert.equal(next.cancels, 1);
});

test('letting go never calls the animation\'s oncancel', () => {
  const { c, time } = page();
  const card = element();
  const a = c.animateEl(card, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' });
  let stopped = 0;
  a.oncancel = () => { stopped++; };
  a.onfinish = () => { card.isConnected = false; };
  a.end();
  time.tick(0);
  assert.equal(a.cancels, 1);
  assert.equal(stopped, 0);
});

test('one played again before the look is left playing, and let go after its next end', () => {
  const { c, time, waiting } = page();
  const a = c.animateEl(element(), [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  a.end();
  a.playState = 'running';
  time.tick(0);
  assert.equal(a.cancels, 0);
  assert.equal(waiting(), 0);
  a.end();
  time.tick(0);
  assert.equal(a.cancels, 1);
});

test('one cancelled by other code before the look is only taken off the list', () => {
  const { c, time, waiting } = page();
  const a = c.animateEl(element(), [{ opacity: 0 }, { opacity: 1 }], { duration: 240 });
  a.end();
  a.cancel();
  time.tick(0);
  assert.equal(a.cancels, 1);
  assert.equal(waiting(), 0);
});

test('while one stays held the looks come less often, up to a minute apart, and stop once it is let go', () => {
  const { c, time } = page();
  const el = element();
  const a = c.animateEl(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' });
  a.end();
  time.tick(0);
  const gaps = [];
  for (let i = 0; i < 8; i++) { gaps.push(time.nextIn()); time.tick(time.nextIn()); }
  assert.deepEqual(gaps, [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  el.isConnected = false;
  time.tick(60000);
  assert.equal(a.cancels, 1);
  assert.equal(time.nextIn(), null);
});

test('a new end brings the looks back to straight away', () => {
  const { c, time } = page();
  const el = element();
  const a = c.animateEl(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' });
  a.end();
  for (let i = 0; i < 5; i++) time.tick(time.nextIn());
  assert.equal(time.nextIn(), 16000);
  c.animateEl(element(), [{ opacity: 0 }, { opacity: 1 }], { duration: 200 }).end();
  assert.equal(time.nextIn(), 0);
});

// Back on the desktop: the page you leave sinks and fades (fill forwards), and its end and a stop
// before its end both draw the page you go back to. Letting it go must not draw that page twice.
function backPage() {
  const cur = element();
  const main = { firstElementChild: cur, scrollTop: 0 };
  let draws = 0;
  const p = page({
    S: { view: 'game', arg: 'gow-a', tab: 'overview', back: [{ view: 'roms', arg: undefined, tab: 'overview', scroll: 0 }] },
    $: (q) => (q === '#main' ? main : null),
    $$: () => [],
    calm: () => false,
    go: () => {},
    // The page you go back to takes the place of the one you left.
    render: () => { draws++; cur.isConnected = false; },
  });
  vm.runInContext(`${app.match(/^function closeMenu\(\) .*$/m)[0]}\n${fn('back')}`, p.c);
  let out = null;
  const animate = cur.animate;
  cur.animate = (...args) => (out = animate(...args));
  return { ...p, out: () => out, draws: () => draws };
}

test('going back draws the page once, and its fade is let go once that page has taken its place', () => {
  const { c, time, out, draws } = backPage();
  c.back();
  assert.equal(draws(), 0);
  out().end();
  assert.equal(draws(), 1);
  time.tick(0);
  assert.equal(out().cancels, 1);
  assert.equal(draws(), 1);
  assert.equal(c.S.view, 'roms');
});

// Every page file but the phone layout's, which runs only on Android, whose engine lets go by itself.
const pages = fs.readdirSync(path.join(__dirname, '..', 'ui')).filter((f) => f.endsWith('.js') && f !== 'phone.js');
const code = (text) => text.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

test('every animation the desktop pages and Big Picture start goes through animateEl', () => {
  const own = fn('animateEl');
  assert.match(own, /el\.animate\(frames, opts\)/);
  for (const f of pages) {
    const rest = code(f === 'app.js' ? app.replace(own, '') : read(f));
    assert.deepEqual(rest.match(/\.animate\(/g), null, f);
  }
  assert.match(tv, /animateEl\(/);
});

test('no page code listens for an animation\'s cancel event, which letting go would set off', () => {
  for (const f of pages) assert.deepEqual(code(read(f)).match(/addEventListener\('cancel'/g), null, f);
});
