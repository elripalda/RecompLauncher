const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

// Leaving Big Picture threw "Cannot read properties of null (reading 'querySelector')" every time:
// the tab bar's ResizeObserver fired after the stage was gone.
test('leaving Big Picture stops watching the tab bar', () => {
  const clears = tv.match(/TV\.on = false;\n\s*unwatchNav\(\);\n\s*root\.innerHTML = '';/g) || [];
  assert.equal(clears.length, 2, 'both ways out (desktop and Android) let go of it before the stage goes');
  assert.match(tv, /function unwatchNav\(\) \{\n\s*if \(navRO\) navRO\.disconnect\(\);\n\s*navSeen = null;/);
});

test('the tab pill does nothing when there is no stage', () => {
  assert.match(tv, /function moveTabPill\(slide\) \{\n[^\n]*\n\s*const st = stage\(\);\n\s*if \(!st\) return;/);
  assert.match(tv, /function watchNav\(\) \{\n\s*const st = stage\(\);\n\s*if \(!st\) return;/);
});
