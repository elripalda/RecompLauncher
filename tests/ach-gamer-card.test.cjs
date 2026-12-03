// The gamer card on the Achievements page: Trophy Showcase, Badges and Rarest Unlocks come from the
// player's card as the website sends it. profSecs runs here as the page runs it, with stand-ins for
// the page's own helpers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
const ach = read('achievements.js');

const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const body = ach.match(/^ {2}function profSecs\(card, sec\) \{[\s\S]*?^ {2}\}$/m)[0];
const pct = ach.match(/^ {2}const rarityPct = [\s\S]*?^ {2}\};$/m)[0];
const profSecs = new Function('esc', 't', 'tf', 'fmtN', 'fmtTime', 'date', 'cov', 'nameOf', 'TROPHY', 'curLocale',
  `${read('badge.js')}\n${pct}\n${body}\nreturn profSecs;`)(
  esc, (s) => s, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), (n) => String(n), (s) => `${Math.round(s / 3600)} hours`, () => 'Dec 2, 2026',
  (g) => `<cov ${g.id}>`, (g) => g.name || g.id, '<trophy>', () => 'en-US');
const sec = (h, inner, note) => `<sec ${h}>${note || ''}${inner}</sec>`;

const CARD = {
  showcase: [{ id: 'halo3', name: 'Halo 3', unlocked: 49, achievements: 49, points: 1000, played: 212400, mastered_at: 1796200000 }, { id: 'fable2', name: 'Fable II', unlocked: 50, achievements: 50, points: 1000, played: 30 }],
  badges: [{ id: 1, name: 'Level 40', how: 'Reach Level 40', color: '#FFC857', icon: [['path', { d: 'M1 1h2' }], ['script', { src: 'x' }]] }],
  badges_total: 18,
  rarest: [{ game: 'dantes', label: "Dante's Inferno", title: 'Untouchable', rarity: 0.004 }, { game: 'halo3', label: 'Halo 3', title: 'Annual', rarity: 0.14 }, { game: 'x', title: '', rarity: 0.5 }, { game: 'y', title: 'No Share Yet', rarity: null }],
};

test('the showcase lists the mastered games on show, three at most', () => {
  const { show } = profSecs(CARD, sec);
  assert.match(show, /<sec Trophy Showcase>/);
  assert.match(show, /style="--c:2"/);
  assert.match(show, /data-ach="open-game" data-id="halo3"><cov halo3>/);
  assert.match(show, /Mastered Dec 2, 2026/);
  assert.match(show, /49 of 49 · 1000 pts · 59 hours/);
  // No date and under a minute played: just "Mastered" and the numbers.
  assert.match(show, /<trophy>Mastered<\/span><small>50 of 50 · 1000 pts<\/small>/);
  const four = profSecs({ showcase: [1, 2, 3, 4].map((n) => ({ id: 'g' + n })) }, sec).show;
  assert.equal(four.split('data-ach="open-game"').length - 1, 3);
});

test('badges and rarest unlocks sit side by side, or one alone', () => {
  const { pair } = profSecs(CARD, sec);
  assert.match(pair, /^<div class="achp-two"><sec Badges>.*<sec Rarest Unlocks>/s);
  assert.match(pair, /1 of 18/);
  assert.match(pair, /<strong>Level 40<\/strong><small>Reach Level 40<\/small>/);
  // Only a badge's own shapes are drawn.
  assert.ok(pair.includes('<path d="M1 1h2"/>') && !pair.includes('<script'));
  // Rarest: only those with a name and a share, with the share as a percentage.
  assert.match(pair, /<strong>Untouchable<\/strong><small>Dante&#39;s Inferno<\/small><\/div><span class="achp-pts">0\.4%<\/span>/);
  assert.match(pair, /<span class="achp-pts">14%<\/span>/);
  assert.ok(!pair.includes('No Share Yet') && !pair.includes('data-id="x"'));
  const only = profSecs({ badges: CARD.badges }, sec).pair;
  assert.match(only, /^<sec Badges>/);
});

test('a player with no gamer card gets none of it', () => {
  assert.deepEqual(profSecs({}, sec), { show: '', pair: '' });
});

test('the share of players reads as a percentage, down to the rarest', () => {
  const rarityPct = new Function('curLocale', `${pct}\nreturn rarityPct;`)(() => 'en-US');
  assert.equal(rarityPct(0.0004), '<0.1%');
  assert.equal(rarityPct(0.004), '0.4%');
  assert.equal(rarityPct(0.31), '31%');
});

test('the share buttons open each place\'s own new-post page with the profile\'s address in it', () => {
  const src = ach.match(/^ {2}const SHARE_ON = \[[\s\S]*?^ {2}\];$/m)[0] + '\n' + ach.match(/^ {2}const shareRow = .*$/m)[0];
  const shareRow = new Function('esc', 'tf', `${src}\nreturn shareRow;`)(esc, (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]));
  const html = shareRow('https://recomplauncher.com/u/Ruben', 'Ruben on RecompLauncher & more');
  const urls = [...html.matchAll(/data-act="url" data-url="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  assert.equal(urls.length, 6);
  const u = 'https%3A%2F%2Frecomplauncher.com%2Fu%2FRuben', said = 'Ruben%20on%20RecompLauncher%20%26%20more';
  assert.deepEqual(urls, [
    `https://x.com/intent/post?text=${said}&url=${u}`,
    `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    `https://www.reddit.com/submit?url=${u}&title=${said}`,
    `https://wa.me/?text=${said}%20${u}`,
    `https://t.me/share/url?url=${u}&text=${said}`,
    `https://bsky.app/intent/compose?text=${said}%20${u}`,
  ]);
  // Each says where it shares to, for screen readers and on hover.
  assert.match(html, /title="Share on X" aria-label="Share on X"/);
  assert.match(html, /aria-label="Share on Bluesky"/);
});
