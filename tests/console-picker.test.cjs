const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The console picker of Add a Recomp (Check the Details), run as it is: a console the core worked
// out from the project is only kept when the picker has it.
const start = app.indexOf('const MORE_CONSOLES = '), end = app.indexOf('// A list under a text field', start);
assert.ok(start >= 0 && end > start);

function picked(origin, origins = []) {
  const ctx = vm.createContext({ S: { cat: { origins } }, esc: String, t: (s) => s });
  const html = vm.runInContext(`${app.slice(start, end)}; consoleOptions(${JSON.stringify(origin)})`, ctx);
  const on = html.match(/<option value="([^"]*)" selected>([^<]*)</);
  return on && { id: on[1], name: on[2] };
}

test('a PlayStation 4 or 5 project has its console picked without the catalog', () => {
  assert.deepEqual(picked('ps4'), { id: 'ps4', name: 'PlayStation 4' });
  assert.deepEqual(picked('ps5'), { id: 'ps5', name: 'PlayStation 5' });
});

test('a Nintendo DS project has its console picked, with the catalog and without it', () => {
  assert.deepEqual(picked('ds'), { id: 'ds', name: 'Nintendo DS' });
  assert.deepEqual(picked('ds', [{ id: 'ds', name: 'Nintendo DS' }]), { id: 'ds', name: 'Nintendo DS' });
});

test('no console is picked when none was worked out', () => {
  assert.equal(picked(''), null);
});
