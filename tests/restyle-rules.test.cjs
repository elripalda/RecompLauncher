// Two kinds of style rule have the web view work out the look of a whole page again on every small
// change in it, which made Big Picture stutter on phones: one that reads what's in `style` (written
// all the time, by everything that moves), and one on the page's root that looks for something
// anywhere inside it (body:has(...)). A class put on by the code that knows says the same for nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../ui');
// Every selector in the launcher's styles, with where it is.
function selectors() {
  const found = [];
  for (const file of fs.readdirSync(ui).filter((f) => f.endsWith('.css'))) {
    const css = fs.readFileSync(path.join(ui, file), 'utf8').replace(/\/\*[^]*?\*\//g, '');
    for (const [, list] of css.matchAll(/([^{}]+)\{/g)) if (!list.trim().startsWith('@')) found.push(`${file}: ${list.trim()}`);
  }
  return found;
}

test('no rule reads what is in an element\'s style', () => {
  assert.deepEqual(selectors().filter((s) => /\[style/.test(s)), []);
});

test('no rule on the page\'s root looks for something anywhere inside it', () => {
  assert.deepEqual(selectors().filter((s) => /(?:\bbody|\bhtml|:root|#phone|#tv)[\w.#-]*:has\(/.test(s)), []);
});

const tv = fs.readFileSync(path.join(ui, 'tv.js'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.startsWith('  ' + start)) + '\n';

// A Cover Flow box, turned by the right stick.
function box() {
  const cls = new Set();
  return { style: { transform: '' }, classList: { toggle: (k, on) => (on ? cls.add(k) : cls.delete(k)), contains: (k) => cls.has(k) } };
}

test('the box in front is marked as turned only while the right stick turns it', () => {
  const front = box(), next = box(), row = { isConnected: true, box: front };
  const c = vm.createContext({
    FLOW: { row }, TV: { on: true }, TILT: { raf: 0, x: 0, y: 0, mouseAt: -9999, stick: [1, 0] }, $: () => row.box,
    performance: { now: () => 0 }, leaveToCore: () => true, askRightStick() {}, setTimeout() {}, requestAnimationFrame() {}, tiltStart() {},
  });
  vm.runInContext(line('const REST =') + fn('tiltTick'), c);
  c.tiltTick();
  assert.match(front.style.transform, /rotateY/);
  assert.ok(front.classList.contains('tilt'));
  // Another box comes to the front, with the stick let go.
  row.box = next;
  c.TILT.stick = [0, 0];
  for (let i = 0; i < 60; i++) c.tiltTick();
  for (const b of [front, next]) {
    assert.equal(b.style.transform, '');
    assert.ok(!b.classList.contains('tilt'));
  }
});
