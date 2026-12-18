// Android: one controller press can arrive by two roads (the controller read by the page, a key from
// Android, the system's Back for B). Each press counts once, whichever road comes first, timed by when
// the press happened; a held key's repeats are left to the controller reading.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const block = tv.slice(tv.indexOf('  const twins = {};'), tv.indexOf('  window.padLog = '));

function ctx(os, pads = true) {
  let now = 1000;
  const c = vm.createContext({ S: { os }, padHere: () => pads, performance: { now: () => now }, window: {} });
  c.android = () => c.S.os === 'android';
  vm.runInContext(block + 'this.padTwin = padTwin; this.keyTwin = keyTwin; this.backTwin = backTwin; this.LOG = PAD_LOG;', c);
  c.wait = (ms) => { now += ms; };
  c.now = () => now;
  return c;
}
const key = (k, repeat = false, timeStamp = 0) => ({ key: k, repeat, timeStamp });

test('A D-pad press that arrives as a button, then as an arrow key, counts once', () => {
  const c = ctx('android');
  assert.equal(c.padTwin('right', 'pad'), false);
  c.wait(20);
  assert.equal(c.keyTwin(key('ArrowRight'), 'right'), true);
});

test('The key first and the button after counts once too', () => {
  const c = ctx('android');
  assert.equal(c.keyTwin(key('ArrowDown'), 'down'), false);
  c.wait(30);
  assert.equal(c.padTwin('down', 'pad'), true);
});

test('A busy page that gets to the key late still sees the same press, by when it happened', () => {
  const c = ctx('android');
  const pressed = c.now();
  assert.equal(c.padTwin('right', 'pad', pressed), false);
  c.wait(420); // a long redraw between the two
  assert.equal(c.keyTwin(key('ArrowRight', false, pressed + 8), 'right'), true);
});

test('Any button, not only the D-pad: LB as a key and as a button is one press', () => {
  const c = ctx('android');
  assert.equal(c.padTwin('lb', 'pad'), false);
  c.wait(10);
  assert.equal(c.keyTwin(key('PageUp'), 'lb'), true);
});

test('B and the system Back it turns into go back once', () => {
  const c = ctx('android');
  assert.equal(c.padTwin('b', 'pad'), false);
  c.wait(250);
  assert.equal(c.backTwin(), true);
  // A third road for the same press (Escape) is left out as well.
  c.wait(10);
  assert.equal(c.keyTwin(key('Escape'), 'b'), true);
});

test('Two real presses a moment apart both count, and two from the same road always do', () => {
  const c = ctx('android');
  assert.equal(c.padTwin('right', 'pad'), false);
  c.wait(20);
  assert.equal(c.keyTwin(key('ArrowRight'), 'right'), true);
  c.wait(200);
  assert.equal(c.padTwin('right', 'pad'), false);
  c.wait(60);
  assert.equal(c.padTwin('right', 'pad'), false);
});

test('A held key repeats nothing while a controller is read', () => {
  const c = ctx('android');
  assert.equal(c.keyTwin(key('ArrowLeft', true), 'left'), true);
});

test('Without a controller, a keyboard and the Back button work as before', () => {
  const c = ctx('android', false);
  assert.equal(c.keyTwin(key('ArrowLeft'), 'left'), false);
  assert.equal(c.keyTwin(key('ArrowLeft', true), 'left'), false);
  assert.equal(c.backTwin(), false);
});

test('A time from another clock is not trusted: now is used', () => {
  const c = ctx('android');
  assert.equal(c.padTwin('up', 'pad', 9e12), false);
  c.wait(20);
  assert.equal(c.keyTwin(key('ArrowUp', false, -5), 'up'), true);
});

test('Every press is kept for the Controller Test, with whether it was a second arrival', () => {
  const c = ctx('android');
  c.padTwin('a', 'pad');
  c.wait(5);
  c.keyTwin(key('Enter'), 'a');
  assert.deepEqual(JSON.parse(JSON.stringify(c.LOG.map((x) => [x.b, x.from, x.twin]))), [['a', 'pad', false], ['a', 'key', true]]);
});

test('On a PC nothing changes', () => {
  const c = ctx('windows');
  assert.equal(c.padTwin('right', 'pad'), false);
  assert.equal(c.keyTwin(key('ArrowRight'), 'right'), false);
  assert.equal(c.padTwin('a', 'pad'), false);
});

test('Wired in: the controller reading passes its press time, Back asks first, both Big Pictures ask', () => {
  assert.match(tv, /padAt = gp\.timestamp \|\| performance\.now\(\);/);
  assert.match(tv, /if \(padTwin\(b, 'pad', padAt \|\| at\)\) return;/);
  assert.match(tv, /app\.onBackButtonPress\(\(\) => \{\n\s+if \(backTwin\(\)\) return;/);
  const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
  assert.match(phone, /if \(window\.padKeyTwin && window\.padKeyTwin\(e, n\)\) return;/);
});
