const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
// The look, label and icon both Downloads pages share.
const looks = [fn('checkAllState'), app.match(/^const CHECK_ALL_P = \{[^]*?^\};/m)[0], app.match(/^const checkAllIcon = .*$/m)[0]].join('\n');
// The label the button shows: the one of its stacked labels that isn't hidden.
const shown = (html) => html.match(/<span class="w">([^<]*)<\/span>/)[1];

// Downloads' Check for Updates with the game check and the launcher check answered by the test.
function page({ games = {}, gamesOk = true, selfOk = true, offline = false } = {}) {
  const calls = { games: [], self: [] };
  const S = { library: { a: { tag: 'v1' }, b: { tag: 'v1' } }, updates: {}, view: 'downloads' };
  const c = vm.createContext({
    S, calls, Date, window: {},
    t: (s) => s, esc: (s) => s,
    tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n),
    render() {}, offNow: () => offline,
    // The 900 ms "Checking…" moment passes at once; the 4 s reset waits for the test.
    setTimeout: (f, ms) => { if (ms < 1000) f(); return 1; }, clearTimeout() {},
    checkUpdates: async (force, byButton) => { calls.games.push({ force, byButton }); if (gamesOk) { S.updates = games; S.updLookedAt = Date.now(); } return gamesOk; },
    lookForLauncher: async (atStart, force) => { calls.self.push({ atStart, force }); return selfOk; },
  });
  vm.runInContext([fn('redrawCheckAll'), fn('checkAll'), fn('checkedAgo'), looks, fn('checkAllBtn')].join('\n'), c);
  return c;
}

test('with updates found, the button is Check for Updates again', async () => {
  const c = page({ games: { a: 'v2', b: 'v2' } });
  const before = c.checkAllBtn();
  await c.checkAll();
  // The same button as before the press, but for the line under it.
  assert.equal(c.checkAllBtn().replace('Checked just now', ''), before);
});

test('a new RecompLauncher alone leaves the button at Up to Date', async () => {
  const c = page({ games: {} });
  await c.checkAll();
  assert.match(c.checkAllBtn(), /class="btn sm ok"/);
  assert.equal(shown(c.checkAllBtn()), 'Up to Date');
});

test('an update for a game that is no longer installed is not counted', async () => {
  const c = page({ games: { gone: 'v2' } });
  await c.checkAll();
  assert.equal(shown(c.checkAllBtn()), 'Up to Date');
});

test('a launcher check that fails says Couldn\'t Check', async () => {
  const c = page({ selfOk: false });
  await c.checkAll();
  assert.match(c.checkAllBtn(), /class="btn sm bad"/);
  assert.equal(shown(c.checkAllBtn()), "Couldn't Check");
});

test('a game check that fails says Couldn\'t Check', async () => {
  const c = page({ gamesOk: false });
  await c.checkAll();
  assert.equal(shown(c.checkAllBtn()), "Couldn't Check");
});

test('one press checks the games and the launcher, both asked fresh', async () => {
  const c = page();
  await c.checkAll();
  assert.deepEqual(c.calls.games, [{ force: true, byButton: true }]);
  assert.deepEqual(c.calls.self, [{ atStart: false, force: true }]);
});

test('a second press within a minute reuses the last answers', async () => {
  const c = page();
  await c.checkAll();
  c.S.updBtn = null;
  await c.checkAll();
  assert.equal(c.calls.games[1].force, false);
  assert.equal(c.calls.self[1].force, false);
});

test('while it checks, the button is disabled and says Checking…', () => {
  const c = page();
  c.S.updBtn = { busy: true };
  assert.match(c.checkAllBtn(), / disabled>/);
  assert.equal(shown(c.checkAllBtn()), 'Checking…');
});

test('while it checks, a spinner takes the icon\'s place', () => {
  const c = page();
  c.S.updBtn = { busy: true };
  assert.match(c.checkAllBtn(), /<span class="spinr" aria-hidden="true"><\/span>/);
  assert.doesNotMatch(c.checkAllBtn(), /<svg/);
});

