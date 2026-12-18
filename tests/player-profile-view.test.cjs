// Another player's profile, opened from the leaderboard: on the phone layout every other player's
// row opens their profile, and the player's own row is just there.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');

const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const src = read('phone.js').match(/^ {2}const lbRow = \(u\) => \(r\) => \{[\s\S]*?^ {2}\};$/m)[0];
const lbRow = new Function('esc', 'fmtN', 'ic', `${src}\nreturn lbRow;`)(esc, (n) => String(n), (k) => `<i ${k}>`);
const me = { username: 'ruben' };

test("another player's row opens their profile", () => {
  const html = lbRow(me)({ rank: 2, username: 'Mila', points: 10985 });
  assert.match(html, /^<button type="button" class="ph-press" data-sub="player" data-k="Mila"/);
  assert.match(html, /<b>Mila<\/b><em>10985<\/em>/);
});

test("the player's own row is marked and opens nothing", () => {
  const html = lbRow(me)({ rank: 3, username: 'ruben', points: 9170 });
  assert.equal(html, '<div class="you"><span>3</span><b>ruben</b><em>9170</em></div>');
});

test('a name is escaped where it goes into the page', () => {
  const html = lbRow(me)({ rank: 4, username: 'a"b', points: 1 });
  assert.ok(html.includes('data-k="a&quot;b"') && !html.includes('data-k="a"b"'));
});

