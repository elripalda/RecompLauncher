const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '../ui/phone.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}async function ${name}\\([^]*?^${indent}}`, 'm'))[0];

// The core answers with the settings as they start; `done` is what the window did about them.
function resetContext() {
  const done = [];
  const c = vm.createContext({
    done,
    S: { settings: { ui: { ui_scale: 1.5, clock: '24' } }, lib: { sort: 'size' }, discBy: 'tile' },
    invoke: async (cmd, args) => { done.push([cmd, args && args.scale]); return cmd === 'reset_settings' ? { ui: {} } : undefined; },
    location: { reload: () => done.push(['reload']) },
    uiScale: () => 1.1,
    applyEasySkip: () => done.push(['easy']),
    setClock: (v) => done.push(['clock', v]),
    applyLighter: () => done.push(['lighter']),
    sendLimits: async () => done.push(['limits']),
    renewSupport: async () => done.push(['support']),
  });
  vm.runInContext(fn(app, 'resetSettings'), c);
  return c;
}

const names = (c) => c.done.map(([what]) => what);

test('Reset Settings changes the open window back, without a restart', async () => {
  const c = resetContext();
  await c.resetSettings('settings');
  for (const what of ['lighter', 'limits', 'easy', 'support']) assert.ok(names(c).includes(what), what);
  assert.deepEqual(c.done.find(([what]) => what === 'set_ui_scale'), ['set_ui_scale', 1.1]);
  assert.deepEqual(c.done.find(([what]) => what === 'clock'), ['clock', undefined]);
  assert.equal(c.S.lib.sort, 'played');
});

test('first-time setup starts the page over and touches nothing else', async () => {
  const c = resetContext();
  await c.resetSettings('setup');
  assert.deepEqual(names(c), ['reset_settings', 'reload']);
});

test('the phone resets through the same function', async () => {
  const c = resetContext();
  Object.assign(c, { poolMemo: 1, t: (s) => s, toast: () => {}, fail: (e) => { throw e; } });
  for (const draw of ['paintTheme', 'applyLook', 'fit', 'buildPager', 'drawNav']) c[draw] = () => {};
  vm.runInContext(fn(phone, 'resetGo', '  '), c);
  await c.resetGo(false);
  assert.ok(names(c).includes('lighter') && names(c).includes('limits'));
});
