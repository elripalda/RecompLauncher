// A tap in the phone layout is answered there and nowhere else. Its buttons share names with the
// desktop's (play, install, uninstall), and a tap goes on up the page to the desktop's own handler
// (app.js), by when the button may be gone: its sheet was put away for the next one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');

// The desktop's handler for every tap on the page, with `act` noting what it was asked to do.
function desktop() {
  const did = [];
  const start = app.indexOf("document.addEventListener('click', (e) => {\n  // The phone layout answers its own taps");
  assert.ok(start > 0);
  const code = app.slice(start, app.indexOf('\n});\n', start) + 4);
  let handler = null;
  vm.runInNewContext(code, { document: { addEventListener: (n, f) => { handler = f; } }, closeMenu: () => {}, $: () => null, stickPanel: () => {}, invoke: async () => {}, fail: () => {}, act: (b) => did.push(b.dataset.act) });
  // A tap on a button that was inside `way` (from the button up) when it was pressed. `gone`: it has
  // been taken off the page since, so nothing is above it anymore.
  return (way, gone) => {
    const b = { tagName: 'BUTTON', dataset: { act: 'uninstall' } };
    b.closest = (q) => (q === '[data-act]' ? b : !gone && way.some((id) => q === '#' + id) ? {} : null);
    handler({ target: b, preventDefault: () => {}, composedPath: () => [b, ...way.map((id) => ({ id })), {}] });
    return did.splice(0);
  };
}

test('a tap in the phone layout never reaches the desktop\'s buttons', () => {
  const tap = desktop();
  assert.deepEqual(tap(['phone', ''], false), []);
  // Uninstall in a game's menu puts that sheet away for one that asks about the saves.
  assert.deepEqual(tap(['phone', ''], true), []);
});

test('a tap on the desktop\'s own buttons does what it says', () => {
  const tap = desktop();
  assert.deepEqual(tap(['main', '']), ['uninstall']);
  assert.deepEqual(tap(['main', ''], true), ['uninstall']);
});
