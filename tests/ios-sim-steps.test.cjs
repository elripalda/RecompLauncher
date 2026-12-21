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
    // `vars` are the custom properties the element sets on itself (--pt and the like).
    style: { getPropertyValue: (k) => (more.vars || {})[k] || '' },
    children: [],
    classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c) },
    remove: () => {},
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
  // `inPhone` is what the phone layout finds in itself: a test adds to it (first-time setup, say).
  const inPhone = { '.ph-gp': gp, '.ph-sheet': sheet, '.ph-nav button.on': element({}, { dataset: { tab: 'catalog' } }) };
  const root = element(inPhone, { vars: { '--z': '1.0000', '--pt': '59.00px', '--sb': '34.00px', '--pnl': '0.00px', '--pnr': '0.00px', '--bar': '83.00px' } });
  const document = {
    getElementById: (id) => (id === 'phone' ? root : null),
    querySelectorAll: () => [],
    getAnimations: () => [],
  };
  const window = { orientation: 0 };
  const page = { document, window, S: { settings: { ui: { ios_store: picked } } }, innerWidth: 393, innerHeight: 852, getComputedStyle: () => ({ display: 'block', visibility: 'visible' }), requestAnimationFrame: (fn) => setTimeout(fn, 0) };
  return { page, get, stores, inPhone };
}

// First-time setup on its `step` page, over the page above. Its last button moves it on: to the
// `then` page, or closed (fading first, as the real one does) when there is none. The button
// before it stands for one that would open AltStore or the browser.
function setupPage(step, then) {
  const made = gamePage('');
  const body = element({ h1: element({}, { text: 'Install With' }) }, { dataset: { step } });
  const other = element({}, { text: 'AltStore' });
  let box = null;
  const close = () => {
    box.classList.add('out');
    setTimeout(() => { delete made.inPhone['.ph-fts']; delete made.inPhone['.ph-fts .ph-ftsbody']; }, 150);
  };
  const last = element({}, { text: 'Later', onTap: () => { if (then) body.dataset.step = then; else close(); } });
  const dots = [element(), element({}, { classes: ['on'] }), element()];
  box = element({ '.ph-ftsbody[data-step]': body, '.ph-ftsdots i': dots, '.ph-ftsacts button': [other, last] });
  Object.assign(made.inPhone, { '.ph-fts': box, '.ph-fts .ph-ftsbody': body });
  return Object.assign(made, { box, other, last });
}

// Runs a piece of the tour's code with the stand-in page as its globals.
function runCode(code, page, args = {}) {
  const names = Object.keys(page);
  return new AsyncFunction(...names, 'args', code)(...names.map((n) => page[n]), args);
}
const runStep = (name, page, args) => runCode(steps.code(name), page, args);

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
  for (const code of [steps.PROBE, steps.STUCK, steps.FACTS, steps.UPRIGHT, steps.SETUP_SHOWS, steps.SETUP_NEXT]) assert.doesNotThrow(() => new AsyncFunction('args', code));
  const order = [...steps.FIRST, ...steps.rest(['look', 'about'], 'son')];
  assert.deepEqual(order.map((s) => s.name), ['home', 'home-scrolled', 'catalog', 'game', 'get-sheet', 'library', 'achievements', 'settings', 'settings-look', 'settings-about', 'search', 'search-results', 'home-landscape', 'big-picture']);
  assert.ok(order.every((s) => steps.STEPS[s.step]));
  // Only the steps that turn the screen have it turned back after them.
  assert.deepEqual(order.filter((s) => s.sideways).map((s) => s.name), ['home-landscape', 'big-picture']);
});

test('a step whose screen first-time setup covers says so', async () => {
  const { page } = setupPage('store', 'share');
  const got = await runStep('get-sheet', page);
  assert.equal(got.inFront, 'first-time setup');
});

test('first-time setup that is fading away no longer counts as covering the screen', async () => {
  const { page, box } = setupPage('done');
  box.classList.add('out');
  const got = await runStep('get-sheet', page);
  assert.equal('inFront' in got, false);
});

test('a window of the launcher\'s over the page is told by its first words', async () => {
  const { page } = gamePage('');
  const windowOver = element({}, { text: 'Sign in to keep your saves' });
  windowOver.contains = () => false;
  page.document.querySelectorAll = (q) => (q === '.scrim' ? [windowOver] : []);
  page.document.getElementById('phone').contains = () => false;
  const got = await runStep('get-sheet', page);
  assert.equal(got.inFront, 'a window (Sign in to keep your saves)');
});

test('the step that pictures a page of first-time setup names the page and presses nothing', async () => {
  const { page, other, last } = setupPage('store', 'share');
  const got = await runStep('setup-page', page);
  assert.equal(got.page, 'store');
  assert.equal(got.title, 'Install With');
  assert.equal(got.dot, '2 of 3');
  assert.deepEqual(got.buttons, ['AltStore', 'Later']);
  // Setup is what this picture is of, so it isn't in the picture's way.
  assert.equal('inFront' in got, false);
  assert.deepEqual([other.taps, last.taps], [0, 0]);
  assert.equal(steps.SETUP_PAGE.nameOf(got), 'setup-store');
});

