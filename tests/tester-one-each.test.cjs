const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');

function fn(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
function oneEach(apps, installed) {
  const g = { id: 'g', pick: apps[0].id, list: apps };
  const c = vm.createContext({ S: { library: Object.fromEntries(installed.map((id) => [id, { last_played: 1 }])) }, verGroup: () => g });
  vm.runInContext(fn('leadOf') + fn('oneEach'), c);
  return Array.from(c.oneEach(apps)).map((a) => a.id);
}

test('a tester build keeps its own tile beside the installed version of the same game', () => {
  assert.deepEqual(oneEach([{ id: 'live' }, { id: 'test', tester: true }], ['live']), ['live', 'test']);
});

test('without a tester build, a game still shows once, as the version installed', () => {
  assert.deepEqual(oneEach([{ id: 'a' }, { id: 'b' }], ['b']), ['b']);
});
