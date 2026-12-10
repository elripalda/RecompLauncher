// A handheld's second, smaller screen (ui/second.js): the page Android shows there, what it shows,
// and what a tap on it does up top. second.js runs here as the launcher runs it, with the launcher's
// own helpers stood in for.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const src = ui('second.js');

const GAMES = {
  sonic: { id: 'sonic', name: 'Unleashed Recomp', cover: 'https://recomplauncher.com/media/sonic.jpg', hero: 'https://recomplauncher.com/media/sonic-wide.jpg' },
  prime: { id: 'prime', name: 'Prime Decomp', cover: 'https://recomplauncher.com/media/prime.jpg' },
  'android:mine': { id: 'android:mine', name: 'My Own Port', cover: 'local:covers/mine.png' },
};

function run({ os = 'android', pad = true, screen = true, settings = {}, tvOn = false, phoneOn = false, card = null, fail = null, answer = null } = {}) {
  const sent = [], ticks = [], opened = [], timers = [];
  const library = {
    sonic: { id: 'sonic', name: 'Unleashed Recomp', installed_at: 100, last_played: 900, played_secs: 54000 },
    prime: { id: 'prime', name: 'Prime Decomp', installed_at: 300, last_played: 0 },
  };
  const c = vm.createContext({
    S: { settings: { ui: settings }, droidDev: { pad }, library, jobs: {}, account: { signedIn: !!card, user: card ? { username: 'Ruben' } : null } },
    document: {
      hidden: false,
      documentElement: { lang: 'en', dir: '' },
      body: { classList: { contains: (k) => k === 'tv-on' && tvOn } },
      styleSheets: [],
    },
    t: (s) => s, esc: (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'),
    fmtNum: String, fmtTime: (s) => `${Math.round(s / 3600)} hours`, fmtTimeShort: (s) => `${Math.round(s / 3600)} hrs`,
    byId: (id) => GAMES[id] || null, libApp: (g) => GAMES[g.id] || null,
    webUrl: (u) => u, sharpOf: (u) => u,
    invoke: async (cmd, args) => {
      sent.push({ cmd, args });
      if (fail && fail(args) === 'hang') return new Promise(() => {});
      if (fail && fail(args)) throw new Error('not now');
      return answer ? answer(args) : { screen, shown: true, page: true };
    },
    fetch: async () => ({ blob: async () => 'font', text: async () => '.ss-top{}' }),
    FileReader: class { readAsDataURL() { this.result = 'data:font/woff2;base64,AA'; this.onload(); } },
    setInterval: (f) => ticks.push(f),
    setTimeout: (f) => { timers.push(f); return timers.length; },
    Promise, JSON, String, Number, Math, Object, RegExp,
  });
  c.window = c;
  if (os) vm.runInContext(`Object.defineProperty(window, '__RL_OS__', { value: '${os}' });`, c);
  c.tvGame = (id) => opened.push(['tv', id]);
  c.phoneOn = () => phoneOn;
  c.phoneGame = (id) => opened.push(['phone', id]);
  c.playGame = (id) => opened.push(['play', id]);
  c.tvWhere = () => ({ view: 'game', arg: 'prime' });
  if (card) {
    c.myCard = () => card;
    c.pfHero = () => '<div class="pf-hero"><img src="http://rlimg.localhost/https%3A%2F%2Frecomplauncher.com%2Fmedia%2Fface.jpg"></div>';
  }
  vm.runInContext(src, c);
  const tick = () => ticks[0]();
  return { c, sent, ticks, opened, tick, timers };
}

test('On a PC nothing of it runs', () => {
  const { c, ticks } = run({ os: 'windows' });
  assert.equal(c.secondTap, undefined);
  assert.equal(c.secondScreen, undefined);
  assert.equal(ticks.length, 0);
});

test('A phone without a controller built in never takes a second screen (a TV it casts to)', async () => {
  const { sent, tick } = run({ pad: false });
  await tick();
  assert.deepEqual(sent, []);
});

test('A handheld sends the page once, then only what changed', async () => {
  const { c, sent, tick } = run();
  await tick();
  assert.deepEqual(sent.map((x) => Object.keys(x.args).join(',')), ['', 'html,body']);
  assert.match(sent[1].args.html, /^<!DOCTYPE html>/);
  assert.match(sent[1].args.html, /@font-face\{font-family:Figtree;font-weight:600;src:url\(data:font\/woff2;base64,AA\)/);
  assert.match(sent[1].args.html, /window\.rlDraw = /);
  await tick();
  assert.equal(sent.length, 2, 'nothing changed: nothing sent');
  c.S.library.prime.last_played = 1000;
  await tick();
  assert.deepEqual(Object.keys(sent[2].args), ['body']);
});

test('No second screen: the page is never built', async () => {
  const { sent, tick } = run({ screen: false });
  await tick();
  await tick();
  assert.deepEqual(sent.map((x) => Object.keys(x.args).join(',')), ['']);
});

test('Turned off in Settings, the page comes down', async () => {
  const { c, sent, tick } = run();
  await tick();
  c.S.settings.ui.second_screen = 'off';
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(sent[sent.length - 1].args)), { off: true });
  await tick();
  assert.equal(sent.filter((x) => x.args.off).length, 1, 'taken down once');
});

