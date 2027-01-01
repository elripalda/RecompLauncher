// The Saves page scrolls smoothly with a long list. Two things made it slow: each row drew its game's
// full-size cover in a 52 px box, and each row's rise-in animation kept its last frame, which kept
// every row on a layer of its own for as long as the page was open. pageSaves runs here with the
// window's own picture helpers from app.js and stand-ins for the rest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { runInNewContext } = require('node:vm');
const path = require('node:path');
const appJs = fs.readFileSync(path.join(__dirname, '..', 'ui/app.js'), 'utf8');
const accountJs = fs.readFileSync(path.join(__dirname, '..', 'ui/account.js'), 'utf8');
const appCss = fs.readFileSync(path.join(__dirname, '..', 'ui/app.css'), 'utf8');

const line = (src, name) => src.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const fn = (src, name) => src.match(new RegExp(`^function ${name}\\([^)]*\\) \\{[\\s\\S]*?^\\}$`, 'm'))[0];
const HELPERS = ['webUrl', 'THUMB_RE', 'THUMB_W', 'thumbW', 'thumbOf', 'sharpOf', 'media', 'LOADED', 'pic'].map((n) => line(appJs, n)).join('\n');
const PAGE = [line(accountJs, 'bigSave'), line(accountJs, 'slotCover'), ...['blocks', 'rootCard', 'noSavesLine', 'saveBadgeInfo', 'savePlace', 'miniSlot', 'pageSaves'].map((n) => fn(accountJs, n))].join('\n');

const SITE = 'https://recomplauncher.com';
const THUMBS = `${SITE}/thumb.php`;

// The Saves page's HTML for these games, on a screen with this many pixels per CSS pixel.
function savesPage(games, dpr = 1) {
  const library = {}, catalog = {};
  for (const g of games) { library[g.id] = { name: g.name }; catalog[g.id] = { id: g.id, name: g.name, cover: g.cover }; }
  const context = {
    S: { site: SITE, thumbs: THUMBS, account: { signedIn: false }, library, running: new Set(), savesAll: { games: games.map((g) => ({ id: g.id, copies: g.copies, size: 1024, state: 'signed-out', newest: g.copies ? { when: 1, device: 'PC' } : null })) } },
    T: { core: {} },
    window: { devicePixelRatio: dpr },
    fileSrc: (p) => p,
    parentId: (id) => id,
    byId: (id) => catalog[id],
    esc: (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'),
    t: (s) => s,
    tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]),
    tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n),
    fmtB: (n) => `${n} B`,
    ago: () => 'just now',
    whenText: () => 'today',
    loadSavesAll: () => {},
    // The page's title block, when account.js has one of its own (Saves page look): not what's tested here.
    savesHead: () => '',
    CARD_ICON: '<svg width="20" height="20"></svg>',
    CLOUD_ICON: '<svg></svg>',
  };
  const pageSaves = runInNewContext(`${HELPERS}\n${PAGE}\npageSaves`, context);
  return pageSaves();
}

// Every picture the page shows, by its address.
const pictures = (html) => [...html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

test('a game with saves shows the website\'s small copy of its cover', () => {
  const html = savesPage([{ id: 'sm64', name: 'Super Mario 64', cover: `${SITE}/media/sm64.jpg`, copies: 3 }]);
  assert.deepEqual(pictures(html), [`${THUMBS}?f=sm64.jpg&w=160`]);
});

test('a game without saves yet shows the small copy too', () => {
  const html = savesPage([{ id: 'zelda', name: 'Zelda', cover: `${SITE}/media/zelda.png`, copies: 0 }]);
  assert.match(html, /slot-main mini/);
  assert.deepEqual(pictures(html), [`${THUMBS}?f=zelda.png&w=160`]);
});

test('the copy has enough pixels for the box on a sharp screen', () => {
  for (const dpr of [1, 1.5, 2, 3]) {
    const [src] = pictures(savesPage([{ id: 'sm64', name: 'Super Mario 64', cover: `${SITE}/media/sm64.jpg`, copies: 1 }], dpr));
    assert.ok(Number(new URL(src).searchParams.get('w')) >= 52 * dpr, `${dpr}x: ${src}`);
  }
});

test('a cover kept somewhere other than the website is shown as it is', () => {
  const cover = 'https://raw.githubusercontent.com/owner/game/main/cover.jpg';
  assert.deepEqual(pictures(savesPage([{ id: 'g', name: 'Game', cover, copies: 1 }])), [cover]);
});

// The words of the `animation` shorthand in the first rule for this selector.
function animationOf(selector) {
  const at = appCss.search(new RegExp(`(^|\\})${selector.replace(/[.]/g, '\\.')}\\{`, 'm'));
  assert.ok(at >= 0, `${selector} has a rule`);
  const body = appCss.slice(appCss.indexOf('{', at) + 1, appCss.indexOf('}', at + 1));
  return /(?:^|;)animation:([^;]+)/.exec(body)[1].trim().split(/\s+/);
}

test('a row lets go of its animation once it has risen in', () => {
  const words = animationOf('.slot');
  assert.equal(words[0], 'rise');
  assert.ok(!words.includes('both') && !words.includes('forwards'), words.join(' '));
});

test('a row waiting for its turn stays hidden until it rises in', () => {
  assert.ok(animationOf('.slot').includes('backwards'));
  assert.match(appCss, /@keyframes rise\{from\{opacity:0;/);
});
