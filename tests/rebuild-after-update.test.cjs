const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('ui/app.js');

// The builds-after-an-update block of app.js (and updateGame, which starts updates), with what it
// reads stubbed: the runs and downloads it starts, the toasts it shows and the windows it opens
// are recorded. A download started shows as a job until the test says it's in (landed).
function harness(library, setup, due) {
  const block = app.slice(app.indexOf('// Builds after an update:'), app.indexOf('async function toggleRebuildAfterUpdate'));
  const updateGame = app.match(/^function updateGame\([^]*?^}/m)[0];
  const act = app.match(/^async function act\([^]*?^}/m)[0];
  // sure: what the player says to "Cancel setup for …?".
  const log = { runs: [], toasts: [], windows: [], downloads: [], asked: 0, sure: () => true };
  const S = { library, setup, setupJobs: {}, running: new Set(), uninstalling: new Set(), jobs: {}, updates: {}, settings: {}, easy: new Set(Object.keys(library)) };
  const SU = { stage: 'steps' };
  const startInstall = (id) => { log.downloads.push(id); S.jobs[id] = { id, phase: 'download' }; return Promise.resolve(); };
  const names = ['S', 'SU', 'loadSetup', 'updateBuildDue', 'prepBlocked', 'newPrepOpts', 'invoke', 'toast', 'tf', 't', 'esc', 'cleanMsg', 'byId', 'render', 'finishUpdate', 'parentId', 'startInstall', 'window', 'forgetSetup', 'renderSide', 'quietCancelled', 'sureToCancelSetup', 'updateOf'];
  const make = new Function(...names, `${block}\n${updateGame}\n${act}; return { act, queueBuild, pumpBuilds, afterUpdate, buildWaits, updateGame, nextInLine, cancelDownload };`);
  const api = make(S, SU, async () => {}, (id) => due.has(id), () => false, (su) => (su.prepare_options || []).filter((o) => o.new),
    (cmd, args) => { log.runs.push([cmd, args.id]); return Promise.resolve(); }, (msg, bad, html) => log.toasts.push(html || msg),
    (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]), (x) => x, (x) => x, (x) => x, () => null, () => {}, (id) => log.windows.push(id),
    (id) => id, startInstall, {}, () => {}, () => {}, () => {}, async () => { log.asked++; return log.sure(); }, (id) => S.updates[id]);
  // Its download is in: as the install event does, the job goes and afterUpdate runs.
  api.landed = async (id) => { delete S.jobs[id]; await api.afterUpdate(id, id); };
  // Its build is over: as the setup event does.
  api.built = (id) => { S.building = null; delete S.setupJobs[id]; api.nextInLine(); };
  // The player presses a button for a game: Cancel Setup on its page, or the ✕ on Downloads.
  api.press = (button, id) => api.act({ dataset: { act: button, id } });
  return { api, log, S, SU };
}
const settle = () => new Promise((ok) => setTimeout(ok, 0));
const copy = (path) => ({ copy: path, inputs: [] });

test('a game with Build Again After Updates on builds right after its update', async () => {
  const { api, log } = harness({ hopper: { rebuild_after_update: true } }, { hopper: copy('/g/hopper') }, new Set(['hopper']));
  await api.afterUpdate('hopper', 'Hopper');
  assert.deepEqual(log.runs, [['setup_copy', 'hopper']]);
});

test('with it off, nothing builds now: Play builds it, and the toast offers nothing', async () => {
  const { api, log } = harness({ hopper: {} }, { hopper: copy('/g/hopper') }, new Set(['hopper']));
  await api.afterUpdate('hopper', 'Hopper');
  assert.deepEqual(log.runs, []);
  assert.deepEqual(log.toasts, ['Hopper is updated.']);
});

test('a game not due a build after its update is only said to be updated', async () => {
  const { api, log } = harness({ hopper: { rebuild_after_update: true } }, { hopper: copy('/g/hopper') }, new Set());
  await api.afterUpdate('hopper', 'Hopper');
  assert.deepEqual(log.runs, []);
  assert.deepEqual(log.toasts, ['Hopper is updated.']);
});

test('several builds wait in a queue and run one at a time', async () => {
  const lib = { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } };
  const { api, log, S } = harness(lib, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a', 'b']));
  await api.afterUpdate('a', 'A');
  await api.afterUpdate('b', 'B');
  assert.deepEqual(log.runs, [['setup_copy', 'a']]);
  assert.ok(api.buildWaits('b'));
  // A's build ended (the setup event clears it): B goes next.
  S.building = null;
  await api.pumpBuilds();
  assert.deepEqual(log.runs, [['setup_copy', 'a'], ['setup_copy', 'b']]);
});

