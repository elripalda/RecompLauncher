// The tour's steps: what runs in the launcher's own page for each picture. Every step goes where a
// player would (through the page's own click handling), waits until the page is really there
// (the thing it opened is on screen, what was sliding has stopped, the pictures in sight are in),
// and only then answers. The picture is taken after the answer, so it never shows a page half way.
//
// Each piece is the body of an async function (test control's ui_eval): `args` is what the step
// was given, and what it returns goes into the results.
'use strict';

// Put in front of every step.
const PRELUDE = `
const root = document.getElementById('phone');
if (!root || root.hidden) throw new Error('the phone layout is not showing');
// Test control's own mark stays out of the pictures: they show what a player sees.
const mark = document.getElementById('rl-test-badge');
if (mark) mark.style.display = 'none';
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const frame = () => new Promise((ok) => requestAnimationFrame(() => ok()));
const squash = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
const shown = (el) => {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return false;
  const cs = getComputedStyle(el);
  return cs.display !== 'none' && cs.visibility !== 'hidden';
};
const inView = (el) => {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
};
const until = async (test, ms, what) => {
  const end = Date.now() + ms;
  for (;;) {
    const got = test();
    if (got) return got;
    if (Date.now() > end) throw new Error('waited ' + Math.round(ms / 1000) + ' s for ' + what);
    await sleep(100);
  }
};
const layer = (name) => root.querySelector('.ph-' + name);
const isOn = (name) => { const el = layer(name); return !!el && el.classList.contains('on'); };
const bigPicture = () => !!(window.phoneBp && window.phoneBp.on());
// Which way the screen is turned, as the page is told: 0 upright, 90 or -90 sideways.
const turn = () => (typeof window.orientation === 'number' ? window.orientation : screen.orientation ? ((screen.orientation.angle + 180) % 360) - 180 : 0);
const where = () => {
  const tabOn = root.querySelector('.ph-nav button.on');
  const boot = layer('boot');
  return { tab: tabOn ? tabOn.dataset.tab : '', game: isOn('gp'), page: isOn('sp'), search: isOn('so'), sheet: isOn('sheet'), bigPicture: bigPicture(), wall: !!boot && !boot.hidden, width: innerWidth, height: innerHeight };
};
// What moves and then stops (a page sliding in, a sheet coming up) is waited for. What loops for
// good (a spinner, the wall of covers) isn't. Answers how many things were still moving.
const moving = () => (document.getAnimations ? document.getAnimations() : []).filter((a) => {
  if (a.playState !== 'running') return false;
  const timing = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
  return !!timing && Number.isFinite(timing.endTime);
}).length;
const settle = async (ms = 4000) => {
  const end = Date.now() + ms;
  let quiet = 0;
  await frame();
  while (Date.now() < end && quiet < 3) {
    quiet = moving() ? 0 : quiet + 1;
    await sleep(100);
  }
  await frame();
  return moving();
};
// The pictures in sight: waited for, then counted (broken ones couldn't be fetched).
const pictures = async (ms = 6000) => {
  const end = Date.now() + ms;
  const inSight = () => [...root.querySelectorAll('img')].filter((i) => shown(i) && inView(i));
  while (Date.now() < end && inSight().some((i) => !i.complete)) await sleep(150);
  const all = inSight();
  return { inSight: all.length, loading: all.filter((i) => !i.complete).length, broken: all.filter((i) => i.complete && i.naturalWidth === 0).length };
};
// A window of the launcher's that sits over the phone layout (a question, a notice): the picture
// shows it instead of the screen the step went to, so the results say so.
const inFront = () => {
  const box = [...document.querySelectorAll('.scrim')].find((el) => shown(el) && !root.contains(el));
  return box ? squash(box.innerText).slice(0, 120) || 'a window with no words' : '';
};
const done = async (more) => {
  const stillMoving = await settle();
  const pics = await pictures();
  await frame();
  const over = inFront();
  return Object.assign({ stillMoving, pictures: pics, at: where(), turn: turn() }, over ? { inFront: over } : {}, more || {});
};
// Back to the tabs: whatever is over them closes, the way the Back gesture closes it.
const toTabs = async () => {
  if (bigPicture()) { await window.phoneBp.leave(); await until(() => !bigPicture(), 8000, 'Big Picture mode to close'); }
  const over = () => isOn('sheet') || isOn('gp') || isOn('so') || isOn('sp');
  for (let i = 0; i < 8 && over(); i++) {
    if (!window.phoneBack()) break;
    await sleep(550);
  }
};
const tabs = () => [...root.querySelectorAll('.ph-nav [data-tab]')].map((b) => b.dataset.tab);
const view = (k) => document.getElementById('ph-v-' + k);
// A tap on a tab. On an iPhone the bar is iOS's own and its taps arrive as window.iosFrameTab.
const openTab = async (k) => {
  if (!tabs().includes(k)) throw new Error('there is no ' + k + ' tab (the tabs are ' + tabs().join(', ') + ')');
  const on = () => { const b = root.querySelector('.ph-nav button.on'); return !!b && b.dataset.tab === k; };
  if (!on()) {
    if (typeof window.iosFrameTab === 'function') window.iosFrameTab(k);
    else root.querySelector('.ph-nav [data-tab="' + k + '"]').click();
  }
  await until(() => on() && view(k) && view(k).children.length > 0, 15000, 'the ' + k + ' tab to be drawn');
  return view(k);
};
`;

