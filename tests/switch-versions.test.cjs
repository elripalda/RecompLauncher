// Switch Completely or Keep Both: installing another version of a game that's installed asks once,
// and a switch happens on the new version's first start. The real functions from account.js and
// app.js run here, with the core (invoke) and the question (ask) answered by the test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), account = read('account.js');

// A function declaration out of a file, by name.
function fn(src, name) {
  const start = src.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert.ok(start >= 0, name);
  let i = src.indexOf(') {', start) + 2, depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}' && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}
// A one-line const out of a file, by name.
const line = (src, name) => src.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

const FROM_ACCOUNT = ['setSwitch', 'switchFolderText', 'switchFit', 'askKeepBoth', 'askSwitch', 'switchWait', 'switchMissing', 'switchCloudWait', 'finishSwitch', 'beforePlay'];
const FROM_APP = ['betterGo', 'startInstall', 'sayUninstalled', 'uninstallNow', 'pathKey', 'ownFolder', 'ownName'];

// Two versions of one game, Hookshot (installed, in the library folder) and Longshot.
// answers: what the questions get, in turn. core: what each core command gives back.
function world({ answers = [], core = {}, library, ui = {}, saves = 'maybe', cloud = true } = {}) {
  const calls = [], asked = [], toasts = [];
  const title = { id: 'oot', saves, every: [] };
  const apps = {
    hookshot: { id: 'hookshot', name: 'Hookshot', title: 'oot', game: 'Ocarina of Time' },
    longshot: { id: 'longshot', name: 'Longshot', title: 'oot', game: 'Ocarina of Time' },
  };
  title.every = [apps.hookshot, apps.longshot];
  const S = {
    library: library || { hookshot: { id: 'hookshot', name: 'Hookshot', path: '/games/Hookshot', last_played: 100 } },
    // Show Game Names on: the shown names would both be the game's.
    settings: { ui: Object.assign({ game_names: true }, ui), library_dir: '/games', asked_location: true, library_dirs: [] },
    running: new Set(), jobs: {}, updates: {}, uninstalling: new Set(), os: 'windows',
  };
  const c = vm.createContext({
    S, calls, asked, toasts, ownApp: () => false, clearNewerApk: async () => true,
    t: (x) => x, N_: (x) => x,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)),
    esc: (x) => String(x),
    byId: (id) => apps[id],
    verGroup: () => title,
    index: () => ({ titles: new Map([['oot', title]]) }),
    gameKey: (a) => a.title,
    ask: async (head, text, buttons) => { asked.push({ head, text, buttons }); return answers.shift(); },
    invoke: async (cmd, args) => {
      calls.push([cmd, args]);
      const r = core[cmd];
      if (r instanceof Error) throw r;
      return typeof r === 'function' ? r(args) : r;
    },
    saveUi: async (patch) => { S.settings.ui = Object.assign({}, S.settings.ui, patch); },
    toast: (s, bad) => toasts.push([s, !!bad]),
    fail: (e) => toasts.push([String(e && e.message ? e.message : e), true]),
    beforeCloudPlay: async () => { calls.push(['cloud']); return cloud; },
    saveShareTitle: () => '',
    saveShareOn: () => false,
    savesChanged: () => calls.push(['savesChanged']),
    refreshState: async () => {}, render: () => {}, keepOut: async () => {},
    window: {},
    subOf: () => false, parentId: (x) => x, gamesOf: () => [], hasGames: () => false,
    installFile: () => null, readyFirst: (id, look) => look(() => true), redAgreed: async () => true, badVersion: () => null, dlArgs: () => {},
  });
  vm.runInContext([line(app, 'recompName'), line(app, 'otherInstalled'), line(account, 'switchFrom'), line(account, 'switchWords'), 'const errText = (e) => String(e && e.message ? e.message : e).replace(/^[A-Z_]+\\|/, "");', account.match(/^const SWITCH_CANT = \{[\s\S]*?^\};$/m)[0]].join('\n'), c);
  vm.runInContext(FROM_APP.map((n) => fn(app, n)).join('\n'), c);
  vm.runInContext(FROM_ACCOUNT.map((n) => fn(account, n)).join('\n'), c);
  return c;
}
const pending = (c) => (c.S.settings.ui.switch_completely || {}).longshot;
// What was done: the check before the question only reads.
const commands = (c) => c.calls.map(([cmd]) => cmd).filter((cmd) => cmd !== 'saves_switch_fit');

