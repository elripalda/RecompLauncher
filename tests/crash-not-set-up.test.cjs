const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const SET_UP = 'data-x="copysetup"';
const NOT_SET_UP = 'It started without your game files.';

// The crash window on Windows for one exit of a game Easy Setup sets up, with the game's log: its html.
async function crashWindow(code, secs, log) {
  let html = '';
  const c = vm.createContext({
    S: { library: { g: { name: 'Game', tag: 'v1' } }, settings: { ui: {} }, setup: {}, os: 'windows', version: '1.0.0', easy: new Set(['g']) },
    OS_NAME: { windows: 'Windows' },
    invoke: async (cmd) => (cmd === 'recent_log' ? ['game.log', log.join('\n')] : null),
    modal: (h) => { html = h; return {}; },
    troubleshootModal() {},
    byId: () => null, isServer: () => false, bootNote: () => '', toast() {}, fail() {},
    N_: (s) => s, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code_ = ['codeMeaning', 'evenActs', 'knownFix', 'badVersion', 'updateBroke', 'crashModal'].map(fn).join('\n');
  const lines = ['verKey', 'noReports'].map((k) => app.match(new RegExp(`^const ${k} = .*$`, 'm'))[0]).join('\n');
  vm.runInContext(`${lines}\n${code_}`, c);
  await c.crashModal({ id: 'g', code, secs, started: 0 });
  return html;
}

for (const line of [
  'game: cannot start: The game code isn\'t built yet.',
  'Game isn\'t set up yet: the profile names no game files.',
  'error: no built game to start',
  'The game files were not found',
  'No ROM was given',
  'missing ROM file',
]) {
  test(`"${line}" is a game not set up, and Easy Setup is offered`, async () => {
    const html = await crashWindow(1, 2, [line]);
    assert.ok(html.includes(NOT_SET_UP));
    assert.ok(html.includes(SET_UP));
  });
}

test('a file of the copy it couldn\'t open offers Easy Setup when it sets the game up', async () => {
  const html = await crashWindow(1, 0, ['cannot open the disc image disc/game.iso (use --iso <file>)']);
  assert.ok(html.includes(SET_UP));
});

// Some print their setup status early in a run that then ends for another reason.
test('a setup status early in the log isn\'t taken for the reason it stopped', async () => {
  const log = ['launcher: shown (setup; The game code isn\'t built yet.; kit)', ...Array.from({ length: 10 }, (_, i) => `frame ${i}`), 'CRASH: exception c0000005 at driver.dll+acbf30'];
  const html = await crashWindow(1, 120, log);
  assert.ok(!html.includes(NOT_SET_UP));
  assert.ok(!html.includes(SET_UP));
});
