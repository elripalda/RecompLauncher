// A game that couldn't start because Windows lacks a DLL: the window names it, and so does every
// report made from it, or its developer only reads "a DLL it needs is missing".
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const block = (name) => app.match(new RegExp(`^const ${name} = [^]*?^};$`, 'm'))[0];
const DLL_MISSING = -1073741515;

// Presses one button of the crash window on Windows and gives what left the launcher: the text on
// the clipboard, the address opened and the message sent.
async function pressed(button, missing, code = DLL_MISSING) {
  const out = { copied: '', opened: '', sent: '' };
  let click;
  const answers = { missing_files: missing, open_url: null, pc_specs: null };
  const c = vm.createContext({
    S: { library: { g: { name: 'Harbor', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0', arch: 'x64', looks: {}, homeDirs: { forms: [], names: [] } },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd, args) => {
      if (cmd === 'open_url') out.opened = decodeURIComponent(args.url).replace(/\+/g, ' ');
      if (cmd === 'send_report') out.sent = args.message;
      return answers[cmd] || null;
    },
    navigator: { clipboard: { writeText: async (text) => { out.copied = text; } } },
    setTimeout: (f, ms) => setTimeout(f, ms).unref(),
    $: () => ({ value: 'It closed at the title screen.' }),
    modal: (html, onClick) => { click = onClick; return {}; },
    troubleshootModal() {}, toast() {}, fail(e) { throw e; },
    byId: () => ({ id: 'g', repo: 'dev/harbor' }), isServer: () => false, bootNote: () => '',
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const lines = ['verKey', 'noReports', 'isLab', 'isSF', 'isFJ', 'sfName', 'fjPath', 'repoHome', 'repoIssues', 'reportUrl'].map(line).join('\n');
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn).join('\n');
  vm.runInContext(`${lines}\n${block('ghCrashUrl')}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs: 0, started: 0 });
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
  assert.ok(!(await pressed('copy', missing, 1)).copied.includes('sound_mixer.dll'));
});
