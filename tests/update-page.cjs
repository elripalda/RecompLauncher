// Play on a game that was updated, with the launcher's own code from the press to the start: app.js,
// setup-steps.js and update-build.js, and tv.js's setup screen in Big Picture. The test plays the
// core: it answers the commands and says what the setup step prints.
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { stepsContext, read } = require('./steps-context.cjs');

const app = read('app.js').replace(/\r\n/g, '\n');
const tv = read('tv.js').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (name) => app.match(new RegExp(`^(?:const|let) ${name} = .*$`, 'm'))[0];
const tvFn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const tvLine = (start) => tv.slice(tv.indexOf(start), tv.indexOf('\n', tv.indexOf(start)));
const until = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

const APP = [
  ...['SU', 'STEP_QUIET', 'took', 'QUIET', 'SU_ORDER', 'setupEnglish', 'SU_FAIL', 'SETUP_BLOCKED', 'setupClosing', 'setupOpened', 'setupClosed', 'setupStatus', 'updateBuildDue', 'buildsQuietly', 'buildWaits', 'rebuildCopy', 'setupShownId', 'setupShows', 'CANCEL_LOSES'].map(line),
  // Smart App Control's texts and what puts them together, whole.
  until(app, '// Smart App Control stopped a program', '// The program the player starts the game through'),
  app.match(/^const STARTING = [^]*?^async function whileStarting\([^]*?^}/m)[0],
  ...['setupBlocked', 'setupFailed', 'setupFail', 'setupFailShort', 'setupFailHtml', 'setupFailRetry', 'setupFailTitle', 'setupFailDetails', 'setupFailAct', 'newPrepOpts', 'verifyLine',
    'jobSteps', 'suPump', 'suDraw', 'suTick', 'setupSteps', 'suOtherCopy', 'stepLeft', 'stepEvent', 'ssDraw', 'ssAct', 'suAct', 'suBegin', 'suAfterCopy', 'suDismiss', 'suBackground', 'closeSetup', 'sureToCancelSetup', 'setupOver', 'cancelSetup', 'setupRunOf', 'setupWaits', 'rereadSetup',
    'setupJobsRead', 'askOpts', 'askNewOpts', 'updateNext', 'buildAgain', 'buildsNow', 'startNextBuild', 'status', 'playGame', 'playGame2', 'setupWindow', 'readSetupAfter', 'takeSetupNote'].map(fn),
  // Easy Setup itself is only noted (opened): this is the one a press of Change gets.
  fn('setupModal').replace('function setupModal', 'function pressChange'),
  app.match(/^T\.event\.listen\('setup',[^]*?^}\);/m)[0],
].join('\n');
const TV = [
  ...['  const TS = ', '  const TS_ORDER = '].map(tvLine),
  ...['tsDraw', 'tsPump', 'tsBegin', 'tsAgain', 'tvSetup'].map(tvFn),
  until(tv, '  window.tvUpdateRun = ', '  function tsDraw('),
  ...["  T.event.listen('setup',", '  window.tvSetup = ', '  window.tvSetupId = ', '  window.tvSetupShown = '].map(tvLine),
].join('\n');

// The game: updated since it was set up, with its copy where it was.
const DUE = { ready: false, reason: 'rebuild', changed: true };
const READY = { ready: true, reason: 'built' };

