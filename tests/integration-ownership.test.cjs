const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
// Everything the Launcher Support box is made of: the issue it opens, where the setup comes from,
// each feature's state, the Ask box and the card itself.
const block = source.match(/^\/\/ The part of recomplauncher\.json that adds each feature[^]*?^function supportCard\([^]*?^}/m)[0];

const INSTALLED = { path: '/games/game', tag: 'v1.0.0', updated_at: 1 };

// The Launcher Support box on Overview, for a catalog entry and the core's answer for it (`core`:
// what game_support gives for it, `installed` or not). `dev` is the
// developer's account, when they have one: { name, verified }.
function render(entry, core = null, dev = null, installed = false, more = {}) {
  const fill = (s, args) => s.replace(/\{(\w+)\}/g, (m, k) => (k in args ? String(args[k]) : m));
  const ctx = vm.createContext({
    S: { library: installed ? { game: { ...INSTALLED, ...more } } : {}, sup: core ? { game: core } : {} },
    invoke: async () => core,
    t: (s) => s, N_: (s) => s, tf: fill, curLocale: () => 'en',
    esc: (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    devOf: () => dev,
    goneLine: () => '',
    devName: (a) => (dev ? dev.name : (a.repo || '').split('/')[0]),
    byDev: (a) => `<span class="bydev">By ${dev ? dev.name : (a.repo || '').split('/')[0]}${dev && dev.verified ? '<svg class="vtick"></svg>' : ''}</span>`,
    isSF: () => false, isLab: () => false, repoHome: (r) => `https://github.com/${r}`, repoIssues: (r) => `https://github.com/${r}/issues`,
    a: { id: 'game', name: 'Example Game', repo: 'studio/game', added: '2026-10-31T17:52:52Z', ...entry },
  });
  vm.runInContext(block, ctx);
  return vm.runInContext('supportCard(a)', ctx);
}

test('a plugin\'s program has the box only when its recomplauncher.json has a problem', () => {
  const by = { added_by: { plugin: 'emu', name: 'Emu' } };
  assert.equal(render({}, null, null, true, by), '');
  assert.match(render({}, { problem: 'It isn\'t valid JSON.' }, null, true, by), /sup-problem/);
});

const rowsOf = (html) => html.split('<div class="sup-row').slice(1).map((r) => r.split('</div>')[0]);
const rowOf = (html, name) => rowsOf(html).find((r) => r.includes(`>${name}</b>`));
const nameOf = (row) => row.match(/<b class="sup-k">([^<]*)<\/b>/)[1];
// The lines of a row's tooltip.
const tipOf = (row) => [...row.match(/class="sup-tip"[^>]*>([^]*)$/)[1].matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]);
const askOf = (html) => html.match(/<div class="sup-ask sup-want"><p>([^<]*)<\/p>/)[1];
const issueOf = (html) => decodeURIComponent(html.match(/body=([^"&]*)/)[1]);
// The core's answer for a project's own file that sets up everything a project can.
const ALL_P = { from: 'release', easy: true, tag: true, ours: [], easy_setup: 'p', opens: 'p', settings: 'p', saves: 'p' };
const FOLDER = { ...ALL_P, from: 'folder' };
// The catalog's labels for a release whose file has every section, as the store counts them.
const ALL_DEV = { sdk: 'release', easy_setup: 'dev', settings: 'dev', saves: 'dev' };

test('the box no longer says who maintains the setup', () => {
  const html = render({ support: { sdk: 'release', easy_setup: 'dev' } });
  assert.doesNotMatch(html, /maintain/i);
});

test("the installed release's own file makes the setup the project's", () => {
  const html = render({}, { from: 'folder', easy: true, tag: true, easy_setup: 'p' }, null, true);
  assert.match(html, /sup-own[^]*From the project/);
  assert.match(rowOf(html, 'Easy Setup'), /sup-p/);
});

test('a feature the core says nobody does is not ticked, whatever the catalog\'s labels say', () => {
  const row = rowOf(render({ support: { sdk: 'release', easy_setup: 'dev', settings: 'launcher' } }, { from: 'release', easy: true, easy_setup: 'p', settings: '' }), 'Game Settings');
  assert.doesNotMatch(row, /mark\.svg/);
  assert.match(row, /sup-no/);
});

test('the project\'s own file with everything in it is Full Support', () => {
  const html = render({ support: ALL_DEV }, ALL_P, { name: 'Dev', verified: true });
  assert.match(html, /sup-full[^]*Full Support/);
  assert.match(rowOf(html, 'Easy Setup'), /sup-p/);
});

// Mario Tennis Fever before install: its release ships a file with every section, so the store
// labels them all the project's, but the catalog carries no copy (the launcher can't read the
// file: config.file is one path, not a list). The core has nothing for it.
test('a release file the catalog has no copy of is not Full Support before install', () => {
  const html = render({ support: ALL_DEV }, null, { name: 'Dev', verified: true });
  assert.doesNotMatch(html, /Full Support<\/span>/);
  assert.doesNotMatch(html, /From the project/);
});

test('a release file the catalog has no copy of ticks none of its features before install', () => {
  const html = render({ support: ALL_DEV }, null, { name: 'Dev', verified: true });
  for (const name of ['Easy Setup', 'Straight to Game', 'Game Settings', 'Cloud Saves']) assert.match(rowOf(html, name), /sup-no/, name);
});

test('a release file the catalog has no copy of is read once installed, and nobody is asked anything', () => {
  // The copy can be missing for a reason other than a broken file, so the developer isn't blamed.
  const html = render({ support: ALL_DEV }, null, { name: 'Dev', verified: true });
  assert.match(html, /In the release, read once it's installed/);
  assert.doesNotMatch(html, /sup-ask/);
});

// Installed: game_support read the release's file and says what's wrong with it.
const PROBLEM = { problem: '"config[0].file" should be a list.' };

test("an installed release file the launcher can't read shows the problem, not Full Support", () => {
  const html = render({ support: ALL_DEV }, PROBLEM, { name: 'Dev', verified: true }, true);
  assert.match(html, /recomplauncher\.json has a problem/);
  assert.match(html, /&quot;config\[0\]\.file&quot; should be a list\./);
  assert.doesNotMatch(html, /Full Support<\/span>/);
});

test("an installed release file the launcher can't read shows no feature", () => {
  const html = render({ support: ALL_DEV }, PROBLEM, { name: 'Dev', verified: true }, true);
  assert.doesNotMatch(html, /sup-row/);
  assert.doesNotMatch(html, /From the project/);
});

test('Tell the Developer opens an issue with the game, its release and the problem', () => {
  const html = render({ name: 'MTF Recomp', support: ALL_DEV }, PROBLEM, { name: 'Dev', verified: true }, true);
  assert.match(html, /Tell the Developer/);
  const issue = issueOf(html);
  assert.match(issue, /recomplauncher\.json` in MTF Recomp v1\.0\.0/);
  assert.match(issue, /The problem: "config\[0\]\.file" should be a list\./);
  assert.match(decodeURIComponent(html.match(/title=([^"&]*)/)[1]), /can't read recomplauncher\.json in v1\.0\.0/);
});

test('an installed release file the launcher reads, with everything in it, is Full Support', () => {
  const html = render({ support: ALL_DEV }, FOLDER, { name: 'Dev', verified: true }, true);
  assert.doesNotMatch(html, /has a problem/);
  assert.match(html, /sup-full[^]*Full Support/);
});

test('Easy Setup is ticked only when the core says Install sets the copy up', () => {
  const html = render({ support: ALL_DEV }, { ...ALL_P, easy: false, tag: false, easy_setup: '' }, { name: 'Dev', verified: true });
  assert.match(rowOf(html, 'Easy Setup'), /sup-no/);
  assert.doesNotMatch(html, /Full Support<\/span>/);
});

test('the box has its four rows in this order', () => {
  const names = rowsOf(render({}, FOLDER, null, true)).map(nameOf);
  assert.deepEqual(names, ['Easy Setup', 'Straight to Game', 'Game Settings', 'Cloud Saves']);
});

test('the count is out of the four rows', () => {
  const html = render({}, { from: 'folder', easy: true, tag: true, easy_setup: 'p', settings: 'p' }, null, true);
  assert.match(html, /2 of 4/);
});

test("the project's line that Play opens the game gets its check mark", () => {
  const row = rowOf(render({}, FOLDER, null, true), 'Straight to Game');
  assert.match(row, /sup-p/);
  assert.deepEqual(tipOf(row), ["Press Play and you're in the game. No other launcher opens first.", 'Set up by the developer.']);
});

test("our profile's line that Play opens the game gets the launcher's logo", () => {
  const row = rowOf(render({}, { from: 'ours', easy: true, easy_setup: 'l', opens: 'l' }), 'Straight to Game');
  assert.match(row, /img\/mark\.svg/);
  assert.equal(tipOf(row)[1], 'Set up by RecompLauncher.');
});

test("Play opening the project's launcher first shows the exclamation mark and says so", () => {
  const row = rowOf(render({}, { ...FOLDER, opens: 'launcher' }, null, true), 'Straight to Game');
  assert.match(row, /<svg class="sup-m sup-w"[^>]*><circle [^>]*fill="currentColor"\/><path /);
  assert.deepEqual(tipOf(row), ["Play opens the project's own launcher first. You start the game from there."]);
});

test('without the line, Straight to Game is not there yet', () => {
  const row = rowOf(render({}, { ...FOLDER, opens: '' }, null, true), 'Straight to Game');
  assert.match(row, /sup-no/);
  assert.equal(tipOf(row)[1], "This game doesn't have it yet.");
});

test("the project's launcher opening first and no line both count as missing", () => {
  for (const opens of ['launcher', '']) {
    const html = render({}, { ...FOLDER, opens }, { name: 'Dev', verified: true }, true);
    assert.doesNotMatch(html, /sup-full/, opens);
    assert.match(html, /3 of 4/, opens);
    assert.match(issueOf(html), /Straight to Game: /, opens);
  }
});

test('a game of a pack goes by its own line, not the one for the whole release', () => {
  const core = { ...FOLDER, opens: 'launcher', opens_games: { one: 'p', two: 'launcher' } };
  const page = (sub) => rowOf(render({ id: 'game--' + sub, parent: 'game', sub }, core, null, true), 'Straight to Game');
  assert.match(page('one'), /sup-p/);
  assert.match(page('two'), /sup-w/);
  assert.match(page('unlisted'), /sup-no/);
});

test("a pack's own page goes by the core's answer for all of its games", () => {
  const core = { ...FOLDER, opens: '', opens_games: { one: 'p', two: '' } };
  assert.match(rowOf(render({}, core, null, true), 'Straight to Game'), /sup-no/);
});

test('a game of a release whose file lists no games goes by the line in start', () => {
  const html = render({ id: 'game--one', parent: 'game', sub: 'one' }, FOLDER, null, true);
  assert.match(rowOf(html, 'Straight to Game'), /sup-p/);
});

// A pack where only the first game says where it saves.
const SOME_SAVES = { ...FOLDER, saves: '', saves_games: { one: 'p', two: '' } };
const savesRow = (entry, core) => rowOf(render(entry, core, null, true), 'Cloud Saves');
const gamePage = (sub) => ({ id: 'game--' + sub, parent: 'game', sub });

test('a game of a pack has Cloud Saves when it names its own saves', () => {
  assert.match(savesRow(gamePage('one'), SOME_SAVES), /sup-p/);
});

test("a game of a pack never shows another game's saves", () => {
  assert.match(savesRow(gamePage('two'), SOME_SAVES), /sup-no/);
  assert.match(savesRow(gamePage('unlisted'), SOME_SAVES), /sup-no/);
});

test("a pack's own page goes by the core's answer for all of its games' saves", () => {
  assert.match(savesRow({}, SOME_SAVES), /sup-no/);
  assert.match(savesRow({}, { ...SOME_SAVES, saves: 'p', saves_games: { one: 'p', two: 'p' } }), /sup-p/);
});

test('a pack whose games all name their saves is Full Support on every page', () => {
  const core = { ...FOLDER, opens_games: { one: 'p', two: 'p' }, saves_games: { one: 'p', two: 'p' } };
  for (const entry of [{}, gamePage('one'), gamePage('two')]) assert.match(render(entry, core, null, true), /sup-full/);
});

test('a game in editions goes by the saves of the edition played', () => {
  assert.match(savesRow({ _edition: 'one' }, SOME_SAVES), /sup-p/);
  assert.match(savesRow({ _edition: 'two' }, SOME_SAVES), /sup-no/);
});

test('a save folder the catalog names is every game\'s that names none', () => {
  const entry = { ...gamePage('two'), saves: ['{install}/save'] };
  assert.match(savesRow(entry, SOME_SAVES), /img\/mark\.svg/);
});

test('every row can be focused and reads its name and its tooltip', () => {
  const rows = rowsOf(render({}, FOLDER, null, true));
  for (const row of rows) assert.match(row, /tabindex="0"/);
  assert.match(rows[0], /aria-label="Easy Setup: Pick your copy of the game and RecompLauncher sets it up for you\. Set up by the developer\."/);
});

test('Full Support says what it means', () => {
  assert.match(render({}, FOLDER, null, true), /class="tag sup-full"[^>]*data-tip="Works fully with RecompLauncher, set up by the developer\."/);
});

test("our profile's features show the launcher's logo", () => {
  const html = render({ support: { sdk: 'none' } }, { from: 'ours', easy: true, tag: true, easy_setup: 'l' });
  assert.match(rowOf(html, 'Easy Setup'), /img\/mark\.svg/);
  assert.match(html, /sup-ours[^]*From RecompLauncher/);
});

test('our profile turned on by hand says so, even when the store says the release has a file', () => {
  // The release's file is one the launcher can't use, so the store turned ours on for the game.
  const html = render({ support: ALL_DEV }, { from: 'ours', easy: true, tag: true, easy_setup: 'l', saves: 'l' }, { name: 'Dev', verified: true });
  assert.match(html, /sup-ours[^]*From RecompLauncher/);
  assert.doesNotMatch(html, /read once it's installed/);
  assert.match(rowOf(html, 'Easy Setup'), /img\/mark\.svg/);
});

test('an older profile of ours with a release file the launcher hasn\'t read stays unchecked', () => {
  const html = render({ support: ALL_DEV }, { from: 'store', easy: true, tag: false, easy_setup: 'l' }, { name: 'Dev', verified: true });
  assert.match(html, /In the release, read once it's installed/);
});

test('an older profile of ours shows the same as ours: the launcher\'s logo', () => {
  const html = render({ support: { sdk: 'none' } }, { from: 'store', easy: true, tag: false, easy_setup: 'l', settings: 'l' });
  assert.match(rowOf(html, 'Game Settings'), /img\/mark\.svg/);
  assert.match(html, /sup-ours[^]*From RecompLauncher/);
});

test('a part our profile fills in for the project\'s own file is ours; the rest is the project\'s', () => {
  const html = render({}, { from: 'folder', easy: true, tag: true, ours: ['saves'], easy_setup: 'p', saves: 'l' }, null, true);
  assert.match(html, /sup-own[^]*From the project/);
  assert.match(rowOf(html, 'Easy Setup'), /sup-p/);
  assert.match(rowOf(html, 'Cloud Saves'), /img\/mark\.svg/);
  assert.doesNotMatch(html, /Full Support<\/span>/);
});

test('a file only in the repo says so and asks for it in the next release', () => {
  const html = render({ support: { sdk: 'repo', easy_setup: 'dev' } });
  assert.match(html, /In the repo, not in a release yet/);
  assert.equal(askOf(html), 'The developer has this ready, but not in a release yet.');
  assert.match(rowOf(html, 'Easy Setup'), /sup-no/);
});

test('a catalog file the core doesn\'t credit is never the project\'s', () => {
  // A catalog from before launcher_from: the launcher still uses it, as ours.
  const html = render({ launcher: { format: 1, game: {}, start: { program: ['game.exe'] } } }, { from: 'store', easy: true, tag: false, easy_setup: 'l' });
  assert.doesNotMatch(html, /From the project/);
  assert.match(rowOf(html, 'Easy Setup'), /img\/mark\.svg/);
});

test('everything from the project shows Full Support instead of a count', () => {
  const html = render({}, FOLDER, { name: 'Dev', verified: true }, true);
  assert.match(html, /sup-full[^]*Full Support/);
  assert.doesNotMatch(html, /\d of \d/);
});

test('a verified developer with Full Support gets no Ask box', () => {
  assert.doesNotMatch(render({}, FOLDER, { name: 'Dev', verified: true }, true), /sup-ask/);
});

test('an unverified developer with Full Support is asked to verify', () => {
  const html = render({}, FOLDER, null, true);
  assert.match(html, /Ask to Verify/);
  assert.equal(askOf(html), "studio isn't verified yet. Signing up gives their name the tick.");
});

test('a game with no support is asked for all of it, verified or not', () => {
  const text = 'Want RecompLauncher to set this game up for you?';
  assert.equal(askOf(render({ support: { sdk: 'none' } })), text);
  assert.equal(askOf(render({ support: { sdk: 'none' } }, null, { name: 'Dev', verified: true })), text);
});

test('a file with a feature missing is asked for the rest', () => {
  assert.equal(askOf(render({}, { ...FOLDER, settings: '' }, null, true)), 'Want the missing features too?');
});

test('a part we fill in is said in the Ask box', () => {
  const html = render({ saves: ['{install}/save'] }, { ...FOLDER, saves: '' }, { name: 'Dev', verified: true }, true);
  assert.match(rowOf(html, 'Cloud Saves'), /img\/mark\.svg/);
  assert.equal(askOf(html), 'RecompLauncher filled in a part. The developer can add it for Full Support.');
  assert.doesNotMatch(html, /Full Support<\/span>/);
});

test("the verified developer's name gets the tick", () => {
  assert.match(render({}, FOLDER, { name: 'Dev', verified: true }, true), /By Dev<svg class="vtick"/);
});

test('the issue links the AI agent file and the guide', () => {
  const issue = issueOf(render({ support: { sdk: 'none' } }, null, { name: 'Dev', verified: true }));
  assert.match(issue, /recomplauncher-agent\.md/);
  assert.match(issue, /recomplauncher\.com\/sdk/);
});

test("the issue names each missing feature's part of the file", () => {
  const issue = issueOf(render({}, { ...FOLDER, settings: '' }, { name: 'Dev', verified: true }, true));
  assert.match(issue, /Game Settings: `config` and `settings`/);
  assert.doesNotMatch(issue, /Cloud Saves/);
});

test('the issue says what the opens line is, where it goes and when "game" is right', () => {
  const issue = issueOf(render({}, { ...FOLDER, opens: 'launcher' }, { name: 'Dev', verified: true }, true));
  assert.match(issue, /`"opens": "game"` next to `program` in `start`, or on each entry of `games`/);
  assert.match(issue, /what players see after pressing Play/);
  assert.match(issue, /only right when the game then starts without another press/);
});

test('the issue asks an unverified developer to sign up', () => {
  assert.match(issueOf(render({ support: { sdk: 'none' } })), /developers\?signup=1/);
});

test('the issue leaves sign-up out for a verified developer', () => {
  assert.doesNotMatch(issueOf(render({ support: { sdk: 'none' } }, null, { name: 'Dev', verified: true })), /signup/);
});

// Cloud Saves: backups need someone to say where the game saves; nothing is guessed.
test('cloud saves are not ticked when nobody says where the game saves', () => {
  const row = rowOf(render({}), 'Cloud Saves');
  assert.match(row, /doesn't know where this game saves yet/);
  assert.match(row, /sup-no/);
});

test('cloud saves come from the launcher when our profile names the save folder', () => {
  const row = rowOf(render({}, { from: 'ours', easy: false, saves: 'l' }), 'Cloud Saves');
  assert.match(row, /Your saves follow you/);
  assert.match(row, /img\/mark\.svg/);
});

test("cloud saves come from the launcher when the catalog names the save folder", () => {
  const row = rowOf(render({ saves: ['{local}/Game/saves'] }), 'Cloud Saves');
  assert.match(row, /img\/mark\.svg/);
});

test('cloud saves come from the project when its installed file names the save folder', () => {
  const row = rowOf(render({}, { from: 'folder', saves: 'p' }, null, true), 'Cloud Saves');
  assert.match(row, /Your saves follow you/);
  assert.match(row, /sup-p/);
});

test('the box works nothing out from the files itself', () => {
  assert.doesNotMatch(block, /fileCovers|builtinBoot|TURNKEY_HOW|a\.launcher\b|a\.boot\b/);
});

// no_ask: the store turned off Ask the Developer for this recomp (its developers asked not to be contacted).
test('a recomp with no_ask shows the box without its Ask part', () => {
  const html = render({ no_ask: true, support: { sdk: 'none' } });
  assert.match(html, /Launcher Support/);
  assert.match(html, /Easy Setup/);
  assert.doesNotMatch(html, /sup-ask/);
  assert.doesNotMatch(html, /Ask the Developer/);
  assert.match(render({ support: { sdk: 'none' } }), /Ask the Developer/);
});

test('a recomp with no_ask is not asked to verify either', () => {
  assert.doesNotMatch(render({ no_ask: true }, FOLDER, null, true), /sup-ask|Ask to Verify/);
});

test('a recomp with no_ask still shows a file problem, without Tell the Developer', () => {
  const html = render({ no_ask: true }, PROBLEM, null, true);
  assert.match(html, /sup-err/);
  assert.doesNotMatch(html, /Tell the Developer/);
});

test('no_reports alone leaves the Ask box as it is (they are separate switches)', () => {
  assert.match(render({ no_reports: true, support: { sdk: 'none' } }), /Ask the Developer/);
});

// The shine on Full Support, over a stand-in for the page (`page`) and its badge.
function shine({ still = false } = {}) {
  const ran = [];
  const ctx = vm.createContext({ S: { arg: 'game' }, page: {}, matchMedia: () => ({ matches: still }) });
  ctx.badge = { animate: () => ran.push(ctx.S.arg) };
  ctx.$ = (s) => (s === '.gp' ? ctx.page : ctx.badge);
  vm.runInContext(source.match(/^function shineSupport\([^]*?^}/m)[0], ctx);
  return { ctx, ran, draw: () => vm.runInContext('shineSupport()', ctx) };
}

test('the shine runs once on a page, however often it is redrawn', () => {
  const { ran, draw } = shine();
  draw(); draw(); draw();
  assert.equal(ran.length, 1);
});

test('the shine stays once when a redraw replaces the badge', () => {
  const { ctx, ran, draw } = shine();
  draw();
  ctx.badge = { animate: () => ran.push('again') };
  draw();
  assert.deepEqual(ran, ['game']);
});

test('the shine waits for a badge that comes in after the page', () => {
  const { ctx, ran, draw } = shine();
  const badge = ctx.badge;
  ctx.badge = null;
  draw();
  ctx.badge = badge;
  draw();
  assert.equal(ran.length, 1);
});

test('the shine runs again when a page is opened anew', () => {
  const { ctx, ran, draw } = shine();
  draw();
  ctx.page = {};
  draw();
  assert.equal(ran.length, 2);
});

test('nothing shines with reduced motion', () => {
  const { ran, draw } = shine({ still: true });
  draw();
  assert.equal(ran.length, 0);
});
