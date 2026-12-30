// Make a Plain Copy in the desktop's setup window, with app.js's real code: it's made once, and it
// ends with the window it was asked in. Big Picture's screen: tv-plain-copy.test.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read } = require('./steps-context.cjs');

const app = read('app.js').replace(/\r\n/g, '\n');
const fn = (name) => (app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm')) || [''])[0];
const settle = () => new Promise((done) => setTimeout(done, 5));

// The window of game `a`, refused with /games/Hopper.rvz. planned(): the core says where the plain
// copy goes. made(path) and stopped(why): how the newest plain copy ends.
function desktop() {
  const w = { calls: [], began: [], planned: [] };
  const answers = {
    convert_plan: () => new Promise((done) => { w.planned.push(() => { done({ dest: '/games/Hopper.iso', size: 4000, exists: false }); return settle(); }); }),
    convert_copy: () => new Promise((done, stop) => { w.made = (path) => { done(path); return settle(); }; w.stopped = (why) => { stop({ message: why }); return settle(); }; }),
  };
  const c = vm.createContext({
    S: { setup: {}, library: {}, setupJobs: {} }, t: (s) => s, toast() {},
    invoke: async (cmd) => { w.calls.push(cmd); return answers[cmd] ? answers[cmd]() : null; },
    suDrive: { stop() {} }, suTickStop() {}, setupClosed() {}, forgetSetup() {}, loadSetup() {}, suDraw() {},
    suBegin: (path) => { w.began.push(path); },
  });
  vm.runInContext(`const SU = {};\n${['setupFailed', 'setupConvert', 'suAct', 'readSetupAfter', 'closeSetup'].map(fn).join('\n')}\nObject.assign(this, { SU, suAct, closeSetup });`, c);
  w.SU = c.SU;
  w.open = (id) => Object.assign(c.SU, { id, el: { remove() {} }, stage: 'error', path: '/games/Hopper.rvz', named: {} });
  w.press = () => { c.suAct({ dataset: { su: 'convert' } }); return settle(); };
  w.close = () => c.closeSetup();
  w.count = (cmd) => w.calls.filter((x) => x === cmd).length;
  w.open('a');
  return w;
}

test('it makes the plain copy, then sets the game up with it', async () => {
  const w = desktop();
  await w.press();
  await w.planned[0]();
  assert.equal(w.SU.stage, 'convert');
  await w.made('/games/Hopper.iso');
  assert.deepEqual(w.began, ['/games/Hopper.iso']);
});

test('pressed twice, it makes one plain copy', async () => {
  const w = desktop();
  w.press();
  await w.press();
  for (const planned of w.planned) await planned();
  assert.equal(w.count('convert_copy'), 1);
});

test('Stop goes back to the steps', async () => {
  const w = desktop();
  await w.press();
  await w.planned[0]();
  await w.stopped('Stopped.');
  assert.equal(w.SU.stage, 'steps');
  assert.equal(w.SU.err, '');
});

test('the window closed before it started: no plain copy is made', async () => {
  const w = desktop();
  await w.press();
  await w.close();
  await w.planned[0]();
  assert.equal(w.count('convert_copy'), 0);
});

test('another game\'s window opened before it started is left alone', async () => {
  const w = desktop();
  await w.press();
  await w.close();
  w.open('b').stage = 'steps';
  await w.planned[0]();
  assert.equal(w.SU.stage, 'steps');
  assert.equal(w.count('convert_copy'), 0);
});

test('a plain copy stopped late doesn\'t end the next one of the same game', async () => {
  const w = desktop();
  await w.press();
  await w.planned[0]();
  const late = w.stopped;
  await w.close();
  w.open('a');
  await w.press();
  await w.planned[1]();
  await late('Stopped.');
  assert.equal(w.SU.stage, 'convert');
});
