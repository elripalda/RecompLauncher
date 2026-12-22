// Windows, Linux and Mac never load the phone layout. Android's styles (phone.css) are only put in
// the page on Android (droid.js), and phone.js stops at its first line elsewhere, so none of its
// listeners, timers or events run on a PC. Before, phone.js ran on every PC: its Saves listener
// emptied the desktop's Saves list after every backup, and every new achievement was asked for twice.
// And the system is only ever the launcher's own answer (window.__RL_OS__, page_os in lib.rs), never
// the web view's name: a Linux handheld's WebKitGTK calls itself "like Android" (#708).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const UI = path.join(__dirname, '../ui');
const read = (f) => fs.readFileSync(path.join(UI, f), 'utf8');
const html = read('index.html');

// droid.js as the page runs it from <head>: what it marks and what it writes into the page.
function head(os, then = '') {
  const cls = new Set(), written = [];
  const vp = { content: 'width=device-width' };
  const c = vm.createContext({ navigator: { userAgent: 'Mozilla/5.0 (Linux; like Android 4.4) Mobile Safari/605.1.15' }, document: { documentElement: { classList: { add: (x) => cls.add(x) } }, write: (h) => written.push(h), querySelector: (q) => (q === 'meta[name=viewport]' ? vp : null) } });
  c.window = c;
  if (os) vm.runInContext(`Object.defineProperty(window, '__RL_OS__', { value: '${os}' });`, c);
  vm.runInContext(read('droid.js'), c);
  if (then) vm.runInContext(then, c);
  return { droid: cls.has('droid'), written: written.join(''), viewport: vp.content };
}

test('index.html has no phone styles of its own: only droid.js puts them in, on Android', () => {
  assert.doesNotMatch(html, /phone\.css|ios\.css/);
  const at = html.indexOf('<script src="droid.js"></script>');
  assert.ok(at > 0 && at < html.indexOf('</head>'), 'droid.js runs from <head>');
  assert.deepEqual(head('android'), { droid: true, written: '<link rel="stylesheet" href="phone.css">', viewport: 'width=device-width' });
});

test('a PC never loads the phone styles, whatever its web view calls itself', () => {
  for (const os of ['windows', 'linux', 'macos', '']) assert.deepEqual(head(os), { droid: false, written: '', viewport: 'width=device-width' }, os || 'no answer');
});

// phone.js on a PC: anything it touches on the page or in the launcher fails the test.
function runPhone(os) {
  const touched = [];
  const trap = (name) => new Proxy(function () {}, { get: (_, k) => { touched.push(`${name}.${String(k)}`); return trap(`${name}.${String(k)}`); }, apply: () => { touched.push(`${name}()`); return trap(`${name}()`); } });
  const c = vm.createContext({ document: trap('document'), T: trap('T'), S: trap('S'), invoke: trap('invoke'), onInstall: trap('onInstall'), addEventListener: trap('addEventListener'), setInterval: trap('setInterval'), setTimeout: trap('setTimeout'), N_: (x) => x, t: (x) => x });
  c.window = c;
  if (os) vm.runInContext(`Object.defineProperty(window, '__RL_OS__', { value: '${os}' });`, c);
  try { vm.runInContext(read('phone.js'), c); } catch (e) { touched.push('threw: ' + e.message); }
  return { touched, globals: Object.keys(c).filter((k) => /^(phone|startPhone|droid|screenSettle)/.test(k)) };
}

test('phone.js does nothing on Windows, Linux or Mac: no listener, timer, event or global', () => {
  for (const os of ['windows', 'linux', 'macos', '']) assert.deepEqual(runPhone(os), { touched: [], globals: [] }, os || 'no answer');
});

test('phone.js still starts on Android', () => {
  assert.ok(runPhone('android').touched.includes('document.getElementById'));
});

test('an iPhone gets the phone layout too, drawn under the clock and the Home bar', () => {
  assert.deepEqual(head('ios'), { droid: true, written: '<link rel="stylesheet" href="phone.css"><link rel="stylesheet" href="ios.css">', viewport: 'initial-scale=1,minimum-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover,shrink-to-fit=no' });
  assert.ok(runPhone('ios').touched.includes('document.getElementById'));
});

// One scale, the same for the smallest and the largest allowed: a pinch, a double tap or a text field
// can't zoom the page, and iOS can't shrink it. The phone layout picks the scale (phone.js fit).
test('an iPhone\'s page is held at the one scale the phone layout asks for', () => {
  assert.equal(head('ios', 'window.iosScale(0.90762)').viewport, 'initial-scale=0.90762,minimum-scale=0.90762,maximum-scale=0.90762,user-scalable=no,viewport-fit=cover,shrink-to-fit=no');
});

test('only an iPhone\'s page can be scaled that way', () => {
  for (const os of ['android', 'windows', 'linux', 'macos', '']) assert.throws(() => head(os, 'window.iosScale(2)'), /iosScale is not a function/, os || 'no answer');
});

// The web view's name says nothing reliable about the system (#708). A web engine's version may be
// read from it (Android's older engines need it, tv.js), and phone.js, which only runs on Android,
// shows it in About. Nothing else in the page may look at it, or at navigator.platform.
test('no page script decides the system from the web view', () => {
  const found = [];
  for (const f of fs.readdirSync(UI).filter((x) => x.endsWith('.js'))) {
    read(f).split('\n').forEach((l, i) => {
      if (!/navigator\.(userAgent|platform|userAgentData|appVersion|oscpu)/.test(l)) return;
      if (f === 'phone.js') return;
      if (/navigator\.userAgent/.test(l) && /\/Chrome\\\/\(\\d\+\)\//.test(l) && !/Android|Linux|Windows|Mac|iPhone|iPad|Mobile|CrOS/i.test(l.replace(/^.*?navigator\.userAgent/, ''))) return;
      found.push(`${f}:${i + 1}: ${l.trim()}`);
    });
  }
  assert.deepEqual(found, []);
});

test('the system the page goes by is the launcher\'s answer', () => {
  assert.match(read('droid.js'), /window\.__RL_OS__ === 'android' \|\| window\.__RL_OS__ === 'ios'/);
  assert.match(read('phone.js'), /^\(function \(\) \{\n(?:\s*\/\/.*\n)*\s*if \(window\.__RL_OS__ !== 'android' && window\.__RL_OS__ !== 'ios'\) return;/m);
});
