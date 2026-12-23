// Big Picture's pop-ups (Options, Sort, a list of choices) slide in from the side over a dimmed
// page. Only B or Esc closed one, so with a mouse alone (or a finger) there was no way out. Now a
// click or tap on the dimmed page beside it closes it, the same way B does.
//
// Runs tv.js's own click handler on a small fake page and checks what it pressed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
// Where a press began and the click handler on Big Picture's root, as they are in tv.js.
const downAt = tv.indexOf("  root.addEventListener('pointerdown', (e) => { TV.pressedOn");
const clickAt = tv.indexOf("  root.addEventListener('click', (e) => {", downAt);
const handlers = tv.match(/^  function namedBy\([^]*?^  }\n/m)[0] + tv.slice(downAt, tv.indexOf('\n  });\n', clickAt) + '\n  });\n'.length);

// A pop-up: the dimmed layer over the page, with its panel inside (or none, for the full-screen ones).
function sheetEl({ panel = true } = {}) {
  const sheet = { closest: (sel) => (sel === '.tv-sheet' ? sheet : null) };
  sheet.panel = panel ? { closest: (sel) => (sel === '.tv-sheet' ? sheet : null) } : null;
  sheet.querySelector = (sel) => (sel === ':scope > .tv-sheet-in' ? sheet.panel : null);
  return sheet;
}

function bigPicture({ sheet = null, open = true, ios = false, flying = false } = {}) {
  const pressed = [], activated = [];
  const on = {};
  const c = vm.createContext({
    TV: { sheet: open ? { items: [] } : null, flying },
    ios: () => ios,
    window: {},
    root: { addEventListener: (type, fn) => { on[type] = fn; } },
    $: (s, r) => r.querySelector(s),
    $$: () => [],
    topSheet: () => sheet,
    press: (n) => { pressed.push(n); return true; },
    activate: (el) => activated.push(el),
    focus: () => {},
    sfx: () => {},
  });
  vm.runInContext(handlers, c);
  // Pressed on one thing and let go on another: the browser sends the click to what both are in.
  const click = (target, pressed = target) => {
    let stopped = false;
    on.pointerdown({ target: pressed });
    on.click({ target, stopPropagation: () => { stopped = true; } });
    return stopped;
  };
  return { click, pressed, activated };
}

test('a click on the dimmed page beside a pop-up closes it, as B does', () => {
  const sheet = sheetEl();
  const bp = bigPicture({ sheet });
  const stopped = bp.click(sheet);
  assert.deepEqual(bp.pressed, ['b']);
  assert.equal(stopped, true);
});

test('a click inside the pop-up\'s panel, away from its choices, leaves it open', () => {
  const sheet = sheetEl();
  const bp = bigPicture({ sheet });
  bp.click(sheet.panel);
  assert.deepEqual(bp.pressed, []);
});

test('a click on one of the pop-up\'s choices still picks it', () => {
  const sheet = sheetEl();
  const item = { dataset: { sheet: '0' }, classList: { contains: () => true }, matches: () => false };
  item.closest = (sel) => (sel === '[data-f]' ? item : sel === '.tv-sheet' ? sheet : null);
  const bp = bigPicture({ sheet });
  bp.click(item);
  assert.deepEqual(bp.pressed, []);
  assert.deepEqual(bp.activated, [item]);
});

test('a press on a choice, dragged off the panel and let go beside it, leaves the pop-up open', () => {
  const sheet = sheetEl();
  const choice = { closest: () => null };
  const bp = bigPicture({ sheet });
  bp.click(sheet, choice);
  assert.deepEqual(bp.pressed, []);
});

test('a full-screen one with no panel (setup, the file browser) is not closed by a click', () => {
  const sheet = sheetEl({ panel: false });
  const bp = bigPicture({ sheet });
  bp.click(sheet);
  assert.deepEqual(bp.pressed, []);
});

test('a pop-up already on its way out is not closed twice', () => {
  const leaving = sheetEl();
  // topSheet() skips the one closing, so there's no pop-up on top any more.
  const bp = bigPicture({ sheet: null });
  bp.click(leaving);
  assert.deepEqual(bp.pressed, []);
});

test('with no pop-up open, a click on the page does nothing new', () => {
  const sheet = sheetEl();
  const bp = bigPicture({ sheet, open: false });
  bp.click(sheet);
  assert.deepEqual(bp.pressed, []);
});

// Turning taps off for the page a cover flies from restyled all of it on an iPhone, just as the
// cover set off. So there the taps are turned away here.
test('on an iPhone a tap does nothing while a cover flies to its game\'s page', () => {
  const card = { dataset: {}, classList: { contains: () => true }, matches: () => false };
  card.closest = (sel) => (sel === '[data-f]' ? card : null);
  const flying = bigPicture({ open: false, ios: true, flying: true });
  assert.equal(flying.click(card), true);
  assert.deepEqual(flying.activated, []);
  const still = bigPicture({ open: false, ios: true });
  still.click(card);
  assert.deepEqual(still.activated, [card]);
});

// The name under a cover isn't part of its button. On an iPhone's own Home Screen it opens the app.
test('on an iPhone a tap on a game\'s name opens the game', () => {
  const cover = { dataset: {}, classList: { contains: () => true }, matches: () => false };
  const cell = { querySelector: (sel) => (sel === '[data-f]' ? cover : null) };
  const name = { closest: (sel) => (sel === '.tv-cell' ? cell : null) };
  const iphone = bigPicture({ open: false, ios: true });
  iphone.click(name);
  assert.deepEqual(iphone.activated, [cover]);
  const computer = bigPicture({ open: false });
  computer.click(name);
  assert.deepEqual(computer.activated, []);
});
