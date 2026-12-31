// #868: Downloads' Try again started a failed download over with nothing the player had picked: it
// asked for the folder again, and went to the store's version instead of the one chosen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const constant = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const block = (name) => app.match(new RegExp(`^const ${name} = \\{[^]*?^\\};`, 'm'))[0];
const installEvent = app.match(/^onInstall\(\(\{ payload: p \}\) => \{[^]*?^\}\);/m)[0];
const action = (name) => {
  const line = app.match(new RegExp(`^ {4}case '${name}': (.*)$`, 'm'));
  return line ? line[1] : assert.fail(`no action for ${name}`);
};

// Downloads with the real start, the real end of a download and the real page. ask: the folder the
// player picks when asked where a game goes.
function downloads(state = {}, ask = 'D:/Default') {
  const S = Object.assign({
    settings: { ui: {}, asked_location: true, library_dirs: ['E:/Games'], library_dir: 'D:/Default' },
    library: {}, updates: {}, jobs: {}, recent: [], running: new Set(), uninstalling: new Set(), afterUpd: new Set(),
    buildQ: [], setupJobs: {}, building: null, updStarting: new Set(), dlHist: [], easy: new Set(),
  }, state);
  const sent = [], asked = [], toasts = [];
  let ended;
  const c = vm.createContext({
    S, window: {}, ENDED: {}, DLSPD: {}, console, clearNewerApk: async () => true,
    document: { body: { classList: { contains: () => false } } },
    t: (s) => s, esc: String, N_: (s) => s,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    parentId: (id) => id, updateOf: (id) => S.updates[id], subOf: () => null, gamesOf: () => [], hasGames: () => false, byId: (id) => ({ id, name: id }),
    askSwitch: async () => true, installFile: () => null, readyFirst: (id, look) => look(() => true), redAgreed: async () => true, badVersion: () => null, buildsAfterUpdate: () => false,
    loadLibs: async () => {}, refreshState: async () => {}, render() {}, modsFreeAgain() {}, pumpUpdates() {}, setTimeout() {},
    invoke: async (cmd, args) => { sent.push([cmd, args]); },
    fail: (e) => toasts.push(String(e)), toast: (m) => toasts.push(m), cleanMsg: String, blocked: () => false,
    onInstall: (f) => { ended = f; },
    dlTarget: () => '', dlLine: () => '', pic: () => '', thumbOf: String, plugMan: () => null, PUZZLE: '', DOWN: '',
    scanPill: () => '', nextFile: () => null, haveFile: () => ({}), wasFile: () => null, updateBuildDue: () => false, latestPerGame: (l) => l,
  });
  c.locationModal = (id) => { asked.push(id); return c.startInstall(id, ask); };
  const consts = ['INFO_I', 'BUILT_I', 'BUILT_TIP', 'OPEN_I', 'XS', 'canPause', 'canCancel', 'canSkip', 'checkAllIcon', 'failedDownloads', 'canSkipUpdate'].map(constant).join('\n');
  const code = ['startInstall', 'updateGame', 'dlArgs', 'resumeDl', 'buildsNow', 'dlTitle', 'withNewVer', 'checkedAgo', 'checkAllState', 'checkAllBtn', 'settingUp', 'readyUpdates', 'updatesForAll', 'recentDownloads', 'downloadAgain', 'downloadOf', 'pageDownloads'].map(fn).join('\n');
  vm.runInContext([consts, block('CHECK_ALL_P'), code, installEvent].join('\n'), c);
  const failed = (id) => ended({ payload: { id, phase: 'error', msg: 'The download stopped.' } });
  const again = (id) => {
    const row = c.pageDownloads().match(new RegExp(`data-act="([^"]+)" data-id="${id}">Try again<`));
    sent.length = asked.length = toasts.length = 0;
    return vm.runInContext(`(async (id) => { ${action(row[1])} })`, c)(id);
  };
  return { c, S, sent, asked, toasts, failed, again };
}
const plain = (x) => JSON.parse(JSON.stringify(x));

test('Try again on a first install goes to the folder the player picked, without asking again', async () => {
  const d = downloads({}, 'E:/Games');
  await d.c.startInstall('example');
  d.failed('example');
  await d.again('example');
  assert.deepEqual(d.asked, []);
  assert.deepEqual(plain(d.sent), [['install', { id: 'example', dir: 'E:/Games', tag: null }]]);
});

test('Try again on an older version the player picked installs that version, not the update on offer', async () => {
  const d = downloads({ library: { example: { tag: 'v3' } }, updates: { example: 'v4' } });
  await d.c.startInstall('example', undefined, 'v2');
  d.failed('example');
  await d.again('example');
  assert.deepEqual(plain(d.sent), [['install', { id: 'example', dir: null, tag: 'v2' }]]);
});

test('Skip This Version is there for the update that failed, not for an older version the player picked', async () => {
  const d = downloads({ library: { example: { tag: 'v3' } }, updates: { example: 'v4' } });
  await d.c.startInstall('example', undefined, 'v2');
  d.failed('example');
  assert.doesNotMatch(d.c.pageDownloads(), /skip-ver/);
  await d.c.updateGame('example');
  d.failed('example');
  assert.match(d.c.pageDownloads(), /data-act="skip-ver" data-id="example" data-tag="v4"/);
});

test('Try again on a build the player picked keeps the build', async () => {
  const d = downloads({ library: { example: { tag: 'v3' } } });
  const picked = { id: 'example', dir: null, tag: 'v3', system: 'windows' };
  d.c.dlArgs('example', picked);
  d.failed('example');
  await d.again('example');
  assert.deepEqual(plain(d.sent), [['install', picked]]);
});

test('Try again on an update that failed gets the one on offer now', async () => {
  const d = downloads({ library: { example: { tag: 'v1' } }, updates: { example: 'v2' } });
  await d.c.updateGame('example');
  d.failed('example');
  d.S.updates.example = 'v3';
  await d.again('example');
  assert.deepEqual(plain(d.sent), [['install', { id: 'example', dir: null, tag: 'v3' }]]);
});

test('Try again waits for a game that is running to be closed', async () => {
  const d = downloads({ library: { example: { tag: 'v3' } } });
  await d.c.startInstall('example', undefined, 'v2');
  d.failed('example');
  d.S.running.add('example');
  await d.again('example');
  assert.deepEqual(d.sent, []);
  assert.deepEqual(d.toasts, ['Close the game first.']);
});

test('Try again on a download this window never started asks as a new install does', async () => {
  const d = downloads({}, 'E:/Games');
  d.failed('example');
  await d.again('example');
  assert.deepEqual(d.asked, ['example']);
});

test('Try again on an update still gets the one on offer when that changed before it failed', async () => {
  const d = downloads({ library: { example: { tag: 'v1' } }, updates: { example: 'v2' } });
  await d.c.updateGame('example');
  d.S.updates.example = 'v3';
  d.failed('example');
  await d.again('example');
  assert.deepEqual(plain(d.sent), [['install', { id: 'example', dir: null, tag: 'v3' }]]);
});
