// The spinner at the end of a long list turns only while it's on screen. Below the fold of Catalog's
// All games (and Home's genre rows), in tabs kept drawn beside the one showing, it turned out of
// sight all the time: on the S24+, a quarter of a core on Home, Catalog and Library with nobody
// touching the phone, until the launcher went idle.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const piece = phone.match(/^ {2}const moreIO = [^]*?^ {2}function watchMore\([^]*?^ {2}}$/m)[0];

function el() {
  const cls = new Set(['ph-gridmore']);
  return { isConnected: true, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), has: (c) => cls.has(c) } };
}
function setup(withIO) {
  const watched = [];
  let cb = null;
  const IO = withIO ? class { constructor(f) { cb = f; } observe(x) { watched.push(x); } unobserve(x) { watched.splice(watched.indexOf(x), 1); } } : undefined;
  const c = vm.createContext({ IntersectionObserver: IO });
  vm.runInContext(`${piece}; this.watchMore = watchMore;`, c);
  return { watchMore: c.watchMore, watched, see: (x, on) => cb([{ target: x, isIntersecting: on }]) };
}

test('paused until it comes on screen, and again once it leaves', () => {
  const { watchMore, watched, see } = setup(true);
  const x = el();
  watchMore({ querySelectorAll: () => [x] });
  assert.deepEqual(watched, [x]);
  assert.equal(x.classList.has('near'), false);
  see(x, true);
  assert.equal(x.classList.has('near'), true);
  see(x, false);
  assert.equal(x.classList.has('near'), false);
});

test('a redraw keeps it turning while it is on screen, and a gone one stops being watched', () => {
  const { watchMore, watched, see } = setup(true);
  const x = el();
  watchMore({ querySelectorAll: () => [x] });
  see(x, true);
  x.classList.toggle('near', false); // the redraw puts the class back as the HTML has it
  watchMore({ querySelectorAll: () => [x] });
  assert.equal(x.classList.has('near'), true);
  x.isConnected = false;
  watchMore({ querySelectorAll: () => [] });
  assert.deepEqual(watched, []);
});

test('without IntersectionObserver it simply turns', () => {
  const { watchMore } = setup(false);
  const x = el();
  watchMore({ querySelectorAll: () => [x] });
  assert.equal(x.classList.has('near'), true);
});

test('every page is watched as it is drawn, and the spinner rests out of sight', () => {
  assert.match(phone, /function paint\(node, html\) \{[^}]*\n {4}watchMore\(node\);/);
  assert.match(css, /\.ph-gridmore:not\(\.near\) \.ph-spin\{animation-play-state:paused\}/);
});
