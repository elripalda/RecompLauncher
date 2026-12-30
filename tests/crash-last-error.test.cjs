const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// The crash window for one exit, with the game's log: the line it shows as "The game's last error".
async function lastError(code, secs, log) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0' },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => null, isServer: () => false, toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  const m = /<p class="fatal-line"><b>[^<]*<\/b><code>([^<]*)<\/code><\/p>/.exec(html);
  return m ? m[1] : '';
}

// #1524, #1536: the error, then the runtime's memory figures it prints after every fatal error.
test('the last error is the runtime\'s error, not the memory figures printed after it', async () => {
  const line = await lastError(70, 1218, [
    'FATAL: vk: vkQueueSubmit2 of a part of value 53161 failed (-4)',
    '[host] FATAL: memory: process 3446 MiB resident, 3363 MiB private; system 13414 of 15078 MiB in use',
  ]);
  assert.equal(line, 'FATAL: vk: vkQueueSubmit2 of a part of value 53161 failed (-4)');
});

test('the older wording of the memory figures is skipped too', async () => {
  const line = await lastError(70, 300, ['FATAL: gpu: device lost', '[host] FATAL: memory: this process 18282 MB, the system 45278 of 53353 MB']);
  assert.equal(line, 'FATAL: gpu: device lost');
});

test('a memory commit that failed is the error, and is shown', async () => {
  const line = await lastError(70, 300, ['FATAL: memory: commit heap 0x1000+0x100000 failed']);
  assert.equal(line, 'FATAL: memory: commit heap 0x1000+0x100000 failed');
});

// #1467: the end of its log as it was printed.
test('a bare "FATAL:" and the older memory line don\'t hide the error before them', async () => {
  const line = await lastError(70, 2522, [
    'FATAL: vk: vkWaitSemaphores failed (-4; device lost?)',
    '[host] fatal: memory commit: this process 12868 MB, the system 56122 of 60705 MB',
    'FATAL:',
  ]);
  assert.equal(line, 'FATAL: vk: vkWaitSemaphores failed (-4; device lost?)');
});

test('a log with only a bare "FATAL:" shows no last error', async () => {
  assert.equal(await lastError(70, 10, ['FATAL:', 'FATAL: ']), '');
});

// #1079: a .NET game's exception, then the calls it came through, more than the last lines looked at.
test('a .NET exception above its list of calls is the last error', async () => {
  const line = await lastError(-1073740791, 3030, [
    'System.InvalidOperationException: unmapped call: 0x800E2E04',
    ...Array.from({ length: 9 }, (_, i) => `   at Harbor.Main.Step${i}(CpuContext c, IMemory m)`),
  ]);
  assert.equal(line, 'System.InvalidOperationException: unmapped call: 0x800E2E04');
});

// What a bare `throw new Exception("…")` gives, as the program's own line and as .NET prints it.
test('a plain System.Exception is the last error too', async () => {
  for (const said of ['System.Exception: stopped here', 'Unhandled exception. System.Exception: stopped here']) {
    const line = await lastError(-532462766, 3030, [said, '   at Harbor.Main.Load()', '   at Harbor.Main.Run()']);
    assert.equal(line, said);
  }
});
