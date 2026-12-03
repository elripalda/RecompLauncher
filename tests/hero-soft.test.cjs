// Art much smaller than the game page's (taller since #950) art space looked blurry stretched out:
// it's softened into a backdrop instead.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/app.css'), 'utf8');

const body = app.match(/^function heroSoft\(im\) \{[\s\S]*?^\}$/m)[0];
const heroSoft = new Function(`${body} return heroSoft;`)();
const img = (natural, shown, isHero = true) => {
  const set = new Set();
  return { naturalWidth: natural, clientWidth: shown, matches: () => isHero, classList: { toggle: (c, on) => (on ? set.add(c) : set.delete(c)), has: (c) => set.has(c) }, set };
};

test('a picture stretched past what it holds is softened', () => {
  const im = img(460, 1400);
  heroSoft(im);
  assert.ok(im.set.has('soft'));
});

test('a picture big enough for the space stays sharp', () => {
  const im = img(1920, 1400);
  heroSoft(im);
  assert.ok(!im.set.has('soft'));
});

test('only the game page art, and only once it has a size', () => {
  const other = img(100, 1400, false);
  heroSoft(other);
  assert.ok(!other.set.has('soft'));
  const notYet = img(0, 1400);
  heroSoft(notYet);
  assert.ok(!notYet.set.has('soft'));
});

test('it runs when the art arrives and survives a redraw', () => {
  assert.match(app, /LOADED\.add\(e\.target\.getAttribute\('src'\)\); heroSoft\(e\.target\); \} \}, true\);/);
  assert.match(app, /if \(soft && !o\.classList\.contains\('soft'\)\) o\.classList\.add\('soft'\);/);
  assert.match(css, /\.gp-hero>img\.soft\{filter:blur\(14px\)/);
});
