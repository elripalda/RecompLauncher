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
const SAVE = app.match(/^function saveSettings\([^]*?^}/m)[0];
const GAME = 'The Legend of Zelda: Ocarina of Time';

function load(ui) {
  const oot = { id: 'oot', name: 'OoT Recomp', game: GAME, origin: 'n64', cover: 'c' };
  const yes = () => true;
  const ctx = vm.createContext({
    S: { settings: { ui }, arts: {}, library: {}, q: '', find: { sort: 'popular' } },
    index: () => ({ ids: new Map([[oot.id, oot]]) }), verGroup: () => null, isPackPage: () => false,
    visible: () => [oot], withGames: (l) => l, forOS: yes, hiddenByProton: yes, showOk: yes, runsFits: yes, keepEnded: yes,
    runsPick: () => '', tagsOf: () => [], originName: () => 'N64', GENRES: {}, t: (x) => x,
    sMatch: (text, q) => text.toLowerCase().includes(q.toLowerCase()),
    applyEasySkip: () => {}, setClock: () => {}, settingsSaving: Promise.resolve(), invoke: async () => {}, fail: () => {}, render: () => {},
    byDlConsolesFirst: () => 0, recompCount: (l) => l.length, oneEach: (l) => l, sideBySide: (l) => l, turnkeyFirst: (l) => l,
  });
  vm.runInContext(NAMES + STORE + SAVE, ctx);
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
