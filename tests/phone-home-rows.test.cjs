// Home Rows on phones: which rows Home shows and their order, for the phone layout's Home and for
// the phone's own Big Picture, each kept on its own.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

function rows(ui = {}) {
  const start = phone.indexOf('  const ROWS = {');
  const end = phone.indexOf('  // The list of rows, each with a switch');
  assert.ok(start > 0 && end > start);
  const ctx = { ui: () => ui, N_: (s) => s, IOS: false };
  vm.runInNewContext(phone.slice(start, end) + ';this.rowOrder = rowOrder; this.shownRows = shownRows; this.myRows = myRows;', ctx);
  return ctx;
}

test('nothing picked: every row, in the usual order', () => {
  const r = rows();
  assert.deepEqual([...r.shownRows('home')], ['continue', 'trend', 'popular', 'easy', 'updated', 'new', 'played', 'genres']);
  assert.deepEqual([...r.shownRows('bp')], ['cont', 'trend', 'saved', 'upd', 'new', 'pop']);
});

test('the player\'s order first, rows they never placed after, hidden ones out', () => {
  const r = rows({ phone_home_rows: { order: ['popular', 'continue'], hide: ['easy'] } });
  assert.deepEqual([...r.shownRows('home')], ['popular', 'continue', 'trend', 'updated', 'new', 'played', 'genres']);
  // Big Picture keeps its own.
  assert.deepEqual([...r.shownRows('bp')], ['cont', 'trend', 'saved', 'upd', 'new', 'pop']);
});

test('a row name the launcher no longer has is ignored', () => {
  const r = rows({ phone_bp_rows: { order: ['gone', 'new'], hide: ['old'] } });
  assert.deepEqual([...r.myRows('bp').order], ['new']);
  assert.deepEqual([...r.myRows('bp').hide], []);
  assert.equal(r.shownRows('bp')[0], 'new');
});

test('Home and Big Picture draw their rows in that order, and Settings opens the list', () => {
  assert.match(phone, /\$\{shownRows\('home'\)\.map\(\(k\) => \{/);
  assert.match(phone, /const mine = shownRows\('bp'\);\n    return rows\.filter\(\(r\) => mine\.includes\(r\[0\]\) && r\[2\]\.length\)\.sort/);
  assert.match(phone, /data-act="rows" data-kind="home"/);
  assert.match(phone, /data-act="rows" data-kind="bp"/);
  assert.match(phone, /if \(key\.startsWith\('row:'\)\) \{/);
  assert.match(phone, /case 'row-reset': buzz\(\); return saveRows\(b\.dataset\.kind, \[\], \[\], ''\);/);
});
