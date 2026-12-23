'use strict';
// Settings > iPhone and iPad and My iPhone (ui/iphone.js): what the page shows for what's on the cable and what
// Apple asks, the game files it sends, and the renewal before Apple's last day.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE = fs.readFileSync(path.join(__dirname, '../ui/iphone.js'), 'utf8');
const PHONE = { id: 'p1', name: 'My iPhone', ios: '27.1', cable: true, ready: 'yes' };
const COPY = 5 * 1024 * 1024;
const GAMES = {
  zelda: { id: 'zelda', name: 'Dusklight', game: 'Twilight Princess', support: { easy_setup: true } },
  mario: { id: 'mario', name: 'Coop', game: 'Super Mario 64', support: { easy_setup: true } },
  snake: { id: 'snake', name: 'Snake' },
};
const has = (id, ...files) => ({ id, name: id, files: files.map(([name, size]) => ({ name, size, folder: false })) });
const tick = () => new Promise((ok) => setImmediate(ok));

function page({ ui = {}, view = 'settings', answer = async () => null, owned = {}, core = {} } = {}) {
  const orders = [], toasts = [], timers = [], hears = {}, clicks = [];
  let sides = 0;
  const c = {
    S: { view, setTab: 'iphone', os: 'windows', settings: { ui }, owned },
    T: { event: { listen: (n, f) => { hears[n] = (payload) => f({ payload }); } } },
    invoke: async (cmd, args) => {
      if (cmd !== 'iphone_order') return core[cmd] ? core[cmd](args) : null;
      // Copied out of the page's own world, so it compares as plain data.
      orders.push(JSON.parse(JSON.stringify(args.order)));
      return answer(args.order);
    },
    byId: (id) => GAMES[id], media: (u) => u, pickFile: async () => '/copies/picked.z64',
    t: (s) => s, N_: (s) => s, esc: (s) => String(s), curLocale: () => 'en-US',
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    toast: (m) => toasts.push(m),
    renderSide: () => { sides += 1; },
    saveUi: (patch) => Object.assign(ui, patch),
    setInterval: () => 1, clearInterval: () => {}, setTimeout: (f) => timers.push(f),
    document: { hidden: false, activeElement: null, querySelector: () => null, addEventListener: (n, f) => { if (n === 'click') clicks.push(f); } },
    Date, Math, JSON, Object, Number, String, Array, Promise,
  };
  c.window = c;
  vm.runInNewContext(CODE, c);
  const press = (ip, n) => clicks.forEach((f) => f({ target: { closest: () => ({ dataset: { ip, n } }) } }));
  return { c, ui, orders, toasts, sides: () => sides, press, hear: (m) => hears.iphone(m), drop: (paths) => hears['tauri://drag-drop']({ paths }), html: () => c.iphoneSection(), minuteLater: () => timers.forEach((f) => f()) };
}

