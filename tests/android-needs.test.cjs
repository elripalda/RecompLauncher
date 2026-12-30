// An Android game this phone can't run (made for a newer Android, or another kind of processor) has
// no version for it: no Install that downloads the whole game for Android to turn down, and the page
// says why. The core marks it (catalog.rs android_needs); the window only shows that.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('ui/app.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);

// The real status() and noBuildText(), with a stand-in launcher state.
function load(os, systems = [os]) {
  const S = { os, jobs: {}, library: {}, running: new Set(), uninstalling: new Set(), paused: {}, updates: {}, setupJobs: {}, builds: {} };
  const run = new Function('S', 'updateIdOf', 'parentId', 'forOS', 't', 'tf', 'OS_NAME', `${fn(app, 'status')}; ${fn(app, 'noBuildText')}; return { status, noBuildText };`);
  const forOS = (a) => (a.systems || systems).includes(S.os);
  return { S, ...run(S, (id) => id, (id) => id, forOS, (x) => x, fill, { android: 'Android', windows: 'Windows', linux: 'Linux', mac: 'macOS' }) };
}

test('a game made for a newer Android has no Install, and says which Android it needs', () => {
  const { status, noBuildText } = load('android');
  const a = { id: 're6', systems: ['android'], android_needs: { android: '11' } };
  assert.equal(status(a), 'nobuild');
  assert.equal(noBuildText(a), 'Needs Android 11 or Newer');
});

test('a game for another kind of processor says it is not made for this phone', () => {
  const { status, noBuildText } = load('android');
  const a = { id: 'x86only', systems: ['android'], android_needs: { abi: true } };
  assert.equal(status(a), 'nobuild');
  assert.equal(noBuildText(a), 'Not Made for This Phone');
});

test('one the phone can run installs as before', () => {
  const { status } = load('android');
  assert.equal(status({ id: 'mhgu', systems: ['android'] }), 'get');
});

test('an installed one still plays: the mark only stands in for Install', () => {
  const { S, status } = load('android');
  S.library.re6 = { id: 're6' };
  assert.equal(status({ id: 're6', systems: ['android'], android_needs: { android: '11' } }), 'installed');
});

test('PCs read the same as before', () => {
  const { status, noBuildText } = load('windows');
  assert.equal(status({ id: 'g', systems: ['windows'] }), 'get');
  assert.equal(status({ id: 'g', systems: ['linux'] }), 'nobuild');
  assert.equal(noBuildText({ id: 'g' }), 'No Windows version yet');
});
