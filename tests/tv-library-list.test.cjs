// Big Picture's Library View: List. A row per game, and beside the list a panel with the game
// you're on, large, which follows you as you move along the list.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const SHOWN_TAG = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').match(/^const shownTag = .*$/m)[0];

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

const zelda = { id: 'z', name: 'Zelda', game: 'Ocarina of Time', origin: 'n64', cover: 'z-cover', hero: 'z-hero', grid: 'z-grid', logo: 'z-logo', blurb: 'A hero.', size: '70 MB' };
const mario = { id: 'm', name: 'Mario', cover: 'm-cover', hero: 'm-hero' };
const games = { z: zelda, m: mario };

// The List view as tv.js draws it, with the page around it stubbed. Zelda is installed.
function bigPicture() {
  const same = (x) => x;
  const pane = { dataset: {}, innerHTML: '', classList: { add() {}, remove() {} } };
  const c = vm.createContext({
    S: { settings: { ui: { tv_view: 'list' } }, library: { z: { id: 'z', tag: 'v1.2', last_played: 1 } }, running: new Set() }, updateOf: () => '',
    TV: {}, root: {}, pane,
    stateWord: () => '', packWall: () => [], packFour: () => '', gridOf: (a) => a.grid || '', logoOf: (a) => a.logo || '', isPackPage: () => false, esc: same, t: same, tf: same, media: same, thumbOf: same, sharpOf: same, android: () => false,
    htmlIn: (s, v) => s.replace('{game}', v.game), shownConsoles: (a) => [a.origin], consoleHTML: (a) => (a.origin === 'n64' ? 'Nintendo 64' : a.origin),
    timeLine: () => 'Played today', gamePlaytime: () => ({ played_secs: 7200 }), lastPlayed: () => 0, playedFor: () => '2 hours',
    storeVersion: () => '', window: { verText: same }, bannerWords: () => '', ago: () => 'today',
    basedGame: (a, words) => (!a.game || words ? a.game || '' : `<b>${a.game}</b>`),
    libAppOf: (id) => games[id], $: (sel) => (sel === '#tv-lpane' ? pane : null),
  });
  vm.runInContext([SHOWN_TAG, line('const wideArt = '), line('const gridArt = '), line('const heroKick = '), fnTv('basedLine'), fnTv('listView'), fnTv('listPane'), fnTv('listFollow')].join('\n'), c);
  return c;
}

test('Each game is a row with its Grid picture and when it was played', () => {
  const c = bigPicture();
  c.list = [zelda, mario];
  const html = vm.runInContext('listView(list)', c);
  assert.match(html, /class="tv-item tv-lrow" data-f data-key="L:z"[^]*<img src="z-grid"[^]*Zelda<small>Played today/);
});

test('A game with no Grid picture shows its background in its row', () => {
  const c = bigPicture();
  c.list = [mario];
  assert.match(vm.runInContext('listView(list)', c), /<img src="m-hero"/);
});

test('The panel opens on the first game, with its logo, line and facts', () => {
  const c = bigPicture();
  c.list = [zelda, mario];
  const html = vm.runInContext('listView(list)', c);
  assert.match(html, /<aside class="tv-lpane" id="tv-lpane" data-id="z">/);
  assert.match(html, /class="logo" src="z-logo"/);
  assert.match(html, /Based on <b>Ocarina of Time<\/b> · Nintendo 64/);
  assert.match(html, /<b>v1.2<\/b>Version/);
  assert.match(html, /<b>2 hours<\/b>Played/);
  assert.match(html, /<b>70 MB<\/b>Size/);
});

test('The panel opens on the game you were last on', () => {
  const c = bigPicture();
  c.TV.listId = 'm';
  c.list = [zelda, mario];
  assert.match(vm.runInContext('listView(list)', c), /data-id="m">/);
});

test('A game with no logo shows its name on the art', () => {
  const c = bigPicture();
  assert.match(c.listPane(mario), /<h3>Mario<\/h3>/);
});

test('Moving to a row shows that game in the panel', () => {
  const c = bigPicture();
  c.pane.dataset.id = 'z';
  c.listFollow({ dataset: { hero: 'm' } });
  assert.equal(c.TV.listId, 'm');
  assert.equal(c.pane.dataset.id, 'm');
  assert.match(c.pane.innerHTML, /<h3>Mario<\/h3>/);
});

// draw's own lines for where focus goes once a page is in, on a Library whose games are z and m.
function startsOn(tv_view, TV) {
  const want = vm.runInNewContext(`${line('const lastOn = ')}\n${line('let want = ')}\nwant`, {
    S: { settings: { ui: { tv_view } } }, TV: Object.assign({ view: 'library' }, TV),
    pick: (k) => (['L:z', 'L:m'].includes(k) ? k : null), prevKey: 'tab:store', dlTo: undefined, dlNext: [], first: 'L:z',
  });
  return want;
}

test('Coming back to the Library starts on the game you were last on in the List, not its first', () => {
  assert.equal(startsOn('list', { listId: 'm' }), 'L:m');
  assert.equal(startsOn('list', { listId: 'm', flowId: 'z' }), 'L:m', "not Cover Flow's game");
  assert.equal(startsOn('list', { listId: 'gone' }), 'L:z', 'one that isn\'t listed anymore: the first');
  assert.equal(startsOn('list', {}), 'L:z');
});

test("Cover Flow still starts on its own last game", () => {
  assert.equal(startsOn('flow', { flowId: 'm', listId: 'z' }), 'L:m');
});
