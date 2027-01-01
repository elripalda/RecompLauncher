// A compressed disc image (.rvz, .chd…) for a recomp that reads plain ones: Easy Setup offers to
// make a plain copy. Big Picture's setup screen, run with tv.js's, app.js's and setup-steps.js's
// real code, makes the same offer as the desktop's window, and no screen shows the core's code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { stepsContext, read } = require('./steps-context.cjs');

const app = read('app.js').replace(/\r\n/g, '\n');
const tv = read('tv.js').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const between = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const APP = [
  between(app, '// Smart App Control stopped a program', '// The program the player starts the game through'),
  between(app, '// A setup that stopped', '// Steps that finish quickly still show'),
  fn('verifyLine'), fn('setupSteps'), fn('readSetupAfter'),
].join('\n');
const SCREEN = between(tv, '  const TS = {', '  async function versionsSheet(');
const LEAVE = tv.match(/^  async function leave\(\) \{[^]*?^  }/m)[0];

const REFUSED = 'CONVERT|That\'s a compressed .rvz image, and this recomp reads plain .iso files.';
const SAID = /That&#39;s a compressed \.rvz image, and this recomp reads plain \.iso files\./;
const settle = () => new Promise((done) => setTimeout(done, 5));

// How the core refuses something because of the player's copy (SetupFail in lib.rs).
const badCopy = (message) => ({ message, bad_copy: true });

// Big Picture's setup screen, after Set Up with /games/Hopper.rvz. `says`: what setup answers for a
// path (nothing: it runs), blaming the copy. `plan`: where the plain copy goes.
async function screen({ says = { '/games/Hopper.rvz': REFUSED }, plan = {} } = {}) {
  const w = { calls: [], hears: {}, html: '', closed: false };
  const answers = {
    convert_plan: () => Object.assign({ dest: '/games/Hopper.iso', size: 4000, exists: false }, plan),
    convert_copy: () => new Promise((done, stop) => { Object.assign(w, { made: done, stopped: stop }); }),
    setup_copy: ({ path }) => { if (says[path]) throw badCopy(says[path]); },
  };
  const invoke = async (cmd, args) => {
    w.calls.push([cmd, args && args.path]);
    return answers[cmd] ? answers[cmd](args) : null;
  };
  const el = { className: '', dataset: {}, get innerHTML() { return w.html; }, set innerHTML(h) { w.html = h; } };
  const bar = { style: {} }, far = {};
  const found = { '.tv-setup:not(.out)': el, '.ss-scroll': {}, '.tk u': bar, '.tk b': far };
  const c = stepsContext({}, {
    N_: (s) => s, invoke, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    T: { event: { listen: (name, f) => { w.hears[name] = f; } } },
    TV: { on: true, sheet: null }, stage: () => ({}), focused: () => null, focus() {}, glyph: () => '', sfx() {},
    $: (sel) => found[sel] || null, $$: () => [],
    closeSheet: () => { w.closed = true; c.TV.sheet.onClose(); c.TV.sheet = null; },
    MediaArt: require('../ui/media-art.js'), byId: () => ({ id: 'g', name: 'Hopper' }), parentId: (id) => id, idOnPage: (id) => id,
    saverClose() {}, android: () => false, root: { classList: { add() {} } }, still: () => true, wait: async () => { throw new Error('left'); },
    setupOpened() {}, setupClosed() {}, setupWaits: () => false, stepLeft: () => '', stepEvent: (was, ev) => ev,
    toast: (s) => w.calls.push(['toast', s]), fail: (e) => { throw e; }, fmtB: (n) => `${n} B`, playGame() {},
  });
  c.S.setup.g = { kind: 'iso', needs: 'Your disc', copy: '/games/Hopper.rvz', inputs: [], prepare_options: [] };
  vm.runInContext(`${APP}\n${SCREEN}\n${LEAVE}\nObject.assign(this, { TS, tsBegin, leave });`, c);
  w.open = async () => {
    Object.assign(c.TS, { id: 'g', stage: 'steps', named: { at: 0 } });
    await c.tsBegin('/games/Hopper.rvz');
    await settle();
  };
  await w.open();

  w.stage = () => c.TS.stage;
  w.button = (label) => w.html.match(new RegExp(`data-sheet="(\\d+)">(?:<[^>]*>)*${label}<`));
  w.press = async (label) => {
    const b = w.button(label);
    assert.ok(b, `no ${label} button`);
    c.TV.sheet.items[Number(b[1])].run();
    await settle();
  };
  w.close = () => c.closeSheet();
  w.leave = () => c.leave().catch((e) => { if (!/left/.test(e)) throw e; });
  w.progress = (done, total) => { w.hears.convert({ payload: { done, total } }); return { bar: bar.style.width, far: far.textContent }; };
  w.names = () => w.calls.map(([name]) => name);
  w.setUpWith = () => w.calls.filter(([name]) => name === 'setup_copy').map(([, path]) => path);
  return w;
}

test('Big Picture offers a plain copy of a compressed image, in words', async () => {
  const w = await screen();
  assert.match(w.html, /<h2>Make a Plain Copy\?<\/h2>/);
  assert.match(w.html, SAID);
  assert.doesNotMatch(w.html, /CONVERT/);
  assert.ok(w.button('Try another copy'));
});

