const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js');
const account = read('account.js');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (src, start) => src.slice(src.indexOf(start), src.indexOf('\n', src.indexOf(start)));
const plain = (x) => JSON.parse(JSON.stringify(x));

// Hookshot is installed; Longshot, another version of the same game, is being installed or was
// just switched to. answers: what each core command gives back (an Error is thrown).
function context({ saves = 'maybe', picks = [], answers = {}, switching = {}, running = [], installed = ['hookshot'] } = {}) {
  const calls = [], asked = [], toasts = [];
  const ids = {
    hookshot: { id: 'hookshot', name: 'Ocarina of Time', _name: 'Hookshot', title: 'oot' },
    longshot: { id: 'longshot', name: 'Ocarina of Time', _name: 'Longshot', title: 'oot' },
  };
  const library = Object.fromEntries(installed.map((id, i) => [id, { id, name: ids[id]._name, last_played: 100 - i }]));
  const c = vm.createContext({
    S: { settings: { ui: { switch_completely: switching } }, library, running: new Set(running), uninstalling: new Set(), updates: {} },
    byId: (id) => ids[id],
    ownName: (v) => v._name,
    otherInstalled: (a) => Object.values(ids).filter((v) => v.id !== a.id && library[v.id]),
    verGroup: () => ({ saves }),
    t: (s) => s,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    esc: String,
    NOT_SUPPORTED: 'Not officially supported',
    NOT_SUPPORTED_TEXT: 'not supported',
    notSupportedNote: () => '<div class="md-alert warning">not supported</div>',
    ask: async (title, text, buttons, cards, head) => { asked.push({ title, text, buttons, head }); return picks.shift(); },
    saveUi: async (patch) => { Object.assign(c.S.settings.ui, patch); },
    invoke: async (cmd, args) => {
      calls.push([cmd, plain(args)]);
      const a = answers[cmd];
      if (a instanceof Error) throw a;
      return typeof a === 'function' ? a(args) : a;
    },
    savesChanged: () => {},
    refreshState: async () => { delete library[c.uninstalledNow]; },
    render: () => {},
    toast: (m) => toasts.push(m),
    fail: (e) => toasts.push('fail: ' + (e.message || e)),
    window: {},
  });
  for (const l of ['const switchFrom', 'const errText', 'const NOTHING_TO_BRING']) vm.runInContext(line(account, l).replace(/^const /, 'var '), c);
  for (const name of ['setSwitch', 'askSwitch', 'switchSaves', 'finishSwitch', 'switchUninstall']) vm.runInContext(fn(account, name), c);
  return { c, calls, asked, toasts };
}

test('installing another version asks once: switch completely, or keep both', async () => {
  const { c, asked } = context({ picks: ['both'] });
  assert.equal(await c.askSwitch('longshot'), true);
  assert.equal(asked[0].title, 'Switch from Hookshot to Longshot?');
  assert.deepEqual(plain(asked[0].buttons.map((b) => b.v)), ['both', 'switch', null]);
  // Keeping both is the careful choice, so it has the focus.
  assert.equal(asked[0].buttons.find((b) => b.focus).v, 'both');
});

test('the question says copying saves between versions is not officially supported, in Big Picture too', async () => {
  const { c, asked } = context({ picks: ['both'] });
  await c.askSwitch('longshot');
  assert.match(asked[0].text, /md-alert warning/);
  assert.match(asked[0].head, /^<h3>Switch from Hookshot to Longshot\?<\/h3>/);
  assert.match(asked[0].head, /<b>Not officially supported<\/b>/);
});

