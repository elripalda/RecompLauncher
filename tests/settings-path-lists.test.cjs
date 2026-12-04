const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/app.css'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
// Settings' folder lists (pathGroup and what it draws with), as the file has them.
const lists = app.match(/^const plSvg = [^]*?^function pathGroup\([^]*?^}/m)[0];

// Settings > Games and folders, drawn from the real file.
function libraryPage(settings, libs = []) {
  const c = vm.createContext({
    S: {
      os: 'windows', settings, libs, library: {}, owned: {}, roms: [],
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
    tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), fmtB: String, folderCounts: () => '', sharedLibraryNote: () => '', fbIcon: () => '', INFO_I: '', dlssGroup: () => '', steamSyncGroup: () => '',
  });
  c.window = c;
  c.clockRow = () => ''; c.hideNameItem = () => ''; c.graphicsItem = () => ''; c.monitorPicked = () => ''; c.monitorName = () => ''; c.launchboxRow = () => '';
  vm.runInContext(`${lists}\n${fn(app, 'pageSettings')}`, c);
  return c.pageSettings();
}
// The section for a list, by its heading.
const section = (html, title) => html.match(new RegExp(`<section class="set-group pl">(?:(?!</section>)[^])*?<h3>${title}</h3>[^]*?</section>`))[0];
const libs = [{ path: 'C:\\Games', default: true, games: 2 }, { path: 'D:\\More Games', games: 1 }];

test('both folder lists are drawn the same way, with the way to add one as the list\'s last row', () => {
  const html = libraryPage({ library_dir: 'C:\\Games', rom_dirs: ['E:\\ROMs'] }, libs);
  const lib = section(html, 'Recomp Library');
  const roms = section(html, 'Where do you keep your ROMs\\?');
  for (const [s, add] of [[lib, 'lib-add'], [roms, 'rom-add']]) {
    assert.match(s, /<p class="pl-note">/);
    // The add row comes after the last folder, inside the same card.
    assert.match(s, new RegExp(`<div class="pl-row">[^]*<div class="pl-addrow"><button type="button" class="btn sm pl-dash" data-act="${add}">`));
  }
  assert.match(roms, /<div class="pl-addrow">[^]*data-act="rom-emus"/);
  // Look again stays by the heading.
  assert.match(roms, /<div class="set-gh"><h3>[^<]*<\/h3><span class="acts"><button[^>]*data-act="rom-scan"/);
});

test('a folder\'s actions are icon buttons named for screen readers, for that folder', () => {
  const html = libraryPage({ library_dir: 'C:\\Games', rom_dirs: ['E:\\ROMs'] }, libs);
  assert.match(html, /class="btn sm icon" data-act="folder" data-path="D:\\More Games" aria-label="Open" title="Open"/);
  assert.match(html, /class="btn sm icon" data-act="lib-default" data-path="D:\\More Games" aria-label="Make default"/);
  assert.match(html, /class="btn sm icon danger" data-act="lib-remove" data-path="D:\\More Games" data-n="1" aria-label="Remove"/);
  assert.match(html, /class="btn sm icon danger" data-act="rom-remove" data-path="E:\\ROMs" aria-label="Remove"/);
});

test('the default library is marked and can\'t be removed or made default again', () => {
  const html = libraryPage({ library_dir: 'C:\\Games', rom_dirs: [] }, libs);
  const row = html.match(/<div class="pl-row">(?:(?!<div class="pl-row">)[^])*?C:\\Games<\/b>[^]*?<\/div><\/div>/)[0];
  assert.match(row, /<span class="tag pl-def">Default<\/span>/);
  assert.doesNotMatch(row, /lib-default|lib-remove/);
});

test('with no ROM folders the list says so and still offers to add one', () => {
  const roms = section(libraryPage({ library_dir: 'C:\\Games', rom_dirs: [] }, libs), 'Where do you keep your ROMs\\?');
  assert.match(roms, /<p class="pl-empty">No folders yet\.<\/p><div class="pl-addrow">/);
  assert.doesNotMatch(roms, /pl-row/);
});

test('a row\'s buttons show on hover or focus, and always with touch, a controller and in Big Picture', () => {
  // Hidden, they can't be clicked: a tap on an empty-looking spot never removes a folder.
  assert.match(css, /\.pl-row \.acts\{opacity:0;pointer-events:none;/);
  assert.match(css, /\.pl-row:hover \.acts,\.pl-row:focus-within \.acts\{opacity:1;pointer-events:auto\}/);
  // Any touch screen, a touch laptop's too (its main pointer can hover).
  assert.match(css, /@media \(hover:none\),\(any-pointer:coarse\)\{\.pl-row \.acts\{opacity:1;pointer-events:auto\}\}/);
  assert.match(css, /body\.pad-nav \.pl-row \.acts,body\.tv-on \.pl-row \.acts\{opacity:1;pointer-events:auto\}/);
});

test('Create Console Folders sits in the card under the ROM list, and the folder names button by Look again', () => {
  const roms = section(libraryPage({ library_dir: 'C:\\Games', rom_dirs: ['E:\\ROMs'] }, libs), 'Where do you keep your ROMs\\?');
  assert.match(roms, /data-act="rom-scan"[^>]*>[^]*?<\/button><button type="button" class="btn sm icon" data-act="rom-names" aria-label="Console Folder Names"/);
  // The card under the list: the console folders row first, then Add Found Games to the Library.
  const more = roms.match(/<div class="card"><div class="set-row">[^]*<\/div><\/section>$/)[0];
  assert.match(more, /<b>Create Console Folders<\/b>[^]*data-act="rom-make">Create\|folders<\/button>[^]*Add Found Games to the Library/);
  assert.doesNotMatch(roms.slice(0, roms.indexOf(more)), /rom-make/);
});
