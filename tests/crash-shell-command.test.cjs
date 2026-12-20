const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setupReads } = require('./steps-context.cjs');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const NO_CMD = 'It runs a command that isn\'t installed on this PC.';
const NO_LIB = 'which isn\'t on this PC. Install it with your system\'s package manager';

// The crash window on Linux for one exit, with the game's log: its html.
async function crashWindow(code, secs, log) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'linux', version: '1.0.0' },
    OS_NAME: { linux: 'Linux' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => null, isServer: () => false, bootNote: () => '', toast() {}, fail() {},
    window: {}, refreshGame() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}\n${setupReads()}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  return html;
}

test('bash\'s "command not found" with code 127 is a command that isn\'t installed', async () => {
  assert.ok((await crashWindow(127, 1, ['./run.sh: line 3: xdelta3: command not found'])).includes(NO_CMD));
});

test('sh\'s "N: name: not found" with code 127 is a command that isn\'t installed', async () => {
  assert.ok((await crashWindow(127, 1, ['./run.sh: 3: xdelta3: not found'])).includes(NO_CMD));
});

test('zsh\'s "command not found: name" with code 127 is a command that isn\'t installed', async () => {
  assert.ok((await crashWindow(127, 1, ['zsh: command not found: xdelta3'])).includes(NO_CMD));
});

test('a library the loader couldn\'t find (also code 127) keeps its own hint', async () => {
  const html = await crashWindow(127, 0, ['./game: error while loading shared libraries: libfoo.so.1: cannot open shared object file: No such file or directory']);
  assert.ok(html.includes(NO_LIB));
  assert.ok(!html.includes(NO_CMD));
});

test('the same words with another code aren\'t taken for the shell\'s', async () => {
  assert.ok(!(await crashWindow(1, 30, ['console: command not found: noclip'])).includes(NO_CMD));
});
