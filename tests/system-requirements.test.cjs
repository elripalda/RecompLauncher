const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js');

// The System requirements card out of app.js, with the core's answer (system_requirements) given
// as already read, so no call goes out.
function load(answer, os) {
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
  if (os) S.sysreqOs.g = os;
  return out;
}
const line = (key, text) => ({ key, text });
const pc = { cpu: 'Intel Core i7-12700K', gpu: 'NVIDIA GeForce RTX 3070', ram_gb: 16 };

test('a game that gives no requirements has no card', () => {
  assert.equal(load(null).sysReqCard({ id: 'g' }), '');
});

test("our keys get our labels and a key of the project's own keeps its name, after ours", () => {
  const r = { systems: [{ os: '', minimum: [line('vram', '2 GB'), line('ram', '8 GB'), line('os', 'Windows 10')], recommended: [] }], pc: {} };
  const tb = load(r).sysReqTable(r, 'g');
  assert.deepEqual(tb.rows.map((x) => x.label), ['Operating system', 'Memory', 'vram']);
});

test('a column only for the levels the game gives', () => {
  const r = { systems: [{ os: '', minimum: [line('ram', '8 GB')], recommended: [] }], pc: {} };
  const tb = load(r).sysReqTable(r, 'g');
  assert.deepEqual(tb.cols.map((c) => c.label), ['Minimum']);
});

test('Your PC shows the processor, graphics card and memory, and nothing for other rows', () => {
  const r = { systems: [{ os: '', minimum: [line('cpu', 'x'), line('gpu', 'y'), line('ram', '8 GB'), line('storage', '2 GB')], recommended: [] }], pc };
  const tb = load(r).sysReqTable(r, 'g');
  assert.deepEqual(tb.cols.map((c) => c.label), ['Minimum', 'Your PC']);
  assert.deepEqual(tb.rows.map((x) => x.cells[1]), ['Intel Core i7-12700K', 'NVIDIA GeForce RTX 3070', '16 GB', '']);
});

test('no Your PC column when the launcher knows nothing about this PC', () => {
  const r = { systems: [{ os: '', minimum: [line('ram', '8 GB')], recommended: [] }], pc: { cpu: '', gpu: '' } };
  const tb = load(r).sysReqTable(r, 'g');
  assert.equal(tb.cols.some((c) => c.you), false);
});

test('the first system is shown until the player picks another tab', () => {
  const r = { systems: [{ os: 'windows', minimum: [line('ram', '8 GB')], recommended: [] }, { os: 'macos', minimum: [line('ram', '16 GB')], recommended: [] }], pc: {} };
  assert.equal(load(r).sysReqTable(r, 'g').sys.os, 'windows');
  assert.equal(load(r, 'macos').sysReqTable(r, 'g').sys.os, 'macos');
});

test('one tab per system only when the systems differ', () => {
  const one = { systems: [{ os: '', minimum: [line('ram', '8 GB')], recommended: [] }], pc: {} };
  const two = { systems: [{ os: 'windows', minimum: [line('ram', '8 GB')], recommended: [] }, { os: 'macos', minimum: [line('ram', '16 GB')], recommended: [] }], pc: {} };
  assert.doesNotMatch(load(one).sysReqCard({ id: 'g' }), /sr-tabs/);
  assert.equal(load(two).sysReqCard({ id: 'g' }).match(/data-act="sysreq-os"/g).length, 2);
});

test("the developer's text is shown as text, never as HTML", () => {
  const r = { systems: [{ os: '', minimum: [line('<b>gpu</b>', '<img src=x onerror=alert(1)>')], recommended: [] }], notes: '<i>tested</i>', pc: {} };
  const html = load(r).sysReqCard({ id: 'g' });
  assert.doesNotMatch(html, /<img|<b>gpu|<i>tested/);
  assert.match(html, /&lt;img src=x/);
});

test('notes go under the table', () => {
  const r = { systems: [{ os: '', minimum: [line('ram', '8 GB')], recommended: [] }], notes: 'Tested on a Steam Deck.', pc: {} };
  assert.match(load(r).sysReqCard({ id: 'g' }), /<p class="sr-notes" dir="auto">Tested on a Steam Deck.<\/p><\/div>$/);
});

test('Big Picture shows the same table', () => {
  assert.match(tv, /sysReqTable\(/);
  assert.match(tv, /sysReqGrid\(/);
});
