// The screensaver in the phone's own Big Picture (Settings, Screensaver, shared with the full one):
// after the minutes picked with nothing pressed it shows the player's games' 4K art, and any button,
// key or touch only wakes it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

function saver(ui, library, catalog) {
  const start = phone.indexOf('  const PS = {');
  const end = phone.indexOf('  const psRunning = ');
  const ctx = { ui: () => ui, S: { library }, appOf: (id) => catalog.find((a) => a.id === id) || null, libApp: () => null, pool: () => catalog, Date, Math };
  vm.runInNewContext(require('./play-order.cjs') + phone.slice(start, end) + ';this.psList = psList; this.psMins = psMins; this.psPic = psPic;', ctx);
  return ctx;
}

const cat = [
  { id: 'a', hero_4k: 'https://x/a-4k.jpg', downloads: 5 },
  { id: 'b', project_hero_4k: 'https://x/b-p4k.jpg', hero_4k: 'https://x/b-4k.jpg', downloads: 9 },
  { id: 'c', hero: 'local:covers/c.jpg', hero_4k: 'https://x/c-4k.jpg' },
  { id: 'd', hero: 'https://x/d.jpg', downloads: 99 },
  { id: 'e', hero_4k: 'https://x/e-4k.jpg', downloads: 1 },
];

test('off until the player picks 5, 10 or 30 minutes', () => {
  assert.equal(saver({}, {}, cat).psMins(), 0);
  assert.equal(saver({ tv_saver: '10' }, {}, cat).psMins(), 10);
  assert.equal(saver({ tv_saver: '7' }, {}, cat).psMins(), 0);
});

test('only 4K pictures: the recomp\'s own, else the game\'s, or a background the player set', () => {
  const s = saver({}, {}, cat);
  assert.equal(s.psPic(cat[1]), 'https://x/b-p4k.jpg');
  assert.equal(s.psPic(cat[2]), 'local:covers/c.jpg');
  assert.equal(s.psPic(cat[3]), '');
});

test('the player\'s games first, last played first, then Catalog games with 4K art', () => {
  const lib = { a: { id: 'a', last_played: 10 }, b: { id: 'b', last_played: 20 } };
  const list = saver({}, lib, cat).psList(() => 0);
  assert.deepEqual(Array.from(list.slice(0, 2), (x) => x.a.id), ['b', 'a']);
  assert.equal(list[0].lib, lib.b);
  assert.deepEqual(Array.from(list.slice(2), (x) => x.a.id).sort(), ['c', 'e']);
  assert.ok(!list.some((x) => x.a.id === 'd'));
});

// Its clock at half past three in the afternoon, with the real i18n.js: the player's Clock setting
// (Settings > Appearance), and the language the launcher is in.
function saverClock(setting) {
  const c = { navigator: { languages: ['en'] }, document: { documentElement: { lang: 'en' }, querySelectorAll: () => [] }, Date: class extends Date { constructor() { super(2000, 0, 1, 15, 30); } } };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'ui/i18n.js'), 'utf8'), c);
  c.setClock(setting);
  vm.runInContext(phone.match(/^  const psClock = .*$/m)[0] + ';this.psClock = psClock;', c);
  return c.psClock();
}

test('its clock follows the 24-hour setting', () => {
  assert.equal(saverClock('24'), '15:30');
});

test('and the 12-hour one, or the language\'s own', () => {
  assert.match(saverClock('12'), /^3:30.PM$/);
  assert.match(saverClock(''), /^3:30.PM$/);
});

test('a button, Back, a key or a touch wakes it and does nothing else', () => {
  assert.match(phone, /function bpPad\(b, kind\) \{\n    if \(!bp\) return false;\n    if \(psStir\(\)\) return true;/);
  assert.match(phone, /function bpSysBack\(\) \{\n    if \(psStir\(\)\) return;/);
  assert.match(phone, /for \(const type of \['pointerdown', 'keydown', 'wheel'\]\)/);
  assert.match(phone, /if \(PS\.el && !\(type === 'keydown' && e\.key === 'F11'\)\) \{ e\.preventDefault\(\); e\.stopImmediatePropagation\(\); \}/);
});

test('it watches only while the phone\'s Big Picture is up, and never over a game or a sheet', () => {
  assert.match(phone, /bpDraw\(\);\n    psWatch\(true\);\n  \}/);
  assert.equal((phone.match(/psWatch\(false\);/g) || []).length, 2);
  assert.match(phone, /const psMay = \(\) => !!bp && !bp\.busy && psMins\(\) > 0 && !psRunning\(\) && !P\.sheet/);
});

test('Settings rolls Off, 5, 10, 30 minutes in the shared setting', () => {
  assert.match(phone, /data-bp="saver" data-key="s-saver"/);
  assert.match(phone, /case 'saver': \{ buzz\('tab'\); const k = \['', '5', '10', '30'\]; await save\('tv_saver'/);
});

test('the drift keeps going through the launcher\'s idle rest, and stays still in Optimization Mode', () => {
  assert.match(css, /\.ps-pic\.drift\{animation:ps-drift 21\.5s linear infinite;/);
  assert.match(css, /body\.idle \.ph-saver \.ps-pic\.drift,body\.unfocused \.ph-saver \.ps-pic\.drift\{animation-play-state:running!important\}/);
  assert.match(phone, /im\.className = 'ps-pic' \+ \(calm \? '' :/);
});
