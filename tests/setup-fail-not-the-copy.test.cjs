// Easy Setup's error screen, on the desktop and in Big Picture. The core says whether the player's
// copy is why a setup stopped (`bad_copy`, on its error event and on a command it refuses). Only then
// is the copy blamed and taken out of its box; anything else (a full drive, the recomp's own step)
// goes back to the steps with the copy as picked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { stepsContext, read } = require('./steps-context.cjs');

const app = read('app.js').replace(/\r\n/g, '\n');
const tv = read('tv.js').replace(/\r\n/g, '\n');
const fn = (name) => (app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm')) || [''])[0];
const line = (name) => app.match(new RegExp(`^(?:const|let) ${name} = .*$`, 'm'))[0];
const tvFn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const UNSIGNED = app.slice(app.indexOf('// Smart App Control stopped a program'), app.indexOf('// The program the player starts the game through'));
const SHARED = [
  ...['SU_ORDER', 'setupEnglish', 'SU_FAIL', 'SETUP_BLOCKED'].map(line), UNSIGNED,
  ...['setupBlocked', 'setupFailed', 'setupFail', 'setupFailHtml', 'setupFailRetry', 'setupFailTitle', 'verifyLine', 'suPump', 'suDraw', 'setupSteps', 'suOtherCopy', 'suAct', 'suBegin'].map(fn),
].join('\n');

const NO_ROOM = 'Setup needs at least 1 GB free on the game\'s drive. Free some up, or move the game to another drive, then try again.';
const DAMAGED = 'Part of it couldn\'t be read (Input/output error). The copy may be damaged.';

// A window on a setup that's running with /game.iso. invoke: what starting it answers.
function page(invoke) {
  const el = { dataset: {}, innerHTML: '', classList: { remove() {} } };
  const c = stepsContext({}, {
    N_: (s) => s, invoke, $: (sel) => (sel === '.modal' || sel.startsWith('.tv-setup') ? el : null), $$: () => [],
    document: { activeElement: null }, byId: () => null, parentId: (id) => id,
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {}, glyph: () => '', sfx() {}, focus() {}, focused: () => null, stage: () => ({}),
    suDrive: { start() {}, stop() {} }, suTickStop() {}, MINMARK: '', suTick() {}, tsTick() {}, SU_TICK: 0, TS_TICK: 0, stepLeft: () => '', setupClosed() {}, stepEvent: (was, ev) => ev, setupWaits: () => false, closeSheet() {},
    MediaArt: require('../ui/media-art.js'), OS_NAME: {}, fmtB: String, toast() {}, ssDraw() {}, runtimeFetch() {}, stepsShell: () => '',
  });
  c.S.setup.g = { inputs: [], prepare_options: [] };
  const run = { id: 'g', stage: 'run', step: 'read', steps: {}, q: [], at: 0, path: '/game.iso', named: { at: 0, copy: '/game.iso' } };
  c.SU = Object.assign({ el: {} }, run);
  c.TS = Object.assign({}, run);
  c.TV = { on: true, sheet: null };
  vm.runInContext(SHARED, c);
  return { c, el };
}

function desktop(invoke) {
  const { c, el } = page(invoke);
  return {
    html: () => el.innerHTML,
    event: (ev) => { c.SU.q.push(ev); c.suPump(); },
    start: () => c.suBegin('/game.iso', true),
    main: () => {
      const act = el.innerHTML.match(/class="btn main big" data-su="([\w-]+)">([^<]*)</);
      return { label: act[2], press: () => c.suAct({ dataset: { su: act[1] } }) };
    },
    state: () => c.SU,
  };
}

function bigPicture(invoke) {
  const { c, el } = page(invoke);
  vm.runInContext(`${tv.match(/^  const TS_ORDER = .*$/m)[0]}\n${['tsDraw', 'tsPump', 'tsBegin', 'tsAgain'].map(tvFn).join('\n')}`, c);
  return {
    html: () => el.innerHTML,
    event: (ev) => { c.TS.q.push(ev); c.tsPump(); },
    start: () => c.tsBegin('/game.iso', true),
    main: () => {
      const label = el.innerHTML.match(/class="tv-btn main"[^>]*><span>([^<]*)</)[1];
      return { label, press: () => c.TV.sheet.items[0].run() };
    },
    state: () => c.TS,
  };
}

for (const [where, open] of [['the desktop', desktop], ['Big Picture', bigPicture]]) {
  test(`${where}: a setup with no room left isn't blamed on the copy`, () => {
    const w = open();
    w.event({ step: 'error', text: NO_ROOM });
    assert.match(w.html(), /<h2>Setup Didn&#39;t Finish<\/h2>/);
    assert.doesNotMatch(w.html(), /That copy didn/);
  });

  test(`${where}: Try Again goes back to the steps with the copy still picked`, () => {
    const w = open();
    w.event({ step: 'error', text: NO_ROOM });
    assert.equal(w.main().label, 'Try Again');
    w.main().press();
    assert.equal(w.state().stage, 'steps');
    assert.equal(w.state().named.copy, '/game.iso');
  });

  test(`${where}: a setup step that stopped keeps the copy too`, () => {
    const w = open();
    w.event({ step: 'error', text: 'Its setup step stopped with code 1.\nninja: not found' });
    assert.match(w.html(), /<h2>Setup Didn&#39;t Finish<\/h2>/);
    w.main().press();
    assert.equal(w.state().named.copy, '/game.iso');
  });

  test(`${where}: a copy that couldn't be read is blamed, and Try Another Copy empties its box`, () => {
    const w = open();
    w.event({ step: 'error', text: DAMAGED, bad_copy: true });
    assert.match(w.html(), /<h2>That copy didn&#39;t work<\/h2>/);
    assert.equal(w.main().label, 'Try another copy');
    w.main().press();
    assert.equal(w.state().stage, 'steps');
    assert.equal(w.state().named.copy, '');
  });

  test(`${where}: a copy turned away before setup starts is blamed as well`, async () => {
    const w = open(async () => { throw { message: 'That file isn\'t there anymore.', bad_copy: true }; });
    await w.start();
    assert.match(w.html(), /That file isn&#39;t there anymore\./);
    assert.match(w.html(), /<h2>That copy didn&#39;t work<\/h2>/);
  });

  test(`${where}: a setup refused for another reason is not`, async () => {
    const w = open(async () => { throw { message: 'Close the game or stop setup first.', bad_copy: false }; });
    await w.start();
    assert.match(w.html(), /Close the game or stop setup first\./);
    assert.match(w.html(), /<h2>Setup Didn&#39;t Finish<\/h2>/);
  });

  test(`${where}: a setup program Windows blocked still only has Close`, () => {
    const w = open();
    w.event({ step: 'error', text: 'SETUP_BLOCKED' });
    assert.match(w.html(), /<h2>Windows Blocked Its Setup Program<\/h2>/);
    assert.equal(w.main().label, 'Close');
  });
}
