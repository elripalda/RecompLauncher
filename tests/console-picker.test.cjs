const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The console picker of Add a Recomp (Check the Details), run as it is: a console the core worked
// out from the project is only kept when the picker has it.
const cut = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
const code = cut('const CONSOLES = ', '// The catalog\'s consoles A to Z') + cut('function consoleList(', '// A list under a text field');

function picked(origin, origins = [], words = {}) {
  const ctx = vm.createContext({ S: { cat: { origins } }, esc: String, t: (s) => words[s] || s });
  const html = vm.runInContext(`${code}; consoleOptions(${JSON.stringify(origin)})`, ctx);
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

test('Arcade, Mobile and Other are in the player\'s language, with the catalog and without it', () => {
  const greek = { Arcade: 'Άρκεϊντ', Mobile: 'Κινητό', Other: 'Άλλη' };
  assert.equal(picked('other', [], greek).name, 'Άλλη');
  assert.equal(picked('mobile', [], greek).name, 'Κινητό');
  assert.equal(picked('arcade', [{ id: 'arcade', name: 'Arcade' }], greek).name, 'Άρκεϊντ');
});

test('no console is picked when none was worked out', () => {
  assert.equal(picked(''), null);
});

test('a Game Boy Color or Virtual Boy project has its console picked without the catalog', () => {
  assert.deepEqual(picked('gbc'), { id: 'gbc', name: 'Game Boy Color' });
  assert.deepEqual(picked('vb'), { id: 'vb', name: 'Virtual Boy' });
});

test('a console the catalog doesn\'t have goes by the launcher\'s name', () => {
  const ctx = vm.createContext({ S: { cat: { origins: [{ id: 'gg', name: 'Game Gear' }] } } });
  assert.equal(vm.runInContext(`${code}; originName('sms')`, ctx), 'Master System');
});