// Asked again and again while the app starts: where the page has got to. Needs nothing of the
// page's own, so it answers from the first moment a page is there.
const PROBE = `
const mark = document.getElementById('rl-test-badge');
if (mark) mark.style.display = 'none';
const root = document.getElementById('phone');
const boot = root ? root.querySelector('.ph-boot') : null;
const phone = !!(window.phoneOn && window.phoneOn());
return {
  ready: document.readyState,
  os: window.__RL_OS__ || '',
  tauri: !!window.__TAURI__,
  phone,
  wall: !!boot && !boot.hidden,
  // The phone layout is up and its start-up screen has gone.
  booted: phone && !!boot && boot.hidden,
  bigScreen: !!document.body && document.body.classList.contains('tv-on'),
};
`;

// Asked when the app never got past its start-up: what the page has on screen, whatever state
// it's in. Like PROBE, it needs nothing of the page's own.
const STUCK = `
const root = document.getElementById('phone');
const boot = root ? root.querySelector('.ph-boot') : null;
const state = typeof S === 'object' && S ? S : {};
const words = (el) => (el ? String(el.innerText || '').replace(/\\s+/g, ' ').trim() : '');
return {
  ready: document.readyState,
  address: location.href,
  htmlClass: document.documentElement.className,
  bodyClass: document.body ? document.body.className : '',
  phone: root ? { hidden: root.hidden, className: root.className } : null,
  startUpScreen: boot ? { hidden: boot.hidden, says: words(boot).slice(0, 200) } : null,
  says: words(document.body).slice(0, 400),
  tauri: !!window.__TAURI__,
  os: window.__RL_OS__ || '',
  stateOs: state.os || '',
  settingsRead: !!state.settings,
  games: state.cat && Array.isArray(state.cat.apps) ? state.cat.apps.length : null,
  offline: !!state.offline,
  innerWidth, innerHeight, devicePixelRatio,
};
`;

// What the page knows about the screen it's on, for the results.
const FACTS = `
const probe = document.createElement('div');
probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
document.body.appendChild(probe);
const pad = getComputedStyle(probe), n = (v) => parseFloat(v) || 0;
const safeArea = { top: n(pad.paddingTop), right: n(pad.paddingRight), bottom: n(pad.paddingBottom), left: n(pad.paddingLeft) };
probe.remove();
const ui = root.querySelector('.ph-ui');
const uiStyle = ui ? getComputedStyle(ui) : null;
const own = (k) => root.style.getPropertyValue(k).trim();
const meta = document.querySelector('meta[name=viewport]');
const state = typeof S === 'object' && S ? S : {};
// iOS's own tab bar, asked through its plugin. Only for what it's already doing, so nothing on
// screen changes: the tab that's on is picked again, and the bar is shown where it is showing
// (with nothing over the tabs). Its tabs command isn't asked: it would set the bar's buttons again.
const ask = (cmd, args) => {
  const asked = window.__TAURI__.core.invoke('ios_frame', { cmd, args }).then((v) => ({ answer: v }), (e) => ({ error: String((e && e.message) || e) }));
  return Promise.race([asked, sleep(5000).then(() => ({ error: 'no answer in 5 s' }))]);
};
const tabOn = root.querySelector('.ph-nav button.on');
const bar = {};
if (tabOn) bar.select = await ask('select', { key: tabOn.dataset.tab });
if (!isOn('sheet') && !isOn('gp') && !isOn('so') && !isOn('sp') && !bigPicture()) bar.show = await ask('show', { visible: true });
return {
  innerWidth, innerHeight,
  devicePixelRatio,
  screen: { width: screen.width, height: screen.height },
  turn: turn(),
  safeArea,
  // What the page made of them: its scale and the room it leaves, in its own pixels.
  page: { scale: own('--z'), top: own('--pt'), bottom: own('--sb'), left: own('--pnl'), right: own('--pnr'), zoom: uiStyle ? uiStyle.zoom : '', transform: uiStyle ? uiStyle.transform : '' },
  htmlClass: document.documentElement.className,
  bodyClass: document.body.className,
  phoneClass: root.className,
  theme: root.dataset.theme || '',
  viewport: meta ? meta.content : '',
  tauri: !!window.__TAURI__,
  os: window.__RL_OS__ || '',
  stateOs: state.os || '',
  version: state.version || '',
  offline: !!state.offline,
  games: state.cat && Array.isArray(state.cat.apps) ? state.cat.apps.length : null,
  tabs: tabs(),
  darkSystem: matchMedia('(prefers-color-scheme: dark)').matches,
  lessMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  iosFrame: bar,
  userAgent: navigator.userAgent,
};
`;

