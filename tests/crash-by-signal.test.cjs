// A game that crashes on Linux or the Mac ends with a signal, told as 128 and its number. The crash
// window says what that means and who can fix it, as it does for Windows' own crash codes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const MEMORY = 'it read or wrote memory it shouldn\'t';
const STOPPED_ITSELF = 'it stopped itself after a serious error';
const TELL_ITS_DEVELOPER = 'btn main" data-x="report"';

// The crash window for one exit after a few minutes of play, with the game's log: its html.
async function crashWindow(os, code, log = ['frame 9000']) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Harbor', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os, version: '1.0.0', looks: {} },
    OS_NAME: { windows: 'Windows', linux: 'Linux', macos: 'Mac' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => ({ id: 'g', repo: 'dev/harbor' }), isServer: () => false, bootNote: () => '', toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
    goneLine: () => '', reportUrl: () => '',
  });
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs: 200, started: 0 });
  return html;
}

for (const [os, code, meaning] of [
  ['linux', 139, MEMORY], ['macos', 139, MEMORY], ['linux', 135, MEMORY], ['macos', 138, MEMORY],
  ['linux', 134, STOPPED_ITSELF], ['macos', 134, STOPPED_ITSELF],
  ['windows', -1073740771, STOPPED_ITSELF], ['windows', -529697949, STOPPED_ITSELF],
]) {
  test(`code ${code} on ${os} is explained, and its developer is who to tell`, async () => {
    const html = await crashWindow(os, code);
    assert.ok(html.includes(`code ${code}: ${meaning}`));
    assert.ok(html.includes(TELL_ITS_DEVELOPER));
  });
}

test('a crash the game reports by its signal is its developer\'s to fix', async () => {
  assert.ok((await crashWindow('linux', 1, ['Guest fault (signal 11) at guest offset 0x160b8'])).includes(TELL_ITS_DEVELOPER));
});

// 137: out of memory, or the player's own Force Quit. 131 and 138: .NET ends with them too.
for (const [os, code] of [['linux', 137], ['linux', 131], ['linux', 138], ['macos', 135], ['windows', 139], ['windows', 134]]) {
  test(`code ${code} on ${os} stays a number`, async () => {
    const html = await crashWindow(os, code);
    assert.ok(html.includes(`code ${code}`));
    assert.ok(!html.includes(MEMORY) && !html.includes(STOPPED_ITSELF));
    assert.ok(!html.includes(TELL_ITS_DEVELOPER));
  });
}
