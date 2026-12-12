// Accent Color in the phone's own Big Picture, shared with the full one: Game Art (the default)
// takes the colour of the game in view, Teal is the launcher's own, Purple/Orange/Pink stay put.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.js'), 'utf8');

function tone(ui, toneOf) {
  const start = phone.indexOf('  const ACCENTS = {');
  const end = phone.indexOf('  function bpBg(a) {');
  const props = {}, cls = new Set();
  const box = { dataset: {}, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) }, style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } } };
  const ctx = { ui: () => ui, N_: (s) => s, el: { bp: box }, bp: {}, window: { tvToneOf: toneOf } };
  vm.runInNewContext(phone.slice(start, end) + ';this.bpTone = bpTone;', ctx);
  return { run: (a) => ctx.bpTone(a), props, cls };
}

test('a picked colour paints the accent; Teal is the launcher\'s own', () => {
  const t1 = tone({ tv_accent: 'purple' });
  t1.run({ id: 'x' });
  assert.equal(t1.props['--acc'], 'hsl(268 80% 64%)');
  assert.ok(t1.cls.has('tone'));
  const t2 = tone({ tv_accent: 'teal' });
  t2.run({ id: 'x' });
  assert.equal(t2.props['--acc'], undefined);
  assert.ok(!t2.cls.has('tone'));
});

test('Game Art takes the game\'s colour, and a grey cover keeps the launcher\'s own', async () => {
  const t1 = tone({}, () => Promise.resolve({ h: 215, s: 70 }));
  t1.run({ id: 'sonic' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t1.props['--acc'], 'hsl(215 70% 64%)');
  const t2 = tone({}, () => Promise.resolve({ h: 215, s: 12, grey: true }));
  t2.run({ id: 'grey' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t2.props['--acc'], undefined);
});

test('the full Big Picture shares its reading of a cover\'s colour, and nothing else changes there', () => {
  assert.match(tv, /window\.tvToneOf = toneOf;/);
  assert.match(phone, /function bpBg\(a\) \{\n    bpTone\(a\);/);
  assert.match(phone, /case 'accent': \{ buzz\('tab'\); await save\('tv_accent', ACCENT_KEYS/);
});

test('the focus rings and the main button use the accent', () => {
  assert.match(css, /--acc:#34F2E8;--accg:rgba\(52,242,232,\.6\);/);
  assert.match(css, /\.ph-bp\.pad \.ph-bpgrid \.ph-bpon \.ph-cover\{box-shadow:0 0 0 3px var\(--acc\)\}/);
  assert.match(css, /\.ph-bp\.tone \.ph-btn\.pri\{background:var\(--acc\);/);
});
