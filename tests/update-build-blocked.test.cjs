// The update window (Finish the Update) when its build fails: opened, built and pressed through its
// own click handler, with app.js's and setup-steps.js's real code behind it. It says why in the
// player's language, as Easy Setup does, and a file the setup step refused can be chosen again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stepsContext, read } = require('./steps-context.cjs');
const vm = require('node:vm');

const app = read('app.js').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^(?:const|let) ${name} = .*$`, 'm'))[0];
// Smart App Control's texts and what puts them together, whole.
const UNSIGNED = app.slice(app.indexOf('// Smart App Control stopped a program'), app.indexOf('// The program the player starts the game through'));
const APP = [
  ...['SU', 'SU_ORDER', 'setupEnglish', 'SU_FAIL', 'SETUP_BLOCKED', 'setupClosing', 'setupOpened', 'setupClosed'].map(line), UNSIGNED,
  ...['setupBlocked', 'setupFailed', 'setupFail', 'setupFailHtml', 'setupFailRetry', 'setupFailTitle', 'setupFailDetails', 'setupFailAct', 'newPrepOpts', 'verifyLine',
    'suPump', 'suDraw', 'ssDraw', 'ssAct', 'suAct', 'suBegin', 'suAfterCopy', 'suDismiss', 'closeSetup', 'readSetupAfter', 'takeSetupNote', 'setupRunOf'].map(fn),
].join('\n');

const STOPPED = 'Its setup step stopped with code 3.';
const REFUSED = `WRONG_INPUT|update|This is update 1.0, and it needs 1.2.\n${STOPPED}\nReading the update`;
const update = (x) => Object.assign({ id: 'update', label: 'The 1.2 update', role: 'update', file: true, active: true, path: '/old.nsp', extensions: ['nsp'] }, x);

// The window, open on a game whose update needs a new build. words: the player's language.
async function open({ inputs = [], words = {} } = {}) {
  const setup = { kind: 'iso', needs: 'Your game', copy: '/game.iso', inputs, prepare_options: [] };
  const w = { calls: [], html: '', clicks: null };
  // As i18n.js: a text it has, or its first line with what a program printed kept under it.
  const t = (s) => {
    const [head, ...printed] = String(s).split('\n');
    return [words[head] || head, ...printed].join('\n');
  };
  const classes = new Set();
  const classList = {
    add: (n) => classes.add(n),
    remove: (...names) => names.forEach((n) => classes.delete(n)),
    replace: (a, b) => { if (classes.delete(a)) classes.add(b); },
  };
  const box = { dataset: {}, classList, get innerHTML() { return w.html; }, set innerHTML(h) { w.html = h; } };
  const scrim = { contains: () => false, remove() {}, append() {}, addEventListener: (type, f) => { if (type === 'click') w.clicks = f; } };
  let clock = 0;
  const invoke = async (cmd, args) => {
    w.calls.push([cmd, args]);
    if (cmd === 'game_setup') return JSON.parse(JSON.stringify(setup));
    if (cmd === 'setup_input_set') setup.inputs.find((r) => r.id === args.input).path = args.path;
    return null;
  };
  const c = stepsContext({}, {
    t, N_: (s) => s, tf: (s, v) => t(s).replace(/\{(\w+)\}/g, (m, k) => v[k]), invoke,
    // Each look at the clock is a second later, so no step waits to be seen.
    Date: { now: () => (clock += 1000) }, setTimeout, clearTimeout,
    $: (sel) => (sel === '.modal' ? box : null), $$: () => [],
    document: { body: { classList: { contains: () => false }, append() {} }, createElement: () => scrim },
    byId: () => null, parentId: (id) => id, verText: (v) => v, OS_NAME: { linux: 'Linux' },
    MediaArt: require('../ui/media-art.js'), MINMARK: '', setupWaits: () => false, stepEvent: (was, ev) => ev, buildsAfterUpdate: () => false,
    suDrive: { stop() {} }, suTickStop() {}, refreshState: async () => {}, fail: (e) => { throw e; },
    pickFile: async () => '/new.nsp',
    toast: (s) => w.calls.push(['toast', s]), playGame: (id) => w.calls.push(['play', id]),
    navigator: { clipboard: { writeText: async (s) => { w.calls.push(['clip', s]); } } },
  });
  Object.assign(c.S, { os: 'linux', version: '1.0', library: { g: { name: 'Game', tag: 'v2', prev_tag: 'v1' } } });
  vm.runInContext(`${APP}\n${read('update-build.js')}\nthis.SU = SU;`, c);
  await c.updateBuildModal('g');

  const settle = () => new Promise((done) => setTimeout(done, 5));
  w.small = () => classes.has('upd') && !classes.has('su');
  w.names = () => w.calls.map(([name]) => name);
  w.last = (name) => (w.calls.filter(([n]) => n === name).pop() || [])[1];
  w.stage = () => c.SU.stage;
  w.isOpen = () => !!c.SU.el;
  w.press = async (kind, act, input) => {
    const button = w.html.match(new RegExp(`<button[^>]*data-${kind}="${act}"[^>]*>`));
    assert.ok(button, `no ${act} button`);
    assert.doesNotMatch(button[0], / disabled/);
    const pressed = { dataset: { [kind]: act, input } };
    w.clicks({ target: { closest: (sel) => (sel === `[data-${kind}]` ? pressed : null) } });
    await settle();
  };
  w.event = async (ev) => { c.SU.q.push(ev); c.suPump(); await settle(); };
  w.build = () => w.press('up', 'build');
  w.fails = async (text) => { await w.build(); await w.event({ step: 'error', text }); };
  return w;
}

test('a setup program Windows Security stopped is said in words, not as its code', async () => {
  const w = await open();
  await w.fails('SETUP_BLOCKED');
  assert.match(w.html, /Windows Security stopped its setup program\./);
  assert.doesNotMatch(w.html, /SETUP_BLOCKED/);
});

test('a setup program Smart App Control blocked is named, not sent as its code', async () => {
  const w = await open();
  await w.fails('SETUP_UNSIGNED|prepare.exe');
  assert.match(w.html, /Smart App Control blocked prepare\.exe/);
  assert.match(w.html, /Ask the game&#39;s developer to sign it\./);
  assert.doesNotMatch(w.html, /SETUP_UNSIGNED/);
});

test('a blocked setup program gets Close, not Try Again', async () => {
  const w = await open();
  await w.fails('SETUP_BLOCKED');
  assert.match(w.html, /data-up="close">Close/);
  assert.doesNotMatch(w.html, /data-up="again"/);
});

test('a stopped step is said in the player\'s language, with its code', async () => {
  const w = await open({ words: { 'Its setup step stopped with code {code}.': 'Der Setup-Schritt endete mit Code {code}.' } });
  await w.fails(`${STOPPED}\nno space left`);
  assert.match(w.html, /<p class="su-err">Der Setup-Schritt endete mit Code 3\.<\/p>/);
});

test('what the step printed is in its own box, as it printed it', async () => {
  const w = await open();
  await w.fails(`${STOPPED}\nLinking\nno space left`);
  assert.match(w.html, /<pre class="su-tail">Linking\nno space left<\/pre>/);
});

test('any other reason is said in the player\'s language too', async () => {
  const w = await open({ words: { 'The game was removed during setup.': 'Das Spiel wurde entfernt.' } });
  await w.fails('The game was removed during setup.');
  assert.match(w.html, /Das Spiel wurde entfernt\./);
});

test('Copy puts the error on the clipboard', async () => {
  const w = await open();
  await w.fails(`${STOPPED}\nno space left`);
  await w.press('up', 'fail-copy');
  assert.equal(w.last('clip'), `Game · v2 · Linux · RecompLauncher 1.0\n${STOPPED}\nno space left`);
});

test('Open Full Log opens the game\'s setup log', async () => {
  const w = await open();
  await w.fails(`${STOPPED}\nno space left`);
  await w.press('up', 'fail-open');
  assert.equal(w.last('open_setup_log').id, 'g');
});

test('Try Again goes back to Build Now, and a build that works then starts the game', async () => {
  const w = await open();
  await w.fails(STOPPED);
  await w.press('up', 'again');
  await w.build();
  await w.event({ step: 'done' });
  assert.equal(w.last('play'), 'g');
  assert.equal(w.isOpen(), false);
});

test('a refused file with a row: its row is marked with the reason', async () => {
  const w = await open({ inputs: [update()] });
  await w.fails(REFUSED);
  assert.match(w.html, /<b>The 1\.2 update<\/b>/);
  assert.match(w.html, /old\.nsp/);
  assert.match(w.html, /<span class="ss-bad" role="alert">This is update 1\.0, and it needs 1\.2\.<\/span>/);
  assert.equal(w.small(), false);
});

test('another file chosen for it builds in the small window, and the game starts', async () => {
  const w = await open({ inputs: [update()] });
  await w.fails(REFUSED);
  await w.press('ss', 'file', 'update');
  assert.equal(w.last('setup_input_set').path, '/new.nsp');
  await w.press('ss', 'run');
  assert.equal(w.stage(), 'run');
  assert.equal(w.small(), true);
  await w.event({ step: 'done' });
  assert.equal(w.last('play'), 'g');
});

test('a refused file with no row: its name and the reason, without the code', async () => {
  const w = await open({ inputs: [update({ active: false })] });
  await w.fails(REFUSED);
  assert.match(w.html, /<b>The 1\.2 update<\/b><p class="su-err">This is update 1\.0, and it needs 1\.2\.<\/p>/);
  assert.doesNotMatch(w.html, /WRONG_INPUT/);
});

test('a refused file with no row: Choose Another… opens the files', async () => {
  const w = await open({ inputs: [update({ active: false })] });
  await w.fails(REFUSED);
  assert.match(w.html, /data-up="again">Choose Another…/);
  await w.press('up', 'again');
  assert.equal(w.stage(), 'steps');
  assert.match(w.html, /data-ss="file" data-input="game"/);
});

test('a copy that needs a plain one first gets that offer, not its code', async () => {
  const w = await open();
  await w.fails('CONVERT|This recomp reads plain files.');
  assert.match(w.html, /data-su="convert"/);
  assert.doesNotMatch(w.html, /CONVERT\|/);
});

test('Close after a failed build only closes, and the setup is read again', async () => {
  const w = await open();
  await w.fails('SETUP_BLOCKED');
  w.calls.length = 0;
  await w.press('up', 'close');
  assert.equal(w.isOpen(), false);
  assert.deepEqual(w.names().sort(), ['game_setup', 'setup_end']);
});

test('closed while choosing another file: the setup is read again once that pick is dropped', async () => {
  const w = await open({ inputs: [update()] });
  await w.fails(REFUSED);
  await w.press('ss', 'file', 'update');
  w.calls.length = 0;
  await w.press('su', 'close');
  assert.deepEqual(w.names(), ['setup_end', 'game_setup']);
});
