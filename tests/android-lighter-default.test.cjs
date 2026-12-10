// Android: Lighter Launcher is on by default only on an older phone or a TV box; a phone like a
// Galaxy S24 keeps Big Picture's animations. A choice the player made always wins.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

function lighter(os, dev, settings = {}) {
  const cls = new Set();
  const c = vm.createContext({
    S: { os, droidDev: dev, settings, handheld: false },
    document: { body: { classList: { toggle: (k, on) => (on ? cls.add(k) : cls.delete(k)) } } },
    matchMedia: () => ({ matches: false }),
    window: {},
  });
  vm.runInContext(fn('droidWeak') + fn('applyLighter'), c);
  c.applyLighter();
  return cls.has('lighter');
}

test('A Galaxy S24 (8 GB, 8 cores) isn\'t lighter by default', () => {
  assert.equal(lighter('android', { ram: 7600, cores: 8, low: false, sw: 384 }), false);
});

test('An older phone, a low-memory one and a 3 GB TV box are', () => {
  assert.equal(lighter('android', { ram: 3800, cores: 8, sw: 360 }), true);
  assert.equal(lighter('android', { ram: 6000, cores: 4, sw: 360 }), true);
  assert.equal(lighter('android', { ram: 8000, cores: 8, low: true, sw: 360 }), true);
  assert.equal(lighter('android', { ram: 2900, cores: 4, sw: 540 }), true);
});

test('Before Android has said what phone this is, it stays lighter as before', () => {
  assert.equal(lighter('android', null), true);
  assert.equal(lighter('android', {}), true);
});

test('The player\'s own choice wins either way', () => {
  assert.equal(lighter('android', { ram: 3000, cores: 4 }, { lighter: false }), false);
  assert.equal(lighter('android', { ram: 8000, cores: 8 }, { lighter: true }), true);
});

test('PCs: unchanged', () => {
  assert.equal(lighter('windows', null), false);
  assert.equal(lighter('linux', null), false);
});
