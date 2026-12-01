const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js');

// The notes reader, with what it uses from the page.
const mdSrc = app.slice(app.indexOf('const MD_ALERT'), app.indexOf('// Titles never wrap'));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = new Function('esc', 't', 'N_', 'tn', `${mdSrc} return md;`)(esc, (s) => s, (s) => s, (n, a, b) => (n === 1 ? a : b).replace('{n}', n));

test('release notes show their tables as tables', () => {
  const out = md('| File | For |\n|---|---|\n| a.zip | Windows |\n| b.zip | Linux |');
  assert.match(out, /<table><thead><tr><th>File<\/th><th>For<\/th><\/tr><\/thead><tbody><tr><td>a\.zip<\/td><td>Windows<\/td><\/tr>/);
  assert.doesNotMatch(out, /\|/);
  // Outer pipes are optional.
  assert.match(md('File | For\n--- | ---\na.zip | Windows'), /<td>a\.zip<\/td><td>Windows<\/td>/);
  // A line of dashes on its own is still a rule, not a table.
  assert.doesNotMatch(md('one | two\n---\nmore'), /<table>/);
});

test('long tables in update notes start folded', () => {
  const rows = Array.from({ length: 5 }, (_, i) => `| f${i} | x |`).join('\n');
  assert.match(md(`| File | For |\n|---|---|\n${rows}`, false, { foldTables: true }), /<details class="md-fold"><summary>A table of 5 rows<\/summary>/);
  assert.doesNotMatch(md(`| File | For |\n|---|---|\n${rows}`), /<details/);
});

test("GitHub's note boxes become boxes, and a quote keeps its lines together", () => {
  const out = md('> [!IMPORTANT]\n> No game files are included.\n> Bring your own.');
  assert.match(out, /<div class="md-alert important"><b>Important<\/b><p>No game files are included\. Bring your own\.<\/p><\/div>/);
  assert.equal(md('> one\n> two'), '<blockquote><p>one two</p></blockquote>');
});

test('Patch Notes on Downloads opens the game on its Updates tab', () => {
  assert.match(app, /case 'upd-game': S\.nextTab = 'updates'; S\.toTabs = true; return go\('game', id\);/);
  assert.match(read('titlecase.js'), /, \.md';/);
});

test('the versions list marks the recommended and installed versions', () => {
  assert.match(app, /\$\{rec \? ' rec' : ''\}\$\{inst \? ' inst' : ''\}/);
  // The cyan highlight marks the version you're on; Recommended is its tag.
  assert.match(read('app.css'), /\.vm-row\.on\{background:linear-gradient/);
});

test('a Python game without Python gets a window with Get Python', () => {
  assert.match(app, /\^NEED_PYTHON\\\|/);
  assert.match(app, /https:\/\/www\.python\.org\/downloads\//);
});

test('a build that went missing opens Easy Setup with a note', () => {
  assert.match(app, /\^NEED_BUILD\\\|/);
});

test('Discover can list games instead of recomps', () => {
  assert.match(app, /const byGame = \(\) => \(\(S\.settings\.ui \|\| \{\}\)\.disc_by \|\| ''\) === 'games';/);
  assert.match(app, /data-act="disc-by"/);
  // A game's tiles are drawn again when the view changes, not kept from the other view.
  assert.match(app, /<div class="grid\$\{byGame\(\) \? ' by-game' : ''\}"/);
});

test("Discover's lists show each console's dot and each system's icon", () => {
  assert.match(app, /window\.dropIcon = \(k\) =>/);
  assert.match(app, /\[o\.id, o\.name, 'c:' \+ o\.id\]/);
  assert.match(read('drops.js'), /o\.dataset\.ico/);
  assert.match(read('app.css'), /@media \(min-width:1500px\)\{\.dctl\.rows\{flex-direction:row/);
});

test('a better version of a game is suggested only when the catalog says so, and the player decides', () => {
  const start = app.indexOf('function betterOf(a)');
  const src = app.slice(start, app.indexOf('function betterNote', start));
  const S = { library: { old: { id: 'old' } }, settings: { ui: {} } };
  const g = { suggest: true, pick: 'new', list: [] };
  const ids = { old: { id: 'old' }, new: { id: 'new', name: 'New' } };
  const betterOf = new Function('S', 'verGroup', 'byId', 'forOS', `${src} return betterOf;`)(S, () => g, (id) => ids[id], () => true);
  assert.equal(betterOf(ids.old).id, 'new');
  g.suggest = false;
  assert.equal(betterOf(ids.old), null);
  g.suggest = true;
  S.settings.ui.better_off = { old: 'new' };
  assert.equal(betterOf(ids.old), null);
  S.settings.ui.better_off = {};
  S.library.new = { id: 'new' };
  assert.equal(betterOf(ids.old), null);
  // Switching asks the same question as installing any other version, about the version whose
  // page it's on. The old one goes only when the player chose Switch Completely, on the new one's
  // first start, once its saves and shortcuts came along (switch-versions.test.cjs).
  assert.match(app, /if \(!\(await askSwitch\(to, from\)\)\) return;\n  return startInstall\(to, undefined, undefined, false, true\);/);
});

test("a setup step's options show as switches on Extras, a license one off until the player turns it on", () => {
  const { stepsContext } = require('./steps-context.cjs');
  const c = stepsContext();
  const su = (opts) => ({ needs: 'x', kind: 'iso', copy: '/g.iso', inputs: [], prepare_options: opts });
  assert.equal(c.stepsModel('g', su([]), {}).steps.map((s) => s.id).join(), 'game', 'no options, no Extras step');
  const out = c.stepsView('g', su([{ id: 'dlss', label: 'Upscaler A', note: 'Sharper.', license: { name: 'A license', url: 'https://example.com/a' }, on: false }, { id: 'hd', label: 'HD', on: true }]), { at: 1 }, { name: 'G' });
  assert.match(out, /<h2>Extras<\/h2>/);
  assert.match(out, /<b>Upscaler A<\/b><small>Sharper\. Turning it on accepts the <a href="#" data-url="https:\/\/example\.com\/a">A license<\/a>\.<\/small><\/span><input type="checkbox" role="switch" data-popt="dlss"><span class="switch"/);
  assert.match(out, /data-popt="hd" checked><span class="switch"/);
  // The ticks are kept for the game, and a rebuild can use the copy it was set up with.
  assert.match(app, /invoke\('set_prepare_opts', \{ id, opts \}\)/);
  // (The steps keep it in the copy's box, and Set Up starts with it.)
  assert.match(read('setup-steps.js'), /if \(game && game\.path\) return \{ copy: game\.path \};/);
});

test('coming from another launcher gets one window that brings the games over', () => {
  const adopt = read('adopt.js');
  assert.match(adopt, /if \(!ui\.mig_asked\) \{/);
  assert.match(adopt, /function migWelcome\(g\)/);
  assert.match(adopt, /await migAddReady\(\);\r?\n    await migAway\(\);/);
});

test('a compressed copy can be made plain right in the setup window', () => {
  assert.match(app, /else if \(\/\^CONVERT\\\|\/\.test\(SU\.err \|\| ''\)\)/);
  assert.match(app, /data-su="convert">\$\{esc\(t\('Make a Plain Copy'\)\)\}/);
  assert.match(app, /const out = await invoke\('convert_copy', \{ path: src \}\);/);
  assert.match(app, /T\.event\.listen\('convert',/);
});
