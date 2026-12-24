const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

// Cloud saves are picked once for every game (account.js askCloudAll), not asked game by game
// before Play. A game switched in its Manage tab keeps that until every game is picked for again.
const account = readFileSync(join(__dirname, '../ui/account.js'), 'utf8');
const app = readFileSync(join(__dirname, '../ui/app.js'), 'utf8');
const between = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const cloudOnSrc = app.match(/^const cloudOn = .*$/m)[0];
const askSrc = between(account, 'async function askCloudAll(', 'window.askCloudAll = askCloudAll;');
const playSrc = between(account, 'async function beforeCloudPlay(', 'async function pickCloudSave(');

function cloudOn(ui) {
  return runInNewContext(cloudOnSrc + '\ncloudOn', { S: { settings: { ui } } });
}

function asker({ ui = {}, signedIn = true, setupDone = true, firstRun = false, answer = true } = {}) {
  const calls = [];
  const S = { settings: { ui, setup_done: setupDone }, account: { signedIn }, view: 'home' };
  const ask = runInNewContext(askSrc + '\naskCloudAll', {
    S,
    cloudAsked: false,
    document: { body: { classList: { contains: (c) => c === 'first-run' && firstRun } } },
    noModal: async () => {},
    pickCloudAll: async () => { calls.push('asked'); return answer; },
    setCloudAll: async (v) => { calls.push(['set', v]); },
    toast() {},
    t: String,
    render() {},
  });
  return { calls, ask };
}

test('a game never switched follows the pick for every game', () => {
  assert.equal(cloudOn({})({ cloud: null }), false);
  assert.equal(cloudOn({ cloud_all: true })({ cloud: null }), true);
  assert.equal(cloudOn({ cloud_all: false })({ cloud: null }), false);
});

test('a game switched in its Manage tab keeps that', () => {
  assert.equal(cloudOn({ cloud_all: true })({ cloud: false }), false);
  assert.equal(cloudOn({ cloud_all: false })({ cloud: true }), true);
});

test('signed-in players are asked once and their answer is kept', async () => {
  const { calls, ask } = asker({ answer: false });
  await ask();
  await ask();
  assert.deepEqual(calls, ['asked', ['set', false]]);
});

test('closing the question without an answer keeps nothing', async () => {
  const { calls, ask } = asker({ answer: null });
  await ask();
  assert.deepEqual(calls, ['asked']);
});

test('nobody is asked when signed out, during setup, or after answering', async () => {
  for (const o of [{ signedIn: false }, { setupDone: false }, { firstRun: true }, { ui: { cloud_all: true } }]) {
    const { calls, ask } = asker(o);
    await ask();
    assert.deepEqual(calls, []);
  }
});

test('players who said Don\'t Ask Again to the old question are asked too', async () => {
  const { calls, ask } = asker({ ui: { cloud_ask: false }, answer: true });
  await ask();
  assert.deepEqual(calls, ['asked', ['set', true]]);
});

test('picking for every game makes every game follow it again', async () => {
  const invoked = [];
  const S = { library: { a: { cloud: false }, b: { cloud: true }, c: { cloud: null } }, settings: { ui: {} } };
  const context = {
    S,
    invoke: async (c) => { invoked.push(c); },
    saveUi: async (patch) => { S.settings.ui = Object.assign({}, S.settings.ui, patch); },
    forgetSaveStatus() {},
    fail: assert.fail,
  };
  const set = runInNewContext(between(account, 'async function setCloudAll(', '// Waits until nothing else covers') + '\nsetCloudAll', context);
  await set(true);
  assert.deepEqual(invoked, ['saves_cloud_follow_all']);
  assert.deepEqual(Object.values(S.library).map((g) => g.cloud), [null, null, null]);
  assert.equal(S.settings.ui.cloud_all, true);
});

test('Play asks nothing about cloud saves for a game never switched', async () => {
  const invoked = [];
  const S = { library: { g: { name: 'Game', cloud: null } }, account: { signedIn: true }, settings: { ui: {} } };
  const context = { S, invoke: async (c) => { invoked.push(c); return { action: 'play' }; }, toast() {}, savesChanged() {}, subOf: () => null, fail: assert.fail, t: String, tf: String };
  context.cloudOn = runInNewContext(cloudOnSrc + '\ncloudOn', context);
  const play = runInNewContext(playSrc + '\nbeforeCloudPlay', context);
  assert.equal(await play('g'), true);
  assert.deepEqual(invoked, []);
  S.settings.ui.cloud_all = true;
  assert.equal(await play('g'), true);
  assert.deepEqual(invoked, ['saves_check']);
});

