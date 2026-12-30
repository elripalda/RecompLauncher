// The players' leaderboard on the Achievements page (every game together), as the website has it:
// the top three on their calling cards, then the rows. playersBoard runs here as the page runs it,
// with stand-ins for the page's own helpers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
const ach = read('achievements.js');

const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const body = ach.match(/^ {2}function playersBoard\(pb, st\) \{[\s\S]*?^ {2}\}$/m)[0];
const playersBoard = new Function('esc', 't', 'tf', 'fmtNum', 'pfAvatar', 'pfPic', 'profileUrl',
  `${read('badge.js')}\n${body}\nreturn playersBoard;`)(
  esc, (s) => s, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), (n) => Number(n).toLocaleString('en-US'),
  (r, ring, lv, size) => `<av ${esc(r.username)} ${size}>`, (u) => (/^\/media\//.test(String(u || '')) ? 'rlimg://' + u : ''), (n) => 'https://web/u/' + n);

const PLACES = { regions: { eu: 'Europe', na: 'North America' }, countries: [{ code: 'US', name: 'United States', region: 'na' }, { code: 'ES', name: 'Spain', region: 'eu' }, { code: 'DE', name: 'Germany', region: 'eu' }] };
const player = (i, more) => Object.assign({ rank: i, username: 'p' + i, level: 50 - i, mastered: i % 3, points: 10000 - i * 10, score: 20000 - i * 7 }, more);
const BOARD = { board: Array.from({ length: 120 }, (x, i) => player(i + 1)), total: 1240 };
const ST = { by: 'points', region: '', country: '', rows: 50, places: PLACES, mine: null, me: '' };
const count = (html, what) => html.split(what).length - 1;

test('the top three stand on their calling cards and the rest are rows, fifty at a time', () => {
  const b = JSON.parse(JSON.stringify(BOARD));
  Object.assign(b.board[0], { title: { name: 'Completionist', color: '#34F2E8' }, country: { code: 'ES', name: 'Spain', region: 'eu' }, card: { art_small: '/media/profile/card-9.webp', tone: ['#1B2A4A', '#0A101C'] } });
  const { sub, body } = playersBoard(b, ST);
  assert.equal(sub, '1240 players worldwide. Ranked by points from Ranked unlocks.');
  assert.equal(count(body, 'achp-pod-card'), 3);
  assert.match(body, /background-color:#0A101C;background-image:url\('rlimg:\/\/\/media\/profile\/card-9\.webp'\)"><b style="color:#FFC857">1st<\/b><em>Spain<\/em>/);
  assert.match(body, /<av p1 64>.*<strong>p1<\/strong><strong class="achp-pod-val">9,990<\/strong>/s);
  assert.match(body, /<b class="achp-pl-ttl" style="--c:#34F2E8">Completionist<\/b><i><\/i><span>Level 49<\/span>/);
  assert.match(body, /2nd.*3rd/s);
  // Rows 4 to 50, each opening the player's profile, then Show More.
  assert.equal(count(body, 'class="achp-pl-row"'), 47);
  assert.match(body, /data-player="p4">\s*<span class="achp-pl-rank">4<\/span>/);
  assert.ok(!body.includes('>p51<'));
  assert.match(body, /data-ach="pmore"/);
  // Everything showing: no button, and it says the board is the top of a longer list.
  const all = playersBoard(b, Object.assign({}, ST, { rows: 150 })).body;
  assert.ok(!all.includes('pmore'));
  assert.match(all, /These are the top 120 of 1,240 players\./);
});

test('by score the rows carry the score, and the line under the controls says so', () => {
  const { sub, body } = playersBoard(BOARD, Object.assign({}, ST, { by: 'score' }));
  assert.match(sub, /Ranked by score, where rarer unlocks count for more\./);
  assert.match(body, /<strong class="achp-pod-val">19,993<\/strong>/);
  assert.match(body, /<small>score<\/small>/);
  assert.match(body, /<span class="achp-pl-n">Score<\/span>/);
});

test('fewer than three players are plain rows, and players level on the number share a place', () => {
  const two = playersBoard({ board: [player(1), player(2)], total: 2 }, ST).body;
  assert.ok(!two.includes('achp-pod'));
  assert.equal(count(two, 'class="achp-pl-row"'), 2);
  const tie = playersBoard({ board: [player(1), player(2), player(2, { username: 'twin' })], total: 3 }, ST).body;
  assert.equal(count(tie, '>2nd<'), 2);
  assert.ok(!tie.includes('>3rd<'));
});

test('the viewer is marked, and their own place shows under the rows when it is further down', () => {
  const st = Object.assign({}, ST, { me: 'P2' });
  assert.match(playersBoard(BOARD, st).body, /achp-pod-card you" data-player="p2"/);
  // Further down the answer than what's showing: their row from the answer.
  const far = playersBoard(BOARD, Object.assign({}, ST, { me: 'p77' })).body;
  assert.match(far, /class="achp-pl-row you"[^>]*>\s*<span class="achp-pl-rank">77<\/span>/);
  assert.match(far, /<strong>p77<\/strong><em>You<\/em>/);
  // Not in the answer at all: their place from their own card, worldwide only.
  const mine = { user: { username: 'ruben' }, level: { level: 12, pct: 40 }, stats: { rank: 480, score_rank: 455, points: 320, score: 610, mastered: 1 }, country: { code: 'US', name: 'United States', region: 'na' } };
  const off = playersBoard(BOARD, Object.assign({}, ST, { me: 'ruben', mine })).body;
  assert.match(off, /class="achp-pl-row you"[^>]*>\s*<span class="achp-pl-rank">480<\/span>/);
  assert.match(off, /<strong class="achp-pl-n achp-pl-val">320<\/strong>/);
  assert.match(playersBoard(BOARD, Object.assign({}, ST, { me: 'ruben', mine, by: 'score' })).body, /<span class="achp-pl-rank">455<\/span>/);
  assert.ok(!playersBoard(BOARD, Object.assign({}, ST, { me: 'ruben', mine, region: 'eu' })).body.includes('achp-pl-row you'));
});

test('the places: Worldwide, the viewer\'s own region and country, and every other place in the list', () => {
  const anon = playersBoard(BOARD, ST).places;
  assert.equal(count(anon, 'role="tab"'), 1);
  assert.match(anon, /aria-selected="true" class="on" data-ach="in" data-v="">Worldwide/);
  assert.match(anon, /<option value="">Pick a Place<\/option><option value="r:eu">Europe<\/option><option value="r:na">North America<\/option><option value="c:DE">Germany<\/option><option value="c:ES">Spain<\/option><option value="c:US">United States<\/option>/);
  const mine = { country: { code: 'US', name: 'United States', region: 'na' } };
  const home = playersBoard(BOARD, Object.assign({}, ST, { mine, country: 'US' })).places;
  assert.match(home, /data-v="r:na">North America<\/button><button type="button" role="tab" aria-selected="true" class="on" data-ach="in" data-v="c:US">United States/);
  assert.match(home, /<option value="">Another Place<\/option>/);
  assert.ok(!home.includes(' selected'));
  // A place that isn't one of the tabs is the list's pick.
  const es = playersBoard({ board: [player(1)], total: 1 }, Object.assign({}, ST, { mine, country: 'ES' }));
  assert.match(es.places, /achp-pl-pick on".*<option value="c:ES" selected>Spain/s);
  assert.equal(es.sub, 'Spain: 1 player. Ranked by points from Ranked unlocks.');
  // The website's list didn't come: worldwide only, with no list to pick from.
  assert.ok(!playersBoard(BOARD, Object.assign({}, ST, { places: null })).places.includes('<select'));
});

test('waiting, an answer that failed, and a board with nobody on it each say so', () => {
  assert.match(playersBoard(null, ST).body, /Loading the leaderboard…/);
  const err = playersBoard({ error: true }, ST).body;
  assert.match(err, /That Didn&#39;t Load/);
  assert.match(err, /data-ach="pagain"/);
  const none = playersBoard({ board: [], total: 0 }, ST);
  assert.equal(none.sub, '0 players worldwide.');
  assert.match(none.body, /No Players Yet/);
  const here = playersBoard({ board: [], total: 0 }, Object.assign({}, ST, { region: 'eu' }));
  assert.equal(here.sub, 'Europe: 0 players.');
  assert.match(here.body, /No Players Here Yet.*Players show under Europe once.*data-ach="in" data-v="">See Worldwide/s);
});

test('nothing a player wrote, or a colour that isn\'t one, reaches the page as it came', () => {
  const bad = { board: [player(1, { username: '<img src=x>', title: { name: '<b>x</b>', color: 'red;background:url(x)' }, country: { name: '"><script>' }, card: { art_small: 'https://evil.example/a.png', tone: ['x', 'url(y)'] } }), player(2), player(3)], total: 3 };
  const { body } = playersBoard(bad, ST);
  assert.ok(!body.includes('<img src=x>') && !body.includes('<script>') && !body.includes('<b>x</b>'));
  assert.ok(!body.includes('url(x)') && !body.includes('url(y)') && !body.includes('evil.example'));
  assert.match(body, /--c:#C9D3DF/);
});

// loadPlaces with these answers from the core, one after the other (null: they didn't come).
function placesPage(answers) {
  const src = ach.match(/^ {2}async function loadPlaces\(\) \{[\s\S]*?^ {2}\}$/m)[0];
  const A = {}, seen = { asked: 0, drawn: 0 };
  const invoke = async () => { seen.asked += 1; const got = answers.shift(); if (got instanceof Error) throw got; return got; };
  const loadPlaces = new Function('A', 'invoke', 'redraw', 'pAsking', `${src}\nreturn loadPlaces;`)(A, invoke, () => { seen.drawn += 1; }, new Set());
  return { A, seen, loadPlaces };
}

for (const [what, answer] of [['didn\'t come', null], ['failed', new Error('offline')]]) {
  test(`places that ${what} are asked for again at the next look, not drawn as none`, async () => {
    const p = placesPage([answer, PLACES]);
    await p.loadPlaces();
    assert.deepEqual([p.A.places, p.seen.drawn], [undefined, 0]);
    await p.loadPlaces();
    assert.deepEqual([p.A.places, p.seen.drawn], [PLACES, 1]);
  });
}

test('two looks at once ask for the places once', async () => {
  const p = placesPage([PLACES]);
  await Promise.all([p.loadPlaces(), p.loadPlaces()]);
  assert.equal(p.seen.asked, 1);
});
