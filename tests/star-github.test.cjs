const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), html = read('index.html');

// The Star on GitHub block out of app.js, with a sidebar box and a recording backend.
function load(settings, opts = {}) {
  const start = app.indexOf('// ---------- Star on GitHub ----------');
  const end = app.indexOf('// Which program starts the game, when the launcher couldn\'t tell');
  assert.ok(start >= 0 && end > start);
  const box = { hidden: true, innerHTML: '', dataset: {} };
  // The launcher's language and its words: a test switches both, as Settings > Language does.
  const lang = { code: 'en', words: {} };
  const calls = { open: [], saved: [], failed: [], toasts: [] };
  const S = { settings };
  const saveUi = (patch) => { calls.saved.push(patch); S.settings = Object.assign({}, S.settings, { ui: Object.assign({}, S.settings.ui, patch) }); return Promise.resolve(); };
  // opts.noBrowser: open_url fails, as with no default browser or a Flatpak portal refusing.
  const invoke = (cmd, args) => {
    if (cmd !== 'open_url') return Promise.resolve();
    calls.open.push(args.url);
    return opts.noBrowser ? Promise.reject(new Error('no browser')) : Promise.resolve();
  };
  // The window the banner opens: its markup and its click handler, to press its buttons.
  const win = {};
  const modal = (html, onClick) => { win.html = html; win.click = onClick; return {}; };
  const api = new Function('S', '$', 't', 'esc', 'saveUi', 'invoke', 'fail', 'toast', 'modal', 'curLang',
    `${app.slice(start, end)} return { paintStarCta, starOpen, starModal, starBanner, GH_REPO };`)(
    S, () => box, (s) => lang.words[s] || s, (s) => s, saveUi, invoke, (e) => calls.failed.push(e), (s) => calls.toasts.push(s), modal, () => lang.code);
  return { api, box, calls, lang, win };
}

test('the sidebar shows Star on GitHub once setup is done', () => {
  const { api, box } = load({ setup_done: true, ui: {} });
  api.paintStarCta();
  assert.equal(box.hidden, false);
  assert.match(box.innerHTML, /data-act="star"/);
  assert.match(box.innerHTML, /Star on GitHub/);
});

test('the sidebar button waits for first-time setup', () => {
  const { api, box } = load({ setup_done: false, ui: {} });
  api.paintStarCta();
  assert.equal(box.hidden, true);
});

test('the sidebar button is painted once, and again in the new language after Settings > Language', () => {
  const { api, box, lang } = load({ setup_done: true, ui: {} });
  api.paintStarCta();
  box.innerHTML += '<!-- glint running -->';
  api.paintStarCta();
  assert.match(box.innerHTML, /glint running/, 'the same language leaves it as it is');
  lang.code = 'fr';
  lang.words = { 'Star on GitHub': 'Mettre une étoile sur GitHub', Hide: 'Masquer' };
  api.paintStarCta();
  assert.doesNotMatch(box.innerHTML, /glint running|Star on GitHub|"Hide"/);
  assert.match(box.innerHTML, /<span class="lbl">Mettre une étoile sur GitHub<\/span>/);
  assert.match(box.innerHTML, /aria-label="Masquer"/);
});

test('the sidebar button goes once the player has starred or hidden it', () => {
  for (const ui of [{ star_done: 1 }, { star_hide: 1 }]) {
    const { api, box } = load({ setup_done: true, ui });
    api.paintStarCta();
    assert.equal(box.hidden, true);
  }
});

test('Star on GitHub opens the repo and remembers it', async () => {
  const { api, box, calls } = load({ setup_done: true, ui: {} });
  api.paintStarCta();
  api.starOpen();
  await new Promise((ok) => setTimeout(ok, 0));
  assert.deepEqual(calls.open, ['https://github.com/elripalda/RecompLauncher']);
  assert.ok(calls.saved.some((p) => p.star_done));
  assert.equal(box.hidden, true);
});

