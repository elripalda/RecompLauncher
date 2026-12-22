// The number under a game in a phone list is the one the list is sorted by: downloads for Popular
// (and console pages), players for Most Played.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

// The real listLine, with the few helpers it calls stood in.
const body = phone.match(/^  function listLine\([\s\S]*?^  \}$/m)[0];
const lineOn = (IOS) => new Function('IOS', 'pref', 'tn', 'tf', 'fmtN', 'conMark', 'consoleHTML', 'esc', `${body} return listLine;`)(
  IOS, { sort: () => 'dl' }, (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), (s, v) => s.replace('{n}', v.n), String, () => '', (a) => a.con, String);
const game = { con: 'N64', players: 30, downloads: 1200 };

test('the line follows the sort', () => {
  assert.match(phone, /function listLine\(a, by = pref\.sort\(\) === 'played' \? 'players' : 'dl'\) \{/);
  assert.equal(lineOn(false)(game, 'dl'), 'N64 · 1200 downloads');
  assert.equal(lineOn(false)(game, 'players'), 'N64 · 30 players');
});

test('on an iPhone the line is the console alone, so it fits under a cover', () => {
  assert.equal(lineOn(true)(game, 'dl'), 'N64');
  assert.equal(lineOn(true)(game, 'players'), 'N64');
});

test('console pages are ranked by downloads and say downloads', () => {
  assert.match(phone, /c\.list\.map\(\(a\) => card\(a, listLine\(a, 'dl'\)\)\)/);
  assert.match(phone, /list: list\.sort\(byDl\)/);
});

test('no Easy Setup disc on an iPhone\'s covers: Easy Setup isn\'t there', () => {
  const dot = (IOS) => new Function('IOS', 'needsCopy', 't', 'ROW_TITLE', 'DISC_S', 'esc', `${phone.match(/^  const easyDot = .*$/m)[0]} return easyDot;`)(IOS, () => true, String, { easy: 'Easy Setup' }, '<svg/>', String);
  assert.match(dot(false)({ id: 'a' }), /class="ph-easy"/);
  assert.equal(dot(true)({ id: 'a' }), '');
});
