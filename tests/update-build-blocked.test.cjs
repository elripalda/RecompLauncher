// The update window (Finish the Update) when Windows blocked the recomp's setup program: the core
// sends a code (SETUP_BLOCKED, SETUP_UNSIGNED|<program>), and the window says it in words, as Easy
// Setup does, with Close instead of Try Again (every try fails the same).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js'), upd = read('ui/update-build.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const block = (src, name) => src.match(new RegExp(`^const ${name} = \\{[^]*?^\\};`, 'm'))[0];

// The window's html for a failed update build that ended with `err`.
function updateWindow(err) {
  const box = { innerHTML: '' };
  const c = vm.createContext({
    SU: { el: {}, upd: true, id: 'g', stage: 'error', err },
    S: { library: { g: { name: 'Game', tag: 'v2', prev_tag: 'v1' } }, setup: {} },
    $: () => box, byId: () => null, verText: (v) => v, gameMediaHtml: () => '',
    XMARK: '', MINMARK: '', CHECK: '',
    stepsWrong: () => null, stepsSaid: (s) => s,
    N_: (s) => s, t: (s) => String(s).split('\n')[0], tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const code = [block(app, 'SETUP_SAID'), ...['setupBlocked', 'setupFail', 'setupFailRetry'].map((n) => fn(app, n)), fn(upd, 'updDraw')].join('\n');
  vm.runInContext(code, c);
  c.updDraw();
  return box.innerHTML;
}

test('a setup program Windows Security stopped is said in words, not as its code', () => {
  const html = updateWindow('SETUP_BLOCKED');
  assert.ok(html.includes('Windows Security stopped its setup program.'));
  assert.ok(!html.includes('SETUP_BLOCKED'));
});

test('a setup program Smart App Control blocked is named, not sent as its code', () => {
  const html = updateWindow('SETUP_UNSIGNED|prepare.exe');
  assert.ok(html.includes('Smart App Control blocked prepare.exe'));
  assert.ok(!html.includes('SETUP_UNSIGNED'));
});

test('a blocked setup program gets Close, not Try Again', () => {
  const html = updateWindow('SETUP_BLOCKED');
  assert.ok(html.includes('data-up="close">Close'));
  assert.ok(!html.includes('data-up="again"'));
});

test('any other failed build still offers Try Again with its reason', () => {
  const html = updateWindow('Its setup step stopped with code 3.');
  assert.ok(html.includes('Its setup step stopped with code 3.'));
  assert.ok(html.includes('data-up="again"'));
});
