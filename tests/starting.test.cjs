// From the press on Play until the game runs, its Play buttons say "Starting…". The window's own code
// runs here: playGame and everything the start goes through in app.js, and the real buttons.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ADDED = require('./added-games.cjs');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tvFn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const tvLine = (name) => tv.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0];
const settle = () => new Promise((ok) => setImmediate(ok));

// A Play button as the page has it: what it says follows aria-disabled, as in app.css (.starts).
function buttonFrom(html) {
  const word = (re) => (html.match(re) || [, ''])[1];
  const rest = word(/<span class="rest">([^<]*)<\/span>/) || word(/class="qp"[^>]*title="([^"]*)"/);
  // A cover's button is only an icon: its word is the label beside it.
  const going = word(/<span class="going">([^<]*)<\/span>/) || word(/<span class="badge tr">([^<]*)<\/span>/);
  let off = html.includes('aria-disabled="true"');
  return {
    says: () => (off ? going : rest),
    setAttribute: () => { off = true; },
    removeAttribute: () => { off = false; },
  };
}

// `core`: what each of the core's commands answers. Nothing answers by itself: the start waits.
function launcher({ bigPicture = false, core = {}, more = {} } = {}) {
  const seen = { calls: [], draws: 0, toasts: [], opened: [], buttons: [], windows: [], failed: [], timer: null };
  const stub = () => '';
  const c = vm.createContext({
    S: { library: { g: { id: 'g', name: 'Game' }, other: { id: 'other', name: 'Other' } }, jobs: {}, running: new Set(), uninstalling: new Set(), missing: new Set(), setup: {}, updates: {}, easy: new Set(), os: 'windows', settings: {} },
    window: {}, console, CSS: { escape: String },
    document: { body: { classList: { contains: (k) => bigPicture && k === 'tv-on' } } },
    setTimeout: (f) => { seen.timer = f; return 1; },
    clearTimeout: () => { seen.timer = null; },
    $$: () => seen.buttons,
    invoke: async (cmd, args) => { seen.calls.push(cmd); return core[cmd] ? core[cmd](args) : null; },
    t: (s) => s, N_: String, esc: String, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    render: () => { seen.draws++; }, toast: (m) => seen.toasts.push(m), fail: (e) => seen.toasts.push(e.message), go: stub, blocked: () => false,
    setupModal: async (id) => { seen.opened.push(`setup ${id}`); }, missingModal: stub,
    modal: (html, onClick) => { seen.windows.push((x) => onClick({ dataset: { x } }, stub)); },
    // A window that stays open: the player hasn't pressed OK yet.
    failedWindow: (title, said) => { seen.failed.push(said); return new Promise(() => {}); },
    askNewOpts: async () => false, updateBuildDue: () => false, saveEveryChange: async () => true, forgetSetup: stub, loadSetup: async () => null, askProgram: stub,
    parentId: (id) => id, updateOf: () => '', subOf: () => '', byId: (id) => ({ id, name: id }), libAppOf: (id) => ({ id, name: id }),
    COPY_LACKS: '', BUILD_GONE: '', SETUP_CHANGED: '', BUILD_CUT: '', NO_PYTHON: '',
    canSetUpAgain: () => false, isPackPage: () => false, isServer: () => false, easyNotReady: () => false, otherInstalled: () => [],
    MORE: '', PLAY: '', glyph: stub, titleOf: stub, consoleHTML: stub, shownConsoles: () => [], gamePlaytime: () => null, lastPlayed: () => 0, fmtN: String, bannerWords: stub, btn: (key, act) => `btn:${act}`,
    // Only what a cover on the desktop draws around its Play button.
    cssUrl: String, media: String, thumbOf: String, shownName: (a) => a.name, shortName: String, packWall: () => [], newConId: stub, consoleLine: stub, tileBasedOn: stub, gameTileLine: stub, devOf: () => null, basedGame: stub, basedLine: stub, DISC_S: '', isSaved: () => false, poster: stub, osMarks: stub,
    ...more,
  });
  const starting = app.match(/^const STARTING = [^]*?^async function whileStarting\([^]*?^}/m)[0];
  vm.runInContext([ADDED, starting, line('FLATPAK_KEPT'), fn('flatpakSaid'), app.match(/^const isMissing = .*$/m)[0], ...['status', 'actions', 'tile', 'playGame', 'playGame2'].map(fn), ...['mainActs', 'mainButton', 'mainItem', 'mainWords', 'heroText'].map(tvFn), tvLine('heroKick'), tvLine('playButton'), tvLine('actItem')].join('\n'), c);
  const draw = {
    page: () => c.actions({ id: 'g' }, 'big'),
    home: () => c.actions({ id: 'g' }, 'big', { lone: true }),
    cover: () => c.tile({ id: 'g', name: 'Game' }, { quick: true, mine: true }),
    bigPicturePage: () => c.mainButton({ id: 'g' }, 'g-main'),
    bigPictureHome: () => c.heroText({ id: 'g', name: 'Game' }, c.S.library.g, true),
  };
  const places = bigPicture ? ['bigPicturePage', 'bigPictureHome'] : ['page', 'home', 'cover'];
  seen.buttons = places.map((p) => buttonFrom(draw[p]()));
  return {
    c, seen, draw,
    says: () => [...new Set(seen.buttons.map((b) => b.says()))].join(),
    waited: () => { if (seen.timer) seen.timer(); },
    play: () => c.playGame('g'),
  };
}
// A core command that waits until the test answers it.
function held() {
  const h = {};
  h.answer = () => new Promise((ok, no) => { h.ok = ok; h.fail = (m) => no(new Error(m)); });
  return h;
}

