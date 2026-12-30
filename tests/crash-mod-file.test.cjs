const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { assertOpensQuickly } = require('./crash-speed.cjs');

const app = ['app.js', 'setup-said.js'].map((f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8')).join('\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const IN_A_MOD = 'It crashed inside a mod';
const inMod = (mod) => `${IN_A_MOD} (${mod}), not the game itself.`;

// The crash window on Windows for a game that crashed after a minute, with its log: its html.
async function crashWindow(log) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0' },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => null, isServer: () => false, toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'carriesOn', 'stopLines', 'notSetUpYet', 'namedNotReady', 'asksForCopy', 'startedWithoutFiles', 'stoppedEarly', 'logSays', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'gameLines', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code}`, c);
  await c.crashModal({ id: 'g', code: -1073741819, secs: 60, started: 0 });
  return html;
}

const IN_MODS = [
  ['Exception in C:\\Games\\Game\\mods\\BetterCamera\\camera.dll+0x1f20', 'BetterCamera'],
  ['Exception in "C:\\Games\\My Game\\Mods\\Better Camera\\bin\\camera.dll"', 'Better Camera'],
  ['module=D:\\\\Game\\\\mods\\\\BetterCamera\\\\camera.dll', 'BetterCamera'],
  ['#3 /home/player/game/mods/BetterCamera/libcamera.so(+0x1f20)', 'BetterCamera'],
  ['Crashed in /Users/player/game/mods/BetterCamera/libcamera.dylib', 'BetterCamera'],
  ['Exception in C:\\Game\\mods\\.cache\\com.author.BetterCamera.zip\\camera.dll', 'BetterCamera'],
];
for (const [line, mod] of IN_MODS) {
  test(`${JSON.stringify(line)} is a crash inside ${mod}`, async () => {
    assert.ok((await crashWindow(`Started.\n${line}`)).includes(inMod(mod)));
  });
}

test('a mod\'s file at the very start of the log is found too', async () => {
  assert.ok((await crashWindow('C:\\Game\\mods\\BetterCamera\\camera.dll+0x1f20')).includes(inMod('BetterCamera')));
});

for (const line of ['Loaded 0 mods from C:\\Game\\mods\\', 'Read C:\\Game\\mods\\BetterCamera\\settings.json', 'Exception in C:\\Game\\bin\\camera.dll']) {
  test(`${JSON.stringify(line)} isn't a crash inside a mod`, async () => {
    assert.ok(!(await crashWindow(`Started.\n${line}`)).includes(IN_A_MOD));
  });
}

// The window reads up to 64 KB of the log. The search for a mod's file once read a line again from
// every space or slash.
const ODD = [
  ['spaces', ' '.repeat(64000)],
  ['slashes', '/'.repeat(64000)],
  ['slashes after a mod\'s folder', `C:/Game/mods/BetterCamera${'/'.repeat(64000)}`],
];
for (const [what, line] of ODD) {
  test(`a very long line of ${what} doesn't hold up the window`, async () => {
    await assertOpensQuickly(() => crashWindow(`Started. ${line}`));
  });
}