test("when the catalog says saves don't work in the other version, the question says so and copies nothing", async () => {
  const { c, asked } = context({ saves: 'no', picks: ['both'] });
  await c.askSwitch('longshot');
  assert.match(asked[0].text, /Its saves don't work in Longshot/);
  assert.doesNotMatch(asked[0].text, /md-alert/);
});

test('Switch Completely is kept until the first start; Keep Both and Cancel keep nothing', async () => {
  const sw = context({ picks: ['switch'] });
  assert.equal(await sw.c.askSwitch('longshot'), true);
  assert.deepEqual(plain(sw.c.S.settings.ui.switch_completely), { longshot: 'hookshot' });
  const both = context({ picks: ['both'], switching: { longshot: 'hookshot' } });
  await both.c.askSwitch('longshot');
  assert.deepEqual(plain(both.c.S.settings.ui.switch_completely), {});
  const cancel = context({ picks: [null] });
  assert.equal(await cancel.c.askSwitch('longshot'), false);
});

test('nothing is asked without another version installed', async () => {
  const { c, asked } = context({ installed: [] });
  assert.equal(await c.askSwitch('longshot'), true);
  assert.equal(asked.length, 0);
});

test("A Better Version Is Out asks the same question, about the version whose page it's on", async () => {
  const calls = [];
  const c = vm.createContext({
    byId: (id) => ({ id }),
    askSwitch: async (to, from) => { calls.push(['ask', to, from]); return true; },
    startInstall: (...a) => calls.push(['install', ...a]),
  });
  vm.runInContext(fn(app, 'betterGo'), c);
  await c.betterGo('hookshot', 'longshot');
  // Installing doesn't ask a second time.
  assert.deepEqual(plain(calls), [['ask', 'longshot', 'hookshot'], ['install', 'longshot', null, null, false, true]]);
});

test('every install of a game not installed yet asks first, before where it goes', () => {
  const src = fn(app, 'startInstall');
  const ask = src.indexOf('!(await askSwitch(id))');
  assert.ok(ask > 0);
  assert.ok(ask < src.indexOf('return locationModal(id);'));
  assert.match(src, /if \(dir === undefined && !S\.library\[id\] && !tag && !anyway && !asked && !\(await askSwitch\(id\)\)\) return;/);
});

const offer = { selection: { id: 'hookshot' }, name: 'Hookshot' };
const share = (a) => (a.selection ? { kept: 'x.zip' } : offer);

test("the first start after switching brings the saves over, moves the shortcuts, then uninstalls the old one", async () => {
  const { c, calls, toasts } = context({ switching: { longshot: 'hookshot' }, installed: ['hookshot', 'longshot'], answers: { saves_share: share, uninstall: {} } });
  c.uninstalledNow = 'hookshot';
  assert.equal(await c.finishSwitch('longshot'), true);
  assert.deepEqual(calls.map((x) => x[0]), ['saves_share', 'saves_share', 'move_shortcuts', 'saves_backup', 'uninstall']);
  assert.deepEqual(calls[1][1], { id: 'longshot', from: 'hookshot', selection: { id: 'hookshot' } });
  assert.deepEqual(calls[2][1], { from: 'hookshot', to: 'longshot' });
  assert.deepEqual(calls[4][1], { id: 'hookshot', deleteFiles: true, runUninstaller: false, keepSaves: true });
  assert.equal(toasts.at(-1), "Hookshot is uninstalled. You're on Longshot now.");
  // Asked once: it doesn't come back on the next start.
  assert.deepEqual(plain(c.S.settings.ui.switch_completely), {});
});

test("when the saves can't come along, the old version stays", async () => {
  const why = "The other version's saves are laid out differently from this one's, so they can't be brought over.";
  const { c, calls, toasts } = context({ switching: { longshot: 'hookshot' }, installed: ['hookshot', 'longshot'], answers: { saves_share: new Error(why) } });
  assert.equal(await c.finishSwitch('longshot'), true);
  assert.deepEqual(calls.map((x) => x[0]), ['saves_share']);
  assert.equal(toasts.at(-1), `Hookshot stays installed: its saves couldn't come along. ${why}`);
});

test('an old version with no saves yet is still switched away from', async () => {
  const none = 'The other version has no saves the launcher can bring over yet.';
  const { c, calls } = context({ switching: { longshot: 'hookshot' }, installed: ['hookshot', 'longshot'], answers: { saves_share: new Error(none), uninstall: {} } });
  await c.finishSwitch('longshot');
  assert.deepEqual(calls.map((x) => x[0]), ['saves_share', 'move_shortcuts', 'saves_backup', 'uninstall']);
});

test("saves the catalog says don't work in the new version aren't copied", async () => {
  const { c, calls } = context({ saves: 'no', switching: { longshot: 'hookshot' }, installed: ['hookshot', 'longshot'], answers: { uninstall: {} } });
  await c.finishSwitch('longshot');
  assert.deepEqual(calls.map((x) => x[0]), ['move_shortcuts', 'saves_backup', 'uninstall']);
});

test("when the shortcuts can't move, the old version stays", async () => {
  const { c, calls, toasts } = context({ switching: { longshot: 'hookshot' }, installed: ['hookshot', 'longshot'], answers: { saves_share: share, move_shortcuts: new Error("The new shortcuts didn't show up, so the old ones stay.") } });
  await c.finishSwitch('longshot');
  assert.ok(!calls.some((x) => x[0] === 'uninstall'));
  assert.match(toasts.at(-1), /^Hookshot stays installed: its shortcuts couldn't move to Longshot\./);
});

test('an old version still running stays', async () => {
  const { c, calls, toasts } = context({ switching: { longshot: 'hookshot' }, installed: ['hookshot', 'longshot'], running: ['hookshot'] });
  await c.finishSwitch('longshot');
  assert.equal(calls.length, 0);
  assert.equal(toasts.at(-1), "Hookshot stays installed: it's still running.");
});

test("Play runs the switch first, and Beta 46's switch_from isn't read as one", () => {
  assert.match(fn(account, 'beforePlay'), /if \(switchFrom\(id\)\) return finishSwitch\(id\);/);
  assert.match(line(account, 'const switchFrom'), /switch_completely/);
  assert.doesNotMatch(app, /betterDone/);
});

test('every language has the switch texts', () => {
  const keys = ['Switch from {old} to {name}?', 'Keep both', 'Switch completely', "{old} stays installed: its saves couldn't come along.", "{old} is uninstalled. You're on {name} now."];
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const lang = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const k of keys) assert.ok(lang[k], `${f}: ${k}`);
  }
});
