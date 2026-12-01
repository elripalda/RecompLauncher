const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

// A save going up shows how far it's got in the status line's note ("Uploading… · 42%"), but only
// after a second: most saves are up before then, and 0 to 100 flashing by reads as a glitch.
const account = readFileSync(join(__dirname, '../ui/account.js'), 'utf8');
const between = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const upSrc = between(account, 'function upPercent(', 'function badgeInner(');

function percentAfter(ms, pct) {
  const now = 10000;
  const upProgress = { g: { at: now - ms, pct } };
  const upPercent = runInNewContext(upSrc + '\nupPercent', { upProgress, UP_PCT_AFTER: 1000, Date: { now: () => now } });
  return upPercent('g');
}

test('a save going up for more than a second shows its percentage', () => {
  assert.equal(percentAfter(1500, 42), '42%');
});

test('no percentage in the first second', () => {
  assert.equal(percentAfter(400, 42), '');
});

test('no percentage before the first progress arrives', () => {
  assert.equal(percentAfter(1500, null), '');
});

test('a game with nothing going up shows none', () => {
  const upPercent = runInNewContext(upSrc + '\nupPercent', { upProgress: {}, UP_PCT_AFTER: 1000, Date });
  assert.equal(upPercent('g'), '');
});

test('the percentage is the note only while a save goes up', () => {
  assert.match(account, /b\.mark === 'up' \? upPercent\(sid\)/);
});
