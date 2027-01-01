// A game the store took off (off_store, from the core) goes on playing, but no update comes and it
// can't be installed again: its page says so once, and no button that can't work shows. The real
// code runs here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js'), tv = read('ui/tv.js'), phone = read('ui/phone.js'), more = read('ui/more.js');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (src, name) => src.match(new RegExp(`^ *const ${name} = .*$`, 'm'))[0];

const LINE = 'This game is no longer in the store, so it gets no updates here.';
const SECURITY_LINE = "This game is hidden from the store for a security check. Updates come back once that's done.";
const GONE = { id: 'g', name: 'Game', custom: true, off_store: { label: 'No Longer in the Store', text: LINE } };
const HIDDEN = { ...GONE, off_store: { label: 'Hidden for a Security Check', text: SECURITY_LINE } };
const LISTED = { id: 'g', name: 'Game', repo: 'me/game' };
const no = () => false, none = () => '';

// The window with `a` installed (or not), and what it knows of it.
function launcher(a, state = {}) {
  const c = vm.createContext({
    S: { os: 'windows', library: { g: { id: 'g', tag: 'v1', repo: 'me/game', path: '/games/g' } }, cat: {}, updates: {}, held: {}, jobs: {}, recent: [], easy: new Set(), setup: {}, mods: {}, builds: {},
      running: new Set(), uninstalling: new Set(), settings: { ui: {} }, ...state },
    TV: { view: 'home' }, GAMEVIEWS: [], t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), tn: none, esc: String, ic: none,
    byId: (id) => (id === 'g' ? a : { id, name: id }), libAppOf: () => a, parentId: (id) => id, updateIdOf: (id) => id, forOS: () => true, heldIds: () => new Set(), stateNote: none, versionNotice: () => null, recompName: (x) => x.name,
    hostName: () => 'GitHub', fmtB: String, isHeld: no, autoUpdateAll: no, autoUpdates: no, twoBuilds: no, rebuildAll: no, OS_NAME: { windows: 'Windows' },
    canSkipUpdate: no, basedGame: none, canUninstall: () => true, pins: () => [], canSetUpAgain: no, mainActs: () => [], startWithList: () => [], changeEditionOk: no, verGroup: no, hasSettings: no, looksHere: no, cloudOn: no,
    timeLine: none, desktopShortcuts: no, hasOwnPlaytime: no, holdItem: () => [{}], folderItem: () => [], buildAgainItem: () => [], ownGroup: (rows) => rows, onThis: (s) => s, isHidden: no,
  });
  c.window = c;
  const parts = [line(app, 'updateOf'), line(app, 'heldOf'), line(app, 'gameNotice'), line(app, 'failedDownloads'), ...['offStoreNotice', 'replacedBy', 'replacedNotice', 'heldNotice', 'pageNote', 'status', 'noBuildText', 'manageUpdateRows'].map((n) => fn(app, n)),
    fn(tv, 'gameNoteTV', '  '), fn(tv, 'gameSheetParts', '  '), fn(phone, 'noticeBox', '  '), fn(phone, 'failBox', '  '), line(more, 'betaOf')];
  vm.runInContext(parts.join('\n'), c);
  return { c, run: (code) => vm.runInContext(code, c) };
}
const options = (a) => launcher(a).c.gameSheetParts('g').items.map((i) => i.label);
const times = (html, text) => html.split(text).length - 1;

for (const [where, draw] of [['the desktop', 'pageNote'], ['Big Picture', 'gameNoteTV'], ['the phone', 'noticeBox']]) {
  test(`${where} says once that no update comes, with nothing to press`, () => {
    const html = launcher(GONE).c[draw](GONE);
    assert.equal(times(html, LINE), 1);
    assert.doesNotMatch(html, /<button|<b>/);
  });

  test(`${where} says once that a security check hides it, in the same calm box`, () => {
    const plain = launcher(GONE).c[draw](GONE), html = launcher(HIDDEN).c[draw](HIDDEN);
    assert.equal(html, plain.replace(LINE, SECURITY_LINE));
  });

  test(`${where} doesn't say it of a game in the store`, () => {
    assert.equal(launcher(LISTED).c[draw](LISTED), '');
  });

  test(`${where} doesn't say it of a game that isn't installed`, () => {
    assert.equal(launcher(GONE, { library: {} }).c[draw](GONE), '');
  });
}

