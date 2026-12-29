// The setup window opened again while its setup runs (Run in Background, then the game page):
// a finished step keeps its own last line, and "Reading your copy" names the copy, not the line the
// running step said last ("Translating the game code: main (1 of 4)" under Reading your copy).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js');
const pick = (re) => app.match(re)[0];

// The real setupModal, jobSteps, suLines and verifyLine, with the window's drawing left out.
function reopen(job) {
  const heard = {};
  const el = { classList: { contains: () => false }, addEventListener: (name, f) => { heard[name] = f; }, set innerHTML(v) {} };
  const c = vm.createContext({
    S: { setupJobs: { 'poko-game': job }, setup: {}, library: {} },
    document: { body: { classList: { contains: () => false }, append() {} }, createElement: () => el },
    parentId: (id) => id.split('--')[0],
    t: (s) => s,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    fmtB: String,
    esc: String,
    baseName: (p) => String(p).split(/[\\/]/).pop(),
    stepLeft: () => '',
    closeSetup() {},
    setupOpened() {},
    suDraw() {},
    toast() {},
    $: () => null,
    heard,
  });
  const src = [
    pick(/^const SU = \{[^\n]*/m),
    pick(/^function verifyLine\([^]*?^}/m),
    read('ui/setup-steps.js').match(/^function stepsFromKept\([^]*?^}/m)[0],
    pick(/^function jobSteps\([^]*?^}/m),
    pick(/^async function setupModal\(id\) \{[^]*?^}/m),
    pick(/^function setupWindow\(id\) \{[^]*?^}/m),
    pick(/^function setupWaits\([^]*?^}/m),
    pick(/^function suLines\(\) \{[^]*?^}/m),
    pick(/^function setupRunOf\([^]*?^}/m),
  ].join('\n');
  vm.runInContext(`${src}\nthis.SU = SU; this.setupModal = setupModal; this.suLines = suLines;`, c);
  return c;
}

const translating = {
  id: 'poko-game',
  step: 'extras',
  pct: 0.1,
  extras: true,
  text: 'Translating the game code: main (1 of 4), working out the flags',
  copy: 'D:\\Games\\Pokopia.nup',
  said: { verify: 'Files selected.' },
};

test('opened again mid-build: Reading your copy names the copy, not the build line', async () => {
  const c = reopen(translating);
  await c.setupModal('poko-game');
  const { sub } = c.suLines();
  assert.equal(sub.read, 'Pokopia.nup');
  // The line under the title (su-now) is SU.path: the copy too.
  assert.equal(c.SU.path, 'D:\\Games\\Pokopia.nup');
});

test('opened again mid-build: a finished step keeps the last line it said', async () => {
  const c = reopen(translating);
  await c.setupModal('poko-game');
  const { sub } = c.suLines();
  assert.equal(sub.verify, 'Files selected.');
  // The running step shows its progress line, and only it.
  assert.equal(sub.extras, translating.text);
  assert.ok(!Object.values(sub).filter((s) => s !== sub.extras).some((s) => /Translating/.test(s)));
});

test('a child game opened again finds its recomp running', async () => {
  const c = reopen(translating);
  await c.setupModal('poko-game--sub');
  assert.equal(c.suLines().sub.read, 'Pokopia.nup');
});

test('built from what it kept: no copy, and the read step keeps its own line', async () => {
  const c = reopen({ id: 'poko-game', step: 'extras', extras: true, text: 'Building', said: { read: 'What it kept from your copy' } });
  await c.setupModal('poko-game');
  assert.equal(c.SU.path, '');
  assert.equal(c.suLines().sub.read, 'What it kept from your copy');
});

test('Finish the Update opened again mid-build: the same lines', () => {
  const upd = read('ui/update-build.js');
  const c = reopen(translating);
  Object.assign(c, { CHECK: '', newPrepOpts: () => [], updDraw() {}, $: () => null });
  const src = [upd.match(/^function updRun\([^]*?^}/m)[0], upd.match(/^async function updateBuildModal\(id\) \{[^]*?^}/m)[0]].join('\n');
  vm.runInContext(`${src}\nthis.updateBuildModal = updateBuildModal; this.updRun = updRun;`, c);
  c.S.setup['poko-game'] = {};
  return c.updateBuildModal('poko-game').then(() => {
    const html = c.updRun({}, {});
    assert.match(html, /<b>Reading your copy<\/b><span>Pokopia\.nup<\/span>/);
    assert.match(html, /<b>Checking your copy<\/b><span>Files selected\.<\/span>/);
    assert.equal(html.match(/Translating/g).length, 1);
  });
});

// Try Again after a failure goes back to the steps with what the window has (SU.named), so that has
// to be this game's copy, not the one from a window opened for another game in between.
test('opened again after another game\'s window: it has this setup\'s copy', async () => {
  const c = reopen(translating);
  c.SU.named = { at: 1, copy: 'D:\\Games\\Other.iso' };
  await c.setupModal('poko-game');
  assert.equal(c.SU.named.copy, 'D:\\Games\\Pokopia.nup');
});

// The real tvSetup, opened on the same running setup.
function reopenTv(job) {
  const tv = read('ui/tv.js');
  const c = reopen(job);
  Object.assign(c, { TV: {}, tsDraw() {}, sfx() {} });
  const src = [tv.match(/^ {2}const TS = [^\n]*/m)[0], tv.match(/^ {2}async function tvSetup\(id\) \{[^]*?^ {2}}/m)[0], tv.match(/^ {2}function tsLines\(\) \{[^]*?^ {2}}/m)[0]].join('\n');
  vm.runInContext(`${src}\nthis.TS = TS; this.tvSetup = tvSetup; this.tsLines = tsLines;`, c);
  return c;
}

test('Big Picture opened again after another game\'s setup: it has this setup\'s copy', async () => {
  const c = reopenTv(translating);
  c.TS.named = { at: 1, copy: 'D:\\Games\\Other.iso' };
  await c.tvSetup('poko-game');
  assert.equal(c.TS.named.copy, 'D:\\Games\\Pokopia.nup');
});

test('Big Picture opened again mid-build: the copy and the finished steps, the same way', async () => {
  const c = reopenTv(translating);
  await c.tvSetup('poko-game');
  assert.equal(c.TS.path, 'D:\\Games\\Pokopia.nup');
  assert.equal(c.TS.steps.verify.text, 'Files selected.');
  assert.equal(c.TS.steps.read, undefined);
});

test('opened again while it waits for another build: its first step says it waits', async () => {
  const c = reopen({ id: 'poko-game', step: 'queued', extras: true, copy: 'D:\\Games\\Pokopia.nup' });
  await c.setupModal('poko-game');
  assert.equal(c.suLines().sub.read, 'Waiting for the build before it');
});

test('its turn came: the first step names the copy again', async () => {
  const c = reopen({ id: 'poko-game', step: 'read', extras: true, copy: 'D:\\Games\\Pokopia.nup' });
  await c.setupModal('poko-game');
  assert.equal(c.suLines().sub.read, 'Pokopia.nup');
});

test('a game of several opened again while its recomp waits for another build says it waits', async () => {
  const c = reopen({ id: 'poko-game', step: 'queued', extras: true, copy: 'D:\\Games\\Pokopia.nup' });
  await c.setupModal('poko-game--sub');
  assert.equal(c.suLines().sub.read, 'Waiting for the build before it');
});

// It fails, and Try Again goes back to the steps in that same window: their buttons work there too.
test('opened again, then stopped: the steps\' buttons work', async () => {
  const c = reopen(translating);
  const pressed = [];
  Object.assign(c, { ssDraw() {}, stepsAction: async (id, act, input) => { pressed.push([id, act, input]); } });
  vm.runInContext([pick(/^async function suAct\([^]*?^}/m), pick(/^async function ssAct\([^]*?^}/m)].join('\n'), c);
  const press = (dataset) => c.heard.click({ target: { closest: (sel) => (sel === `[data-${Object.keys(dataset)[0]}]` ? { dataset } : null) } });
  await c.setupModal('poko-game');
  c.SU.stage = 'error';
  await press({ su: 'retry' });
  await press({ ss: 'file', input: 'keys' });
  assert.deepEqual(pressed, [['poko-game', 'file', 'keys']]);
});

// Which steps it has goes by the setup it's opened on, not by the one the window showed before: a
// build from what the game kept has no copy to read or check, any other reads and checks its own.
const builds = [
  { what: 'a setup with a copy, after a build from what a game kept', job: translating, was: true, steps: 'read,verify,extras,setup' },
  { what: 'a build from what it kept, after a setup with a copy', job: { id: 'poko-game', step: 'extras', extras: true }, was: false, steps: 'extras,setup' },
  { what: 'a setup of named files with no main copy', job: { id: 'poko-game', step: 'read', extras: true }, inputs: [{ id: 'keys' }], was: true, steps: 'read,verify,extras,setup' },
];
for (const { what, job, inputs = [], was, steps } of builds) {
  test(`opened again on ${what}: its own steps`, async () => {
    const c = reopen(job);
    c.S.setup['poko-game'] = { inputs };
    c.SU.kept = was;
    await c.setupModal('poko-game');
    assert.equal(c.suLines().order.join(), steps);
  });

  test(`Big Picture opened again on ${what}: its own steps`, async () => {
    const c = reopenTv(job);
    c.S.setup['poko-game'] = { inputs };
    c.TS.kept = was;
    await c.tvSetup('poko-game');
    assert.equal(c.tsLines().order.join(), steps);
  });
}

// The page was loaded again meanwhile: the running setup is known at once, what the game asks for
// only later. Its named files may be what the first steps read and check, so none is left out.
for (const known of [undefined, 'loading']) {
  test(`opened again before the game's files are known (${known}): every step is there`, async () => {
    const job = { id: 'poko-game', step: 'read', extras: true }, desktop = reopen(job), tv = reopenTv(job);
    for (const c of [desktop, tv]) c.S.setup['poko-game'] = known;
    await desktop.setupModal('poko-game');
    await tv.tvSetup('poko-game');
    assert.equal(desktop.suLines().order.join(), 'read,verify,extras,setup');
    assert.equal(tv.tsLines().order.join(), 'read,verify,extras,setup');
  });
}
