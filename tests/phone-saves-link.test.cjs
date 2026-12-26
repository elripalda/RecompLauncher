// Saves on a phone: a game that keeps its saves in its own folder, which Android's folder picker can
// reach (the core says so with `linkable`, door.rs), gets a Link Saves row; one it can't reach is
// only named. Runs the real viewSaves, bpSaves and linkSheet from ui/phone.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const fn = (name) => phone.match(new RegExp(`^ {2}function ${name}\\([^)]*\\) \\{[\\s\\S]*?^ {2}\\}$`, 'm'))[0];
const lrow = phone.match(/^ {2}function lrow\(a, opt = \{\}\) \{[\s\S]*?^ {2}\}$/m)[0];

const APPS = { wwhd: { id: 'wwhd', name: 'Wind Waker HD' }, nebula: { id: 'nebula', name: 'Nebula' }, mm: { id: 'mm', name: 'Majora' } };

function context(games) {
  const c = {
    S: { savesAll: { games }, account: {}, running: new Set() },
    P: { files: true },
    RANK_COLORS: [],
    esc: (s) => String(s),
    t: (s) => s,
    tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]),
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    ic: () => '',
    img: () => '',
    fmtB: () => '',
    ago: () => '',
    ui: () => ({}),
    sw: () => '',
    coverBox: (a) => `[${a.id}]`,
    coverUrl: () => '',
    secHead: (title) => `<h2>${title}</h2>`,
    empty: (icon, html) => `<div class="ph-empty">${html}</div>`,
    appOf: (id) => APPS[id],
    savesLoad: () => {},
    savesLine: () => '',
    cloudSection: () => '',
    bpCloud: () => '',
    svBadge: () => '',
    noSavesLine: () => '',
    sheetHead: (a) => `<head>${a.name}</head>`,
    sheet: (html) => { c.shown = html; },
  };
  vm.createContext(c);
  vm.runInContext([lrow, fn('viewSaves'), fn('linkSheet'), fn('bpSaves')].join('\n'), c);
  return c;
}

const GAMES = [
  { id: 'wwhd', known: false, linkable: 'app', linked: false },
  { id: 'nebula', known: false, linkable: null, linked: false },
];

test('a game Android lets the player link gets a Link Saves row', () => {
  const html = context(GAMES).viewSaves(false);
  assert.match(html, /<h2>Link Their Saves<\/h2>/);
  assert.match(html, /data-act="link" data-id="wwhd"/);
  assert.doesNotMatch(html, /data-act="link" data-id="nebula"/);
});

test('a game it can never reach is only named, with what its developer can do', () => {
  const html = context(GAMES).viewSaves(false);
  assert.match(html, /1 game keeps its saves where Android doesn't let the launcher in\.<\/summary><p>Nebula<\/p>/);
  assert.match(html, /save door/);
  assert.doesNotMatch(html, /<p>Wind Waker HD/);
});

test('with only games to link, the page does not say none are installed', () => {
  const html = context([GAMES[0]]).viewSaves(false);
  assert.doesNotMatch(html, /ph-empty/);
  assert.doesNotMatch(html, /svout/);
});

test('a linked game is a game with saves, not one to link', () => {
  const html = context([{ id: 'wwhd', known: true, linkable: 'app', linked: true, copies: 0 }]).viewSaves(false);
  assert.doesNotMatch(html, /Link Their Saves/);
});

test('the sheet before the picker says to choose the game in the picker\'s menu', () => {
  const c = context(GAMES);
  c.linkSheet('wwhd');
  assert.match(c.shown, /Open the menu at the top left and choose Wind Waker HD\./);
  assert.match(c.shown, /data-act="link-go" data-id="wwhd"/);
});

test('on older Android the sheet says the picker opens in the game\'s folder', () => {
  const c = context([{ id: 'mm', known: false, linkable: 'storage', linked: false }]);
  c.linkSheet('mm');
  assert.match(c.shown, /The picker opens in the game's folder\./);
});

test('no sheet for a game that can\'t be linked', () => {
  const c = context(GAMES);
  c.linkSheet('nebula');
  assert.equal(c.shown, undefined);
});

test('Big Picture on a phone offers the same Link Saves rows', () => {
  const html = context(GAMES).bpSaves();
  assert.match(html, /<h2>Link Their Saves<\/h2>/);
  assert.match(html, /data-act="link" data-id="wwhd"/);
  assert.doesNotMatch(html, /data-id="nebula"/);
});
