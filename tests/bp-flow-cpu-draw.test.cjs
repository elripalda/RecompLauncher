// Cover Flow in Big Picture where the web view draws on the processor (body.cpu-draw): every step of
// its glide paints the whole row of cases again, so there a move lands on the next game at once. With a
// graphics card it keeps its glide.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const cpuDrawLine = tv.match(/^ {2}const cpuDraw = .*$/m)[0];

// tv.js's own flowLayout in a page whose body has the classes given: Cover Flow showing three games,
// the first in front. Painting the row and starting a glide are counted, not drawn.
function coverFlow(classes) {
  const row = {};
  const cases = ['a', 'b', 'c'].map((id) => ({ dataset: { hero: id }, closest: () => row }));
  const seen = { painted: 0, glides: 0 };
  const c = vm.createContext({
    document: { body: { classList: { contains: (k) => classes.includes(k) } } },
    FLOW: { pos: 0, target: 0, raf: 0, row, items: cases, last: 0 },
    TV: {},
    S: { library: {} },
    root: {},
    $: () => null,
    $$: () => cases,
    lighter: () => false,
    still: () => classes.includes('still'),
    flowStop: () => {},
    cancelAnimationFrame: () => {},
    clearTimeout: () => {},
    setTimeout: () => 0,
    flowSize: () => true,
    flowSizeAsk: () => {},
    flowPaint: () => { seen.painted++; return true; },
    flowTick: () => {},
    requestAnimationFrame: () => { seen.glides++; return 1; },
    preload: () => {},
    heroOf: () => '',
    libAppOf: () => ({ name: '' }),
    tiltStart: () => {},
  });
  vm.runInContext(cpuDrawLine + '\n' + fn(tv, 'flowLayout', '  '), c);
  return { c, cases, seen };
}

test('on a graphics card a move along Cover Flow glides to the next game', () => {
  const { c, cases, seen } = coverFlow([]);
  c.flowLayout(cases[1], false);
  assert.equal(c.FLOW.target, 1);
  assert.equal(c.FLOW.pos, 0);
  assert.equal(seen.glides, 1);
});

test('drawn on the processor, a move along Cover Flow lands on the next game at once', () => {
  const { c, cases, seen } = coverFlow(['cpu-draw']);
  c.flowLayout(cases[1], false);
  assert.equal(c.FLOW.pos, 1);
  assert.equal(seen.painted, 1);
  assert.equal(seen.glides, 0);
});
