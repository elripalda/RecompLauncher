// The phone's Achievements page: a game played on a PC that the phone's list doesn't have (a
// Mastered game, a recent unlock) opens its page on the website instead of doing nothing, and the
// leaderboard's rows sit inside their panel instead of running to its edges.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const account = fs.readFileSync(path.join(__dirname, '..', 'ui/account.js'), 'utf8');
const ach = phone.match(/function achHTML\(\) \{[^]*?\n  \}\n/)[0];
const line = (src, start) => src.split(/\r?\n/).find((l) => l.trim().startsWith(start));

// The page of a player with these games, on a phone whose list has only Kart.
function achPage(profile) {
  const page = { tester: true, profile, board: [] };
  const c = vm.createContext({
    S: {}, SITE: 'https://recomplauncher.com', window: { achTV: { page: () => page } },
    appOf: (id) => (id === 'kart' ? { id, name: 'Kart' } : undefined), card: (a) => `<button data-open="${a.id}"></button>`,
    t: (s) => s, esc: String, fmtN: String, ic: () => '', secHead: String, coverBox: () => '',
  });
  vm.runInContext([line(account, 'const siteGame ='), line(phone, 'const web ='), ach].join('\n'), c);
  return c.achHTML();
}

test('a game the phone doesn\'t list opens on the website', () => {
  const site = /<button[^>]* data-act="url" data-url="https:\/\/recomplauncher\.com\/game\/old%20game"/;
  assert.match(achPage({ mastered: [{ id: 'old game', name: 'Old Game' }] }), site);
  assert.match(achPage({ recent: [{ game: 'old game', title: 'First Lap' }] }), site);
});

test('a game the phone lists opens its own page', () => {
  const html = achPage({ mastered: [{ id: 'kart' }], recent: [{ game: 'kart', title: 'First Lap' }] });
  assert.equal(html.match(/data-open="kart"/g).length, 2);
  assert.doesNotMatch(html, /data-act="url"/);
});

test('the leaderboard has room at its sides', () => {
  assert.match(css, /\.ph-achlb\{padding:2px 16px\}/);
});
