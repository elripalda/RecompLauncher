// Customize on the Achievements page: what the player wears on their profile, their showcase,
// badges, country and links. The website decides what they have and checks each change; the page
// shows it and sends only what changed. These run the page's own functions with stand-ins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
const ach = read('achievements.js');

const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const from = ach.indexOf('  const CZ_KINDS = ');
const to = ach.indexOf('  async function loadCz(');
assert.ok(from > 0 && to > from);
const kit = (t) => new Function('esc', 't', 'tf', 'fmtNum', 'date', 'same', 'pfHero', 'pfAvatar', 'pfPic', 'cov', 'nameOf',
  `${read('badge.js')}\n${ach.slice(from, to)}\nreturn { czWas, czCalls, czToggle, czHtml };`)(
  esc, t, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), (n) => Number(n).toLocaleString('en-US'), () => 'Jan 3, 2027',
  (a, b) => JSON.stringify(a) === JSON.stringify(b),
  (c) => `<hero ${esc(c.user.username)} av=${esc(c.user.avatar || '')} card=${c.card ? esc(c.card.name) : '-'} ring=${esc(c.ring.style)} title=${c.title ? esc(c.title.name) : '-'}>`,
  (u, ring, lv, size) => `<av ${esc(u.avatar || '')} ${esc(ring.style)} ${size}>`, (u) => (/^\/media\//.test(String(u || '')) ? 'rlimg://' + u : ''),
  (g) => `<cov ${esc(g.id)}>`, (g) => g.name || g.id);
const CZ = kit((s) => s);

const LOCKER = () => ({
  level: { level: 40, pct: 17 },
  items: {
    card: [{ id: 9, name: 'Night Drive', how: 'Reach Level 40', art: '/media/profile/c9.webp', owned: true }, { id: 5, name: 'Deep Sea', how: 'Master 3 Games', art: '/media/profile/c5.webp', owned: false, progress: { have: 2, need: 3 } }, { id: 4, name: 'Golden Hour', how: 'Reach Level 20', art: '/media/profile/c4.webp', owned: true, new: true }],
    ring: [{ id: 11, name: 'Gold', how: 'Reach Level 25', style: 'solid', c1: '#FFC857', owned: true }],
    title: [{ id: 4, name: 'Completionist', how: 'Master a Game', color: '#34F2E8', owned: true }],
    icon: [{ id: 31, name: 'Ember', how: 'Reach Level 2', art: '/media/profile/i1.webp', owned: true }],
    badge: [{ id: 1, name: 'Level 40', owned: true }, { id: 2, name: 'Master of Two', owned: true }, { id: 3, name: 'Secret', owned: false }],
  },
  wearing: { card: { id: 9 }, ring: null, title: { id: 4 }, icon: null },
  avatar: '/media/avatars/7.webp', badges_shown: ['1'], showcase: ['halo3'], can_showcase: [{ id: 'halo3', name: 'Halo 3' }, { id: 'fable2', name: 'Fable II' }],
  country: 'US', socials: { discord: 'ruben' }, social_places: [{ key: 'discord', name: 'Discord' }, { key: 'x', name: 'X' }],
  rename: { days: 45, can: false, at: 1799000000 },
});
const open = (L = LOCKER()) => { const was = CZ.czWas(L); return { L, was, S: Object.assign({ tab: 'card' }, JSON.parse(JSON.stringify(was))), err: '', busy: false }; };
const ME = { username: 'ruben' };
const PLACES = { regions: { na: 'North America' }, countries: [{ code: 'US', name: 'United States', region: 'na' }, { code: 'ES', name: 'Spain', region: 'eu' }] };

test('what is saved on the website is what the page starts from', () => {
  assert.deepEqual(CZ.czWas(LOCKER()), { card: 9, ring: 0, title: 4, icon: 0, showcase: ['halo3'], badges: [1], country: 'US', socials: { discord: 'ruben' } });
  // An empty answer is nothing worn and nothing shown.
  assert.deepEqual(CZ.czWas({}), { card: 0, ring: 0, title: 0, icon: 0, showcase: [], badges: [], country: '', socials: {} });
  // The website sends no links as an empty list.
  assert.deepEqual(CZ.czWas({ socials: [] }).socials, {});
});

test('only what changed is sent, each in the website\'s words', () => {
  const cz = open();
  assert.deepEqual(CZ.czCalls(cz.S, cz.was), []);
  cz.S.card = 4; cz.S.ring = 11;
  cz.S.showcase.push('fable2');
  cz.S.badges = [2, 1];
  cz.S.country = 'ES';
  cz.S.socials.x = '  recomplauncher ';
  cz.S.socials.discord = 'ruben ';
  assert.deepEqual(CZ.czCalls(cz.S, cz.was), [
    ['equip', { slot: 'card', id: 4 }], ['equip', { slot: 'ring', id: 11 }],
    ['showcase', { games: ['halo3', 'fable2'] }], ['badges', { ids: [2, 1] }],
    ['about', { country: 'ES', socials: { discord: 'ruben', x: 'recomplauncher' } }],
  ]);
  // A link typed and cleared again, or only spaces, is no change.
  const same = open();
  same.S.socials.x = '   ';
  assert.deepEqual(CZ.czCalls(same.S, same.was), []);
  // Taking a link off is one.
  same.S.socials.discord = '';
  assert.deepEqual(CZ.czCalls(same.S, same.was), [['about', { country: 'US', socials: {} }]]);
});

