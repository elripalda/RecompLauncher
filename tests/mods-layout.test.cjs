const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// A GameBanana mod whose files don't start with a name the game's mods.starts_with gives: the core
// says MOD_LAYOUT, and the window names the game the way the player sees it. The real gbInstallFile
// from app.js runs against small stand-ins.
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);

async function installRefused(error) {
  const did = { toasts: [], failed: [] };
  const stubs = {
    S: { modUpd: {}, library: { g: { name: 'Game Folder Name' } } }, modBusy: {}, modProg: {}, gbFile: {}, modWork: {}, window: {},
    N_: (s) => s, tf, render() {}, loadMods: async () => {}, loadModUpdates: async () => {},
    byId: () => ({ name: 'DiRT 3' }),
    gbFileOf: async (id, modId, fileId) => ({ d: { id: modId, name: 'SLASH DRIVE' }, file: { id: fileId } }),
    gbInstall: async () => { throw new Error(error); },
    toast: (s, bad) => did.toasts.push([s, !!bad]),
    storeFail: (store, e) => did.failed.push(String(e && e.message ? e.message : e)),
  };
  const src = `${line('modWorkStart')}; ${line('modWorkEnd')}; ${line('MOD_LAYOUT')}; ${fn('gbInstallFile')}; return gbInstallFile;`;
  const run = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  await run('g', { id: 243076, name: 'SLASH DRIVE' }, 1, async () => null);
  return did;
}

test('a mod laid out the wrong way names the game as the player sees it', async () => {
  const did = await installRefused('MOD_LAYOUT|');
  assert.deepEqual(did.toasts, [["This mod's files aren't laid out the way DiRT 3 reads them. Tell the mod's author or the game's developer.", true]]);
  assert.deepEqual(did.failed, []);
});

test('any other refusal is shown as before', async () => {
  const did = await installRefused("This mod's download has no files in it.");
  assert.deepEqual(did.failed, ["This mod's download has no files in it."]);
  assert.deepEqual(did.toasts, []);
});

test('a mod page that can\'t be read again says so, and the mods are read again so the row stops looking busy', async () => {
  const did = { failed: [], reloads: 0 };
  const stubs = {
    S: { modUpd: {}, library: {} }, modBusy: {}, modProg: {}, gbFile: {}, modWork: {}, window: {},
    N_: (s) => s, tf, render() {}, loadMods: async () => { did.reloads++; }, loadModUpdates: async () => {}, byId: () => null,
    gbFileOf: async () => { throw new Error('STORE|time'); },
    gbInstall: async () => { throw new Error('not reached'); },
    toast() {},
    storeFail: (store, e) => did.failed.push(String(e.message)),
  };
  const src = `${line('modWorkStart')}; ${line('modWorkEnd')}; ${line('MOD_LAYOUT')}; ${fn('gbInstallFile')}; return gbInstallFile;`;
  const run = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  await run('g', { id: 7, name: 'Hats' }, 1, async () => null, () => 'updated');
  assert.deepEqual(did.failed, ['STORE|time']);
  assert.equal(did.reloads, 1);
});

// gbInstallFile with the mod's page as `pages` gives it, one for each time it's read, and the core's
// answers to each install. What the core was given, in order.
async function installed(pages, answers) {
  const given = [];
  const stubs = {
    S: { modUpd: {}, library: {} }, modBusy: {}, modProg: {}, gbFile: {}, modWork: {}, window: {},
    N_: (s) => s, tf, render() {}, loadMods: async () => {}, loadModUpdates: async () => {}, byId: () => null,
    gbFileOf: async (id, modId) => ({ d: { id: modId, name: 'Hats' }, file: pages.shift() }),
    gbInstall: async (id, d, file, variant) => { given.push([file, variant]); const a = answers.shift(); if (a) throw new Error(a); return { name: d.name }; },
    toast() {}, storeFail() {},
  };
  const src = `${line('modWorkStart')}; ${line('modWorkEnd')}; ${line('MOD_LAYOUT')}; ${fn('gbInstallFile')}; return gbInstallFile;`;
  const run = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  // The mod's window was opened while the file could still be installed.
  await run('g', { id: 7, name: 'Hats', files: [{ id: 1, ok: true }] }, 1, async () => 'Red');
  return given;
}

test('a file GameBanana took down while the mod\'s window was open goes to the core as it is now', async () => {
  const now = { id: 1, ok: false, why: 'Its scan found something.' };
  assert.deepEqual(await installed([now], ['Its scan found something.']), [[now, null]]);
});

test('the file is read again after the player picks a version', async () => {
  const before = { id: 1, ok: true }, after = { id: 1, ok: false };
  assert.deepEqual(await installed([before, after], ['variants:["Red","Blue"]', 'no']), [[before, null], [after, 'Red']]);
});
