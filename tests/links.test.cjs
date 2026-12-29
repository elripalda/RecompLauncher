// recomplauncher:// links (#1080): launch, install and uninstall open the game's page, then ask.
// Nothing happens until the player says yes, so a link on a web page can't change their PC alone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const settle = () => new Promise((r) => setImmediate(r));

// The page around the link code: one game in the catalog, and a record of what was called.
// answer: what the player picks in the question (null is Cancel).
function page(answer = null) {
  const did = { toasts: [], asked: [], calls: [], went: [] };
  const games = { recompia: { id: 'recompia', name: 'Recompia' } };
  const c = vm.createContext({
    S: { cat: { apps: Object.values(games) }, library: {}, updates: {}, jobs: {}, running: new Set(), uninstalling: new Set() },
    t: (x) => x,
    tf: (x, v) => x.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    esc: (x) => String(x),
    byId: (id) => games[id],
    parentId: (id) => id,
    updateOf: (id) => c.S.updates[c.parentId(id)],
    toast: (msg) => { did.toasts.push(msg); },
    ask: async (title) => { did.asked.push(title); return answer; },
    playGame: (id) => { did.calls.push(['playGame', id]); },
    startInstall: (id) => { did.calls.push(['startInstall', id]); },
    updateGame: (id) => { did.calls.push(['updateGame', id]); },
    confirmUninstall: (id) => { did.calls.push(['confirmUninstall', id]); },
    invoke: () => Promise.resolve(null),
    go: (view, id) => { did.went.push([view, id]); },
    loadCatalog: async () => {}, loadEasy: async () => {},
    updatesIn: async () => {},
    render: () => {},
    document: { body: { classList: { contains: () => false } }, querySelector: () => null },
    window: {},
    setTimeout, clearTimeout, Date, console,
  });
  vm.runInContext(`let linkWait = 0;\nlet linkOpen = null;\n${fn('linkBusy')}\n${fn('linkQuestion')}\n${fn('linkAsk')}\n${fn('openLinkedGame')}`, c);
  return { c, did };
}
const installed = (c) => { c.S.library.recompia = { id: 'recompia', name: 'Recompia' }; };
async function follow(c, action) {
  c.openLinkedGame({ action, id: 'recompia' });
  await settle();
}

test('a game link only opens its page', async () => {
  const { c, did } = page('play');
  installed(c);
  await follow(c, 'open');
  assert.deepEqual(did.went, [['game', 'recompia']]);
  assert.deepEqual(did.asked, []);
  assert.deepEqual(did.calls, []);
});

test('a launch link for a game not installed says so and asks nothing', async () => {
  const { c, did } = page('play');
  await follow(c, 'launch');
  assert.deepEqual(did.went, [['game', 'recompia']]);
  assert.deepEqual(did.asked, []);
  assert.deepEqual(did.toasts, ['Recompia isn\'t installed yet. Press Install on its page first.']);
  assert.deepEqual(did.calls, []);
});

test('an uninstall link for a game not installed says so and asks nothing', async () => {
  const { c, did } = page('yes');
  await follow(c, 'uninstall');
  assert.deepEqual(did.toasts, ['Recompia isn\'t installed.']);
  assert.deepEqual(did.calls, []);
});

test('an install link for a game already installed says so and asks nothing', async () => {
  const { c, did } = page('install');
  installed(c);
  await follow(c, 'install');
  assert.deepEqual(did.asked, []);
  assert.deepEqual(did.toasts, ['Recompia is already installed.']);
  assert.deepEqual(did.calls, []);
});

test('a launch link answered Cancel starts nothing', async () => {
  const { c, did } = page(null);
  installed(c);
  await follow(c, 'launch');
  assert.deepEqual(did.asked, ['Play Recompia?']);
  assert.deepEqual(did.calls, []);
});

test('an install link answered Cancel installs nothing', async () => {
  const { c, did } = page(null);
  await follow(c, 'install');
  assert.deepEqual(did.asked, ['Install Recompia?']);
  assert.deepEqual(did.calls, []);
});

