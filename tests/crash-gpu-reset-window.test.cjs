const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const DRIVER = 'Your graphics driver stopped responding';
const PROCESSOR = 'your processor doesn\'t have an instruction it needs';

// The crash window for one exit, with the game's log: what it says, and the code it gives
// Troubleshoot (shown there as how the game closed, and in the reports).
async function crashWindow(code, secs, log, app_ = null) {
  let html = '';
  let onClick = null;
  let shown = null;
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0' },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h, click) => { html = h; onClick = click; return {}; },
    troubleshootModal: (id, lastCode) => { shown = lastCode; },
    byId: () => app_, isServer: () => false, toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
    goneLine: () => '', reportUrl: () => '',
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  const unsigned = app.match(/^\/\/ Smart App Control stopped a program[^]*?^function unsignedText[^]*?^}/m)[0];
  vm.runInContext(`${lines}\n${unsigned}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  await onClick({ dataset: { x: 'trouble' } }, () => {});
  return { html, shown };
}

// Age of Decomp in #601: its Vulkan device was lost, and its log mentions memory commit too.
const decomp = [
  '[host] mem: vram frame 12000: vma 17 blocks 7077 MiB, 1111 allocations 6843 MiB; textures live 1082 (own memory 1082, 1316 MiB), released 8 (own memory 8, 6 MiB); mirrors 2 5351 MiB; releases pending 0',
  '[host] vk: device lost: heap 0 usage 5784 MiB of budget 15156 MiB (VMA blocks 48 MiB)',
  '[host] vk: device lost: heap 1 usage 7260 MiB of budget 15419 MiB (VMA blocks 7077 MiB)',
  '[host] vk: device fault: "Device lost detected" (0 address infos, 0 vendor infos, vendor binary 0 bytes)',
  '[host] fatal: memory commit: this process 18282 MB, the system 45278 of 53353 MB',
];
// DekUI (Azahar) in #615: it lost the device 70 s in and stopped itself with 0xC000001D.
const azahar = [
  '[  69.958408] Debug <Critical> video_core/renderer_vulkan/vk_master_semaphore.cpp:operator():101: Unreachable code!',
  'Device lost during submit: vk::Queue::submit: ErrorDeviceLost',
];

test('a lost Vulkan device with memory lines in the log is a driver reset, not memory', async () => {
  const w = await crashWindow(70, 242, decomp);
  assert.ok(w.html.includes(DRIVER));
  assert.ok(!w.html.includes('Your PC ran out of memory'));
});

test('a lost device then 0xC000001D after 75 s says nothing about the processor', async () => {
  const w = await crashWindow(-1073741795, 75, azahar);
  assert.ok(w.html.includes(DRIVER));
  assert.ok(!w.html.includes(PROCESSOR));
  assert.equal(w.shown, '-1073741795');
});

test('0xC000001D at start with nothing in the log still means the processor', async () => {
  const w = await crashWindow(-1073741795, 1, ['Starting…']);
  assert.ok(!w.html.includes(DRIVER));
  assert.ok(w.html.includes(PROCESSOR));
  assert.equal(w.shown, `-1073741795: ${PROCESSOR}`);
});

// #1836: it stopped itself with a code of its own.
test('a device lost while handing work to the graphics card is a driver reset', async () => {
  assert.ok((await crashWindow(23, 68, ['[12:10:57.278 +68.961s] Device lost during submit [buffer_cache.cpp:4765]'])).html.includes(DRIVER));
});

const IN_DRIVER = 'It crashed inside your graphics driver.';
// #1411, #1420, #378, #1554 and #1846.
for (const line of [
  'FATAL: access violation (0xc0000005) at host 00007FFD01CBAA94 (amdvlk64.dll+0x2f1aa94), reading address 0',
  'FATAL: access violation (0xc0000005) at host 00007FFC1A2BB5DF (nvoglv64.dll+0x121b5df), writing address 0x10',
  'CRASH: exception c0000005 at amdvlk64.dll+acbf30 (tools/symbolize.py for the exe), data address 7ffb7ff9f738',
  '[   3.92] FATAL: The game crashed inside the graphics driver (atio6axx.dll).',
  '[host] CRASH: exception 0xc0000005 (read 0xffffffffffffffff, guest 0xffffefffffffffff) at nvoglv64.dll+0xf722ad',
]) {
  test(`a crash inside the graphics driver says so: ${line.slice(0, 60)}`, async () => {
    assert.ok((await crashWindow(71, 62, [line])).html.includes(IN_DRIVER));
  });
}

// #359: a stack passes through the driver whenever the game draws.
test('a crash of the game\'s own with the driver further down its stack isn\'t the driver\'s', async () => {
  const { html } = await crashWindow(-1073741819, 62, ['Exception 0xc0000005 in game.exe+0x1234', '      0x00007ffd45e2b235 nvoglv64.dll+0xa8b235']);
  assert.ok(!html.includes(IN_DRIVER));
});

// rexglue games print this when their graphics device is lost.
test('a log saying the graphics device was lost is a driver reset', async () => {
  const w = await crashWindow(-1073740791, 164, ['FATAL ERROR: Graphics device lost (probably due to an internal error)']);
  assert.ok(w.html.includes(DRIVER));
});

// The game itself caused the removal (#1011, #835, #841), so a driver update isn't the fix.
test('DXGI\'s device removed code with nothing in the log is not a driver reset', async () => {
  const w = await crashWindow(-2005270523, 120, []);
  assert.ok(!w.html.includes(DRIVER));
});

// #1524: a failed Vulkan submit with -4 (VK_ERROR_DEVICE_LOST), then the runtime's memory status line.
const lostSubmit = [
  'FATAL: vk: vkQueueSubmit2 of a part of value 53161 failed (-4)',
  '[host] FATAL: memory: process 3446 MiB resident, 3363 MiB private; system 13414 of 15078 MiB in use, commit 10144 of 15731 MiB',
];
test('a Vulkan submit that failed with -4 is a driver reset, not memory', async () => {
  const w = await crashWindow(70, 1218, lostSubmit);
  assert.ok(w.html.includes(DRIVER));
  assert.ok(!w.html.includes('Your PC ran out of memory'));
});

test('a lost audio device is not a driver reset', async () => {
  const w = await crashWindow(1, 40, ['audio: device lost, reopening']);
  assert.ok(!w.html.includes(DRIVER));
});

// no_reports: its developer doesn't take reports for games run from a launcher, so the window offers none and says so in red.
test('a crash in a game whose developer takes no reports offers nowhere to send it', async () => {
  const w = await crashWindow(-1073741819, 120, ['fatal error'], { id: 'g', repo: 'dev/game', no_reports: true });
  assert.ok(w.html.includes('No Reports for This Game'));
  for (const x of ['data-x="send"', 'data-x="ghreport"', 'data-x="report"', 'id="c-note"']) assert.ok(!w.html.includes(x), x);
  const usual = await crashWindow(-1073741819, 120, ['fatal error'], { id: 'g', repo: 'dev/game' });
  assert.ok(usual.html.includes('data-x="report"'));
  assert.ok(!usual.html.includes('No Reports for This Game'));
});

// Send It to Ripalda is only for crashes the launcher had a hand in.
test('a crash in the game itself offers no Send It to Ripalda', async () => {
  const w = await crashWindow(-1073741819, 120, ['fatal error'], { id: 'g', repo: 'dev/game' });
  assert.ok(!w.html.includes('data-x="send"'));
});

// #1253: a runtime prints its memory status line after every fatal error, here a missing font.
const memoryStatus = '[host] fatal: memory commit: this process 944 MB, the system 2000 of 16000 MB';
test('a runtime\'s memory status line after another fatal error is not running out of memory', async () => {
  const w = await crashWindow(70, 5, ['FATAL: nn::pl::GetSharedFontSize(0) (from 0x1234): no shared font at fonts/0-standard.bfttf', memoryStatus]);
  assert.ok(!w.html.includes('Your PC ran out of memory'));
});

test('the same runtime failing to commit its heap is running out of memory', async () => {
  const w = await crashWindow(70, 5, ['FATAL: memory: commit heap 0x1000+0x100000 failed', memoryStatus]);
  assert.ok(w.html.includes('Your PC ran out of memory'));
});

// #1181, #1600: a program started bare printed its help and stopped. One of its commands is
// described with a driver error's code; it never drew, so that's not what happened.
const helpText = ['Usage: tool.exe [OPTIONS] <COMMAND>', '', 'Commands:', '  nv-profile  Set the shader heap to prevent `0x887A0005` Device Lost crashes', '  help  Print this message'];

test('a help text that names a driver error isn\'t a driver reset', async () => {
  const w = await crashWindow(2, 0, helpText);
  assert.ok(!w.html.includes(DRIVER));
});

test('a help text says it needs to be started with the game files', async () => {
  const w = await crashWindow(2, 0, helpText);
  assert.ok(w.html.includes('It needs to be started with your game files.'));
  assert.ok(w.html.includes('data-x="opts"'));
});

// A slow first start (under Proton, say) prints the same help text later.
test('a help text that names a driver error 10 s in isn\'t a driver reset', async () => {
  const w = await crashWindow(2, 10, helpText);
  assert.ok(!w.html.includes(DRIVER));
});

test('a lost Vulkan device 3 s after a usage line is a driver reset', async () => {
  const w = await crashWindow(1, 3, ['usage: game [--fullscreen]', 'VK_ERROR_DEVICE_LOST']);
  assert.ok(w.html.includes(DRIVER));
  assert.ok(!w.html.includes('data-x="opts"'));
});

test('a GPU hang setting before running out of memory still says memory', async () => {
  const w = await crashWindow(70, 5, ['GPU hang timeout: 5000 ms', 'FATAL: memory: commit heap 0x1000+0x100000 failed', memoryStatus]);
  assert.ok(!w.html.includes(DRIVER));
  assert.ok(w.html.includes('Your PC ran out of memory'));
});

test('a driver reset after a long run with a usage line earlier in the log is still one', async () => {
  const w = await crashWindow(1, 300, ['usage: game [--fullscreen]', 'DXGI_ERROR_DEVICE_REMOVED']);
  assert.ok(w.html.includes(DRIVER));
});

// Windows words its message in the player's language, so only its error number is sure to be there.
test('a program Smart App Control blocked says to ask its developer, or to turn it off', async () => {
  const w = await crashWindow(121, 0, ['Die Datei wurde blockiert. (os error 4551)']);
  assert.ok(w.html.includes('Ask the game\'s developer to sign it.'));
  assert.ok(w.html.includes('Or turn Smart App Control off'));
});

test('a "vk:" call that failed with -4 (#1662) is the graphics driver', async () => {
  const w = await crashWindow(70, 1358, ['FATAL: vk: upload submit failed (-4)']);
  assert.ok(w.html.includes(DRIVER));
});

test('a "vk:" call that failed with another number isn\'t the graphics driver', async () => {
  const w = await crashWindow(70, 1358, ['FATAL: vk: upload submit failed (-45)']);
  assert.ok(!w.html.includes(DRIVER));
});

test('a GPU hang limit printed at the start (#1375) isn\'t the graphics driver', async () => {
  const w = await crashWindow(1, 32, ['ico_pc: GPU hang limit 15.0 s (half the watchdog\'s 30 s, at least 2 s; 0 = off): one wait for the GPU this long ends the run as a GPU hang']);
  assert.ok(!w.html.includes(DRIVER));
});

test('a GPU hang after its limit was printed is still the graphics driver', async () => {
  const w = await crashWindow(1, 300, ['GPU hang limit 15.0 s: ends the run as a GPU hang', 'vk: GPU hang: the timeline at 369509']);
  assert.ok(w.html.includes(DRIVER));
});