test('Turned off before the launcher started: the screen is still asked about, so Settings offers it', async () => {
  const { c, sent, tick } = run({ settings: { second_screen: 'off' } });
  await tick();
  await tick();
  assert.deepEqual(sent.map((x) => Object.keys(x.args).join(',')), [''], 'asked once, no page');
  assert.equal(c.secondHere(), true);
  c.S.settings.ui.second_screen = '';
  await tick();
  assert.deepEqual(Object.keys(sent[1].args), ['html', 'body']);
});

test('A call that didn\'t get through is tried again on the next tick', async () => {
  let down = true;
  const { sent, tick } = run({ fail: () => down });
  await tick();
  assert.deepEqual(sent.map((x) => Object.keys(x.args).join(',')), ['']);
  down = false;
  await tick();
  assert.deepEqual(sent.map((x) => Object.keys(x.args).join(',')), ['', '', 'html,body'], 'asked again, then the page');
});

test('The page is sent again until it gets there', async () => {
  let down = false;
  const { sent, tick } = run({ fail: (a) => down && a.html });
  down = true;
  await tick();
  down = false;
  await tick();
  assert.deepEqual(sent.map((x) => Object.keys(x.args).join(',')), ['', 'html,body', 'html,body']);
});

test('Turning it off is sent again until it gets there', async () => {
  let down = false;
  const { c, sent, tick } = run({ fail: (a) => down && a.off });
  await tick();
  c.S.settings.ui.second_screen = 'off';
  down = true;
  await tick();
  down = false;
  await tick();
  await tick();
  assert.equal(sent.filter((x) => x.args.off).length, 2);
});

test('An answer that never comes doesn\'t hold up turning it off', async () => {
  let hang = false;
  const { c, sent, tick, timers } = run({ fail: (a) => (hang && a.body ? 'hang' : false) });
  await tick();
  hang = true;
  c.S.library.prime.last_played = 1000;
  const stuck = tick();
  await new Promise((ok) => setImmediate(ok));
  timers.forEach((f) => f());
  await stuck;
  c.S.settings.ui.second_screen = 'off';
  await tick();
  assert.equal(sent.filter((x) => x.args.off).length, 1);
});

test('Android without the page (its window made again) gets the page again', async () => {
  let has = true;
  const { c, sent, tick } = run({ answer: () => ({ screen: true, shown: true, page: has }) });
  await tick();
  has = false;
  c.S.library.prime.last_played = 1000;
  await tick();
  has = true;
  await tick();
  assert.deepEqual(sent.map((x) => Object.keys(x.args).join(',')), ['', 'html,body', 'body', 'html,body']);
});

test('Continue Playing puts the last played first; the Library offers three orders', async () => {
  const { sent, tick } = run();
  await tick();
  const body = JSON.parse(sent[1].args.body);
  assert.ok(body.home.indexOf('Unleashed Recomp') < body.home.indexOf('Prime Decomp'));
  assert.deepEqual(JSON.parse(JSON.stringify(body.order)), { recent: ['sonic', 'prime'], installed: ['prime', 'sonic'], az: ['prime', 'sonic'] });
});

