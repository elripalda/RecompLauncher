const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

function fnTv(name) {
  const start = tv.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, name);
  return tv.slice(start, tv.indexOf('\n  }', start) + 4);
}
function line(start) {
  const i = tv.indexOf(start);
  assert.ok(i >= 0, start);
  return tv.slice(i, tv.indexOf('\n', i));
}

// Big Picture's Home with the player's games in the dock, everything around the dock stubbed.
function home(dock, games) {
  const same = (x) => x;
  const c = vm.createContext({
    S: { settings: { ui: { tv_dock: dock } }, jobs: {}, library: {} }, TV: { w: 1920, h: 1080 }, SX: 96,
    stateBadge: () => '', packWall: () => [], packFour: () => '', gridOf: (a) => a.grid || '', esc: same, t: same, svg: () => '', media: same, thumbOf: same, sharpOf: same, android: () => false, preload: () => {},
    dockList: () => ({ list: games, kind: 'mine' }), withGames: same, pool: () => [], tvHomeRows: () => [], status: () => 'installed',
    backdrop: () => '', bar: () => '', region: same, tvNotes: () => '', heroText: () => '', hints: () => '', libAppOf: () => null,
    wantCounts: () => {}, coversOnly: () => false, homeHints: () => [],
  });
  vm.runInContext(line('const heroOf = ') + '\n' + line('const wideArt = ') + '\n' + line('const gridArt = ') + '\n' + fnTv('pageHome'), c);
  return vm.runInContext('pageHome()', c);
}
const zelda = { id: 'z', name: 'Zelda', cover: 'z-cover', hero: 'z-hero', grid: 'z-grid' };
const mario = { id: 'm', name: 'Mario', cover: 'm-cover', hero: 'm-hero' };

test('Wide on the Home row shows a game\'s Grid picture with no name over it', () => {
  const html = home('wide', [zelda]);
  assert.match(html, /<img src="z-grid"/);
  assert.doesNotMatch(html, /class="cap"/);
});

test('Wide on the Home row keeps the background and name for a game with no Grid picture', () => {
  const html = home('wide', [mario]);
  assert.match(html, /<img src="m-hero"/);
  assert.match(html, /<span class="cap">Mario<\/span>/);
});

test('Covers on the Home row stay covers when a game has a Grid picture', () => {
  const html = home('', [zelda]);
  assert.match(html, /<img src="z-cover"/);
  assert.doesNotMatch(html, /z-grid/);
});
