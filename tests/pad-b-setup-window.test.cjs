// A controller's B on the desktop, with Easy Setup's window open: it does what Escape does there
// (minimize while it builds), and a question over the window (the X's Cancel setup?) gets B
// as any dialog does, instead of the window asking again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const deskPad = app.match(/^window\.deskPad = \(b\) => \{[^]*?^\};/m)[0];

// deskPad from the real file, with the layers given: the scrims in page order, the last on top.
function pad(scrims) {
  const c = {
    calls: [], sent: [],
    window: {}, PAD: {}, S: { back: [], view: 'home' },
    SU: { el: scrims[0] || null, stage: 'run' },
    document: { querySelectorAll: () => scrims, activeElement: null },
    $: () => null,
    padLayer: () => ({ id: 'app' }), padTargets: () => [], padCurrent: () => null, padAfter: () => {},
    suDismiss: () => c.calls.push('suDismiss'),
    closeSetup: () => c.calls.push('closeSetup'),
    closeMenu: () => c.calls.push('closeMenu'),
    back: () => c.calls.push('back'),
    setTimeout: () => 0,
    KeyboardEvent: function KeyboardEvent(type, init) { Object.assign(this, { type }, init); },
  };
  vm.createContext(c);
  vm.runInContext(deskPad, c);
  return c;
}
const scrim = (name, c) => ({ name, dispatchEvent: (e) => c.sent.push([name, e.key]) });

test('B with the setup window on top does what Escape does: suDismiss', () => {
  const c = pad([]);
  const win = scrim('setup', c);
  c.SU.el = win;
  c.document.querySelectorAll = () => [win];
  c.window.deskPad('b');
  assert.deepEqual(c.calls, ['suDismiss']);
  assert.deepEqual(c.sent, []);
});

test('B with the Cancel setup? question over the window closes the question, not the window', () => {
  const c = pad([]);
  const win = scrim('setup', c), question = scrim('question', c);
  c.SU.el = win;
  c.document.querySelectorAll = () => [win, question];
  c.window.deskPad('b');
  assert.deepEqual(c.sent, [['question', 'Escape']]);
  assert.ok(!c.calls.includes('closeSetup'));
  assert.ok(!c.calls.includes('suDismiss'));
});