test('Pictures come from the website, not the launcher\'s picture cache', async () => {
  const card = { stats: { points: 4820, unlocks: 214, mastered: 6, played: 412000 } };
  const { sent, tick } = run({ card });
  await tick();
  const body = JSON.parse(sent[1].args.body);
  assert.match(body.home, /src="https:\/\/recomplauncher\.com\/media\/face\.jpg"/);
  assert.doesNotMatch(body.home, /rlimg/);
  assert.match(body.home, /4820/);
});

test('A game the player added from the phone shows its name, not a picture the page can\'t reach', async () => {
  const { c, sent, tick } = run();
  c.S.library['android:mine'] = { id: 'android:mine', name: 'My Own Port', installed_at: 50 };
  await tick();
  const body = JSON.parse(sent[1].args.body);
  assert.match(body.tiles, /My Own Port/);
  assert.doesNotMatch(body.tiles, /local:/);
});

test('The game open up top in Big Picture shows lit down there', async () => {
  const { sent, tick } = run({ tvOn: true });
  await tick();
  assert.equal(JSON.parse(sent[1].args.body).top, 'prime');
});

test('The game open up top in the phone layout shows lit down there too', async () => {
  const { c, sent, tick } = run({ phoneOn: true });
  c.phoneTop = () => 'sonic';
  await tick();
  assert.equal(JSON.parse(sent[1].args.body).top, 'sonic');
});

test('In the phone\'s own Big Picture a tap opens the game there, not in the layout under it', () => {
  const { c, opened } = run({ phoneOn: true });
  c.phoneBp = { on: () => true, game: (id) => opened.push(['phone-bp', id]) };
  c.secondTap('open:prime');
  assert.deepEqual(opened, [['phone-bp', 'prime']]);
});

test('Turned off after a page went out with no answer back, Android is still told', async () => {
  let down = false;
  const { c, sent, tick } = run({ fail: (a) => down && a.html });
  down = true;
  await tick();
  c.S.settings.ui.second_screen = 'off';
  down = false;
  await tick();
  assert.equal(sent.filter((x) => x.args.off).length, 1);
});

test('A tap that comes after it was turned off does nothing', () => {
  const { c, opened } = run({ tvOn: true, settings: { second_screen: 'off' } });
  c.secondTap('open:prime');
  assert.deepEqual(opened, []);
});

test('A tap on a game opens its page in Big Picture', () => {
  const { c, opened } = run({ tvOn: true });
  c.secondTap('open:prime');
  assert.deepEqual(opened, [['tv', 'prime']]);
});

test('A tap on a game opens its page in the phone layout', () => {
  const { c, opened } = run({ phoneOn: true });
  c.secondTap('open:sonic');
  assert.deepEqual(opened, [['phone', 'sonic']]);
});

test('Play starts a game that is installed', () => {
  const { c, opened } = run({ tvOn: true });
  c.secondTap('play:sonic');
  assert.deepEqual(opened, [['play', 'sonic']]);
});

test('Play on a game still downloading opens its page instead', () => {
  const { c, opened } = run({ tvOn: true });
  c.S.jobs.sonic = { phase: 'download' };
  c.secondTap('play:sonic');
  assert.deepEqual(opened, [['tv', 'sonic']]);
});

test('A tap naming a game the launcher doesn\'t know does nothing', () => {
  const { c, opened } = run({ tvOn: true });
  c.secondTap('open:nothing');
  c.secondTap('rm -rf');
  assert.deepEqual(opened, []);
});

test('Every word on it goes through translation', () => {
  for (const s of ['Second Screen', 'The smaller screen shows your player card and your games. Tap a game there to open it here.']) {
    for (const f of fs.readdirSync(path.join(__dirname, '../ui/i18n'))) {
      const d = JSON.parse(fs.readFileSync(path.join(__dirname, '../ui/i18n', f), 'utf8'));
      assert.ok(d[s], `${f} has "${s}"`);
    }
  }
});

