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
    fmtTimeShort: (s) => (s < 3600 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} hrs`),
    invoke: (cmd, args) => { asked.push([cmd, args]); const a = answers.shift(); return typeof a === 'function' ? a() : Promise.resolve(a); },
    T: { event: { listen: (name, f) => { heard[name] = f; } } },
    renderAccountBits: () => drawn.push(S.prof.me),
    // Settings > Account > Your Profile: what app.js and account.js give it.
    date: (ms) => new Date(ms).toISOString().slice(0, 10),
    go: (view) => { shown.went = view; },
    toast: (msg, bad) => shown.toasts.push([msg, !!bad]),
    loadAccount: async () => { shown.reloads += 1; if (shown.rename) S.account.user.username = shown.rename; },
    modal: (html, onClick) => { shown.modal = { html, onClick, dataset: {}, closed: false }; return shown.modal; },
    $: (sel) => (shown.els[sel] = shown.els[sel] || { value: 'Ruben', disabled: sel.includes('yes'), hidden: true, textContent: '', on: {}, focus() {}, select() {}, click() {}, addEventListener(n, f) { this.on[n] = f; } }),
  });
  const shown = { reloads: 0, toasts: [], els: {}, modal: null, went: '', rename: '' };
  vm.runInContext(read('i18n.js'), ctx);
  Object.assign(ctx, window);
  vm.runInContext(read('badge.js'), ctx);
  vm.runInContext(read('app.js').match(/^function newestAsked\([^]*?^}/m)[0], ctx);
  vm.runInContext(read('player-card.js'), ctx);
  // What it puts on window is what the rest of the launcher calls.
  Object.assign(ctx, window);
  return { ctx, S, drawn, asked, heard, shown };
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
  for (const [n, name] of [['9,170', 'Points'], ['14,820', 'Score'], ['412', 'Unlocks'], ['2', 'Mastered'], ['4', 'Beaten']]) {
    assert.ok(html.includes(`<div><strong>${n}</strong><span>${name}</span></div>`), name);
  }
  // Played is short, in whole hours, with the full time when you point at it.
  assert.ok(html.includes('<div title="2 hours"><strong>2 hrs</strong><span>Played</span></div>'));
});

test('a long play time fits its tile: whole hours, rounded like the shared card', () => {
  const { ctx } = launcher();
  const html = ctx.pfCard({ user: { username: 'Ruben' }, level: { level: 1 }, stats: { played: 8 * 3600 + 41 * 60 } });
  assert.ok(html.includes('<strong>9 hrs</strong><span>Played</span>'));
  assert.ok(!html.includes('41'));
  // Under an hour it's minutes, with nothing more to show on hover.
  assert.ok(ctx.pfCard({ user: { username: 'a' }, level: { level: 1 }, stats: { played: 46 * 60 } }).includes('<div><strong>46 min</strong><span>Played</span></div>'));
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

// ---------- Settings > Account: Your Profile ----------
const group = (title, inner) => `<section><h3>${title}</h3>${inner}</section>`;
const row = (b, s, ctl) => `<div class="set-row"><b>${b}</b><span>${s}</span>${ctl}</div>`;
const LOCKER = { rename: { days: 45, can: true, at: null }, avatar: '' };
// Signed in with their card on screen, and the website's answers after it.
async function profile(answers) {
  const L = launcher([{ card: CARD }, ...answers]);
  L.S.view = 'settings';
  await L.ctx.loadMyCard();
  return L;
}
const tick = () => new Promise((ok) => setTimeout(ok, 0));

test('Your Profile shows under the card: username, picture and look, and asks the website what can change', async () => {
  const L = await profile([LOCKER]);
  const html = L.ctx.pfSettings(group, row);
  assert.match(html, /<h3>Your Profile<\/h3>/);
  assert.match(html, /<b>Username<\/b><span>You can change your username once every 45 days\.<\/span><button type="button" class="btn sm" data-act="pf-name">Change<\/button>/);
  assert.match(html, /<b>Your Picture<\/b>/);
  assert.match(html, /data-act="pf-pic">Upload</);
  assert.ok(!html.includes('pf-pic-off'), 'no picture of their own: nothing to remove');
  assert.match(html, /data-act="pf-look">Customize</);
  await tick();
  assert.equal(L.asked[1][0], 'prof_locker');
  assert.equal(L.drawn.length, 2, 'drawn again with the answer');
  // Drawn again: not asked again.
  L.ctx.pfSettings(group, row);
  await tick();
  assert.equal(L.asked.length, 2);
});

test('a name changed less than 45 days ago: the day it opens again, and Change is off', async () => {
  const at = Date.UTC(2027, 0, 17) / 1000;
  const L = await profile([{ rename: { days: 45, can: false, at }, avatar: '/media/avatars/7.jpg' }]);
  L.ctx.pfSettings(group, row);
  await tick();
  const html = L.ctx.pfSettings(group, row);
  assert.match(html, /You can change it again on 2027-01-17\./);
  assert.match(html, /data-act="pf-name" disabled>Change</);
  assert.match(html, /data-act="pf-pic-off">Remove<\/button><button type="button" class="btn sm" data-act="pf-pic">Upload</);
});

test('no card (profiles off, a hidden profile), or the website out of reach: no Your Profile', async () => {
  const L = launcher([{ card: null }]);
  await L.ctx.loadMyCard();
  assert.equal(L.ctx.pfSettings(group, row), '');
  const M = await profile([]);
  M.S.account.offline = true;
  assert.equal(M.ctx.pfSettings(group, row), '');
  assert.equal(M.asked.length, 1, 'and nothing is asked');
});

test('the website not answering leaves the rows as they are and is not asked on every draw', async () => {
  const L = await profile([() => Promise.reject(new Error('x'))]);
  L.ctx.pfSettings(group, row);
  await tick();
  const html = L.ctx.pfSettings(group, row);
  await tick();
  assert.match(html, /data-act="pf-name">Change</);
  assert.equal(L.asked.length, 2);
  assert.equal(L.drawn.length, 1);
});

test('Change Username: only a name that can be one is sent, and the website\'s no is shown in the window', async () => {
  const L = await profile([LOCKER, () => Promise.reject(new Error('That username is taken.')), { username: 'Ruben_2' }, { card: CARD }, { rename: { days: 45, can: false, at: 1800000000 }, avatar: '' }]);
  L.ctx.pfSettings(group, row);
  await tick();
  await L.ctx.pfAct('pf-name', {});
  const m = L.shown.modal, f = L.shown.els['#pf-name'], yes = L.shown.els['[data-x="yes"]'];
  assert.match(m.html, /<h2>Change Username<\/h2>/);
  assert.match(m.html, /value="Ruben"/);
  assert.match(m.html, /3 to 20 letters, numbers or underscores\./);
  assert.equal(yes.disabled, true, 'the name they have now is nothing to save');
  for (const [v, ok] of [['ab', false], ['a b c', false], ['<script>', false], ['a_name_that_is_far_too_long', false], ['Ruben', false], ['Ruben_2', true]]) {
    f.value = v; f.on.input();
    assert.equal(yes.disabled, !ok, v);
  }
  // A name that can't be one is never sent, even if Save is reached.
  f.value = '../x';
  await m.onClick({ dataset: { x: 'yes' } }, () => { m.closed = true; });
  assert.equal(L.asked.length, 2);
  // Taken: the website's words, and the window stays.
  f.value = 'Ruben_2';
  const x = { dataset: { x: 'yes' }, disabled: false };
  await m.onClick(x, () => { m.closed = true; });
  assert.equal(JSON.stringify(L.asked[2]), JSON.stringify(['prof_change', { what: 'name', body: { username: 'Ruben_2' } }]));
  const err = L.shown.els['#pf-name-err'];
  assert.equal(err.textContent, 'That username is taken.');
  assert.equal(err.hidden, false);
  assert.equal(m.closed, false);
  assert.equal(x.disabled, false);
  assert.equal(m.dataset.busy, undefined);
  // Free: it closes, says so, and the account and what can change next are asked for again.
  L.shown.rename = 'Ruben_2';
  await m.onClick(x, () => { m.closed = true; });
  await tick(); await tick();
  assert.equal(m.closed, true);
  assert.deepEqual(L.shown.toasts.pop(), ['Username changed.', false]);
  assert.equal(L.shown.reloads, 1);
  assert.match(L.ctx.pfSettings(group, row), /data-act="pf-name" disabled/);
});

test('a picture is checked before it is sent: a PNG, JPG or WebP under 5 MB', async () => {
  const { ctx } = launcher();
  assert.equal(ctx.pfPicNo({ type: 'image/png', size: 1000 }), '');
  assert.equal(ctx.pfPicNo({ type: 'image/jpeg', size: 5 * 1024 * 1024 }), '');
  assert.equal(ctx.pfPicNo({ type: 'image/webp', size: 1 }), '');
  for (const type of ['image/gif', 'image/svg+xml', 'application/x-msdownload', 'text/html', '']) assert.equal(ctx.pfPicNo({ type, size: 10 }), 'Use a PNG, JPG or WebP image.', type);
  assert.equal(ctx.pfPicNo({ type: 'image/png', size: 5 * 1024 * 1024 + 1 }), 'Use a picture under 5 MB.');
  assert.equal(ctx.pfPicNo(null), 'Use a PNG, JPG or WebP image.');
});

test('Remove takes the picture off, and a no from the website is said and the button comes back', async () => {
  const L = await profile([{ rename: LOCKER.rename, avatar: '/media/avatars/7.jpg' }, () => Promise.reject(new Error('Try again in a bit.')), { avatar: '' }, { rename: LOCKER.rename, avatar: '' }]);
  L.ctx.pfSettings(group, row);
  await tick();
  const el = { disabled: false };
  await L.ctx.pfAct('pf-pic-off', el);
  assert.deepEqual(L.shown.toasts.pop(), ['Try again in a bit.', true]);
  assert.equal(el.disabled, false);
  await L.ctx.pfAct('pf-pic-off', el);
  assert.equal(JSON.stringify(L.asked[3]), JSON.stringify(['prof_change', { what: 'picture-off', body: {} }]));
  assert.deepEqual(L.shown.toasts.pop(), ['Picture removed.', false]);
  assert.ok(!L.ctx.pfSettings(group, row).includes('pf-pic-off'));
});

test('Customize opens the Achievements page on its Customize tab', async () => {
  const L = await profile([LOCKER]);
  L.S.ach = { ptab: 'ov' };
  await L.ctx.pfAct('pf-look', {});
  assert.equal(L.S.ach.ptab, 'cz');
  assert.equal(L.shown.went, 'achievements');
});

test('the card\'s picture is 84 wide, or the size a page asks for (Big Picture draws it larger)', () => {
  const { ctx } = launcher();
  assert.match(ctx.pfHero(CARD), /class="pf-av" style="--s:84px;/);
  assert.match(ctx.pfHero(CARD, '', 132), /class="pf-av" style="--s:132px;/);
  assert.match(ctx.pfHero(CARD, '', 'x'), /--s:84px;/);
});

// ---------- the same, for the phone layout and any other that draws its own rows ----------
test('what can change is said plainly for other layouts: the wait, its words, a picture to remove', async () => {
  const at = Date.UTC(2027, 0, 17) / 1000;
  const L = await profile([{ rename: { days: 45, can: false, at }, avatar: '/media/avatars/7.jpg' }]);
  assert.equal(JSON.stringify(L.ctx.pfMine()), JSON.stringify({ wait: false, own: false, nameHelp: 'You can change your username once every 45 days.' }), 'before the website has said');
  await tick();
  assert.equal(JSON.stringify(L.ctx.pfMine()), JSON.stringify({ wait: true, own: true, nameHelp: 'You can change it again on 2027-01-17.' }));
  L.S.account.offline = true;
  assert.equal(L.ctx.pfMine(), null);
});

test('a new username from any layout: checked, sent once, and the website\'s no comes back as words', async () => {
  const L = await profile([LOCKER, () => Promise.reject(new Error('That username is reserved.')), { username: 'Ruben_2' }, { card: CARD }, LOCKER]);
  L.ctx.pfMine();
  await tick();
  assert.equal(await L.ctx.pfRename('a b'), '3 to 20 letters, numbers or underscores.');
  assert.equal(await L.ctx.pfRename('Ruben'), '', 'the name they have: nothing to do');
  assert.equal(L.asked.length, 2, 'neither was sent');
  assert.equal(await L.ctx.pfRename('recomp_x'), 'That username is reserved.');
  assert.equal(L.shown.toasts.length, 0);
  L.shown.rename = 'Ruben_2';
  assert.equal(await L.ctx.pfRename('Ruben_2'), '');
  assert.deepEqual(L.shown.toasts.pop(), ['Username changed.', false]);
  await tick(); await tick();
  assert.equal(L.shown.reloads, 1);
});

test('an animated ring moves when drawn large, and shows its still picture when small or when motion is off', () => {
  const { ctx } = launcher();
  const classes = new Set(), phone = { on: false }, frames = [];
  ctx.document = {
    documentElement: {},
    body: { classList: { contains: (c) => classes.has(c) } },
    querySelector: (sel) => (phone.on && sel.includes('.ph-lite') ? {} : null),
    querySelectorAll: () => frames,
  };
  const ring = { style: 'art', art: '/media/profile/ring-49-a.png', anim: '/media/profile/ring-49-b.webp' };
  const still = /src="rlimg:\/\/\/media\/profile\/ring-49-a\.png"/, moving = /src="rlimg:\/\/\/media\/profile\/ring-49-b\.webp"/;
  // A card (84), Big Picture (132), Customize (72) and the leaderboard's top three (64): it moves.
  for (const size of [64, 72, 84, 132]) assert.match(ctx.pfAvatar(CARD.user, ring, CARD.level, size), moving, String(size));
  // The side menu (26), the phone's header (40) and list rows (36): the still picture.
  for (const size of [26, 36, 40]) assert.match(ctx.pfAvatar(CARD.user, ring, CARD.level, size), still, String(size));
  // Lighter Launcher (on by itself on handhelds, phones and TV boxes), less motion, the phone's own switches.
  for (const c of ['lighter', 'still']) { classes.add(c); assert.match(ctx.pfAvatar(CARD.user, ring, CARD.level, 84), still, c); classes.delete(c); }
  phone.on = true;
  assert.match(ctx.pfAvatar(CARD.user, ring, CARD.level, 84), still);
  phone.on = false;
  // A ring with no animation is its picture everywhere; an animation only from the website's own folder.
  assert.match(ctx.pfAvatar(CARD.user, { style: 'art', art: ring.art }, CARD.level, 84), still);
  assert.match(ctx.pfAvatar(CARD.user, { style: 'art', art: ring.art, anim: 'https://evil.example/x.webp' }, CARD.level, 84), still);
  // Switching motion off swaps the rings already on screen, and back again.
  const html = ctx.pfAvatar(CARD.user, ring, CARD.level, 84);
  const attr = (n) => html.match(new RegExp(`${n}="([^"]+)"`))[1];
  const img = { src: attr('src'), dataset: { still: attr('data-still'), anim: attr('data-anim') }, getAttribute() { return this.src; }, setAttribute(k, v) { this.src = v; } };
  frames.push(img);
  classes.add('lighter'); ctx.pfRingsRefresh();
  assert.equal(img.src, 'rlimg:///media/profile/ring-49-a.png');
  classes.delete('lighter'); ctx.pfRingsRefresh();
  assert.equal(img.src, 'rlimg:///media/profile/ring-49-b.webp');
});

test('what can change is asked again half a minute after a failure, not at every redraw', async () => {
  const L = await profile([() => Promise.reject(new Error('offline')), LOCKER]);
  let now = Date.now();
  vm.runInContext('Date', L.ctx).now = () => now;
  const asks = () => L.asked.filter(([cmd]) => cmd === 'prof_locker').length;
  const draw = async () => { L.ctx.pfSettings(group, row); await tick(); };
  await draw();
  await draw();
  assert.equal(asks(), 1);
  now += 31000;
  await draw();
  assert.equal(asks(), 2);
  assert.match(L.ctx.pfSettings(group, row), /45 days/);
});
