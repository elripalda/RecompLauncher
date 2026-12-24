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
  ...['SU_ORDER', 'setupEnglish', 'SU_FAIL', 'SETUP_BLOCKED', 'PLAIN_FROM'].map(line), UNSIGNED,
  ...['setupBlocked', 'setupFailed', 'setupFail', 'setupFailHtml', 'setupFailRetry', 'setupFailTitle', 'setupAnotherCopy', 'verifyLine', 'suPump', 'suDraw', 'suLines', 'suAct', 'suBegin', 'suBeginPlain', 'suConvert'].map(fn),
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

// on: the page it's drawn on, when both screens share one.
function desktop(invoke, on = page(invoke)) {
  const { c, el } = on;
  return {
    html: () => el.innerHTML,
    event: (ev) => { c.SU.q.push(ev); c.suPump(); },
    start: () => c.suBegin('/game.iso', true),
    makePlain: () => c.suConvert(),
    main: () => {
      const act = el.innerHTML.match(/class="btn main big" data-su="([\w-]+)">([^<]*)</);
      return { label: act[2], press: () => c.suAct({ dataset: { su: act[1] } }) };
    },
    state: () => c.SU,
    box: () => copyBox(c, c.SU.named),
    pick: (path) => pickCopy(c, c.SU.named, path),
    drop: (path) => c.stepsDrop('g', path, c.SU.named),
    game: c.S,
  };
}

function bigPicture(invoke, on = page(invoke)) {
  const { c, el } = on;
  vm.runInContext(`${tv.match(/^  const TS_ORDER = .*$/m)[0]}\n${['tsDraw', 'tsLines', 'tsPump', 'tsBegin', 'tsBeginPlain', 'tsConvert', 'tsConvLine', 'tsAgain'].map(tvFn).join('\n')}`, c);
  return {
    html: () => el.innerHTML,
    event: (ev) => { c.TS.q.push(ev); c.tsPump(); },
    start: () => c.tsBegin('/game.iso', true),
    makePlain: () => c.tsConvert(),
    main: () => {
      const label = el.innerHTML.match(/class="tv-btn main"[^>]*><span>([^<]*)</)[1];
      return { label, press: () => c.TV.sheet.items[0].run() };
    },
    state: () => c.TS,
    box: () => copyBox(c, c.TS.named),
    pick: (path) => pickCopy(c, c.TS.named, path),
    game: c.S,
  };
}

// The file in the copy's box, drawn from the window's own state.
function copyBox(c, ns) {
  return c.stepsRows('g', c.S.setup.g, ns).find((r) => r.id === 'game').path;
}

// Choose, on the copy's row, answered with `path`.
function pickCopy(c, ns, path) {
  Object.assign(c, { pickFile: async () => path, fail: (e) => { throw e; } });
  return c.stepsAction('g', 'file', 'game', ns);
}

// Set Up with the copy in the box, up to where it stopped, then the error screen's main button.
function stopsWith(w, ev) {
  Object.assign(w.state(), { stage: 'run', step: 'read', path: w.box() });
  w.event(Object.assign({ step: 'error' }, ev));
  w.main().press();
}

// A found copy didn't work, was chosen again (choose: how), and a setup with it stopped for another
// reason. Then another copy is chosen, and that one doesn't work.
async function chosenAgainThenAnother(w, choose) {
  w.game.owned.g = { path: '/game.iso' };
  w.game.setup.g.kind = 'iso';
  stopsWith(w, { text: DAMAGED, bad_copy: true });
  assert.equal(w.box(), '');
  await choose('/game.iso');
  stopsWith(w, { text: NO_ROOM });
  assert.equal(w.box(), '/game.iso');
  await choose('/other.iso');
  stopsWith(w, { text: DAMAGED, bad_copy: true });
}

