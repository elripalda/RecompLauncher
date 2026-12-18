// #716: Big Picture in Steam's Game Mode sat on "Getting ready" while the install went on (or
// ended) behind it. An install the page has heard nothing about for a few seconds is asked after
// (install_jobs), and what the page missed is told to every page as the core would have told it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'ui', 'app.js'), 'utf8');
const from = app.indexOf('const INSTALL_FNS = [];');
const to = app.indexOf('setInterval(catchUpInstalls, 2000);');
assert.ok(from > 0 && to > from, 'the catch-up block is in app.js');
const src = app.slice(from, to) + '\nthis.catchUpInstalls = catchUpInstalls; this.onInstall = onInstall;';

function page(jobs, answer) {
  const asked = [], heard = [], notes = [], c = { refreshed: 0 };
  const ctx = vm.createContext({
    S: { jobs }, ENDED: {}, window: {}, console,
    T: { event: { listen: () => {} } },
    invoke: async (cmd, args) => { if (cmd === 'ui_note') { notes.push(args.text); return null; } asked.push(cmd); return answer; },
    refreshState: async () => { c.refreshed++; },
    render: () => {},
  });
  vm.runInContext(src, ctx);
  ctx.onInstall(({ payload }) => heard.push(payload));
  return { ctx, asked, heard, notes, c };
}
const ago = (ms) => Date.now() - ms;

test('a quiet install the core has moved on with is told where it got to', async () => {
  const p = page({ g: { id: 'g', phase: 'prepare', done: 0, total: 0, at: ago(10000) } }, [{ id: 'g', phase: 'download', done: 5, total: 10 }]);
  await p.ctx.catchUpInstalls();
  assert.deepEqual(p.asked, ['install_jobs']);
  assert.deepEqual(p.heard.map((x) => x.phase), ['download']);
  // The trail says the page missed it, so a reporter's log shows whether messages are lost.
  assert.deepEqual(p.notes, ['Install g: the page missed "download" (it was on "prepare")']);
});

test('an ending the page missed is told, so it leaves Getting ready', async () => {
  const p = page({ g: { id: 'g', phase: 'prepare', done: 0, total: 0, at: ago(10000) } }, [{ id: 'g', phase: 'done', done: 0, total: 0 }]);
  await p.ctx.catchUpInstalls();
  assert.deepEqual(p.heard.map((x) => x.phase), ['done']);
});

test('a step after the download the page missed is told, though the phase is the same', async () => {
  const p = page({ g: { id: 'g', phase: 'unpack', step: 'unpack', done: 0, total: 0, at: ago(10000) } }, [{ id: 'g', phase: 'unpack', step: 'swap', done: 0, total: 0 }]);
  await p.ctx.catchUpInstalls();
  assert.deepEqual(p.heard.map((x) => x.step), ['swap']);
});

test('an install the core no longer knows is let go and the library read again', async () => {
  const jobs = { g: { id: 'g', phase: 'prepare', done: 0, total: 0, at: ago(10000) } };
  const p = page(jobs, []);
  await p.ctx.catchUpInstalls();
  assert.equal(jobs.g, undefined);
  assert.equal(p.c.refreshed, 1);
  assert.deepEqual(p.heard, []);
  assert.equal(p.notes.length, 1);
  assert.match(p.notes[0], /^Install g: the page let go of it/);
});

test('a page that is hearing about its installs, a held update and a plugin download ask nothing', async () => {
  const p = page({
    g: { id: 'g', phase: 'download', done: 1, total: 10, at: ago(500) },
    h: { id: 'h', phase: 'queued', held: true, at: ago(60000) },
    'plugin-x': { id: 'plugin-x', phase: 'prepare', plug: true, at: ago(60000) },
  }, []);
  await p.ctx.catchUpInstalls();
  assert.deepEqual(p.asked, []);
});

test('the same word again is not told twice', async () => {
  const jobs = { g: { id: 'g', phase: 'download', done: 5, total: 10, at: ago(10000) } };
  const p = page(jobs, [{ id: 'g', phase: 'download', done: 5, total: 10 }]);
  await p.ctx.catchUpInstalls();
  assert.deepEqual(p.heard, []);
  assert.deepEqual(p.notes, []);
  assert.ok(Date.now() - jobs.g.at < 1000, 'asked again only after another quiet spell');
});

test('a page whose listener throws still lets the others hear', () => {
  const p = page({}, []);
  const got = [];
  p.ctx.onInstall(() => { throw new Error('boom'); });
  p.ctx.onInstall(({ payload }) => got.push(payload.id));
  const quiet = { error: console.error };
  console.error = () => {};
  try { vm.runInContext("tellInstall({ id: 'g', phase: 'done' })", p.ctx); } finally { console.error = quiet.error; }
  assert.deepEqual(got, ['g']);
});
