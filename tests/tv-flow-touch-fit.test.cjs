const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const js = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.css'), 'utf8');

test('Cover Flow: a sideways drag moves the row and lets go on the nearest case', () => {
  assert.match(js, /at\.row\.classList\.contains\('tv-flow-row'\)/);
  assert.match(js, /if \(at\.flow\) \{ FLOW\.pos = at\.flow\.p0 - at\.dx \/ at\.flow\.step; flowPaint\(\); return; \}/);
  assert.match(js, /const el = FLOW\.items\[Math\.max\(0, Math\.min\(n - 1, Math\.round\(go\)\)\)\];\s*if \(el\) focus\(el\);/);
});

test('Cover Flow: drawn down on a short stage so the case and its caption fit between the bars', () => {
  assert.match(js, /st\.style\.setProperty\('--fk', Math\.min\(flowMax, Math\.max\(0\.5, \(H - 256\) \/ 800\)\)\.toFixed\(3\)\);/);
  // Only an iPad's taller stage draws it up (tests/ios-full-big-picture.test.cjs); everywhere else the most is 1.
  assert.match(js, /const flowMax = ios\(\) \? Math\.max\(1, H \/ h\) : 1;/);
  assert.match(css, /\.tv-flow-row\{transform-origin:50% 0;scale:var\(--fk,1\) var\(--fk,1\) var\(--fk,1\);/);
  assert.match(css, /\.tv-flow-cap\{top:calc\(\(var\(--H,1080px\) - 216px - 738px \* var\(--fk,1\)\) \/ 2 \+ 662px \* var\(--fk,1\)\)\}/);
  // At full height (1080) nothing changes.
  assert.equal(Math.min(1, (1080 - 256) / 800), 1);
});