test('two updates landing at once still build one at a time', async () => {
  const lib = { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } };
  const { api, log } = harness(lib, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a', 'b']));
  // Not awaited one by one: the second lands while the first is still reading its game.
  await Promise.all([api.afterUpdate('a', 'A'), api.afterUpdate('b', 'B')]);
  await new Promise((ok) => setTimeout(ok, 0));
  assert.deepEqual(log.runs, [['setup_copy', 'a']]);
  assert.ok(api.buildWaits('b'));
});

test('the next update that builds waits, download and all, for the build before it', async () => {
  const lib = { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } };
  const { api, log, S } = harness(lib, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a', 'b']));
  api.updateGame('a');
  api.updateGame('b');
  await settle();
  assert.deepEqual(log.downloads, ['a']);
  assert.equal(S.jobs.b.held, true);
  await api.landed('a');
  await settle();
  assert.deepEqual(log.runs, [['setup_copy', 'a']]);
  assert.deepEqual(log.downloads, ['a']);
  api.built('a');
  await settle();
  assert.deepEqual(log.downloads, ['a', 'b']);
});

test('a game that builds on Play downloads its update at once', async () => {
  const lib = { a: { rebuild_after_update: true }, c: {} };
  const { api, log } = harness(lib, { a: copy('/g/a'), c: copy('/g/c') }, new Set(['a', 'c']));
  api.updateGame('a');
  api.updateGame('c');
  await settle();
  assert.deepEqual(log.downloads, ['a', 'c']);
});

test('the next update goes as soon as the one before turns out to need the player', async () => {
  const lib = { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } };
  const gone = { copy: null, kept: false, inputs: [] };
  const { api, log } = harness(lib, { a: gone, b: copy('/g/b') }, new Set(['a', 'b']));
  api.updateGame('a');
  api.updateGame('b');
  await settle();
  await api.landed('a');
  await settle();
  assert.deepEqual(log.runs, []);
  assert.deepEqual(log.downloads, ['a', 'b']);
});

test('Cancel takes an update waiting its turn out of line', async () => {
  const lib = { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } };
  const { api, log, S } = harness(lib, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a', 'b']));
  api.updateGame('a');
  api.updateGame('b');
  await settle();
  await api.cancelDownload('b');
  assert.equal(S.jobs.b, undefined);
  await api.landed('a');
  api.built('a');
  await settle();
  assert.deepEqual(log.downloads, ['a']);
});

test('an update waiting its turn waits for its own game\'s setup too', async () => {
  const lib = { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } };
  const { api, log, S } = harness(lib, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a']));
  api.updateGame('a');
  api.updateGame('b');
  await settle();
  await api.landed('a');
  await settle();
  // The player opens B's setup and runs it while A builds.
  S.setupJobs.b = { step: 'queued' };
  api.built('a');
  await settle();
  assert.deepEqual(log.downloads, ['a']);
  api.built('b');
  await settle();
  assert.deepEqual(log.downloads, ['a', 'b']);
});

test('a queued build waits while another setup runs', async () => {
  const { api, log, S } = harness({ a: {} }, { a: copy('/g/a') }, new Set(['a']));
  S.setupJobs.other = { step: 'extras' };
  api.queueBuild('a');
  await api.pumpBuilds();
  assert.deepEqual(log.runs, []);
  delete S.setupJobs.other;
  await api.pumpBuilds();
  assert.deepEqual(log.runs, [['setup_copy', 'a']]);
});

test('a queued build starts after a build that was hidden mid-run, once that one is over', async () => {
  const { api, log, SU } = harness({ a: {} }, { a: copy('/g/a') }, new Set(['a']));
  // Run in Background: the window is gone, and its stage still says it was running.
  Object.assign(SU, { stage: 'run', el: null });
  api.queueBuild('a');
  await api.pumpBuilds();
  assert.deepEqual(log.runs, [['setup_copy', 'a']]);
});

test('a queued build waits while the setup window runs a build', async () => {
  const { api, log, SU } = harness({ a: {} }, { a: copy('/g/a') }, new Set(['a']));
  Object.assign(SU, { stage: 'run', el: {} });
  api.queueBuild('a');
  await api.pumpBuilds();
  assert.deepEqual(log.runs, []);
});

// A builds after its update, B waits for it.
async function oneBuildsOneWaits() {
  const lib = { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } };
  const all = harness(lib, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a', 'b']));
  await all.api.afterUpdate('a', 'A');
  await all.api.afterUpdate('b', 'B');
  all.S.setupJobs.a = { step: 'extras' };
  all.log.runs.length = 0;
  return all;
}

test('Cancel Setup on a game\'s page starts the build waiting behind it', async () => {
  const { api, log, S } = await oneBuildsOneWaits();
  await api.press('setup-cancel', 'a');
  await settle();
  assert.deepEqual(log.runs, [['setup_cancel', 'a'], ['setup_copy', 'b']]);
  assert.equal(S.building, 'b');
});

