const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// Two pieces of app.js, run as they are: the names and pictures (applyCover, byId, libApp) and
// Discover's list (byGame, pickDiscView, discoverList). The rest of Discover's filters let every
// recomp through. The catalog has one recomp of Ocarina of Time.
const slice = (from, to) => {
  const start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  return app.slice(start, end);
};
const NAMES = slice('// The pictures Customize changes', '// The developer behind a recomp');
const STORE = slice('// Discover by game: one tile', 'const RUNS_ICO');
const SOON_LAST = app.match(/^const soonLast = .*$/m)[0];
const SAVE = app.match(/^function saveSettings\([^]*?^}/m)[0];
const GAME = 'The Legend of Zelda: Ocarina of Time';

// more: other catalog entries beside it.
function load(ui, more = []) {
  const oot = { id: 'oot', name: 'OoT Recomp', game: GAME, origin: 'n64', cover: 'c' };
  const apps = [oot, ...more];
  const yes = () => true;
  const ctx = vm.createContext({
    S: { settings: { ui }, arts: {}, library: {}, q: '', find: { sort: 'popular' } },
    index: () => ({ ids: new Map(apps.map((a) => [a.id, a])) }), verGroup: () => null, isPackPage: () => false, artId: (id) => id,
    visible: () => apps, withGames: (l) => l, forOS: yes, hiddenByProton: yes, showOk: yes, runsFits: yes, keepEnded: yes,
    runsPick: () => '', tagsOf: () => [], devOf: () => null, devName: () => '', originName: () => 'N64', shownConsoles: (a) => [a.origin], onConsole: yes, GENRES: {}, t: (x) => x,
    sMatch: (text, q) => text.toLowerCase().includes(q.toLowerCase()),
    applyEasySkip: () => {}, setClock: () => {}, settingsSaving: Promise.resolve(), invoke: async () => {}, fail: () => {}, render: () => {}, renewSupport: async () => {},
    byDlConsolesFirst: () => 0, recompCount: (l) => l.length, oneEach: (l) => l, sideBySide: (l) => l, turnkeyFirst: (l) => l,
  });
  vm.runInContext([NAMES, SOON_LAST, STORE, SAVE].join('\n'), ctx);
  return Object.assign(vm.runInContext('({ S, byId, libApp, byGame, pickDiscView, discoverList, saveSettings })', ctx), { oot });
}
const storeNames = (x) => x.discoverList().map((a) => a.name);

test('with game names preferred, the store opens on Games', () => {
  const x = load({ game_names: true });
  assert.equal(x.byGame(), true);
  assert.deepEqual(storeNames(x), [GAME]);
});

test('with game names preferred, switching the store to Recomps shows the recomp\'s own name', () => {
  const x = load({ game_names: true });
  // The Library and game pages already put the game's name on the catalog's recomp.
  assert.equal(x.byId('oot').name, GAME);
  x.pickDiscView('');
  const [tile] = x.discoverList();
  assert.equal(tile.name, 'OoT Recomp');
  assert.equal(tile.game, GAME);
});

test('the store\'s Recomps search finds a recomp by its own name under game names', () => {
  const x = load({ game_names: true });
  x.byId('oot');
  x.pickDiscView('');
  x.S.q = 'oot recomp';
  assert.deepEqual(storeNames(x), ['OoT Recomp']);
});

test('with recomp names preferred, the store opens on Recomps', () => {
  const x = load({});
  assert.equal(x.byGame(), false);
  assert.deepEqual(storeNames(x), ['OoT Recomp']);
});

test('the Library still shows game names when the setting asks for them', () => {
  const x = load({ game_names: true });
  x.pickDiscView('');
  assert.equal(x.byId('oot').name, GAME);
  assert.equal(x.libApp({ id: 'mine', name: 'My Build', game: 'Some Game' }).name, 'Some Game');
});

test('a name the player gave a recomp shows in the store\'s Recomps view', () => {
  const x = load({ game_names: true, names: { oot: 'My Zelda' } });
  x.pickDiscView('');
  assert.deepEqual(storeNames(x), ['My Zelda']);
});

test('changing the setting moves the store\'s starting view', () => {
  const x = load({});
  assert.equal(x.byGame(), false);
  x.S.settings.ui = { game_names: true };
  assert.equal(x.byGame(), true);
});

