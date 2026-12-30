// The crash window speaks the player's language, but what it sends on (to the launcher's tracker
// and to the game's developer) is in English, which they read: the exit code's meaning too.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const ENGLISH = 'it hit a debug breakpoint';
const PORTUGUESE = 'chegou a um ponto de interrupção de depuração';

// The crash window for a game that hit a breakpoint, with the window in Portuguese; Send pressed
// with a note. What the window says, and the message Send sends.
async function crashThenSend() {
  let html = '';
  let onClick = null;
  let sent = null;
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0' },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd, args) => {
      if (cmd === 'recent_log') return ['game.log', 'loading level 1'];
      if (cmd === 'send_report') sent = args.message;
      return null;
    },
    modal: (h, click) => { html = h; onClick = click; return {}; },
    $: (sel) => (sel === '#c-note' ? { value: 'It crashed while loading the first level.' } : null),
    troubleshootModal() {}, byId: () => null, isServer: () => false, toast() {}, fail() {},
    N_: (s) => s, t: (s) => (s === ENGLISH ? PORTUGUESE : s), tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  // 0x80000003: a debug breakpoint, after a long session.
  await c.crashModal({ id: 'g', code: -2147483645, secs: 5734, started: 0 });
  await onClick({ dataset: { x: 'send' }, disabled: false, textContent: '' }, () => {});
  return { html, sent };
}

test('a crash report says what the exit code means in English', async () => {
  const { sent } = await crashThenSend();
  assert.ok(sent.includes(ENGLISH), sent);
  assert.ok(!sent.includes(PORTUGUESE), sent);
});

test('the crash window itself says it in the player\'s language', async () => {
  const { html } = await crashThenSend();
  assert.ok(html.includes(PORTUGUESE));
});
