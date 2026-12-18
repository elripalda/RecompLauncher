// The phone's review score for this version says every version's beside it, so its count and score
// don't look wrong next to All Reviews and the Versions list (every version's).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

test("this version's score names every version's too", () => {
  const fn = phone.match(/function revScore\(rep\) \{[^]*?\n  \}\n/)[0];
  assert.match(fn, /sc\.cur \? tf\('All versions: \{pct\}%', \{ pct: sc\.all\.pct\('runs'\) \}\) : ''/);
});