test('Play on a pack game asks the core for its other games\' cloud saves', async () => {
  const invoked = [];
  const S = { library: { 'pack--one': { name: 'One', cloud: true } }, account: { signedIn: true }, settings: { ui: {} } };
  const answers = { saves_check: { action: 'play' } };
  const invoke = async (c, a) => { invoked.push([c, a]); return answers[c]; };
  const context = { S, invoke, toast() {}, savesChanged() {}, subOf: (id) => (id.includes('--') ? {} : null), fail: assert.fail, t: String, tf: String };
  context.cloudOn = runInNewContext(cloudOnSrc + '\ncloudOn', context);
  const play = runInNewContext(playSrc + '\nbeforeCloudPlay', context);
  assert.equal(await play('pack--one'), true);
  assert.equal(JSON.stringify(invoked), JSON.stringify([['saves_check', { id: 'pack--one' }], ['saves_pull_pack', { id: 'pack--one' }]]));
});

test('Play goes on without a word when the pack\'s other saves can\'t be looked at', async () => {
  const S = { library: { 'pack--one': { name: 'One', cloud: true } }, account: { signedIn: true }, settings: { ui: {} } };
  const invoke = async (c) => { if (c === 'saves_pull_pack') throw new Error('no answer'); return { action: 'play' }; };
  const context = { S, invoke, toast() {}, savesChanged() {}, subOf: () => ({}), fail: assert.fail, t: String, tf: String };
  context.cloudOn = runInNewContext(cloudOnSrc + '\ncloudOn', context);
  const play = runInNewContext(playSrc + '\nbeforeCloudPlay', context);
  assert.equal(await play('pack--one'), true);
});

test('a release\'s saves changing reads them again on its games that share them', () => {
  const listenSrc = between(account, 'T.event.listen(\'saves\',', '// A check, upload or download for a game started');
  let handler = null;
  const subs = { 'pack--one': { rid: 'pack', game: { saves: [] } }, 'pack--two': { rid: 'pack', game: { saves: ['{data}/two'] } } };
  const S = { view: 'game', arg: 'pack--one', tab: 'saves', saves: { pack: {}, 'pack--one': {}, 'pack--two': {}, other: {} } };
  const loaded = [];
  const context = {
    S, T: { event: { listen: (_, f) => { handler = f; } } }, idOnPage: (id) => id, subOf: (id) => subs[id] || null,
    loadSaveStatus() {}, loadSaves: (id) => loaded.push(id), loadSavesAll() {},
  };
  runInNewContext(listenSrc, context);
  handler({ payload: { id: 'pack' } });
  assert.deepEqual(Object.keys(S.saves).sort(), ['other', 'pack--two']);
  assert.deepEqual(loaded, ['pack--one']);
});

test('Play says when the cloud save could not be checked', async () => {
  const S = { library: { g: { name: 'Game', cloud: true } }, account: { signedIn: true }, settings: { ui: {} } };
  const context = { S, invoke: async () => ({ action: 'offline' }), toast() {}, savesChanged() {}, subOf: () => null, fail: assert.fail, t: String, tf: String };
  context.cloudOn = runInNewContext(cloudOnSrc + '\ncloudOn', context);
  const play = runInNewContext(playSrc + '\nbeforeCloudPlay', context);
  assert.equal(await play('g'), 'unknown');
});

test('playing without the cloud save tells the core which save the player was asked about', async () => {
  const S = { library: { g: { name: 'Game', cloud: true } }, account: { signedIn: true }, settings: { ui: {} } };
  const cloud = { v: '7', hash: 'progress', made: 100, device: 'Desk-PC' };
  const invoked = [];
  const invoke = async (c, a) => { invoked.push([c, a]); return { action: 'not-restored', why: 'Read-only folder.', cloud }; };
  const context = { S, invoke, ask: async () => 'play', esc: String, toast() {}, savesChanged() {}, subOf: () => null, fail: assert.fail, t: String, tf: String };
  context.cloudOn = runInNewContext(cloudOnSrc + '\ncloudOn', context);
  const play = runInNewContext(playSrc + '\nbeforeCloudPlay', context);
  assert.equal(await play('g'), 'unknown');
  assert.equal(invoked[1][0], 'saves_play_without_cloud');
  assert.equal(JSON.stringify(invoked[1][1]), JSON.stringify({ id: 'g', cloud, why: 'Read-only folder.' }));
});
