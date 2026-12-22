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

// A game's page with a Get button. Pressing Get brings up the sheet that sets games up, as on an
// iPhone where that hasn't been done yet. picked: the store that installs the games, ready: they're
// set up.
function gamePage(picked, ready = false) {
  const ways = ['store:altstore', 'store:sidestore'].map((k) => element({}, { dataset: { k, act: 'ios-set' } }));
  const sheet = element({ '[data-act="ios-set"], [data-act="ios-store"]': ways });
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
  const window = { orientation: 0, iosGames: { store: () => picked, ready: () => ready } };
  const page = { document, window, S: { settings: { ui: {} } }, innerWidth: 393, innerHeight: 852, getComputedStyle: () => ({ display: 'block', visibility: 'visible' }), requestAnimationFrame: (fn) => setTimeout(fn, 0) };
  return { page, get, ways, inPhone };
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

test('the Get sheet step presses Get once and nothing on the sheet', async () => {
  const { page, get, ways } = gamePage('');
  const got = await runStep('get-sheet', page);
  assert.deepEqual(got.ways, ['store:altstore', 'store:sidestore']);
  assert.equal(get.taps, 1);
  assert.deepEqual(ways.map((s) => s.taps), [0, 0]);
  assert.equal(got.at.sheet, true);
});

test('with a store already picked, Get would send the game to it: the step leaves Get alone', async () => {
  const { page, get } = gamePage('sidestore');
  const got = await runStep('get-sheet', page);
  assert.match(got.skipped, /a store is already picked \(sidestore\)/);
  assert.equal(get.taps, 0);
});

test('with games set up already, Get would install the game: the step leaves Get alone', async () => {
  const { page, get } = gamePage('', true);
  const got = await runStep('get-sheet', page);
  assert.match(got.skipped, /games are set up already/);
  assert.equal(get.taps, 0);
});

test('a step on a page that isn\'t the phone layout says so instead of guessing', async () => {
  const { page } = gamePage('');
  page.document.getElementById = () => null;
  await assert.rejects(runStep('home', page), /the phone layout is not showing/);
});

test('every step is code a page can run, and the steps come in the order the tour is read', () => {
  for (const name of Object.keys(steps.STEPS)) assert.doesNotThrow(() => new AsyncFunction('args', steps.code(name)), name);
  for (const code of [steps.PROBE, steps.STUCK, steps.FACTS, steps.FACTS_BIG, steps.UPRIGHT, steps.SETUP_SHOWS, steps.SETUP_NEXT]) assert.doesNotThrow(() => new AsyncFunction('args', code));
  const order = [...steps.FIRST, ...steps.rest(['look', 'about'], 'son')];
  assert.deepEqual(order.map((s) => s.name), ['home', 'home-scrolled', 'catalog', 'game', 'get-sheet', 'library', 'achievements', 'settings', 'learn', 'lesson', 'settings-look', 'settings-about', 'search', 'search-results', 'home-landscape', 'big-picture', 'full-bp-home', 'full-bp-library', 'full-bp-catalog', 'full-bp-game', 'full-bp-motion', 'full-bp-cover-flow', 'full-bp-settings', 'home-again']);
  assert.ok(order.every((s) => steps.STEPS[s.step]));
  // Only the steps that turn the screen have it turned back after them. The pages of the
  // big-screen Big Picture stay in it until the last.
  assert.deepEqual(order.filter((s) => s.sideways && !s.stays).map((s) => s.name), ['home-landscape', 'big-picture', 'full-bp-settings']);
  assert.deepEqual(order.filter((s) => s.bigScreen).map((s) => s.facts), ['full-bp-home', 'full-bp-library', 'full-bp-catalog', 'full-bp-game', 'full-bp-motion', 'full-bp-cover-flow', 'full-bp-settings']);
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

// ---------- The big-screen Big Picture ----------

// The phone layout on its Settings tab, and a big-screen Big Picture that isn't up yet. Settings >
// Big Picture has the Phone / Full switch (`style` is what was picked, '' for nothing) and Open Big
// Picture Now, which brings Big Picture up on Home with its start-up screen already gone. Big
// Picture's Settings has "Leave Big Picture mode", which puts the phone layout back and, as tv.js
// does on a phone, takes Full off again.
function bigPage(style, fullByItself = false) {
  const { page, inPhone } = gamePage('');
  const root = page.document.getElementById('phone');
  const ui = { bp_style: style || null };
  page.S = { settings: { ui, data_asked: true } };
  const body = new Set();
  let view = '';
  const inStage = {};
  const stage = element(inStage);
  const tv = element({ '.tv-stage:not(.leaving)': stage });
  tv.hidden = true;
  // A tap on a section's name opens it, and its name is then the lit one.
  const tabs = ['library', 'discover', 'settings'].map((k) => element({}, { dataset: { tab: k } }));
  for (const t of tabs) {
    const k = t.dataset.tab;
    inStage['.tv-tab[data-tab="' + k + '"]'] = t;
    t.click = () => { t.taps += 1; view = k; inStage['.tv-tab.on[data-tab="' + k + '"]'] = t; };
  }
  const leave = element({}, { onTap: () => { tv.hidden = true; root.hidden = false; body.delete('tv-on'); if (ui.bp_style === 'full' && !fullByItself) ui.bp_style = null; } });
  inStage['[data-tvact="leave"]'] = leave;
  // The switch: `on` is which of its two buttons is lit.
  const isFull = () => (ui.bp_style ? ui.bp_style === 'full' : fullByItself);
  const pick = (to) => element({}, { onTap: () => { ui.bp_style = to; } });
  const buttons = { phone: pick('phone'), full: pick('full') };
  buttons.full.classList.contains = (c) => c === 'on' && isFull();
  buttons.phone.classList.contains = (c) => c === 'on' && !isFull();
  const open = element({}, { onTap: () => { tv.hidden = false; root.hidden = true; body.add('tv-on'); view = 'home'; } });
  const sp = element({ '[data-sg="bpstyle"]': element(), '[data-sg="bpstyle"] [data-sgi="0"]': buttons.phone, '[data-sg="bpstyle"] [data-sgi="1"]': buttons.full, '[data-act="tv"]': open });
  sp.children = [open];
  const row = element({}, { onTap: () => sp.classList.add('on') });
  const settings = element({ '[data-sub="set"][data-k="bp"]': row });
  settings.children = [row];
  const tab = element({}, { dataset: { tab: 'settings' } });
  delete inPhone['.ph-gp'];
  delete inPhone['.ph-sheet'];
  Object.assign(inPhone, { '.ph-sp': sp, '.ph-nav [data-tab]': [tab], '.ph-nav button.on': tab });
  page.document.getElementById = (id) => ({ phone: root, tv, 'ph-v-settings': settings })[id] || null;
  page.document.body = { classList: { contains: (c) => body.has(c) } };
  page.CSS = { escape: (text) => text };
  Object.assign(page.window, { tvWhere: () => ({ view, arg: null, starting: false }), phoneOn: () => !root.hidden, phoneBack: () => false });
  return { page, ui, buttons, open, leave, tabs, tv, root };
}

test('the big-screen Big Picture is started the way a player starts it: Full on the switch, then Open Big Picture Now', async () => {
  const { page, ui, buttons, open } = bigPage('');
  const got = await runStep('full-bp-home', page);
  assert.deepEqual([buttons.full.taps, buttons.phone.taps, open.taps], [1, 0, 1]);
  assert.equal(ui.bp_style, 'full');
  // How the switch was goes with the answer, so it can be put back.
  assert.deepEqual(got.changed, { bpStyle: { was: '' } });
  assert.equal(got.styleWas, 'not picked');
  assert.equal(got.at.bigScreen, 'home');
});

test('where Full is on already (an iPad\'s own choice), the switch is left alone', async () => {
  const { page, ui, buttons, open } = bigPage('', true);
  const got = await runStep('full-bp-home', page);
  assert.deepEqual([buttons.full.taps, buttons.phone.taps, open.taps], [0, 0, 1]);
  assert.equal(ui.bp_style, null);
  assert.deepEqual(got.changed, {});
});

test('a big-screen Big Picture that never comes up doesn\'t leave the switch on Full', async () => {
  const { page, ui, buttons, open } = bigPage('');
  // Open Big Picture Now does nothing here. The step's clock runs fast, so its wait is soon over.
  open.click = () => { open.taps += 1; };
  const began = Date.now();
  page.Date = { now: () => began + (Date.now() - began) * 200 };
  await assert.rejects(runStep('full-bp-home', page), /waited 20 s for the big-screen Big Picture to start/);
  assert.equal(buttons.phone.taps, 1);
  assert.equal(ui.bp_style, 'phone');
});

test('a page of the big-screen Big Picture is reached by a tap on its section\'s name', async () => {
  const { page, tabs } = bigPage('');
  await runStep('full-bp-home', page);
  const got = await runStep('full-bp-library', page);
  assert.deepEqual(tabs.map((t) => t.taps), [1, 0, 0]);
  assert.equal(got.at.bigScreen, 'library');
});

test('a page of the big-screen Big Picture asked for while it isn\'t up is skipped, not guessed', async () => {
  const { page, tabs } = bigPage('');
  const got = await runStep('full-bp-catalog', page);
  assert.equal(got.skipped, 'the big-screen Big Picture is not up');
  assert.deepEqual(tabs.map((t) => t.taps), [0, 0, 0]);
});

// The big-screen Big Picture up, where each page change leaves the old page showing through the
// new one for a few frames, as a phone's does while the new one fades in.
async function changingPage() {
  const made = bigPage('');
  const { page, tv } = made;
  await runStep('full-bp-home', page);
  let view = 'home', arg = null;
  page.window.tvWhere = () => ({ view, arg, starting: false });
  const stage = tv.querySelector('.tv-stage:not(.leaving)');
  const stages = [stage];
  tv.getElementsByClassName = () => stages;
  page.getComputedStyle = (el) => ({ display: 'block', visibility: 'visible', opacity: el.fading ? '0.5' : '1' });
  stage.getElementsByTagName = () => [];
  const change = (to, id) => {
    view = to; arg = id || null;
    stages.push({ fading: true });
    setTimeout(() => stages.pop(), 40);
  };
  const inStage = {};
  stage.querySelectorAll = (q) => [].concat(inStage[q] || []);
  stage.querySelector = (q) => [].concat(inStage[q] || [])[0] || null;
  const card = { dataset: { goGame: 'sonic-mania' }, isConnected: true, getBoundingClientRect: () => ({ width: 100, height: 40, top: 10, left: 10, bottom: 50, right: 110 }), click: () => change('game', 'sonic-mania') };
  inStage['[data-go-game]'] = [card];
  inStage['.tv-btn'] = [card];
  for (const k of ['home', 'discover', 'library', 'soon']) {
    const tab = { dataset: { tab: k }, isConnected: true, getBoundingClientRect: card.getBoundingClientRect, click: () => change(k) };
    inStage['.tv-tab[data-tab="' + k + '"]'] = [tab];
    Object.defineProperty(inStage, '.tv-tab.on[data-tab="' + k + '"]', { get: () => (view === k ? [tab] : []) });
  }
  page.KeyboardEvent = class { constructor(type, o) { this.type = type; Object.assign(this, o); } };
  page.document.dispatchEvent = (e) => { if (e.key === 'Escape') change('discover'); };
  page.performance = { now: () => Date.now() };
  page.requestAnimationFrame = (fn) => setTimeout(() => fn(Date.now()), 8);
  return made;
}

test('the page changes are each timed from the moment they are asked for until one page is left', async () => {
  const { page } = await changingPage();
  const got = await runStep('full-bp-motion', page);
  assert.equal(got.game, 'sonic-mania');
  assert.deepEqual(got.motion.map((m) => m.change), ['open-game', 'back', 'to-home', 'to-library', 'to-soon', 'to-home']);
  for (const m of got.motion) {
    assert.ok(m.frames >= 2, JSON.stringify(m));
    assert.ok(m.mixedFrames >= 1, JSON.stringify(m));
    assert.ok(m.longestGap > 0 && m.longestGap < 200, JSON.stringify(m));
    assert.equal(m.loadingAsShown, 0);
  }
  assert.equal(got.at.bigScreen, 'home');
});

test('putting the screen back leaves the big-screen Big Picture by its own Leave row, and says the switch is as it was', async () => {
  const { page, ui, leave, tabs, root } = bigPage('');
  const started = await runStep('full-bp-home', page);
  const got = await runCode(steps.UPRIGHT, page, { turned: true, changed: started.changed });
  assert.equal(leave.taps, 1);
  // Its Settings section, where the row is, was opened by a tap on its name.
  assert.equal(tabs[2].taps, 1);
  assert.equal(root.hidden, false);
  assert.equal(got.at.bigScreen, '');
  assert.equal(ui.bp_style, null);
  assert.deepEqual(got.changed, { bpStyle: null });
});

test('a switch that was on Phone by the player\'s own pick is put back on Phone', async () => {
  const { page, ui, buttons } = bigPage('phone');
  const started = await runStep('full-bp-home', page);
  assert.deepEqual(started.changed, { bpStyle: { was: 'phone' } });
  const got = await runCode(steps.UPRIGHT, page, { turned: true, changed: started.changed });
  assert.equal(buttons.phone.taps, 1);
  assert.equal(ui.bp_style, 'phone');
  assert.deepEqual(got.changed, { bpStyle: null });
});

test('a step that goes to the tabs leaves the big-screen Big Picture first', async () => {
  const { page, leave, root } = bigPage('');
  await runStep('full-bp-home', page);
  const got = await runStep('settings-group', page, { group: 'bp' });
  assert.equal(leave.taps, 1);
  assert.equal(root.hidden, false);
  assert.equal(got.at.page, true);
});

// A page of the big-screen Big Picture with what FACTS_BIG reads. `words` are the elements with
// words on the stage (word() below makes one).
function bigFactsPage(words) {
  const { page, tv } = bigPage('');
  tv.hidden = false;
  const made = factsPage((cmd) => Promise.resolve(Object.assign({}, IOS_SAYS, { room: { height: 0 } })[cmd]));
  const stage = tv.querySelector('.tv-stage:not(.leaving)');
  Object.assign(stage, { offsetWidth: 1951, offsetHeight: 900, className: 'tv-stage short', querySelectorAll: (q) => (q === '*' ? words : []), getBoundingClientRect: () => ({ left: 0, top: 0, right: 852, bottom: 393, width: 852, height: 393 }) });
  tv.getBoundingClientRect = stage.getBoundingClientRect;
  const doc = made.page.document;
  Object.assign(doc, { getElementById: page.document.getElementById, createRange: () => ({ selectNodeContents(node) { this.node = node; }, getBoundingClientRect() { return this.node.box; } }) });
  Object.assign(doc.documentElement, { clientWidth: 852, clientHeight: 393 });
  Object.assign(made.page.window, page.window, { visualViewport: { width: 852, height: 393, scale: 1, offsetLeft: 0, offsetTop: 0 } });
  const plain = made.page.getComputedStyle();
  made.page.getComputedStyle = (el) => Object.assign({}, plain, CSS_PLAIN, (el && el.css) || {});
  Object.assign(made.page, { innerWidth: 852, innerHeight: 393 });
  return made.page;
}
const CSS_PLAIN = { overflowX: 'visible', overflowY: 'visible', opacity: '1', borderTopWidth: '0px', borderTopStyle: 'none', backgroundImage: 'none', backgroundColor: 'rgba(0, 0, 0, 0)' };
// A card or panel: `box` is where it lies on the screen, drawn with a background of its own.
function panel(box, css) {
  const el = element({}, { classes: ['tv-panel'] });
  return Object.assign(el, { tagName: 'DIV', className: 'tv-panel', parentElement: null, css: Object.assign({ backgroundColor: 'rgb(20, 30, 40)' }, css), offsetWidth: box.right - box.left, clientLeft: 0, clientTop: 0, clientWidth: box.right - box.left, clientHeight: box.bottom - box.top, getBoundingClientRect: () => Object.assign({ width: box.right - box.left, height: box.bottom - box.top }, box) });
}
// An element with words of its own: where they end on the screen (`right`, `bottom`), the element's
// own width and how wide its words are laid out, and what is around it.
function word(text, o) {
  const el = element();
  const node = { nodeType: 3, data: text, box: { right: o.right, bottom: o.bottom || 100 } };
  return Object.assign(el, { tagName: 'SPAN', className: o.className || 'name', childNodes: [node], parentElement: o.inside || null, css: o.css || {}, clientWidth: o.width || 0, scrollWidth: o.laidOut || o.width || 0, closest: () => (o.glides ? el : null) });
}

test('the facts of a big-screen page have its size as laid out and as shown, and where its stage lies', async () => {
  const got = await runCode(steps.FACTS_BIG, bigFactsPage([]));
  assert.deepEqual(got.layout, { width: 852, height: 393 });
  assert.deepEqual(got.visual, { width: 852, height: 393, scale: 1, left: 0, top: 0 });
  assert.deepEqual([got.stage.left, got.stage.top, got.stage.right, got.stage.bottom, got.stage.width, got.stage.height], [0, 0, 852, 393, 1951, 900]);
  assert.equal(got.stage.className, 'tv-stage short');
  assert.deepEqual(got.iosFrame.room, { answer: { height: 0 } });
  assert.deepEqual(got.textOut, []);
});

test('words that end inside the panel around them are in their box', async () => {
  const around = panel({ left: 500, top: 50, right: 800, bottom: 300 });
  const got = await runCode(steps.FACTS_BIG, bigFactsPage([word('Twilight Princess', { inside: around, right: 780 })]));
  assert.deepEqual(got.textOut, []);
});

test('words that end past the right edge of the panel around them are listed, with how far', async () => {
  const around = panel({ left: 500, top: 50, right: 800, bottom: 300 });
  const got = await runCode(steps.FACTS_BIG, bigFactsPage([word('Twilight Princess', { inside: around, right: 841.5 })]));
  assert.deepEqual(got.textOut, [{ words: 'Twilight Princess', element: 'span.name', runs: 'past the right edge of div.tv-panel', by: 41.5 }]);
});

test('words that end under the bottom edge of the panel around them are listed', async () => {
  const around = panel({ left: 500, top: 50, right: 800, bottom: 300 });
  const got = await runCode(steps.FACTS_BIG, bigFactsPage([word('improvements.', { inside: around, right: 700, bottom: 312 })]));
  assert.deepEqual(got.textOut, [{ words: 'improvements.', element: 'span.name', runs: 'past the bottom edge of div.tv-panel', by: 12 }]);
});

test('words laid out wider than their own element, which doesn\'t cut them, are listed', async () => {
  const got = await runCode(steps.FACTS_BIG, bigFactsPage([word('3,528 PCs, last 90 days', { right: 700, width: 100, laidOut: 130 })]));
  assert.deepEqual(got.textOut, [{ words: '3,528 PCs, last 90 days', element: 'span.name', runs: 'wider than its own box', by: 30 }]);
});

test('words for a screen reader, in a box cut down to a dot, are left alone', async () => {
  const dot = panel({ left: 500, top: 50, right: 501, bottom: 51 }, { overflowX: 'hidden', overflowY: 'hidden' });
  const got = await runCode(steps.FACTS_BIG, bigFactsPage([word('+7', { inside: dot, right: 520, width: 3, laidOut: 20 })]));
  assert.deepEqual(got.textOut, []);
});

test('words their own element cuts off can\'t be seen running out, and are left alone', async () => {
  const around = panel({ left: 500, top: 50, right: 800, bottom: 300 });
  const cut = word('A long line that ends in dots', { inside: around, right: 900, width: 100, laidOut: 400, css: { overflowX: 'hidden', overflowY: 'hidden' } });
  assert.deepEqual((await runCode(steps.FACTS_BIG, bigFactsPage([cut]))).textOut, []);
});

test('words in a box that scrolls or cuts are left alone: it is meant to hold more than it shows', async () => {
  const around = panel({ left: 500, top: 50, right: 800, bottom: 300 }, { overflowY: 'hidden' });
  const got = await runCode(steps.FACTS_BIG, bigFactsPage([word('Further down the list', { inside: around, right: 700, bottom: 420 })]));
  assert.deepEqual(got.textOut, []);
});

test('a long name Big Picture marks to glide is left alone', async () => {
  const around = panel({ left: 500, top: 50, right: 800, bottom: 300 });
  const got = await runCode(steps.FACTS_BIG, bigFactsPage([word('The Legend of Zelda: Twilight Princess', { inside: around, right: 950, width: 100, laidOut: 400, glides: true })]));
  assert.deepEqual(got.textOut, []);
});
