// The iPhone simulator tour's steps (tools/ios-sim/steps.cjs): the code that runs in the
// launcher's page. Run here against a page made of stand-ins that count their taps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const steps = require('../tools/ios-sim/steps.cjs');

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

// One element: `found` maps a selector to what querySelector/querySelectorAll give for it.
function element(found = {}, more = {}) {
  const classes = new Set(more.classes || []);
  const el = {
    taps: 0,
    hidden: false,
    isConnected: true,
    dataset: more.dataset || {},
    innerText: more.text || '',
    style: {},
    children: [],
    classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c) },
    getBoundingClientRect: () => ({ width: 100, height: 40, top: 10, left: 10, bottom: 50, right: 110 }),
    querySelectorAll: (q) => [].concat(found[q] || []),
    querySelector: (q) => [].concat(found[q] || [])[0] || null,
    contains: () => true,
    click: () => { el.taps += 1; if (more.onTap) more.onTap(); },
  };
  return el;
}

// A game's page with a Get button. Pressing Get brings up the sheet that asks which store
// installs the games, as on an iPhone with no store picked yet.
function gamePage(picked) {
  const stores = ['altstore', 'sidestore'].map((store) => element({}, { dataset: { store, act: 'ios-store' } }));
  const sheet = element({ '[data-act="ios-store"]': stores });
  const get = element({}, { onTap: () => sheet.classList.add('on') });
  const gp = element({ '[data-act="install"]': [get], '[data-cta]': [element({}, { text: 'Get' })] }, { classes: ['on'] });
  const root = element({ '.ph-gp': gp, '.ph-sheet': sheet, '.ph-nav button.on': element({}, { dataset: { tab: 'catalog' } }) });
  const document = {
    getElementById: (id) => (id === 'phone' ? root : null),
    querySelectorAll: () => [],
    getAnimations: () => [],
  };
  const window = { orientation: 0 };
  const page = { document, window, S: { settings: { ui: { ios_store: picked } } }, innerWidth: 393, innerHeight: 852, getComputedStyle: () => ({ display: 'block', visibility: 'visible' }), requestAnimationFrame: (fn) => setTimeout(fn, 0) };
  return { page, get, stores };
}

// Runs a step's code with the stand-in page as its globals.
function runStep(name, page, args = {}) {
  const names = Object.keys(page);
  return new AsyncFunction(...names, 'args', steps.code(name))(...names.map((n) => page[n]), args);
}

test('the Get sheet step presses Get once and never a store', async () => {
  const { page, get, stores } = gamePage('');
  const got = await runStep('get-sheet', page);
  assert.deepEqual(got.stores, ['altstore', 'sidestore']);
  assert.equal(get.taps, 1);
  assert.deepEqual(stores.map((s) => s.taps), [0, 0]);
  assert.equal(got.at.sheet, true);
});

test('with a store already picked, Get would send the game to it: the step leaves Get alone', async () => {
  const { page, get, stores } = gamePage('sidestore');
  const got = await runStep('get-sheet', page);
  assert.match(got.skipped, /a store is already picked \(sidestore\)/);
  assert.equal(get.taps, 0);
  assert.deepEqual(stores.map((s) => s.taps), [0, 0]);
});

test('a step on a page that isn\'t the phone layout says so instead of guessing', async () => {
  const { page } = gamePage('');
  page.document.getElementById = () => null;
  await assert.rejects(runStep('home', page), /the phone layout is not showing/);
});

test('every step is code a page can run, and the steps come in the order the tour is read', () => {
  for (const name of Object.keys(steps.STEPS)) assert.doesNotThrow(() => new AsyncFunction('args', steps.code(name)), name);
  for (const code of [steps.PROBE, steps.STUCK, steps.FACTS, steps.UPRIGHT]) assert.doesNotThrow(() => new AsyncFunction('args', code));
  const order = [...steps.FIRST, ...steps.rest(['look', 'about'], 'son')];
  assert.deepEqual(order.map((s) => s.name), ['home', 'home-scrolled', 'catalog', 'game', 'get-sheet', 'library', 'achievements', 'settings', 'settings-look', 'settings-about', 'search', 'search-results', 'home-landscape', 'big-picture']);
  assert.ok(order.every((s) => steps.STEPS[s.step]));
  // Only the steps that turn the screen have it turned back after them.
  assert.deepEqual(order.filter((s) => s.sideways).map((s) => s.name), ['home-landscape', 'big-picture']);
});
