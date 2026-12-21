// The iPhone simulator tour (tools/ios-sim): which simulators it picks from what a Mac offers,
// and which Xcode it builds with.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const devices = require('../tools/ios-sim/devices.cjs');
const xcode = require('../tools/ios-sim/xcode.cjs');

// Screens in points, as each device's own file in Xcode would say.
const SIZES = {
  'iPhone SE (3rd generation)': [375, 667], 'iPhone 16': [393, 852], 'iPhone 16e': [390, 844], 'iPhone 16 Plus': [430, 932],
  'iPhone 16 Pro Max': [440, 956], 'iPhone 17': [402, 874], 'iPhone 17e': [390, 844], 'iPhone 17 Pro': [402, 874],
  'iPhone 17 Pro Max': [440, 956], 'iPhone 18 Pro': [402, 874], 'iPhone 18 Pro Max': [440, 956], 'iPhone Air': [420, 912],
  'iPhone Duo': [712, 980], 'iPad mini (A17 Pro)': [744, 1133], 'iPad (A16)': [820, 1180], 'iPad Air 11-inch (M3)': [820, 1180],
  'iPad Air 13-inch (M3)': [1024, 1366], 'iPad Pro 13-inch (M5)': [1032, 1376],
};
const type = (name) => ({ name, identifier: 'type.' + name, bundlePath: '/types/' + name, productFamily: name.startsWith('iPad') ? 'iPad' : 'iPhone' });
const runtime = (version, names, more) => Object.assign({ name: 'iOS ' + version, version, identifier: 'runtime.' + version, isAvailable: true, platform: 'iOS', supportedDeviceTypes: names.map(type) }, more);
const sizeOf = (bundle) => { const s = SIZES[bundle.replace('/types/', '')]; return s ? { w: s[0], h: s[1], scale: 3 } : null; };
const picked = (list) => list.map((d) => `${d.role}: ${d.name}`);

const IOS_26 = ['iPhone SE (3rd generation)', 'iPhone 16', 'iPhone 16e', 'iPhone 16 Plus', 'iPhone 16 Pro Max', 'iPhone 17', 'iPhone 17 Pro', 'iPhone 17 Pro Max', 'iPhone Air', 'iPad mini (A17 Pro)', 'iPad (A16)', 'iPad Air 13-inch (M3)', 'iPad Pro 13-inch (M5)'];
const IOS_27 = ['iPhone 17', 'iPhone 17e', 'iPhone 18 Pro', 'iPhone 18 Pro Max', 'iPhone Air', 'iPad mini (A17 Pro)', 'iPad (A16)', 'iPad Air 11-inch (M3)', 'iPad Pro 13-inch (M5)'];

test('the picks: the screen most players hold first, then the smallest and largest iPhone and an iPad', () => {
  const offered = devices.offered({ runtimes: [runtime('18.6', IOS_26), runtime('26.2', IOS_26), runtime('26.1', IOS_26)] }, {}, sizeOf);
  assert.deepEqual(picked(devices.pick(offered)), ['standard: iPhone 16', 'smallest: iPhone SE (3rd generation)', 'largest: iPhone 17 Pro Max', 'tablet: iPad (A16)']);
  // Each on the newest iOS that has it.
  assert.ok(devices.pick(offered).every((d) => d.os === '26.2' && d.runtime === 'runtime.26.2'));
});

test('a foldable iPhone is toured too, and a kind of iPhone found only in an older runtime is still offered', () => {
  const runtimes = [runtime('27.0', IOS_27), runtime('27.2', IOS_27), runtime('27.1', ['iPhone Duo'])];
  const got = devices.pick(devices.offered({ runtimes }, {}, sizeOf));
  assert.deepEqual(picked(got), ['standard: iPhone 17', 'smallest: iPhone 17e', 'largest: iPhone 18 Pro Max', 'foldable: iPhone Duo', 'tablet: iPad (A16)']);
  assert.equal(got.find((d) => d.role === 'foldable').os, '27.1');
  // Its unfolded screen is bigger than any iPhone's, and it still isn't "the largest iPhone".
  assert.equal(got.find((d) => d.role === 'largest').w, 440);
});

test('only the newest iOS that can be used is looked at', () => {
  const runtimes = [runtime('27.0', IOS_27, { isAvailable: false }), runtime('26.2', IOS_26), runtime('27.0', ['Apple TV'], { platform: 'tvOS', name: 'tvOS 27.0' })];
  const offered = devices.offered({ runtimes }, {}, sizeOf);
  assert.ok(offered.length > 0);
  assert.ok(offered.every((d) => d.os === '26.2'));
  assert.deepEqual(devices.offered({ runtimes: [] }, {}, sizeOf), []);
});

