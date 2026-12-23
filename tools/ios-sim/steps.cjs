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
// The big-screen Big Picture (ui/tv.js) takes the phone layout's place while it's up.
const tv = document.getElementById('tv');
const bigScreen = () => !!tv && !tv.hidden;
if (!root || (root.hidden && !bigScreen())) throw new Error('the phone layout is not showing');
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
  return { tab: tabOn ? tabOn.dataset.tab : '', game: isOn('gp'), page: isOn('sp'), search: isOn('so'), sheet: isOn('sheet'), bigPicture: bigPicture(), bigScreen: bigScreen() ? tvAt().view : '', wall: !!boot && !boot.hidden, width: innerWidth, height: innerHeight };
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
  const inSight = () => [...(bigScreen() ? tv : root).querySelectorAll('img')].filter((i) => shown(i) && inView(i));
  while (Date.now() < end && inSight().some((i) => !i.complete)) await sleep(150);
  const all = inSight();
  return { inSight: all.length, loading: all.filter((i) => !i.complete).length, broken: all.filter((i) => i.complete && i.naturalWidth === 0).length };
};
// First-time setup while it's up. A fresh install opens it over Home a moment after the start-up
// screen goes. It keeps the class "out" while it fades away, and by then Home is what shows.
const setupBox = () => {
  const box = layer('fts');
  return box && !box.classList.contains('out') && shown(box) ? box : null;
};
// What sits over the screen a step went to: a window of the launcher's over the phone layout (a
// question, a notice), first-time setup, or a question the big-screen Big Picture asks over its
// page. The picture shows that instead, so the tour doesn't call the step OK. A step whose picture
// is of first-time setup itself says so (of: 'setup').
const inFront = (of) => {
  const box = [...document.querySelectorAll('.scrim')].find((el) => shown(el) && !root.contains(el));
  if (box) return 'a window (' + (squash(box.innerText).slice(0, 120) || 'with no words') + ')';
  if (tvAsking()) return 'a question (' + (squash(tv.querySelector('.tv-sheet').innerText).slice(0, 120) || 'with no words') + ')';
  return of !== 'setup' && setupBox() ? 'first-time setup' : '';
};
const done = async (more, of) => {
  const stillMoving = await settle();
  const pics = await pictures();
  await frame();
  const over = inFront(of);
  return Object.assign({ stillMoving, pictures: pics, at: where(), turn: turn() }, over ? { inFront: over } : {}, more || {});
};
// Back to the tabs: whatever is over them closes, the way the Back gesture closes it. The
// big-screen Big Picture is left first: the tabs aren't there while it's up.
const toTabs = async () => {
  if (bigScreen()) await tvLeave();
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

// ---------- The big-screen Big Picture (ui/tv.js) ----------
// An iPhone gets it when Settings > Big Picture Style is Full, an iPad by its own choice. It is
// walked the way a player with a finger walks it: taps on what its page shows.
const tvAt = () => (window.tvWhere ? window.tvWhere() : { view: '', arg: null, starting: false });
const tvStage = () => (tv ? tv.querySelector('.tv-stage:not(.leaving)') : null);
const tvAsking = () => bigScreen() && !!window.tvSheetOpen && window.tvSheetOpen() && !!tv.querySelector('.tv-sheet');
const tvFind = (q) => { const st = tvStage(); return (st && [...st.querySelectorAll(q)].find(shown)) || null; };
const tvTap = (q, what) => {
  const el = tvFind(q);
  if (!el) throw new Error('Big Picture has no ' + what + ' on this page');
  el.click();
  return el;
};
// Back, as the B button or Esc: the key tv.js listens for.
const tvBack = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
// It is up, and its start-up screen has gone.
const tvUp = () => until(() => bigScreen() && document.body.classList.contains('tv-on') && !tvAt().starting && !!tvStage() && !tv.querySelector('.tv-boot'), 20000, 'the big-screen Big Picture to start');
// Its start-up screen, a second after it began to show: how much of the page it fills (1: all of it),
// or null where there was none by then.
const startUp = async () => {
  const boot = () => tv.querySelector('.tv-boot');
  await until(() => bigScreen() && tvStage(), 20000, 'the big-screen Big Picture to start');
  if (boot()) await sleep(1000);
  if (!boot()) return null;
  const r = boot().getBoundingClientRect(), html = document.documentElement;
  return Math.min(1, r.width / html.clientWidth, r.height / html.clientHeight);
};
// One of its sections, by a tap on its name in the bar. A question left open would swallow the
// tap, so it's closed first, the way Back closes it.
const tvSection = async (k) => {
  if (!bigScreen()) throw new Error('the big-screen Big Picture is not up');
  for (let i = 0; i < 4 && tvAsking(); i++) { tvBack(); await sleep(400); }
  // A game's page and the pages under Settings have no bar: Back first, by their own Back button
  // where they show one.
  const tab = () => tvFind('.tv-tab[data-tab="' + k + '"]');
  for (let i = 0; i < 4 && !tab(); i++) {
    const back = tvFind('[data-tvact="back"]');
    if (back) back.click(); else tvBack();
    await sleep(500);
  }
  const on = () => tvAt().view === k && !!tvFind('.tv-tab.on[data-tab="' + k + '"]');
  if (!on()) tvTap('.tv-tab[data-tab="' + k + '"]', k + ' section');
  await until(on, 10000, 'the ' + k + ' section of Big Picture');
  return tvStage();
};
// A row of its Settings pages that has its choices side by side: a tap on one of them picks it.
// (A tap on the row itself would move on to the next choice instead.)
const tvChoose = async (act, at, what) => {
  const choices = () => { const row = tvFind('[data-tvact="' + act + '"]'); return row ? [...row.querySelectorAll('.tv-seg > span')] : []; };
  const on = () => choices().findIndex((x) => x.classList.contains('on')) === at;
  if (!choices()[at]) throw new Error('Big Picture has no ' + what + ' row with ' + (at + 1) + ' choices on this page');
  if (on()) return;
  choices()[at].click();
  await until(on, 8000, what + ' to change');
};
// A game's page, by a tap on its cover on the page that's up. In Cover Flow the first tap on a
// cover that isn't in front only brings it to the front, so it may take two.
const gameOpen = async (id) => {
  const there = () => tvAt().view === 'game' && tvAt().arg === id && !!tvFind('.tv-btn');
  for (let i = 0; i < 2 && !there(); i++) {
    tvTap('[data-go-game="' + CSS.escape(id) + '"]', 'cover of ' + id);
    await until(there, i ? 10000 : 3000, 'the page of ' + id + ' in Big Picture').catch((e) => { if (i) throw e; });
  }
};
const LIB_VIEWS = ['', 'wide', 'list', 'flow'];
const uiNow = () => (typeof S === 'object' && S && S.settings && S.settings.ui) || {};
const libViewTo = async (view) => {
  await tvSection('settings');
  tvTap('[data-tvact="custom"]', 'Customization row');
  await until(() => tvAt().view === 'custom', 8000, 'the Customization page of Big Picture');
  await tvChoose('libview', LIB_VIEWS.indexOf(view), 'Library View');
  await until(() => (uiNow().tv_view || '') === view, 8000, 'Library View to be saved');
};
// What the Cover Flow step changed, put back (args.changed, as the steps answered): the Library's
// view, and the game it added to the Library. Answers what is no longer changed.
const coverFlowBack = async (changed) => {
  const undone = {};
  const c = changed || {};
  if (!bigScreen()) return undone;
  if (c.libView && (uiNow().tv_view || '') !== c.libView.was) await libViewTo(c.libView.was);
  if (c.libView) undone.libView = null;
  const id = c.saved ? c.saved.id : '';
  if (id && (uiNow().saved || {})[id]) {
    await tvSection('library');
    await gameOpen(id);
    await settle();
    tvTap('[data-tvact="unsave"]', 'Saved button');
    await until(() => !(uiNow().saved || {})[id], 8000, id + ' to leave the Library');
  }
  if (c.saved) undone.saved = null;
  return undone;
};
const phoneUp = () => !bigScreen() && !root.hidden && !!(window.phoneOn && window.phoneOn());
// Out of it the way a player goes: Settings, then "Leave Big Picture mode".
const tvLeave = async () => {
  await tvUp();
  await tvSection('settings');
  tvTap('[data-tvact="leave"]', '"Leave Big Picture mode" row');
  await until(phoneUp, 12000, 'the big-screen Big Picture to close');
  await settle();
};
// Settings > Big Picture in the phone layout, where the Phone / Full switch is. Null where
// Settings has no such page.
const styleNow = () => uiNow().bp_style || '';
const stylePage = async () => {
  await toTabs();
  const v = await openTab('settings');
  const row = v.querySelector('[data-sub="set"][data-k="bp"]');
  if (!row) return null;
  row.click();
  const sp = layer('sp');
  await until(() => isOn('sp') && sp.querySelector('[data-sg="bpstyle"]'), 8000, 'the Big Picture page of Settings');
  return sp;
};
const styleTap = async (sp, style) => {
  sp.querySelector('[data-sg="bpstyle"] [data-sgi="' + (style === 'full' ? 1 : 0) + '"]').click();
  await until(() => styleNow() === style, 8000, 'Big Picture Style to be saved as ' + style);
};
// Big Picture Style as it was before the tour picked Full (changed.bpStyle.was). tv.js takes Full
// off a phone-sized screen itself when Big Picture is left, so mostly there is nothing to do. The
// switch has no "not picked": where that is what it was and Full is still on, Phone is picked,
// which is what such a device does by itself (Full is only ever picked where it wasn't on).
const styleBack = async (changed) => {
  const c = (changed || {}).bpStyle;
  if (!c) return {};
  if (styleNow() === c.was || (c.was === '' && styleNow() !== 'full')) return { bpStyle: null };
  const sp = await stylePage();
  if (sp) await styleTap(sp, 'phone');
  await toTabs();
  return { bpStyle: null };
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
  // When the page began loading, on the clock the simulator shares with the Mac, and how long ago
  // that was: the results say where a slow start's time went.
  timeOrigin: Math.round(performance.timeOrigin),
  now: Math.round(performance.now()),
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

// Read by both kinds of facts: the safe area as CSS has it, and what iOS itself says.
const SCREEN = `
const probe = document.createElement('div');
probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
document.body.appendChild(probe);
const pad = getComputedStyle(probe), n = (v) => parseFloat(v) || 0;
const safeArea = { top: n(pad.paddingTop), right: n(pad.paddingRight), bottom: n(pad.paddingBottom), left: n(pad.paddingLeft) };
probe.remove();
const meta = document.querySelector('meta[name=viewport]');
const state = typeof S === 'object' && S ? S : {};
// What iOS itself says: the device, the safe area (edges) and the tab bar's height right now
// (room, 0 while it's hidden), in points. Only commands that read are asked. A look must not change
// the screen: asking the bar to show, as this once did, brought it up over first-time setup.
const ask = (cmd) => {
  const asked = window.__TAURI__.core.invoke('ios_frame', { cmd }).then((v) => ({ answer: v }), (e) => ({ error: String((e && e.message) || e) }));
  return Promise.race([asked, sleep(5000).then(() => ({ error: 'no answer in 5 s' }))]);
};
const iosFrame = {};
for (const cmd of ['device', 'edges', 'room']) iosFrame[cmd] = await ask(cmd);
`;

// What the page knows about the screen it's on, for the results.
const FACTS = SCREEN + `
const ui = root.querySelector('.ph-ui');
const uiStyle = ui ? getComputedStyle(ui) : null;
const own = (k) => root.style.getPropertyValue(k).trim();
return {
  innerWidth, innerHeight,
  devicePixelRatio,
  screen: { width: screen.width, height: screen.height },
  turn: turn(),
  safeArea,
  // What the page made of them: its scale and the room it leaves at each edge and for iOS's tab
  // bar, in its own pixels.
  page: { scale: own('--z'), top: own('--pt'), bottom: own('--sb'), left: own('--pnl'), right: own('--pnr'), bar: own('--bar'), zoom: uiStyle ? uiStyle.zoom : '', transform: uiStyle ? uiStyle.transform : '' },
  // What is over the tabs, if anything: the tab bar steps aside for it.
  at: where(),
  inFront: inFront(),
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
  iosFrame,
  userAgent: navigator.userAgent,
};
`;

// The same for a page of the big-screen Big Picture: how big the page is laid out, how much of it
// the screen shows, where its stage (the page it draws, scaled to fit) really lies, and the words
// that run out of their box.
const FACTS_BIG = SCREEN + `
const round = (v) => Math.round(v * 100) / 100;
const box = (el) => { const r = el.getBoundingClientRect(); return { left: round(r.left), top: round(r.top), right: round(r.right), bottom: round(r.bottom) }; };
const st = tvStage();
const html = document.documentElement;
const vv = window.visualViewport;
// Words count as out of their box in two ways. Wider than their own element, which doesn't cut
// them (so they are drawn over what is beside it). Or past the right or bottom edge of the card
// or panel they sit in: the nearest thing around them with a border or a background of its own.
// Left alone: what a box cuts off or scrolls (it can't be seen running out), and the long names
// tv.js marks to glide when they're picked (.long, .glide).
const SLACK = 1;
const clips = (cs) => cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
const drawn = (cs) => (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') || cs.backgroundImage !== 'none' || !/^(transparent|rgba\\(0, 0, 0, 0\\))$/.test(cs.backgroundColor);
const boxAround = (el) => {
  for (let up = el.parentElement; up && up !== st; up = up.parentElement) {
    const cs = getComputedStyle(up);
    if (clips(cs)) return null;
    if (drawn(cs)) return up;
  }
  return null;
};
// In a box cut down to a dot: words for a screen reader, which nobody sees.
const unseen = (el) => {
  for (let up = el.parentElement; up && up !== st; up = up.parentElement) if (up.offsetWidth <= 1 && clips(getComputedStyle(up))) return true;
  return false;
};
// The inside of a box (its padding box), on the screen: the stage is drawn scaled.
const inside = (el) => {
  const r = el.getBoundingClientRect();
  const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
  return { right: r.left + (el.clientLeft + el.clientWidth) * k, bottom: r.top + (el.clientTop + el.clientHeight) * k };
};
// Where an element's own words end on the screen (not those of the elements inside it).
const wordsEnd = (el) => {
  const end = { right: -Infinity, bottom: -Infinity };
  for (const c of el.childNodes) {
    if (c.nodeType !== 3 || !c.data.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(c);
    const r = range.getBoundingClientRect();
    end.right = Math.max(end.right, r.right);
    end.bottom = Math.max(end.bottom, r.bottom);
  }
  return end;
};
const ownWords = (el) => squash([...el.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data).join(' ')).slice(0, 80);
const named = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
const textOut = () => {
  const out = [];
  for (const el of st.querySelectorAll('*')) {
    if (out.length >= 12) break;
    const words = ownWords(el);
    if (!words || !shown(el) || el.closest('.long, .glide, .tv-sheet, [aria-hidden="true"]')) continue;
    const cs = getComputedStyle(el);
    if (clips(cs) || parseFloat(cs.opacity) === 0 || unseen(el)) continue;
    const wider = el.clientWidth > 0 ? el.scrollWidth - el.clientWidth : 0;
    if (wider > SLACK) { out.push({ words, element: named(el), runs: 'wider than its own box', by: wider }); continue; }
    const around = boxAround(el);
    if (!around) continue;
    const end = wordsEnd(el), room = inside(around);
    const right = round(end.right - room.right), bottom = round(end.bottom - room.bottom);
    if (right > SLACK) out.push({ words, element: named(el), runs: 'past the right edge of ' + named(around), by: right });
    else if (bottom > SLACK) out.push({ words, element: named(el), runs: 'past the bottom edge of ' + named(around), by: bottom });
  }
  return out;
};
return {
  innerWidth, innerHeight,
  devicePixelRatio,
  screen: { width: screen.width, height: screen.height },
  turn: turn(),
  safeArea,
  // The size the page is laid out at, and how much of it the screen shows. They are the same
  // unless the page's scale is not the one it was laid out for.
  layout: { width: html.clientWidth, height: html.clientHeight },
  visual: vv ? { width: round(vv.width), height: round(vv.height), scale: round(vv.scale), left: round(vv.offsetLeft), top: round(vv.offsetTop) } : null,
  viewport: meta ? meta.content : '',
  tv: box(tv),
  // The stage: where it lies on the screen, and its own size before it's scaled to fit.
  stage: st ? Object.assign(box(st), { width: st.offsetWidth, height: st.offsetHeight, className: st.className, transform: st.style.transform, zoom: st.style.zoom, cut: st.style.getPropertyValue('--cut').trim() }) : null,
  textOut: st ? textOut() : [],
  view: tvAt(),
  at: where(),
  inFront: inFront(),
  htmlClass: html.className,
  bodyClass: document.body.className,
  os: window.__RL_OS__ || '',
  offline: !!state.offline,
  iosFrame,
  userAgent: navigator.userAgent,
};
`;

// Asked once the start-up screen has gone: is first-time setup up? A fresh install opens it about
// half a second later, so it's given a moment (args.wait) to show. What the settings say is passed
// on too, so the results can tell "done before" from "due, and never opened".
const SETUP_SHOWS = `
const end = Date.now() + args.wait;
while (!setupBox() && Date.now() < end) await sleep(100);
const state = typeof S === 'object' && S ? S : {};
return { showing: !!setupBox(), doneBefore: state.settings ? !!state.settings.setup_done : null };
`;

// Moves first-time setup on from the page it's on, with no picture. Only ever the page's last
// button: that one just moves on (Get Started, Later, Continue, Not Now), and on the last page it
// closes setup (Start Playing). The buttons before it can open AltStore or the browser.
const SETUP_NEXT = `
const page = () => { const body = root.querySelector('.ph-fts .ph-ftsbody'); return body ? body.dataset.step : ''; };
const box = setupBox();
if (!box) throw new Error('first-time setup is not showing');
const from = page();
const buttons = [...box.querySelectorAll('.ph-ftsacts button')];
const last = buttons[buttons.length - 1];
if (!last) throw new Error('the ' + from + ' page of first-time setup has no button to move on with');
const pressed = squash(last.innerText);
last.click();
await until(() => !setupBox() || page() !== from, 8000, 'first-time setup to move on from its ' + from + ' page');
if (setupBox()) return { pressed, closed: false, page: page() };
// Closed: it fades away first, and Home is only whole once it has gone.
await until(() => !layer('fts'), 8000, 'first-time setup to go once it was closed');
await settle();
return { pressed, closed: true };
`;

const STEPS = {
  // The page first-time setup is on, as it stands: nothing is pressed here (SETUP_NEXT moves on).
  'setup-page': `
    const box = setupBox();
    if (!box) throw new Error('first-time setup is not showing');
    const body = await until(() => box.querySelector('.ph-ftsbody[data-step]'), 5000, 'a page of first-time setup');
    const title = body.querySelector('h1');
    const dots = [...box.querySelectorAll('.ph-ftsdots i')];
    const dot = dots.findIndex((d) => d.classList.contains('on')) + 1;
    const buttons = [...box.querySelectorAll('.ph-ftsacts button')].map((b) => squash(b.innerText));
    return await done({ page: body.dataset.step, title: squash(title ? title.innerText : ''), dot: dot + ' of ' + dots.length, buttons }, 'setup');
  `,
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
  // The sheet Get opens before games are set up. It is only looked at: getting and playing games
  // is play.cjs's part. An app built without the games part asks which store installs them there,
  // and nothing here ever presses one, so no game is sent anywhere.
  'get-sheet': `
    if (!isOn('gp')) throw new Error('no game page is open');
    const gp = layer('gp');
    const picked = window.iosGames.store();
    if (picked) return await done({ skipped: 'a store is already picked (' + picked + '), so Get would send the game to it' });
    if (window.iosGames.ready()) return await done({ skipped: 'games are set up already, so Get would install the game' });
    const get = [...gp.querySelectorAll('[data-act="install"]')].find(shown);
    const cta = gp.querySelector('[data-cta]');
    if (!get) return await done({ skipped: 'this game has no Get button (its buttons say: ' + squash(cta ? cta.innerText : '').slice(0, 80) + ')' });
    get.click();
    const sheet = layer('sheet');
    const ways = () => [...sheet.querySelectorAll('[data-act="ios-set"], [data-act="ios-store"]')].filter(shown);
    try {
      await until(() => isOn('sheet') && ways().length > 0, 8000, 'the sheet that sets games up');
    } catch (e) {
      // Another question can come first (a recomp with several games asks about them).
      const other = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], .modal')].find(shown);
      if (other) return await done({ skipped: 'another question came first: ' + squash(other.innerText).slice(0, 120) });
      throw e;
    }
    return await done({ ways: ways().map((b) => b.dataset.k || b.dataset.store) });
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
  // Settings > Learn, and the first of its lessons.
  learn: `
    await toTabs();
    const v = await openTab('settings');
    const row = v.querySelector('[data-sub="learn"]');
    if (!row) return await done({ skipped: 'Settings has no Learn page: a store installs the games here' });
    row.click();
    const sp = layer('sp');
    await until(() => isOn('sp') && sp.querySelector('[data-act="lesson"]'), 8000, 'the Learn page');
    return await done({ lessons: sp.querySelectorAll('[data-act="lesson"]').length });
  `,
  lesson: `
    const first = layer('sp').querySelector('[data-act="lesson"]');
    if (!isOn('sp') || !first) return await done({ skipped: 'the Learn page is not open' });
    first.click();
    await until(() => isOn('sheet') && layer('sheet').querySelector('li'), 6000, 'the lesson to open');
    return await done({ title: squash(layer('sheet').querySelector('h1, h2, h3').innerText) });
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
  // The big-screen Big Picture, the way a player's choice starts it: Settings > Big Picture, Full
  // picked on the Big Picture Style switch (where it isn't already), then Open Big Picture Now.
  // The steps after it stay in it; the last one's UPRIGHT leaves it and puts the switch back.
  'full-bp-home': `
    const sp = await stylePage();
    if (!sp) return await done({ skipped: 'Settings has no Big Picture page' });
    const open = sp.querySelector('[data-act="tv"]');
    if (!open) return await done({ skipped: 'the Big Picture page of Settings has no Open Big Picture Now button' });
    const was = styleNow();
    const full = () => layer('sp').querySelector('[data-sg="bpstyle"] [data-sgi="1"]');
    const changed = {};
    try {
      if (!full().classList.contains('on')) {
        changed.bpStyle = { was };
        await styleTap(sp, 'full');
        await until(() => full() && full().classList.contains('on'), 8000, 'the Big Picture Style switch to show Full');
      }
      layer('sp').querySelector('[data-act="tv"]').click();
      const filled = await startUp();
      await tvUp();
      if (filled !== null && filled < 0.99) throw new Error('its start-up screen filled only ' + Math.round(filled * 100) + '% of the screen');
    } catch (e) {
      // It never came up: the switch isn't left on Full for the steps after this one.
      if (!bigScreen()) await styleBack(changed).catch(() => {});
      throw e;
    }
    // A fresh install that was never asked about sharing is asked a moment after the start-up.
    if (typeof S === 'object' && S && S.settings && !S.settings.data_asked) await sleep(1000);
    return await done({ styleWas: was || 'not picked', changed, wide: innerWidth > innerHeight, games: tvStage().querySelectorAll('[data-go-game], [data-dock]').length });
  `,
  // Empty on a fresh simulator: the picture is of what is really there.
  'full-bp-library': `
    if (!bigScreen()) return await done({ skipped: 'the big-screen Big Picture is not up' });
    const st = await tvSection('library');
    const empty = tvFind('.tv-empty');
    return await done({ games: st.querySelectorAll('[data-go-game]').length, says: empty ? squash(empty.innerText) : '' });
  `,
  'full-bp-catalog': `
    if (!bigScreen()) return await done({ skipped: 'the big-screen Big Picture is not up' });
    await tvSection('discover');
    await until(() => tvFind('[data-go-game]'), 30000, 'games to show in Big Picture\\'s Catalog');
    return await done({ games: tvStage().querySelectorAll('[data-go-game]').length });
  `,
  'full-bp-game': `
    if (!bigScreen()) return await done({ skipped: 'the big-screen Big Picture is not up' });
    if (tvAt().view !== 'discover') await tvSection('discover');
    const cards = [...tvStage().querySelectorAll('[data-go-game]')].filter(shown);
    const card = cards.find(inView) || cards[0];
    if (!card) throw new Error('Big Picture\\'s Catalog has no game to open');
    const id = card.dataset.goGame;
    await gameOpen(id);
    return await done({ game: id, name: squash(card.getAttribute('aria-label')) });
  `,
  // How smoothly its pages change: each change is asked for the way a player asks (a tap on a
  // Catalog cover, Back, a tap on a section's name) while every frame the page draws is timed, until
  // the page has stopped moving. For each change: how long until only the new page was left, how
  // many frames were drawn by then and the longest wait between two, and the stretch where two pages
  // showed through each other (the frames drawn in it, its longest wait, and how many pictures in
  // sight on the new page were still loading as it began). Ends on Home.
  'full-bp-motion': `
    if (!bigScreen()) return await done({ skipped: 'the big-screen Big Picture is not up' });
    const stages = tv.getElementsByClassName('tv-stage');
    // How see-through a page is on screen: its own opacity and that of what it sits in.
    const opacityOf = (el) => {
      let o = 1;
      for (let at = el; at && at !== tv; at = at.parentElement) o *= Number(getComputedStyle(at).opacity);
      return o;
    };
    // The pictures still loading as the new page began to show: only noted in that frame (nothing
    // is measured then), and counted once the change is over, when the ones on screen are known.
    const loadingIn = (st) => (st ? [...st.getElementsByTagName('img')].filter((i) => !i.complete) : []);
    const watch = async (name, ask, there) => {
      await settle();
      const seen = [];
      let on = true, loading = null;
      const tick = (now) => {
        if (!on) return;
        const n = stages.length, top = stages[n - 1];
        const o = n > 1 && top ? opacityOf(top) : 1;
        const mixed = n > 1 && o > 0.02 && o < 0.98;
        if (mixed && loading === null) loading = loadingIn(tvStage());
        seen.push({ t: now, n, o, mixed });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      await frame();
      const t0 = performance.now();
      ask();
      // What the page did at once, before it drew anything.
      const syncMs = Math.round(performance.now() - t0);
      await until(there, 15000, name);
      await until(() => stages.length === 1, 5000, 'one page to be left after ' + name);
      await settle();
      on = false;
      const after = seen.filter((f) => f.t >= t0);
      const twoAt = after.findIndex((f) => f.n > 1);
      const end = twoAt < 0 ? after.length - 1 : after.findIndex((f, i) => i > twoAt && f.n === 1);
      const upTo = after.slice(0, (end < 0 ? after.length - 1 : end) + 1);
      const gaps = (list, from) => { let most = 0, last = from; for (const f of list) { most = Math.max(most, f.t - (last == null ? f.t : last)); last = f.t; } return Math.round(most); };
      const mix = upTo.filter((f) => f.mixed);
      const ms = upTo.length ? Math.round(upTo[upTo.length - 1].t - t0) : 0;
      return {
        change: name,
        ms,
        frames: upTo.length,
        longestGap: gaps(upTo, t0),
        perSecond: ms ? Math.round(upTo.length * 1000 / ms) : 0,
        mixedFrom: mix.length ? Math.round(mix[0].t - t0) : null,
        mixedMs: mix.length ? Math.round(mix[mix.length - 1].t - mix[0].t) : 0,
        mixedFrames: mix.length,
        mixedLongestGap: mix.length ? gaps(mix, null) : 0,
        loadingAsShown: loading ? loading.filter((i) => shown(i) && inView(i)).length : null,
        syncMs,
        // Each frame: when (ms after it was asked for), how many pages there were, and how much of
        // the one on top showed (in hundredths).
        timeline: upTo.slice(0, 60).map((f) => [Math.round(f.t - t0), f.n, Math.round(f.o * 100)]),
      };
    };
    const motion = [];
    await tvSection('discover');
    await until(() => tvFind('[data-go-game]'), 30000, 'games to show in Big Picture\\'s Catalog');
    const cards = [...tvStage().querySelectorAll('[data-go-game]')].filter(shown);
    const card = cards.find(inView) || cards[0];
    if (!card) throw new Error('Big Picture\\'s Catalog has no game to open');
    const id = card.dataset.goGame;
    motion.push(await watch('open-game', () => card.click(), () => tvAt().view === 'game' && tvAt().arg === id && !!tvFind('.tv-btn')));
    motion.push(await watch('back', () => tvBack(), () => tvAt().view === 'discover' && !!tvFind('.tv-tab.on[data-tab="discover"]')));
    const tabTo = (k) => watch('to-' + k, () => tvTap('.tv-tab[data-tab="' + k + '"]', k + ' section'), () => tvAt().view === k && !!tvFind('.tv-tab.on[data-tab="' + k + '"]'));
    motion.push(await tabTo('home'));
    motion.push(await tabTo('library'));
    if (tvFind('.tv-tab[data-tab="soon"]')) motion.push(await tabTo('soon'));
    motion.push(await tabTo('home'));
    return await done({ game: id, lighter: document.body.classList.contains('lighter'), motion });
  `,
  // Cover Flow is one of the Library's views, and the Library is empty on a fresh simulator. A
  // game from Coming Soon, saved with its page's own Save button, gives it something real to show:
  // a saved game is in the Library, nothing is installed, and nothing is sent anywhere while
  // nobody is signed in. The same button takes it out again (the next step does, coverFlowBack).
  'full-bp-cover-flow': `
    if (!bigScreen()) return await done({ skipped: 'the big-screen Big Picture is not up' });
    if (typeof S === 'object' && S && S.account && S.account.signedIn) return await done({ skipped: 'an account is signed in: a game saved here would go to it' });
    if (!tvFind('.tv-tab[data-tab="soon"]') && tvFind('.tv-tab')) return await done({ skipped: 'Big Picture has no Coming Soon section, so no game can be saved for Cover Flow to show' });
    await tvSection('soon');
    const card = [...tvStage().querySelectorAll('[data-go-game]')].find(shown);
    if (!card) return await done({ skipped: 'Coming Soon has no game to save, and Cover Flow needs one in the Library' });
    const id = card.dataset.goGame;
    const changed = {};
    try {
      await gameOpen(id);
      if (!(uiNow().saved || {})[id]) {
        const save = tvFind('[data-tvact="addlib"]');
        if (!save) return await done({ skipped: 'the page of ' + id + ' has no Save button (its buttons say: ' + [...tvStage().querySelectorAll('.tv-btn')].filter(shown).map((b) => squash(b.innerText)).join(', ').slice(0, 80) + ')' });
        save.click();
        changed.saved = { id };
        await until(() => (uiNow().saved || {})[id], 8000, id + ' to be saved');
      }
      const was = uiNow().tv_view || '';
      if (was !== 'flow') { changed.libView = { was }; await libViewTo('flow'); }
      const st = await tvSection('library');
      await until(() => tvFind('.tv-flow .tv-fcase'), 10000, 'Cover Flow to be drawn');
      return await done({ game: id, changed, cases: st.querySelectorAll('.tv-fcase').length });
    } catch (e) {
      // Stopped half way: what it had changed by then isn't left for the steps after it.
      await coverFlowBack(changed).catch(() => {});
      throw e;
    }
  `,
  'full-bp-settings': `
    if (!bigScreen()) return await done({ skipped: 'the big-screen Big Picture is not up' });
    const undone = await coverFlowBack(args.changed);
    const st = await tvSection('settings');
    return await done({ changed: undone, rows: st.querySelectorAll('.tv-item').length });
  `,
};

// Run without a picture, to put the screen back the way a step found it: out of either Big
// Picture, what the steps changed (args.changed) as it was, and upright.
const UPRIGHT = `
  const undone = {};
  if (bigScreen()) {
    // Whatever can't be put back, Big Picture is still left.
    Object.assign(undone, await coverFlowBack(args.changed).catch(() => ({})));
    await tvLeave();
  }
  if (bigPicture()) { await window.phoneBp.leave(); await until(() => !bigPicture(), 8000, 'Big Picture mode to close'); }
  Object.assign(undone, await styleBack(args.changed));
  if (innerWidth > innerHeight && args.turned) {
    for (const mode of ['portrait', 'any']) {
      try { await window.__TAURI__.core.invoke('ios_frame', { cmd: 'orient', args: { mode } }); } catch (e) { /* this build can't turn itself */ }
      if (mode === 'portrait') await until(() => innerWidth <= innerHeight, 6000, 'the page to turn upright again').catch(() => {});
    }
  }
  await settle();
  return { at: where(), changed: undone };
`;

const code = (name) => PRELUDE + STEPS[name];
// Any other code, with the same help in front of it (play.cjs).
const page = (body) => PRELUDE + body;

// One page of first-time setup. Which page it is, is only known once the step has looked, so its
// picture is named from the step's answer.
const SETUP_PAGE = { name: 'setup', step: 'setup-page', nameOf: (got) => 'setup-' + got.page };

// The steps once the app has started and setup is out of the way, in order, up to Settings: its
// groups are only known then.
const FIRST = ['home', 'home-scrolled', 'catalog', 'game', 'get-sheet', 'library', 'achievements', 'settings', 'learn', 'lesson'].map((name) => ({ name, step: name }));

// The pages of the big-screen Big Picture, in the order they're pictured. Cover Flow comes before
// Settings, which puts back what it changed. The page changes are timed (full-bp-motion) once the
// Catalog's covers have been seen, and what they found is kept beside the facts (`keep`).
const BIG_SCREEN = ['full-bp-home', 'full-bp-library', 'full-bp-catalog', 'full-bp-game', 'full-bp-motion', 'full-bp-cover-flow', 'full-bp-settings'];

// The rest: a page for each of Settings' groups as the Settings step found them, Search (with
// `word` typed in), then the ones that turn the screen sideways: Home, the phone's own Big Picture
// mode, and the big-screen one's pages. Those have the page's facts read again while the screen is
// still that way (`facts` names the file): the safe area moves to the sides, and Big Picture mode
// sends the tab bar away. The big-screen pages have facts of their own kind (`bigScreen`), and
// stay as they are for the next one (`stays`) until the last.
function rest(groups, word) {
  const list = groups.map((group) => ({ name: 'settings-' + group, step: 'settings-group', args: { group } }));
  list.push({ name: 'search', step: 'search' });
  list.push({ name: 'search-results', step: 'search-results', args: { word } });
  list.push({ name: 'home-landscape', step: 'home-landscape', sideways: true, facts: 'landscape' });
  list.push({ name: 'big-picture', step: 'big-picture', sideways: true, facts: 'big-picture' });
  const last = BIG_SCREEN.length - 1;
  BIG_SCREEN.forEach((name, i) => list.push(Object.assign({ name, step: name, sideways: true, stays: i < last, facts: name, bigScreen: true }, name === 'full-bp-motion' ? { keep: 'motion-full-bp.json' } : {})));
  // Home once more: the big-screen Big Picture gives the page another size, and it has to come back
  // to the phone's.
  list.push({ name: 'home-again', step: 'home', facts: 'home-again' });
  return list;
}

module.exports = { PROBE, STUCK, FACTS: PRELUDE + FACTS, FACTS_BIG: PRELUDE + FACTS_BIG, UPRIGHT: PRELUDE + UPRIGHT, SETUP_SHOWS: PRELUDE + SETUP_SHOWS, SETUP_NEXT: PRELUDE + SETUP_NEXT, SETUP_PAGE, STEPS, code, page, FIRST, rest };