test('the question names both versions by their own names, never blank', async () => {
  const c = world({ answers: [null] });
  await c.askSwitch('longshot');
  assert.equal(c.asked[0].head, 'Switch from Hookshot to Longshot?');
});

test('the question says the old folder is deleted once its saves are kept', async () => {
  const c = world({ answers: [null] });
  await c.askSwitch('longshot');
  assert.match(c.asked[0].text, /Hookshot's folder is deleted once a copy of its saves is kept\./);
});

const labels = (c) => Array.from(c.asked[0].buttons, (b) => b.label);

test('switching is offered when the saves can come along', async () => {
  const c = world({ answers: ['switch'], core: { saves_switch_fit: 'ok' } });
  assert.equal(await c.askSwitch('longshot'), true);
  assert.deepEqual(labels(c), ['Keep both', 'Switch completely', 'Cancel']);
  assert.equal(pending(c), 'hookshot');
});

test('switching is not offered when the saves cannot come along, and the question says why', async () => {
  const why = { old: /doesn't know where Hookshot saves.*open Hookshot's Saves tab, press Pick a Folder/, new: /doesn't know where Longshot saves/, cant: /can't copy your saves from Hookshot to Longshot/ };
  for (const [fit, says] of Object.entries(why)) {
    const c = world({ answers: ['both'], core: { saves_switch_fit: fit } });
    assert.equal(await c.askSwitch('longshot'), true, fit);
    assert.deepEqual(labels(c), ['Keep both', 'Cancel'], fit);
    assert.match(c.asked[0].text, says);
    assert.equal(pending(c), undefined, fit);
    const closed = world({ answers: [null], core: { saves_switch_fit: fit } });
    assert.equal(await closed.askSwitch('longshot'), false, fit);
  }
});

test('a version whose saves do not carry over anyway can still be switched to', async () => {
  const c = world({ answers: ['switch'], saves: 'no', core: { saves_switch_fit: 'old' } });
  await c.askSwitch('longshot');
  assert.deepEqual(labels(c), ['Keep both', 'Switch completely', 'Cancel']);
  assert.deepEqual(c.calls, []);
});

test('a chosen release is checked as that release', async () => {
  const c = world({ answers: [null] });
  await c.startInstall('longshot', undefined, 'v1.0');
  assert.equal(c.calls.find(([cmd]) => cmd === 'saves_switch_fit')[1].tag, 'v1.0');
});

test('when the core cannot say, switching is still offered', async () => {
  const c = world({ answers: [null], core: { saves_switch_fit: new Error('no') } });
  await c.askSwitch('longshot');
  assert.equal(labels(c).length, 3);
});

test('a folder the launcher does not own stays, and the question says so', async () => {
  const library = { hookshot: { id: 'hookshot', name: 'Hookshot', path: 'D:/Mine/Hookshot' } };
  const c = world({ answers: [null], library });
  await c.askSwitch('longshot');
  assert.match(c.asked[0].text, /Hookshot's folder stays where it is: D:\/Mine\/Hookshot/);
});

test('Keep Both installs it and switches nothing', async () => {
  const c = world({ answers: ['both'] });
  await c.startInstall('longshot');
  assert.equal(pending(c), undefined);
  assert.deepEqual(commands(c), ['install']);
});

test('Switch Completely installs it and waits for its first start', async () => {
  const c = world({ answers: ['switch'] });
  await c.startInstall('longshot');
  assert.equal(pending(c), 'hookshot');
  assert.deepEqual(commands(c), ['install']);
});

test('Cancel installs nothing', async () => {
  const c = world({ answers: [null] });
  await c.startInstall('longshot');
  assert.equal(pending(c), undefined);
  assert.deepEqual(commands(c), []);
});

test('an update is never asked about', async () => {
  const library = { hookshot: { id: 'hookshot', name: 'Hookshot', path: '/games/Hookshot' }, longshot: { id: 'longshot', name: 'Longshot', path: '/games/Longshot' } };
  const c = world({ library });
  c.S.updates.longshot = 'v1.3';
  await c.startInstall('longshot', undefined, 'v1.3');
  assert.equal(c.asked.length, 0);
  assert.deepEqual(commands(c), ['install']);
});

test('installing a chosen release of another version asks too', async () => {
  const c = world({ answers: [null] });
  await c.startInstall('longshot', undefined, 'v1.0');
  assert.equal(c.asked.length, 1);
  assert.deepEqual(commands(c), []);
});

test('A Better Version Is Out asks once, about the version whose page it is on', async () => {
  const c = world({ answers: ['switch'] });
  await c.betterGo('hookshot', 'longshot');
  assert.equal(c.asked.length, 1);
  assert.equal(pending(c), 'hookshot');
  assert.deepEqual(commands(c), ['install']);
});

// Longshot installed, with a switch from Hookshot waiting for its first start. `cloud`: what the
// cloud check before Play says (true, or 'unknown' when it couldn't check).
function switching(core, answers = [], cloud = true) {
  const library = {
    hookshot: { id: 'hookshot', name: 'Hookshot', path: '/games/Hookshot' },
    longshot: { id: 'longshot', name: 'Longshot', path: '/games/Longshot' },
  };
  const all = Object.assign({ move_shortcuts: 1, take_play_time: null }, core);
  const c = world({ library, core: all, answers, cloud, ui: { switch_completely: { longshot: 'hookshot' } } });
  // As the core does: a version leaving the Library ends the switch waiting on it.
  if (!('uninstall' in core)) {
    all.uninstall = ({ id }) => {
      const left = Object.entries(c.S.settings.ui.switch_completely).filter(([n, o]) => n !== id && o !== id);
      c.S.settings.ui.switch_completely = Object.fromEntries(left);
      return {};
    };
  }
  return c;
}

test('the first start switches: saves, shortcuts, the uninstall Uninstall does, then play time', async () => {
  const c = switching({ saves_switch: { result: 'copied' } });
  assert.equal(await c.beforePlay('longshot'), true);
  assert.deepEqual(commands(c), ['cloud', 'saves_switch', 'savesChanged', 'move_shortcuts', 'uninstall', 'take_play_time']);
  const args = c.calls.find(([cmd]) => cmd === 'uninstall')[1];
  assert.deepEqual({ ...args }, { id: 'hookshot', deleteFiles: true, keepSaves: true });
  assert.equal(pending(c), undefined);
});

test('with cloud saves, the cloud check comes first and a save the new version has is kept', async () => {
  // A second PC: the cloud check brought Longshot's newer save back, so the core keeps it.
  const c = switching({ saves_switch: { result: 'kept' } });
  assert.equal(await c.beforePlay('longshot'), true);
  assert.deepEqual(commands(c).slice(0, 2), ['cloud', 'saves_switch']);
  assert.ok(!commands(c).includes('savesChanged'));
  assert.ok(c.toasts.some(([s]) => s.startsWith('Longshot already has saves of its own, so they\'re kept.')));
});

test('an unplugged drive stops the switch: nothing moves and the player waits', async () => {
  const c = switching({ saves_switch: { result: 'missing' } }, [null]);
  assert.equal(await c.beforePlay('longshot'), false);
  assert.deepEqual(commands(c), ['cloud', 'saves_switch']);
  assert.equal(pending(c), 'hookshot');
});

test('an unplugged drive: Keep Both plays it and keeps the old version', async () => {
  const c = switching({ saves_switch: { result: 'missing' } }, ['both']);
  assert.equal(await c.beforePlay('longshot'), true);
  assert.deepEqual(commands(c), ['cloud', 'saves_switch']);
  assert.equal(pending(c), undefined);
});

test('saves that can not come along keep the old version', async () => {
  const c = switching({ saves_switch: new Error('The launcher can\'t copy the saves of the version you\'re switching from.') });
  assert.equal(await c.beforePlay('longshot'), true);
  assert.deepEqual(commands(c), ['cloud', 'saves_switch']);
  assert.ok(c.toasts.some(([s, bad]) => bad && s.startsWith('Hookshot stays installed: its saves couldn\'t come along.')));
});

test('shortcuts that can not move keep the old version', async () => {
  const c = switching({ saves_switch: { result: 'nothing' }, move_shortcuts: new Error('The new shortcuts didn\'t show up, so the old ones stay.') });
  assert.equal(await c.beforePlay('longshot'), true);
  assert.ok(!commands(c).includes('uninstall'));
});

test('an old version that can not be uninstalled yet keeps the switch for the next start', async () => {
  const c = switching({ saves_switch: { result: 'copied' }, uninstall: new Error('A file is in use.') });
  assert.equal(await c.beforePlay('longshot'), true);
  assert.ok(!commands(c).includes('take_play_time'));
  assert.equal(pending(c), 'hookshot');
  assert.ok(c.toasts.some(([s, bad]) => bad && s === 'Hookshot couldn\'t be uninstalled yet, so switching finishes the next time you start Longshot.'));
});

test('cloud saves that could not be checked stop the switch, and the player waits', async () => {
  const c = switching({}, [null], 'unknown');
  assert.equal(await c.beforePlay('longshot'), false);
  assert.deepEqual(commands(c), ['cloud']);
  assert.equal(c.asked[0].head, 'Cloud Save Not Checked');
  assert.equal(pending(c), 'hookshot');
});

test('cloud saves that could not be checked: Keep Both plays it and keeps the old version', async () => {
  const c = switching({}, ['both'], 'unknown');
  assert.equal(await c.beforePlay('longshot'), true);
  assert.deepEqual(commands(c), ['cloud']);
  assert.equal(pending(c), undefined);
});

test('an old shortcut that can not be deleted keeps the old version and the switch', async () => {
  const c = switching({ saves_switch: { result: 'nothing' }, move_shortcuts: new Error('SHORTCUTS_LEFT|Some of the old version\'s shortcuts couldn\'t be deleted.') });
  assert.equal(await c.beforePlay('longshot'), true);
  assert.ok(!commands(c).includes('uninstall'));
  assert.equal(pending(c), 'hookshot');
  assert.ok(c.toasts.some(([s, bad]) => bad && s === 'Hookshot stays installed: its shortcuts couldn\'t move to Longshot. Some of the old version\'s shortcuts couldn\'t be deleted.'));
});

test('shortcuts that can not be made end the switch and keep the old version', async () => {
  const c = switching({ saves_switch: { result: 'nothing' }, move_shortcuts: new Error('The new shortcuts didn\'t show up, so the old ones stay.') });
  assert.equal(await c.beforePlay('longshot'), true);
  assert.equal(pending(c), undefined);
});

test('the switch waits while the old version is running', async () => {
  const c = switching({});
  c.S.running.add('hookshot');
  assert.equal(await c.beforePlay('longshot'), true);
  assert.deepEqual(commands(c), ['cloud']);
  assert.equal(pending(c), 'hookshot');
});

test('saves the catalog says do not work are not brought over', async () => {
  const c = switching({ saves_switch: (args) => { assert.equal(args.bring, false); return { result: 'nothing' }; } });
  c.verGroup = () => ({ id: 'oot', saves: 'no', every: [] });
  assert.equal(await c.beforePlay('longshot'), true);
  assert.ok(commands(c).includes('uninstall'));
});

test('every new text is in every language', () => {
  const texts = [
    'Switch from {old} to {name}?', 'Keep both', 'Switch completely', 'Keep Both: play either one.',
    '{old}\'s folder is deleted once a copy of its saves is kept.',
    'You\'re on {name} now.', 'The new shortcuts didn\'t show up, so the old ones stay.',
    'Cloud Save Not Checked',
    'Switching from {old} to {name} waits until {name}\'s cloud save has been checked, so a save of it from another PC isn\'t missed. Start {name} again once cloud saves can be reached.',
    '{old} couldn\'t be uninstalled yet, so switching finishes the next time you start {name}.',
    'The launcher made shortcuts for its games, and those can\'t move to another version.',
    'Some of the old version\'s shortcuts couldn\'t be deleted.',
  ];
  const dir = path.join(__dirname, '../ui/i18n');
  const overlays = ['en-GB.json', 'fr-CA.json'];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !overlays.includes(x))) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of texts) assert.ok(d[s], `${f}: ${s}`);
  }
});
