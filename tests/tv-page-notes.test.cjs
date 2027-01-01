// Big Picture's game page says what the desktop's says: what is still to do before Play, the note
// about a version that crashes, and Missing on a game whose folder is gone. The real code runs here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ADDED = require('./added-games.cjs');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const cut = (src, re) => (src.match(re) || [''])[0];
const fn = (name) => cut(app, new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
const line = (name) => cut(app, new RegExp(`^const ${name} = .*$`, 'm'));
const tvFn = (name) => cut(tv, new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'));
const tvLine = (name) => cut(tv, new RegExp(`^  const ${name} = .*$`, 'm'));

const none = () => '';
const QUIET = ['wantCounts', 'loadMods', 'loadInfo', 'loadSetup', 'conChip', 'devOf', 'devPic', 'projectState', 'greatOnDeck', 'gamePlaytime', 'storeVersion', 'date', 'mainButton', 'sideButtons',
  'verGroup', 'hasSettings', 'looksHere', 'notesLine', 'backdrop', 'gameBar', 'titleOf', 'tvPartOf', 'basedGame', 'ownAbout', 'tvSysReq', 'achGameTV', 'hints', 'tvRuns', 'glyph', 'svg', 'coverLabel',
  'coverLabelPush', 'consoleLine', 'newConId', 'packFour', 'thumbOf', 'savedSoon', 'easyTag', 'sfx', 'renderSide', 'refreshGame', 'gridOf', 'pic', 'wideArt', 'stateNote', 'relFile', 'plugMark', 'soonNoteText', 'canSetUpAgain', 'favMark', 'tileThumb'];

// Big Picture and the desktop with the game `g` (or `a`), and what the launcher knows about it.
function launcher({ S = {}, a = {}, rows = [], apps = {}, group = null } = {}) {
  const did = [];
  const game = { id: 'g', name: 'Game', ...a };
  const c = vm.createContext({
    ...Object.fromEntries(QUIET.map((k) => [k, none])),
    S: { library: { g: { id: 'g', tag: 'v2', prev_tag: 'v1' } }, updates: {}, held: {}, jobs: {}, owned: {}, setup: { g: null }, mods: { g: 'loading' }, info: { g: null }, shots: { g: [] }, settings: { ui: {} },
      running: new Set(), uninstalling: new Set(), missing: new Set(), ...S },
    a: game, did, TV: { view: 'game', arg: 'g' }, window: { followLink: () => null }, GENRES: {}, STATE_ICON: {}, STATE_PILL: {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), esc: String,
    byId: (id) => (id === game.id ? game : apps[id]), pageApp: () => game, devName: none, setUpByYou: none, parentId: (id) => id.split('--')[0], subOf: () => null, forOS: () => true, isPackPage: () => false, isSaved: () => false, android: () => true, follows: () => [],
    readyRows: () => rows, okMark: String, haveFile: () => ({}), playtimeRows: () => [], tagsOf: () => [], gamesOf: () => [], moreLike: () => [], aboutFacts: () => [], region: (html) => html, packWall: () => [],
    shownName: (x) => x.name, recompName: (x) => x.name, heldIds: () => new Set(), pickWhy: () => '', focused: () => null, storeFacts: () => [], draw: () => did.push('draw'),
    startInstall: async (...x) => { did.push(['startInstall', ...x]); }, toggleHold: async (id) => { did.push(['toggleHold', id]); },
    saveUi: async (patch) => { Object.assign(c.S.settings.ui, patch); },
  });
  if (group) c.verGroup = () => group;
  vm.runInContext([
    ADDED, ...['isMissing', 'checkRow', 'verKey', 'updateOf', 'heldOf', 'versionNotice', 'gameNotice'].map(line),
    ...['status', 'poster', 'badVersion', 'offStoreNotice', 'crashNotice', 'heldNotice', 'replacedBy', 'replacedNotice', 'betterOf', 'betterNotice', 'noticeGo', 'pageNote', 'readyTodo', 'readyCard'].map(fn),
    ...['btn', 'STATE_WORDS', 'stateWord'].map(tvLine), cut(tv, /^  const stateBadge = [^]*?^  };/m), ...['gameNoteTV', 'noticeActTV', 'pageGame'].map(tvFn),
    `const bp = { poster: (() => { ${tvFn('poster')}; return poster; })() };`,
  ].join('\n'), c);
  const run = (code) => vm.runInContext(code, c);
  return { S: c.S, did, run, page: () => run("pageGame('g')") };
}
const BAD = { bad_versions: [{ version: 'v2', use: 'v1' }] };

test('a copy still to pick is a thing to do before Play, as on the desktop', () => {
  const rows = [{ k: 'Your copy of the game', d: '', v: null, todo: true, fix: '' }];
  const l = launcher({ rows });
  assert.match(l.run('readyCard(a)'), /Before you play<\/h3><span>1 thing to do/);
  assert.match(l.page(), /<h2>Before you play <small>1 thing to do<\/small><\/h2>/);
});

test('with everything there the page says Ready to play', () => {
  assert.match(launcher({ rows: [{ k: 'Your copy of the game', d: '', v: true, fix: '' }] }).page(), /<h2>Ready to play<\/h2>/);
});

test('the page says the installed version crashes for a lot of players', () => {
  const html = launcher({ a: BAD }).page();
  assert.match(html, /This Version Is Crashing a Lot/);
  assert.match(html, /v2 is crashing for a lot of players\. v1 works for most\./);
});

test('Go Back installs the version that works, from a button the controller reaches', async () => {
  const l = launcher({ a: BAD });
  assert.match(l.page(), /data-f data-key="g-n:goback" data-tvact="notice" data-id="g" data-what="goback" data-to="v1"><span>Go Back to v1</);
  await l.run("noticeActTV('g', 'goback', 'v1')");
  assert.deepEqual(l.did[0], ['startInstall', 'g', undefined, 'v1']);
});

test('the page says an update on offer crashes for a lot of players', () => {
  assert.match(launcher({ S: { updates: { g: 'v3' } }, a: { bad_versions: [{ version: 'v3' }] } }).page(), /The Update Is Crashing a Lot/);
});

test('Not Now hides the better version, and the page is drawn again', async () => {
  const l = launcher({ apps: { better: { id: 'better', name: 'Better' } }, group: { suggest: true, pick: 'better', name: 'Game', list: [] } });
  assert.match(l.run('gameNoteTV(a)'), /A Better Version Is Out/);
  await l.run("noticeActTV('g', 'better-off', 'better')");
  assert.equal(l.run('gameNoteTV(a)'), '');
  assert.deepEqual(l.did, ['draw']);
});

test('the desktop and Big Picture offer the same buttons for each note', () => {
  const acts = (html) => [...html.matchAll(/data-(?:what|act)="([^"]+)"/g)].map((m) => m[1]);
  for (const what of [{ a: BAD }, { S: { held: { g: 'v3' } } }, { S: { cat: { replaced: { g: 'new' } } }, apps: { new: { id: 'new', name: 'New' } } }]) {
    const l = launcher(what);
    assert.equal(acts(l.run('gameNoteTV(a)')).length, 1);
    assert.deepEqual(acts(l.run('gameNoteTV(a)')), acts(l.run('pageNote(a)')));
  }
});

test('Move to It goes on on the new listing\'s page', async () => {
  const l = launcher({ S: { cat: { replaced: { g: 'new' } } }, apps: { new: { id: 'new', name: 'New' } } });
  l.run("moveListing = async (from, to) => { S.library[to] = S.library[from]; }");
  await l.run("noticeActTV('g', 'move-listing', 'new')");
  assert.equal(l.run('TV.arg'), 'new');
});

test('a game whose folder is gone is marked Missing', () => {
  assert.match(launcher({ S: { missing: new Set(['g']) } }).run("bp.poster(a, 'k')"), /tv-badge miss">Missing</);
});

test('one game of a recomp whose folder is gone is Missing too, on the desktop as well', () => {
  const l = launcher({ a: { id: 'pack--g' }, S: { library: { 'pack--g': { id: 'pack--g' } }, missing: new Set(['pack']) } });
  assert.match(l.run("bp.poster(a, 'k')"), />Missing</);
  assert.match(l.run('poster(a, true)'), />Missing</);
});
