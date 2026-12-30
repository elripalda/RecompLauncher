// A controller answers a question that the phone layout or its Big Picture asks with one of the desktop's
// dialogs. The presses went to the page behind it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const tv = read('tv.js'), phone = read('phone.js');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];

// A phone with `dialogs` open and its Big Picture up (or its normal view). `got`: who took each press.
function onPhone({ dialogs = 1, bigPicture = true, field = null } = {}) {
  const got = [], keys = {}, open = Array.from({ length: dialogs }, () => ({ dataset: {}, remove: () => got.push(['closed']) }));
  const window = { phoneOn: () => true, phonePad: (b) => got.push(['page', b]), deskPad: (b) => got.push(['dialog', b]) };
  const c = vm.createContext({
    window, got, bp: bigPicture ? {} : null, P: { on: true }, S: {}, TV: { on: false }, lastPad: {}, padAt: 0, performance, android: () => true, padHere: () => true,
    twins: {}, PAD_LOG: [],
    phoneBp: () => ({ on: () => bigPicture, pad: (b) => got.push(['page', b]) }), bpPad: (b) => got.push(['page', b]),
    document: { querySelectorAll: () => open, querySelector: () => open[0] || null },
    $: () => ({}), $$: () => [], textIn: () => field, dialogReads: () => false, addEventListener: (name, run) => { keys[name] = run; },
  });
  vm.runInContext(['dialogPad', 'dialogTook', 'padTwin', 'pad'].map(fn).join('\n') + '\nwindow.dialogTook = dialogTook;', c);
  vm.runInContext(tv.match(/^  const pressAt = .*$/m)[0] + tv.match(/^  const keyTwin = .*$/m)[0] + 'window.padKeyTwin = keyTwin;', c);
  vm.runInContext(phone.match(/^  const asks = [^]*?^  }, true\);/m)[0], c);
  const key = (k) => keys.keydown({ key: k, target: {}, preventDefault() {}, stopPropagation() {} });
  return { got, pad: c.pad, key, open };
}

test('with a dialog open in the phone\'s Big Picture, the controller moves in the dialog', () => {
  const p = onPhone();
  p.pad('right');
  assert.deepEqual(p.got, [['dialog', 'right']]);
});

test('the same in the phone\'s normal view', () => {
  const p = onPhone({ bigPicture: false });
  p.pad('down');
  assert.deepEqual(p.got, [['dialog', 'down']]);
});

test('B closes the dialog and nothing behind it', () => {
  const p = onPhone();
  p.pad('b');
  assert.deepEqual(p.got, [['closed']]);
});

test('a press that comes as a key goes to the dialog too', () => {
  const p = onPhone();
  p.key('Enter');
  assert.deepEqual(p.got, [['dialog', 'a']]);
});

test('one press of A that comes as Enter and from the controller answers the dialog once', () => {
  for (const bigPicture of [true, false]) {
    const p = onPhone({ bigPicture });
    p.key('Enter');
    p.open.pop(); // Enter closed it.
    p.pad('a');
    assert.deepEqual(p.got, [['dialog', 'a']]);
  }
});

test('keys in the normal view are left alone without a dialog', () => {
  const p = onPhone({ dialogs: 0, bigPicture: false });
  p.key('Enter');
  assert.deepEqual(p.got, []);
});

test('A on a text field opens the phone\'s own keyboard', () => {
  const p = onPhone({ field: { focus: () => p.got.push(['typing']) } });
  p.pad('a');
  assert.deepEqual(p.got, [['typing']]);
});

test('without a dialog the page has the controller', () => {
  const p = onPhone({ dialogs: 0 });
  p.pad('left');
  p.key('ArrowUp');
  assert.deepEqual(p.got, [['page', 'left'], ['page', 'up']]);
});