test('The phone layout says which game is open, in its own Big Picture too', () => {
  const line = ui('phone.js').match(/^ {2}window\.phoneTop = .*$/m)[0];
  const top = (P, bp) => { const c = vm.createContext({ window: {}, P, bp }); vm.runInContext(line, c); return c.window.phoneTop(); };
  assert.equal(top({ on: true, stack: ['sonic'] }, null), 'sonic');
  assert.equal(top({ on: true, stack: ['sonic'] }, { game: 'prime' }), 'prime');
  assert.equal(top({ on: true, stack: [] }, { game: '' }), '');
  assert.equal(top({ on: false, stack: ['sonic'] }, null), '');
});

test('A tapped game shows lit only once the screen up top has opened it', () => {
  const src = ui('second.js');
  const start = src.indexOf('  function pageMain() {');
  const body = src.slice(start, src.indexOf('\n  }\n', start) + 4);
  const tile = (id) => { const cl = new Set(); return { dataset: { open: id }, cl, classList: { add: (k) => cl.add(k), remove: (k) => cl.delete(k), toggle() {} } }; };
  const tiles = [tile('sonic'), tile('prime')];
  const node = () => ({ textContent: '', innerHTML: '', scrollLeft: 0, scrollTop: 0, clientWidth: 0, clientHeight: 0, style: { setProperty() {} }, querySelectorAll: () => [], appendChild() {} });
  const nodes = { '#home': node(), '#grid': node(), '#clock': node(), '[data-tab="home"] span': node(), '[data-tab="lib"] span': node() };
  const taps = [];
  let click = null;
  const document = {
    documentElement: {}, body: { classList: { toggle() {} } },
    querySelector: (q) => nodes[q] || null,
    querySelectorAll: (q) => (q === '[data-open]' ? tiles : q === '.top' ? tiles.filter((x) => x.cl.has('top')) : []),
    addEventListener: (k, f) => { if (k === 'click') click = f; },
  };
  const c = vm.createContext({ document, addEventListener() {}, setInterval() {} });
  c.window = c;
  c.RL = { tap: (w) => taps.push(w) };
  vm.runInContext(`${body}\npageMain();`, c);
  const draw = (top) => c.rlDraw(JSON.stringify({ lang: 'en', dir: '', oled: false, h12: null, words: { home: '', lib: '', recent: '', installed: '', az: '', none: '' }, home: '', tiles: 'x', order: {}, top }));
  draw('');
  click({ target: { closest: () => tiles[1] } });
  assert.deepEqual(taps, ['open:prime']);
  assert.equal(tiles[1].cl.has('top'), false);
  draw('prime');
  assert.equal(tiles[1].cl.has('top'), true);
  assert.equal(tiles[0].cl.has('top'), false);
});

test('While an update is still out, no second one is sent; turning it off still goes', async () => {
  let hang = false;
  const { c, sent, tick, timers } = run({ fail: (a) => (hang && a.body ? 'hang' : false) });
  await tick();
  hang = true;
  c.S.library.prime.last_played = 1000;
  const stuck = tick();
  await new Promise((ok) => setImmediate(ok));
  timers.forEach((f) => f());
  await stuck;
  const out = sent.length;
  c.S.library.prime.last_played = 2000;
  await tick();
  await tick();
  assert.equal(sent.length, out);
  c.S.settings.ui.second_screen = 'off';
  await tick();
  assert.equal(sent.filter((x) => x.args.off).length, 1);
});

