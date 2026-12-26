// Set Up looks at the copy before it starts (copy_check reads the ID off the disc), which takes a
// moment on a slow drive. Pressed again meanwhile it still starts once, and a window closed
// meanwhile starts nothing. The desktop's window and Big Picture's screen, with their real code.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { stepsContext, read } = require('./steps-context.cjs');

const app = read('app.js').replace(/\r\n/g, '\n');
const tv = read('tv.js').replace(/\r\n/g, '\n');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const tvFn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const settle = () => new Promise((done) => setTimeout(done, 5));

// Set Up on a game whose copy is picked. checked(): the look at the copy is over, with nothing wrong.
function screen(which) {
  const w = { started: [], errors: [], checked: [] };
  const c = stepsContext({}, {
    invoke: (cmd, args) => {
      if (cmd === 'copy_check') return new Promise((done) => { w.checked.push(() => { done(null); return settle(); }); });
      if (cmd.startsWith('setup_')) w.started.push(`${cmd} ${args.id} ${args.path || ''}`.trim());
      return Promise.resolve(null);
    },
    setupFailed: (win, e) => w.errors.push(e), suDraw() {}, ssDraw() {}, tsDraw() {}, sfx() {}, toast() {},
  });
  c.SU = {};
  c.TS = {};
  const own = which === 'Big Picture' ? [tvFn('tsStep'), tvFn('tsBegin')] : [fn('ssAct'), fn('suBegin')];
  vm.runInContext(own.join('\n'), c);
  const win = which === 'Big Picture' ? c.TS : c.SU;
  w.open = (id, copy, inputs = []) => {
    c.S.setup[id] = { kind: inputs.length ? '' : 'iso', needs: 'Your disc', copy: null, inputs, prepare_options: [] };
    Object.assign(win, { id, el: {}, stage: 'steps', named: { at: 0, copy } });
  };
  w.close = () => Object.assign(win, which === 'Big Picture' ? { id: null } : { el: null });
  w.press = () => { if (which === 'Big Picture') c.tsStep(win.id, 'run', ''); else c.ssAct({ dataset: { ss: 'run' } }); return settle(); };
  w.saving = (p) => { win.optsSaving = p; };
  // A copy dropped on the window or found in the folders goes straight here.
  w.begin = (copy) => { (which === 'Big Picture' ? c.tsBegin : c.suBegin)(copy); return settle(); };
  w.options = (list) => { c.S.setup[win.id].prepare_options = list; };
  w.stage = () => win.stage;
  w.open('a', '/games/A.iso');
  return w;
}

for (const which of ['the desktop', 'Big Picture']) {
  test(`${which}: Set Up looks at the copy, then starts`, async () => {
    const w = screen(which);
    await w.press();
    assert.deepEqual(w.started, []);
    await w.checked[0]();
    assert.deepEqual(w.started, ['setup_copy a /games/A.iso']);
  });

  test(`${which}: pressed twice, it starts once`, async () => {
    const w = screen(which);
    await w.press();
    await w.press();
    for (const checked of w.checked) await checked();
    assert.deepEqual(w.started, ['setup_copy a /games/A.iso']);
  });

  test(`${which}: pressed twice while an option is still being saved, a game with files of its own starts once`, async () => {
    const w = screen(which);
    w.open('a', '', [{ id: 'keys', label: 'prod.keys', role: 'key', file: true, active: true, path: '/keys/prod.keys' }]);
    let saved;
    w.saving(new Promise((done) => { saved = done; }));
    await w.press();
    await w.press();
    saved();
    await settle();
    assert.deepEqual(w.started, ['setup_inputs_run a']);
  });

  test(`${which}: closed meanwhile, nothing starts`, async () => {
    const w = screen(which);
    await w.press();
    w.close();
    await w.checked[0]();
    assert.deepEqual(w.started, []);
  });

  test(`${which}: closed and opened again while an option is still being saved, the old press starts nothing`, async () => {
    const w = screen(which);
    let saved;
    w.saving(new Promise((done) => { saved = done; }));
    await w.press();
    w.close();
    w.open('a', '/games/other.iso');
    saved();
    await settle();
    for (const checked of w.checked) await checked();
    assert.deepEqual(w.started, []);
  });

  test(`${which}: a copy dropped while a required option is off waits on the steps`, async () => {
    const w = screen(which);
    w.options([{ id: 'vs', required: true, on: false }]);
    await w.begin('/games/A.iso');
    assert.equal(w.checked.length, 0);
    assert.equal(w.stage(), 'steps');
    assert.deepEqual(w.started, []);
  });

  test(`${which}: another game's window opened meanwhile isn't set up with this copy`, async () => {
    const w = screen(which);
    await w.press();
    w.close();
    w.open('b', '');
    await w.checked[0]();
    assert.deepEqual(w.started, []);
  });
}