test('a device whose own file can\'t be read gets a size from its name', () => {
  const offered = devices.offered({ runtimes: [runtime('26.2', ['iPhone 17 Pro Max', 'iPhone SE (3rd generation)', 'iPad (A16)'])] }, {}, () => null);
  assert.deepEqual(offered.map((d) => [d.w, d.h]), [[440, 956], [375, 667], [820, 1180]]);
  assert.deepEqual(devices.guessSize('Apple Watch'), { w: 0, h: 0 });
});

test('devices asked for by name come in that order, and one that isn\'t offered is said', () => {
  const offered = devices.offered({ runtimes: [runtime('26.2', IOS_26)] }, {}, sizeOf);
  const { out, missing } = devices.named(offered, ['ipad (a16)', 'iPhone 3G', 'iPhone 17', 'iPhone 17']);
  assert.deepEqual(picked(out), ['asked: iPad (A16)', 'asked: iPhone 17']);
  assert.deepEqual(missing, ['iPhone 3G']);
});

test('versions are compared by their numbers, and a device\'s folder is named plainly', () => {
  assert.ok(devices.compareVersions('26.10', '26.2') > 0);
  assert.ok(devices.compareVersions('26.0.1', '26.0') > 0);
  assert.equal(devices.compareVersions('27', '27.0'), 0);
  assert.equal(devices.slug('iPhone SE (3rd generation)'), 'iphone-se-3rd-generation');
  assert.equal(devices.slug('iPad Air 11-inch (M3)'), 'ipad-air-11-inch-m3');
});

// What each Xcode's simulator SDK is, and which simulators the Mac has.
const pick = (apps, sdks, here) => xcode.choose(apps, (app) => sdks[app] || '', () => here.map((version) => ({ version, isAvailable: true })));

test('the Xcode: the newest finished one whose simulator is on the Mac', () => {
  const sdks = { '/Applications/Xcode_16.4.app': '18.5', '/Applications/Xcode_26.2.app': '26.2', '/Applications/Xcode_26.3.app': '26.2', '/Applications/Xcode_26.0.1.app': '26.0' };
  const got = pick(Object.keys(sdks), sdks, ['18.5', '18.6', '26.0.1', '26.1', '26.2']);
  assert.equal(got.app, '/Applications/Xcode_26.3.app');
  assert.equal(got.sdk, '26.2');
  assert.equal(got.runtime, true);
});

test('the Xcode: a release candidate with no simulator of its own is passed over', () => {
  const sdks = { '/Applications/Xcode_27.app': '27.0', '/Applications/Xcode_27.1.app': '27.1', '/Applications/Xcode_27.2.app': '27.2', '/Applications/Xcode_27.3_Release_Candidate.app': '27.3' };
  const here = ['27.0', '27.1', '27.2'];
  assert.equal(pick(Object.keys(sdks), sdks, here).app, '/Applications/Xcode_27.2.app');
  // Even with its simulator there, a finished Xcode comes first.
  assert.equal(pick(Object.keys(sdks), sdks, [...here, '27.3']).app, '/Applications/Xcode_27.2.app');
  // With nothing else to use, it will do.
  const only = { '/Applications/Xcode_27.3_Release_Candidate.app': '27.3' };
  assert.equal(pick(Object.keys(only), only, ['27.3']).runtime, true);
});

test('the Xcode: with no simulator for any, the newest finished one is named and the simulator is still to fetch', () => {
  const sdks = { '/Applications/Xcode_26.2.app': '26.2', '/Applications/Xcode_26.3.app': '26.4' };
  const got = pick(Object.keys(sdks), sdks, ['18.5']);
  assert.equal(got.app, '/Applications/Xcode_26.3.app');
  assert.equal(got.runtime, false);
  assert.equal(pick([], {}, []), null);
});

test('the Xcode: a simulator counts the way the build\'s own check counts it', () => {
  assert.equal(xcode.hasSimulator('26.2', [{ version: '26.2', isAvailable: true }]), true);
  assert.equal(xcode.hasSimulator('26.0', [{ version: '26.0.1', isAvailable: true }]), true);
  assert.equal(xcode.hasSimulator('26.2', [{ version: '26.2', isAvailable: false }]), false);
  assert.equal(xcode.hasSimulator('27.3', [{ version: '27.2', isAvailable: true }]), false);
});
