const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('ui/app.js'), tv = read('ui/tv.js'), more = read('ui/more.js'), adopt = read('ui/adopt.js');
const rust = read('src-tauri/src/lib.rs'), catalog = read('src-tauri/src/catalog.rs');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

test('the window opens without waiting long for the scans of the player\'s copies', () => {
  const start = app.slice(app.indexOf('(async function start()'));
  assert.match(start, /const scans = Promise\.all\(\[loadOwned\(\), loadEasy\(true\)\]\);/);
  assert.match(start, /await Promise\.race\(\[scans, new Promise\(\(ok\) => setTimeout\(ok, 400\)\)\]\);/);
  assert.match(start, /if \(!scanned\) scans\.finally\(\(\) => startDraw\(\)\);/);
  assert.doesNotMatch(start, /await Promise\.all\(\[loadOwned\(\), loadEasy\(true\)\]\)/);
  // Each disc image is read once per scan, the list on disk once per change, and the project
  // files once per launch.
  assert.match(rust, /let disc_id = \|p: &Path\| -> Option<String> \{/);
  assert.match(rust, /fn catalog_on_disk\(file: &Path\) -> Value \{/);
  assert.match(catalog, /static ARCHIVED_SEEN:/);
});

test('Big Picture and installs sent from the website ask where the game goes', () => {
  assert.doesNotMatch(tv, /startInstall\(id, S\.settings\.library_dir\)/);
  assert.doesNotMatch(more, /startInstall\(id, S\.settings\.library_dir\)/);
  assert.match(more, /startInstall\(id, S\.library\[id\] \? null : undefined, tag\)/);
  assert.match(fn(app, 'startInstall'), /if \(document\.body\.classList\.contains\('tv-on'\) && window\.tvLocation\) return window\.tvLocation\(id, tag\);\n    return locationModal\(id, tag\);/);
  assert.match(tv, /window\.tvLocation = \(id, tag\) => \{[^]*?saveSettings\(\{ asked_location: true \}\)[^]*?startInstall\(id, dir \|\| S\.settings\.library_dir, tag\)/);
});

test('Pause Updates keeps a game on its version: out of Update, Update All and automatic updates', () => {
  const run = new Function('S', 't', 'tf', `const updateIdOf = (id) => id; ${app.match(/^const isHeld = .*$/m)[0]} ${fn(app, 'heldIds')}; ${fn(app, 'holdUpdates')}; ${fn(app, 'holdItem')}; return { holdUpdates, holdItem };`);
  const S = { settings: { ui: { hold_updates: ['hopper'] } }, updates: { hopper: 'v2', skyracer: 'v5' }, library: { hopper: { name: 'Hopper' }, skyracer: { name: 'SkyRacer' }, mine: { local: true } } };
  const { holdUpdates, holdItem } = run(S, (x) => x, (x) => x);
  holdUpdates();
  assert.deepEqual(S.updates, { skyracer: 'v5' });
  assert.deepEqual(S.held, { hopper: 'v2' });
  assert.equal(holdItem('hopper')[0].check, true);
  assert.equal(holdItem('skyracer')[0].check, false);
  assert.deepEqual(holdItem('mine'), [], 'a local build has no updates to pause');
  // It's applied as updates come in, so automatic updates and Update All never see it.
  const check = fn(app, 'checkUpdates');
  assert.ok(check.indexOf('holdUpdates();') < check.indexOf('const auto = '));
  assert.match(fn(app, 'manageUpdateRows'), /aria-checked="\$\{held\}"[^\n]*data-act="hold-up"/);
  assert.match(app, /case 'hold-up': return toggleHold\(id\);/);
  assert.match(fn(app, 'heldNote'), /gp-note held[^]*data-act="hold-up"/);
  assert.match(tv, /window\.toggleHold\(id\)/);
});

test('moving a game where its files already are offers to use them', () => {
  assert.match(rust, /if holds_same_game\(&g, &dest\) \{\n\s+if use_there != Some\(true\) \{\n\s+return Err\(Error::Msg\(format!\("SAME_THERE\|\{\}", dest\.display\(\)\)\)\);/);
  const move = fn(app, 'moveGame');
  assert.match(move, /\/\^SAME_THERE\\\|\(\.\*\)\$\/s/);
  assert.match(move, /invoke\('move_game', \{ id, to, useThere: true \}\)/);
  assert.match(fn(app, 'moveModal'), /await moveGame\(id, to\)/);
  assert.match(adopt, /await moveGame\(f\.id, S\.settings\.library_dir\)/);
});

test('Free Up Space: on the Your Copy card when the game plays without the copy, and to the bin', () => {
  const row = new Function('S', 't', 'tf', 'esc', 'fmtB', `const binName = () => S.os === 'windows' ? t('Recycle Bin') : t('Trash'); ${fn(app, 'spareRow')}; return spareRow;`);
  const S = { os: 'windows' };
  const spareRow = row(S, (x) => x, (x, o) => x.replace(/\{(\w+)\}/g, (_, k) => o[k]), (x) => x, (n) => `${n} B`);
  assert.equal(spareRow('hopper', { spare: null }), '');
  const html = spareRow('hopper', { spare: { path: 'D:/Hopper.iso', size: 9, why: 'built' } });
  assert.match(html, /data-act="free-space" data-id="hopper"/);
  assert.match(html, /Recycle Bin frees 9 B/);
  assert.match(rust, /fn spare_copy\(g: &Installed, p: &profile::Profile, others: &\[Installed\]\) -> Option<SpareCopy>/);
  // Only when a new release builds it again without them: a step that keeps what it needs, built
  // on the release installed, or a disc image unpacked into the game's folder.
  assert.match(rust, /keeps && g\.set_up == g\.tag && p\.build_done\(&g\.path\) == Some\(true\)/);
  assert.match(rust, /g\.unpacked_from\.iter\(\)/);
  assert.match(read('src-tauri/src/files.rs'), /FOF_WANTNUKEWARNING/);
});

// The question Free Up Space asks, for a game whose setup step does or doesn't keep what it needs.
async function freeUpSpaceAsks(kept, more) {
  let said = '';
  const make = new Function('S', 'ask', 't', 'tf', 'esc', `const binName = () => 'Trash'; ${fn(app, 'freeUpSpace')}; return freeUpSpace;`);
  const S = { setup: { g: { kept, spare: { path: '/home/me/Game.iso', more } } } };
  const ask = async (_title, html) => { said = html; return null; };
  await make(S, ask, (x) => x, (x, o) => x.replace(/\{(\w+)\}/g, (_, k) => o[k]), (x) => x)('g');
  return said;
}

test('Free Up Space says updates build from what the game kept when its setup step keeps it', async () => {
  const html = await freeUpSpaceAsks(true);
  assert.match(html, /Updates build it again from what the game kept\. Setting it up again from the start asks for your copy again\./);
  assert.doesNotMatch(html, /or an update that builds it again/);
});

test('Free Up Space names every file that goes, one per line', async () => {
  const html = await freeUpSpaceAsks(true, ['/home/me/Update.pkg', '/home/me/DLC']);
  const named = [...html.matchAll(/<li[^>]*>([^<]*)<\/li>/g)].map((m) => m[1]);
  assert.deepEqual(named, ['/home/me/Game.iso', '/home/me/Update.pkg', '/home/me/DLC']);
  assert.match(html, /These files go to the Trash\. You can put them back from there\./);
});

test('Free Up Space names a copy that goes alone in its sentence', async () => {
  const html = await freeUpSpaceAsks(true);
  assert.match(html, /\/home\/me\/Game\.iso goes to the Trash\. You can put it back from there\./);
  assert.doesNotMatch(html, /<li/);
});

test('Free Up Space says an update asks for the copy again when nothing was kept', async () => {
  const html = await freeUpSpaceAsks(false);
  assert.match(html, /Setting the game up again, or an update that builds it again, asks for your copy again\./);
});

test('there is no Move Build: the build is the launcher\'s own, in the folder the manifest names', () => {
  assert.doesNotMatch(app, /move-build|moveBuild|move_build/);
  assert.doesNotMatch(rust, /fn move_build|build_at/);
});

test('a setup step that stops says what it said', () => {
  assert.match(rust, /format!\("Its setup step stopped with code \{code\}\."\);/);
  assert.match(rust, /format!\("\{head\}\\n\{said\}"\)/);
  assert.match(read('src-tauri/src/nup.rs'), /fn wrong_folder\(dir: &Path\) -> String/);
  assert.match(rust, /fn say_why_it_stopped\(\)/);
});