// bigPicture: played there. setup: what the core says about the game. words: the player's language.
// forgets: at the start the core says once more that a build is due, whatever ran before.
// refuses: the core's reason not to start the build. answersAfter: a promise it waits for before it
// says whether the build starts. answers: what's picked in each question.
function updated({ bigPicture = false, setup = {}, words = {}, refuses = '', answersAfter = null, answers = [], forgets = false, id = 'g' } = {}) {
  const w = { calls: [], toasts: [], draws: 0, questions: [], opened: [], windows: 0, html: '', clicks: null, clock: 0, timers: [] };
  w.setup = Object.assign({ kind: 'iso', needs: 'Your game', copy: '/game.iso', inputs: [], prepare_options: [], status: DUE }, JSON.parse(JSON.stringify(setup)));
  // As i18n.js: a text it has, or its first line with what a program printed kept under it.
  const t = (s) => {
    const [head, ...printed] = String(s).split('\n');
    return [words[head] || head, ...printed].join('\n');
  };
  const classes = new Set();
  const classList = {
    add: (...names) => names.forEach((n) => classes.add(n)),
    remove: (...names) => names.forEach((n) => classes.delete(n)),
    replace: (a, b) => { if (classes.delete(a)) classes.add(b); },
    contains: (n) => classes.has(n),
  };
  const box = { dataset: {}, classList, get innerHTML() { return w.html; }, set innerHTML(h) { w.html = h; } };
  const scrim = { contains: () => false, remove() {}, append() {}, addEventListener: (type, f) => { if (type === 'click') w.clicks = f; } };
  const page = { append: () => { w.windows++; } };
  let screen = null;
  const stage = { append: () => { w.windows++; screen = box; } };
  const heard = [];
  const invoke = async (cmd, args) => {
    w.calls.push([cmd, args]);
    if (cmd === 'game_setup') return JSON.parse(JSON.stringify(w.setup));
    if (cmd === 'setup_input_set') w.setup.inputs.find((r) => r.id === args.input).path = args.path;
    if (cmd === 'set_prepare_opts') for (const o of w.setup.prepare_options) if (o.id in args.opts) Object.assign(o, { on: args.opts[o.id], new: false });
    if (['setup_copy', 'setup_inputs_run'].includes(cmd)) await answersAfter;
    if (['setup_copy', 'setup_inputs_run'].includes(cmd) && refuses) throw new Error(refuses);
    if (cmd === 'play' && forgets) w.setup.status = DUE;
    if (cmd === 'play' && w.setup.status.changed) throw new Error('NEED_REBUILD|');
    return null;
  };
  const none = () => '';
  const c = stepsContext({}, {
    t, N_: (s) => s, tf: (s, v) => t(s).replace(/\{(\w+)\}/g, (m, k) => v[k]), invoke, console,
    Date: { now: () => w.clock },
    setTimeout: (run, ms = 0) => { const timer = { run, at: w.clock + ms }; w.timers.push(timer); return timer; },
    clearTimeout: (timer) => { w.timers = w.timers.filter((x) => x !== timer); },
    setInterval: () => 0, clearInterval() {},
    T: { event: { listen: (name, f) => heard.push(f) } },
    $: (sel) => (sel === '.modal' || (sel.startsWith('.tv-setup') && screen) ? box : null), $$: () => [], CSS: { escape: String },
    document: { body: Object.assign(page, { classList: { contains: (k) => bigPicture && k === 'tv-on' } }), createElement: () => (bigPicture ? box : scrim), querySelector: () => screen, activeElement: null },
    inTV: () => bigPicture, idOnPage: (x) => x, byId: () => null, parentId: (x) => x.split('--')[0], updateIdOf: (x) => x.split('--')[0], isMissing: () => false, saveGameSettings: async () => true, subOf: () => '', verText: (v) => v, OS_NAME: { linux: 'Linux' },
    MediaArt: require('../ui/media-art.js'), MINMARK: '', PLAY: '', SU_TICK: 0, TS_TICK: 0, media: none, thumbOf: none, cssUrl: String,
    suDrive: { start() {}, stop() {} }, suTickStop() {}, tsTick() {}, suFly() {}, refreshState: async () => {}, fail: (e) => { throw e; }, cleanMsg: String,
    render: () => { w.draws++; }, refreshGame: () => { w.draws++; }, renderSide() {}, buildsChanged() {}, nextInLine() {}, modsFreeAgain() {}, buildLeft() {}, noteBuilt() {}, paintSetupProgress() {}, paintBuildRow() {},
    onSetupFinished: async (x, watching) => { if (!watching) w.toasts.push('is ready to play'); },
    pickFile: async () => '/new.nsp',
    toast: (s) => w.toasts.push(s),
    setupModal: (x) => w.opened.push(x),
    ask: async (title, text, list) => { w.questions.push({ title, text, list }); return answers.shift() ?? null; },
    stage: () => stage, focused: () => null, focus() {}, glyph: none, sfx() {}, TV: { on: bigPicture, sheet: null },
    COPY_LACKS: '', BUILD_GONE: '', SETUP_CHANGED: '', BUILD_CUT: '',
    navigator: { clipboard: { writeText: async (s) => { w.calls.push(['clip', s]); } } },
  });
  c.closeSheet = () => {
    if (c.TV.sheet?.onClose) c.TV.sheet.onClose();
    c.TV.sheet = null;
    screen = null;
  };
  Object.assign(c.S, { os: 'linux', version: '1.0', view: 'game', library: { g: { name: 'Game', tag: 'v2', prev_tag: 'v1' } }, setupJobs: {}, buildQ: [], building: null, jobs: {}, updates: {}, settings: {}, easy: new Set(['g']), running: new Set(), uninstalling: new Set(), missing: new Set() });
  c.S.setup[id] = JSON.parse(JSON.stringify(w.setup));
  vm.runInContext(`${APP}\n${read('update-build.js')}\n${TV}\nObject.assign(this, { SU, TS, isStarting, buildsQuietly });`, c);

  const settle = () => new Promise((done) => setTimeout(done, 5));
  const shown = () => (bigPicture ? c.TS : c.SU);
  Object.assign(w, {
    c, settle,
    names: () => w.calls.map(([name]) => name),
    count: (name) => w.names().filter((n) => n === name).length,
    last: (name) => (w.calls.filter(([n]) => n === name).pop() || [])[1],
    builds: () => w.count('setup_copy') + w.count('setup_inputs_run'),
    started: () => w.count('play') > 0,
    says: () => (c.isStarting(id) ? 'Starting…' : c.status({ id }) === 'installed' ? 'Play' : c.status({ id })),
    stage: () => shown().stage,
    copyInBox: () => c.stepsRows(id, c.S.setup[id], shown().named).find((r) => r.id === 'game').path,
    isOpen: () => (bigPicture ? !!c.TS.id : !!c.SU.el),
    small: () => classes.has('upd') && !classes.has('su'),
  });
  w.play = async () => { c.playGame(id); await settle(); };
  // Change on the game's page, in its Manage tab or in Big Picture's settings.
  w.change = async () => { c.pressChange(id); await settle(); };
  // Time goes by, and every timer set for then runs.
  w.wait = async (ms) => {
    const end = w.clock + ms;
    for (;;) {
      const next = w.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      w.timers = w.timers.filter((x) => x !== next);
      w.clock = Math.max(w.clock, next.at);
      next.run();
      await settle();
    }
    w.clock = end;
  };
  // What the core says about the setup that runs. Done: the game is set up from here on (unless it's
  // stillDue).
  w.event = async (ev) => {
    if (ev.step === 'done' && !ev.stillDue) w.setup.status = READY;
    heard.forEach((f) => f({ payload: Object.assign({ id, extras: true, copy: '/game.iso' }, ev) }));
    await settle();
  };
  w.prints = (pct, text = '') => w.event({ step: 'extras', pct, text });
  // The setup step's own end, and the launcher's last seconds after it.
  w.ends = async (more) => { await w.event({ step: 'setup', pct: 0 }); await w.event({ step: 'done', ...more }); await w.wait(0); };
  // A button of the window, by its attribute (data-up, data-su, data-ss) and what it does.
  w.press = async (kind, act, input) => {
    const button = w.html.match(new RegExp(`<button[^>]*data-${kind}="${act}"[^>]*>`));
    assert.ok(button, `no ${act} button`);
    assert.doesNotMatch(button[0], / disabled/);
    const pressed = { dataset: { [kind]: act, input } };
    w.clicks({ target: { closest: (sel) => (sel === `[data-${kind}]` ? pressed : null) } });
    await settle();
  };
  // A button of Big Picture's screen, by its place on it.
  w.pick = async (at) => { c.TV.sheet.items[at].run(); await settle(); };
  return w;
}

module.exports = { updated };
