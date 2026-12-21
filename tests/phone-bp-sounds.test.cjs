// The phone's Big Picture plays the same sounds as the TV-style one (tv.js sfx, which keeps the
// Sounds switch), each with the buzz in the hand for that press. It used to make none.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const piece = phone.match(/^ {2}const BP_SFX = [^]*?^ {2}const buzz = [^]*?^ {2}};$/m)[0];

function phoneWith(bpOpen) {
  const played = [], haptics = [];
  const c = vm.createContext({
    bp: bpOpen ? {} : null,
    window: { tvSfx: (n) => played.push(n) },
    pref: { haptics: () => true },
    S: { os: 'android' },
    IOS: false,
    invoke: (cmd, a) => { haptics.push(a.kind); return Promise.resolve(); },
  });
  vm.runInContext(`${piece}; this.buzz = buzz;`, c);
  return { buzz: c.buzz, played, haptics };
}

test('in Big Picture each press plays its sound along with its buzz', () => {
  const { buzz, played, haptics } = phoneWith(true);
  for (const k of ['tick', 'tab', 'open', 'back', undefined, 'bump']) buzz(k);
  assert.deepEqual(played, ['move', 'tab', 'open', 'back', 'select']);
  assert.deepEqual(haptics, ['tick', 'tab', 'open', 'back', 'tap', 'bump']);
});

test('the phone layout outside Big Picture stays quiet', () => {
  const { buzz, played } = phoneWith(false);
  buzz('tick'); buzz('open');
  assert.deepEqual(played, []);
});

test('coming into Big Picture plays the start-up sound', () => {
  const enter = phone.match(/^ {2}async function bpEnter\([^]*?^ {2}}$/m)[0];
  assert.match(enter, /bpSound\('boot'\)/);
});

test("tv.js hands its sounds to the phone, and the phone's settings have the Sounds switch", () => {
  assert.match(tv, /window\.tvSfx = sfx;/);
  assert.match(phone, /row\(t\('Sounds'\), [^\n]*'sounds', S\.settings\.sounds !== false\)/);
  assert.match(phone, /if \(key === 'sounds'\) return saveSettings\(\{ sounds: on \}, true\);/);
});
