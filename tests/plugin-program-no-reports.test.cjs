// no_reports in a plugin, for the program it brings (an emulator, say): nothing asks the player to
// report a problem with it, or with a game played with it. Without it, and for a recomp, every way to
// report stays.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = [read('app.js'), read('setup-said.js')].join('\n');
const tv = read('tv.js'), beta = read('beta.js'), phone = read('phone.js'), account = read('account.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const inner = (src, name) => src.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

// An emulator whose plugin says no_reports, with a game added to it, one whose plugin doesn't say it, a
// recomp, and a game a plugin only downloaded.
const library = () => ({
  emu: { id: 'emu', name: 'Emu', tag: '2.0', added_by: { plugin: 'emu-plugin', name: 'Emu Plugin', kind: 'emulator', no_reports: true } },
  'emu--one': { id: 'emu--one', name: 'One', parent: 'emu', playerFile: 'D:/g/one.iso' },
  open: { id: 'open', name: 'Open', tag: '1.0', added_by: { plugin: 'open-plugin', name: 'Open Plugin', kind: 'emulator' } },
  'open--one': { id: 'open--one', name: 'One', parent: 'open', playerFile: 'D:/g/one.iso' },
  hopper: { id: 'hopper', name: 'Hopper', tag: 'v1' },
  fetched: { id: 'fetched', name: 'Fetched', tag: 'own', added_by: { plugin: 'shop', name: 'Shop' } },
});
const words = { N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v || {})[k]), esc: (s) => String(s) };
const parentId = (id) => id.split('--')[0];
const state = () => ({
  library: library(), settings: { ui: {} }, setup: {}, jobs: {}, gameSets: {}, updates: {}, mods: {}, mine: {}, saveStat: {}, savePhase: {}, saveNext: {},
  running: new Set(), uninstalling: new Set(), easy: new Set(), os: 'windows', version: '1.0.0', view: 'library',
});
const pluginNoReports = (S) => new Function('S', 'parentId', `${line('noReports')}\n${line('pluginNoReports')}\nreturn pluginNoReports;`)(S, parentId);

test('a program is known by what its plugin says, and so is a game added to it', () => {
  const is = pluginNoReports(state());
  assert.deepEqual(['emu', 'emu--one', 'open', 'open--one', 'hopper', 'fetched', 'gone'].map(is), [true, true, false, false, false, false, false]);
});

test('it is known while its first download runs', () => {
  const S = state();
  S.jobs.coming = { plug: true, kind: 'emulator', no_reports: true };
  S.jobs.other = { plug: true, kind: 'emulator', no_reports: false };
  assert.deepEqual(['coming', 'other'].map(pluginNoReports(S)), [true, false]);
});

// ---------- the crash window ----------
const SENDS = ['data-x="send"', 'data-x="report"', 'data-x="ghreport"', 'id="c-note"'];
async function crashWindow(ended, { log = ['FATAL ERROR: it broke'], dll = null } = {}) {
  let html = '';
  const c = vm.createContext({
    ...words, S: state(), OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : cmd === 'dll_check' ? dll : null),
    modal: (h) => { html = h; return {}; },
    byId: (id) => (id === 'hopper' ? { id, name: 'Hopper', repo: 'demo/hopper' } : null),
    parentId, goneLine: () => '', isServer: () => false, troubleshootModal() {}, toast() {}, fail() {},
  });
  const rules = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn);
  const lines = ['verKey', 'gameLines', 'noReports', 'isSF', 'isFJ', 'isLab', 'sfName', 'fjPath', 'repoHome', 'repoIssues', 'reportUrl'].map(line);
  vm.runInContext([...lines, ...rules].join('\n'), c);
  await c.crashModal({ code: 3, secs: 60, started: 0, ...ended });
  return html;
}

test('the crash window of a plugin\'s program says what happened and shows the log, with no report', async () => {
  const html = await crashWindow({ id: 'emu' });
  for (const way of SENDS) assert.ok(!html.includes(way), way);
  assert.ok(html.includes('Emu closed unexpectedly') && html.includes('FATAL ERROR: it broke'));
  assert.ok(html.includes('data-x="copy"') && html.includes('data-x="trouble"'));
});