test('when the page can\'t open, Star on GitHub says so and the sidebar button stays', async () => {
  const { api, box, calls } = load({ setup_done: true, ui: {} }, { noBrowser: true });
  api.paintStarCta();
  assert.equal(await api.starOpen(), false);
  await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(calls.open.length, 1);
  assert.equal(calls.failed.length, 1);
  assert.ok(!calls.saved.some((p) => p.star_done));
  assert.equal(box.hidden, false);
});

test('the window thanks the player only once the page opened', async () => {
  for (const noBrowser of [false, true]) {
    const { api, calls, win } = load({ setup_done: true, ui: {} }, { noBrowser });
    api.starModal();
    let closed = 0;
    win.click({ dataset: { x: 'yes' } }, () => { closed++; });
    await new Promise((ok) => setTimeout(ok, 0));
    assert.equal(closed, 1);
    assert.deepEqual(calls.toasts, noBrowser ? [] : ['Thanks! Press Star at the top right.']);
  }
});

// A function out of a source file, by name (indent: a function inside tv.js's closure).
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];

test('Settings > About always has the banner, and it opens the same window', async () => {
  for (const ui of [{}, { star_done: 1 }, { star_hide: 1 }]) {
    const settings = { setup_done: true, library_dir: 'C:\\Recomp Library', ui };
    const { api } = load(settings);
    let opened = 0;
    const c = vm.createContext({ sponsAccountOff: () => false, onThis: (pc) => pc, shares: () => false, usageText: () => '', statsText: () => '',
      S: { os: 'windows', arch: 'x64', version: '1.0.0', settings, libs: [], library: {}, owned: {}, roms: [], ids: {}, setTab: 'about', view: 'settings' },
      t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String,
      tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
      tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
      LANGS: [['en', 'English']], systemLang: () => 'en', langName: () => 'English',
      SET_SECTIONS: [['about', 'About']], SET_ICONS: {}, DL_LIMITS: [0], OS_NAME: { windows: 'Windows' },
      okMark: () => '', ownedGames: () => [], homePinned: () => false, bgMode: () => '', ownBg: () => '', setClock: () => {},
      autoInstall: () => false, autoUpdateAll: () => false, verName: String, discordUrl: () => '',
      SUPPORT: 'https://recomplauncher.com/support', SITE: 'https://recomplauncher.com', HEART: '', DISCORD: '',
      starBanner: api.starBanner, starModal: () => { opened++; },
    });
    c.window = c;
    for (const k of ['clockRow', 'hideNameItem', 'monitorPicked', 'monitorName', 'launchboxRow', 'portableRow', 'geRow', 'networkGroup', 'selfUpdatesGroup']) c[k] = () => '';
    vm.runInContext(fn(app, 'pageSettings') + fn(app, 'act'), c);
    const html = c.pageSettings();
    const at = html.indexOf('<div class="star-banner">');
    assert.ok(at > html.indexOf('>About<') && at < html.indexOf('>Community<'), 'between About and Community');
    assert.match(html.slice(at), /^<div class="star-banner">[^]*?<button type="button" class="btn star-go" data-act="star">/);
    await c.act({ dataset: { act: 'star' } });
    assert.equal(opened, 1);
  }
});

test('Big Picture has Star on GitHub in Settings > About, reachable with the pad', async () => {
  const tv = read('tv.js');
  let opened = 0;
  const c = vm.createContext({ sponsAccountOff: () => false, onThis: (pc) => pc, shares: () => false, usageText: () => '', statsText: () => '',
    S: { os: 'windows', settings: {}, libs: [], library: {}, owned: {}, steam: false },
    TV: {}, t: (s) => s, N_: (s) => s, tc: (s) => s, esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s) => s,
    homePinned: () => false, bgMode: () => '', ownBg: () => '', langName: () => 'English',
    svg: () => '', hints: () => '', HEART: '', clockRow: () => '', hideNameItem: () => '', startAtLoginNote: () => '',
    monitorPicked: () => '', monitorName: () => '', buildsAloneNote: () => '', touchHere: () => false, sfx: () => {},
    starSheet: () => { opened++; }, MAIN_DO: {},
  });
  c.window = c;
  vm.runInContext(fn(tv, 'pageSettings', '  ') + fn(tv, 'activate', '  '), c);
  const html = c.pageSettings();
  const about = html.slice(html.indexOf('<h3 class="tv-lh">About</h3>'), html.indexOf('data-key="s:support"'));
  // data-f: the pad can land on it.
  assert.match(about, /<button type="button" class="tv-item tv-star" data-f data-key="s:star" data-tvact="star">[^]*Star on GitHub/);
  await c.activate({ dataset: { tvact: 'star', key: 's:star' }, closest: () => null });
  assert.equal(opened, 1);
});

