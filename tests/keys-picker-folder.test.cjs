// Easy Setup's file pickers: a game's copy and its keys each start in the folder they were last in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stepsContext, read } = require('./steps-context.cjs');
const vm = require('node:vm');
const app = read('app.js');
const fn = (name) => (app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm')) || [''])[0];
const line = (name) => (app.match(new RegExp(`^const ${name} = .*`, 'm')) || [''])[0];
const folder = (p) => p.replace(/[\\/][^\\/]*$/, '');

// A player's launcher: `kept` is what it still has after a restart, `starts` where each picker opened.
function launcher(os, kept) {
  const starts = [], answers = [];
  const rows = [{ id: 'game', role: 'game', active: true, extensions: ['xci'] }, { id: 'prod', role: 'key', active: true, extensions: ['keys'] }];
  const c = stepsContext({}, {
    T: { dialog: { open: async (o) => { starts.push(o.defaultPath || ''); return answers.shift(); } } },
    localStorage: { getItem: (k) => (k in kept ? kept[k] : null), setItem: (k, v) => { kept[k] = v; } },
    document: { body: { classList: { contains: () => false } } },
    invoke: async () => ({ inputs: rows }), refreshState: async () => {}, loadSetup: async () => {}, SETUP_ERRORS: {},
    // The launcher's own picker, as fbOpen starts it and fbPick ends it.
    fbOpen: async (opts) => {
      starts.push(c.fbStart(opts, { games: [], quick: [{ kind: 'downloads', path: '/downloads' }], drives: [] }));
      const picked = answers.shift();
      c.fbRemember(opts, folder(picked));
      return picked;
    },
  });
  Object.assign(c.S, { os, settings: { ui: {} }, setup: { g: { inputs: rows } } });
  vm.runInContext([line('FB_LAST'), line('fbKind'), ...['fbLast', 'fbStart', 'fbRemember', 'systemPicker', 'pickFile'].map(fn)].join('\n'), c);
  const pick = async (input, path) => {
    answers.push(path);
    c.S.setup.g = { inputs: rows };
    const ns = {};
    await c.namedInputsAction('g', 'file', input, ns);
    assert.equal(ns.error, '');
    return starts.at(-1);
  };
  return { pick };
}

test('the next game\'s copy starts with the last copy, and its keys with the last keys', async () => {
  const { pick } = launcher('linux', {});
  await pick('game', '/games/harbor.xci');
  await pick('prod', '/mine/keys/prod.keys');
  assert.equal(await pick('game', '/games/orchard.xci'), '/games');
  assert.equal(await pick('prod', '/mine/keys/prod.keys'), '/mine/keys');
});

test('the first keys file starts where the copy was just picked', async () => {
  const { pick } = launcher('linux', {});
  await pick('game', '/games/harbor.xci');
  assert.equal(await pick('prod', '/games/prod.keys'), '/games');
});

test('with Windows\' own picker too, also after the launcher was closed in between', async () => {
  const kept = {};
  const before = launcher('windows', kept);
  await before.pick('game', 'D:\\Games\\harbor.xci');
  await before.pick('prod', 'C:\\Mine\\prod.keys');
  const after = launcher('windows', kept);
  assert.equal(await after.pick('game', 'D:\\Games\\orchard.xci'), 'D:\\Games');
  assert.equal(await after.pick('prod', 'C:\\Mine\\prod.keys'), 'C:\\Mine');
});

test('only the folder of the keys is kept, never the file', async () => {
  const kept = {};
  const { pick } = launcher('linux', kept);
  await pick('prod', '/mine/keys/prod.keys');
  assert.deepEqual(kept, { 'fb-keys': '/mine/keys' });
});