test('the crash window of a game played with it has no report either', async () => {
  const html = await crashWindow({ id: 'emu', game: 'emu--one' });
  for (const way of SENDS) assert.ok(!html.includes(way), way);
});

test('it has none when the launcher can fix the crash', async () => {
  const html = await crashWindow({ id: 'emu' }, { log: ['--game_data_root was not provided'] });
  for (const way of SENDS) assert.ok(!html.includes(way), way);
  assert.ok(html.includes('data-x="gdr"'), 'the fix itself stays');
});

test('the red box of a listing with no reports doesn\'t show for it', async () => {
  assert.ok(!(await crashWindow({ id: 'emu' })).includes('No Reports for This Game'));
});

test('without no_reports a plugin\'s program has the report buttons it always had', async () => {
  for (const ended of [{ id: 'open' }, { id: 'open', game: 'open--one' }]) {
    const html = await crashWindow(ended);
    for (const way of ['data-x="ghreport"', 'id="c-note"']) assert.ok(html.includes(way), way);
  }
});

test('a recomp\'s crash window keeps its reports', async () => {
  const html = await crashWindow({ id: 'hopper' });
  for (const way of ['data-x="report"', 'data-x="ghreport"', 'id="c-note"']) assert.ok(html.includes(way), way);
});

const IN_DRIVER = { log: ['Unhandled exception: access violation reading 0x10 at host 0x7ff (nvoglv64.dll+0x121b5df)'] };
test('a crash in the graphics driver tells nobody to report a plugin\'s program', async () => {
  assert.ok(!(await crashWindow({ id: 'emu' }, IN_DRIVER)).includes('needs to know'));
  assert.ok((await crashWindow({ id: 'hopper' }, IN_DRIVER)).includes('needs to know'));
});

// ---------- the "…" menu and Troubleshoot ----------
// What the menu asks that isn't about reports is answered with nothing.
function run(src, name, known) {
  const nothing = () => '';
  const env = new Proxy(known, { has: (o, k) => k in o || !(k in globalThis), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : nothing) });
  return new Function('env', `with (env) { ${src}\nreturn ${name}; }`)(env);
}
const around = (S) => ({
  ...words, S, parentId, pluginNoReports: pluginNoReports(S), TV: { back: [] }, GAMEVIEWS: ['game'], window: { sendWrongInfo() {}, hasOwnPlaytime: () => false, isHidden: () => false },
  byId: (id) => (id === 'hopper' ? { id, repo: 'demo/hopper' } : null), libAppOf: (id) => ({ id, name: id }), noReports: () => false,
  pins: () => [], favs: () => [], newPrepOpts: () => [], mainActs: () => [], ownGroup: (rows) => rows, projectItem: () => [],
});
function troubleshootActs(id) {
  const menu = run(`${fn('devReportItem')}\n${fn('gameMenu')}`, 'gameMenu', around(state()))(id);
  return menu.find((x) => x.label === 'Troubleshoot').sub.map((x) => x.label);
}

test('the menu of a plugin\'s program and of its game only checks what\'s wrong', () => {
  assert.deepEqual(troubleshootActs('emu'), ['Check What\'s Wrong…']);
  assert.deepEqual(troubleshootActs('emu--one'), ['Check What\'s Wrong…']);
});

test('without no_reports its menu keeps the two reports to us', () => {
  assert.deepEqual(troubleshootActs('open'), ['Check What\'s Wrong…', 'Report to RecompLauncher…', 'Report Wrong Game Info…']);
});

test('a recomp\'s menu keeps its three reports', () => {
  assert.deepEqual(troubleshootActs('hopper'), ['Check What\'s Wrong…', 'Report to RecompLauncher…', 'Report Wrong Game Info…', 'Report to the Game\'s Developer']);
});

test('Big Picture\'s Options have Report Wrong Game Info for a recomp only', () => {
  const has = (id) => run(inner(tv, 'gameSheetParts'), 'gameSheetParts', around(state()))(id).items.some((x) => x.label === 'Report Wrong Game Info');
  assert.deepEqual(['emu', 'emu--one', 'open', 'hopper'].map(has), [false, false, true, true]);
});