test('a list with a most takes no more, and a pick made again comes off', () => {
  const a = ['x', 'y'];
  CZ.czToggle(a, 'z', 3); assert.deepEqual(a, ['x', 'y', 'z']);
  CZ.czToggle(a, 'w', 3); assert.deepEqual(a, ['x', 'y', 'z']);
  CZ.czToggle(a, 'y', 3); assert.deepEqual(a, ['x', 'z']);
});

test('the page shows the card as it will look, what is worn, and what there is to pick', () => {
  const cz = open();
  const html = CZ.czHtml(cz, ME, PLACES);
  assert.match(html, /<hero ruben av=\/media\/avatars\/7\.webp card=Night Drive ring=level title=Completionist>/);
  assert.match(html, /<span>Calling Card<\/span><strong>Night Drive<\/strong>/);
  assert.match(html, /<span>Avatar Ring<\/span><strong>Level<\/strong>/);
  assert.match(html, /<small>Can change again Jan 3, 2027<\/small><strong>ruben<\/strong>/);
  assert.match(html, /2 of 3 unlocked/);
  // The one worn is pressed; one not theirs yet can't be picked and shows how far along they are.
  assert.match(html, /data-ach="cz-pick" data-id="9" aria-pressed="true" aria-label="Night Drive"/);
  assert.match(html, /data-ach="cz-pick" data-id="5" aria-pressed="false" aria-disabled="true" aria-label="Deep Sea\. Locked\. Master 3 Games"/);
  assert.match(html, /<i style="width:67%"><\/i>/);
  assert.match(html, /Master 3 Games · 2 of 3/);
  assert.match(html, /data-id="4"[^>]*>.*?<em>New<\/em>/s);
  // Showcase and badges carry their order; a badge that isn't theirs isn't offered.
  assert.match(html, /data-ach="cz-show" data-id="halo3" aria-pressed="true"><cov halo3><strong>Halo 3<\/strong><em>1<\/em>/);
  assert.match(html, /data-ach="cz-show" data-id="fable2" aria-pressed="false"/);
  assert.match(html, /data-ach="cz-badge" data-id="1" aria-pressed="true"/);
  assert.ok(!html.includes('Secret'));
  // Country and links as saved; nothing to save yet.
  assert.match(html, /<option value="US" selected>United States<\/option>/);
  assert.match(html, /data-cz="soc" data-k="discord" value="ruben"/);
  assert.match(html, /data-ach="cz-save" disabled/);
});

test('a pick shows on the card at once and wakes Save', () => {
  const cz = open();
  cz.S.card = 0; cz.S.title = 0; cz.S.icon = 31; cz.S.ring = 11;
  const html = CZ.czHtml(cz, ME, PLACES);
  assert.match(html, /<hero ruben av=\/media\/profile\/i1\.webp card=- ring=solid title=->/);
  assert.match(html, /<span>Calling Card<\/span><strong>No Card<\/strong>/);
  assert.match(html, /data-ach="cz-save">Save<\/button>/);
  assert.match(html, /data-ach="cz-undo">Reset<\/button>/);
  // While it's being sent nothing can be pressed twice.
  cz.busy = true;
  assert.match(CZ.czHtml(cz, ME, PLACES), /data-ach="cz-save" disabled>Saving…/);
  // What the website refused is said on the page.
  cz.busy = false; cz.err = 'That one isn\'t yours yet.';
  assert.match(CZ.czHtml(cz, ME, PLACES), /role="alert">That one isn&#39;t yours yet\./);
});

test('why it wasn\'t saved is said in the player\'s language', () => {
  const german = kit((s) => (s === 'Not signed in.' ? 'Nicht angemeldet.' : s));
  const cz = open();
  cz.err = 'Not signed in.';
  assert.match(german.czHtml(cz, ME, PLACES), /role="alert">Nicht angemeldet\.</);
});

test('nothing the website or a player wrote reaches the page as it came', () => {
  const L = LOCKER();
  L.items.title.push({ id: 66, name: '<img src=x>', how: '"><script>', color: 'red;background:url(x)', owned: true });
  L.items.card.push({ id: 67, name: 'Bad', art: 'https://evil.example/a.png', owned: true });
  L.social_places.push({ key: '"><b>', name: '<i>x</i>' });
  const cz = open(L);
  cz.S.tab = 'title'; cz.S.title = 66;
  const html = CZ.czHtml(cz, { username: '<u>me</u>' }, PLACES) + CZ.czHtml(Object.assign(cz, { S: Object.assign(cz.S, { tab: 'card' }) }), ME, PLACES);
  for (const bad of ['<img src=x>', '<script>', 'url(x)', 'evil.example', '<i>x</i>', '<u>me</u>', '"><b>']) assert.ok(!html.includes(bad), bad);
});

test('Customize Your Profile keeps changes that aren\'t saved yet, and reads it afresh without any', () => {
  const at = ach.indexOf('  window.openCustomize = ');
  const src = ach.slice(at, ach.indexOf('\n  };\n', at) + 5);
  const run = (cz) => {
    const A = { cz }, asked = [], went = [], w = {};
    new Function('window', 'A', 'loadCz', 'czCalls', 'go', src)(w, A, (again) => asked.push(again), CZ.czCalls, (v) => went.push(v));
    w.openCustomize();
    assert.equal(A.ptab, 'cz');
    assert.deepEqual(went, ['achievements']);
    return asked;
  };
  const changed = open();
  changed.S.card = 4;
  assert.deepEqual(run(changed), [false]);
  assert.deepEqual(run(open()), [true]);
  assert.deepEqual(run(null), [true]);
});
