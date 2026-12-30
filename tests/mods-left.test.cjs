const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Mods stay removable when a game's recomplauncher.json no longer names the store they came from.
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (re) => app.match(re)[0];
const shared = ['modStore', 'modStoreChoices', 'modsInOrder', 'modLine', 'modBusyWord', 'modsBlocked', 'modsBusyHere'].map((n) => fn(app, n)).concat(line(/^const modNewer = .*$/m), line(/^const MOD_STORE_PLUGIN = .*$/m)).join('\n');
const desktopSrc = [shared, ...['modTab', 'modsTab', 'modsYours', 'modsBrowse'].map((n) => fn(app, n)), line(/^const modIcon = .*$/m), line(/^const modPic = .*$/m)].join('\n');
const pageMods = fn(tv, 'pageMods', '  ');
const GB = { full: 'gb:7', name: 'HD Pack', version: '1' };
const TS = { full: 'A-Cool', name: 'Cool', version: '2' };
const state = (mods) => ({ library: { g: { id: 'g' } }, mods: { g: mods }, modSrc: {}, modTab: {}, modList: { g: { list: [] } }, modUpd: {}, running: new Set(), jobs: {}, setupJobs: {}, uninstalling: new Set() });
const MI = { file: '', bin: '' };
// Both store plugins on.
const plugs = { storePlugin: () => true, storeName: String, storesUnchecked: () => [] };

// The desktop tab and the Big Picture page, with the store lists as a word each.
function desktop(mods, more = {}) {
  const stubs = { S: state(mods), parentId: String, modWork: {}, modBusy: {}, modProg: {}, t: String, tf: String, esc: String, media: String, modMedia: String, MI, tsList: () => '[thunderstore]', gbList: () => '[gamebanana]', modsAutoRow: () => '', ...plugs, modsUnchecked: () => '', ...more };
  return new Function(...Object.keys(stubs), `${desktopSrc}; return modsTab({ id: 'g' });`)(...Object.values(stubs));
}
function bigPicture(mods, more = {}) {
  const stubs = { S: state(mods), parentId: String, MI, modWork: {}, modBusy: {}, modProg: {}, t: String, tf: String, esc: String, byId: () => ({ id: 'g', name: 'G' }), loadMods() {}, loadModList() {}, gbLoad() {}, gbState: () => ({ sort: 'popular', q: '', mods: [], tried: true }), backdrop: () => '', gameBar: () => '', region: String, pageHead: () => '', hints: () => '', media: String, modMedia: String, fmtN: String, tvModsAutoRow: () => '', ...plugs, ...more };
  return new Function(...Object.keys(stubs), `${shared}; ${pageMods}; return pageMods('g');`)(...Object.values(stubs));
}
const none = { community: '', gamebanana: 0 };

test('desktop: with no store, the installed mod can be removed and no list is asked for', () => {
  const html = desktop({ ...none, installed: [GB] });
  assert.match(html, /data-act="mod-remove" data-id="g" data-full="gb:7"/);
  assert.doesNotMatch(html, /\[thunderstore\]|\[gamebanana\]/);
});

test('desktop: a game with a store and no mods opens on its list', () => {
  assert.match(desktop({ ...none, gamebanana: 5, installed: [] }), /\[gamebanana\]/);
  assert.match(desktop({ ...none, community: 'x', installed: [] }), /\[thunderstore\]/);
});

test('desktop: a game with mods installed opens on them', () => {
  const html = desktop({ ...none, gamebanana: 5, installed: [GB] });
  assert.match(html, /data-act="mod-remove" data-id="g" data-full="gb:7"/);
  assert.doesNotMatch(html, /\[gamebanana\]/);
});

test('Big Picture: with no store, mods of both kinds can come out', () => {
  const html = bigPicture({ ...none, installed: [GB, TS] });
  assert.match(html, /data-gbmod="7"/);
  assert.match(html, /data-mod="A-Cool"/);
  assert.doesNotMatch(html, /Most popular/);
});

test('Big Picture: a mod from the store the game left shows beside the new store', () => {
  const html = bigPicture({ ...none, gamebanana: 5, installed: [TS] });
  assert.match(html, /data-mod="A-Cool"/);
  assert.match(html, /Most popular/);
});

test('Big Picture: the page says so once the last mod is out', () => {
  assert.match(bigPicture(null), /This game doesn't take mods from the launcher\./);
});

test('a mod keeps its name as the store wrote it, out of Title Case', () => {
  assert.match(desktop({ ...none, installed: [GB] }), /<b data-raw>HD Pack<\/b>/);
  assert.match(bigPicture({ ...none, installed: [TS] }), /<span data-raw>Cool<\/span>/);
});

test('Big Picture: a file added by hand can be reached with a controller', () => {
  assert.match(bigPicture({ ...none, installed: [], others: ['tweak.nrm'] }), /class="tv-item tv-static" data-f data-key="mh:tweak.nrm"/);
});

// A store's picture is asked for with ?stay, so the core follows no redirect for it (lib.rs, rlimg).
const modMedia = (convert) => new Function('T', 'S', 'fileSrc', `${line(/^const webUrl = .*$/m)} ${line(/^const media = .*$/m)} ${line(/^const modMedia = .*$/m)} return modMedia;`)({ core: { convertFileSrc: convert } }, { site: 'https://site' }, String);

test('a mod\'s picture is asked for from its own address only', () => {
  const at = modMedia((u, scheme) => `${scheme}://localhost/${encodeURIComponent(u)}`);
  assert.equal(at('https://cdn.example.com/a.png'), 'rlimg://localhost/https%3A%2F%2Fcdn.example.com%2Fa.png?stay');
});

test('a mod with no picture asks for none', () => {
  assert.equal(modMedia((u) => u + '!')(''), '');
});

const PIC = { ...TS, icon: 'https://cdn.example.com/a.png' };
const marked = { modMedia: (u) => 'kept:' + u };

test('desktop: a mod\'s row draws its picture through modMedia', () => {
  assert.match(desktop({ ...none, installed: [PIC] }, marked), /<img src="kept:https:\/\/cdn\.example\.com\/a\.png"/);
});

test('Big Picture: a mod\'s row draws its picture through modMedia', () => {
  assert.match(bigPicture({ ...none, installed: [PIC] }, marked), /<img src="kept:https:\/\/cdn\.example\.com\/a\.png"/);
});
