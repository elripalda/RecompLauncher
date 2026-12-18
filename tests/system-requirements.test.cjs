const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js'), appCss = read('app.css'), tvCss = read('tv.css');

// The System requirements card out of app.js, with the core's answer (system_requirements) given
// as already read, so no call goes out.
function load(answer) {
  const start = app.indexOf('S.sysreq = {};');
  const end = app.indexOf('const parseSize');
  assert.ok(start >= 0 && end > start);
  const S = { library: {}, view: 'game', arg: 'g' };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const tf = (s, o) => s.replace('{n}', o.n);
  const fns = new Function('S', 'N_', 't', 'tf', 'esc', 'osIcon', 'OS_NAME', 'invoke', 'refreshGame',
    `${app.slice(start, end)} return { sysReqCard, sysReqTable };`);
  const out = fns(S, (s) => s, (s) => s, tf, esc, () => '', { windows: 'Windows', linux: 'Linux', macos: 'macOS' },
    () => new Promise(() => {}), () => {});
  S.sysreq['g@'] = answer;
  return out;
}
const line = (key, text) => ({ key, text });
const pc = { cpu: 'Intel Core i7-12700K', gpu: 'NVIDIA GeForce RTX 3070', ram_gb: 16 };
const shared = (minimum, recommended = []) => ({ os: '', minimum, recommended });

test('a game that gives no requirements has no card', () => {
  assert.equal(load(null).sysReqCard({ id: 'g' }), '');
});

test("our keys get our labels and a key of the project's own keeps its name, after ours", () => {
  const r = { systems: [shared([line('vram', '2 GB'), line('ram', '8 GB'), line('os', 'Windows 10')])], yours: '', pc: {} };
  const tb = load(r).sysReqTable(r);
  assert.deepEqual(tb.rows.map((x) => x.label), ['Operating system', 'Memory', 'vram']);
});

test('a column only for the levels the game gives', () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', pc: {} };
  const tb = load(r).sysReqTable(r);
  assert.deepEqual(tb.cols.map((c) => c.label), ['Minimum']);
});

test('Your PC shows the processor, graphics card and memory, and nothing for other rows', () => {
  const r = { systems: [shared([line('cpu', 'x'), line('gpu', 'y'), line('ram', '8 GB'), line('storage', '2 GB')])], yours: '', pc };
  const tb = load(r).sysReqTable(r);
  assert.deepEqual(tb.cols.map((c) => c.label), ['Minimum', 'Your PC']);
  assert.deepEqual(tb.rows.map((x) => x.cells[1]), ['Intel Core i7-12700K', 'NVIDIA GeForce RTX 3070', '16 GB', '']);
});

test('no Your PC column when the launcher knows nothing about this PC', () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', pc: { cpu: '', gpu: '' } };
  const tb = load(r).sysReqTable(r);
  assert.equal(tb.cols.some((c) => c.you), false);
});

test("only the player's own system is shown", () => {
  const mac = { os: 'macos', minimum: [line('cpu', 'Apple M1')], recommended: [] };
  const r = { systems: [shared([line('cpu', 'Intel 4th gen')]), mac], yours: '', pc: {} };
  const html = load(r).sysReqCard({ id: 'g' });
  assert.match(html, /Intel 4th gen/);
  assert.doesNotMatch(html, /Apple M1/);
});

test("a system's own lines are shown to a player on it, with its name", () => {
  const mac = { os: 'macos', minimum: [line('cpu', 'Apple M1')], recommended: [] };
  const r = { systems: [shared([line('cpu', 'Intel 4th gen')]), mac], yours: 'macos', pc: {} };
  const html = load(r).sysReqCard({ id: 'g' });
  assert.match(html, /Apple M1/);
  assert.match(html, /class="sr-os">macOS</);
});

test('no buttons to switch systems', () => {
  const mac = { os: 'macos', minimum: [line('cpu', 'Apple M1')], recommended: [] };
  const r = { systems: [shared([line('cpu', 'x')]), mac], yours: '', pc: {} };
  assert.doesNotMatch(load(r).sysReqCard({ id: 'g' }), /<button/);
});

test('no card when only another system has lines and there are no notes', () => {
  const r = { systems: [{ os: 'macos', minimum: [line('cpu', 'Apple M1')], recommended: [] }], yours: '', pc };
  assert.equal(load(r).sysReqCard({ id: 'g' }), '');
});

test("the developer's text is shown as text, never as HTML", () => {
  const r = { systems: [shared([line('<b>gpu</b>', '<img src=x onerror=alert(1)>')])], yours: '', notes: '<i>tested</i>', pc: {} };
  const html = load(r).sysReqCard({ id: 'g' });
  assert.doesNotMatch(html, /<img|<b>gpu|<i>tested/);
  assert.match(html, /&lt;img src=x/);
});

test('a value keeps its whole text as a tooltip, since a long one is cut short on the page', () => {
  const r = { systems: [shared([line('gpu', 'A long list of cards')])], yours: '', pc: {} };
  assert.match(load(r).sysReqCard({ id: 'g' }), /title="A long list of cards"/);
});

test('notes go under the table', () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', notes: 'Tested on a Steam Deck.', pc: {} };
  assert.match(load(r).sysReqCard({ id: 'g' }), /<p class="sr-notes" dir="auto">Tested on a Steam Deck.<\/p><\/div>$/);
});

test('Big Picture shows the same table', () => {
  assert.match(tv, /sysReqTable\(r\)/);
  assert.match(tv, /sysReqGrid\(/);
});

test("Your PC is tinted with the theme's accent, not a fixed colour", () => {
  assert.match(appCss, /\.sr-grid>\.you\{background:color-mix\(in srgb,var\(--cyan\)/);
  assert.match(appCss, /\.sr-h\.you\{color:var\(--cyan\)/);
  assert.match(tvCss, /\.sr-grid\.tv>\.you\{background:color-mix\(in srgb,var\(--cyan/);
  assert.doesNotMatch(appCss + tvCss, /body\.light[^{]*\.sr-/);
});