test('Big Picture\'s Star on GitHub sheet goes through the same starOpen, and thanks only once the page opened', async () => {
  const tv = read('tv.js');
  let shown = null, opened = 0, works = true;
  const toasts = [];
  const ctx = vm.createContext({ sponsAccountOff: () => false, onThis: (pc) => pc, shares: () => false, usageText: () => '', statsText: () => '',
    t: (s) => s, esc: (s) => s, GH_SVG: () => '', STAR_SVG: () => '', toast: (s) => toasts.push(s),
    sheet: (title, items, cls, head) => { shown = { items, head }; },
    starOpen: () => { opened++; return Promise.resolve(works); },
  });
  vm.runInContext(tv.match(/^ {2}function starSheet\(\) \{[^]*?^ {2}\}/m)[0].replace('function starSheet', 'globalThis.starSheet = function'), ctx);
  ctx.starSheet();
  assert.match(shown.head, /Sign in to GitHub, then press Star at the top right\./);
  assert.match(shown.head, /Or star it later from your PC\./);
  assert.equal(shown.items[0].label, 'Star on GitHub');
  await shown.items[0].run();
  assert.equal(opened, 1);
  assert.deepEqual(toasts, ['Thanks! Press Star at the top right.']);
  works = false;
  await shown.items[0].run();
  assert.equal(opened, 2);
  assert.equal(toasts.length, 1);
  shown.items[1].run();
  assert.equal(opened, 2);
});

// "How Are You Enjoying RecompLauncher?" answered I Like It: what its second step says.
function enjoyAfterUp(ui) {
  const start = app.indexOf('async function enjoyAsk(why) {');
  const end = app.indexOf('// The launcher open a good while without a game ending');
  assert.ok(start >= 0 && end > start);
  const box = { innerHTML: '' };
  let click;
  const ctx = vm.createContext({ sponsAccountOff: () => false, onThis: (pc) => pc, shares: () => false, usageText: () => '', statsText: () => '',
    S: { settings: { ui } }, ENJOY: {}, t: (s) => s, esc: (s) => s, $: () => box,
    enjoyDue: () => true, saveUi: () => Promise.resolve(), starOpen() {},
    modal: (html, onClick) => { click = onClick; return {}; },
  });
  vm.runInContext(app.slice(start, end).replace('async function enjoyAsk', 'globalThis.enjoyAsk = async function'), ctx);
  return ctx.enjoyAsk('dev').then(() => { click({ dataset: { x: 'up' } }, () => {}); return box.innerHTML; });
}

test('I Like It asks for a star when the player has not starred yet', async () => {
  assert.match(await enjoyAfterUp({}), /data-x="star"/);
  assert.match(await enjoyAfterUp({ star_hide: 1 }), /data-x="star"/);
});

test('I Like It only says thanks once the player has gone to star it', async () => {
  const html = await enjoyAfterUp({ star_done: 1 });
  assert.doesNotMatch(html, /data-x="star"/);
  assert.match(html, /thanks for the star on GitHub/);
});

test('the sidebar button sits above the line over the account', () => {
  const at = html.indexOf('id="star-cta"');
  assert.ok(at > html.indexOf('class="side-scroll"'));
  assert.ok(at < html.indexOf('class="side-foot"'));
});
