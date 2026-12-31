// A game played only for a moment has no session the launcher could count yet: its phone page shows
// just the time played, not "Sessions 0" and "This Week: Not yet" beside "Under a minute".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8').replace(/\r\n/g, '\n');
const phone = read('phone.js'), games = read('games.js'), css = read('phone.css');
const NOW = Math.floor(Date.now() / 1000);

// The phone's box for a game, from phone.js and games.js themselves.
function load(game, cloudPlay = null) {
  const c = vm.createContext({
    S: { library: { game }, cloudPlay }, PT_IC: { all: '', week: '', month: '', ses: '', long: '' }, t: (s) => s, esc: String, fmtNum: String,
    fmtTimeShort: (s) => `${s} s`, playedFor: (p) => `${p.played_secs} s`, index: () => ({ titles: new Map() }), gamesOf: () => [],
  });
  const kept = games.slice(games.indexOf('// One session as [start, secs]'), games.indexOf('// What the core is asked with a game\'s id.'));
  vm.runInContext(require('./play-order.cjs') + kept + phone.match(/^  function playBox\([^]*?^  }/m)[0], c);
  return c;
}
const box = (c) => c.playBox({ id: 'game' });
const labels = (html) => [...html.matchAll(/<div><span>([^<]*)<\/span>/g)].map((m) => m[1]);

test('without a counted session only the time played shows', () => {
  const html = box(load({ id: 'game', last_played: NOW, played_secs: 20 }));
  assert.deepEqual(labels(html), ['Played']);
  assert.match(html, /<b>20 s<\/b>/);
  assert.match(html, /class="ph-play one"/);
});

test('with sessions it still shows all five numbers', () => {
  const html = box(load({ id: 'game', last_played: NOW, played_secs: 600, sessions: [[NOW - 600, 600]] }));
  assert.deepEqual(labels(html), ['Played', 'This Week', 'This Month', 'Sessions', 'Longest']);
  assert.match(html, /class="ph-play"/);
});

test('a game never played has no box', () => {
  assert.equal(box(load({ id: 'game' })), '');
});

test('an open page gets the time when the account\'s time comes in', () => {
  const c = load({ id: 'game' });
  const page = { dataset: { playbox: 'game' }, html: '' };
  Object.assign(c, { root: { querySelectorAll: () => [page] }, appOf: (id) => ({ id }), paint: (node, html) => { node.html = html; } });
  const repaint = phone.match(/^ {4}for \(const box of root\.querySelectorAll\('\[data-playbox\]'\)\).*$/m)[0];
  vm.runInContext(repaint, c);
  assert.equal(page.html, '');
  c.S.cloudPlay = { games: { game: { secs: 7200, last: NOW } }, titles: {} };
  vm.runInContext(repaint, c);
  assert.match(page.html, /<b>7200 s<\/b>/);
  assert.match(phone, /data-playbox="\$\{id\}">\$\{playBox\(a\)\}<\/div>/, 'the page has the box it looks for');
});

test('a lone tile spans the whole row', () => {
  assert.match(css, /\.ph-play>div:only-child\{grid-column:1\/-1\}/);
});

// On the game page the box is a 3-column table with a filler cell, so a lone tile sat in one
// column with an empty half beside it.
test("on the game page a lone tile isn't left beside an empty filler", () => {
  assert.match(css, /\.ph-gpb \.ph-play\.one\{grid-template-columns:1fr\}/);
  assert.match(css, /\.ph-gpb \.ph-play\.one::after\{display:none\}/);
});
