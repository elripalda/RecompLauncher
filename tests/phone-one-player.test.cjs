// The number under a phone game's picture reads "1 Player" when one person has played it, not "1 Players".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const js = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const dir = path.join(__dirname, '..', 'ui/i18n');

test('the stat says Player for exactly one', () => {
  assert.match(js, /Number\(a\.players\) === 1 \? t\('Player'\) : t\('Players'\)/);
});

test('every language that has Players has Player too', () => {
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (d.Players) assert.ok(d.Player, f);
  }
});
