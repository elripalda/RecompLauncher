// Easy Setup in Big Picture tells what its desktop window tells: why Play opened it, a failure once, and
// the game's own state after it is closed. The page's own code, from app.js and tv.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { stepsContext, read } = require('./steps-context.cjs');

const app = read('app.js').replace(/\r\n/g, '\n');
const tv = read('tv.js').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const tvFn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const listener = app.slice(app.indexOf("T.event.listen('setup',"), app.indexOf('\n});\n', app.indexOf("T.event.listen('setup',")) + 4);
const CUT = "Its last build didn't finish. Set it up again before you play.";

// Big Picture is on, and hopper and tuffy both need the player's copy.
function bigPicture() {
  const did = [];
  const el = { dataset: {}, append() {} };
  const nothing = () => {};
  const c = stepsContext({}, {
    N_: (s) => s, invoke: async () => null, fail: nothing, did,
    $: (sel) => (sel.startsWith('.tv-setup') || sel === '.ss-scroll' ? el : null), $$: () => [], stage: () => el,
    setupRunOf: (id) => id, parentId: (id) => id, idOnPage: (id) => id, byId: (id) => ({ id, name: id }), editionsFor: () => null,
    document: { body: { classList: { contains: () => true } } },
    setupOnScreen: () => null, QUIET: new Map(), TS: { id: null }, TV: { on: true, sheet: null }, SU: {},
    focused: () => null, focus: nothing, sfx: nothing, draw: nothing, clearInterval: nothing, setTimeout: nothing, closeSheet: nothing, runtimeFetch: nothing,
    setupOpened: nothing, setupClosed: nothing, noteBuilt: nothing, updateBuildDue: () => false, buildLeft: nothing, nextInLine: nothing, modsFreeAgain: nothing, render: nothing,
    onSetupFinished: (id, watching) => did.push(['finished', id, watching]), setupFailShort: String, toast: (text) => did.push(['toast', text]),
    MediaArt: require('../ui/media-art.js'), OS_NAME: {},
    T: { event: { listen: (name, f) => { c.hear = (p) => f({ payload: p }); } } },
  });
  vm.runInContext([tvFn('tvSetup'), tvFn('tsDraw'), tv.match(/^  window\.tvSetupId = .*$/m)[0], 'window.tvSetup = tvSetup;',
    line('setupShownId'), line('setupShows'), fn('takeSetupNote'), fn('setupModal'), fn('readSetupAfter'), listener].join('\n'), c);
  for (const id of ['hopper', 'tuffy']) c.S.setup[id] = { kind: 'iso', needs: 'Your disc', copy: null, inputs: [], prepare_options: [] };
  return { c, did };
}

test('it says why Play opened it', async () => {
  const { c } = bigPicture();
  c.S.setupNote = { id: 'hopper', text: CUT };
  await c.setupModal('hopper');
  assert.equal(c.TS.named.error, CUT);
});

test('why it opened is said once', async () => {
  const { c } = bigPicture();
  c.S.setupNote = { id: 'hopper', text: CUT };
  await c.setupModal('hopper');
  await c.setupModal('hopper');
  assert.equal(c.TS.named.error, '');
});

test('another game\'s setup doesn\'t say it', async () => {
  const { c } = bigPicture();
  c.S.setupNote = { id: 'hopper', text: CUT };
  await c.setupModal('tuffy');
  assert.equal(c.TS.named.error, '');
});

test('a failure on the open setup has no message over it', async () => {
  const { c, did } = bigPicture();
  await c.setupModal('hopper');
  c.hear({ id: 'hopper', step: 'error', text: 'The drive is full.' });
  assert.deepEqual(did, []);
});

test('a failure of another game\'s setup is still said', async () => {
  const { c, did } = bigPicture();
  await c.setupModal('tuffy');
  c.hear({ id: 'hopper', step: 'error', text: 'The drive is full.' });
  assert.deepEqual(did, [['toast', 'The drive is full.']]);
});

test('a setup that finishes behind another game\'s is still said', async () => {
  const { c, did } = bigPicture();
  await c.setupModal('tuffy');
  c.hear({ id: 'hopper', step: 'done' });
  assert.deepEqual(did, [['finished', 'hopper', false]]);
});

// closed at that stage -> which game's state was read again
for (const [stage, want] of [['error', ['hopper']], ['steps', []], ['bg', []]]) {
  test(`closed at "${stage}", it reads ${want.length ? 'what the game has now' : 'nothing again'}`, async () => {
    const { c } = bigPicture();
    const read = [];
    await c.setupModal('hopper');
    c.loadSetup = (id) => read.push(id);
    c.TS.stage = stage;
    c.TV.sheet.onClose();
    assert.deepEqual(read, want);
  });
}
