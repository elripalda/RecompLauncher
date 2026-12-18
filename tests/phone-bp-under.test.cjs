// While phone Big Picture is open, the phone layout under it (its menu, pages, download bar) is
// inert: out of reach of taps and focus, and not read out by screen readers. It comes back on leaving.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const fn = (name) => { const i = phone.indexOf(`function ${name}(`); assert.ok(i > 0, name); return phone.slice(i, phone.indexOf('\n  }\n', i)); };

test('the phone layout under Big Picture is inert', () => {
  assert.match(fn('under'), /for \(const x of \[\$\('\.ph-base', el\.ui\), el\.mini, el\.nav, el\.sp, el\.so, el\.gp, el\.edge\]\) if \(x\) x\.inert = on;/);
  assert.match(fn('bpEnter'), /root\.classList\.add\('ph-bpon'\);\s*under\(true\);/);
});

test('it comes back when Big Picture closes, either way', () => {
  assert.match(fn('bpLeave'), /under\(false\);\s*refresh\(\);/);
  assert.match(fn('bpStyleSwap'), /under\(false\);\s*root\.classList\.remove\('ph-bpon'\);/);
});

test("sheets stay usable in Big Picture", () => {
  assert.doesNotMatch(fn('under'), /el\.sheet|el\.scrim/);
});
