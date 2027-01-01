// The crash window and Check What's Wrong read the same log: both say the same about it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const settle = () => new Promise((done) => setTimeout(done, 5));

function context(log, os, core) {
  const c = vm.createContext({
    S: { library: { g: { id: 'g', name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os, version: '1.0.0', easy: new Set(['g']) },
    OS_NAME: { windows: 'Windows', linux: 'Linux' }, TS_ICON: {}, TS_FIX: {}, asked: [],
    byId: () => null, libApp: (g) => g, parentId: (id) => id, pluginNoReports: () => false, isServer: () => false, toast() {}, fail() {}, loadSetup: async () => {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v || {})[k]), esc: (s) => String(s),
  });
  c.invoke = async (cmd) => { c.asked.push(cmd); return cmd === 'recent_log' ? ['game.log', log.join('\n')] : (core || {})[cmd] || null; };
  const names = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'logChecks', 'crashModal', 'troubleshootModal'];
  vm.runInContext(['verKey', 'noReports', 'gameLines'].map(line).concat(names.map(fn)).join('\n'), c);
  return c;
}

// The crash window: its html, and what a press on one of its buttons does.
async function crash(log, { os = 'windows', code = 1, core } = {}) {
  const c = context(log, os, core);
  let html = '', click;
  c.modal = (h, f) => { html = h; click = f; return {}; };
  await c.crashModal({ id: 'g', code, secs: 8, started: 0 });
  return { html, asked: c.asked, press: (x) => click({ dataset: { x } }, () => {}) };
}

// Check What's Wrong: its rows, each with its title and its button's name.
async function troubles(log, { os = 'windows', core } = {}) {
  const c = context(log, os, Object.assign({ troubleshoot: [] }, core));
  const list = { innerHTML: '' };
  Object.assign(c, { $: () => list, modal: () => ({ querySelector: () => ({ classList: { add() {} } }) }) });
  c.TS_FIX = { copy: ['Pick Your Copy'], driver: ['Driver'], files: ['Open Its Folder'] };
  c.troubleshootModal('g');
  await settle();
  return list.innerHTML;
}

const WRONG_COPY = ['=== Super Mario Strikers: wrong game data ===', 'That folder is not the Super Mario Strikers disc.', 'The path is probably pointing one level too high or too low',
  'region mismatch: want USA', 'sha256 mismatch', 'bad n64 magic', 'unrecognized rom', 'ROM checksum mismatch'];
