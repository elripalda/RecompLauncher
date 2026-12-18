// PC Discovery on the phone: with the switch on, the PC list is joined to the window's catalog,
// marked pc_only, so the Catalog's PC choice, search and a game's page can show the recomps that
// play on a computer. A game the phone has shows once, as its phone version, and a PC game's
// versions once, as the website's pick. Switched off, the catalog is as it was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const body = phone.match(/^ {2}function pcMix\(\) \{[\s\S]*?^ {2}\}$/m)[0];

function mixer() {
  const env = { S: { cat: null }, on: true, PCX: { data: null } };
  const byDl = (x, y) => (Number(y.downloads) || 0) - (Number(x.downloads) || 0);
  const run = new Function('env', 'byDl', `const S = env.S, PCX = env.PCX; const pcOn = () => env.on; ${body} return pcMix;`)(env, byDl);
  return { env, run };
}

const phoneCat = () => ({
  apps: [{ id: 'a', systems: ['android'] }, { id: 'b', systems: ['android'] }],
  titles: [{ id: 't1', pc: ['a'] }],
  developers: [{ slug: 'dev-a' }],
  origins: [{ id: 'n64', name: 'Nintendo 64' }],
});
const pcList = () => ({
  apps: [
    { id: 'a', systems: ['windows'] },
    { id: 'a-pc', systems: ['windows'], downloads: 900 },
    { id: 'c1', systems: ['windows'], downloads: 10 },
    { id: 'c2', systems: ['linux'], downloads: 50 },
    { id: 'd', systems: ['windows'] },
    { id: 's', systems: ['windows'], soon: true },
  ],
  titles: [{ id: 't1', pc: ['a', 'a-pc'] }, { id: 't2', pick: 'pc:c1', pc: ['c1', 'c2'] }],
  developers: [{ slug: 'dev-a' }, { slug: 'dev-d' }],
  origins: [{ id: 'n64', name: 'Nintendo 64' }, { id: 'ps3', name: 'PlayStation 3' }],
});

test('the PC list joins the catalog, each game once', () => {
  const { env, run } = mixer();
  env.S.cat = phoneCat();
  env.PCX.data = pcList();
  run();
  const pc = env.S.cat.apps.filter((a) => a.pc_only);
  assert.deepEqual(pc.map((a) => a.id), ['a-pc', 'c1', 'c2', 'd'], 'the phone\'s own and Coming Soon ones are left out');
  assert.equal(env.S.cat.apps.find((a) => a.id === 'a').pc_only, undefined, 'the phone\'s entry is untouched');
  const shown = pc.filter((a) => !a.pc_alt).map((a) => a.id);
  assert.deepEqual(shown, ['c1', 'd'], 'the phone has a version of t1; t2 shows the website\'s pick');
  assert.deepEqual(env.S.cat.developers.map((d) => d.slug), ['dev-a', 'dev-d']);
  assert.deepEqual(env.S.cat.origins.map((o) => o.id), ['n64', 'ps3']);
});

test('joined once, again after a catalog refresh, and taken out when switched off', () => {
  const { env, run } = mixer();
  env.S.cat = phoneCat();
  env.PCX.data = pcList();
  run();
  const n = env.S.cat.apps.length;
  run();
  assert.equal(env.S.cat.apps.length, n, 'nothing added twice');
  env.S.cat = phoneCat();
  run();
  assert.equal(env.S.cat.apps.length, n, 'a new catalog is joined again');
  env.on = false;
  run();
  assert.deepEqual(env.S.cat.apps.map((a) => a.id), ['a', 'b']);
  assert.deepEqual(env.S.cat.origins.map((o) => o.id), ['n64']);
  assert.equal(env.S.cat.pcMix, undefined);
});

test('with no pick, the most downloaded version shows', () => {
  const { env, run } = mixer();
  env.S.cat = phoneCat();
  env.PCX.data = Object.assign(pcList(), { titles: [{ id: 't2', pc: ['c1', 'c2'] }] });
  run();
  assert.deepEqual(env.S.cat.apps.filter((a) => a.pc_only && !a.pc_alt).map((a) => a.id), ['a-pc', 'c2', 'd']);
});

test('a PC game is never offered to install, and says where it plays', () => {
  assert.match(phone, /if \(a\.pc_only\) return `<div class="ph-onpc">/);
  assert.match(phone, /case 'nobuild': return a\.pc_only \?/);
  // The Catalog's choice shows only with the switch on, and its PC side lists only PC games.
  assert.match(phone, /const sys = pcOn\(\) \?/);
  assert.match(phone, /const catPool = \(\) => \(pcView\(\) \? pcPool\(\) : pool\(\)\);/);
  assert.match(phone, /list: visible\(\)\.filter\(\(a\) => a\.pc_only && !a\.pc_alt && !a\.soon\)/);
  // The phone's own lists never take them (pool keeps to what installs here).
  assert.match(phone, /list: oneEach\(visible\(\)\.filter\(\(a\) => forOS\(a\) && !a\.soon\)\)/);
});

test('switched off for now: no switch in Settings, and a phone that had it on shows its own games', () => {
  assert.match(phone, /const PC_DISCOVERY = false;/);
  assert.match(phone, /const pcOn = \(\) => PC_DISCOVERY && /);
  assert.match(phone, /\$\{PC_DISCOVERY \? srow\(t\('PC Discovery'\)/);
});
