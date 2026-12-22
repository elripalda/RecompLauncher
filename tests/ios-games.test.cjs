// Games inside the launcher on an iPhone (ui/ios.js): the set-up that gets the certificate, Get,
// Play, and what's said about the last game. The file runs whole here, with a stand-in for the core
// and for the layout on the screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../ui/ios.js'), 'utf8');
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// The launcher's page. status: what the games part says about itself; core: the core's answers by
// name (a function, or a value); kept: localStorage; library, ui: the launcher's own.
function launcher({ os = 'ios', status = {}, core = {}, kept = {}, library = {}, ui = {}, layout = {} } = {}) {
  const did = [], timers = [], heard = {}, boxes = [];
  const say = (...a) => did.push(a.filter((x) => x !== undefined).join(':'));
  const part = Object.assign({ part: true, certificate: false, store: 'altstore' }, status);
  const answer = async (name, args) => {
    const a = name in core ? core[name] : name === 'status' ? part : name === 'last' ? null : { ok: true };
    const v = typeof a === 'function' ? await a(args) : a;
    if (v instanceof Error) throw v;
    return v === part ? { ...part } : v;
  };
  const invoke = (cmd, a) => {
    if (cmd === 'ios_games') { if (cmd !== 'status') say(a.cmd, a.args.store || a.args.game); return answer(a.cmd, a.args); }
    say(cmd, a.id);
    return answer(cmd, a);
  };
  const el = () => { const e = { classList: { add: (c) => say('cover', c), remove: (c) => say('cover', 'off') }, remove: () => {}, innerHTML: '' }; boxes.push(e); return e; };
  const document = { hidden: false, listeners: {}, addEventListener: (n, f) => { document.listeners[n] = f; }, createElement: el, body: { append: () => {} } };
  const store = { ...kept };
  const c = vm.createContext({
    window: { __RL_OS__: os, iosDevice: 'iPhone', __TAURI__: { core: { invoke }, event: { listen: (n, f) => { heard[n] = f; } } } },
    document, S: { settings: { ui }, library, jobs: {} },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, requestAnimationFrame: (f) => f(),
    t: String, tf, tn: (n, one, many) => (n === 1 ? one : tf(many, { n })), esc: String, media: String, curLocale: () => 'en-US',
    byId: (id) => ({ id, name: `Game ${id}` }), libApp: () => null, render: () => {}, refreshState: async () => {},
    saveUi: async (x) => { Object.assign(ui, x); }, toast: (m) => say('toast', m), fail: (e) => say('fail', e.message || e),
    startInstall: (id, dir, tag) => say('install', id, tag),
  });
  vm.runInContext(code, c);
  const G = c.window.iosGames;
  const screen = Object.assign({ up: () => true, big: () => false, open: () => say('open'), close: () => say('close'), paint: () => {}, tell: (m) => { screen.told = m; say('tell', m.id); }, pick: (id, tag) => say('pick', id, tag), resume: (id) => say('resume', id) }, layout);
  if (G) G.layout(screen);
  return {
    G, S: c.S, did, store, part, screen, document,
    // What was done, without the questions about the certificate and the last game.
    acts: () => did.filter((x) => !/^(status|last)$/.test(x)),
    certificate: (r) => { heard['ios-certificate']({ payload: r }); return flush(); },
    // Lets the time pass for whatever is waiting.
    later: async () => { for (const x of timers.splice(0)) x.f(); await flush(); },
  };
}
// Lists made in the page's own context, as ones of this file's.
const labels = (v) => Array.from(v.acts, ([, label]) => label);
const keys = (told) => Array.from(told.acts, ([k]) => k);

test('nothing of it runs on any other system', () => {
  for (const os of ['android', 'windows', 'linux', 'macos', '']) assert.equal(launcher({ os }).G, undefined, os);
});

test('Get before games are set up opens the set-up, and the game follows once it worked', async () => {
  const p = launcher();
  assert.equal(await p.G.gate('zelda', 'v2'), false);
  await flush();
  assert.deepEqual(p.acts(), ['open']);
  await p.G.act('store');
  p.part.certificate = true;
  await p.certificate({ ok: true });
  assert.equal(p.G.view().title, 'Games Install Right Here');
  await p.later();
  assert.deepEqual(p.acts(), ['open', 'ask:altstore', 'close', 'install:zelda:v2']);
  // From then on Get goes straight through.
  assert.equal(await p.G.gate('mario'), true);
});