test('an install link on an update answered Cancel updates nothing', async () => {
  const { c, did } = page(null);
  installed(c);
  c.S.updates.recompia = 'v2.0';
  await follow(c, 'install');
  assert.deepEqual(did.asked, ['Update Recompia?']);
  assert.deepEqual(did.calls, []);
});

test('a launch link answered Play plays the game', async () => {
  const { c, did } = page('play');
  installed(c);
  await follow(c, 'launch');
  assert.deepEqual(did.calls, [['playGame', 'recompia']]);
});

test('an install link answered Install installs the game', async () => {
  const { c, did } = page('install');
  await follow(c, 'install');
  assert.deepEqual(did.calls, [['startInstall', 'recompia']]);
});

test('an install link on a game with an update waiting updates it to that version', async () => {
  const { c, did } = page('update');
  installed(c);
  c.S.updates.recompia = 'v2.0';
  await follow(c, 'install');
  assert.deepEqual(did.calls, [['updateGame', 'recompia']]);
});

test('an uninstall link opens the Uninstall window, which asks', async () => {
  const { c, did } = page();
  installed(c);
  await follow(c, 'uninstall');
  assert.deepEqual(did.calls, [['confirmUninstall', 'recompia']]);
});

test('an install link while it downloads says so and asks nothing', async () => {
  const { c, did } = page('install');
  c.S.jobs.recompia = { id: 'recompia', phase: 'download' };
  await follow(c, 'install');
  assert.deepEqual(did.asked, []);
  assert.deepEqual(did.toasts, ['Recompia is already installing.']);
  assert.deepEqual(did.calls, []);
});

test('an uninstall link while the game runs says to close it first', async () => {
  const { c, did } = page('yes');
  installed(c);
  c.S.running.add('recompia');
  await follow(c, 'uninstall');
  assert.deepEqual(did.toasts, ['Close the game first.']);
  assert.deepEqual(did.calls, []);
});

test('an uninstall link while one of its games runs says to close it first', async () => {
  const { c, did } = page('yes');
  installed(c);
  c.parentId = (id) => (id === 'recompia-two' ? 'recompia' : id);
  c.S.running.add('recompia-two');
  await follow(c, 'uninstall');
  assert.deepEqual(did.toasts, ['Close the game first.']);
  assert.deepEqual(did.calls, []);
});

test('an uninstall link while it downloads says it is busy', async () => {
  const { c, did } = page('yes');
  installed(c);
  c.S.jobs.recompia = { id: 'recompia', phase: 'download' };
  await follow(c, 'uninstall');
  assert.deepEqual(did.toasts, ['Recompia is busy. Try again once it\'s done.']);
  assert.deepEqual(did.calls, []);
});

test('an uninstall link while it is already uninstalling says it is busy', async () => {
  const { c, did } = page('yes');
  installed(c);
  c.S.uninstalling.add('recompia');
  await follow(c, 'uninstall');
  assert.deepEqual(did.toasts, ['Recompia is busy. Try again once it\'s done.']);
  assert.deepEqual(did.calls, []);
});

test('a launch link while the game runs says so and asks nothing', async () => {
  const { c, did } = page('play');
  installed(c);
  c.S.running.add('recompia');
  await follow(c, 'launch');
  assert.deepEqual(did.asked, []);
  assert.deepEqual(did.toasts, ['Recompia is already running.']);
  assert.deepEqual(did.calls, []);
});

test('a second link while a link\'s question is open is left alone', async () => {
  const { c, did } = page();
  const notes = [];
  c.console = { info: (m) => notes.push(m) };
  installed(c);
  let answer;
  c.ask = (title) => { did.asked.push(title); return new Promise((r) => { answer = r; }); };
  await follow(c, 'launch');
  c.openLinkedGame({ action: 'uninstall', id: 'recompia' });
  await settle();
  assert.deepEqual(did.asked, ['Play Recompia?']);
  assert.deepEqual(did.went, [['game', 'recompia']]);
  assert.deepEqual(did.calls, []);
  assert.equal(notes.length, 1);
  answer('play');
  await settle();
  assert.deepEqual(did.calls, [['playGame', 'recompia']]);
});

