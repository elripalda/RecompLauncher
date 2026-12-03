// The player's card in the launcher: their picture in their ring, their level beside their name in
// the sidebar, and the card at the top of Settings > Account. player-card.js runs here as the
// window runs it, with stand-ins for what app.js gives it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');

const CARD = {
  user: { username: 'Ruben', avatar: '/media/avatars/7.webp' },
  level: { level: 40, points: 9170, into: 170, need: 1000, pct: 17, max: false },
  next: { level: 45, items: [{ name: 'Summit', kind: 'card' }] },
  card: { name: 'Night Drive', art: '/media/profile/card-9.webp', tone: ['#1B2A4A', '#0A101C'], pos: 'top' },
  ring: { style: 'level', c1: '#FFC857', c2: '#EEF3F9' },
  title: { name: 'Completionist', color: '#34F2E8' },
  country: { code: 'US', name: 'United States' },
  stats: { points: 9170, score: 14820, rank: 3, players: 1240, unlocks: 412, mastered: 2, beaten: 4, played: 7200 },
};

// answers: what the core says for prof_card, in the order it's asked.
function launcher(answers = []) {
  const window = {}, drawn = [], asked = [], heard = {};
  const S = { account: { signedIn: true, user: { username: 'Ruben' } } };
  const ctx = vm.createContext({
    window, S, navigator: { languages: ['en-US'] }, document: { documentElement: {} }, Intl, fetch: () => Promise.reject(new Error('none')),
    esc: (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    media: (u) => 'rlimg://' + u,
    fmtTime: (s) => `${Math.round(s / 3600)} hours`,
    invoke: (cmd, args) => { asked.push([cmd, args]); const a = answers.shift(); return typeof a === 'function' ? a() : Promise.resolve(a); },
    T: { event: { listen: (name, f) => { heard[name] = f; } } },
    renderAccountBits: () => drawn.push(S.prof.me),
  });
  vm.runInContext(read('i18n.js'), ctx);
  Object.assign(ctx, window);
  vm.runInContext(read('badge.js'), ctx);
  vm.runInContext(read('player-card.js'), ctx);
  // What it puts on window is what the rest of the launcher calls.
  Object.assign(ctx, window);
  return { ctx, S, drawn, asked, heard };
}

test('the ring fills with the level, or is the ring they wear', () => {
  const { ctx } = launcher();
  const level = ctx.pfAvatar(CARD.user, CARD.ring, CARD.level, 26);
  assert.match(level, /class="pf-av"/);
  assert.match(level, /--s:26px;--p:17;--ring:#FFC857/);
  assert.match(level, /<img src="rlimg:\/\/\/media\/avatars\/7\.webp"/);
  // The top level's ring is full.
  assert.match(ctx.pfAvatar(CARD.user, CARD.ring, { level: 100, pct: 0, max: true }, 26), /--p:100;/);
  // A ring of their own is always whole, in its colours.
  const split = ctx.pfAvatar(CARD.user, { style: 'split', c1: '#34F2E8', c2: '#D99A6C' }, CARD.level, 84);
  assert.match(split, /class="pf-av pf-split"/);
  assert.match(split, /--p:100;--ring:#34F2E8;--ring2:#D99A6C/);
  const art = ctx.pfAvatar(CARD.user, { style: 'art', art: '/media/profile/ring-3.webp' }, CARD.level, 84);
  assert.match(art, /class="pf-av pf-art"/);
  assert.match(art, /<img class="pf-av-frame" src="rlimg:\/\/\/media\/profile\/ring-3\.webp"/);
});

test('with no picture the ring holds their first letter, and only the website\'s own pictures are shown', () => {
  const { ctx } = launcher();
  assert.match(ctx.pfAvatar({ username: 'ruben' }, null, null, 26), /<i>R<\/i>/);
  for (const bad of ['https://evil.example/a.png', 'javascript:alert(1)', '/media/../admin/x.png"><script>', 'data:image/png;base64,AAAA']) {
    const html = ctx.pfAvatar({ username: 'ruben', avatar: bad }, { style: 'art', art: bad }, null, 26);
    assert.ok(!html.includes('<img'), bad);
  }
  // A colour that isn't one is never written into the page.
  const odd = ctx.pfAvatar(CARD.user, { style: 'solid', c1: 'red;background:url(x)' }, null, 26);
  assert.ok(!odd.includes('url(x)'));
  assert.match(odd, /--ring:#FFC857/);
  assert.match(ctx.pfAvatar({ username: '<b>' }, null, null, 26), /<i>&lt;<\/i>/);
});

test('the card says who they are: name, level, title, rank, what is left to the next level', () => {
  const { ctx } = launcher();
  const html = ctx.pfCard(CARD);
  assert.match(html, /<b>Ruben<\/b><span class="pf-lvl">Level 40<\/span>/);
  assert.match(html, /<b style="color:#34F2E8">Completionist<\/b>/);
  assert.match(html, /Rank #3 of 1,240 players/);
  assert.match(html, /United States/);
  assert.match(html, /830 points to Level 41/);
  assert.match(html, /Next reward at Level 45: Summit/);
  assert.match(html, /<i style="width:17%"><\/i>/);
  assert.match(html, /background-image:url\('rlimg:\/\/\/media\/profile\/card-9\.webp'\);background-position:center 20%/);
  assert.match(html, /--t1:#1B2A4A;--t2:#0A101C/);
  for (const [n, name] of [['9,170', 'Points'], ['14,820', 'Score'], ['412', 'Unlocks'], ['2', 'Mastered'], ['4', 'Beaten'], ['2 hours', 'Played']]) {
    assert.ok(html.includes(`<div><strong>${n}</strong><span>${name}</span></div>`), name);
  }
});

test('a new player\'s card stands on its own: no title, no rank, no calling card', () => {
  const { ctx } = launcher();
  const html = ctx.pfCard({ user: { username: 'newbie' }, level: { level: 1, into: 0, need: 100, pct: 0 }, ring: { style: 'level' }, stats: {} });
  assert.match(html, /Level 1/);
  assert.match(html, /100 points to Level 2/);
  assert.ok(!html.includes('pf-hero-art'));
  assert.ok(!html.includes('pf-meta'));
  assert.ok(!html.includes('Next reward'));
  assert.ok(html.includes('<div><strong>0</strong><span>Played</span></div>'));
  // The top level has no next one.
  assert.match(ctx.pfCard({ user: { username: 'top' }, level: { level: 100, max: true }, stats: {} }), /Top level reached/);
});

test('their card is asked for by name and the account\'s spots are drawn again when it changes', async () => {
  const L = launcher([{ card: CARD }, { card: CARD }, { card: Object.assign({}, CARD, { level: Object.assign({}, CARD.level, { level: 41 }) }) }]);
  assert.equal(L.ctx.myCard(), null);
  await L.ctx.loadMyCard();
  assert.equal(JSON.stringify(L.asked[0]), JSON.stringify(['prof_card', { name: 'Ruben' }]));
  assert.equal(L.drawn.length, 1);
  assert.equal(L.ctx.myCard().level.level, 40);
  // The same answer again draws nothing.
  await L.ctx.loadMyCard();
  assert.equal(L.drawn.length, 1);
  // New unlocks reached the account: asked again, and the new level shows.
  await L.heard['ach-profile']();
  assert.equal(L.drawn.length, 2);
  assert.equal(L.ctx.myCard().level.level, 41);
});

test('signed out, or signed in as someone else, the old card is not shown', async () => {
  const L = launcher([{ card: CARD }, { card: null }]);
  await L.ctx.loadMyCard();
  assert.ok(L.ctx.myCard());
  // Another account signs in: the first one's card isn't theirs, even before the website answers.
  L.S.account = { signedIn: true, user: { username: 'someone' } };
  assert.equal(L.ctx.myCard(), null);
  await L.ctx.loadMyCard();
  assert.equal(L.ctx.myCard(), null);
  // Signed out: nothing is asked, and there is no card.
  L.S.account = { signedIn: false };
  await L.ctx.loadMyCard();
  assert.equal(L.asked.length, 2);
  assert.equal(L.ctx.myCard(), null);
});

test('an answer that comes back after a newer question is dropped', async () => {
  let slow;
  const L = launcher([() => new Promise((ok) => { slow = ok; }), { card: null }]);
  const first = L.ctx.loadMyCard();
  L.S.account = { signedIn: true, user: { username: 'someone' } };
  await L.ctx.loadMyCard();
  slow({ card: CARD });
  await first;
  assert.equal(L.S.prof.me, null);
  assert.equal(L.S.prof.of, 'someone');
});

test('the core not answering leaves what is shown as it is', async () => {
  const L = launcher([{ card: CARD }, () => Promise.reject(new Error('x'))]);
  await L.ctx.loadMyCard();
  await L.ctx.loadMyCard();
  assert.equal(L.ctx.myCard().level.level, 40);
  assert.equal(L.drawn.length, 1);
});

test('the card\'s picture is 84 wide, or the size a page asks for (Big Picture draws it larger)', () => {
  const { ctx } = launcher();
  assert.match(ctx.pfHero(CARD), /class="pf-av" style="--s:84px;/);
  assert.match(ctx.pfHero(CARD, '', 132), /class="pf-av" style="--s:132px;/);
  assert.match(ctx.pfHero(CARD, '', 'x'), /--s:84px;/);
});