// A setup with `path`, which its window filled in by itself: nothing was picked in it.
function setUpWith(w, path) {
  Object.assign(w.state(), { stage: 'run', step: 'read', path, named: Object.assign({}, w.state().named, { copy: '' }) });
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

  test(`${where}: a copy found in the player's folders that didn't work stays out of the box`, () => {
    const w = open();
    w.game.owned.g = { path: '/game.iso' };
    w.game.setup.g.kind = 'iso';
    setUpWith(w, '/game.iso');
    w.event({ step: 'error', text: DAMAGED, bad_copy: true });
    w.main().press();
    assert.equal(w.box(), '');
  });

  test(`${where}: a copy used last time that didn't work stays out of the box`, () => {
    const w = open();
    Object.assign(w.game.setup.g, { kind: 'iso', copy: '/game.iso' });
    setUpWith(w, '/game.iso');
    w.event({ step: 'error', text: DAMAGED, bad_copy: true });
    w.main().press();
    assert.equal(w.box(), '');
  });

  test(`${where}: a found copy goes in the box when the one used last time didn't work`, () => {
    const w = open();
    Object.assign(w.game.setup.g, { kind: 'iso', copy: '/used.iso' });
    w.game.owned.g = { path: '/found.iso' };
    setUpWith(w, '/used.iso');
    w.event({ step: 'error', text: DAMAGED, bad_copy: true });
    w.main().press();
    assert.equal(w.box(), '/found.iso');
  });

  test(`${where}: the copy used last time goes back in the box when another one didn't work`, () => {
    const w = open();
    Object.assign(w.game.setup.g, { kind: 'iso', copy: '/used.iso' });
    w.game.owned.g = { path: '/found.iso' };
    setUpWith(w, '/other.iso');
    w.event({ step: 'error', text: DAMAGED, bad_copy: true });
    w.main().press();
    assert.equal(w.box(), '/used.iso');
  });

  test(`${where}: another copy that didn't work either doesn't bring the first one back`, () => {
    const w = open();
    w.game.owned.g = { path: '/game.iso' };
    w.game.setup.g.kind = 'iso';
    setUpWith(w, '/game.iso');
    w.event({ step: 'error', text: DAMAGED, bad_copy: true });
    w.main().press();
    setUpWith(w, '/other.iso');
    w.event({ step: 'error', text: DAMAGED, bad_copy: true });
    w.main().press();
    assert.equal(w.box(), '');
  });

  for (const exists of [false, true]) {
    test(`${where}: a found copy stays out of the box when the plain one ${exists ? 'beside' : 'made from'} it didn't work`, async () => {
      const core = { convert_plan: { dest: '/game.iso', size: 1, exists }, convert_copy: '/game.iso' };
      const w = open(async (cmd) => core[cmd]);
      w.game.owned.g = { path: '/game.rvz' };
      w.game.setup.g.kind = 'iso';
      setUpWith(w, '/game.rvz');
      w.state().stage = 'error';
      await w.makePlain();
      assert.equal(w.state().path, '/game.iso');
      w.event({ step: 'error', text: DAMAGED, bad_copy: true });
      w.main().press();
      assert.equal(w.box(), '');
    });
  }

  test(`${where}: a copy that didn't work goes in the box when the player chooses it again`, async () => {
    const w = open();
    w.game.setup.g.kind = 'iso';
    w.event({ step: 'error', text: DAMAGED, bad_copy: true });
    w.main().press();
    await w.pick('/game.iso');
    assert.equal(w.box(), '/game.iso');
  });

  test(`${where}: a found copy that was chosen again is offered again when another one didn't work`, async () => {
    const w = open();
    await chosenAgainThenAnother(w, w.pick);
    assert.equal(w.box(), '/game.iso');
  });

  test(`${where}: a copy that was chosen again and didn't work again stays out of the box`, async () => {
    const w = open();
    w.game.owned.g = { path: '/game.iso' };
    w.game.setup.g.kind = 'iso';
    stopsWith(w, { text: DAMAGED, bad_copy: true });
    await w.pick('/game.iso');
    stopsWith(w, { text: DAMAGED, bad_copy: true });
    assert.equal(w.box(), '');
  });

  test(`${where}: a found copy is still in the box after a setup that failed for another reason`, () => {
    const w = open();
    w.game.owned.g = { path: '/game.iso' };
    w.game.setup.g.kind = 'iso';
    setUpWith(w, '/game.iso');
    w.event({ step: 'error', text: NO_ROOM });
    w.main().press();
    assert.equal(w.box(), '/game.iso');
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

test('the desktop: a found copy that was dropped in again is offered again when another one didn\'t work', async () => {
  const w = desktop();
  await chosenAgainThenAnother(w, w.drop);
  assert.equal(w.box(), '/game.iso');
});

for (const [made, seen, start, open] of [['the desktop', 'Big Picture', desktop, bigPicture], ['Big Picture', 'the desktop', bigPicture, desktop]]) {
  test(`a plain copy made on ${made} that didn't work keeps the found one out of the box in ${seen} too`, async () => {
    const core = { convert_plan: { dest: '/game.iso', size: 1, exists: false }, convert_copy: '/game.iso' };
    const both = page(async (cmd) => core[cmd]);
    const first = start(null, both);
    // As a setup that runs is opened on the other screen: with the copy it reads.
    const second = open(null, both);
    first.game.owned.g = { path: '/game.rvz' };
    first.game.setup.g.kind = 'iso';
    setUpWith(first, '/game.rvz');
    first.state().stage = 'error';
    await first.makePlain();
    second.event({ step: 'error', text: DAMAGED, bad_copy: true });
    second.main().press();
    assert.equal(second.box(), '');
  });
}
