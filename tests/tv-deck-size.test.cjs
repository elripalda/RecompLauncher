// Big Picture on a Steam Deck (1280x800): the TV stage was shown at two thirds, so its smallest words
// came out at 8 pixels, under the 9 Valve asks for on the Deck (12 recommended). A screen 1280 wide
// or less now draws as a phone held sideways does: Auto a step bigger, Smaller and Larger around it.
// Runs tv.js's own stageSize and fit on a fake screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { withKeyboard } = require('./osk-context.cjs');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';

function screenOf(w, h, { dpr = 1, size, droid = false } = {}) {
  const props = {}, classes = new Set(), style = { setProperty: (k, v) => { props[k] = v; } };
  const st = { style, classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } };
  const c = vm.createContext({
    $: () => null,
    S: { settings: { tv_size: size } },
    TV: {}, CUT: { side: 0 },
    screen: { width: w / dpr, height: h / dpr }, devicePixelRatio: dpr,
    innerWidth: w / dpr, innerHeight: h / dpr,
    root: { clientWidth: w / dpr, clientHeight: h / dpr, style: { setProperty() {} } },
    android: () => droid, zoomed: () => false, stage: () => st,
    setTimeout, clearTimeout,
  });
  withKeyboard(c);
  vm.runInContext(line('const SIZES =') + line('const PHONE =') + line('const PHONE_SIZES =') + line('const smallScreen =') + fn('stageSize') + fn('fit'), c);
  c.fit();
  return { size: JSON.parse(JSON.stringify(vm.runInContext('stageSize()', c))), k: c.TV.k, W: c.TV.w, H: c.TV.h, classes };
}

test('a Steam Deck draws a step bigger: Auto as a phone held sideways, with the steps around it', () => {
  assert.deepEqual(screenOf(1280, 800).size, [1600, 900]);
  assert.deepEqual(screenOf(1280, 800, { size: 'small' }).size, [1840, 1035]);
  assert.deepEqual(screenOf(1280, 800, { size: 'large' }).size, [1480, 832]);
  // Its desktop scaled up (the screen's own pixels count, not the scaled ones).
  assert.deepEqual(screenOf(1280, 800, { dpr: 1.25 }).size, [1600, 900]);
  const d = screenOf(1280, 800);
  assert.equal(d.k, 0.8);
  assert.deepEqual([d.W, d.H], [1600, 1000]);
});

test('TVs and monitors are as they were', () => {
  assert.deepEqual(screenOf(1920, 1080).size, [1920, 1080]);
  assert.deepEqual(screenOf(1366, 768).size, [1920, 1080]);
  assert.deepEqual(screenOf(2560, 1440).size, [2133, 1200]);
  assert.deepEqual(screenOf(3840, 2160).size, [2400, 1350]);
  assert.deepEqual(screenOf(1920, 1080, { size: 'small' }).size, [2400, 1350]);
  const tvFit = screenOf(1920, 1080);
  assert.deepEqual([tvFit.W, tvFit.H, tvFit.classes.has('short'), tvFit.classes.has('narrow')], [1920, 1080, false, false]);
});

test('the smallest words on the Deck are 9 pixels or more now; they were 8', () => {
  const sizes = [...css.matchAll(/font(?:-size)?:[^;}]*?(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1])).filter((n) => n >= 8);
  const smallest = Math.min(...sizes);
  assert.ok(smallest * screenOf(1280, 800).k >= 9, `${smallest}px at ${screenOf(1280, 800).k}`);
  assert.ok(smallest * (800 / 1200) < 9, 'and they were under it on the TV stage');
});

test('a stage under 1080 tall draws Home a size down, so its title clears the bar', () => {
  const d = screenOf(1280, 800);
  assert.ok(d.classes.has('short') && d.classes.has('narrow') && !d.classes.has('shorter'));
  assert.match(css, /\.tv-stage\.short \.tv-home1\{padding-bottom:22px\}/);
});

test('a game page\'s buttons stay on one line beside a narrower panel', () => {
  assert.match(css, /\.tv-stage\.narrow \.tv-game\{grid-template-columns:minmax\(0,1fr\) 500px;gap:48px\}/);
  assert.match(css, /\.tv-game\{display:grid;grid-template-columns:minmax\(0,1fr\) 600px;gap:72px;/);
});
