// While the launcher is out of sight (another window in front, minimised, or untouched for a minute)
// nothing in it loops. app.css does it all: a looping animation is held to one round, the big slow
// backdrops are held where they are, and one that runs once plays as it would. The page's script
// never touches an animation for it: WebKit keeps every animation script touches, with the part of
// the page it was on, until a late clean-up, so memory grew with each page drawn.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js');
const css = read('app.css');
const STATES = ['away', 'unfocused', 'idle'];

// The focus and idle block as app.js has it, from windowInFront to the idle check's interval.
const block = app.match(/^const windowInFront = [^]*?^\}, 5000\);$/m)[0];

// Runs the block with a fake window. Listing or finishing animations, or watching the page for
// changes, counts as touching them.
function launcher({ focused = true } = {}) {
  const classes = new Set();
  const body = { classList: {
    contains: (c) => classes.has(c),
    remove: (c) => classes.delete(c),
    toggle: (c, on) => (on ? classes.add(c) : classes.delete(c))
  } };
  const listeners = {};
  const w = { focused, touched: 0, intervals: [], now: 0, classes };
  const document = {
    hidden: false, body,
    documentElement: { classList: { contains: () => false } },
    hasFocus: () => w.focused,
    getAnimations: () => { w.touched++; return []; },
    addEventListener: (e, f) => { listeners[e] = f; }
  };
  class MutationObserver { constructor() { w.touched++; } observe() {} disconnect() {} }
  const c = vm.createContext({
    document, MutationObserver, S: { jobs: {}, setupJobs: {} }, window: {},
    Date: { now: () => w.now },
    addEventListener: (e, f) => { listeners[e] = f; },
    setInterval: (f) => w.intervals.push(f),
    setTimeout: () => {}
  });
  vm.runInContext(block, c);
  w.blur = () => { w.focused = false; listeners.blur(); };
  w.focus = () => { w.focused = true; listeners.focus(); };
  w.hide = () => { document.hidden = true; listeners.visibilitychange(); };
  w.stir = () => listeners.pointermove();
  w.wait = (ms) => { w.now += ms; w.intervals.forEach((f) => f()); };
  w.ctx = c;
  return w;
}

// The selectors of the app.css rule that sets this declaration, split at the top-level commas.
function selectorsFor(decl) {
  const at = css.indexOf(`{${decl}`);
  assert.ok(at > 0, decl);
  const start = css.lastIndexOf('}', at) + 1;
  const text = css.slice(start, at).replace(/\/\*[^]*?\*\//g, '').trim();
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    if (text[i] === ')') depth--;
    if (text[i] === ',' && depth === 0) { out.push(text.slice(from, i).trim()); from = i + 1; }
  }
  out.push(text.slice(from).trim());
  return out;
}

const ONE_ROUND = 'animation-iteration-count:1!important}';
const HELD = 'animation-play-state:paused!important}';

test('losing focus marks the window as out of sight, and getting it back clears it', () => {
  const w = launcher();
  w.blur();
  assert.ok(w.classes.has('unfocused'));
  w.focus();
  assert.ok(!w.classes.has('unfocused'));
});

test('a hidden window is out of sight even with focus', () => {
  const w = launcher();
  w.hide();
  assert.ok(w.classes.has('unfocused'));
});

test('a launcher that starts in the background is out of sight from the start', () => {
  const w = launcher({ focused: false });
  assert.ok(w.classes.has('unfocused'));
});

test('a minute untouched marks it idle, and a touch wakes it', () => {
  const w = launcher();
  w.wait(55000);
  assert.ok(!w.classes.has('idle'));
  w.wait(10000);
  assert.ok(w.classes.has('idle'));
  w.stir();
  assert.ok(!w.classes.has('idle'));
});

test('the script never touches an animation to rest the page', () => {
  const w = launcher();
  w.blur();
  w.wait(70000);
  w.hide();
  w.focus();
  w.stir();
  assert.equal(w.touched, 0);
  assert.ok(!/getAnimations\(\)/.test(block));
});

test('the away event only sets the class', () => {
  const line = app.match(/^T\.event\.listen\('away', [^\n]*$/m)[0];
  const classes = new Set();
  const ctx = vm.createContext({
    S: {}, T: { event: { listen: (name, f) => { ctx.handler = f; } } },
    document: { body: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } } }
  });
  vm.runInContext(line, ctx);
  ctx.handler({ payload: true });
  assert.ok(classes.has('away'));
  assert.equal(ctx.S.away, true);
  ctx.handler({ payload: false });
  assert.ok(!classes.has('away'));
});

test('out of sight, every animation but the backdrops is held to one round, pseudo-elements too', () => {
  const rounds = selectorsFor(ONE_ROUND);
  const held = rounds[0].match(/:not\((.*)\)$/)[1];
  const want = STATES.flatMap((s) => ['', '::before', '::after'].map((p) => `body.${s} :not(${held})${p}`));
  assert.deepEqual(rounds, want);
});

