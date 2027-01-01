// Big Picture's Other versions next to the desktop's Updates tab: the same releases, the same names
// for them, and the same ones that can be installed. The real code runs here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const rel = (tag_name, more = {}) => ({ tag_name, name: tag_name, prerelease: false, draft: false, ...more });
const nightly = (n) => rel(`nightly-${n}`, { prerelease: true });

// Big Picture with v1.0 of the game installed. `info`: what update_info says of its releases.
function bigPicture({ list, error = '', info = {}, S = {}, tag = 'v1.0', store = '' }) {
  const did = [], sheets = [];
  const c = vm.createContext({
    TV: { on: true, view: 'game', arg: 'g' },
    S: { os: 'windows', library: { g: { id: 'g', tag, repo: 'x/g' } }, jobs: {}, updates: {}, running: new Set(), updInfo: {}, settings: { ui: {} }, ...S },
    t: (s) => s, date: () => '', parentId: (id) => id.split('--')[0], updateIdOf: (id) => id.split('--')[0], libAppOf: () => ({ id: 'g', repo: 'x/g', tag: store }), relsFor: () => ({ list, error }), viaPx: () => false,
    scanTag: () => '', haveFile: () => ({}), nextFile: () => ({}), toast: (s) => did.push(s), showTab() {},
    invoke: async () => ({ offered: null, checked: null, builds: list.map((x) => x.tag_name), ...info }),
    saveUi: async (patch) => { Object.assign(c.S.settings.ui, patch); },
    sheet: (title, items) => { assert.equal(title, 'Other versions'); sheets.push(items); },
    updateGame: (id) => did.push(['update', id]), startInstall: (id, dir, v) => did.push(['install', id, v]),
  });
  vm.runInContext([
    ...['askUpdInfo', 'relOffer', 'storeTag', 'latestRel', 'stableOnly', 'setStableOnly', 'relChipsNeeded', 'relPickOn', 'shownRels'].map(fn), ...['relKey', 'relBusy', 'updateOf'].map(line),
    tv.match(/^  async function versionsSheet\([^]*?^  }/m)[0],
  ].join('\n'), c);
  const open = async (id = 'g') => { await c.versionsSheet(id); return sheets.at(-1); };
  return { S: c.S, TV: c.TV, did, sheets, open };
}
const names = (items) => items.map((x) => x.label);

test('the last stable release is there after ten nightlies', async () => {
  const list = [...Array.from({ length: 12 }, (_, i) => nightly(50 - i)), rel('v1.0'), rel('v0.9')];
  const items = await bigPicture({ list, tag: 'nightly-50' }).open();
  assert.ok(names(items).includes('v1.0'));
});

test('a game whose releases can\'t be installed says why instead of listing them', async () => {
  const bp = bigPicture({ list: [rel('v1.0'), rel('v0.9')], info: { refused: 'Not listed.' } });
  await bp.open();
  assert.deepEqual([bp.sheets, bp.did], [[], ['Not listed.']]);
});

// The player goes somewhere else while the list is still being read.
for (const [where, to] of [['another page', { view: 'home', arg: null }], ['another game', { arg: 'other' }], ['the desktop', { on: false }]]) {
  test(`the list stays away once the player went to ${where}`, async () => {
    const bp = bigPicture({ list: [rel('v1.0'), rel('v0.9')] });
    const opening = bp.open();
    Object.assign(bp.TV, to);
    await opening;
    assert.deepEqual([bp.sheets, bp.did], [[], []]);
  });

  test(`so does what went wrong, once the player went to ${where}`, async () => {
    const bp = bigPicture({ list: [], error: 'No answer' });
    const opening = bp.open();
    Object.assign(bp.TV, to);
    await opening;
    assert.deepEqual(bp.did, []);
  });
}

for (const view of ['home', 'library']) {
  test(`the list opens on ${view} when it's asked for there`, async () => {
    const bp = bigPicture({ list: [rel('v1.0'), rel('v0.9')] });
    Object.assign(bp.TV, { view, arg: null });
    assert.deepEqual(names(await bp.open()), ['v1.0', 'v0.9']);
  });
}

test('a list that didn\'t come says why', async () => {
  const bp = bigPicture({ list: [], error: 'No answer' });
  await bp.open();
  assert.deepEqual(bp.did, ['No answer']);
});

