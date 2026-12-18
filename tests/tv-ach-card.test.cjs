// Big Picture's Achievements page: with a gamer profile the player's card stands where the plain
// name was; without one the page is as it was.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8').replace(/\r\n/g, '\n');
const at = src.indexOf('const card = window.myCard ? window.myCard() : null;');
const end = src.indexOf('data-f data-key="ach-prof">${who}', at);
const block = src.slice(at, end) + 'data-f data-key="ach-prof">${who}</section>`;';
// eslint-disable-next-line no-new-func
const profFor = new Function('window', 'u', 'esc', 't', `${block}\nreturn prof;`);
const esc = (x) => String(x).replace(/</g, '&lt;');
const t = (s) => s;

test('with a gamer profile, their card is drawn large in place of the name', () => {
  assert.ok(at > 0 && end > at);
  const asked = [];
  const html = profFor({ myCard: () => ({ user: { username: 'Ruben' } }), pfHero: (c, acts, size) => { asked.push([c.user.username, acts, size]); return '<div class="pf-hero"></div>'; } }, { username: 'Ruben' }, esc, t);
  assert.deepEqual(asked, [['Ruben', '', 132]]);
  assert.match(html, /^<section class="tv-ach-prof has-card" data-f data-key="ach-prof"><div class="tv-pf"><div class="pf-hero"><\/div><\/div><\/section>$/);
  assert.ok(!html.includes('tv-ach-who'));
});

test('no card (profiles off, a hidden profile, or not loaded yet): the plain name, as before', () => {
  for (const w of [{ myCard: () => null, pfHero: () => { throw new Error('not asked'); } }, {}]) {
    const html = profFor(w, { username: '<Ruben>' }, esc, t);
    assert.match(html, /^<section class="tv-ach-prof" data-f data-key="ach-prof"><div class="tv-ach-who"><b>&lt;Ruben><\/b><\/div><\/section>$/);
  }
  assert.match(profFor({}, {}, esc, t), /<b>Player<\/b>/);
});
