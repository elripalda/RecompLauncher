// The big-screen Big Picture's pages and rows on an iPhone or iPad are the system's own scrolling
// lists: a finger moves them by itself, and a controller moves the same lists on a spring
// (ui/ios-glide.js). tv.js's own scrolling runs here on a stand-in page, and the spring on a clock
// the test moves.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const tv = read('tv.js'), glide = read('ios-glide.js');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';

// The spring, on a screen that draws `hz` pictures a second.
function spring(hz = 120, os = 'ios') {
  const c = { window: { __RL_OS__: os }, calls: [], now: 1000 };
  c.requestAnimationFrame = (f) => c.calls.push(f);
  vm.runInContext(glide, vm.createContext(c));
  const frames = (n, wait = 1000 / hz) => {
    for (let i = 0; i < n; i++) { c.now += wait; c.calls.splice(0).forEach((f) => f(c.now)); }
  };
  return { it: c.window.iosGlide, frames, idle: () => c.calls.length === 0 };
}

test('a controller\'s step sets off softly and gets there without going past', () => {
  const { it, frames, idle } = spring();
  const box = { scrollTop: 0 }, seen = [];
  it.to(box, 'scrollTop', 400);
  for (let i = 0; i < 80; i++) { frames(1); seen.push(box.scrollTop); }
  assert.ok(seen[0] < 400 * 0.03, `no leap in the first picture: ${seen[0]}`);
  assert.ok(Math.max(...seen.map((y, i) => y - (seen[i - 1] || 0))) < 400 * 0.09, 'nor in any other');
  assert.ok(seen[40] > 380, `most of the way in a third of a second: ${seen[40]}`);
  assert.deepEqual([box.scrollTop, Math.max(...seen)], [400, 400]);
  assert.ok(idle(), 'and it rests');
});

test('it moves as fast on a 60 Hz screen as on a 120 Hz one', () => {
  const [slow, fast] = [spring(60), spring(120)], a = { scrollTop: 0 }, b = { scrollTop: 0 };
  slow.it.to(a, 'scrollTop', 400);
  fast.it.to(b, 'scrollTop', 400);
  slow.frames(12);
  fast.frames(23);
  assert.ok(Math.abs(a.scrollTop - b.scrollTop) < 12, `${a.scrollTop} and ${b.scrollTop}`);
});

test('a step taken while it moves goes on at the speed it has', () => {
  const { it, frames } = spring(), box = { scrollTop: 0 };
  it.to(box, 'scrollTop', 400);
  frames(12);
  const before = box.scrollTop;
  frames(1);
  const speed = box.scrollTop - before, at = box.scrollTop;
  it.to(box, 'scrollTop', 800);
  frames(1);
  assert.ok(box.scrollTop - at >= speed, 'it never slows down for a step the same way');
});

test('a page that stood still goes on from where it was', () => {
  const { it, frames } = spring(), box = { scrollTop: 0 };
  it.to(box, 'scrollTop', 400);
  frames(6);
  const at = box.scrollTop;
  frames(1, 500);
  assert.ok(box.scrollTop - at < 120, `${box.scrollTop - at} in one picture`);
});

test('a finger on the screen stops it where it is', () => {
  const { it, frames } = spring(), box = { scrollTop: 0 };
  it.to(box, 'scrollTop', 400);
  frames(8);
  const at = box.scrollTop;
  it.stop();
  frames(20);
  assert.equal(box.scrollTop, at);
  assert.equal(it.on(box), false);
});

test('at once when asked, and a list that\'s there already isn\'t touched', () => {
  const { it, idle } = spring();
  let set = 0, at = 120;
  const box = { get scrollLeft() { return at; }, set scrollLeft(x) { at = x; set++; } };
  it.to(box, 'scrollLeft', 120, true);
  it.to(box, 'scrollLeft', 120);
  assert.deepEqual([set, idle()], [0, true]);
  it.to(box, 'scrollLeft', 300, true);
  assert.deepEqual([at, set, idle()], [300, 1, true]);
});

test('other systems don\'t have it', () => {
  assert.equal(spring(60, 'android').it, undefined);
});

