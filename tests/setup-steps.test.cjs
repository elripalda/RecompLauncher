const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stepsContext: context, read } = require('./steps-context.cjs');
const copy = (x) => Object.assign({ needs: 'Your disc', kind: 'iso_or_folder', copy: null, inputs: [], prepare_options: [] }, x);
const disc = (n, p = null) => ({ id: 'disc' + n, label: 'Disc ' + n, role: 'disc', file: true, active: true, path: p });
const dlc = (id, p = null) => ({ id, label: id, role: 'dlc', optional: true, file: true, active: true, path: p });
const vs = (on, extra) => Object.assign({ id: 'vs', label: 'Build tools', required: true, license: { name: 'VS', url: 'https://example.com/vs' }, on }, extra);
const ids = (m) => m.steps.map((s) => s.id).join(',');

test('a game that needs one file and nothing else is one page', () => {
  const c = context();
  const m = c.stepsModel('g', copy(), {});
  assert.equal(ids(m), 'game');
  assert.equal(m.missing.length, 1);
  assert.ok(m.blocked);
});

// The files a plugin's emulator asks for.
const bios = (x) => Object.assign({ id: 'bios', label: 'BIOS', role: 'other', file: true, active: true, path: null }, x);
const emulator = (...inputs) => ({ program: true, needs: 'Files', kind: '', inputs, prepare_options: [] });

test('an emulator is asked for its files, not for a copy of a game', () => {
  const html = context().stepsView('emu', emulator(bios()), {}, { name: 'Emu' });
  assert.match(html, /<h2>Choose the files it needs<\/h2>/);
  assert.doesNotMatch(html, /copy|Play/);
});

test('an emulator with optional files only has one page, and nothing holds it back', () => {
  const m = context().stepsModel('emu', emulator(bios({ optional: true })), {});
  assert.equal(ids(m), 'addons');
  assert.equal(m.blocked, false);
});

test('an emulator whose inputs have a fault says what it is', () => {
  const html = context().stepsView('emu', { ...emulator(), inputs_error: 'Unknown setup input role.' }, {}, { name: 'Emu' });
  assert.match(html, /role="alert">Unknown setup input role\.</);
});

test('steps with nothing in them are left out: Discs, Add-ons, Extras only when there is something', () => {
  const c = context();
  const su = { needs: 'x', kind: '', inputs: [disc(1), disc(2), dlc('dreams'), { id: 'dlss', label: 'NVIDIA DLSS', role: 'runtime', runtime: true, optional: true, active: true }], prepare_options: [] };
  const m = c.stepsModel('g', su, {});
  assert.equal(ids(m), 'game,addons,extras');
  assert.equal(m.steps[0].name, 'Discs');
  assert.equal(m.missing.length, 2, 'the DLC and DLSS never hold setup back');
});

test('a game on four discs counts the copy box as disc 1', () => {
  const c = context();
  // (Lost Odyssey: the first disc is the copy box, the other three are disc rows)
  const su = copy({ needs: 'Disc 1', kind: 'iso', copy: '/d/disc1.iso', inputs: [disc(2, '/d/2.iso'), disc(3, '/d/3.iso'), disc(4)] });
  const m = c.stepsModel('g', su, {});
  assert.equal(m.steps[0].name, 'Discs');
  // (what the left side's "{ready} of {total} discs selected" counts)
  const discs = c.discRows(m.own);
  assert.equal(discs.map((r) => r.id).join(','), 'game,disc2,disc3,disc4');
  assert.equal(discs.filter((r) => r.path).length, 3);
});

test('a copy found in the folders fills its box, tagged, and Set Up can start', () => {
  const c = context({ g: { path: '/roms/Game.iso' } });
  const m = c.stepsModel('g', copy(), {});
  assert.equal(m.missing.length, 0);
  const html = c.stepsView('g', copy(), {}, { name: 'Recomp', game: 'Game' });
  assert.match(html, /<span class="ss-src">Found in your folders<\/span>/);
  assert.match(html, /Game\.iso/);
});

test('the copy box is titled with the game it is based on', () => {
  const c = context();
  const html = c.stepsView('g', copy(), {}, { name: 'Recomp', game: 'Game' });
  assert.match(html, /<div class="k"><b>Game<\/b><span title="Your disc">Your disc<\/span>/);
});

