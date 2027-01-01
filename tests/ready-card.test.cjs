const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// Before you play's copy row, from what game_setup says (copyFormats stands in for the console's formats).
const PLAY_WORD = "const playWord = () => 'Play';";
const copyState = (su) => new Function('copyFormats', `${fn(app, 'copyState')}; return copyState;`)(() => ({ exts: ['gb', 'gbc', 'zip'] }))('g', su);
// Its other files' rows.
const otherFileRows = (su) => new Function('tf', 'baseName', 'esc', 't', `${fn(app, 'otherFileRows')}; return otherFileRows;`)((s, o) => s.replace('{file}', o.file), (p) => p.split('/').pop(), (x) => x, (x) => x)(su);

const rom = ['gba', 'zip', '7z'];
const keys = { id: 'keys', label: 'Your prod.keys', role: 'key', path: 'C:/keys/prod.keys', active: true, optional: false, shared: '', runtime: false };

test('a game of several, set up through its own input, shows the file it uses', () => {
  // game_setup sends the game's main input as the copy, with its formats.
  const cs = copyState({ needs: 'x', copy: 'C:/roms/emerald.gba', copy_extensions: rom, inputs_ready: true, inputs: [] });
  assert.equal(cs.file, 'C:/roms/emerald.gba');
});

test('a game not set up yet asks for its own input\'s formats, not the console\'s', () => {
  const cs = copyState({ needs: 'x', copy: null, copy_extensions: rom, inputs_ready: false, inputs: [] });
  assert.equal(cs.file, '');
  assert.deepEqual(cs.exts, rom);
});

test('a copy set up before, with a new build due after an update, is still shown as set up', () => {
  const cs = copyState({ needs: 'x', copy: 'C:/games/sky', copy_extensions: [], inputs_ready: false, status: { ready: false, reason: 'rebuild', changed: true } });
  assert.equal(cs.file, 'C:/games/sky');
});

test('a copy picked and not set up yet isn\'t shown as set up', () => {
  const cs = copyState({ needs: 'x', copy: 'C:/roms/red.gb', copy_extensions: rom, inputs_ready: false, inputs: [] });
  assert.equal(cs.file, '');
});

test('shared keys are never named as the copy: they\'re a row of their own', () => {
  const su = { needs: 'x', copy: 'C:/roms/emerald.gba', copy_extensions: rom, inputs_ready: true, inputs: [keys] };
  assert.equal(copyState(su).file, 'C:/roms/emerald.gba');
  const rows = otherFileRows(su);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].k, 'Your prod.keys');
  assert.equal(rows[0].v, true);
});

test('a copy with no formats of its own asks for the console\'s', () => {
  const cs = copyState({ needs: 'x', copy: 'C:/games/game.iso', inputs_ready: true });
  assert.equal(cs.file, 'C:/games/game.iso');
  assert.deepEqual(cs.exts, ['gb', 'gbc', 'zip']);
});

test('the update is a row with the game\'s other files, asked for until it\'s picked', () => {
  const update = { id: 'update', label: 'Your 1.02 update', path: null, active: true, optional: false, shared: '', runtime: false };
  const dlc = { id: 'dlc', label: 'DLC', path: null, active: true, optional: true, shared: '', runtime: false };
  const rows = otherFileRows({ needs: 'x', inputs: [update, dlc] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].k, 'Your 1.02 update');
  assert.equal(rows[0].v, null);
  // Still a thing to do, but picked in Easy Setup (the main button), not from the card.
  assert.equal(rows[0].todo, true);
  assert.equal(rows[0].fix, '');
});

// The card only says where each file stands: setting the game up is the main button's and the
// Manage tab's, never a second button here (it confused players and could start a setup mid-build).
test('Before you play has no button that sets the game up or picks its copy', () => {
  const card = ['readyRows', 'otherFileRows', 'cutRow', 'readyCard'].map((n) => fn(app, n)).join('\n');
  assert.doesNotMatch(card, /data-act="setup"/);
  assert.doesNotMatch(card, /found-fix/);
});

