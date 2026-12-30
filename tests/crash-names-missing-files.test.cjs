// A game that couldn't start because Windows lacks a DLL: the window names it, and so does every
// report made from it, or its developer only reads "a DLL it needs is missing".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const block = (name) => app.match(new RegExp(`^const ${name} = [^]*?^};$`, 'm'))[0];
const DLL_MISSING = -1073741515;

// Presses one button of the crash window on Windows, for a game with a log that Easy Setup set up,
// and gives what left the launcher: the text on the clipboard, the address opened and the message
// sent. `asked`: what the window asked the core.
async function pressed(button, missing, code = DLL_MISSING) {
  const out = { copied: '', opened: '', sent: '', asked: [] };
  let shown = '', click;
  const answers = { missing_files: { files: missing, runtime: '' }, recent_log: ['game.log', 'starting in /home/marlo/Games'], hide_name: ['game.log', 'starting in ~/Games'] };
  const c = vm.createContext({
    S: { library: { g: { name: 'Harbor', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0', arch: 'x64', looks: {}, easy: new Set(['g']) },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd, args) => {
      out.asked.push(cmd);
      if (cmd === 'open_url') out.opened = decodeURIComponent(args.url).replace(/\+/g, ' ');
      if (cmd === 'send_report') out.sent = args.message;
      return answers[cmd] || null;
    },
    navigator: { clipboard: { writeText: async (text) => { out.copied = text; } } },
    setTimeout: (f, ms) => setTimeout(f, ms).unref(),
    $: () => ({ value: 'It closed at the title screen.' }),
    modal: (html, onClick) => { shown = html; click = onClick; return {}; },
    troubleshootModal() {}, toast() {}, fail(e) { throw e; },
    byId: () => ({ id: 'g', repo: 'dev/harbor' }), isServer: () => false, bootNote: () => '',
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
    goneLine: () => '',
  });
  const lines = ['verKey', 'gameLines', 'noReports', 'isLab', 'isSF', 'isFJ', 'sfName', 'fjPath', 'repoHome', 'repoIssues', 'reportUrl'].map(line).join('\n');
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  vm.runInContext(`${lines}\n${block('ghCrashUrl')}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs: 0, started: 0 });
  assert.ok(shown.includes(`data-x="${button}"`), `the window has the button ${button}`);
  await click({ dataset: { x: button } }, () => {});
  return out;
}

const NAMES = 'a DLL it needs is missing (sound_mixer.dll, video-62.dll)';
const missing = ['sound_mixer.dll', 'video-62.dll'];

test('Copy details names the missing files', async () => {
  assert.ok((await pressed('copy', missing)).copied.includes(NAMES));
});

test('Report on GitHub names the missing files', async () => {
  assert.ok((await pressed('ghreport', missing)).opened.includes(NAMES));
});

test('Report to the Developer names the missing files, on the page and on the clipboard', async () => {
  const { opened, copied } = await pressed('report', missing);
  assert.ok(opened.includes(NAMES));
  assert.ok(copied.includes(NAMES));
});

test('Send it to Ripalda names the missing files', async () => {
  assert.ok((await pressed('send', missing)).sent.includes(NAMES));
});

test('with no name found the reports read as before', async () => {
  const { copied } = await pressed('copy', []);
  assert.ok(copied.includes(`closed with code ${DLL_MISSING}: a DLL it needs is missing after 0 s`));
});

test('another crash is not looked at for missing files', async () => {
  const { copied, asked } = await pressed('copy', missing, 1);
  assert.ok(!copied.includes('sound_mixer.dll'));
  assert.ok(!asked.includes('missing_files'));
});

// Nothing's missing then: a name beside "too old" would send its developer after the wrong file.
test('a file that is too old isn\'t reported with the names of missing ones', async () => {
  const { copied } = await pressed('copy', missing, -1073741511);
  assert.ok(copied.includes('closed with code -1073741511'));
  assert.ok(!copied.includes('sound_mixer.dll'));
});

// The core takes the player's name out of the log (no_name.rs): what leaves the launcher has that one.
test('the log on the clipboard and on both GitHub pages is the one without the player\'s name', async () => {
  const copy = await pressed('copy', missing);
  const ours = await pressed('ghreport', missing);
  const developers = await pressed('report', missing);
  for (const text of [copy.copied, ours.opened, developers.opened, developers.copied]) {
    assert.match(text, /starting in ~\/Games/);
    assert.doesNotMatch(text, /marlo/);
  }
});