const STEPS = {
  home: `
    await toTabs();
    const v = await openTab('home');
    v.scrollTop = 0;
    return await done({ games: v.querySelectorAll('[data-open]').length });
  `,
  'home-scrolled': `
    const v = view('home');
    const room = v.scrollHeight - v.clientHeight;
    if (room < 40) return await done({ skipped: 'Home is one screen tall: there is nothing to scroll' });
    v.scrollTo(0, Math.min(room, Math.round(v.clientHeight * 0.9)));
    await until(() => v.scrollTop > 0, 3000, 'Home to scroll');
    return await done({ scrolledTo: Math.round(v.scrollTop) });
  `,
  catalog: `
    await toTabs();
    const v = await openTab('catalog');
    await until(() => [...v.querySelectorAll('[data-open]')].some(shown), 30000, 'games to show in the Catalog');
    v.scrollTop = 0;
    return await done({ games: v.querySelectorAll('[data-open]').length });
  `,
  game: `
    const v = view('catalog');
    const cards = [...v.querySelectorAll('[data-open]')];
    const card = cards.find((b) => shown(b) && inView(b)) || cards[0];
    if (!card) throw new Error('the Catalog has no game to open');
    const id = card.dataset.open;
    card.click();
    const gp = layer('gp');
    await until(() => isOn('gp') && gp.querySelector('[data-cta="' + CSS.escape(id) + '"]'), 10000, 'the page of ' + id);
    const name = gp.querySelector('h1, h2');
    return await done({ game: id, name: squash(name ? name.innerText : '') });
  `,
  // The sheet that asks which store installs the games. It is only looked at: nothing here ever
  // presses a store, so no game is sent anywhere.
  'get-sheet': `
    if (!isOn('gp')) throw new Error('no game page is open');
    const gp = layer('gp');
    const picked = (typeof S === 'object' && S && S.settings && S.settings.ui && S.settings.ui.ios_store) || '';
    if (picked) return await done({ skipped: 'a store is already picked (' + picked + '), so Get would send the game to it' });
    const get = [...gp.querySelectorAll('[data-act="install"]')].find(shown);
    const cta = gp.querySelector('[data-cta]');
    if (!get) return await done({ skipped: 'this game has no Get button (its buttons say: ' + squash(cta ? cta.innerText : '').slice(0, 80) + ')' });
    get.click();
    const sheet = layer('sheet');
    const stores = () => [...sheet.querySelectorAll('[data-act="ios-store"]')].filter(shown);
    try {
      await until(() => isOn('sheet') && stores().length > 0, 8000, 'the sheet that asks which store installs the games');
    } catch (e) {
      // Another question can come first (a recomp with several games asks about them).
      const other = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], .modal')].find(shown);
      if (other) return await done({ skipped: 'another question came first: ' + squash(other.innerText).slice(0, 120) });
      throw e;
    }
    return await done({ stores: stores().map((b) => b.dataset.store) });
  `,
  library: `
    await toTabs();
    const v = await openTab('library');
    v.scrollTop = 0;
    return await done({ games: v.querySelectorAll('[data-open]').length });
  `,
  achievements: `
    await toTabs();
    const v = await openTab('ach');
    v.scrollTop = 0;
    return await done();
  `,
  settings: `
    await toTabs();
    const v = await openTab('settings');
    const rows = () => [...v.querySelectorAll('[data-sub="set"][data-k]')];
    await until(() => rows().length > 0, 10000, 'the groups in Settings');
    v.scrollTop = 0;
    return await done({ groups: rows().map((b) => b.dataset.k) });
  `,
  'settings-group': `
    await toTabs();
    const v = await openTab('settings');
    const row = v.querySelector('[data-sub="set"][data-k="' + CSS.escape(args.group) + '"]');
    if (!row) throw new Error('Settings has no group called ' + args.group);
    row.click();
    const sp = layer('sp');
    await until(() => isOn('sp') && sp.children.length > 0, 8000, 'the ' + args.group + ' page of Settings');
    const title = sp.querySelector('h1, h2');
    return await done({ title: squash(title ? title.innerText : '') });
  `,
  search: `
    await toTabs();
    await openTab('home');
    const open = [...root.querySelectorAll('[data-act="search"]')].find(shown);
    if (!open) throw new Error('Home has no Search button');
    open.click();
    const so = layer('so');
    await until(() => isOn('so') && so.querySelector('#ph-q'), 6000, 'Search to open');
    return await done({ typingIn: document.activeElement === so.querySelector('#ph-q') });
  `,
  'search-results': `
    const so = layer('so');
    const box = so ? so.querySelector('#ph-q') : null;
    if (!isOn('so') || !box) throw new Error('Search is not open');
    box.value = args.word;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(300);
    return await done({ word: args.word, results: so.querySelectorAll('#ph-sores [data-open]').length });
  `,
  // Sideways. A simulator can't be turned from the command line, so the app turns itself, the way
  // it does for Big Picture mode (the tab bar plugin's orient). Skipped where the build can't yet.
  'home-landscape': `
    await toTabs();
    const v = await openTab('home');
    v.scrollTop = 0;
    const wide = () => innerWidth > innerHeight;
    if (wide()) return await done({ note: 'the screen is already wider than tall' });
    let answer = null;
    try {
      answer = await window.__TAURI__.core.invoke('ios_frame', { cmd: 'orient', args: { mode: 'landscape' } });
    } catch (e) {
      return await done({ skipped: 'this build cannot turn itself sideways (ios_frame orient: ' + String((e && e.message) || e).slice(0, 120) + ')' });
    }
    try {
      await until(wide, 6000, 'the page to turn sideways');
    } catch (e) {
      return await done({ skipped: 'the page stayed upright after ios_frame orient (it answered ' + JSON.stringify(answer) + ')' });
    }
    await sleep(700);
    return await done();
  `,
  'big-picture': `
    await toTabs();
    await openTab('home');
    const bp = window.phoneBp;
    if (!bp || typeof bp.enter !== 'function') return await done({ skipped: 'this build has no Big Picture mode for phones' });
    bp.enter();
    const box = () => layer('bp');
    await until(() => bp.on() && box() && !box().classList.contains('cover'), 15000, 'Big Picture mode to open');
    await sleep(700);
    return await done({ wide: innerWidth > innerHeight });
  `,
};