test('Make a Plain Copy makes it, then sets the game up with it', async () => {
  const w = await screen();
  await w.press('Make a Plain Copy');
  assert.match(w.html, /<h2>Making a Plain Copy<\/h2><p>Hopper\.iso<\/p>/);
  w.made('/games/Hopper.iso');
  await settle();
  assert.deepEqual(w.setUpWith(), ['/games/Hopper.rvz', '/games/Hopper.iso']);
  assert.equal(w.stage(), 'run');
});

test('it says how far the plain copy is', async () => {
  const w = await screen();
  await w.press('Make a Plain Copy');
  assert.deepEqual(w.progress(1000, 4000), { bar: '25%', far: '1000 B of 4000 B' });
});

test('a plain copy that\'s there already is used as it is', async () => {
  const w = await screen({ plan: { exists: true } });
  await w.press('Make a Plain Copy');
  assert.ok(!w.names().includes('convert_copy'));
  assert.deepEqual(w.setUpWith(), ['/games/Hopper.rvz', '/games/Hopper.iso']);
});

test('pressed twice, it makes one plain copy', async () => {
  const w = await screen();
  w.press('Make a Plain Copy');
  await w.press('Make a Plain Copy');
  assert.equal(w.names().filter((n) => n === 'convert_copy').length, 1);
});

test('Stop goes back to the steps', async () => {
  const w = await screen();
  await w.press('Make a Plain Copy');
  await w.press('Stop');
  assert.ok(w.names().includes('convert_cancel'));
  w.stopped(new Error('Stopped.'));
  await settle();
  assert.equal(w.stage(), 'steps');
});

test('a plain copy that can\'t be made says why, and another copy can be chosen', async () => {
  const w = await screen();
  await w.press('Make a Plain Copy');
  w.stopped(badCopy('The compressed image is cut short.'));
  await settle();
  assert.match(w.html, /The compressed image is cut short\./);
  await w.press('Try another copy');
  assert.equal(w.stage(), 'steps');
});

test('a plain copy there\'s no room for isn\'t the copy\'s fault', async () => {
  const w = await screen();
  await w.press('Make a Plain Copy');
  w.stopped({ message: 'The plain copy needs about 4.4 GB free on that drive, and it has 1.0 GB.', bad_copy: false });
  await settle();
  assert.match(w.html, /The plain copy needs about 4\.4 GB free/);
  assert.equal(w.button('Try another copy'), null);
  await w.press('Try Again');
  assert.equal(w.stage(), 'steps');
});

test('the screen closed meanwhile stops it, and nothing is set up after', async () => {
  const w = await screen();
  await w.press('Make a Plain Copy');
  w.close();
  assert.ok(w.names().includes('convert_cancel'));
  w.made('/games/Hopper.iso');
  await settle();
  assert.deepEqual(w.setUpWith(), ['/games/Hopper.rvz']);
});

test('Big Picture left meanwhile (F11, a controller gone) stops it, and nothing is set up after', async () => {
  const w = await screen();
  await w.press('Make a Plain Copy');
  await w.leave();
  assert.ok(w.names().includes('convert_cancel'));
  w.made('/games/Hopper.iso');
  await settle();
  assert.deepEqual(w.setUpWith(), ['/games/Hopper.rvz']);
});

test('a setup that runs goes on when Big Picture is left', async () => {
  const w = await screen({ says: {} });
  await w.leave();
  assert.equal(w.closed, false);
});

test('a plain copy stopped late doesn\'t end the next one of the same game', async () => {
  const w = await screen();
  await w.press('Make a Plain Copy');
  const late = w.stopped;
  w.close();
  await w.open();
  await w.press('Make a Plain Copy');
  late(new Error('Stopped.'));
  await settle();
  assert.equal(w.stage(), 'convert');
});

test('a copy refused for another reason gets no such offer', async () => {
  const w = await screen({ says: { '/games/Hopper.rvz': 'That file isn\'t there anymore.' } });
  assert.match(w.html, /<h2>That copy didn&#39;t work<\/h2>/);
  assert.equal(w.button('Make a Plain Copy'), null);
});

test('a compressed image refused in another row is said in words', () => {
  const c = stepsContext();
  const disc2 = { id: 'disc2', label: 'Disc 2', role: 'disc', file: true, active: true, path: null };
  const su = { kind: 'iso', needs: 'Your disc', copy: '/games/Disc 1.iso', inputs: [disc2], prepare_options: [] };
  const html = c.stepsView('g', su, { error: REFUSED }, { name: 'Hopper', game: 'Hopper' });
  assert.match(html, SAID);
  assert.doesNotMatch(html, /CONVERT/);
});

test('Check What\'s Wrong says it in words too', async () => {
  const list = { innerHTML: '' };
  const c = vm.createContext({
    S: { library: { g: { id: 'g', name: 'Hopper' } }, settings: {} }, esc: (s) => String(s), t: (s) => s, tf: (s) => s, N_: (s) => s,
    libApp: (g) => g, byId: (id) => ({ id }), noReports: () => false, pluginNoReports: () => false, $: () => list, modal: () => ({ querySelector: () => ({ classList: { add() {} } }) }),
    invoke: async () => [{ level: 'bad', title: 'Your copy of the game isn\'t the one it reads', detail: REFUSED, fix: 'copy' }],
  });
  vm.runInContext(`const TS_ICON = {}, TS_FIX = {};\n${['logSays', 'logChecks', 'troubleshootModal'].map(fn).join('\n')}\n${app.match(/^const gameLines = .*$/m)[0]}\ntroubleshootModal('g');`, c);
  await settle();
  assert.match(list.innerHTML, /That's a compressed \.rvz image/);
  assert.doesNotMatch(list.innerHTML, /CONVERT/);
});