test('In the phone\'s own Big Picture a tap takes off a profile or menu, and only adds a step back for a new game', () => {
  const src = ui('phone.js');
  const start = src.indexOf('  window.phoneBp.game = (id) => {');
  const block = src.slice(start, src.indexOf('\n  };\n', start) + 5);
  const run = (bp, sheet = false) => {
    const got = [];
    const c = vm.createContext({
      window: { phoneBp: {} }, bp, P: { sheet },
      closeSheet: () => got.push(['sheet']),
      bpGame: (id) => got.push(['game', id, bp.player]),
      buzz: (k) => got.push(['buzz', k]),
      bpTurn: (how, draw) => { got.push(['turn', how]); draw(); },
      bpDraw: () => got.push(['draw', bp.game, bp.menu, bp.player]),
    });
    vm.runInContext(block, c);
    return (id) => { c.window.phoneBp.game(id); return got; };
  };
  assert.deepEqual(run(null)('prime'), []);
  assert.deepEqual(run({ busy: 'in', game: '' })('prime'), []);
  assert.deepEqual(run({ game: 'prime', menu: '', player: '' })('prime'), []);
  // Another game with a profile open: the profile goes, the game opens.
  assert.deepEqual(run({ game: 'sonic', menu: '', player: 'p1' })('prime'), [['game', 'prime', '']]);
  // Its own menu or a profile over its page: taken off, no new game on the Back steps.
  assert.deepEqual(run({ game: 'prime', menu: 'prime', player: '', f: 'm1' })('prime'), [['buzz', 'back'], ['turn', 'back'], ['draw', 'prime', '', '']]);
  assert.deepEqual(run({ game: 'prime', menu: '', player: 'p1', f: '' })('prime'), [['buzz', 'back'], ['turn', 'back'], ['draw', 'prime', '', '']]);
  // A sheet open over it (a README) closes first, whichever game was tapped.
  assert.deepEqual(run({ game: 'prime', menu: '', player: '' }, true)('prime'), [['sheet']]);
  assert.deepEqual(run({ game: 'sonic', menu: '', player: '' }, true)('prime'), [['sheet'], ['game', 'prime', '']]);
});

test('The phone\'s own Big Picture Settings has the Second Screen switch, only with a second screen', () => {
  const src = ui('phone.js');
  const start = src.indexOf('  function bpSettings() {');
  const set = src.slice(start, src.indexOf('\n  }\n', start) + 4);
  const swLine = src.match(/^ {2}const sw = .*$/m)[0];
  const pref = new Proxy({}, { get: () => () => '' });
  const page = (here, off) => {
    const c = vm.createContext({
      S: { account: {}, settings: {} }, esc: String, t: String, tf: String, tn: () => '', ic: () => '',
      GLYPHS: [['', 'Automatic']], LANGS: [], ui: () => ({ second_screen: off ? 'off' : '' }), updatesList: () => [], pref,
      SIZE_LABELS: [''], SIZE_KEYS: [''], PAD_NAMES: {}, flowOn: () => false, liteLine: () => '', engine: () => '',
      window: { secondHere: () => here }, BP_VIEW_NAME: { '': 'Covers' }, bpView: () => '', go: () => '', bpDockWide: new Proxy(function(){return ''}, { get: () => '' }), psMins: new Proxy(function(){return ''}, { get: () => '' }), accentKey: new Proxy(function(){return ''}, { get: () => '' }), ACCENT_NAME: new Proxy(function(){return ''}, { get: () => '' }),
    });
    vm.runInContext(`${swLine}\n${set}`, c);
    return c.bpSettings();
  };
  assert.match(page(false), /data-sw="haptics"/);
  assert.doesNotMatch(page(false), /data-sw="second"/);
  assert.match(page(true), /<span>Second Screen<\/span>.*aria-checked="true" data-sw="second"/);
  assert.match(page(true, true), /aria-checked="false" data-sw="second"/);
});

test('In the phone layout a tap closes a sheet open over the page, then opens the game', () => {
  const line = ui('phone.js').match(/^ {2}window\.phoneGame = .*$/m)[0];
  const tap = (P) => {
    const got = [];
    const c = vm.createContext({ window: {}, P, closeSheet: () => { got.push('sheet'); P.sheet = false; }, openGame: (id) => got.push(id) });
    vm.runInContext(line, c);
    c.window.phoneGame('prime');
    return got;
  };
  assert.deepEqual(tap({ on: true, sheet: true }), ['sheet', 'prime']);
  assert.deepEqual(tap({ on: true, sheet: false }), ['prime']);
  assert.deepEqual(tap({ on: false, sheet: true }), []);
});
