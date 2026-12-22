'use strict';
// Settings > iPhone and iPad (ui/iphone.js): what the page shows for what's on the cable and what
// Apple asks, and the renewal before Apple's last day.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const CODE = fs.readFileSync(path.join(__dirname, '../ui/iphone.js'), 'utf8');
const PHONE = { name: 'My iPhone', ios: '27.1', ready: 'yes' };
const tick = () => new Promise((ok) => setImmediate(ok));

function page({ ui = {}, view = 'settings', answer = async () => null } = {}) {
  const orders = [], toasts = [], timers = [];
  let hear;
  const c = {
    S: { view, setTab: 'iphone', os: 'windows', settings: { ui } },
    T: { event: { listen: (n, f) => { hear = (payload) => f({ payload }); } } },
    invoke: (cmd, { order }) => { orders.push(order); return answer(order); },
    t: (s) => s, N_: (s) => s, esc: (s) => String(s), curLocale: () => 'en-US',
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    toast: (m) => toasts.push(m),
    saveUi: (patch) => Object.assign(ui, patch),
    setInterval: () => 1, clearInterval: () => {}, setTimeout: (f) => timers.push(f),
    document: { hidden: false, activeElement: null, querySelector: () => null, addEventListener: () => {} },
    Date, Math, JSON, Object, Number, String,
  };
  c.window = c;
  vm.runInNewContext(CODE, c);
  return { c, ui, orders, toasts, hear: (m) => hear(m), html: () => c.iphoneSection(), minuteLater: () => timers.forEach((f) => f()) };
}

test('with no iPhone on the cable the page asks for one, and Install waits', () => {
  const p = page();
  p.html();
  p.hear({ phone: null });
  assert.match(p.html(), /Plug In Your iPhone/);
  assert.match(p.html(), /ip-go" disabled/);
});

test('an iPhone that hasn\'t trusted the computer yet says what to tap', () => {
  const p = page();
  p.hear({ phone: { ...PHONE, ready: 'trust' } });
  assert.match(p.html(), /Tap Trust on its screen/);
  assert.match(p.html(), /ip-go" disabled/);
});

test('an iPhone that\'s ready can be installed on', () => {
  const p = page();
  p.hear({ phone: PHONE });
  assert.match(p.html(), /My iPhone/);
  assert.doesNotMatch(p.html(), /ip-go" disabled/);
});

test('what stopped it is said, and the page is ready to try again', () => {
  const p = page();
  p.hear({ phone: PHONE });
  p.c.S.iphone.busy = true;
  p.hear({ error: 'password' });
  assert.match(p.html(), /email or password isn't right/);
  assert.match(p.html(), /Install on iPhone/);
});

test('the program closing half way isn\'t left looking busy', () => {
  const p = page();
  p.html();
  p.c.S.iphone.busy = true;
  p.hear({ ended: true });
  assert.strictEqual(p.c.S.iphone.busy, false);
});

test('only what the iPhone still asks for is listed at the end', () => {
  const p = page();
  p.html();
  p.hear({ done: { until: 1829000000, trusted: true, developer_mode: false } });
  assert.match(p.html(), /Turn On Developer Mode/);
  assert.doesNotMatch(p.html(), /Trust the App/);
});

test('a page that can\'t reach the program says why once and stops asking', async () => {
  const p = page({ answer: async () => { throw new Error('No internet'); } });
  p.html();
  await tick();
  assert.match(p.html(), /No internet/);
  assert.match(p.html(), /Try Again/);
  assert.strictEqual(p.orders.length, 1);
});

test('nothing is started for a player who never installed it on an iPhone', () => {
  const p = page({ view: 'home' });
  p.minuteLater();
  assert.strictEqual(p.orders.length, 0);
});

test('it renews by itself in its last three days, with the iPhone there', () => {
  const soon = Math.round(Date.now() / 1000) + 2 * 86400;
  const p = page({ view: 'home', ui: { iphone: { until: soon } } });
  p.minuteLater();
  p.hear({ phone: PHONE, email: 'a@example.com' });
  p.hear({ done: { until: 1829000000 } });
  assert.deepStrictEqual(p.orders.map((o) => o.do), ['look', 'renew']);
  assert.strictEqual(p.ui.iphone.until, 1829000000);
  assert.match(p.toasts[0], /renewed until/);
});

test('it isn\'t renewed while there are days to go', () => {
  const later = Math.round(Date.now() / 1000) + 6 * 86400;
  const p = page({ view: 'home', ui: { iphone: { until: later } } });
  p.minuteLater();
  assert.strictEqual(p.orders.length, 0);
});

test('a renewal that needs the player tells them once', () => {
  const soon = Math.round(Date.now() / 1000) + 86400;
  const p = page({ view: 'home', ui: { iphone: { until: soon } } });
  for (let i = 0; i < 2; i++) {
    p.minuteLater();
    p.hear({ phone: PHONE, email: 'a@example.com' });
    p.hear({ error: 'sign-in-again' });
  }
  assert.strictEqual(p.toasts.length, 1);
});
