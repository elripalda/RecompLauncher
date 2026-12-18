const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Mods stay removable when a game's recomplauncher.json no longer names the store they came from.
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js');
const modStore = app.match(/^function modStore\([^]*?^}/m)[0];
const modsTab = app.match(/^function modsTab\([^]*?^}/m)[0];
const pageMods = tv.match(/^  function pageMods\([^]*?^  }/m)[0];
const GB = { full: 'gb:7', name: 'HD Pack', version: '1' };
const TS = { full: 'A-Cool', name: 'Cool', version: '2' };
const state = (mods) => ({ library: { g: { id: 'g' } }, mods: { g: mods }, modSrc: {}, modList: { g: { list: [] } } });

// The desktop tab and the Big Picture page, with the store lists as a word each.
function desktop(mods) {
  const names = ['S', 'modBusy', 'modProg', 't', 'tf', 'esc', 'tsCard', 'gbCard'];
  const run = new Function(...names, `${modStore}; ${modsTab}; return modsTab({ id: 'g' });`);
  return run(state(mods), {}, {}, String, String, String, () => '[thunderstore]', () => '[gamebanana]');
}
function bigPicture(mods) {
  const stubs = { S: state(mods), modBusy: {}, modProg: {}, t: String, tf: String, esc: String, byId: () => ({ id: 'g', name: 'G' }), loadMods() {}, loadModList() {}, gbLoad() {}, gbState: () => ({ mods: [], tried: true }), backdrop: () => '', gameBar: () => '', region: String, pageHead: () => '', hints: () => '', media: String, fmtN: String };
  return new Function(...Object.keys(stubs), `${modStore}; ${pageMods}; return pageMods('g');`)(...Object.values(stubs));
}
const none = { community: '', gamebanana: 0 };

test('desktop: with no store, the installed mod can be removed and no list is asked for', () => {
  const html = desktop({ ...none, installed: [GB] });
  assert.match(html, /data-act="mod-remove" data-id="g" data-full="gb:7"/);
  assert.doesNotMatch(html, /\[thunderstore\]|\[gamebanana\]/);
});

test('desktop: a game with a store lists it', () => {
  assert.match(desktop({ ...none, gamebanana: 5, installed: [] }), /\[gamebanana\]/);
  assert.match(desktop({ ...none, community: 'x', installed: [] }), /\[thunderstore\]/);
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