// Run without a picture, to put the screen back the way a step found it.
const UPRIGHT = `
  if (bigPicture()) { await window.phoneBp.leave(); await until(() => !bigPicture(), 8000, 'Big Picture mode to close'); }
  if (innerWidth > innerHeight && args.turned) {
    for (const mode of ['portrait', 'any']) {
      try { await window.__TAURI__.core.invoke('ios_frame', { cmd: 'orient', args: { mode } }); } catch (e) { /* this build can't turn itself */ }
      if (mode === 'portrait') await until(() => innerWidth <= innerHeight, 6000, 'the page to turn upright again').catch(() => {});
    }
  }
  await settle();
  return { at: where() };
`;

const code = (name) => PRELUDE + STEPS[name];

// The steps once the app has started, in order, up to Settings: its groups are only known then.
const FIRST = ['home', 'home-scrolled', 'catalog', 'game', 'get-sheet', 'library', 'achievements', 'settings'].map((name) => ({ name, step: name }));

// The rest: a page for each of Settings' groups as the Settings step found them, Search (with
// `word` typed in), then the two that turn the screen sideways.
function rest(groups, word) {
  const list = groups.map((group) => ({ name: 'settings-' + group, step: 'settings-group', args: { group } }));
  list.push({ name: 'search', step: 'search' });
  list.push({ name: 'search-results', step: 'search-results', args: { word } });
  list.push({ name: 'home-landscape', step: 'home-landscape', sideways: true });
  list.push({ name: 'big-picture', step: 'big-picture', sideways: true });
  return list;
}

module.exports = { PROBE, STUCK, FACTS: PRELUDE + FACTS, UPRIGHT: PRELUDE + UPRIGHT, STEPS, code, FIRST, rest };
