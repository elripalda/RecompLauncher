// The desktop game page's Back: on the hero at the top, in the window's top strip once scrolled.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/app.css'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../ui/index.html'), 'utf8');
const fn = name => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// The real pageGame, with stand-ins for the parts of the page around Back.
function render(a, wall = []) {
  const c = vm.createContext({
    S: { site: 'https://recomplauncher.com', thumbs: 'https://recomplauncher.com/api/thumb.php',
      library: {}, mods: { game: [] }, settings: {}, setup: {} },
    packFour: () => '',
    T: { core: {} }, LOADED: new Set(), window: {}, GENRES: {}, CHEV_L: '', t: s => s, byId: () => a,
    gameTabs: () => [], consolesOf: x => [x.origin], oneConsole: x => x.origin, manyConsoles: () => false, consoleHTML: () => '', noEditionYet: () => false, recompName: x => x.name, packWall: () => wall, wallTiles: () => '<i></i>', WALL_W: 160, tileThumb: () => 400,
    ...Object.fromEntries(['wantCounts', 'gameTitle', 'actions', 'replacedNote', 'versionNote', 'heldNote',
      'stateNote', 'soonNote', 'consoleLine', 'includesBox', 'gameBody', 'originName'].map(k => [k, () => '']))
  });
  for (const name of ['esc', 'webUrl', 'THUMB_RE', 'THUMB_W', 'thumbW', 'thumbOf', 'media', 'pic']) {
    vm.runInContext(app.match(new RegExp(`^const ${name} = .*`, 'm'))[0], c);
  }
  vm.runInContext(fn('pageWall') + fn('pageGame'), c);
  return c.pageGame('game');
}
const game = { id: 'game', name: 'Game', hero: '/media/hero.jpg', cover: '/media/cover.jpg' };
const pack = { id: 'game', name: 'Pack' };
const backs = page => page.match(/data-act="back"/g) || [];
const backBar = /<div class="gp-backbar"><button type="button" class="btn glass gp-back" data-act="back">Back<\/button><\/div>\s*<div class="gp-hero">/;
const hero = page => page.match(/<div class="gp-hero">([^]*?)<\/div>\s*<div class="gp-top">/)[1];

test('a game page has one Back, so the keyboard and screen readers meet it once', () => {
  assert.equal(backs(render(game)).length, 1);
});

test('Back sits in its own bar just before the hero, not inside the hero that scrolls away', () => {
  const page = render(game);
  assert.match(page, backBar);
  assert.doesNotMatch(hero(page), /<button/);
});

test('a pack page with its games\' covers as its picture keeps the same one Back in the same bar', () => {
  const page = render(pack, ['/media/a.jpg', '/media/b.jpg']);
  assert.equal(backs(page).length, 1);
  assert.match(page, backBar);
  assert.match(hero(page), /class="gp-wall"/);
});

test('the bar sticks to the top of the scrolling page and takes no room', () => {
  assert.match(css, /^\.gp-backbar\{position:sticky;top:0;height:0;z-index:5\}$/m);
  assert.match(css, /^\.gp-back\{position:absolute;top:50px;left:40px\}$/m);
});

test('once the page scrolls, Back moves into the top strip and sits above it', () => {
  const strip = Number(css.match(/^\.topbar\{[^}]*height:(\d+)px;z-index:(\d+)/m)[2]);
  const docked = Number(css.match(/^\.topbar\.solid~#main \.gp-backbar\{z-index:(\d+)\}$/m)[1]);
  assert.ok(docked > strip, 'above the strip, so it takes its own clicks');
  assert.match(css, /^\.topbar\.solid~#main \.gp-back\.btn\.glass\{top:4px;height:34px;/m);
});

test('Back still takes the pointer while the rest of the page ignores it during a scroll', () => {
  assert.match(css, /^#main\.scrolling>\*,#main\.scrolling \.viewport>\.track\{pointer-events:none\}$/m);
  assert.match(css, /^#main\.scrolling \.gp-back\{pointer-events:auto\}$/m);
});

test('the strip turns solid as soon as the page scrolls, which is what moves Back', () => {
  assert.match(app, /const s = \$\('#main'\)\.scrollTop > 10; const bar = \$\('\.topbar'\); if \(bar\.classList\.contains\('solid'\) !== s\) bar\.classList\.toggle\('solid', s\);/);
});

test('the strip comes before the page, and Back is not part of its drag region', () => {
  const strip = html.match(/<div class="topbar" data-tauri-drag-region>[^]*?<main id="main"/)[0];
  assert.doesNotMatch(strip, /gp-back/);
  assert.ok(html.indexOf('class="topbar"') < html.indexOf('<main id="main"'));
});

test('the strip\'s Back follows the theme: its rule outranks the light theme\'s dark pill for the hero', () => {
  assert.match(css, /^body\.light \.gp-back\.btn\.glass\{background:rgba\(8,14,26,\.82\)/m);
  assert.match(css, /^\.topbar\.solid~#main \.gp-back\.btn\.glass\{[^}]*background:var\(--card2\);color:var\(--ink\);border-color:var\(--line2\)\}$/m);
  assert.match(css, /^\.topbar\.solid~#main \.gp-back\.btn\.glass:hover\{background:var\(--card3\);border-color:var\(--line3\)\}$/m);
});
