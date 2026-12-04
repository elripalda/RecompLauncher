const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
// The file browser's icons and fbIcon, as the file has them (some icons are added after the table).
const icons = app.match(/^const FB_ICONS = [^]*?^const fbIcon = .*;$/m)[0];
// Settings' folder lists (pathGroup and what it draws with), as the file has them.
const lists = app.match(/^const plSvg = [^]*?^function pathGroup\([^]*?^}/m)[0];

// Settings > Games and folders, drawn from the real file, with the real refresh icon.
function libraryPage() {
  const c = vm.createContext({
    S: {
      os: 'windows', settings: { library_dir: 'C:\\Recomp Library', rom_dirs: ['D:\\ROMs'] }, libs: [], library: {}, owned: {}, roms: [],
      ids: { usage: 'usage-id', stats: 'stats-id' }, setTab: 'library', view: 'settings',
    },
    t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String, MI: {},
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    LANGS: [['en', 'English']], systemLang: () => 'en',
    SET_SECTIONS: [['library', 'Games and folders']], SET_ICONS: {}, DL_LIMITS: [0],
    okMark: () => '', portableRow: () => '', geRow: () => '', networkGroup: () => '', selfUpdatesGroup: () => '',
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s) => s,
    homePinned: () => false, ownedGames: () => [], bgMode: () => '', langName: () => 'English',
    svg: () => '', hints: () => '', HEART: '', setClock: () => {},
    autoInstall: () => false, autoUpdateAll: () => false,
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), fmtB: String, folderCounts: () => '', sharedLibraryNote: () => '', INFO_I: '', dlssGroup: () => '', steamSyncGroup: () => '',
  });
  c.window = c;
  c.clockRow = () => ''; c.hideNameItem = () => ''; c.graphicsItem = () => ''; c.monitorPicked = () => ''; c.monitorName = () => ''; c.launchboxRow = () => '';
  vm.runInContext(`${icons}\n${lists}\n${fn(app, 'pageSettings')}`, c);
  return c.pageSettings();
}

test('Look again is a refresh icon that still says what it does', () => {
  const html = libraryPage();
  const button = html.match(/<button[^>]*data-act="rom-scan"[^>]*>([^]*?)<\/button>/);
  assert.ok(button, 'the button is there');
  assert.match(button[0], /class="btn sm icon"/);
  assert.match(button[0], /aria-label="Look again" title="Look again"/);
  assert.match(button[1], /^<svg[^]*M20 11a8 8 0 1 0-2\.3 5\.7M20 4v7h-7[^]*<\/svg>$/);
});
