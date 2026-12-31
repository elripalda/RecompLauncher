// The question before a pack installs lists its games. When they don't all fit, a controller and a
// keyboard scroll that list, in Big Picture (tv.js packStop) and on the desktop (app.js padMove).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { withKeyboard } = require('./osk-context.cjs');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const fn = (src, name) => src.match(new RegExp(`^( *)(?:async )?function ${name}\\([^]*?^\\1}`, 'm'))[0];
const none = () => {};

// A list `height` tall with `content` in it, that scrolls at once.
function fakeList(height, content) {
  const classes = new Set();
  return {
    clientHeight: height, scrollHeight: content, scrollTop: 0, dataset: {},
    scrollBy({ top }) { this.scrollTop = Math.max(0, Math.min(content - height, this.scrollTop + top)); },
    classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) },
    matches: (sel) => sel === '.pack-list',
  };
}

// Big Picture's sheet with that list, and its press() as a controller's buttons and stick call it.
function sheetWith(list) {
  const box = { dataset: {}, list };
  const install = { dataset: { sheet: '0' } };
  const at = { cur: box, moves: [] };
  const c = vm.createContext({
    TV: { on: true, sheet: {}, back: [] }, S: { mods: {} }, root: {}, document: { querySelectorAll: () => [] },
    $: (sel, el) => (sel === '.tv-pack' && el === box ? list : null), saverClose: () => false, startTook: () => false, focused: () => at.cur,
    move: (dir) => { at.moves.push(dir); if (dir === 'down') at.cur = install; }, sfx: none, railFor: none,
  });
  withKeyboard(c);
  vm.runInContext([fn(app, 'listScroll'), fn(tv, 'packStop'), fn(tv, 'listEdge'), fn(tv, 'dialogTook'), fn(tv, 'press')].join('\n'), c);
  c.box = box;
  vm.runInContext('packStop(box)', c);
  return { box, install, at, press: (name) => vm.runInContext(`press('${name}')`, c) };
}

test('in Big Picture, down scrolls a long list to its end, then goes on to Install', () => {
  const list = fakeList(300, 800);
  const s = sheetWith(list);
  s.press('down');
  assert.equal(list.scrollTop, 180);
  s.press('down');
  s.press('down');
  assert.equal(list.scrollTop, 500);
  assert.deepEqual(s.at.moves, []);
  s.press('down');
  assert.equal(s.at.cur, s.install);
});

test('in Big Picture, up scrolls the list back to its top', () => {
  const list = fakeList(300, 800);
  const s = sheetWith(list);
  list.scrollTop = 500;
  s.press('up');
  assert.equal(list.scrollTop, 320);
});

test('in Big Picture, down on Install goes to the next button, not through the list', () => {
  const list = fakeList(300, 800);
  const s = sheetWith(list);
  s.at.cur = s.install;
  s.press('down');
  assert.equal(list.scrollTop, 0);
  assert.deepEqual(s.at.moves, ['down']);
});

test('in Big Picture, a long list fades at its end while there is more below', () => {
  assert.equal(sheetWith(fakeList(300, 800)).box.list.classList.contains('fades'), true);
});

test('in Big Picture, a list that fits is no stop and has no fade', () => {
  const s = sheetWith(fakeList(120, 120));
  assert.equal('f' in s.box.dataset, false);
  assert.equal(s.box.list.classList.contains('fades'), false);
});

// The desktop's question, answered right away; the list as the dialog has it.
async function ask(list) {
  const c = vm.createContext({
    byId: () => ({ name: 'Pack' }), tf: (x) => x, t: (x) => x, esc: (x) => x, inTV: () => false, window: {}, catalogArt: () => '', pic: () => '', thumbOf: () => '',
    ask: async () => 'go', document: { querySelectorAll: () => [list] },
  });
  vm.runInContext(fn(app, 'confirmPack'), c);
  return vm.runInContext("confirmPack('p', [{ name: 'One' }, { name: 'Two' }])", c);
}

test('on the desktop, a list that goes on past its edge is a stop for the keyboard and a controller', async () => {
  const list = fakeList(300, 1158);
  assert.equal(await ask(list), true);
  assert.equal(list.tabIndex, 0);
});

test('on the desktop, a list that fits is no stop', async () => {
  const list = fakeList(120, 120);
  await ask(list);
  assert.equal(list.tabIndex, undefined);
});

test('on the desktop, a controller scrolls the list it is on', () => {
  const list = fakeList(300, 1158);
  const c = vm.createContext({ list, padLayer: none, padTargets: () => [list], padCurrent: () => list });
  vm.runInContext(fn(app, 'listScroll') + '\n' + fn(app, 'padMove') + "\npadMove('down')", c);
  assert.equal(list.scrollTop, 180);
});