test('a second link while the Uninstall window a link opened is up is left alone', async () => {
  const { c, did } = page('play');
  c.console = { info: () => {} };
  installed(c);
  const win = { isConnected: true };
  c.confirmUninstall = (id) => { did.calls.push(['confirmUninstall', id]); return win; };
  await follow(c, 'uninstall');
  await follow(c, 'launch');
  assert.deepEqual(did.asked, []);
  assert.deepEqual(did.went, [['game', 'recompia']]);
  // Closed: the next link asks again.
  win.isConnected = false;
  await follow(c, 'launch');
  assert.deepEqual(did.asked, ['Play Recompia?']);
});

test('an install link at start-up waits for the update check, then asks about the update it found', async () => {
  const { c, did } = page('update');
  installed(c);
  let checked;
  c.updatesIn = () => new Promise((r) => { checked = r; });
  await follow(c, 'install');
  assert.deepEqual(did.toasts, []);
  assert.deepEqual(did.asked, []);
  c.S.updates.recompia = 'v2';
  c.S.updLookedAt = 1;
  checked();
  await settle();
  assert.deepEqual(did.asked, ['Update Recompia?']);
  assert.deepEqual(did.calls, [['updateGame', 'recompia']]);
});

test('an install link at start-up still says installed when the update check finds nothing', async () => {
  const { c, did } = page('install');
  installed(c);
  let checked;
  c.updatesIn = () => new Promise((r) => { checked = r; });
  await follow(c, 'install');
  c.S.updLookedAt = 1;
  checked();
  await settle();
  assert.deepEqual(did.asked, []);
  assert.deepEqual(did.toasts, ['Recompia is already installed.']);
  assert.deepEqual(did.calls, []);
});

test('an install link waiting on the update check is dropped when another link asks meanwhile', async () => {
  const { c, did } = page();
  const notes = [];
  c.console = { info: (m) => notes.push(m) };
  installed(c);
  let checked;
  c.updatesIn = () => new Promise((r) => { checked = r; });
  await follow(c, 'install');
  let answer;
  c.ask = (title) => { did.asked.push(title); return new Promise((r) => { answer = r; }); };
  await follow(c, 'launch');
  c.S.updates.recompia = 'v2';
  checked();
  await settle();
  assert.deepEqual(did.asked, ['Play Recompia?']);
  assert.equal(notes.length, 1);
  answer('play');
  await settle();
  assert.deepEqual(did.calls, [['playGame', 'recompia']]);
});

test('a link waiting on the catalog is dropped when another link asks meanwhile', async () => {
  const { c, did } = page();
  const notes = [];
  c.console = { info: (m) => notes.push(m) };
  // A game only the fresh catalog has.
  let fetched;
  c.loadCatalog = () => new Promise((r) => { fetched = r; });
  c.openLinkedGame({ action: 'launch', id: 'newgame' });
  await settle();
  installed(c);
  let answer;
  c.ask = (title) => { did.asked.push(title); return new Promise((r) => { answer = r; }); };
  await follow(c, 'launch');
  assert.deepEqual(did.asked, ['Play Recompia?']);
  c.S.library.newgame = { id: 'newgame', name: 'Newgame' };
  fetched();
  await settle();
  // No second question, no page change under the open one.
  assert.deepEqual(did.asked, ['Play Recompia?']);
  assert.deepEqual(did.went, [['game', 'recompia']]);
  assert.equal(notes.length, 1);
  // Closing the open one leaves no stale owner behind: the next link asks.
  answer(null);
  await settle();
  await follow(c, 'launch');
  assert.deepEqual(did.asked, ['Play Recompia?', 'Play Recompia?']);
});