test('the copy box shows its project\'s help line, before and after a file is in', () => {
  const c = context();
  const help = 'The package is the file with a long name in 58410989/000D0000.';
  const page = (ns) => c.stepsView('g', copy({ help }), ns, { name: 'Recomp', game: 'Game' });
  const said = /<span class="ss-help">The package is the file with a long name in 58410989\/000D0000\.<\/span>/;
  assert.match(page({}), said);
  assert.match(page({ copy: '/roms/Game.iso' }), said);
});

test('a copy box with no help line has no empty one', () => {
  const c = context();
  assert.doesNotMatch(c.stepsView('g', copy({ help: '' }), {}, { name: 'Recomp', game: 'Game' }), /ss-help/);
});

test('a single named input\'s label is said once in its box, under the game\'s name', () => {
  const c = context();
  const jar = { id: 'jar', label: 'Your copy: Game.jar', role: 'game', file: true, active: true, path: null, extensions: ['jar'] };
  const su = { kind: '', inputs: [jar], prepare_options: [] };
  const html = c.stepsView('g', su, {}, { name: 'Recomp', game: 'Game' });
  assert.match(html, /<div class="k"><b>Game<\/b><span title="Your copy: Game\.jar">Your copy: Game\.jar<\/span>/);
});

test('the copy box keeps the same buttons empty or filled', () => {
  const c = context();
  const btns = (html) => html.match(/data-ss="(file|folder)"/g).join();
  const empty = c.stepsView('g', copy(), {}, { name: 'R', game: 'G' });
  const filled = c.stepsView('g', copy(), { copy: '/roms/G.iso' }, { name: 'R', game: 'G' });
  assert.equal(btns(empty), btns(filled));
  assert.doesNotMatch(filled, /data-ss="clear"/, 'choosing again is how the copy changes');
});

// A Switch recomp whose input takes only a folder (exefs and romfs): its picker shows no .nsp, so
// the box says why. Only the manifest's formats decide it.
const FOLDER_HINT = /<span class="ss-hint">This game takes a folder, not a file\.<\/span>/;
const SWITCH_FILES = () => ({ type: 'file', exts: ['xci', 'nsp', 'nup', 'nca'], folder: false });
const folderInput = (x) => Object.assign({ id: 'base', label: 'The folder with exefs and romfs', role: 'game', file: false, folder: true, active: true, path: null, extensions: [] }, x);
const named = (inputs) => ({ needs: 'x', kind: '', inputs, prepare_options: [] });
// The whole window (stepsShell) draws the game's media too.
const withMedia = (extra) => context({}, Object.assign({ MediaArt: require('../ui/media-art.js') }, extra));

test('an input that takes only a folder says so in its box, under its label', () => {
  const c = context();
  const html = c.stepsView('g', named([folderInput()]), {}, { name: 'R', game: 'G' });
  assert.match(html, FOLDER_HINT);
  assert.match(html, /<span title="The folder with exefs and romfs">The folder with exefs and romfs<\/span>/);
});

test('an input that takes a file or a folder has no folder hint', () => {
  const c = context();
  const either = folderInput({ file: true, extensions: ['nsp', 'xci'] });
  const html = c.stepsView('g', named([either]), {}, { name: 'R', game: 'G' });
  assert.doesNotMatch(html, FOLDER_HINT);
  assert.match(html, /<span class="fmt">\.nsp<\/span>/);
});

test('the folder hint goes once a folder is chosen', () => {
  const c = context();
  const html = c.stepsView('g', named([folderInput({ path: '/r/switch/Game' })]), {}, { name: 'R', game: 'G' });
  assert.doesNotMatch(html, FOLDER_HINT);
});

test('a folder-only row among several says it takes a folder too', () => {
  const c = context();
  const su = named([folderInput(), disc(2)]);
  const html = c.stepsView('g', su, {}, { name: 'R', game: 'G' });
  assert.match(html, /<div class="ss-row"><span class="st">.*?<b>The folder with exefs and romfs<\/b><div class="line"><span class="ss-hint">/);
});

test('a folder-only update row says "This takes a folder", not "This game"', () => {
  const c = context();
  const update = folderInput({ id: 'upd', label: 'The update, extracted', role: 'update' });
  const html = c.stepsView('g', named([folderInput(), update]), {}, { name: 'R', game: 'G' });
  assert.match(html, /<b>The update, extracted<\/b><div class="line"><span class="ss-hint">This takes a folder, not a file\.<\/span>/);
});