// A page of Big Picture `long` high in a region 684 high, with tv.js's scrolling.
function page({ long = 3000, view = 'discover' } = {}) {
  const heard = {}, rail = { hidden: true, clientHeight: 624, firstChild: { style: {} } };
  const st = {};
  const reg = { clientHeight: 684, scrollHeight: long, scrollTop: 0, parentElement: st, classList: { contains: (k) => k === 'tv-region' } };
  const sc = { style: {}, parentElement: reg };
  const { it, frames } = spring();
  const c = vm.createContext({
    TV: { view, scrollY: 0 }, heldMax: null, grown: 0, window: { iosGlide: it }, ios: () => true, calm: () => false,
    root: { addEventListener: (name, f) => { heard[name] = f; } }, stage: () => st, growDown: () => { c.grown++; }, growAtRest: () => {},
    $: (q) => (q.includes('#tv-scroll') ? sc : q === ':scope > .tv-rail' ? rail : null),
  });
  const listens = tv.match(/^ {2}root\.addEventListener\('scroll', [^]*?^ {2}\}, true\);/m)[0];
  vm.runInContext(line('const scrollMax =') + line('const glide =') + ['rail', 'setScroll', 'clearTop', 'scrollPage', 'holdStill'].map(fn).join('\n') + listens, c);
  // What the web view does when a list has moved.
  const moved = (y) => { if (y !== undefined) reg.scrollTop = y; heard.scroll({ target: reg }); };
  return { c, reg, sc, frames, moved, rail };
}

test('the page is scrolled, never moved by a transform', () => {
  const { c, reg, sc } = page();
  c.setScroll(500, true);
  assert.deepEqual([reg.scrollTop, c.TV.scrollY, sc.style.transform], [500, 500, undefined]);
  c.setScroll(9999, true);
  assert.equal(reg.scrollTop, 3000 - 684, 'to its end');
});

test('a finger\'s scrolling is where the page is, and more of a long list comes as it goes', () => {
  const { c, moved, rail } = page();
  moved(700);
  assert.deepEqual([c.TV.scrollY, c.grown], [700, 1]);
  assert.match(rail.firstChild.style.transform, /translateY\([1-9]\d*px\)/);
  moved(-40);
  assert.equal(c.TV.scrollY, 0, 'pulled past its top it\'s still at its top');
});

test('while the controller moves the page, where it\'s going counts', () => {
  const { c, reg, frames, moved } = page();
  c.setScroll(800);
  frames(5);
  moved();
  assert.ok(reg.scrollTop > 0 && reg.scrollTop < 800);
  assert.equal(c.TV.scrollY, 800);
  c.holdStill();
  assert.equal(c.TV.scrollY, reg.scrollTop, 'until a finger stops it');
});

test('a game picked with a finger stays under it: the page isn\'t scrolled for the focus', () => {
  const c = vm.createContext({ TV: { view: 'library' }, scrolled: 0, focused: () => null, growGrid() {}, edBar() {}, setView: () => false, conTipSide() {}, keepInView: () => { c.scrolled++; } });
  vm.runInContext(fn('focus'), c);
  const el = { classList: { add() {}, contains: () => false }, dataset: {} };
  c.focus(el, false, true);
  assert.equal(c.scrolled, 0);
  c.focus(el);
  assert.equal(c.scrolled, 1, 'the controller\'s focus is always brought into view');
});

// Back on a page: the row's game sits at `left` of a region 1,744 wide.
function back(left) {
  const view = { scrollLeft: 0 }, box = (l, t, w, h) => ({ left: l, top: t, right: l + w, bottom: t + h });
  const reg = { getBoundingClientRect: () => box(0, 124, 1744, 684) };
  const el = { closest: (q) => (q === '.tv-rowview' ? view : reg), getBoundingClientRect: () => box(left, 300, 212, 318) };
  const c = vm.createContext({ focused: () => el, went: [], setScroll: (y) => c.went.push(y), keepInView: () => c.went.push('moved'), r0: (e) => e.getBoundingClientRect(), glide: (b, way, to) => { b[way] = to; } });
  vm.runInContext(fn('putBack') + fn('seen'), c);
  c.putBack({ y: 640, x: 910 });
  return { row: view.scrollLeft, went: [...c.went] };
}

test('Back finds the page and the row where the finger left them', () => {
  assert.deepEqual(back(400), { row: 910, went: [640] });
  assert.deepEqual(back(2400), { row: 910, went: [640, 'moved'] }, 'moved only when the game isn\'t in view there');
});

test('a direction held down never leaves the page far behind', () => {
  const { it, frames } = spring(), box = { scrollTop: 0 }, row = 290, behind = [];
  for (let n = 1; n <= 10; n++) {
    behind.push(n * row - box.scrollTop);
    it.to(box, 'scrollTop', n * row);
    frames(14); // a held direction steps every 120 ms
  }
  assert.ok(Math.max(...behind) < row * 1.4, `at most this far to go right after a step: ${Math.max(...behind)}`);
});