test('under the button: when the games were last looked at', () => {
  const c = page();
  assert.equal(c.checkedAgo(), '');
  c.S.updLookedAt = Date.now() - 10e3;
  assert.equal(c.checkedAgo(), 'Checked just now');
  c.S.updLookedAt = Date.now() - 5 * 60e3;
  assert.equal(c.checkedAgo(), 'Checked 5 min ago');
  c.S.updLookedAt = Date.now() - 2 * 3600e3;
  assert.equal(c.checkedAgo(), 'Checked 2 hours ago');
});

// The real game check, called by the button: the button says what it found, so no toasts.
function gameCheck(answer) {
  const toasts = [];
  const S = { library: { a: { repo: 'S/A', path: 'C:/A', tag: 'v1' } }, settings: { ui: {} }, running: new Set(), jobs: {}, paused: {}, dlArgs: {}, uninstalling: new Set(), view: 'downloads' };
  const c = vm.createContext({
    S, updateCheckRevision: 0, window: {}, Date,
    invoke: async () => (answer instanceof Error ? Promise.reject(answer) : { updates: answer, needs_files: [] }),
    document: { body: { classList: { contains: () => false } } },
    holdUpdates() {}, renderSide() {}, checkModUpdates() {}, render() {}, toast: (m) => toasts.push(m), async loadCatalog() {}, anotherList: () => false, async loadEasy() {},
    updatingLine: () => 'updating', readyLine: () => 'ready', redUpdates: async () => new Set(), badVersion: () => false,
    byId: (id) => ({ id }), parentId: (id) => id, autoUpdates: () => false, updateGame() {},
    fail: (e) => toasts.push('error ' + e.message),
  });
  vm.runInContext(fn('checkUpdates') + '\n' + fn('stillChecked'), c);
  return { c, S, toasts };
}

test('from the button, a found update has no "update is ready" toast', async () => {
  const g = gameCheck({ a: 'v2' });
  assert.equal(await g.c.checkUpdates(true, true), true);
  assert.equal(g.S.updates.a, 'v2');
  assert.deepEqual(g.toasts, []);
});

test('from the button, a failed check has no error toast', async () => {
  const g = gameCheck(new Error('offline'));
  assert.equal(await g.c.checkUpdates(true, true), false);
  assert.deepEqual(g.toasts, []);
});

test('Settings\' Check now still toasts what it found', async () => {
  const g = gameCheck({ a: 'v2' });
  await g.c.checkUpdates(true);
  assert.deepEqual(g.toasts, ['ready']);
});

test('a game check that worked records when it looked', async () => {
  const g = gameCheck({});
  await g.c.checkUpdates(false);
  assert.ok(g.S.updLookedAt > 0);
});

test('the line under the button stays while it checks, so the button does not move', () => {
  const c = page();
  c.S.updLookedAt = Date.now();
  c.S.updBtn = { busy: true };
  assert.match(c.checkAllBtn(), /<small>Checked just now<\/small>/);
  c.S.updLookedAt = 0;
  assert.match(c.checkAllBtn(), /<small><\/small>/);
});

test('every state carries all labels, so the button keeps one width', () => {
  const c = page();
  const count = (html) => html.match(/<span class="(w|ghost)"[^>]*>[^<]*<\/span>/g).length;
  const idle = c.checkAllBtn();
  c.S.updBtn = { busy: true };
  assert.equal(count(c.checkAllBtn()), count(idle));
  assert.equal(count(idle), 4);
});

test('a check also redraws Big Picture, so its Downloads line follows the same check', async () => {
  const c = page();
  let redraws = 0;
  c.window.tvRedraw = () => { redraws += 1; };
  await c.checkAll();
  // Once when it starts, once when it has the answer.
  assert.equal(redraws, 2);
});

test('a game check overtaken by a newer one answers stale, not failed', async () => {
  const g = gameCheck({ a: 'v2' });
  // A release picked while this check waited starts a newer one.
  g.c.invoke = async () => { g.c.updateCheckRevision += 1; return { updates: { a: 'v2' }, needs_files: [] }; };
  assert.equal(await g.c.checkUpdates(true, true), 'stale');
});

test('an overtaken game check does not make the button say Couldn\'t Check', async () => {
  const c = page({ games: { a: 'v2' }, gamesOk: 'stale' });
  await c.checkAll();
  assert.equal(shown(c.checkAllBtn()), 'Check for Updates');
});