test('the store\'s view is never saved with the settings', () => {
  const x = load({});
  x.pickDiscView('games');
  assert.equal(x.S.settings.ui.disc_by, undefined);
});

test('turning the setting off and on again opens the store on Games, not the view picked by hand', () => {
  const x = load({ game_names: true });
  x.pickDiscView('');
  x.saveSettings({ ui: {} }, true);
  x.saveSettings({ ui: { game_names: true } }, true);
  assert.equal(x.byGame(), true);
});

// Big Picture's real poster() out of tv.js, on the catalog's own objects (its Catalog takes them
// as they are, never through byId), with the name helpers above. Everything else on a poster is
// left out: these tests read only its name.
const TV_POSTER = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8').match(/^ {2}function poster\([^]*?^ {2}}/m)[0];
function loadTv(ui) {
  const oot = { id: 'oot', name: 'OoT Recomp', game: GAME, origin: 'n64', cover: '' };
  const none = () => '';
  const ctx = vm.createContext({
    S: { settings: { ui }, arts: {}, library: {}, jobs: {} }, TV: { view: 'discover' },
    index: () => ({ ids: new Map([[oot.id, oot]]) }), verGroup: () => null, isPackPage: () => false, artId: (id) => id,
    stateBadge: () => '', status: () => 'get', easyTag: () => false, svg: none, android: () => false, packWall: () => [], packFour: () => '', gridArt: none, wideArt: none,
    media: none, thumbOf: none, cssUrl: none, coverLabelPush: none, coverLabel: none, devOf: () => null, TICK: none, fmtNum: String, t: (x) => x,
    esc: (x) => String(x ?? ''), consoleLine: () => '', newConId: () => 'con-1',
  });
  vm.runInContext(NAMES + TV_POSTER, ctx);
  return Object.assign(vm.runInContext('({ S, byId, poster })', ctx), { oot });
}
const tvName = (x) => x.poster(x.oot, 'g:oot').match(/<span class="tv-name">([^<]*)</)[1];

test('Big Picture\'s Catalog shows game names with the setting on', () => {
  assert.equal(tvName(loadTv({ game_names: true })), GAME);
});

test('Big Picture\'s Catalog shows recomp names with the setting off', () => {
  assert.equal(tvName(loadTv({})), 'OoT Recomp');
});

test('Big Picture\'s Catalog shows the setting\'s name whether or not the Library already renamed the recomp', () => {
  const x = loadTv({ game_names: true });
  x.byId('oot');
  x.S.settings.ui = {};
  assert.equal(tvName(x), 'OoT Recomp');
});

test('a name the player gave a recomp shows in Big Picture\'s Catalog', () => {
  assert.equal(tvName(loadTv({ game_names: true, names: { oot: 'My Zelda' } })), 'My Zelda');
});

// One game of a recomp that carries several, as withGames lists it: its own name, its pack's beside it.
const GEARS = { id: 'cog--gow', parent: 'cog', parentName: 'COGBox', name: 'Gears of War', game: 'Gears of War', origin: 'x360' };

test('the store\'s Recomps search finds a game inside a recomp by its own name and by its recomp\'s', () => {
  const x = load({}, [GEARS]);
  x.S.q = 'gears';
  assert.deepEqual(storeNames(x), ['Gears of War']);
  x.S.q = 'cogbox';
  assert.deepEqual(storeNames(x), ['Gears of War']);
});

test('the store\'s Games search finds a game inside a recomp by its recomp\'s name', () => {
  const x = load({ game_names: true }, [GEARS]);
  x.S.q = 'cogbox';
  assert.deepEqual(storeNames(x), ['Gears of War']);
});

test('a name the player gave a recomp shows in the store\'s Games view', () => {
  const x = load({ game_names: true, names: { oot: 'My Zelda' } });
  assert.deepEqual(storeNames(x), ['My Zelda']);
});

test('the store\'s Games search finds a recomp with no game name by the name it shows', () => {
  const x = load({ game_names: true }, [{ id: 'tool', name: 'Some Tool', origin: 'pc' }]);
  x.S.q = 'some tool';
  assert.deepEqual(storeNames(x), ['Some Tool']);
});
