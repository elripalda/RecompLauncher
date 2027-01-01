// A pack's page (a release that carries several games), on the desktop and in Big Picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ADDED = require('./added-games.cjs');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const same = (x) => x;

// The real actions(), with stand-ins for what it asks about the game. `pack`: isPackPage's answer.
function actionsFor(state, { pack = true, installed = false, ...more } = {}) {
  const env = {
    S: { library: installed ? { p: {} } : {}, setup: {}, os: 'linux', setupJobs: {}, jobs: {} },
    status: () => state, esc: same, t: same, tf: same, tn: same,
    canSetUpAgain: () => false, newPrepOpts: () => [], wantTag: () => '', wantCount: () => 0,
    isPackPage: () => pack, isSaved: () => false, turnkey: () => false,
    easyNotReady: () => false, isServer: () => false, otherInstalled: () => [],
    startingAttrs: () => '', playInside: (icon, word) => word,
    parentId: same, canCancel: () => true, canProton: () => false,
    canPause: () => true, progress: () => '<div class="prog"></div>',
    hasWindowsBuild: () => false, OS_NAME: {}, SAVE_ICON: () => '',
    MORE: '', PAUSE: '', XS: '', PLAY: '', DOWN: '[down]', DISC_S: '', PLUS: '', FOLDER_OPEN: '', PICK_ICON: '[grid]', CHECK: '[check]',
    ...more,
  };
  const run = new Function(...Object.keys(env), `${ADDED} ${fn('actions')} return actions;`);
  return run(...Object.values(env));
}
const main = (html) => (html.match(/<button type="button" class="btn big main"[^>]*data-act="([^"]+)"[^>]*>([^<]*)<\/button>/) || []).slice(1);

test('an installed pack\'s page: its main button says it\'s installed and still chooses a game', () => {
  const actions = actionsFor('installed', { installed: true });
  assert.deepEqual(main(actions({ id: 'p' })), ['pick-game', '[check]Installed · Choose a Game']);
  assert.deepEqual(main(actionsFor('update', { installed: true })({ id: 'p' })), ['pick-game', '[check]Installed · Choose a Game'], 'with an update too, Update stays beside it');
});

test('on Home\'s banner an installed pack keeps Choose a Game, which opens its page', () => {
  const actions = actionsFor('installed', { installed: true });
  assert.match(actions({ id: 'p' }, 'big', { lone: true }), /data-act="pick-game"[^>]*>\[grid\]Choose a Game</);
});

test('a single game keeps its own buttons', () => {
  const actions = actionsFor('installed', { pack: false, installed: true });
  assert.doesNotMatch(actions({ id: 'p' }), /Choose a Game/);
});

test('a pack that isn\'t installed: Install is its only main button, saved or not', () => {
  for (const isSaved of [() => false, () => true]) {
    const html = actionsFor('get', { isSaved })({ id: 'p' });
    assert.deepEqual(main(html), ['install', '[down]Install']);
    assert.doesNotMatch(html, /pick-game|addlib/, 'no Choose a Game or Add to Library beside it');
    assert.match(html, /data-act="have-it"/, 'Locate Installed stays, as in Big Picture');
  }
});