// Before you play as the game page renders it (Big Picture shows the same rows): the real readyRows,
// readyCard, copyState and okMark, with the game's setup state and the PC stubbed.
function card({ owned, su, library = {}, a = { id: 'sky', name: 'Sky' } }) {
  const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
  const c = vm.createContext({
    S: { os: 'windows', easy: new Set(['sky']), library, owned, setup: { sky: su }, pc: {} },
    t: (s) => s, tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]), esc: String, baseName: (p) => p.split('/').pop(),
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    status: () => 'get', buildWaits: () => false, setupStatus: () => null, copyNotNeeded: () => false,
    copyFormats: () => ({ exts: ['iso'] }), fmtTags: (e) => e.join(' '), copyLine: () => '<button type="button" data-act="copies">Game detected · 1 file found</button>',
    missLine: () => '', otherFileRows: () => [], systemRows: () => [], copyGoneText: () => '',
  });
  const okMark = app.match(/^const okMark = [^]*?\);$/m)[0];
  vm.runInContext(line('feedsCopy') + '\n' + okMark + '\n' + line('checkRow') + '\n' + ['copyState', 'readyRows', 'readyTodo', 'readyCard'].map((n) => fn(app, n)).join('\n') + '\nthis.readyRows = readyRows; this.readyCard = readyCard;', c);
  return { rows: Array.from(c.readyRows(a)), html: c.readyCard(a) };
}
const notSetUp = { needs: 'x', copy: null, copy_extensions: ['iso'], inputs_ready: false, inputs: [] };
const found = { sky: { path: 'C:/games/sky.iso' } };

test('a copy found on this PC, the game not set up yet, is a tick and not a thing to do', () => {
  const { rows, html } = card({ owned: found, su: notSetUp });
  const copy = rows.find((r) => r.k === 'Your copy of the game');
  assert.equal(copy.v, true);
  assert.ok(!copy.todo);
  assert.doesNotMatch(html, /things? to do/);
  assert.match(html, /Everything it needs is here/);
  assert.match(html, /mark ok/);
  assert.doesNotMatch(html, /mark (maybe|no)/);
  // The row still opens the list of copies found.
  assert.match(html, /data-act="copies"/);
  // Not installed yet: still Before you play, with nothing on it to do.
  assert.match(html, /<h3>Before you play<\/h3>/);
});

test('before a pack is installed, one of its games says the same about its copy as the pack', () => {
  const pack = card({ owned: {} }), game = card({ owned: {}, a: { id: 'sky--one', name: 'One', parent: 'sky', needs: 'x' } });
  assert.match(pack.html, /You insert it after it installs/);
  assert.equal(game.html, pack.html);
});

test('a copy found on this PC is a tick on a game that\'s set up too', () => {
  const { html } = card({ owned: found, su: { ...notSetUp, copy: 'C:/games/sky.iso', inputs_ready: true }, library: { sky: {} } });
  assert.doesNotMatch(html, /things? to do/);
  assert.match(html, /mark ok/);
  assert.match(html, /<h3>Ready to play<\/h3>/);
});

test('no copy found is still a thing to do on Before you play', () => {
  const { rows, html } = card({ owned: {}, su: notSetUp });
  const copy = rows.find((r) => r.k === 'Your copy of the game');
  assert.equal(copy.v, null);
  assert.equal(copy.todo, true);
  assert.match(html, /1 thing to do/);
});

test('an emulator has no row for a copy of a game', () => {
  const { rows } = card({ owned: {}, su: { ...notSetUp, program: true }, library: { sky: {} } });
  assert.equal(rows.length, 0);
});

