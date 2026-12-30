// The number under a game in a phone list is the one the list is sorted by: downloads for Popular
// (and console pages), players for Most Played.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

const body = phone.match(/function listLine\([\s\S]*?\n  \}/)[0].replace(/\r/g, '');
const lineOf = (sort) => new Function('pref', 'tn', 'tf', 't', 'fmtN', 'conMark', 'consoleHTML', 'esc', `${body}; return listLine;`)(
  { sort: () => sort }, (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), (s, v) => s.replace('{n}', v.n), (s) => s, String, () => '', (a) => a.console, (s) => s);
const game = { console: 'N64', downloads: 500, players: 7 };

test('sorted by Popular, the line says downloads', () => {
  assert.equal(lineOf('popular')(game), 'N64 · 500 downloads');
});

test('sorted by Most Played, the line says players', () => {
  assert.equal(lineOf('played')(game), 'N64 · 7 players');
});

test('a game that is not out says Coming Soon', () => {
  assert.equal(lineOf('popular')({ console: 'N64', soon: true }), 'N64 · Coming Soon');
});

test('console pages are ranked by downloads and say downloads', () => {
  assert.match(phone, /c\.list\.map\(\(a\) => card\(a, listLine\(a, 'dl'\)\)\)/);
  assert.match(phone, /list: list\.sort\(byDl\)/);
});
