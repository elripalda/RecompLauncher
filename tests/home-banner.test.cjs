const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

function fn(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}

// Home with one recomp on its banner and one played game. Everything pageHome leans on is a plain
// stand-in, so the page is just the banner marker followed by the shelf keys.
function home(ui) {
  const a = { id: 'game', name: 'Game', hero: '/hero.jpg' };
  const list = () => [a];
  const none = () => [];
  const same = (x) => x;
  const c = vm.createContext({
    S: { settings: { ui }, library: { game: { id: 'game' } }, easy: new Set() },
    visible: list, forOS: () => true, bannerApps: list, turnkeyFirst: same, oneEach: same, uniq: same,
    notPC: () => true, byDl: () => 0, byNew: () => 0, byId: () => a, withGames: same, turnkey: () => false, easyTag: () => false,
    jumpRecs: list, libApp: same, foundInFolders: none, haveAny: () => false, favs: none, follows: none,
    recentlyUpdated: none, devOf: () => null, foundSection: () => '', foundCallout: () => '',
    trendShelf: () => '', topRated: none, wantCounts: () => {}, newsSection: () => '', offlineNote: () => '', sponsBand: () => '',
    t: same, tf: same, esc: same, ago: same,
    homeBanner: () => '', homeBox: () => '',
    slider: () => '[banner]',
    shelf: (key) => `[${key}]`
  });
  vm.runInContext(require('./play-order.cjs') + fn('pageHome'), c);
  vm.runInContext(app.slice(app.indexOf('const HOME_ROWS'), app.indexOf('\n', app.indexOf('const HOME_ROWS'))), c);
  vm.runInContext(fn('homePlan') + fn('homeLayout'), c);
  return vm.runInContext('pageHome()', c).replace(/\s+/g, '');
}

test('Home opens with the featured banner by default', () => {
  assert.match(home({}), /^<divclass="pagehome">\[banner\]\[played\]/);
});

test('Home starts at Continue Playing when the banner is turned off', () => {
  assert.match(home({ hide_hero: true }), /^<divclass="pagehome">\[played\]/);
});

test('Settings → Appearance has the banner switch, on while the banner shows', () => {
  assert.match(fn('pageSettings'), /sw\('hide_hero', !ui\.hide_hero, t\('Featured Banner on Home'\), 'ui-toggle'\)/);
});

// With no picks from the website, the banner goes by downloads: the recomps with a wide picture first
// (the desktop keeps plain PC ones out of the banner). The store's old featured field moves none.
const BANNER = [
  { id: 'pc', downloads: 900, hero: '/h' },
  { id: 'small', downloads: 10, hero: '/h', featured: true },
  { id: 'big', downloads: 500, hero: '/h' },
  { id: 'bare', downloads: 800 }
];
const byId = (id) => BANNER.find((a) => a.id === id);
const byDl = (a, b) => b.downloads - a.downloads;
const uniq = (list) => [...new Set(list)];

test('the desktop banner\'s order comes from downloads and pictures', () => {
  const same = (x) => x;
  let shown;
  const c = vm.createContext({
    S: { settings: { ui: {} }, library: {}, easy: new Set() }, byId, byDl, uniq,
    visible: () => BANNER, forOS: () => true, bannerApps: () => null, turnkeyFirst: same, oneEach: same,
    notPC: (a) => a.id !== 'pc', withGames: () => { throw new Error('done'); },
    wantCounts: () => {}, Math: { min: Math.min, max: Math.max }
  });
  const picked = fn('pageHome').replace('S.slide = ', 'shown = feats.map((a) => a.id); S.slide = ');
  vm.runInContext(picked, c);
  assert.throws(() => c.pageHome(), /done/);
  assert.equal(String(c.shown), 'big,small,bare');
});

test('the phone banner\'s order comes from downloads and pictures', () => {
  const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8').replace(/\r\n/g, '\n');
  const c = vm.createContext({ window: {}, pool: () => BANNER, byId, byDl, uniq });
  vm.runInContext(phone.match(/^ {2}function featured\(\) \{[^]*?^ {2}}/m)[0], c);
  assert.equal(String(c.featured().map((a) => a.id)), 'pc,big,small,bare');
});
