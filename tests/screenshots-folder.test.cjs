const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const lists = app.match(/^const plSvg = [^]*?^function pathGroup\([^]*?^}/m)[0];
const shotsWhereLine = app.split('\n').find((l) => l.startsWith('const shotsWhere = '));
const PICTURES = 'C:\\Users\\Me\\Pictures\\RecompLauncher';

function appSettings(tab, os, settings, pictures = PICTURES) {
  const c = vm.createContext({
    S: {
      os, settings, pictures, libs: [{ path: 'C:\\Games', default: true, games: 0 }],
      library: {}, owned: {}, roms: [], ids: { usage: 'u', stats: 's' }, setTab: tab, view: 'settings',
    },
    t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String, MI: {},
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    LANGS: [['en', 'English']], systemLang: () => 'en',
    SET_SECTIONS: [['library', 'Games and folders'], ['playing', 'While Playing']], SET_ICONS: {}, DL_LIMITS: [0],
    okMark: () => '', portableRow: () => '', geRow: () => '', networkGroup: () => '', selfUpdatesGroup: () => '',
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), fmtB: String, folderCounts: () => '',
    sharedLibraryNote: () => '', fbIcon: () => '', INFO_I: '', dlssGroup: () => '', steamSyncGroup: () => '',
    ownedGames: () => [], devAllowed: () => false,
  });
  c.window = c;
  c.launchboxRow = () => '';
  vm.runInContext(`${lists}\n${fn(app, 'shotsFolderRow')}\n${fn(app, 'pageSettings')}`, c);
  return c.pageSettings();
}

function appShotsPage(os, settings, pictures = PICTURES) {
  const c = vm.createContext({
    S: { os, settings, pictures, allShots: [], shotsGame: '', library: {} },
    t: (s) => s, esc: String, MI: { shot: '' },
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    uniq: (a) => [...new Set(a)], fmtNum: String, shotList: () => [],
    fileSrc: (p) => p, when: () => '',
  });
  vm.runInContext(`${shotsWhereLine}\n${fn(app, 'pageShots')}`, c);
  return c.pageShots();
}

function tvSettingsPage(os) {
  const c = vm.createContext({
    sponsAccountOff: () => false,
    S: { os, settings: { screenshots_dir: 'D:\\Screens' }, pictures: 'D:\\Screens', libs: [], library: {}, owned: {}, steam: false },
    t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s, sub) => `${s}|${sub}`,
    homePinned: () => false, bgMode: () => '', langName: () => 'English',
    svg: () => '', hints: () => '', HEART: '', clockRow: () => '', hideNameItem: () => '', startAtLoginNote: () => '',
  });
  c.window = c;
  c.monitorPicked = () => ''; c.monitorName = () => ''; c.touchHere = () => false;
  vm.runInContext(fn(tv, 'pageSettings', '  '), c);
  return c.pageSettings();
}

function tvShotsPage(os) {
  const c = vm.createContext({
    S: { os, allShots: [], library: {} },
    TV: {}, t: (s) => s, esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    backdrop: () => '', gameBar: () => '', region: (s) => s, pageHead: (s, sub) => `${s}|${sub}`, hints: () => '',
    grid: () => '', byId: () => null, fileSrc: (p) => p, when: () => '',
    btn: (key, act, label) => `<button data-key="${key}" data-tvact="${act}">${label}</button>`,
  });
  vm.runInContext(`const shotsOf = () => [];\n${fn(tv, 'pageShots', '  ')}`, c);
  return c.pageShots(null);
}

test('Settings > While Playing shows the Screenshots Folder on Windows', () => {
  const html = appSettings('playing', 'windows', { quick_menu: true });
  assert.match(html, /<b>Screenshots Folder<\/b>/);
  assert.match(html, /C:\\Users\\Me\\Pictures\\RecompLauncher/);
  assert.match(html, /data-act="shots-root-pick"/);
  assert.doesNotMatch(html, /data-act="shots-root-reset"/);
});

