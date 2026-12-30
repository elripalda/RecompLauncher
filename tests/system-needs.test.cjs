// What a game needs from the PC (`system` in its recomplauncher.json): the words of the System
// requirements checks, which the desktop and Big Picture share, and what's said when it starts on an
// older PC.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('ui/app.js'), tv = read('ui/tv.js');
const fn = (src, name) => src.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const constant = (name) => app.match(new RegExp(`^const ${name} = [^]*?;$`, 'm'))[0];
const tf = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
const names = ['GRAPHICS_NAMES', 'WINDOWS_RELEASES'].map(constant).join('\n');
const checkName = new Function('tf', `${names}\n${['windowsName', 'graphicsName', 'checkName'].map((n) => fn(app, n)).join('\n')}\nreturn checkName;`)(tf);
const oldText = new Function('tf', `${names}\n${['windowsName', 'graphicsName', 'checkName', 'systemOldText'].map((n) => fn(app, n)).join('\n')}\nreturn systemOldText;`)(tf);
const os = (what, version) => checkName({ row: 'os', what, version });
const gpu = (what, version) => checkName({ row: 'gpu', what, version });

test('a Windows build number is named as players know it', () => {
  assert.equal(os('windows', '10.0.19041'), 'Windows 10 2004');
  assert.equal(os('windows', '10.0.17763'), 'Windows 10 1809');
});

test('a build from 22000 on is Windows 11', () => {
  assert.equal(os('windows', '10.0.22631'), 'Windows 11 23H2');
});

test('a Windows build not in the list keeps its number', () => {
  assert.equal(os('windows', '10.0.19999'), 'Windows 10 (build 19999)');
});

test('a Windows version without a build is just its name', () => {
  assert.equal(os('windows', '10'), 'Windows 10');
  assert.equal(os('windows', '11'), 'Windows 11');
});

test('macOS and glibc are named with their version', () => {
  assert.equal(os('macos', '14.4'), 'macOS 14.4');
  assert.equal(os('glibc', '2.35'), 'glibc 2.35');
});

test('a Direct3D feature level that only repeats the API number is left out', () => {
  assert.equal(gpu('d3d11', '11_0'), 'Direct3D 11');
  assert.equal(gpu('d3d12', '12.0'), 'Direct3D 12');
});

test('a Direct3D feature level that says more is kept', () => {
  assert.equal(gpu('d3d12', '12_1'), 'Direct3D 12 (12_1)');
});

test('other graphics APIs keep their version', () => {
  assert.equal(gpu('vulkan', '1.3'), 'Vulkan 1.3');
  assert.equal(gpu('metal', '3'), 'Metal 3');
});

test('a processor feature is named in capitals', () => {
  assert.equal(checkName({ row: 'cpu', what: 'avx2', version: '' }), 'AVX2');
});

test('memory is named by its amount', () => {
  assert.equal(checkName({ row: 'ram', what: 'ram', version: '8' }), '8\u00a0GB');
});

test('starting on an older PC says what it needs and what the PC has', () => {
  assert.equal(oldText('Hopper', { what: 'glibc', want: '2.35', have: '2.31' }), 'Hopper needs glibc 2.35 or newer, and this PC has 2.31. It may not start.');
  assert.equal(oldText('Hopper', { what: 'macos', want: '14', have: '13.6' }), 'Hopper needs macOS 14 or newer, and this PC has 13.6. It may not start.');
});

test('the start message names a Windows build as the game page does', () => {
  const said = oldText('Hopper', { what: 'windows', want: '10.0.19041', have: '10.0.17763' });
  assert.equal(said, 'Hopper needs Windows 10 2004 or newer, and this PC has Windows 10 1809. It may not start.');
});

test('the start message has one listener', () => {
  assert.match(app, /T\.event\.listen\('system-old', /);
  assert.doesNotMatch(tv, /listen\('system-old'/);
});

test("Ready to Play has none of the PC's needs, and no list repeats them", () => {
  assert.doesNotMatch(fn(app, 'readyRows'), /system|pc\./);
  assert.doesNotMatch(app + tv, /alsoNeedsRows|Also needs/);
});

test('every new text is in every language', () => {
  const texts = ['{name} needs {what} or newer, and this PC has {have}. It may not start.', '{name} (build {build})'];
  const dir = path.join(__dirname, '../ui/i18n');
  // en-GB and fr-CA keep only what they say differently from English and French.
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && x !== 'en-GB.json' && x !== 'fr-CA.json')) {
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    for (const s of texts) assert.ok(d[s], `${f}: ${s}`);
  }
});
