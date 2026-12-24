const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = ['app.js', 'engines.js'].map((f) => fs.readFileSync(require('node:path').join(__dirname, '../ui/' + f), 'utf8')).join('\n');
const tvSource = fs.readFileSync(require('node:path').join(__dirname, '../ui/tv.js'), 'utf8');
function render(p) {
  const ctx = vm.createContext({p, t:s=>s, tf:(s,a)=>s.replace(/\{(\w+)\}/g,(_,k)=>a[k]), fmtNum:n=>String(n), fmtB:n=>`${n} B`, esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')});
  for (const name of ['engineSetupPercent', 'engineSetupProgress']) {
    vm.runInContext(source.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0], ctx);
  }
  return vm.runInContext('engineSetupProgress(p)',ctx);
}
test('engine progress uses work fraction and labels ETA as current-step time', () => {
  const html=render({text:'Mac shaders · compiling',fraction:0.525,stage:5,stages:11,done:951,total:1812,unit:'shaders',eta_seconds:5.46,elapsed_seconds:90});
  assert.match(html,/52%/);
  assert.match(html,/value="52"/);
  assert.match(html,/Stage 5 of 11/);
  assert.match(html,/951 of 1812 shaders/);
  assert.match(html,/About 6 s remaining for this step/);
  assert.match(html,/Stage elapsed: 1 min 30 s/);
});
test('unknown progress stays indeterminate and does not invent an ETA', () => {
  const html=render({text:'Checking <inputs>',fraction:null,eta_seconds:null,elapsed_seconds:null});
  assert.match(html,/<progress[^>]*>/);
  assert.doesNotMatch(html,/value=|remaining|%/);
  assert.match(html,/Checking &lt;inputs>/);
});
test('zero progress is measurable but an exhausted ETA never says the install is complete', () => {
  const html=render({text:'Compiling',fraction:0,eta_seconds:0,done:0,total:100,unit:'shaders',estimated:true});
  assert.match(html,/value="0"/);
  assert.match(html,/0 of ~100 shaders/);
  assert.doesNotMatch(html,/remaining|complete|100%/);
});

test('Big Picture reports indeterminate background engine work without a made-up percentage', () => {
  const progress = { step: 'extras', pct: 0, engine_progress: { text: 'Compiling shaders', fraction: null } };
  const ctx = vm.createContext({
    S: { setupJobs: { g: progress }, library: { g: { engine_build: { state: 'pending' } } } },
    status: () => 'settingup', btn: (_key, _act, label) => label, t: String, esc: String,
    tf: (s, fields) => s.replace('{pct}', fields.pct),
  });
  for (const name of ['engineSetupPercent', 'setupProgressLabel', 'engineSetupProg', 'setupProg', 'setupLine']) {
    vm.runInContext(source.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0], ctx);
  }
  vm.runInContext(tvSource.match(/^  function mainButton\([^]*?^  }/m)[0], ctx);
  assert.match(ctx.mainButton({ id: 'g' }, 'play'), /Compiling shaders/);
  assert.doesNotMatch(ctx.mainButton({ id: 'g' }, 'play'), /%/);
  progress.engine_progress.fraction = 0.525;
  assert.match(ctx.mainButton({ id: 'g' }, 'play'), /52%/);
});

