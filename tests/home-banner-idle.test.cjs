// Home's featured banner turns to its next slide every 8 seconds, and each new slide eases its
// picture in over those 8 seconds, so a banner that keeps turning keeps the page drawing. Once
// nobody has touched the launcher for a minute (body.idle) it rests, as it does behind other windows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/app.css'), 'utf8');
const timer = app.match(/^setInterval\(\(\) => \{\n {2}const s = \$\('#slider'\);[^]*?^\}, 8000\);/m)[0];

function turnsWith(classes) {
  let tick = null, turned = 0;
  const c = vm.createContext({
    setInterval: (f) => { tick = f; },
    $: (q) => (q === '#slider' ? { matches: () => false } : null),
    windowInFront: () => true,
    S: { away: false, running: new Set(), slide: 0 },
    document: { body: { classList: { contains: (k) => classes.includes(k) } } },
    showSlide: () => { turned++; },
  });
  vm.runInContext(timer, c);
  tick();
  return turned;
}

test('the banner turns while someone is using the launcher', () => {
  assert.equal(turnsWith([]), 1);
});

test('the banner rests once the launcher is idle', () => {
  assert.equal(turnsWith(['idle']), 0);
});

test("an idle launcher doesn't ease the banner's picture either", () => {
  assert.match(css, /body\.idle \.slide>\.bg\{transition:none\}/);
});