test('Settings > While Playing puts the Screenshots Folder right under the quick menu', () => {
  const html = appSettings('playing', 'windows', { quick_menu: true });
  const menu = html.indexOf('Quick Menu Over Games');
  const folder = html.indexOf('Screenshots Folder');
  const minimize = html.indexOf('Minimize the Launcher While Playing');
  assert.ok(menu < folder && folder < minimize);
});

test('Settings > While Playing offers Use Default once the player picked a folder', () => {
  const html = appSettings('playing', 'windows', { screenshots_dir: 'D:\\Screens' }, 'D:\\Screens');
  assert.match(html, /D:\\Screens/);
  assert.match(html, /data-act="shots-root-reset"/);
});

test('Settings > While Playing has no Screenshots Folder on Linux and Mac', () => {
  assert.doesNotMatch(appSettings('playing', 'linux', {}), /Screenshots Folder/);
  assert.doesNotMatch(appSettings('playing', 'macos', {}), /Screenshots Folder/);
});

test('Settings > Games and folders no longer has the Screenshots Folder', () => {
  const html = appSettings('library', 'windows', { library_dir: 'C:\\Games', rom_dirs: [] });
  assert.doesNotMatch(html, /Screenshots Folder/);
});

test('Screenshots page names the folder the core saves to', () => {
  const html = appShotsPage('windows', { screenshots_dir: 'D:\\Screens' }, 'D:\\Screens');
  assert.match(html, /They're kept in D:\\Screens\./);
  assert.doesNotMatch(html, /Pictures\\RecompLauncher/);
});

test('Screenshots page names the usual folder when none was picked', () => {
  const html = appShotsPage('windows', {});
  assert.match(html, /They're kept in C:\\Users\\Me\\Pictures\\RecompLauncher\./);
  assert.match(html, /data-act="shots-root"/);
  assert.match(html, /data-act="shots-root-pick"/);
  assert.doesNotMatch(html, /data-act="shots-root-reset"/);
});

test('Screenshots page offers Use Default once the player picked a folder', () => {
  assert.match(appShotsPage('windows', { screenshots_dir: 'D:\\Screens' }, 'D:\\Screens'), /data-act="shots-root-reset"/);
});

test('Screenshots page keeps Open the folder but no Change Folder on Linux', () => {
  const html = appShotsPage('linux', {}, '/home/me/Pictures/RecompLauncher');
  assert.match(html, /data-act="shots-root"/);
  assert.doesNotMatch(html, /data-act="shots-root-pick"/);
});

test('Big Picture settings no longer list the Screenshots Folder', () => {
  assert.doesNotMatch(tvSettingsPage('windows'), /data-tvact="shotsdir"/);
});

test('Big Picture Screenshots page has the Screenshots Folder button on Windows', () => {
  assert.match(tvShotsPage('windows'), /data-tvact="shotsdir">Screenshots Folder</);
});

test('Big Picture Screenshots page has no Screenshots Folder button on Linux, Mac or Android', () => {
  for (const os of ['linux', 'macos', 'android']) assert.doesNotMatch(tvShotsPage(os), /data-tvact="shotsdir"/);
});

function shotsFolderContext(reply) {
  const calls = [];
  const c = vm.createContext({
    S: { settings: {}, pictures: 'C:\\Pictures\\RecompLauncher', shots: { g1: ['x.png'] }, allShots: [{ path: 'x.png' }], looks: { g1: { shot: 'C:\\Pictures\\RecompLauncher\\G\\x.png' } }, view: 'shots', arg: null },
    document: { body: { classList: { contains: () => false } } },
    t: (s) => s,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    invoke: async (cmd, args) => { calls.push([cmd, args]); return reply; },
    loadAllShots: async () => { calls.push(['loadAllShots']); },
    loadShots: async () => {},
    forgetLooks: (id) => calls.push(['forgetLooks', id]),
    render: () => { calls.push(['render']); },
    toast: (msg, bad) => calls.push(['toast', msg, !!bad]),
    fail: (e) => { throw e; },
    pickFile: async () => 'D:\\Screens',
  });
  c.window = c;
  vm.runInContext(`${fn(app, 'setShotsFolder')}\n${fn(app, 'pickShotsFolder')}`, c);
  return { c, calls: () => JSON.parse(JSON.stringify(calls)) };
}

test('setShotsFolder updates state, clears caches, and reloads shots', async () => {
  const { c, calls } = shotsFolderContext({ path: 'D:\\Screens', custom: true, moved: 2, left: 0, old: 'C:\\Pictures\\RecompLauncher' });
  await c.pickShotsFolder();
  assert.deepEqual(calls()[0], ['screenshots_set_root', { path: 'D:\\Screens' }]);
  assert.equal(c.S.settings.screenshots_dir, 'D:\\Screens');
  assert.equal(c.S.pictures, 'D:\\Screens');
  assert.deepEqual(JSON.parse(JSON.stringify(c.S.shots)), {});
  assert.deepEqual(calls()[1], ['forgetLooks', 'g1']);
  assert.deepEqual(calls()[2], ['toast', '2 screenshots moved there. New ones go there too.', false]);
  assert.deepEqual(calls().slice(3), [['loadAllShots'], ['render']]);
});

test('setShotsFolder says how many stayed behind, and where, when some could not move', async () => {
  const { c, calls } = shotsFolderContext({ path: 'D:\\Screens', custom: true, moved: 5, left: 3, old: 'C:\\Pictures\\RecompLauncher' });
  await c.setShotsFolder('D:\\Screens');
  assert.equal(c.S.pictures, 'D:\\Screens');
  assert.deepEqual(calls()[2], ['toast', "3 screenshots couldn't be moved. They're still in C:\\Pictures\\RecompLauncher.", true]);
});

test('setShotsFolder reads the screenshots again from any page', async () => {
  const { c, calls } = shotsFolderContext({ path: 'D:\\Screens', custom: true, moved: 1, left: 0, old: 'C:\\Pictures\\RecompLauncher' });
  c.S.view = 'settings';
  await c.setShotsFolder('D:\\Screens');
  assert.ok(calls().some((x) => x[0] === 'loadAllShots'));
});

test('setShotsFolder names the one screenshot that could not move', async () => {
  const { c, calls } = shotsFolderContext({ path: 'D:\\Screens', custom: true, moved: 0, left: 1, old: 'C:\\Pictures\\RecompLauncher' });
  await c.setShotsFolder('D:\\Screens');
  assert.deepEqual(calls()[2], ['toast', "1 screenshot couldn't be moved. It's still in C:\\Pictures\\RecompLauncher.", true]);
});

test('every new screenshot folder text is in every language', () => {
  const texts = [
    '1 screenshot moved there. New ones go there too.',
    '{n} screenshots moved there. New ones go there too.',
    "1 screenshot couldn't be moved. It's still in {folder}.",
    "{n} screenshots couldn't be moved. They're still in {folder}.",
    'Change Folder',
    'Choose a folder for your screenshots',
    "F12, or View + RB on a controller, while you play. They're kept in {folder}.",
    'New screenshots go there from now on.',
    'Save screenshots in the usual folder again',
    'Screenshots Folder',
    'Screenshots are saved in the usual folder again.',
    'Screenshots you take while playing go here.',
    'That folder holds other things too. Make a folder just for screenshots in it, like Screenshots, and pick that.',
    "That's where your games are. Pick or make a folder just for screenshots somewhere else.",
    'Where screenshots you take while playing (F12 or View + RB) are saved.',
  ];
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json' && x !== 'fr-CA.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of texts) assert.ok(d[s], `${f}: ${s}`);
  }
});