test('the desktop setup window offers Minimize for engine work and keeps it in place as progress changes', () => {
  const box = { dataset: {}, classList: { remove() {} }, innerHTML: '', firstChild: null };
  const progress = { outerHTML: '' };
  const event = { engine_progress: { text: 'Compiling shaders', fraction: 0.25 } };
  const ctx = vm.createContext({
    S: { setup: {}, library: { g: { engine_build: { state: 'pending' } } } },
    SU: { id: 'g', el: {}, stage: 'run', step: 'extras', steps: { extras: event }, at: 0, tick: 1 },
    suDrive: { start() {}, stop() {} }, byId: () => ({ name: 'Game' }),
    $: (s) => s === '.modal' ? box : s === '.su-r .engine-progress' && box.innerHTML.includes('engine-progress') ? progress : null,
    esc: String, t: String, gameMediaHtml: () => '', XMARK: '', MINMARK: '', engineSetupProgress: render,
  });
  vm.runInContext(source.match(/^function suDraw\([^]*?^}/m)[0], ctx);
  ctx.suDraw();
  const first = box.innerHTML;
  const buttons = [...first.matchAll(/data-su="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(buttons, ['min', 'close']);
  const did = [];
  Object.assign(ctx, { suBackground: () => did.push('went to the background'), closeSetup: () => did.push('asked to stop') });
  vm.runInContext(source.match(/^async function suAct\([^]*?^}/m)[0], ctx);
  for (const su of buttons) ctx.suAct({ dataset: { su } });
  assert.deepEqual(did, ['went to the background', 'asked to stop']);
  assert.match(first, /value="25"/);
  event.engine_progress.fraction = 0.5;
  ctx.suDraw();
  assert.equal(box.innerHTML, first);
  assert.match(progress.outerHTML, /value="50"/);
});

test('Big Picture keeps the background and cancel controls in place as engine progress changes', () => {
  const panel = { dataset: {} };
  const progress = { outerHTML: '' };
  const event = { engine_progress: { text: 'Compiling shaders', fraction: 0.25 } };
  const ctx = vm.createContext({
    S: { setup: {}, library: { g: { engine_build: { state: 'pending' } } } },
    TV: {}, TS: { id: 'g', stage: 'run', step: 'extras', steps: { extras: event } },
    stage: () => ({}), byId: () => ({ name: 'Game' }), focused: () => null,
    $: (s) => s === '.tv-setup:not(.out)' ? panel : s === '.engine-progress' ? progress : null,
    esc: String, t: String, gameMediaHtml: () => '', engineSetupProgress: render,
  });
  vm.runInContext(tvSource.match(/^  function tsDraw\([^]*?^  }/m)[0], ctx);
  ctx.tsDraw();
  const first = panel.innerHTML;
  assert.match(first, /Run in Background/);
  assert.match(first, /Cancel Setup/);
  assert.match(first, /value="25"/);
  event.engine_progress.fraction = 0.5;
  ctx.tsDraw();
  assert.equal(panel.innerHTML, first);
  assert.match(progress.outerHTML, /value="50"/);
});

test('Big Picture redraws the page when an engine game prepared outside the setup window starts and ends', () => {
  const heard = [];
  const queued = [];
  let redraws = 0;
  const words = { textContent: '' };
  const ctx = vm.createContext({
    T: { event: { listen: (name, f) => heard.push(f) } },
    S: { library: { engine: { engine_build: { state: 'pending' } }, other: { engine_build: { state: 'pending' } }, plain: {} } },
    TV: { on: true }, TS: { id: 'engine', stage: 'run', q: queued },
    idOnPage: (id) => id, tsPump() {}, soon: () => { redraws += 1; },
    CSS: { escape: String }, $$: () => [words], setupLine: (p) => p.text,
  });
  const source = tvSource.match(/^  T\.event\.listen\('setup'[^]*?(?=^  window\.tvSetup = )/m)[0];
  vm.runInContext(source, ctx);
  const hear = (id, step = 'extras', text = '') => heard.forEach((f) => f({ payload: { id, step, text } }));

  hear('engine');
  assert.equal(queued.length, 1, 'the open setup window takes its own events');
  assert.equal(redraws, 0, 'and the page under it stays still');
  ctx.TS.stage = 'bg';
  hear('engine');
  assert.equal(queued.length, 1);
  assert.equal(redraws, 1);
  hear('engine', 'extras', 'Building the game · 42%');
  assert.equal(redraws, 1, 'progress leaves the page and its focus alone');
  assert.equal(words.textContent, 'Building the game · 42%', 'and only the button says it');
  hear('other');
  assert.equal(redraws, 2, 'another one that starts beside it shows');
  hear('engine');
  hear('other');
  assert.equal(redraws, 2, 'and two at once still only write their words');
  hear('engine', 'done');
  assert.equal(redraws, 3);
  hear('plain');
  assert.equal(redraws, 3, 'an ordinary game redraws as it did');
  ctx.TS.stage = 'run';
  ctx.TS.id = 'other';
  hear('other');
  ctx.TS.stage = 'bg';
  hear('other');
  assert.equal(redraws, 4, 'one that leaves its setup window shows on the page');
});
test('a finished engine install opens its setup unless another setup is open', () => {
  // busy is setupOpen, a function: read as a value it is always truthy and the setup never opens.
  const branch = source.match(/if \(byId\(id\)\?\.engine\) \{[^]*?\n        \}/)[0];
  assert.match(branch, /if \(auto && !busy\(\)\) return setupModal\(id\);/);
  assert.match(source, /const busy = setupOpen;/);
});

// engines.js with a player's language that says every text in capitals, but keeps {names} as they are.
function inAnotherLanguage(more = {}) {
  const loud = (s) => s.split(/(\{\w+\})/).map((part) => part.startsWith('{') ? part : part.toUpperCase()).join('');
  const ctx = vm.createContext({
    N_: (s) => s, t: loud, tf: (s, a) => loud(s).replace(/\{(\w+)\}/g, (_, k) => a[k]), esc: String, fmtNum: String, fmtB: String,
    S: { library: {} }, byId: () => null, ...more,
  });
  vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '../ui/engines.js'), 'utf8'), ctx);
  return ctx;
}
test('an engine step is said in the language of the player everywhere it shows', () => {
  const ctx = inAnotherLanguage();
  const ev = { engine_progress: { text: 'Copying game files', fraction: null } };
  assert.equal(ctx.engineSetupProg(ev).label, 'COPYING GAME FILES');
  assert.equal(ctx.setupProgressLabel(ev), 'COPYING GAME FILES');
  assert.match(ctx.engineSetupProgress(ev.engine_progress), /<h3>COPYING GAME FILES<\/h3>/);
});
test('the file rows of an engine game are labelled in the language of the player, around their version', () => {
  const ctx = inAnotherLanguage({ byId: () => ({ engine: 'nxnative' }) });
  const inputs = ['Your game (v1.0 beta)', 'Game update (v1.1, if separate)', 'Your PlayStation 2 disc image'].map((label) => ({ label }));
  const labels = ctx.engineLabels('g', { inputs }).inputs.map((row) => row.label);
  assert.deepEqual([...labels], ['YOUR GAME (v1.0 beta)', 'GAME UPDATE (v1.1, IF SEPARATE)', 'YOUR PLAYSTATION 2 DISC IMAGE']);
});
test('the file an engine game needs is said in the language of the player and still known as a disc', () => {
  const ctx = inAnotherLanguage({ byId: () => ({ engine: 'ps2' }) });
  const su = ctx.engineLabels('g', { needs: 'Your PlayStation 2 disc image' });
  assert.equal(su.needs, 'YOUR PLAYSTATION 2 DISC IMAGE');
  Object.assign(ctx, { ROM_EXTS: { disc: ['iso'] }, extsFor: () => null, inputCopyExts: () => [], setup: su });
  vm.runInContext('S.setup = { g: setup };' + source.match(/^function copyPickOpts\([^]*?^}/m)[0], ctx);
  su.needs = 'Votre image disque';
  assert.deepEqual([...ctx.copyPickOpts('g').filters[0].extensions], ['iso']);
});
test('the labels a developer wrote for an ordinary game stay as written', () => {
  const ctx = inAnotherLanguage({ byId: () => ({}) });
  assert.equal(ctx.engineLabels('g', { inputs: [{ label: 'Your game' }] }).inputs[0].label, 'Your game');
});
