// Easy Setup keeps a step that's over at once on screen for a moment, so it can be seen. After an
// update the same steps only stand between Play and the game, so there each one goes by as it ends.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { stepsContext, read } = require('./steps-context.cjs');

const app = read('app.js').replace(/\r\n/g, '\n');
const tv = read('tv.js').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tvFn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const UNSIGNED = app.slice(app.indexOf('// Smart App Control stopped a program'), app.indexOf('// The program the player starts the game through'));
const APP = [
  ...['SU_ORDER', 'setupEnglish', 'SU_FAIL', 'SETUP_BLOCKED'].map(line), UNSIGNED,
  ...['setupBlocked', 'setupFailed', 'setupFail', 'setupFailHtml', 'setupFailRetry', 'setupFailTitle', 'verifyLine', 'suLines', 'suPump', 'suAfterCopy', 'suDraw', 'closeSetup'].map(fn),
].join('\n');
const TV = [tv.match(/^  const TS_ORDER = .*$/m)[0], ...['tsDraw', 'tsLines', 'tsPump'].map(tvFn)].join('\n');

// A setup running in its window. The clock only moves to the next thing the page set a time for.
function page(upd) {
  const w = { clock: 0, timers: [], started: [] };
  const el = { dataset: {}, innerHTML: '', classList: { add() {}, remove() {}, replace() {}, contains: () => false } };
  const c = stepsContext({}, {
    N_: (s) => s, invoke: async () => ({ inputs: [], prepare_options: [] }), Date: { now: () => w.clock },
    setTimeout: (run, ms) => { const timer = { run, at: w.clock + ms }; w.timers.push(timer); return timer; },
    clearTimeout: (timer) => { w.timers = w.timers.filter((x) => x !== timer); },
    setInterval() {}, clearInterval() {}, document: { activeElement: null },
    $: (sel) => (sel === '.modal' || sel.startsWith('.tv-setup') ? el : null), $$: () => [],
    byId: () => null, verText: (v) => v, MediaArt: { kindOf: () => '', render: () => '', ghost: () => '' }, MINMARK: '', PLAY: '', SU_TICK: 0, TS_TICK: 0, suTick() {}, tsTick() {},
    stepLeft: () => '', stepEvent: (was, ev) => ev, setupWaits: () => false, setupClosed() {}, suDrive: { start() {}, stop() {} }, suTickStop() {},
    stage: () => ({}), focused: () => null, focus() {}, glyph: () => '', sfx() {}, closeSheet() {},
    playGame: (id) => w.started.push(id),
  });
  c.S.library.g = { name: 'Game', tag: 'v2' };
  const run = () => ({ id: 'g', upd, stage: 'run', step: 'read', steps: {}, q: [], at: 0, path: '/game.iso', extras: true });
  Object.assign(c, { SU: Object.assign(run(), { el: { remove() {} } }), TS: run(), TV: { sheet: null } });
  vm.runInContext(`${APP}\n${read('update-build.js')}\n${TV}`, c);
  w.html = () => el.innerHTML;
  // What the page awaits, then each timer in turn, until there's nothing left to wait for.
  w.runOut = async () => {
    await new Promise(setImmediate);
    const next = w.timers.sort((a, b) => a.at - b.at).shift();
    if (!next) return w.clock;
    w.clock = Math.max(w.clock, next.at);
    next.run();
    return w.runOut();
  };
  return Object.assign(w, { c });
}
const desktop = (upd) => { const w = page(upd); return Object.assign(w, { say: (ev) => { w.c.SU.q.push(ev); w.c.suPump(); } }); };
const bigPicture = (upd) => { const w = page(upd); return Object.assign(w, { say: (ev) => { w.c.TS.q.push(ev); w.c.tsPump(); } }); };

for (const [where, open, held] of [['the desktop', desktop, 4 * 700], ['Big Picture', bigPicture, 4 * 750]]) {
  test(`${where}: only Easy Setup holds steps that are over at once, not an update's build`, async () => {
    const [update, easy] = [open(true), open(false)];
    for (const w of [update, easy]) ['read', 'verify', 'extras', 'setup', 'done'].forEach((step) => w.say({ step, extras: true }));
    assert.equal(await update.runOut(), 0);
    assert.deepEqual(update.started, ['g']);
    assert.equal(await easy.runOut(), held);
    assert.match(easy.html(), /Ready to play/);
  });

  test(`${where}: an update's build that fails at once says why at once`, () => {
    const w = open(true);
    ['read', 'verify', 'extras'].forEach((step) => w.say({ step, extras: true }));
    w.say({ step: 'error', text: 'Its setup step stopped with code 3.\nno space left' });
    assert.match(w.html(), /no space left/);
    assert.deepEqual(w.started, []);
  });
}