// Shortened to nothing, an animation that runs once came back with its real timing when the launcher
// woke: a page drawn just before showed whole, then faded in again. Paused, it waited on its first
// frame, invisible. Holding it to one round changes nothing for it.
test('out of sight, an animation that runs once is neither shortened nor paused', () => {
  const at = css.indexOf(`{${ONE_ROUND}`);
  const rule = css.slice(css.lastIndexOf('}', at) + 1, css.indexOf('}', at) + 1);
  assert.match(rule, /\{animation-iteration-count:1!important\}$/);
  for (const s of STATES) {
    const own = css.split('}').filter((r) => r.includes(`body.${s} :not(`));
    assert.equal(own.length, 1, s);
    assert.ok(!/animation-(duration|delay|play-state)|animation:/.test(own[0].split('{')[1]), s);
  }
});

test('the backdrops are held where they are, and they are the ones left out of the one round', () => {
  const rounds = selectorsFor(ONE_ROUND);
  const held = rounds[0].match(/:not\((.*)\)$/)[1];
  assert.deepEqual(selectorsFor(HELD).filter((s) => /^body\.(away|unfocused|idle) /.test(s)), STATES.map((s) => `body.${s} :is(${held})`));
});

test('every held backdrop loops, so holding it is what keeps it from jumping', () => {
  const all = ['app.css', 'tv.css', 'phone.css'].map(read).join('\n');
  const held = selectorsFor(ONE_ROUND)[0].match(/:not\((.*)\)$/)[1].split(',');
  for (const sel of held) {
    const last = sel.trim().split(' ').pop().replace('.', '\\.');
    const loops = new RegExp(`${last}[^{]*\\{[^}]*infinite`).test(all);
    assert.ok(loops, `${sel} has a looping animation`);
  }
});

test('nothing pauses every animation while out of sight any more', () => {
  for (const s of STATES) assert.ok(!css.includes(`body.${s} *,`), s);
});

// A page gone to while the window is minimized or hidden: WebKit holds its entrance until the window
// is back and plays it then, so the page came in late. It's simply there instead.
const entrance = app.match(/^function playEntrance\(main, anim\) \{[^]*?^\}$/m)[0];
const enterStill = app.match(/^function enterStill\(main\) \{[^]*?^\}$/m)[0];
// `held`: a game page's columns and play time bars, which come in by themselves.
function enterWith({ away = false, hidden = false, held = [] } = {}) {
  const classes = new Set(['enter-game']);
  const main = { classList: {
    add: (c) => classes.add(c),
    remove: (...cs) => cs.forEach((c) => classes.delete(c))
  } };
  const c = vm.createContext({
    S: { away }, document: { hidden, body: { classList: { contains: () => false } } }, getComputedStyle: () => ({ animationName: 'none' }),
    $$: (sel) => (sel === '.g-body > .stack, .g-body .bars i' ? held : [])
  });
  vm.runInContext(entrance + enterStill, c);
  c.playEntrance(main, 'enter');
  return [...classes];
}

test('going to a page plays its entrance while the window can be seen', () => {
  assert.deepEqual(enterWith(), ['enter']);
});

test('a page gone to while the window is minimized or hidden has no entrance to play later', () => {
  assert.deepEqual(enterWith({ away: true }), []);
  assert.deepEqual(enterWith({ hidden: true }), []);
});

test('a game page gone to while the window is minimized or hidden holds its columns and bars still too', () => {
  for (const opts of [{ away: true }, { hidden: true }]) {
    const held = [{ style: {} }, { style: {} }];
    enterWith({ ...opts, held });
    assert.deepEqual(held.map((el) => el.style.animation), ['none', 'none']);
  }
});

test('a game page gone to while the window can be seen lets its columns and bars come in', () => {
  const held = [{ style: {} }, { style: {} }];
  enterWith({ held });
  assert.deepEqual(held.map((el) => el.style.animation), [undefined, undefined]);
});

test('every page drawn with an entrance goes through it', () => {
  assert.match(app, /if \(S\.anim\) \{\n\s*playEntrance\(main, S\.anim\);/);
  assert.equal(app.match(/getComputedStyle\(main\)\.animationName/g).length, 1);
});

// An install or a loading page held to one round looked stuck while the player waited in another
// app. What shows work going on keeps moving behind other windows, but not behind a game.
const WORKING = 'animation-iteration-count:infinite!important}';

test('behind other windows, what shows work going on keeps moving', () => {
  const rules = selectorsFor(WORKING);
  assert.equal(rules.length, 1);
  assert.match(rules[0], /^body:is\(\.unfocused,\.idle\):not\(\.away,\.playing\) :is\(.+\)$/);
});

test('it outranks the one round, whatever it lists', () => {
  // :is() counts as its most specific entry, so every entry gets the same weight, above
  // the one-round rule's body.unfocused :not(...).
  const rule = selectorsFor(WORKING)[0];
  const classes = (s) => (s.match(/\./g) || []).length;
  const working = rule.match(/ :is\((.*)\)$/)[1].split(',');
  const backdrops = selectorsFor(ONE_ROUND)[0].match(/:not\((.*)\)$/)[1].split(',');
  const mine = 2 + Math.max(...working.map(classes));
  const theirs = 1 + Math.max(...backdrops.map(classes));
  assert.ok(mine > theirs);
});

test('every working sign it keeps moving loops', () => {
  const all = ['app.css', 'tv.css'].map(read).join('\n');
  const working = selectorsFor(WORKING)[0].match(/ :is\((.*)\)$/)[1].split(',');
  for (const sel of working) {
    const esc = sel.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const loops = new RegExp(`${esc}[^{]*\\{[^}]*infinite`).test(all);
    assert.ok(loops, `${sel} has a looping animation`);
  }
});
