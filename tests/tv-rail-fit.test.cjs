// Big Picture's page scroll and the slim rail at its right edge. A page that fits doesn't scroll
// and shows no rail: Cover Flow is exactly as tall as the region, and the 40 px of room added past
// a page's end used to give it a scroll and a rail with nothing to scroll to. A long page keeps both.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';

// The page: a region of a given height holding the scrolling page (#tv-scroll) of another.
function page(regionH, pageH, view = 'library') {
  const rail = { hidden: false, clientHeight: regionH - 60, firstChild: { style: {} } };
  let railMade = null;
  const reg = { clientHeight: regionH, append: (el) => { railMade = el; } };
  const sc = { scrollHeight: pageH, parentElement: reg, style: {} };
  const c = vm.createContext({
    TV: { view }, heldMax: null, root: {},
    $: (sel) => (sel.includes('#tv-scroll') ? sc : sel === ':scope > .tv-rail' ? railMade : null),
    document: { createElement: () => Object.assign(rail, { setAttribute() {}, set innerHTML(v) {} }) },
    requestAnimationFrame: () => {},
  });
  vm.runInContext(line('const scrollMax =') + fn('rail') + fn('setScroll'), c);
  return { c, sc, rail: () => railMade };
}

test('Cover Flow (a page exactly as tall as its region) doesn\'t scroll and shows no rail', () => {
  const p = page(864, 864);
  p.c.setScroll(200, true);
  assert.equal(p.c.TV.scrollY, 0);
  assert.equal(p.sc.style.transform, 'translateY(0px)');
  assert.equal(p.rail(), null, 'no rail made');
});

test('a shorter page doesn\'t scroll either', () => {
  const p = page(864, 700);
  p.c.setScroll(50, true);
  assert.equal(p.c.TV.scrollY, 0);
  assert.equal(p.rail(), null);
});

test('a long page scrolls to its end and 40 px past it, with the rail showing where you are', () => {
  const p = page(864, 1500);
  p.c.setScroll(10000, true);
  assert.equal(p.c.TV.scrollY, 1500 - 864 + 40);
  const r = p.rail();
  assert.ok(r && r.hidden === false);
  assert.match(r.firstChild.style.transform, /^translateY\(\d+px\)$/);
  assert.ok(parseInt(r.firstChild.style.height, 10) >= 48);
});

test('a page one pixel too tall still scrolls, and Home never shows the rail', () => {
  const p = page(864, 865);
  p.c.setScroll(1000, true);
  assert.equal(p.c.TV.scrollY, 41);
  const h = page(864, 1500, 'home');
  h.c.setScroll(100, true);
  assert.equal(h.rail(), null);
});
