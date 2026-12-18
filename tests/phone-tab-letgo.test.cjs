// Memory on a phone: only the tab showing and its neighbours are drawn ahead, and a tab out of sight
// for a minute lets go of its page and pictures, to be drawn again at the same place when it comes near.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const fn = (name) => { const i = phone.indexOf(`function ${name}(`); assert.ok(i > 0, name); return phone.slice(i, phone.indexOf('\n  }\n', i)); };

test('tabs never visited are not drawn ahead', () => {
  const d = fn('drawLater');
  assert.match(d, /const near = \[P\.tab, \.\.\.neighbours\(\)\]\.find\(\(k\) => stale\.has\(k\)\);\s*if \(!near\) return;/);
  assert.doesNotMatch(d, /\[\.\.\.stale\]\[0\]/);
  assert.match(fn('setPager'), /for \(const k of near\) if \(stale\.has\(k\)\) drawLater\(\);/);
});

test('a tab away for a minute lets go of its page, keeping its place', () => {
  assert.match(phone, /const AWAY = 60000, away = \{\};/);
  const g = fn('letGo');
  assert.match(g, /const now = Date\.now\(\), near = bp \? new Set\(\) : new Set\(\[P\.tab, \.\.\.neighbours\(\)\]\);/);
  assert.match(g, /if \(now - away\[k\] < AWAY \|\| !v\.childNodes\.length\) continue;/);
  assert.match(g, /if \(v\.scrollTop\) v\.dataset\.y = String\(v\.scrollTop\);\s*v\.innerHTML = '';\s*stale\.add\(k\);/);
  assert.match(phone, /setInterval\(\(\) => \{ if \(P\.on && el && el\.pager\) letGo\(\); \}, 20000\);/);
});

test('drawn again, it goes back where it was', () => {
  assert.match(fn('drawView'), /if \(v\.dataset\.y\) \{ v\.scrollTop = Number\(v\.dataset\.y\); delete v\.dataset\.y; \}/);
});
