// An engine game starts with the program and options its build recorded, so the crash window never
// offers to change its launch options.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const ENGINE = { engine_build: {} };

async function crashWindow(log, game) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1', exe: 'game.exe', ...game } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0' },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => null, isServer: () => false, bootNote: () => '', toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const functions = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn);
  vm.runInContext([line('verKey'), line('noReports'), ...functions].join('\n'), c);
  await c.crashModal({ id: 'g', code: 1, secs: 1, started: 0, said: '' });
  return html;
}

const cases = [
  ['a folder for one of its options', 'Usage: game.exe --game-dir <directory>', 'data-x="gdr"', {}],
  ['the folder a runtime asks for', '--game_data_root was not provided', 'data-x="gdr"', {}],
  ['clearing launch options', 'unknown option: --other', 'data-x="clearopts"', { args: '--other' }],
];
for (const [what, log, button, game] of cases) {
  test(`an engine game's crash window doesn't offer ${what}`, async () => {
    assert.ok((await crashWindow(log, game)).includes(button));
    assert.ok(!(await crashWindow(log, { ...game, ...ENGINE })).includes(button));
  });
}