test('Check What\'s Wrong has no Send to the Developer for it', () => {
  const sends = (id) => {
    let html = '';
    const c = { ...around(state()), modal: (h) => { html = h; return { querySelector: () => ({ classList: { add() {} } }) }; }, $: () => null, invoke: async (cmd) => (cmd === 'troubleshoot' ? [] : null), logChecks: () => [], libApp: (g) => g, TS_ICON: {}, TS_FIX: {} };
    run(fn('troubleshootModal'), 'troubleshootModal', c)(id);
    return html.includes('data-x="send"');
  };
  assert.deepEqual(['emu', 'emu--one', 'open', 'hopper'].map(sends), [false, false, true, true]);
});

// ---------- the other places ----------
// Microsoft stays: telling them about a wrong virus alarm helps the player.
test('the window about Windows Security tells Microsoft about it, not its developer', () => {
  const reports = (id) => {
    let html = '';
    run(fn('blocked'), 'blocked', { ...around(state()), goneLine: () => '', reportUrl: () => '', htmlFill: (s) => s, modal: (h) => { html = h; } })(id, 'BLOCKED|emu.exe|');
    return [...html.matchAll(/data-x="(\w+)"/g)].map((m) => m[1]);
  };
  assert.deepEqual(reports('emu'), ['vt', 'ms', 'folder', 'no']);
  assert.deepEqual(reports('hopper'), ['vt', 'ms', 'gh', 'no']);
});

test('Report a Problem doesn\'t list it', () => {
  const S = state();
  const games = new Function('S', 'pluginNoReports', `${beta.match(/^  const games = .*$/m)[0]} return games;`)(S, pluginNoReports(S));
  assert.deepEqual(games().map((g) => g.id), ['fetched', 'hopper', 'open--one', 'open']);
});

test('Report a Problem lets go of a picked program that left its list', () => {
  const S = state();
  const draw = (game) => {
    const f = { kind: 'bug', area: '', mood: '', text: '', contact: '', game, what: '' };
    const games = () => Object.keys(S.library).filter((id) => !pluginNoReports(S)(id)).map((id) => ({ id, name: id }));
    run(inner(beta, 'form'), 'form', { ...words, fb: () => f, games, hint: () => '', KINDS: [], WRONG: [], MOODS: [], AREAS: [] })();
    return f.game;
  };
  assert.deepEqual(['emu', 'emu--one', 'open', 'hopper'].map(draw), ['', '', 'open', 'hopper']);
});

test('Report a Problem doesn\'t list it on a phone', () => {
  const html = (S) => run(inner(phone, 'reportHTML'), 'reportHTML', {
    ...words, S, pluginNoReports: pluginNoReports(S), P: { rep: { kind: 'bug', game: '', what: '' } }, appOf: (id) => S.library[id],
    REP_KINDS: [['bug', 'Bug'], ['info', 'Wrong Game Info']], window: { WRONG_INFO: [] },
  })();
  const shown = html(state());
  assert.ok(!shown.includes('data-k="emu"') && !shown.includes('data-k="emu--one"'));
  assert.ok(shown.includes('data-k="open"') && shown.includes('data-k="hopper"') && shown.includes('Wrong Game Info'));
  const only = state();
  only.library = { emu: only.library.emu };
  assert.ok(!html(only).includes('Wrong Game Info'), 'nothing installed can be reported');
});

test('its saves offer no report when they are too big', () => {
  const block = (name) => account.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
  const step = new Function('N_', `${block('saveNextStep')}\n${block('problemStep')}\nreturn saveNextStep;`)((s) => s);
  const tooBig = { state: 'problem', problem: { kind: 'too-big-folder' } };
  assert.equal(step(tooBig, undefined, false, false, true), null);
  assert.equal(step(tooBig, undefined, false, false, false).act, 'report');
  assert.equal(step(tooBig, undefined, false, true, true).act, 'saves-place');
});
