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
// The click handler on Big Picture's root, as it is in tv.js.
const clickAt = tv.indexOf("  root.addEventListener('click', (e) => {");
const clickHandler = tv.slice(clickAt, tv.indexOf('\n  });\n', clickAt) + '\n  });\n'.length);

// A pop-up: the dimmed layer over the page, with its panel inside (or none, for the full-screen ones).
function sheetEl({ panel = true } = {}) {
  const sheet = { closest: (sel) => (sel === '.tv-sheet' ? sheet : null) };
  sheet.panel = panel ? { closest: (sel) => (sel === '.tv-sheet' ? sheet : null) } : null;
  sheet.querySelector = (sel) => (sel === ':scope > .tv-sheet-in' ? sheet.panel : null);
  return sheet;
}

function bigPicture({ sheet = null, open = true } = {}) {
  const pressed = [], activated = [];
  let onClick;
  const c = vm.createContext({
    TV: { sheet: open ? { items: [] } : null },
    window: {},
    root: { addEventListener: (type, fn) => { if (type === 'click') onClick = fn; } },
    $: (s, r) => r.querySelector(s),
    $$: () => [],
    topSheet: () => sheet,
    press: (n) => { pressed.push(n); return true; },
    activate: (el) => activated.push(el),
    focus: () => {},
    sfx: () => {},
  });
  vm.runInContext(clickHandler, c);
  const click = (target) => {
    let stopped = false;
    onClick({ target, stopPropagation: () => { stopped = true; } });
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
