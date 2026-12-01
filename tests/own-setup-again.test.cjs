const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// The Manage tab's start rows for one installed game, with the rows around Run Setup Again stubbed.
const rows = (inst, busy = {}) => {
  const run = new Function('S', 't', 'tf', 'esc', 'baseName', 'easyRow', 'programRow', `${fn(app, 'manageStartRows')}; return manageStartRows;`);
  const tf = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
  const baseName = (p) => String(p).split(/[\\/]/).filter(Boolean).pop();
  const S = { os: 'windows', setup: {}, easy: new Set(), running: new Set(busy.running ? ['g'] : []), jobs: busy.job ? { g: {} } : {} };
  return run(S, (x) => x, tf, (x) => x, baseName, () => '', () => '')('g', { path: 'C:\\Recomp\\hookshot', args: '', ...inst }).join('');
};

test('a game with its own setup can open it again from the Manage tab', () => {
  const html = rows({ setup: 'HookshotBuilder.exe' });
  assert.match(html, /<b>Run Setup Again<\/b><span>Opens HookshotBuilder\.exe, the program that sets this game up or builds it\.<\/span>/);
  assert.match(html, /data-act="own-setup" data-id="g">Open</);
});

test('the setup is named by its file, even in a folder inside the game', () => {
  assert.match(rows({ setup: 'tools\\Setup.exe' }), /Opens Setup\.exe,/);
});

test('a game without a setup of its own has no Run Setup Again', () => {
  assert.doesNotMatch(rows({ setup: null }), /own-setup|Run Setup Again/);
});

test('Run Setup Again is gone while the game runs, or installs or updates', () => {
  assert.doesNotMatch(rows({ setup: 'HookshotBuilder.exe' }, { running: true }), /own-setup/);
  assert.doesNotMatch(rows({ setup: 'HookshotBuilder.exe' }, { job: true }), /own-setup/);
});

// Run Setup Again's button, run with invoke answering as the backend does.
async function runAgain(answer) {
  const seen = { setupModal: [], fail: [] };
  const c = vm.createContext({
    S: { setup: { g: { inputs: [] }, other: { inputs: [] } } },
    invoke: async (cmd, args) => { seen.invoke = [cmd, { ...args }]; if (answer) throw answer; },
    setupModal: (id) => { seen.setupModal.push(id); },
    fail: (e) => { seen.fail.push(e); },
    window: {},
  });
  vm.runInContext(`${fn(app, 'runOwnSetup')}\nthis.runOwnSetup = runOwnSetup;`, c);
  await c.runOwnSetup('g');
  return { seen, S: c.S };
}

test('a setup that asks for the copy opens the picker Play opens', async () => {
  const { seen, S } = await runAgain(new Error('NEED_COPY|Your Hookshot disc image.'));
  assert.deepEqual(seen.invoke, ['run_own_setup', { id: 'g' }]);
  assert.deepEqual(seen.setupModal, ['g']);
  assert.equal('g' in S.setup, false);
  assert.equal('other' in S.setup, true);
  assert.deepEqual(seen.fail, []);
});

test('any other answer from Run Setup Again is shown as an error', async () => {
  const err = 'Close the game first.';
  const { seen, S } = await runAgain(err);
  assert.deepEqual(seen.fail, [err]);
  assert.deepEqual(seen.setupModal, []);
  assert.equal('g' in S.setup, true);
});

test('a setup that opens has nothing more to ask', async () => {
  const { seen } = await runAgain(null);
  assert.deepEqual(seen, { setupModal: [], fail: [], invoke: ['run_own_setup', { id: 'g' }] });
});
