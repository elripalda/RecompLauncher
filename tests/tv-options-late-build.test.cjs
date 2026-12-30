// Big Picture's Options sheet opens before the core has said whether a game has two builds. When
// that answer comes, Change Build is added to the open sheet.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const CHANGE = { changeBuild: true, label: 'Change Build…' };

// Game g's sheet, open with Pin and Uninstall and the focus on Uninstall. The core's answer is in.
function openSheet() {
  const panel = { scrollTop: 120 }, el = { innerHTML: 'old' };
  const c = vm.createContext({ isComing: () => false,
    TV: { sheet: { game: 'g', prev: 'tile', items: [{ label: 'Pin' }, { label: 'Uninstall' }] } },
    focused: '', panel, el, twoBuilds: () => ({}), topSheet: () => el,
    gameSheetParts: () => ({ items: [{ label: 'Pin' }, CHANGE, { label: 'Uninstall' }], head: '' }),
    sheetHTML: (items) => items.map((x) => x.label).join('|'),
    focus: (row) => { c.focused = row; },
  });
  c.$ = (sel) => ({ '.tv-sheet-in': panel, '.f': { dataset: { sheet: '1' } } })[sel] || sel;
  vm.runInContext(fn('addChangeBuild'), c);
  return c;
}

test('a late answer adds Change Build to the open sheet', () => {
  const c = openSheet();
  c.addChangeBuild('g');
  assert.equal(c.el.innerHTML, 'Pin|Change Build…|Uninstall');
});

test('a press after the late answer runs the row that is shown', () => {
  const c = openSheet();
  c.addChangeBuild('g');
  assert.equal(c.TV.sheet.items[1].label, 'Change Build…');
});

test('the focus stays on its row when Change Build comes in above it', () => {
  const c = openSheet();
  c.addChangeBuild('g');
  assert.equal(c.focused, '[data-sheet="2"]');
});

test('a late answer leaves the sheet of another game alone', () => {
  const c = openSheet();
  c.TV.sheet.game = 'other';
  c.addChangeBuild('g');
  assert.equal(c.el.innerHTML, 'old');
});

test('a sheet that has Change Build is not drawn again', () => {
  const c = openSheet();
  c.TV.sheet.items.push(CHANGE);
  c.addChangeBuild('g');
  assert.equal(c.el.innerHTML, 'old');
});

test('Options opens without waiting for a slow answer, and adds Change Build when it comes', async () => {
  const log = [];
  let answer;
  const c = vm.createContext({ isComing: () => false,
    TV: { on: true, sheet: null, view: 'game', arg: 'g' }, sfx: () => {}, setTimeout: (run) => run(),
    loadStartWith: () => Promise.resolve(), loadBuilds: () => new Promise((done) => { answer = done; }),
    S: { easy: new Set(), library: {}, setup: {} },
    gameSheet: () => log.push('open'), addChangeBuild: () => log.push('add'),
  });
  vm.runInContext(fn('openGameSheet'), c);
  await c.openGameSheet('g');
  assert.deepEqual(log, ['open']);
  answer();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(log, ['open', 'add']);
});

test('Options reads the game\'s setup first when it isn\'t read yet', async () => {
  const log = [];
  const c = vm.createContext({ isComing: () => false,
    TV: { on: true, sheet: null, view: 'home', arg: '' }, sfx: () => {}, setTimeout: () => {},
    S: { easy: new Set(['g']), library: { g: {} }, setup: {} },
    loadStartWith: () => Promise.resolve(), loadBuilds: () => Promise.resolve(),
    loadSetup: async (id) => { log.push('setup ' + id); },
    gameSheet: () => log.push('open'), addChangeBuild: () => {},
  });
  vm.runInContext(fn('openGameSheet'), c);
  await c.openGameSheet('g');
  assert.deepEqual(log, ['setup g', 'open']);
});
