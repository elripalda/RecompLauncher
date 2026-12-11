// The page knows which system it runs on from its first line. The launcher tells it before any page
// script runs (window.__RL_OS__, the page-os plugin in lib.rs); the rest of the state (get_state)
// comes later. Scripts load one at a time and that answer can land between two of them, so a script
// that looked at S.os while it loaded used to see 'windows' on Linux, Mac and Android whenever the
// answer was slow (a phone's first start), and the same script saw the right system when it was fast.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

// The S object exactly as app.js writes it, cut out by its braces.
function stateLiteral() {
  const at = app.indexOf('const S = {');
  assert.ok(at >= 0, 'app.js declares S');
  let depth = 0, i = app.indexOf('{', at);
  for (let j = i; j < app.length; j++) {
    const ch = app[j];
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return app.slice(i, j + 1);
  }
  throw new Error('S has no end');
}

function startState(os) {
  const c = vm.createContext({ Set, Map });
  c.window = c;
  if (os) vm.runInContext(`Object.defineProperty(window, '__RL_OS__', { value: '${os}' });`, c);
  return vm.runInContext(`(${stateLiteral()})`, c);
}

test('before the core answers, S.os is the system the launcher named', () => {
  for (const os of ['windows', 'linux', 'macos', 'android']) assert.equal(startState(os).os, os);
});

test('a page opened without the launcher (a plain browser) still starts', () => {
  assert.equal(startState('').os, 'windows');
});