test('the ✕ on a build on Downloads starts the one waiting behind it', async () => {
  const { api, log } = await oneBuildsOneWaits();
  await api.press('build-cancel', 'a');
  await settle();
  assert.deepEqual(log.runs, [['setup_cancel', 'a'], ['setup_copy', 'b']]);
});

for (const button of ['setup-cancel', 'build-cancel']) {
  test(`${button} asks first: No keeps the build`, async () => {
    const { api, log, S } = await oneBuildsOneWaits();
    log.sure = () => false;
    await api.press(button, 'a');
    assert.deepEqual([log.asked, log.runs, S.building], [1, [], 'a']);
  });

  test(`${button}: a build that ended while the question was up isn't cancelled`, async () => {
    const { api, log } = await oneBuildsOneWaits();
    log.sure = () => { api.built('a'); return true; };
    await api.press(button, 'a');
    await settle();
    assert.deepEqual(log.runs, [['setup_copy', 'b']]);
  });
}

test('a build that only waits leaves the line without a question', async () => {
  const { api, log, S } = await oneBuildsOneWaits();
  await api.press('build-cancel', 'b');
  assert.deepEqual([log.asked, S.buildQ], [0, []]);
});

test('an update waiting for a build that\'s cancelled on its page downloads', async () => {
  const lib = { a: { rebuild_after_update: true }, b: { rebuild_after_update: true } };
  const { api, log, S } = harness(lib, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a', 'b']));
  api.updateGame('a');
  api.updateGame('b');
  await settle();
  await api.landed('a');
  await settle();
  S.setupJobs.a = { step: 'extras' };
  await api.press('setup-cancel', 'a');
  await settle();
  assert.deepEqual(log.downloads, ['a', 'b']);
});

test('with it on, a game that has to ask something first waits for Play', async () => {
  const asks = { copy: '/g/a', inputs: [], prepare_options: [{ id: 'fsr', new: true }] };
  const { api, log } = harness({ a: { rebuild_after_update: true } }, { a: asks }, new Set(['a']));
  await api.afterUpdate('a', 'A');
  assert.deepEqual(log.runs, []);
  assert.deepEqual(log.windows, []);
  const gone = harness({ b: { rebuild_after_update: true } }, { b: { copy: null, kept: false, inputs: [] } }, new Set(['b']));
  await gone.api.afterUpdate('b', 'B');
  assert.deepEqual(gone.log.runs, []);
});

test('a game has the switch in its Manage tab', () => {
  assert.match(app, /data-act="rebuild-up" data-id="\$\{esc\(id\)\}"/);
  assert.match(app, /if \(S\.easy\.has\(id\) && wasInstalled\) afterUpdate\(id, name\);/);
  assert.doesNotMatch(app, /build-now|buildNow/);
});

test('with Build All Games Again After Updates on, a game builds right after its update', async () => {
  const { api, log, S } = harness({ hopper: {} }, { hopper: copy('/g/hopper') }, new Set(['hopper']));
  S.settings.rebuild_after_update_all = true;
  await api.afterUpdate('hopper', 'Hopper');
  assert.equal(log.runs.length, 1);
});

test('with Build All Games Again After Updates on, a game turned off in its Manage tab builds on Play', async () => {
  const { api, log, S } = harness({ a: {}, b: {} }, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a', 'b']));
  S.settings = { rebuild_after_update_all: true, ui: { rebuild_after_update_skip: ['a'] } };
  await api.afterUpdate('a', 'A');
  await api.afterUpdate('b', 'B');
  assert.deepEqual(log.runs, [['setup_copy', 'b']]);
});

test('with Build All Games Again After Updates on, a game being set up isn\'t built a second time', async () => {
  const { api, log, S } = harness({ a: {} }, { a: copy('/g/a') }, new Set(['a']));
  S.settings.rebuild_after_update_all = true;
  S.setupJobs.a = { step: 'extras' };
  await api.afterUpdate('a', 'A');
  assert.deepEqual(log.runs, []);
});

test('with Build All Games Again After Updates on, a waiting update stays in line while its game is set up', async () => {
  const { api, log, S } = harness({ a: {}, b: {} }, { a: copy('/g/a'), b: copy('/g/b') }, new Set(['a']));
  S.settings.rebuild_after_update_all = true;
  api.updateGame('a');
  api.updateGame('b');
  await settle();
  await api.landed('a');
  await settle();
  S.setupJobs.b = { step: 'queued' };
  api.built('a');
  await settle();
  assert.deepEqual(log.downloads, ['a']);
  api.built('b');
  await settle();
  assert.deepEqual(log.downloads, ['a', 'b']);
});
