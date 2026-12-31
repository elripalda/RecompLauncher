// Big Picture on Android: a game's Options show nothing that needs a PC, and Settings has the two
// sharing switches the first question about them points to.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const tvFn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (src, start) => src.split('\n').find((l) => l.trim().startsWith(start));
const no = () => false, none = () => '';

function bigPicture(os, settings = {}) {
  const saved = [];
  const c = vm.createContext({
    S: { os, settings, library: { g: { name: 'Hopper', path: '/games/hopper' } }, easy: new Set(), setup: {}, mods: {}, updates: {}, jobs: {}, running: new Set(), uninstalling: new Set(), account: { signedIn: true, user: { username: 'sam' } } },
    TV: { view: 'home' }, GAMEVIEWS: [], t: (s) => s, tf: (s) => s, tn: none, N_: (s) => s, tc: (s) => s, esc: String, svg: none, HEART: '',
    canSkipUpdate: no, basedGame: none, canUninstall: () => true, parentId: (id) => id, libAppOf: () => ({ id: 'g', name: 'Hopper' }), pins: () => [], canSetUpAgain: no, mainActs: () => [], startWithList: () => [], changeEditionOk: no,
    verGroup: no, byId: () => null, hasSettings: no, looksHere: no, cloudOn: () => true, twoBuilds: no, timeLine: none, hasOwnPlaytime: () => true,
    backdrop: none, bar: none, region: (s) => s, pageHead: (a, b) => a + b, langName: none, clockRow: none, hideNameItem: none, hints: none, touchHere: no, sponsAccountOff: () => true, buildsAloneNote: none, monitorPicked: no, startAtLoginNote: none,
    saveSettings: (s) => { saved.push(s); },
  });
  c.window = c;
  vm.runInContext([line(app, 'window.desktopShortcuts ='), line(app, 'const shares ='), line(app, 'const turnSharing ='), line(tv, 'const android ='), line(tv, 'const onThis ='), line(tv, 'const usageText ='), line(tv, 'const statsText ='), line(tv, 'const ownGroup =')].join('\n'), c);
  vm.runInContext(['buildAgainItem', 'folderItem', 'gameSheetParts', 'pageSettings'].map(tvFn).join('\n'), c);
  return { c, saved, options: () => [...c.gameSheetParts('g').items] };
}

test('Options on Android have no row for a desktop or a folder', () => {
  const labels = bigPicture('android').options().map((i) => i.label);
  assert.ok(!labels.includes('Add to desktop'));
  assert.ok(!labels.includes('Open its folder'));
});

for (const os of ['android', 'macos', 'windows']) {
  test(`Options have a line above the rows after Screenshots (${os})`, () => {
    const rows = bigPicture(os).options();
    const after = rows[rows.findIndex((i) => i.label === 'Screenshots') + 1];
    assert.equal(after.gap, true);
  });
}

test('Options on Android never say PC', () => {
  const said = bigPicture('android').options().filter((i) => /\bPC\b/.test(i.sub));
  assert.deepEqual(said.map((i) => i.sub), []);
});

test('Options on a PC keep both rows and their words', () => {
  const rows = bigPicture('windows').options();
  assert.ok(rows.some((i) => i.label === 'Add to desktop'));
  assert.ok(rows.some((i) => i.label === 'Open its folder'));
  assert.ok(rows.some((i) => i.sub === 'Take it off this PC'));
});

for (const os of ['android', 'windows']) {
  test(`Settings has both sharing switches (${os})`, () => {
    const html = bigPicture(os).c.pageSettings();
    assert.match(html, /data-toggle="share_usage"/);
    assert.match(html, /data-toggle="share_stats"/);
  });
}

test('a sharing switch is off until the player was asked', () => {
  const html = bigPicture('windows', { share_stats: true }).c.pageSettings();
  assert.match(html, /data-toggle="share_stats" data-sw="0"/);
});

test('turning one on in Settings also answers the question', () => {
  const { c, saved } = bigPicture('windows');
  vm.runInContext("turnSharing('share_stats')", c);
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), [{ share_stats: true, data_asked: true }]);
});
