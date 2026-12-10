const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), phone = read('phone.js'), phoneCss = read('phone.css'), tvCss = read('tv.css'), html = read('index.html');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// droid.js as the page runs it: the launcher's answer is there first (page_os in lib.rs), then the
// script from <head>. `os` left out is a page nobody told (opened outside the launcher).
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
// WebKitGTK on a PC that says it's a tablet or a handheld (a ROG Ally, a Legion Go): the name it gives itself.
const LINUX_HANDHELD_UA = 'Mozilla/5.0 (Linux; like Android 4.4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile Safari/605.1.15';
function marked(os, userAgent) {
  const cls = new Set();
  const c = vm.createContext({ navigator: { userAgent }, document: { documentElement: { classList: { add: (x) => cls.add(x) } } } });
  c.window = c;
  if (os) vm.runInContext(`Object.defineProperty(window, '__RL_OS__', { value: '${os}' });`, c);
  vm.runInContext(read('droid.js'), c);
  return cls.has('droid');
}
test('Android never shows the desktop view, from the first frame', () => {
  // Marked from <head>, before the page's own markup is read.
  assert.ok(html.indexOf('<script src="droid.js"></script>') < html.indexOf('<body>'));
  assert.equal(marked('android', ANDROID_UA), true);
  assert.match(phoneCss, /html\.droid #app\{display:none\}/);
});
test('A PC keeps its desktop view', () => {
  assert.equal(marked('windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0'), false);
  assert.equal(marked('linux', LINUX_UA), false);
  assert.equal(marked('macos', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'), false);
});
test('A Linux handheld keeps its desktop view, though its web view says "like Android" (#708)', () => {
  assert.equal(marked('linux', LINUX_HANDHELD_UA), false);
});
test('A page the launcher told nothing is not taken for Android by its name', () => {
  assert.equal(marked('', ANDROID_UA), false);
});

function renderContext(os) {
  const calls = [];
  const c = vm.createContext({
    S: { os, view: 'home', settings: { ui: {} } },
    expandLib: () => calls.push('expandLib'), paintTheme: () => calls.push('theme'), paintIsland: () => calls.push('island'),
    $: () => { calls.push('desktop'); throw new Error('desktop view drawn'); },
  });
  c.window = c;
  c.phoneRefresh = () => calls.push('phone');
  vm.runInContext(fn(app, 'render'), c);
  return { c, calls };
}
test('Android does not build the desktop view when something changes; the phone layout follows instead', () => {
  const { c, calls } = renderContext('android');
  c.render(true);
  assert.deepEqual(calls, ['expandLib', 'theme', 'island', 'phone']);
});
test('A PC still draws its desktop view', () => {
  const { c, calls } = renderContext('windows');
  assert.throws(() => c.render(true), /desktop view drawn/);
  assert.ok(!calls.includes('phone'));
});

test('An older phone draws lighter by default, a PC only when it is a handheld', () => {
  const run = (os, lighter, handheld) => {
    const on = {};
    const c = vm.createContext({ S: { os, handheld, settings: { lighter } }, document: { body: { classList: { toggle: (k, v) => { on[k] = v; } } } }, matchMedia: () => ({ matches: false }) });
    vm.runInContext(fn(app, 'droidWeak') + fn(app, 'applyLighter'), c);
    c.applyLighter();
    return on.lighter;
  };
  // Android before it has said what phone this is: lighter (android-lighter-default tests the rest).
  assert.equal(run('android', undefined, false), true);
  assert.equal(run('android', false, false), false);
  assert.equal(run('windows', undefined, false), false);
  assert.equal(run('linux', undefined, true), true);
});

test('The phone layout patches a page that is already drawn, so covers stay and its place is kept', () => {
  // Each tab keeps its own page: once drawn, a change patches it (nothing blinks or jumps).
  assert.match(phone, /if \(node\.childNodes\.length\) morph\(node, html\); else node\.innerHTML = html;/);
  // A download ticking changes only its bars, rings and words.
  assert.match(phone, /if \(same && p\.phase === 'download'\) return setTimeout\(\(\) => tick\(p\.id\), 0\);/);
  // A game's size is text from the list ("24 MB"), shown as it is.
  assert.ok(!/fmtB\(a\.android_size\)/.test(phone));
});

test('A cover\'s height comes from its own width', () => {
  // Not from a flex column around it: older Android web engines draw no cover at all that way.
  assert.match(phoneCss, /\.ph-cover\{position:relative;display:block;width:100%;aspect-ratio:2\/3;/);
  assert.match(phoneCss, /\.ph-gcard\{display:block;/);
});

test('Web engines without aspect-ratio still give covers their shape', () => {
  const old = phoneCss.slice(phoneCss.indexOf('@supports not (aspect-ratio:1){'));
  assert.match(old, /\.ph-cover\{height:0;padding-top:150%\}/);
});

test('The phone layout mixes no colours, so older Android web engines draw all of it', () => {
  assert.ok(!phoneCss.includes('color-mix('));
});

test('The phone layout keeps between 3 and 5 tabs, with Home and Settings always on', () => {
  assert.match(phone, /const TABS_FIXED = \['home', 'settings'\];/);
  assert.match(phone, /if \(!on && tabs\.length <= 3\)/);
  assert.match(phone, /if \(on && tabs\.length >= 5\)/);
});

test('The window commands the phone layout uses are registered', () => {
  const lib = fs.readFileSync(path.join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
  for (const cmd of ['android_edges', 'android_insets', 'android_haptic']) {
    assert.match(lib, new RegExp(`fn ${cmd}\\(`));
    assert.match(lib, new RegExp(`android_orientation, [^\\n]*${cmd}`));
  }
});

test('Every colour-mixing rule in Big Picture has a plain one for web engines that cannot mix', () => {
  const at = tvCss.indexOf('@supports not (color:color-mix(in srgb,red,blue)){');
  assert.ok(at > 0);
  const plain = tvCss.slice(at);
  assert.ok(!plain.slice(plain.indexOf('{')).includes('color-mix('), 'the plain rules mix nothing');
  const selectors = new Set();
  for (const line of tvCss.slice(0, at).split('\n')) {
    if (!line.includes('color-mix(')) continue;
    for (const m of line.matchAll(/(^|\})([^{}@]+)\{[^}]*color-mix\(/g)) selectors.add(m[2].trim());
  }
  assert.ok(selectors.size >= 12);
  for (const sel of selectors) assert.ok(plain.includes(`  ${sel}{`), `no plain rule for ${sel}`);
});