test('a folder-only copy shows none of its console\'s file types', () => {
  const c = context({}, { copyFormats: SWITCH_FILES });
  const su = { needs: 'The folder with exefs and romfs', kind: 'folder', copy: null, inputs: [], prepare_options: [] };
  const html = c.stepsView('g', su, {}, { name: 'R', game: 'G' });
  assert.match(html, FOLDER_HINT);
  assert.doesNotMatch(html, /\.nsp/);
});

test('an emulator that takes only a folder asks for one in the drop area', () => {
  const html = withMedia().stepsShell('emu', emulator(bios({ file: false, folder: true })), {}, { name: 'Emu' }, false);
  assert.match(html, /Drop your folder here/);
});

test('the drop area asks for a folder when that is all the copy takes', () => {
  const c = withMedia();
  const html = c.stepsShell('g', named([folderInput()]), {}, { name: 'R', game: 'G' }, false);
  assert.match(html, /<b>Drop your game&#39;s folder here<\/b>/);
});

test('the drop area still asks for a folder when the game needs an update too', () => {
  const c = withMedia({ copyFormats: SWITCH_FILES, copyDrop: () => 'Drop your game file here' });
  const update = { id: 'upd', label: 'The update', role: 'update', file: true, active: true, path: null, extensions: ['nsp'] };
  const html = c.stepsShell('g', named([folderInput(), update]), {}, { name: 'R', game: 'G' }, false);
  assert.match(html, /<b>Drop your game&#39;s folder here<\/b>/);
});

test('Big Picture shows the same folder hint', () => {
  const c = withMedia();
  const html = c.stepsShell('g', named([folderInput()]), {}, { name: 'R', game: 'G' }, true);
  assert.match(html, FOLDER_HINT);
});

test('a required extra that is off holds Set Up, and marks the Extras step', () => {
  const c = context();
  const su = copy({ copy: '/roms/G.iso', prepare_options: [vs(false)] });
  const m = c.stepsModel('g', su, { at: 1 });
  assert.ok(m.reqOff && m.blocked);
  const html = c.stepsView('g', su, { at: 1 }, { name: 'R' });
  assert.match(html, /class="s now req"/);
  assert.match(html, /<span class="su-req-tag">Required<\/span>/);
  assert.match(html, /Turn on the option marked Required to continue/);
  assert.match(html, /data-ss="run" disabled/);
  su.prepare_options[0].on = true;
  assert.equal(c.stepsModel('g', su, { at: 1 }).blocked, false);
});

test('the last step says what Set Up starts, in the developer\'s words', () => {
  const c = context();
  const su = copy({ copy: '/roms/G.iso', prepare_label: 'Building the game (10 minutes)', build_where: '/home/p/Games/Hop' });
  const html = c.stepsView('g', su, {}, { name: 'R' });
  assert.match(html, /<span>Then<\/span><b>Building the game \(10 minutes\)<\/b>/);
  assert.match(html, /<span>Builds into<\/span><b>\/home\/p\/Games\/Hop<\/b>/);
});

test('keys are their own group; only a shared key says it is kept once', () => {
  const c = context();
  const base = { id: 'base', label: 'Your game', role: 'game', file: true, active: true, path: '/g.nsp' };
  const prod = { id: 'prod', label: 'prod.keys', role: 'key', file: true, extensions: ['keys'], active: true, path: '/me/prod.keys' };
  const own = c.stepsView('g', { needs: 'x', kind: '', inputs: [base, prod], prepare_options: [] }, {}, { name: 'R' });
  assert.match(own, /<p class="ss-cap">Keys<\/p>/);
  assert.match(own, /class="ss-box on"/, 'the copy keeps its big box beside a key row');
  assert.doesNotMatch(own, /ss-src shared/);
  const common = { id: 'common', label: 'common.key', role: 'key', shared: 'wiiu.common-key', file: true, active: true, path: 'kept' };
  const html = c.stepsView('g', { needs: 'x', kind: '', inputs: [base, common], prepare_options: [] }, {}, { name: 'R' });
  assert.match(html, /<p class="ss-cap">Keys <i>/);
  assert.match(html, /<span class="ss-src shared">Already on this PC<\/span>/);
});

test('labels and paths from the profile are escaped', () => {
  const c = context();
  const su = { needs: 'x', kind: '', inputs: [{ ...disc(1, '/<img>.iso'), label: '<script>bad</script>' }, disc(2)], prepare_options: [{ id: 'o', label: '<b>x</b>', on: true }] };
  const html = c.stepsView('g', su, {}, { name: '<i>n</i>' }) + c.stepsView('g', su, { at: 1 }, { name: 'n' });
  assert.doesNotMatch(html, /<script>bad|<img>|<b>x<\/b>|<i>n<\/i>/);
});

test('the desktop window and the change of an option draw the steps', () => {
  const app = read('app.js');
  assert.match(app, /stage: 'steps', named: \{ at: 0, error: takeSetupNote\(id\) \}/);
  assert.match(app, /if \(SU\.stage === 'steps'\) return ssDraw\(\);/);
  assert.match(app, /if \(SU\.stage === 'steps'\) ssDraw\(\);\n\}\);/);
  assert.match(app, /stepsDrop\(id, paths\[0\], SU\.named\)/);
  assert.match(read('index.html'), /<script src="setup-inputs\.js"><\/script>\r?\n<script src="setup-steps\.js"><\/script>/);
});