test('with no iPhone on the cable the page asks for one, and Install waits', () => {
  const p = page();
  p.html();
  p.hear({ phone: null });
  assert.match(p.html(), /Plug In Your iPhone/);
  assert.match(p.html(), /ip-go" disabled/);
});

test('an iPhone that hasn\'t trusted the computer yet says what to tap', () => {
  const p = page();
  p.hear({ phone: { ...PHONE, ready: 'trust' } });
  assert.match(p.html(), /Tap Trust on its screen/);
  assert.match(p.html(), /ip-go" disabled/);
});

test('an iPhone that\'s ready can be installed on', () => {
  const p = page();
  p.hear({ phone: PHONE });
  assert.match(p.html(), /My iPhone/);
  assert.doesNotMatch(p.html(), /ip-go" disabled/);
});

test('what stopped it is said, and the page is ready to try again', () => {
  const p = page();
  p.hear({ phone: PHONE });
  p.c.S.iphone.busy = true;
  p.hear({ error: 'password' });
  assert.match(p.html(), /email or password isn't right/);
  assert.match(p.html(), /Install on iPhone/);
});

test('a sign-in that failed shows what Apple really said, and a wrong password doesn\'t', () => {
  const p = page();
  p.hear({ phone: PHONE });
  p.c.S.iphone.busy = true;
  p.hear({ error: 'sign-in', detail: 'Auth error -22410: Try again.' });
  assert.match(p.html(), /<small>Auth error -22410: Try again\.<\/small>/);
  p.c.S.iphone.busy = true;
  p.hear({ error: 'password', detail: 'Auth error -20101' });
  assert.doesNotMatch(p.html(), /-20101/);
});

test('the program closing half way isn\'t left looking busy', () => {
  const p = page();
  p.html();
  p.c.S.iphone.busy = true;
  p.hear({ ended: true });
  assert.strictEqual(p.c.S.iphone.busy, false);
});

test('only what the iPhone still asks for is listed at the end', () => {
  const p = page();
  p.html();
  p.hear({ done: { until: 1829000000, trusted: true, developer_mode: false } });
  assert.match(p.html(), /Turn On Developer Mode/);
  assert.doesNotMatch(p.html(), /Trust the App/);
});

test('a page that can\'t reach the program says why once and stops asking', async () => {
  const p = page({ answer: async () => { throw new Error('No internet'); } });
  p.html();
  await tick();
  assert.match(p.html(), /No internet/);
  assert.match(p.html(), /Try Again/);
  assert.strictEqual(p.orders.length, 1);
});

test('nothing is started for a player who never installed it on an iPhone', () => {
  const p = page({ view: 'home' });
  p.minuteLater();
  assert.strictEqual(p.orders.length, 0);
});

test('it renews by itself in its last three days, with the iPhone there', () => {
  const soon = Math.round(Date.now() / 1000) + 2 * 86400;
  const p = page({ view: 'home', ui: { iphone: { until: soon } } });
  p.minuteLater();
  p.hear({ phone: PHONE, email: 'a@example.com' });
  p.hear({ done: { until: 1829000000 } });
  assert.deepStrictEqual(p.orders.map((o) => o.do), ['look', 'renew']);
  assert.strictEqual(p.ui.iphone.until, 1829000000);
  assert.match(p.toasts[0], /renewed until/);
});

test('it isn\'t renewed while there are days to go', () => {
  const later = Math.round(Date.now() / 1000) + 6 * 86400;
  const p = page({ view: 'home', ui: { iphone: { until: later } } });
  p.minuteLater();
  assert.strictEqual(p.orders.length, 0);
});

test('a renewal that needs the player tells them once', () => {
  const soon = Math.round(Date.now() / 1000) + 86400;
  const p = page({ view: 'home', ui: { iphone: { until: soon } } });
  for (let i = 0; i < 2; i++) {
    p.minuteLater();
    p.hear({ phone: PHONE, email: 'a@example.com' });
    p.hear({ error: 'sign-in-again' });
  }
  assert.strictEqual(p.toasts.length, 1);
});

// ---------- game files ----------
function withGames(games, opt = {}) {
  const p = page(opt);
  p.html();
  p.hear({ phone: PHONE });
  p.hear({ games });
  return p;
}
const sends = (p) => p.orders.filter((o) => o.do === 'send').map((o) => [o.game, o.files]);

test('its games are asked for once, when the iPhone is there', () => {
  const p = page();
  p.html();
  p.hear({ phone: { ...PHONE, ready: 'trust' } });
  p.hear({ phone: PHONE });
  p.hear({ phone: PHONE });
  assert.deepStrictEqual(p.orders.filter((o) => o.do === 'games').map((o) => o.phone), ['p1']);
});

test('an iPhone without RecompLauncher is offered the install, not the files', () => {
  const p = withGames(null);
  assert.match(p.html(), /Install on iPhone/);
  assert.doesNotMatch(p.html(), /Games on Your iPhone/);
});

test('each game says what it needs, what is there already and what this computer has', () => {
  const p = withGames([has('snake'), has('zelda', ['rom.iso', COPY]), has('mario')], { owned: { zelda: { path: 'D:\\ROMs\\rom.iso', size: COPY }, mario: { path: '/roms/sm64.z64', size: COPY } } });
  assert.match(p.html(), /rom\.iso is with it/);
  assert.match(p.html(), /sm64\.z64 is on this computer/);
  assert.match(p.html(), /Send its files here, if it asks for any/);
});

test('a copy the player put there by hand counts, a save doesn\'t', () => {
  const p = withGames([has('zelda', ['mine.iso', COPY]), has('mario', ['save.bin', 900])]);
  assert.match(p.html(), /mine\.iso is with it/);
  assert.match(p.html(), /Needs your own copy of Super Mario 64/);
});

test('Send sends the copy found on this computer to that iPhone', () => {
  const p = withGames([has('mario')], { owned: { mario: { path: '/roms/sm64.z64', size: COPY } } });
  p.press('send', 'mario');
  assert.deepStrictEqual(p.orders.at(-1), { do: 'send', phone: 'p1', game: 'mario', files: ['/roms/sm64.z64'] });
  p.hear({ sending: 'mario', pct: 40 });
  assert.match(p.html(), /Sending sm64\.z64/);
  assert.match(p.html(), /40%/);
  p.hear({ sent: { game: 'mario', files: [{ name: 'sm64.z64', size: COPY, folder: false }] } });
  assert.match(p.html(), /sm64\.z64 is with it/);
});

test('Send All sends one after another', () => {
  const p = withGames([has('mario'), has('zelda')], { owned: { mario: { path: '/roms/a.z64', size: 1 }, zelda: { path: '/roms/b.iso', size: 1 } } });
  p.press('send-all');
  assert.deepStrictEqual(sends(p), [['mario', ['/roms/a.z64']]]);
  p.hear({ sent: { game: 'mario', files: [] } });
  assert.deepStrictEqual(sends(p).at(-1), ['zelda', ['/roms/b.iso']]);
});

test('a send that fails says why, and Try Again sends the same file', () => {
  const p = withGames([has('mario')], { owned: { mario: { path: '/roms/a.z64', size: 1 } } });
  p.press('send', 'mario');
  p.hear({ error: 'space', game: 'mario' });
  assert.match(p.html(), /Your iPhone is full/);
  p.press('retry', 'mario');
  assert.deepStrictEqual(sends(p), [['mario', ['/roms/a.z64']], ['mario', ['/roms/a.z64']]]);
});

test('Cancel leaves no error, and the games are looked at again', () => {
  const p = withGames([has('mario')], { owned: { mario: { path: '/roms/a.z64', size: 1 } } });
  p.press('send', 'mario');
  p.press('stop');
  p.hear({ error: 'stopped' });
  assert.doesNotMatch(p.html(), /Try Again/);
  p.hear({ phone: PHONE });
  assert.strictEqual(p.orders.at(-1).do, 'games');
});

test('a dropped file goes into the game it belongs to', async () => {
  const p = withGames([has('mario'), has('zelda')], { core: { games_of_file: () => ['zelda', 'not-on-the-iphone'] } });
  p.drop(['/desk/tp.iso']);
  await tick();
  assert.deepStrictEqual(sends(p), [['zelda', ['/desk/tp.iso']]]);
});

test('a dropped file nobody knows asks which game it is for', async () => {
  const p = withGames([has('mario'), has('zelda')], { core: { games_of_file: () => [] } });
  p.drop(['/desk/what.bin']);
  await tick();
  assert.deepStrictEqual(sends(p), []);
  assert.match(p.html(), /Which Game Is what\.bin For\?/);
  p.press('for', 'mario');
  await tick();
  assert.deepStrictEqual(sends(p), [['mario', ['/desk/what.bin']]]);
});

test('every dropped file nobody knows is asked about, one at a time', async () => {
  const p = withGames([has('mario'), has('zelda')], { core: { games_of_file: () => [] } });
  p.drop(['/desk/one.bin', '/desk/two.bin']);
  await tick();
  assert.match(p.html(), /Which Game Is one\.bin For\?/);
  p.press('for', 'mario');
  await tick();
  assert.match(p.html(), /Which Game Is two\.bin For\?/);
  p.press('skip');
  assert.doesNotMatch(p.html(), /Which Game Is/);
  assert.deepStrictEqual(sends(p), [['mario', ['/desk/one.bin']]]);
});

test('three files dropped for one game all go', async () => {
  const p = withGames([has('zelda')], { core: { games_of_file: () => ['zelda'] } });
  p.drop(['/desk/a.cue', '/desk/a.bin', '/desk/b.bin']);
  await tick();
  p.hear({ sent: { game: 'zelda', files: [] } });
  assert.deepStrictEqual(sends(p), [['zelda', ['/desk/a.cue']], ['zelda', ['/desk/a.bin', '/desk/b.bin']]]);
});

test('another region\'s copy can be swapped for another file', async () => {
  const p = withGames([has('mario')], { core: { copy_check: () => ({ found: 'NSMP', want: ['NSME'] }) } });
  p.press('choose', 'mario');
  await tick();
  p.press('other', 'mario');
  assert.doesNotMatch(p.html(), /This Looks Like Another Copy/);
  await tick();
  assert.match(p.html(), /This Looks Like Another Copy/, 'the new one is looked at too');
});

test('a copy of another region is asked about before it is sent', async () => {
  const p = withGames([has('mario')], { core: { copy_check: () => ({ found: 'NSMP', want: ['NSME'] }) } });
  p.press('choose', 'mario');
  await tick();
  assert.match(p.html(), /Your copy reads as NSMP\. This recomp is made for NSME\./);
  assert.deepStrictEqual(sends(p), []);
  p.press('anyway');
  assert.deepStrictEqual(sends(p), [['mario', ['/copies/picked.z64']]]);
});

test('only the iPhone it was put on is renewed', () => {
  const soon = Math.round(Date.now() / 1000) + 86400;
  const p = page({ view: 'home', ui: { iphone: { until: soon, phone: 'p1' } } });
  p.minuteLater();
  p.hear({ phone: PHONE, email: 'a@example.com' });
  assert.deepStrictEqual(p.orders.map((o) => o.phone), ['p1', 'p1']);
});

test('My iPhone joins the menu once this computer has met an iPhone with RecompLauncher on it', () => {
  const p = page();
  assert.equal(p.c.iphoneMine(), false);
  p.hear({ phone: PHONE });
  p.hear({ games: null });
  assert.equal(p.c.iphoneMine(), false, 'an iPhone without it');
  p.hear({ games: [] });
  assert.equal(p.c.iphoneMine(), true);
  assert.equal(p.sides(), 1, 'the menu is drawn again, once');
  p.hear({ games: [has('zelda')] });
  assert.equal(p.sides(), 1);
});

test('My iPhone in the menu is the same page: it looks for the iPhone and takes a dropped file', async () => {
  const p = page({ view: 'iphone', core: { games_of_file: () => ['zelda'] } });
  assert.match(p.c.iphonePage(), /<h1>My iPhone<\/h1>/);
  assert.ok(p.orders.some((o) => o.do === 'look'));
  p.hear({ phone: PHONE });
  p.hear({ games: [has('zelda')] });
  p.drop(['/copies/tp.iso']);
  await tick();
  await tick();
  assert.ok(p.orders.some((o) => o.do === 'send' && o.game === 'zelda'));
});
