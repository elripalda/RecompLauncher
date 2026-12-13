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

function appSettingsLibrary(settings, pictures = 'C:\\Users\\Me\\Pictures\\RecompLauncher') {
  const c = vm.createContext({
    S: {
      os: 'windows', settings, pictures, libs: [{ path: 'C:\\Games', default: true, games: 0 }],
      library: {}, owned: {}, roms: [], ids: { usage: 'u', stats: 's' }, setTab: 'library', view: 'settings',
    },
    t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String, MI: {},
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    LANGS: [['en', 'English']], systemLang: () => 'en',
    SET_SECTIONS: [['library', 'Games and folders']], SET_ICONS: {}, DL_LIMITS: [0],
    okMark: () => '', portableRow: () => '', geRow: () => '', networkGroup: () => '', selfUpdatesGroup: () => '',
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), fmtB: String, folderCounts: () => '',
    sharedLibraryNote: () => '', fbIcon: () => '', INFO_I: '', dlssGroup: () => '', steamSyncGroup: () => '',
    ownedGames: () => [],
  });
  c.window = c;
  c.launchboxRow = () => '';
  vm.runInContext(`${lists}\n${fn(app, 'pageSettings')}`, c);
  return c.pageSettings();
}

function appShotsPage(settings, allShots = []) {
  const c = vm.createContext({
    S: { os: 'windows', settings, allShots, shotsGame: '', library: {} },
    t: (s) => s, esc: String, MI: { shot: '' },
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    uniq: (a) => [...new Set(a)], fmtNum: String, shotList: () => allShots,
    fileSrc: (p) => p, when: () => '',
  });
  vm.runInContext(`${shotsWhereLine}\n${fn(app, 'pageShots')}`, c);
  return c.pageShots();
}

function tvSettingsPage(os, settings, pictures = 'C:\\Users\\Me\\Pictures\\RecompLauncher') {
  const c = vm.createContext({
    sponsAccountOff: () => false,
    S: { os, settings, pictures, libs: [], library: {}, owned: {}, steam: false },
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

test('Settings > Games and folders shows the Screenshots Folder and Reset only when custom', () => {
  const defHtml = appSettingsLibrary({ library_dir: 'C:\\Games', rom_dirs: [] });
  assert.match(defHtml, /<b>Screenshots Folder<\/b>/);
  assert.match(defHtml, /C:\\Users\\Me\\Pictures\\RecompLauncher/);
  assert.match(defHtml, /data-act="shots-root-pick"/);
  assert.doesNotMatch(defHtml, /data-act="shots-root-reset"/);

  const customHtml = appSettingsLibrary({ library_dir: 'C:\\Games', rom_dirs: [], screenshots_dir: 'D:\\Screens' });
  assert.match(customHtml, /D:\\Screens/);
  assert.match(customHtml, /data-act="shots-root-pick"/);
  assert.match(customHtml, /data-act="shots-root-reset"/);
});

test('Screenshots page shows custom folder, Change Folder, and Use Default when set', () => {
  const defHtml = appShotsPage({});
  assert.match(defHtml, /Pictures\\RecompLauncher\./);
  assert.match(defHtml, /data-act="shots-root"/);
  assert.match(defHtml, /data-act="shots-root-pick"/);
  assert.doesNotMatch(defHtml, /data-act="shots-root-reset"/);

  const customHtml = appShotsPage({ screenshots_dir: 'D:\\Screens' });
  assert.match(customHtml, /They're kept in D:\\Screens\./);
  assert.doesNotMatch(customHtml, /Pictures\\RecompLauncher/);
  assert.match(customHtml, /data-act="shots-root-reset"/);
});

test('Big Picture settings shows Screenshots Folder on desktop and hides it on Android', () => {
  const win = tvSettingsPage('windows', { screenshots_dir: 'D:\\Screens' });
  assert.match(win, /data-tvact="shotsdir"/);
  assert.match(win, /D:\\Screens/);

  const android = tvSettingsPage('android', {});
  assert.doesNotMatch(android, /data-tvact="shotsdir"/);
});

test('setShotsFolder updates state, clears caches, and reloads shots', async () => {
  const calls = [];
  let rendered = 0, loaded = 0;
  const c = vm.createContext({
    S: { settings: {}, pictures: 'C:\\Pictures\\RecompLauncher', shots: { g1: ['x.png'] }, allShots: [{ path: 'x.png' }], view: 'shots', arg: null },
    document: { body: { classList: { contains: () => false } } },
    t: (s) => s,
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    invoke: async (cmd, args) => { calls.push([cmd, args]); return { path: 'D:\\Screens', custom: true, moved: 2 }; },
    loadAllShots: async () => { loaded += 1; },
    loadShots: async () => {},
    render: () => { rendered += 1; },
    toast: (msg) => calls.push(['toast', msg]),
    fail: (e) => { throw e; },
    pickFile: async () => 'D:\\Screens',
  });
  c.window = c;
  vm.runInContext(`${fn(app, 'setShotsFolder')}\n${fn(app, 'pickShotsFolder')}`, c);
  await c.pickShotsFolder();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['screenshots_set_root', { path: 'D:\\Screens' }]);
  assert.equal(c.S.settings.screenshots_dir, 'D:\\Screens');
  assert.equal(c.S.pictures, 'D:\\Screens');
  assert.deepEqual(JSON.parse(JSON.stringify(c.S.shots)), {});
  assert.equal(loaded, 1);
  assert.equal(rendered, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), ['toast', '2 screenshots moved there. New ones go there too.']);
});

test('every new screenshot folder text is in every language', () => {
  const texts = [
    '1 screenshot moved there. New ones go there too.',
    '{n} screenshots moved there. New ones go there too.',
    'Change Folder',
    'Choose a folder for your screenshots',
    "F12, or View + RB on a controller, while you play. They're kept in {folder}.",
    'New screenshots go there from now on.',
    'Save screenshots in the usual folder again',
    'Screenshots Folder',
    'Screenshots are saved in the usual folder again.',
    'Screenshots you take while playing go here.',
    'Where screenshots you take while playing (F12 or View + RB) are saved.',
    'Where screenshots you take while playing are saved',
  ];
  const dir = path.join(__dirname, '../ui/i18n');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json' && x !== 'fr-CA.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of texts) assert.ok(d[s], `${f}: ${s}`);
  }
});