// Big Picture's page of the same game: the real pageGame, with the rows the desktop's card has and
// stand-ins for the parts of the page around them.
function bigPicture(game, more = {}) {
  const { rows } = card(game);
  const a = { id: 'sky', name: 'Sky' }, none = () => '', nothing = () => null, empty = () => [];
  const c = vm.createContext({
    S: { library: game.library || {}, setup: { sky: game.su }, shots: { sky: [] }, mods: { sky: null }, info: { sky: null }, updates: {} },
    window: { followLink: nothing }, GENRES: {}, DISC_S: '', pageApp: () => a, byId: () => a, parentId: (id) => id, updateOf: nothing, heldOf: nothing, readyRows: () => rows,
    t: (s) => s, esc: String, tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]), tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    haveFile: () => ({}), relFile: () => ({}), region: (html) => html, status: () => (game.library ? 'installed' : 'get'), playInside: (icon, word) => word,
    ...Object.fromEntries(['wantCounts', 'conChip', 'glyph', 'svg', 'startingAttrs', 'wantTag', 'backdrop', 'gameBar', 'titleOf', 'tvPartOf', 'gameNoteTV', 'tvRuns', 'tvSysReq', 'ownAbout', 'achGameTV', 'hints', 'date', 'storeVersion', 'notesLine'].map((k) => [k, none])),
    ...Object.fromEntries(['devOf', 'devPic', 'projectState', 'greatOnDeck', 'takesGames', 'isPackPage', 'gamePlaytime', 'verGroup', 'hasSettings', 'looksHere', 'replacedBy', 'basedGame', 'canSetUpAgain', 'isServer', 'easyNotReady', 'turnkey', 'isSaved', 'wantCount'].map((k) => [k, nothing])),
    ...Object.fromEntries(['playtimeRows', 'storeFacts', 'tagsOf', 'gamesOf', 'moreLike'].map((k) => [k, empty])),
    ...more,
  });
  Object.assign(c, { devName: none, setUpByYou: none, easyTag: none });
  const okMark = app.match(/^const okMark = [^]*?\);$/m)[0];
  // Its buttons are the page's own too (mainActs).
  const page = ['mainActs', 'mainButton', 'sideButtons', 'pageGame'].map((name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0]);
  const buttons = ['btn', 'playButton'].map((name) => tv.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0]);
  vm.runInContext([okMark, PLAY_WORD, fn(app, 'readyTodo'), ...buttons, ...page].join('\n'), c);
  return c.pageGame('sky');
}

test('Big Picture counts a file not set up yet as the desktop does: an installed game isn\'t called ready', () => {
  const game = { owned: {}, su: notSetUp, library: { sky: {} } };
  assert.match(card(game).html, /<h3>Before you play<\/h3><span>1 thing to do<\/span>/);
  const page = bigPicture(game);
  assert.match(page, /<h2>Before you play <small>1 thing to do<\/small><\/h2>/);
  // The row itself has no tick.
  assert.match(page, /<dt>Your copy of the game<\/dt><dd><span class="mark maybe"/);
});

test('Big Picture says how many things are left to do before a game is installed', () => {
  const game = { owned: {}, su: notSetUp };
  assert.match(card(game).html, /1 thing to do/);
  assert.match(bigPicture(game), /<h3>Before you install <small>1 thing to do<\/small><\/h3>/);
});

test('Big Picture calls a game with a copy found on this PC ready, as the desktop does', () => {
  const game = { owned: found, su: notSetUp, library: { sky: {} } };
  assert.match(card(game).html, /<h3>Ready to play<\/h3>/);
  assert.match(bigPicture(game), /<h2>Ready to play<\/h2>/);
});

// A player with a controller goes down the page: the games come before the text, as on the desktop.
test('Big Picture has a plugin\'s program\'s games above what the plugin says about it', () => {
  const said = [{ title: 'Controllers', text: ['Plug one in.'] }];
  const page = bigPicture({ owned: {}, su: notSetUp, library: { sky: {} } }, {
    window: { followLink() {}, programAbout: () => said },
    gamesOf: () => [{ id: 'hopper' }], poster: () => '', row: (name, title) => `<h3>${title}</h3>`,
  });
  assert.ok(page.includes('Includes 1 Game') && page.includes('Plug one in.'));
  assert.ok(page.indexOf('Includes 1 Game') < page.indexOf('Plug one in.'));
});