test('first-time setup is moved on with its page\'s last button, and never another', async () => {
  const { page, other, last } = setupPage('store', 'share');
  const got = await runCode(steps.SETUP_NEXT, page);
  assert.deepEqual(got, { pressed: 'Later', closed: false, page: 'share' });
  assert.deepEqual([other.taps, last.taps], [0, 1]);
});

test('the last page\'s button closes first-time setup, and the answer waits until it has gone', async () => {
  const { page, last, inPhone } = setupPage('done');
  const got = await runCode(steps.SETUP_NEXT, page);
  assert.deepEqual(got, { pressed: 'Later', closed: true });
  assert.equal(last.taps, 1);
  assert.equal('.ph-fts' in inPhone, false);
});

test('asked whether first-time setup is up, the page says yes as soon as it is', async () => {
  const { page } = setupPage('hello', 'store');
  page.S = { settings: { setup_done: false } };
  assert.deepEqual(await runCode(steps.SETUP_SHOWS, page, { wait: 4000 }), { showing: true, doneBefore: false });
});

test('where first-time setup never opens, the page says so after the wait, with what the settings say', async () => {
  const { page } = gamePage('');
  page.S = { settings: { setup_done: true } };
  const started = Date.now();
  assert.deepEqual(await runCode(steps.SETUP_SHOWS, page, { wait: 300 }), { showing: false, doneBefore: true });
  assert.ok(Date.now() - started >= 300);
});

// The page above with what FACTS reads: iOS's own answers (kept in `asked`), the safe area as CSS
// has it, and the page's viewport.
function factsPage(answers) {
  const { page } = gamePage('');
  const asked = [];
  const invoke = (cmd, args) => { asked.push([cmd, args]); return answers(args.cmd); };
  Object.assign(page.window, { __TAURI__: { core: { invoke } }, __RL_OS__: 'ios' });
  Object.assign(page.document, {
    createElement: () => element(),
    body: { appendChild: () => {}, className: 'phone-on' },
    documentElement: { className: 'droid ios' },
    querySelector: () => ({ content: 'initial-scale=1,viewport-fit=cover' }),
  });
  page.getComputedStyle = () => ({ display: 'block', visibility: 'visible', paddingTop: '59px', paddingRight: '0px', paddingBottom: '34px', paddingLeft: '0px' });
  Object.assign(page, { devicePixelRatio: 3, screen: { width: 393, height: 852 }, matchMedia: () => ({ matches: true }), navigator: { userAgent: 'a test' } });
  return { page, asked };
}

const IOS_SAYS = { device: { system: 'iOS 26.2', model: 'iPhone18,3' }, edges: { top: 59, left: 0, bottom: 34, right: 0 }, room: { height: 83 } };

test('the facts only ask iOS what it knows: nothing that shows, hides or picks anything', async () => {
  const { page, asked } = factsPage((cmd) => Promise.resolve(IOS_SAYS[cmd]));
  const got = await runCode(steps.FACTS, page);
  assert.deepEqual(asked, [['ios_frame', { cmd: 'device' }], ['ios_frame', { cmd: 'edges' }], ['ios_frame', { cmd: 'room' }]]);
  assert.deepEqual(got.iosFrame, { device: { answer: IOS_SAYS.device }, edges: { answer: IOS_SAYS.edges }, room: { answer: IOS_SAYS.room } });
});

test('the facts have the room the page keeps at each edge and for the tab bar, and what is over the tabs', async () => {
  const { page } = factsPage((cmd) => Promise.resolve(IOS_SAYS[cmd]));
  const got = await runCode(steps.FACTS, page);
  assert.deepEqual(got.safeArea, { top: 59, right: 0, bottom: 34, left: 0 });
  assert.deepEqual([got.page.top, got.page.bottom, got.page.left, got.page.right, got.page.bar], ['59.00px', '34.00px', '0.00px', '0.00px', '83.00px']);
  assert.equal(got.viewport, 'initial-scale=1,viewport-fit=cover');
  // The stand-in page has a game's page open over the tabs.
  assert.equal(got.at.game, true);
  assert.equal(got.inFront, '');
});

test('a command iOS refuses is kept with the facts as an error instead of stopping them', async () => {
  const { page } = factsPage((cmd) => (cmd === 'edges' ? Promise.reject(new Error('no such command')) : Promise.resolve(IOS_SAYS[cmd])));
  const got = await runCode(steps.FACTS, page);
  assert.deepEqual(got.iosFrame.edges, { error: 'no such command' });
  assert.deepEqual(got.iosFrame.room, { answer: { height: 83 } });
});

test('asked where the start-up has got to, the page also says when it began loading and how long ago', async () => {
  const { page } = gamePage('');
  Object.assign(page.document, { readyState: 'complete', body: { classList: { contains: () => false } } });
  page.window.phoneOn = () => true;
  page.performance = { timeOrigin: 1766300000123.4, now: () => 2600.6 };
  const got = await runCode(steps.PROBE, page);
  assert.equal(got.timeOrigin, 1766300000123);
  assert.equal(got.now, 2601);
});