for (const bigPicture of [false, true]) {
  const where = bigPicture ? 'Big Picture' : 'the desktop';

  test(`${where}: pressed, waiting, running`, async () => {
    const start = held();
    const l = launcher({ bigPicture, core: { play: start.answer } });
    const done = l.play();
    await settle();
    assert.equal(l.says(), 'Play', 'not yet: a start that takes a moment only shows no word');
    l.waited();
    assert.equal(l.says(), 'Starting…');
    l.c.S.running.add('g');
    start.ok();
    await done;
    assert.equal(l.says(), 'Starting…', 'no Play before the redraw that brings Back to the game');
    assert.equal(l.seen.draws, 0, 'the page isn\'t drawn again for it');
  });

  test(`${where}: a start that fails goes back to Play`, async () => {
    const start = held();
    const l = launcher({ bigPicture, core: { play: start.answer } });
    const done = l.play();
    await settle();
    l.waited();
    start.fail('no luck');
    await done;
    assert.equal(l.says(), 'Play');
    assert.deepEqual(l.seen.toasts, ['no luck']);
  });

  test(`${where}: a Flatpak version that didn't go in is said in a window, with Play back behind it`, async () => {
    const l = launcher({ bigPicture, core: { play: async () => { throw new Error('FLATPAK_KEPT|no network'); } } });
    await l.play();
    assert.equal(l.says(), 'Play');
    assert.equal(l.seen.failed.length, 1);
    assert.match(l.seen.failed[0], /^This version's Flatpak.*Flatpak says: no network$/);
    assert.deepEqual(l.seen.toasts, []);
  });

  test(`${where}: a start the player cancels goes back to Play`, async () => {
    const question = held();
    const l = launcher({ bigPicture, more: { beforePlay: question.answer } });
    l.c.window.beforePlay = question.answer;
    const done = l.play();
    await settle();
    l.waited();
    assert.equal(l.says(), 'Starting…');
    question.ok(false);
    await done;
    assert.equal(l.says(), 'Play');
    assert.ok(!l.seen.calls.includes('play'));
  });

  test(`${where}: pressed twice starts it once`, async () => {
    const start = held();
    const l = launcher({ bigPicture, core: { play: start.answer } });
    const done = l.play();
    await settle();
    l.waited();
    l.play();
    await settle();
    assert.equal(l.says(), 'Starting…', 'the second press doesn\'t end the first one\'s word');
    assert.equal(l.seen.calls.filter((x) => x === 'play').length, 1);
    start.ok();
    await done;
  });

  test(`${where}: a game that ends at once is back on Play`, async () => {
    const start = held();
    const l = launcher({ bigPicture, core: { play: start.answer } });
    const done = l.play();
    await settle();
    l.waited();
    l.c.S.running.add('g');
    l.c.S.running.delete('g');
    start.ok();
    await done;
    assert.equal(l.says(), 'Play');
  });
}

test('a start that\'s over before the wait never shows the word', async () => {
  const l = launcher();
  await l.play();
  assert.equal(l.seen.timer, null);
  assert.equal(l.says(), 'Play');
});

test('a redraw while it starts keeps the word, in every place', async () => {
  const start = held();
  const l = launcher({ core: { play: start.answer } });
  const done = l.play();
  await settle();
  l.waited();
  for (const [place, html] of Object.entries(l.draw)) assert.equal(buttonFrom(html()).says(), 'Starting…', place);
  l.c.S.running.add('g');
  assert.match(l.draw.page(), /data-act="resume"/);
  assert.doesNotMatch(l.draw.cover(), /aria-disabled/);
  start.ok();
  await done;
});

test('a game that opens Easy Setup instead goes back to Play', async () => {
  const start = held();
  const l = launcher({ core: { play: start.answer } });
  const done = l.play();
  await settle();
  l.waited();
  start.fail('NEED_COPY|');
  await done;
  assert.deepEqual(l.seen.opened, ['setup g']);
  assert.equal(l.says(), 'Play');
});

test('an updated game says it while its setup step runs, and goes back to Play when a window opened', async () => {
  const step = held();
  const l = launcher({ more: { updateBuildDue: () => true, finishUpdate: step.answer } });
  const done = l.play();
  l.waited();
  assert.equal(l.says(), 'Starting…');
  step.ok(false);
  await done;
  assert.equal(l.says(), 'Play');
  assert.deepEqual(l.seen.calls, []);
});

test('new options closed without an answer go back to Play', async () => {
  const question = held();
  const l = launcher({ more: { askNewOpts: question.answer } });
  const done = l.play();
  l.waited();
  assert.equal(l.says(), 'Starting…');
  question.ok(true);
  await done;
  assert.equal(l.says(), 'Play');
  assert.deepEqual(l.seen.calls, []);
});

test('another game is running: Play while it asks, the word once the player says to go on', async () => {
  const start = held();
  const l = launcher({ core: { play: start.answer } });
  l.c.S.running.add('other');
  await l.play();
  assert.equal(l.says(), 'Play');
  l.seen.windows[0]('yes');
  l.waited();
  assert.equal(l.says(), 'Starting…');
  await settle();
  start.fail('no luck');
  await settle();
  assert.equal(l.says(), 'Play');
});
