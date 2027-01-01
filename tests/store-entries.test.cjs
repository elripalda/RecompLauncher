// Real entries of the store's list (recomplauncher.com/pc-catalog.json), whole, through the window's
// real code. Entries made up for a test only have the fields its writer thought of, so a field the
// launcher adds under a name the store uses too goes unseen: every store game lost its Updates tab
// that way. store-entries.json: a normal game, a pack with its games, one without launcher support.
// Take new ones over whole when the store's fields change.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const entries = require('./store-entries.json');
const { realWindow } = require('./real-window.cjs');

const GAME = 'reg2', PACK = 'ghclassic', PACK_GAME = 'ghclassic--gh2', NO_SUPPORT = 'ico-pc';
const PAGES = [GAME, PACK, PACK_GAME, NO_SUPPORT];

// A game's record in the Library, as the core writes it after an install.
const installed = ({ id, name, repo, tag }) => [id, { id, name, repo, tag, path: `/games/${id}`, asset: 'game.zip', size: 1, sessions: [] }];

function launcher(library = {}) {
  const w = realWindow();
  w.window.sent = JSON.stringify({ entries, library, packGames: entries.find((a) => a.id === PACK).games });
  w.run(`{
    const { entries, library, packGames } = JSON.parse(sent);
    S.cat = { apps: entries, titles: [], developers: [] };
    S.library = library;
    if (library.${PACK}) S.gameSets = { ${PACK}: { games: packGames } };
    expandLib();
    S.view = 'game';
  }`);
  return w;
}
const store = launcher();
const library = launcher(Object.fromEntries(entries.map(installed)));

const page = (w, id) => w.run(`S.arg = '${id}'; S.tab = 'overview'; pageGame('${id}')`);
const tabs = (html) => [...html.matchAll(/data-act="tab" data-tab="(\w+)"/g)].map((m) => m[1]);
const menu = (w, id) => Array.from(w.run(`gameMenu('${id}')`), (x) => x.act).filter(Boolean);
const tvPage = (w, id) => w.run(`tvForTest.pageGame('${id}')`);
const tvButtons = (html) => [...html.matchAll(/data-key="(g-[\w-]+)"/g)].map((m) => m[1]);
const tvOptions = (w, id) => Array.from(w.run(`tvForTest.gameSheetParts('${id}').items`), (x) => x.label);
const has = (list, wanted) => assert.deepEqual(wanted.filter((x) => !list.includes(x)), [], `missing from: ${list.join(', ')}`);
const hasNot = (list, unwanted) => assert.deepEqual(unwanted.filter((x) => list.includes(x)), []);

for (const id of PAGES) {
  test(`${id}: its page in the store has its tabs`, () => {
    assert.deepEqual(tabs(page(store, id)), ['overview', 'updates']);
  });

  test(`${id}: its page has its tabs once it's installed`, () => {
    assert.deepEqual(tabs(page(library, id)), ['overview', 'updates', 'looks', 'saves', 'installed']);
  });

  test(`${id}: its page has the Launcher Support box, installed or not`, () => {
    assert.match(page(store, id), /<div class="card sup-card">/);
    assert.match(page(library, id), /<div class="card sup-card">/);
  });

  test(`${id}: its menu once it's installed`, () => {
    const acts = menu(library, id);
    has(acts, ['pin', 'hide', 'customize', 'url', 'uninstall']);
    hasNot(acts, ['game-file', 'game-out']);
  });

  test(`${id}: its page in Big Picture has its buttons`, () => {
    has(tvButtons(tvPage(store, id)), ['g-main', 'g-haveit', 'g-more']);
    has(tvButtons(tvPage(library, id)), ['g-main', 'g-shots', 'g-set', 'g-more']);
  });

  test(`${id}: its Options in Big Picture once it's installed`, () => {
    const labels = tvOptions(library, id);
    has(labels, ['Change Art', 'Hide from Catalog', 'Saves', 'Update automatically', 'Pause Updates', 'Other versions', 'Uninstall']);
    hasNot(labels, ['Pick Its File Again', 'Remove from Library']);
  });
}

test('a game without launcher support says so in the box', () => {
  assert.match(page(store, NO_SUPPORT), /No support yet/);
});

test('a pack\'s games that take no options say they\'re picked in its menu', () => {
  assert.match(page(store, PACK), /Pick the game in its menu/);
});

test('what marks a game as the player\'s own is no field of the store\'s', () => {
  const keys = (game) => Array.from(store.run(`Object.keys(childApp({ id: 'p' }, ${JSON.stringify(game)}))`));
  const plain = keys({ id: 'g', name: 'G' });
  const marks = keys({ id: 'g', name: 'G', file: '/roms/g.iso' }).filter((k) => !plain.includes(k));
  const storeFields = new Set(entries.flatMap(Object.keys));
  assert.notDeepEqual(marks, []);
  assert.deepEqual(marks.filter((k) => storeFields.has(k)), []);
});