test('Big Picture opens the same steps, and A presses', () => {
  const tv = read('tv.js');
  assert.match(tv, /Object\.assign\(TS, \{ id, stage: 'steps', named: \{ at: 0, error: takeSetupNote\(id\) \}/);
  assert.match(tv, /body = stepsShell\(id, su, TS\.named, a, true\);/);
  assert.match(tv, /b\.dataset\.key = `ss:\$\{act\}:\$\{input\}`;/);
  assert.match(tv, /const go = await stepsRun\(id, ns, TS\.optsSaving\);/);
  assert.doesNotMatch(tv, /namedInputsShell|TS\.stage === 'pick'/);
});

test('a game whose setup step kept the copy builds again without it, on both screens', async () => {
  const c = context();
  const su = copy({ kept: true });
  const m = c.stepsModel('g', su, {});
  assert.ok(m.kept);
  assert.equal(m.missing.length, 0, 'what it kept stands in for the copy');
  assert.equal(m.blocked, false);
  const html = c.stepsView('g', su, {}, { name: 'R', game: 'G' });
  assert.match(html, /<h2>Build It Again<\/h2><p>Your copy isn&#39;t needed: it&#39;s built again from what it kept last time\.<\/p>/);
  assert.match(html, /data-ss="file"/, 'the copy can still be picked, to build from it instead');
  assert.match(c.stepsView('g', su, { copy: '/roms/G.nup' }, { name: 'R', game: 'G' }), /<h2>Insert your copy<\/h2>/);
  c.S.setup.g = su;
  assert.deepEqual({ ...(await c.stepsRun('g', {}, null)) }, { kept: true });
  // A copy picked anyway is used: the player chose it.
  assert.deepEqual({ ...(await c.stepsRun('g', { copy: '/roms/G.nup' }, null)) }, { copy: '/roms/G.nup' });
  const app = read('app.js'), tv = read('tv.js');
  assert.match(app, /if \(go\.kept\) return suBegin\('', true\);/);
  assert.match(tv, /if \(go\.kept\) return tsBegin\('', true\);/);
  assert.match(app, /\/\^NEED_REBUILD\\\|kept\$\/\.test\([^\n]*\) S\.setupNote = null;/);
});

// #374: a game with its copy (game) and named inputs (dlc, nvidia.dlss) both.
test('Set Up hands over the copy in its box when the game has named inputs too', async () => {
  const c = context();
  c.S.setup.g = copy({ inputs: [dlc('dlc')] });
  assert.deepEqual({ ...(await c.stepsRun('g', { copy: '/roms/AoE.nsp' }, null)) }, { copy: '/roms/AoE.nsp' });
});

test('a copy found in the folders is handed over too when the game has named inputs', async () => {
  const c = context({ g: { path: '/roms/AoE.nsp' } });
  c.S.setup.g = copy({ inputs: [dlc('dlc')] });
  assert.deepEqual({ ...(await c.stepsRun('g', {}, null)) }, { copy: '/roms/AoE.nsp' });
});

test('named inputs without a game copy still start setup_inputs_run alone', async () => {
  const c = context();
  c.S.setup.g = { needs: 'x', kind: '', inputs: [disc(1, '/roms/D1.iso')], prepare_options: [] };
  assert.deepEqual({ ...(await c.stepsRun('g', {}, null)) }, { inputs: true });
});

test('both screens set a game with named inputs up with setup_inputs_run and the copy', () => {
  for (const [src, who] of [[read('app.js'), 'SU'], [read('tv.js'), 'TS']]) {
    const named = `const named = ((S.setup[${who}.id] || {}).inputs || []).length > 0;`;
    const run = `const run = named ? invoke('setup_inputs_run', { id: ${who}.id, copy: path || null }) : invoke('setup_copy', { id: ${who}.id, path });`;
    assert.ok(src.includes(named), `${who}: knows the game has named inputs`);
    assert.ok(src.includes(run), `${who}: starts setup_inputs_run with the copy`);
    assert.ok(src.includes(`kept: stepsFromKept(${who}.id, path)`));
  }
});

// A game built from a copy that was deleted since: it kept what it needs to build again.
const keptGame = () => copy({ kept: true, prepare_options: [{ id: 'fsr', label: 'FSR 3', new: true, on: false }] });

test('an option added since is marked New for a game that kept what it builds from', () => {
  const m = context().stepsModel('g', keptGame(), {});
  assert.deepEqual(Array.from(m.fresh, (o) => o.id), ['fsr']);
});

test('the option stays marked New in the window it was seen in', () => {
  const su = keptGame();
  su.prepare_options[0].seen = true;
  const m = context().stepsModel('g', su, {});
  assert.deepEqual(Array.from(m.fresh, (o) => o.id), ['fsr']);
});

test('a game set up for the first time marks no option as New', () => {
  const su = keptGame();
  su.kept = false;
  assert.equal(context().stepsModel('g', su, {}).fresh.length, 0);
});

test('Setup Options is in the menu for a game that kept what it builds from', () => {
  const app = read('app.js');
  const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
  const S = { easy: new Set(['g']), setup: { g: keptGame() } };
  const canSetUpAgain = new Function('S', `${fn('hasItsFiles')}\n${fn('canSetUpAgain')} return canSetUpAgain;`)(S);
  assert.equal(canSetUpAgain('g'), true);
});

const extras = (su) => context().stepsView('g', su, { at: 1 }, { name: 'Recomp', game: 'Game' });

test('a deleted copy the game builds without is not counted as a file to have ready', () => {
  const html = extras(keptGame());
  assert.match(html, /Ready to set up\./);
  assert.doesNotMatch(html, /Game files/);
});

test('the other files of a game that builds without its copy are still counted', () => {
  const su = Object.assign(keptGame(), { inputs: [disc(2), disc(3, '/d/3.iso')] });
  assert.match(extras(su), /<span>Game files<\/span><b>1 of 2 ready<\/b>/);
});

test('a copy given again to a game that builds without it is counted', () => {
  const su = Object.assign(keptGame(), { copy: '/d/game.iso' });
  assert.match(extras(su), /<span>Game files<\/span><b>1 of 1 ready<\/b>/);
});

// A new release takes other file types than the copy the player has: the core gives no copy then,
// whatever the game was set up with.
const newTypes = (x) => copy(Object.assign({ needs: 'Your game: a folder or a .nup', copy_extensions: ['nup'] }, x));
const NUP_TYPES = { copyFormats: () => ({ type: 'file', exts: ['nup'], folder: true }) };

test('a copy of a type the game no longer takes leaves its box empty, asking for the new types', async () => {
  const c = context({}, NUP_TYPES);
  c.S.setup.g = newTypes();
  c.S.library.g = { setup_inputs: { game: '/mine/Old Game.nsp' } };
  const html = c.stepsView('g', c.S.setup.g, {}, { name: 'Recomp', game: 'Game' });
  assert.doesNotMatch(html, /Old Game/);
  assert.match(html, /Your game: a folder or a \.nup/);
  assert.match(html, /Choose 1 more file to go on\./);
  assert.deepEqual([...c.stepsModel('g', c.S.setup.g, {}).own[0].extensions], ['nup']);
  assert.equal(await c.stepsRun('g', {}), null, 'nothing starts without a copy');
});

test('the same with what it kept still there builds again without a copy', async () => {
  const c = context({}, NUP_TYPES);
  c.S.setup.g = newTypes({ kept: true });
  const html = c.stepsView('g', c.S.setup.g, {}, { name: 'Recomp', game: 'Game' });
  assert.match(html, /Build It Again/);
  assert.deepEqual({ ...(await c.stepsRun('g', {})) }, { kept: true });
});
