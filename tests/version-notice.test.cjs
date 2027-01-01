// The desktop's game page says when the version you have crashes for a lot of players, and when a
// better version of the game is out. Big Picture and the phone said neither.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), phone = read('phone.js');
const line = (src, start) => src.split('\n').find((l) => l.trim().startsWith(start));
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];

const KART = { id: 'kart', bad_versions: [{ version: 'v2', use: 'v1' }] };
const page = (installed, more = {}) => {
  const c = vm.createContext({
    S: { library: { kart: { id: 'kart', tag: installed } }, updates: {}, settings: { ui: {} }, ...more },
    t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: String, ic: () => '', verKey: (v) => v, updateIdOf: (id) => id, parentId: (id) => id, replacedNotice: () => null, heldNotice: () => null, stateNote: () => '', betterOf: () => null, asked: [],
    startInstall: async (...a) => c.asked.push(['install', ...a]), betterGo: async (...a) => c.asked.push(['better', ...a]), saveUi: async (x) => c.asked.push(['save', JSON.stringify(x)]),
    verGroup: () => ({ name: 'Kart' }), pickWhy: () => '', recompName: (a) => a.name,
  });
  const parts = [line(app, 'const versionNotice ='), line(app, 'const gameNotice ='), line(app, 'const updateOf ='), ...['offStoreNotice', 'crashNotice', 'betterNotice', 'noticeGo', 'pageNote', 'badVersion'].map((n) => fn(app, n)), fn(tv, 'gameNoteTV', '  '), fn(phone, 'noticeBox', '  ')];
  vm.runInContext(parts.join('\n'), c);
  return c;
};
const withBetter = () => Object.assign(page('v1'), { betterOf: () => ({ id: 'kart2', name: 'Kart Two' }) });

for (const [where, draw] of [['the desktop', 'pageNote'], ['Big Picture', 'gameNoteTV'], ['the phone', 'noticeBox']]) {
  test(`${where} says that the installed version crashes, with the way back`, () => {
    const html = page('v2')[draw](KART);
    assert.match(html, /This Version Is Crashing a Lot/);
    assert.match(html, /="goback"[^>]* data-to="v1"/);
  });

  test(`${where} says that the update on offer crashes`, () => {
    assert.match(page('v1', { updates: { kart: 'v2' } })[draw](KART), /The Update Is Crashing a Lot/);
  });

  test(`${where} says that a better version is out, with Not Now`, () => {
    const html = withBetter()[draw](KART);
    assert.match(html, /="better-go"[^>]* data-to="kart2"/);
    assert.match(html, /="better-off"[^>]* data-to="kart2"/);
  });

  test(`${where} says nothing about a version that works`, () => {
    assert.equal(page('v1')[draw](KART), '');
  });
}

test('Go Back installs the version it names', async () => {
  const c = page('v2');
  await c.noticeGo('kart', 'goback', 'v1');
  assert.deepEqual(c.asked, [['install', 'kart', undefined, 'v1']]);
});

test('Switch asks about the better version', async () => {
  const c = withBetter();
  await c.noticeGo('kart', 'better-go', 'kart2');
  assert.deepEqual(c.asked, [['better', 'kart', 'kart2']]);
});

test('Not Now is kept for that recommendation', async () => {
  const c = withBetter();
  await c.noticeGo('kart', 'better-off', 'kart2');
  assert.deepEqual(c.asked, [['save', '{"better_off":{"kart":"kart2"}}']]);
});

// The phone's buttons as the page has them: what each one's dataset holds.
const phoneButtons = (c) => [...c.noticeBox(KART).matchAll(/<button([^>]*)>/g)].map((m) => ({ dataset: Object.fromEntries([...m[1].matchAll(/data-(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, v])) }));

test('a press on each of the phone\'s buttons does what it says', async () => {
  const c = withBetter();
  Object.assign(c, { buzz() {}, refresh() {} });
  vm.runInContext(fn(phone, 'act', '  '), c);
  for (const button of phoneButtons(c)) await c.act(button);
  assert.deepEqual(c.asked, [['better', 'kart', 'kart2'], ['save', '{"better_off":{"kart":"kart2"}}']]);
});

test('a controller can tell the phone\'s two buttons apart, so Not Now can be reached', () => {
  const c = withBetter();
  vm.runInContext(line(phone, 'const bpKey ='), c);
  const [go, off] = phoneButtons(c).map((b) => vm.runInContext('bpKey', c)(b));
  assert.notEqual(go, off);
});