test('a set-up the player closed doesn\'t install a game later on', async () => {
  const p = launcher();
  await p.G.gate('zelda');
  await p.G.act('store');
  p.G.closed();
  p.part.certificate = true;
  await p.certificate({ ok: true });
  await p.later();
  assert.ok(!p.did.some((x) => x.startsWith('install')));
});

test('a store picked in Settings gets the game without a set-up, and signs it itself', async () => {
  const p = launcher({ ui: { ios_get: 'sidestore' } });
  assert.equal(await p.G.gate('zelda'), true);
  assert.equal(p.G.hands(), true);
  assert.deepEqual(p.acts(), []);
  // Anything else kept there is the launcher.
  assert.equal(launcher({ ui: { ios_get: 'other' } }).G.store(), '');
});

test('an app built without the games part asks which store installs the game', async () => {
  const p = launcher({ status: { part: false } });
  assert.equal(await p.G.gate('zelda', 'v2'), false);
  assert.equal(p.G.hands(), true);
  assert.deepEqual(p.acts(), ['pick:zelda:v2']);
});

test('the set-up says what to do for the store that signed the launcher', async () => {
  const p = launcher();
  await p.G.look();
  let v = p.G.view();
  assert.deepEqual(labels(v), ['Connect AltStore', 'How It Works']);
  assert.match(v.steps.join(' '), /make up a password/);
  const s = launcher({ status: { store: 'sidestore' } });
  await s.G.look();
  v = s.G.view();
  assert.deepEqual(labels(v), ['Connect SideStore', 'How It Works']);
  assert.doesNotMatch(v.steps.join(' '), /password|AltStore/);
});