test('a pack that isn\'t installed keeps its games listed under the button, which Choose a Game used to point at', () => {
  const box = fn('includesBox');
  assert.doesNotMatch(box, /S\.library|status\(/, 'the list shows whether it\'s installed or not');
  assert.match(fn('pageGame'), /\$\{includesBox\(a\)\}/);
});

// A game's setup that ends while the pack's page is open takes Set Up off its tile there.
test('the open page draws its games again when they changed, and only then', () => {
  const drawn = [], slot = {}, page = { $: () => slot, includesBox: (a) => a.box, tileSig: (html) => html };
  page.morph = (el, html) => drawn.push(html);
  // The fresh tiles get their columns again, or they change size.
  page.evenGrids = () => drawn.push('columns');
  page.fitTitles = () => {};
  const redraw = new Function(...Object.keys(page), `${fn('redrawGames')}; return redrawGames;`)(...Object.values(page));
  redraw({ box: 'Set Up' });
  redraw({ box: 'Set Up' });
  redraw({ box: 'ready' });
  assert.deepEqual(drawn, ['Set Up', 'columns', 'ready', 'columns']);
});

test('a refresh of a pack\'s page draws the pack\'s games again', () => {
  const pack = { id: 'p' }, drawn = [], el = { innerHTML: '', dataset: { gp: 'p' }, classList: { add: same } };
  const page = {
    S: { view: 'game', arg: 'p', tab: 'overview', library: {}, setup: {}, mods: { p: [] } }, window: {},
    $: () => el, $$: () => [], byId: () => pack, redrawGames: (a) => drawn.push(a),
    gameTabs: () => [], actions: same, gameTitle: same, pageNote: same, gameBody: same, morph: same,
    reviveSoon: same, moveTabPill: same, paintLooks: same, fitTitles: same, layoutShelves: same, shineSupport: same,
  };
  new Function(...Object.keys(page), `${fn('refreshGame')}; refreshGame();`)(...Object.values(page));
  assert.deepEqual(drawn, [pack]);
});

test('a pack on its way shows its download, never Install again; a soon or unbuilt pack keeps its old button', () => {
  assert.match(actionsFor('busy')({ id: 'p' }), /class="prog"/);
  assert.doesNotMatch(actionsFor('busy')({ id: 'p' }), /data-act="install"/);
  assert.match(actionsFor('paused')({ id: 'p' }), /class="prog"/);
  assert.match(actionsFor('nobuild')({ id: 'p' }), /data-act="pick-game"/);
});

test('on Home\'s banner a pack that isn\'t installed keeps Choose a Game, which opens its page', () => {
  assert.match(actionsFor('get')({ id: 'p' }, 'big', { lone: true }), /data-act="pick-game"/);
});

test('Big Picture: a pack\'s games stay in the row below, and Install asks first', () => {
  assert.match(tv, /const inc = a\.parent \? \[\] : gamesOf\(a\.id, a\)/, 'the Includes row doesn\'t ask whether it\'s installed');
  assert.match(app.match(/^async function startInstall\([^]*?^}/m)[0], /if \(!\(await confirmPack\(id, pack\)\)\) return;/, 'it asks first, naming the pack');
});

test('Big Picture: a pack\'s main button installs it, or updates it when it has an update', async () => {
  const did = [];
  const c = vm.createContext({
    S: { library: {}, updates: {} }, TV: {}, parentId: (id) => id, updateOf: (id) => c.S.updates[id], sfx: () => {}, draw: () => {},
    updateGame: async (id) => did.push('update ' + id), startInstall: async (id) => did.push('install ' + id),
  });
  vm.runInContext(tv.match(/^ {2}const MAIN_DO = \{[^]*?^ {2}};/m)[0] + tv.match(/^ {2}async function activate\([^]*?^ {2}}/m)[0], c);
  const press = (id) => c.activate({ dataset: { tvact: 'install', id } });
  await press('p');
  c.S.library.p = {};
  c.S.updates.p = 'v2';
  await press('p');
  assert.deepEqual(did, ['install p', 'update p']);
});

test('a pack\'s games on its page carry no Installed label; their other labels, and every other row\'s, stay', () => {
  assert.match(fn('poster'), /: st === 'installed' && !mine && !inPack \? `<span class="badge tl">\$\{esc\(t\('Installed'\)\)\}<\/span>`/);
  assert.match(fn('poster'), /: st === 'update' \? `<span class="badge tr">/, 'Update is checked before it, for every tile');
  assert.match(fn('tile'), /poster\(a, opts\.mine, opts\.inst, opts\.wide, opts\.w, opts\.rank, opts\.move, opts\.inPack, name, opts\.inLibrary\)/);
  assert.match(fn('includesBox'), /tile\(x, \{ quick: true, inPack: true \}\)/);
  assert.equal((app.match(/inPack: true/g) || []).length, 1, 'only the pack page\'s Includes');
});

test('Big Picture: no Installed label in the pack\'s Includes row', () => {
  assert.match(tv, /st === 'installed' && TV\.view !== 'library' && !String\(key\)\.startsWith\('c:'\) && !String\(key\)\.startsWith\('inc:'\) \?/);
  assert.match(tv, /poster\(x, 'inc:' \+ x\.id\)/, 'the Includes row\'s keys start with inc:');
});

// The real applyCover() and isPackPage(), Show Game Names on, with `names` the player's own.
function named(a, names = {}, packs = { p: 2 }) {
  const env = {
    S: { settings: { ui: { game_names: true, names } }, library: {}, arts: {} },
    gameKey: (x) => x.gk || '', ART_KINDS: [], gameArt: () => '', usualArt: () => '',
    gamesOf: (id) => Array(packs[id] || 0).fill({}), artId: (id) => id,
  };
  const run = new Function(...Object.keys(env), `${app.match(/^function isPackPage\(a\) .*$/m)[0]} ${fn('ownName')} ${fn('shownName')} ${fn('ownPics')} ${fn('applyCover')} return applyCover;`);
  return run(...Object.values(env))(Object.assign({}, a), a.id).name;
}

test('Show Game Names never renames a pack: it keeps its own name', () => {
  assert.equal(named({ id: 'p', name: 'COGBox', game: 'Gears of War collection' }), 'COGBox');
  // So "Install <name>?" names the pack, as the page does.
  assert.match(app.match(/^(?:async )?function confirmPack\([^]*?^}/m)[0], /const name = \(byId\(id\) \|\| \{\}\)\.name \|\| id;\n\s+const title = tf\('Install \{name\}\?', \{ name \}\);/);
});

test('Show Game Names still names each of a pack\'s games, and a single game, after their game', () => {
  assert.equal(named({ id: 'p--g1', parent: 'p', name: 'Gears of War', game: 'Gears of War' }), 'Gears of War');
  assert.equal(named({ id: 'solo', name: 'TotK Recomp', game: 'Tears of the Kingdom' }), 'Tears of the Kingdom');
  assert.equal(named({ id: 'eds', name: 'NSD3Recomp', game: 'Diablo III' }, {}, { eds: 0 }), 'Diablo III', 'a game in editions is one game, not a pack');
});

test('a name the player gave wins, on a pack and on its games', () => {
  assert.equal(named({ id: 'p', name: 'COGBox', game: 'Gears of War collection' }, { p: 'My Gears' }), 'My Gears');
  assert.equal(named({ id: 'p--g1', parent: 'p', name: 'Gears of War', game: 'Gears of War' }, { 'p--g1': 'Gears 1' }), 'Gears 1');
});

test('the new button text is one fixed text, in every language file', () => {
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(d['Installed · Choose a Game'], `${f} has it`);
    assert.ok(d['Choose a Game'], `${f} has Choose a Game`);
  }
});

// A pack's Wikipedia article would be one of its games' (COGBox's lands on Gears of War 2): a pack shows
// only the About set for it on the site, which is left empty when none fits the whole pack.
function aboutOn(a, pack) {
  const asked = [];
  const vm = require('node:vm');
  const c = vm.createContext({ S: { info: { [a.id]: { title: 'One Game', kind: 'Video game', text: 'About one game.', url: 'u' } } }, isPackPage: () => pack, aboutFacts: () => [], igdbCard: (ab) => 'IGDB ' + ab.summary, loadInfo: (id) => asked.push(id), esc: same, t: same, tf: same });
  vm.runInContext(fn('aboutCard'), c);
  return { html: c.aboutCard(a), asked };
}
test('a pack with an About set on the site shows it', () => {
  assert.deepEqual(aboutOn({ id: 'p', about: { summary: 'The whole collection.' } }, true), { html: 'IGDB The whole collection.', asked: [] });
});
test('a pack with none shows no About, and never asks Wikipedia', () => {
  assert.deepEqual(aboutOn({ id: 'p' }, true), { html: '', asked: [] });
  assert.deepEqual(aboutOn({ id: 'p', about: { summary: '' } }, true), { html: '', asked: [] });
});
test('its games, a game in editions and a single game keep their About, Wikipedia\'s too', () => {
  assert.equal(aboutOn({ id: 'g', about: { summary: 'The game.' } }, false).html, 'IGDB The game.');
  assert.match(aboutOn({ id: 'g' }, false).html, /About one game\./);
});
test('Big Picture and the phone do the same', () => {
  assert.match(tv, /const pack = isPackPage\(a\);\r?\n {4}if \(!pack && S\.info\[id\] === undefined\) loadInfo\(id\);/);
  assert.match(tv, /const info = !pack && S\.info\[id\]/);
  assert.match(tv, /const ab = a\.about && /);
  const vm = require('node:vm');
  const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
  const src = phone.match(/^ {2}function gameAbout\(a, full\) \{[^]*?^ {2}\}/m)[0];
  const asked = [];
  const c = vm.createContext({ S: { info: { p: { title: 'One Game', text: 'Wiki on one game.' } } }, isPackPage: () => true, asked: () => true, loadInfo: (id) => { asked.push(id); return Promise.resolve(); }, soon: () => {}, notesLine: same, aboutFacts: () => [], aboutSource: () => null, isAI: () => false, esc: same, t: same, tf: same });
  vm.runInContext(src, c);
  const none = c.gameAbout({ id: 'p', blurb: 'Four games in one.' });
  assert.match(none, /Four games in one\./);
  assert.doesNotMatch(none, /Wiki on one game/);
  assert.deepEqual(asked, []);
  assert.match(c.gameAbout({ id: 'p', about: { summary: 'The whole collection.' } }), /The whole collection\./);
});