test('a listing that was replaced says where it went, not that it is gone', () => {
  const html = launcher(GONE, { cat: { replaced: { g: 'new' } } }).c.pageNote(GONE);
  assert.match(html, /This listing was replaced by new/);
  assert.equal(times(html, LINE), 0);
});

// The core picks the words (off_store in catalog.rs), so an install answers with the same ones.
test('the window has no words of its own for it', () => {
  const words = ({ off_store: o }) => `label: "${o.label}",\n    text: "${o.text}",`;
  const core = read('src-tauri/src/catalog.rs');
  assert.ok(core.includes(words(GONE)) && core.includes(words(HIDDEN)));
  for (const src of [app, tv, phone, more]) assert.ok(!src.includes('hidden_for'));
});

test('it has no Install button once it is uninstalled, and the button says why', () => {
  const { c } = launcher(GONE, { library: {} });
  assert.equal(c.status(GONE), 'nobuild');
  assert.equal(c.noBuildText(GONE), 'No Longer in the Store');
});

test('a game hidden for a security check says that in place of Install', () => {
  const { c } = launcher(HIDDEN, { library: {} });
  assert.equal(c.status(HIDDEN), 'nobuild');
  assert.equal(c.noBuildText(HIDDEN), 'Hidden for a Security Check');
});

const FAILED = [{ id: 'g', phase: 'error', msg: 'No.' }];
test("an update that didn't finish goes away once the store takes the game off", () => {
  assert.equal(launcher(GONE, { recent: FAILED }).run('failedDownloads().length'), 0);
});

test("an update that didn't finish stays for a game in the store", () => {
  assert.equal(launcher(LISTED, { recent: FAILED }).run('failedDownloads().length'), 1);
});

test("the phone's page has no Didn't Finish for it either", () => {
  const { c } = launcher(GONE, { recent: FAILED });
  assert.equal(vm.runInContext("stateOf = () => 'installed'; failBox(byId('g'))", c), '');
});

test('its Manage tab has no switch for updates', () => {
  const { c } = launcher(GONE);
  const rows = c.manageUpdateRows('g', c.S.library.g, GONE.off_store).join('');
  assert.doesNotMatch(rows, /role="switch"/);
  assert.match(rows, /Installed version/);
});

for (const label of ['Update automatically', 'Pause Updates', 'Other versions']) {
  test(`Big Picture's Options leave out ${label}`, () => {
    assert.ok(options(LISTED).includes(label));
    assert.ok(!options(GONE).includes(label));
  });
}

test('no beta of it is offered', () => {
  const betas = [{ app: 'g', systems: ['windows'] }];
  assert.equal(launcher(GONE, { betas }).run("betaOf('g')"), undefined);
  assert.equal(launcher(LISTED, { betas }).run("betaOf('g')").app, 'g');
});

// The window with a paused download of `a`, and what it asked the core to cancel.
function pausedDownload(a) {
  const { c, run } = launcher(a, { paused: { g: { id: 'g', phase: 'paused' } } });
  const cancelled = [];
  Object.assign(c, { render: none, invoke: async (cmd, { id }) => { cancelled.push(`${cmd} ${id}`); } });
  run(`${fn(app, 'cancelDownload')}\n${fn(app, 'endPausedGone')}\nendPausedGone();`);
  return { status: c.status(a), cancelled };
}

test('a paused update of a game the store took off is cancelled, so Play is back', () => {
  assert.deepEqual(pausedDownload(GONE), { status: 'installed', cancelled: ['cancel g'] });
});

test('a paused update of a game in the store stays', () => {
  assert.deepEqual(pausedDownload(LISTED), { status: 'paused', cancelled: [] });
});

// The Updates tab of a version the player picked, when the core says no release can be installed (or not).
function pickedVersion(refused) {
  const { c, run } = launcher(LISTED, { updInfo: { g: { refused } } });
  const list = [{ tag_name: 'v2' }, { tag_name: 'v1' }];
  Object.assign(c, { relsFor: () => ({ list }), latestRel: () => 'v2', relPickOn: () => '', shownRels: () => [], relChips: none, pinnedCard: () => 'GO TO THE NEWEST' });
  run(fn(app, 'updatesTab'));
  return c.updatesTab(LISTED, { tag: 'v1', pinned: true });
}

test('a picked version has no way to a newest one that cannot be installed', () => {
  assert.doesNotMatch(pickedVersion('Not listed'), /GO TO THE NEWEST/);
});

test('a picked version has a way back to the newest one', () => {
  assert.match(pickedVersion(), /GO TO THE NEWEST/);
});