const WAYS = ['Connect AltStore', 'Connect SideStore', 'Use a Certificate File', 'How It Works'];
test('not knowing what signed the launcher, one page has every way in, and each goes straight on', async () => {
  const p = launcher({ status: { store: '' } });
  await p.G.look();
  assert.deepEqual(labels(p.G.view()), WAYS);
  await p.G.act('store:sidestore');
  assert.deepEqual(p.acts(), ['ask:sidestore']);
  assert.equal(p.G.view().title, 'Waiting for SideStore…');
  const own = launcher({ status: { store: '' }, core: { pick: { ok: false, why: 'password' } } });
  await own.G.look();
  await own.G.act('pick');
  assert.ok(own.did.includes('pick'));
  // Said on the same page, with every way still there.
  assert.match(own.G.view().no, /password doesn't open/);
  assert.deepEqual(labels(own.G.view()), WAYS);
});

test('a store that\'s here on its own is taken for the one that did it, and the player can say otherwise', async () => {
  const p = launcher({ status: { store: '', guess: 'altstore' } });
  await p.G.look();
  assert.deepEqual(labels(p.G.view()), ['Connect AltStore', 'How It Works', 'I Installed It Another Way']);
  await p.G.act('other');
  assert.deepEqual(labels(p.G.view()), WAYS);
  // Still part way, so the set-up stays up; closed, it's done with.
  assert.equal(p.G.going(), true);
  p.G.closed();
  assert.equal(p.G.going(), false);
  // The store that left its mark on the launcher is the one, whatever else is here.
  const s = launcher({ status: { store: 'sidestore', guess: 'altstore' } });
  await s.G.look();
  assert.deepEqual(labels(s.G.view()), ['Connect SideStore', 'How It Works']);
});

test('How It Works answers what people ask, and goes back to the set-up', async () => {
  const p = launcher();
  await p.G.look();
  await p.G.act('why');
  const v = p.G.view();
  assert.equal(v.title, 'How It Works');
  assert.match(v.facts.flat().join(' '), /every 7 days/);
  assert.match(v.facts.flat().join(' '), /stays on this iPhone/);
  await p.G.act('back');
  assert.equal(p.G.view().title, 'Let RecompLauncher Install Games');
});

test('the day it says is the one iOS stops opening the launcher, when that comes before the certificate\'s', async () => {
  const p = launcher({ status: { certificate: true, until: 1829000000, opens: Date.UTC(2027, 0, 5, 12) / 1000 } });
  await p.G.look();
  assert.equal(p.G.line(), 'Ready until January 5, 2027');
});

test('two days before the launcher stops opening it says so, once a day, and opens the store that refreshes it', async () => {
  const start = async (days, more = {}) => {
    const p = launcher({ status: { certificate: true, opens: Date.now() / 1000 + days * 86400, ...more.status }, kept: more.kept });
    await p.G.start();
    await p.later();
    return p;
  };
  assert.equal((await start(5)).screen.told, undefined);
  assert.equal((await start(-1)).screen.told, undefined);
  const p = await start(1.5);
  assert.match(p.screen.told.text, /unless AltStore refreshes it/);
  await p.G.told('refresh');
  assert.equal(p.did.at(-1), 'ask:altstore');
  assert.equal((await start(1.5, { kept: p.store })).screen.told, undefined);
  // Signed on a computer: no store can do it.
  const own = await start(1.5, { status: { store: '' } });
  assert.match(own.screen.told.text, /Install it again over this one/);
  assert.deepEqual(keys(own.screen.told), ['']);
});

test('while the store is open it says so, and says it when nothing came back', async () => {
  const p = launcher();
  await p.G.look();
  await p.G.act('store');
  assert.equal(p.G.view().title, 'Waiting for AltStore…');
  // The player comes back without having pressed Export.
  p.document.listeners.visibilitychange();
  await p.later();
  const v = p.G.view();
  assert.match(v.no, /AltStore hasn't sent anything back yet/);
  assert.deepEqual(labels(v), ['Connect AltStore', 'How It Works']);
});

test('what went wrong with a certificate is said in words, with a way on', async () => {
  const said = {};
  for (const why of ['password', 'team', 'bad-certificate', '']) {
    const p = launcher();
    await p.G.look();
    await p.G.act('store');
    await p.certificate({ ok: false, why });
    said[why] = p.G.view().no;
    assert.ok(p.G.view().acts.length, why);
  }
  assert.match(said.password, /password doesn't open/);
  assert.match(said.team, /another Apple ID/);
  assert.match(said['bad-certificate'], /Refresh RecompLauncher in AltStore/);
  assert.equal(said[''], said['bad-certificate']);
  const p = launcher({ core: { ask: { ok: false } } });
  await p.G.look();
  await p.G.act('store');
  assert.match(p.G.view().no, /AltStore didn't open.*on this iPhone/);
});

test('an install that stopped for want of a certificate opens the set-up, and other errors don\'t', async () => {
  const p = launcher({ status: { certificate: true } });
  await p.G.look();
  assert.equal(p.G.needs('No space left.', { id: 'zelda' }), false);
  assert.equal(p.G.needs(new Error('Games need setting up again on this device.'), { id: 'zelda' }), true);
  await flush();
  assert.equal(p.G.view().title, 'Set Up Games Again');
  assert.equal(p.G.line(), 'Needs setting up again');
  // One that iOS stopped taking isn't ready, whatever is kept.
  assert.equal(p.G.ready(), false);
  await p.certificate({ ok: true });
  assert.equal(p.G.ready(), true);
});

test('Test It says when iOS no longer takes the certificate', async () => {
  const p = launcher({ status: { certificate: true, until: 1829000000 }, core: { check: { ok: false, why: 'bad-certificate' } } });
  await p.G.look();
  assert.match(p.G.view().ok, /^Ready until .* 2027$/);
  await p.G.act('check');
  assert.match(p.G.view().no, /doesn't accept that certificate/);
  assert.equal(p.G.ready(), false);
});

test('Play covers the screen, remembers where it was pressed and starts the game once', async () => {
  const p = launcher({ layout: { big: () => true } });
  await Promise.all([p.G.play('zelda'), p.G.play('zelda')]);
  assert.deepEqual(p.acts(), ['cover:on', 'play:zelda']);
  const from = p.S.settings.ui.ios_from;
  assert.deepEqual([from.id, from.big], ['zelda', true]);
  // The game says how to come back in the player's language.
  assert.equal(p.S.settings.ui.ios_words.back, 'Back to RecompLauncher');
  assert.equal(p.S.settings.ui.ios_words.quit, 'Quit Game');
});

test('a game that couldn\'t start takes the cover off and says why', async () => {
  const p = launcher({ core: { play: new Error('It broke.') } });
  await p.G.play('zelda');
  assert.deepEqual(p.acts(), ['cover:on', 'play:zelda', 'cover:off', 'fail:It broke.']);
  assert.equal(p.S.settings.ui.ios_from, null);
  // Play works again.
  await p.G.play('zelda');
  assert.equal(p.did.filter((x) => x === 'play:zelda').length, 2);
});

test('a game whose files are gone is offered again, and one that needs signing opens the set-up', async () => {
  const gone = launcher({ library: { zelda: { tag: 'v2' } }, core: { play: new Error('This game\'s files aren\'t on this device anymore. Get it again: your saves are still here.') } });
  await gone.G.play('zelda');
  assert.deepEqual(keys(gone.screen.told), ['get', '']);
  gone.G.told('get', 'zelda');
  assert.equal(gone.did.at(-1), 'install:zelda:v2');
  const first = launcher({ core: { play: new Error('Set up games on this device first.') } });
  await first.G.play('zelda');
  await flush();
  assert.equal(first.did.filter((x) => x === 'open').length, 1);
  await first.certificate({ ok: true });
  await first.later();
  assert.equal(first.did.filter((x) => x === 'play:zelda').length, 2);
});

test('back from a game the launcher opens where Play was pressed, and only for half a day', async () => {
  const back = (o) => { const p = launcher(o); p.G.comeBack(); return p; };
  const from = (at) => ({ ios_from: { id: 'zelda', big: true, at } });
  const p = back({ ui: from(Date.now() - 3600e3), library: { zelda: {} } });
  assert.deepEqual({ ...p.G.from }, { id: 'zelda', big: true });
  // Told once: the next start is a plain one.
  assert.equal(p.S.settings.ui.ios_from, null);
  await p.G.start();
  assert.ok(p.did.includes('resume:zelda'));
  for (const ui of [from(Date.now() - 13 * 3600e3), { ios_from: null }, {}]) assert.deepEqual({ ...back({ ui }).G.from }, { id: '', big: false });
  // A game that's no longer in the Library has no page to go back to.
  const none = back({ ui: from(Date.now()) });
  await none.G.start();
  assert.ok(!none.did.includes('resume:zelda'));
});

// What's said after a game that ended as `r` says.
async function after(r) {
  const p = launcher({ status: { certificate: true }, core: { last: r && { game: 'zelda', name: 'Zelda', secs: 0, error: '', ...r } } });
  await p.G.start();
  await p.later();
  return p.screen.told;
}

test('a game that ended well is left at that', async () => {
  assert.equal(await after(null), undefined);
  assert.equal(await after({ how: 'ended', secs: 900 }), undefined);
});

test('a game that closed by itself is said, with what it said and a way on', async () => {
  const never = await after({ how: 'never', error: 'Library not loaded' });
  assert.equal(never.title, 'Zelda didn\'t start');
  assert.equal(never.more, 'Library not loaded');
  assert.deepEqual(keys(never), ['play', 'get', '']);
  const soon = await after({ how: 'stopped', secs: 5 });
  assert.equal(soon.title, 'Zelda closed unexpectedly');
  assert.match(soon.text, /right after it started/);
  assert.match((await after({ how: 'stopped', secs: 900 })).text, /while you were playing/);
  assert.deepEqual(keys(soon), ['play', '']);
});

test('the player\'s own files are said by name, and those that didn\'t copy too', async () => {
  const run = async (names, missed = 0) => { const p = launcher({ library: { zelda: { name: 'Zelda' } }, core: { files: { names, missed } } }); await p.G.addFiles('zelda'); return p.did.filter((x) => x.startsWith('toast')); };
  assert.deepEqual(await run(['baserom.z64']), ['toast:baserom.z64 is with Zelda now.']);
  assert.deepEqual(await run(['a', 'b'], 1), ['toast:2 files are with Zelda now.', 'toast:1 file couldn\'t be copied.']);
  // Closing iOS's file browser says nothing.
  const p = launcher({ core: { files: new Error('cancelled') } });
  await p.G.addFiles('zelda');
  assert.deepEqual(p.acts(), ['files:zelda']);
});