for (const said of WRONG_COPY) {
  test(`both say it isn't the right copy: ${said}`, async () => {
    assert.match((await crash([said])).html, /Your copy of the game isn't the version this recomp is made for|isn't this game's/);
    const html = await troubles([said]);
    assert.match(html, /It says your game files aren't the right ones/);
    assert.ok(html.includes(said));
  });
}

for (const said of ['vkCreateInstance failed: VK_ERROR_INCOMPATIBLE_DRIVER', 'Vulkan is not supported', 'Missing required extension: VK_KHR_swapchain']) {
  test(`both say it's the graphics driver: ${said}`, async () => {
    assert.match((await crash([said])).html, /graphics (?:card|driver)/);
    assert.match(await troubles([said]), /Your graphics driver can't run it/);
  });
}

test('both name a library this Linux PC lacks, and neither asks for the copy', async () => {
  const said = ['./game: error while loading shared libraries: libsndio.so.7: cannot open shared object file: No such file or directory'];
  assert.match((await crash(said, { os: 'linux', code: 127 })).html, /It needs libsndio\.so\.7/);
  const html = await troubles(said, { os: 'linux' });
  assert.match(html, /Missing: libsndio\.so\.7/);
  assert.doesNotMatch(html, /Pick Your Copy/);
});

test('a missing library the core found already is said once', async () => {
  const core = { troubleshoot: [{ level: 'bad', title: 'It needs files that aren\'t on this PC', detail: 'Missing: {files}.', fix: '', v: { files: 'libsndio.so.7' } }] };
  const html = await troubles(['game: error while loading shared libraries: libsndio.so.7: cannot open'], { os: 'linux', core });
  assert.equal(html.split('It needs files that aren\'t on this PC').length, 2);
});

test('a save whose checksum doesn\'t match says nothing of the copy', async () => {
  assert.doesNotMatch(await troubles(['save slot 1: checksum mismatch']), /aren't the right ones/);
});

test('counts, and what Proton and Wine print, are not something it needs', async () => {
  const said = ['[host] vk_pipeline: gpl: 57 fast links, 16 draws lookups found shader libraries missing (left to a worker)',
    'ProtonFixes[56194] WARN: Game title not found in CSV', '0124:fixme:ntdll:NtQuery not found', 'ERROR: ld.so: object \'gameoverlayrenderer.so\' from LD_PRELOAD cannot be preloaded: ignored. not found'];
  assert.doesNotMatch(await troubles(said, { os: 'linux' }), /something it needs is missing/);
});

test('a file it says is missing is shown, with the copy to pick', async () => {
  const html = await troubles(['could not find game data in ./assets']);
  assert.match(html, /It says something it needs is missing/);
  assert.match(html, /Pick Your Copy/);
});

test('a half downloaded Steam runtime has its Repair in the crash window', async () => {
  const shown = await crash(['Digest mismatch for SteamLinuxRuntime'], { os: 'linux' });
  assert.match(shown.html, /data-x="umurepair">Repair Runtime</);
  await shown.press('umurepair');
  assert.ok(shown.asked.includes('umu_repair'));
});

const CLEANUP = Array.from({ length: 80 }, (_, i) => `closing file ${i}`);
test('a reason above a page of cleanup is found by both, and the window shows only the end', async () => {
  const { html } = await crash(['ROM checksum mismatch', ...CLEANUP]);
  assert.match(html, /Your copy of the game isn't the version this recomp is made for/);
  assert.ok(html.includes('closing file 79') && html.includes('closing file 20'));
  assert.doesNotMatch(html, /closing file 19\b/);
  assert.match(await troubles(['ROM checksum mismatch', ...CLEANUP]), /aren't the right ones/);
});

for (const said of ['Vulkan: Unable to create instance', 'Unable to create instance for Vulkan 1.3']) {
  test(`the graphics driver: ${said}`, async () => assert.match(await troubles([said]), /Your graphics driver can't run it/));
}

test('another instance that couldn\'t be made is not the graphics driver', async () => {
  assert.doesNotMatch(await troubles(['Unable to create instance of AudioDevice']), /graphics driver/);
});

for (const said of ['ROM loaded; save slot 1: checksum mismatch', 'checksum mismatch in save slot 1, the ROM is fine']) {
  test(`a save on the same line as the copy: ${said}`, async () => assert.doesNotMatch(await troubles([said]), /aren't the right ones/));
}

for (const said of ['ROM file checksum mismatch', 'zelda.z64: checksum mismatch', 'Disc 2 checksum mismatch', 'checksum mismatch in the ROM', 'Checksum mismatch: default.xex']) {
  test(`the copy's own checksum: ${said}`, async () => assert.match(await troubles([said]), /aren't the right ones/));
}

test('Vulkan\'s error is found on a line of Wine\'s', async () => {
  assert.match(await troubles(['0124:err:vulkan:vkCreateInstance failed: VK_ERROR_INCOMPATIBLE_DRIVER'], { os: 'linux' }), /Your graphics driver can't run it/);
});

test('a game that went on with another renderer, said on a line of Wine\'s, has no driver problem', async () => {
  assert.doesNotMatch(await troubles(['no suitable GPU', '0124:warn:d3d:init falling back to OpenGL'], { os: 'linux' }), /graphics driver/);
});

test('Check Again pressed twice shows the newest run only', async () => {
  const c = context([], 'windows', {});
  const list = { innerHTML: '' }, answers = [];
  let press;
  Object.assign(c, { $: () => list, modal: (h, f) => { press = f; return { querySelector: () => ({ classList: { add() {} } }) }; } });
  c.invoke = (cmd) => new Promise((done) => (cmd === 'troubleshoot' ? answers.push(done) : done(null)));
  c.troubleshootModal('g');
  const again = press({ dataset: { x: 'again' } }, () => {});
  const row = (title) => [{ level: 'bad', title, detail: '', fix: '' }];
  answers[1](row('from the second run'));
  await again;
  answers[0](row('from the first run'));
  await settle();
  assert.match(list.innerHTML, /from the second run/);
  assert.doesNotMatch(list.innerHTML, /from the first run/);
});