test('a pre-release says so', async () => {
  const items = await bigPicture({ list: [nightly(2), rel('v1.0')] }).open();
  assert.match(items.find((x) => x.label === 'nightly-2').sub, /Pre-release/);
});

test('Stable Only leaves the nightlies out, and can be switched there', async () => {
  const bp = bigPicture({ list: [nightly(2), rel('v1.0')] });
  await (await bp.open())[0].run();
  assert.deepEqual(names(await bp.open()), ['All Versions', 'v1.0']);
});

test('the latest version is the one the store let out, and a newer one is still being checked', async () => {
  const items = await bigPicture({ list: [rel('v1.2'), rel('v1.1'), rel('v1.0')], store: 'v1.1', info: { offered: 'v1.1', checked: 'v1.1' } }).open();
  assert.deepEqual(items.map((x) => x.sub), ['Still being checked', 'Latest version', 'Installed']);
});

test('a release with no build for this PC isn\'t offered', async () => {
  const items = await bigPicture({ list: [rel('v1.1'), rel('v1.0'), rel('v0.9')], info: { builds: ['v1.0', 'v0.9'] } }).open();
  assert.deepEqual(names(items), ['v1.0', 'v0.9']);
});

test('while the game downloads another release can\'t be picked, and it says why', async () => {
  const bp = bigPicture({ list: [rel('v1.0'), rel('v0.9')] });
  const items = await bp.open();
  bp.S.jobs.g = { id: 'g' };
  items[1].run();
  assert.equal(await bp.open(), items, 'no new sheet');
  const why = 'Close the game and wait for its downloads first.';
  assert.deepEqual(bp.did, [why, why]);
});

test('an older release installs by its name, and the update on offer goes as an update', async () => {
  const bp = bigPicture({ list: [rel('v1.1'), rel('v1.0'), rel('v0.9')], S: { updates: { g: 'v1.1' } }, info: { offered: 'v1.1' } });
  const items = await bp.open();
  items[0].run();
  items[2].run();
  assert.deepEqual(bp.did, [['update', 'g'], ['install', 'g', 'v0.9']]);
});

test('a row still installs the release it names when a newer update came in meanwhile', async () => {
  const bp = bigPicture({ list: [rel('v1.1'), rel('v1.0')], S: { updates: { g: 'v1.1' } }, info: { offered: 'v1.1' } });
  const items = await bp.open();
  bp.S.updates.g = 'v1.2';
  items[0].run();
  assert.deepEqual(bp.did, [['install', 'g', 'v1.1']]);
});

test('a release with no build stays out when a newer list comes in while the first is asked about', async () => {
  const bp = bigPicture({ list: [rel('v1.1'), rel('v1.0'), rel('v0.9')], info: { builds: ['v1.0', 'v0.9'] } });
  const opening = bp.open();
  // The sheet waits for the list first, then asks.
  await null;
  await null;
  bp.S.updInfo = {};
  assert.deepEqual(names(await opening), ['v1.0', 'v0.9']);
});

test('while one game of a pack runs the others can\'t pick a release', async () => {
  const pack = { id: 'pack', tag: 'v1.0', repo: 'x/g' };
  // As the core tells it: the pack and the game that was started.
  const S = { library: { pack, 'pack--b': { ...pack, id: 'pack--b' } }, running: new Set(['pack', 'pack--a']) };
  const bp = bigPicture({ list: [rel('v1.0'), rel('v0.9')], S });
  await bp.open('pack--b');
  assert.deepEqual([bp.sheets, bp.did], [[], ['Close the game and wait for its downloads first.']]);
});

test('one game of a pack shows the pack\'s version as installed, and offers the pack\'s update', async () => {
  const pack = { id: 'pack', tag: 'v1.0', repo: 'x/g' };
  const S = { library: { pack, 'pack--a': { ...pack, id: 'pack--a' } }, updates: { pack: 'v1.1' } };
  const bp = bigPicture({ list: [rel('v1.1'), rel('v1.0')], S, info: { offered: 'v1.1' } });
  const items = await bp.open('pack--a');
  assert.equal(items[1].sub, 'Installed');
  items[0].run();
  assert.deepEqual(bp.did, [['update', 'pack--a']]);
});
