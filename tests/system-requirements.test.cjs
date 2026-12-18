const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js'), appCss = read('app.css'), tvCss = read('tv.css');
const fnOf = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const constOf = (name) => app.match(new RegExp(`^const ${name} = [^]*?;$`, 'm'))[0];

// The System requirements card out of app.js, with the core's answer (system_requirements) given
// as already read. Other calls (install_room) are counted and answered with `room`. The pills' words
// (pillName, tested in system-needs.test.cjs) come along.
// `answer` is what the core gives for a call: by default `room` for every call.
function load(answer, room = null, reply = () => Promise.resolve(room)) {
  const start = app.indexOf('S.sysreq = {};');
  const end = app.indexOf('const parseSize');
  assert.ok(start >= 0 && end > start);
  const S = { library: {}, settings: {}, view: 'game', arg: 'g' };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const tf = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);
  // Like the launcher's: nothing for zero.
  const fmtB = (b) => (b ? `${Math.round(b / 1073741824)} GB` : '');
  const calls = [], catalog = {};
  const invoke = (cmd) => { calls.push(cmd); return reply(cmd); };
  const names = [constOf('GRAPHICS_NAMES'), constOf('WINDOWS_RELEASES'), fnOf('windowsName'), fnOf('graphicsName'), fnOf('pillName')].join('\n');
  const fns = new Function('S', 'N_', 't', 'tf', 'esc', 'fmtB', 'SIZE_UNITS', 'fmtNum', 'byId', 'osIcon', 'OS_NAME', 'invoke', 'refreshGame',
    `${names}\n${app.slice(start, end)} return { sysReqCard, sysReqTable, sysReqGrid, sysReqOf, sysRoomOf, sysRoomText };`);
  const out = fns(S, (s) => s, (s) => s, tf, esc, fmtB, ['{n} B'], String, (id) => catalog[id] || null, () => '', { windows: 'Windows', linux: 'Linux', macos: 'macOS' },
    invoke, () => {});
  if (answer !== undefined) S.sysreq['g@@@@'] = answer;
  return Object.assign(out, { S, calls, catalog });
}
const line = (key, text) => ({ key, text });
const pc = { os: 'Windows 11 Pro 23H2', cpu: 'Intel Core i7-12700K', gpu: 'NVIDIA GeForce RTX 3070', ram_gb: 16 };
const GB = 1073741824;
const settle = () => new Promise((done) => setImmediate(done));
const shared = (minimum, recommended = []) => ({ os: '', minimum, recommended });

test('a game that gives no requirements has no card', () => {
  assert.equal(load(null).sysReqCard({ id: 'g' }), '');
});

test("our keys get our labels and a key of the project's own keeps its name, after ours", () => {
  const r = { systems: [shared([line('vram', '2 GB'), line('ram', '8 GB'), line('os', 'Windows 10')])], yours: '', pc: {} };
  const tb = load(r).sysReqTable(r);
  assert.deepEqual(tb.rows.map((x) => x.label), ['Operating System', 'Memory', 'vram']);
});

test('a column only for the levels the game gives', () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', pc: {} };
  const tb = load(r).sysReqTable(r);
  assert.deepEqual(tb.cols.map((c) => c.label), ['Minimum']);
});

test('Your PC shows the system, processor, graphics card, memory and free space', () => {
  const r = { systems: [shared([line('os', 'Windows 10'), line('cpu', 'x'), line('gpu', 'y'), line('ram', '8 GB'), line('storage', '2 GB')])], yours: '', pc };
  const tb = load(r).sysReqTable(r, { free: 412 * GB, drive: 'D:' });
  assert.deepEqual(tb.cols.map((c) => c.label), ['Minimum', 'Your PC']);
  assert.deepEqual(tb.rows.map((x) => x.cells[1]), ['Windows 11 Pro 23H2', 'Intel Core i7-12700K', 'NVIDIA GeForce RTX 3070', '16 GB', '412 GB free on D:']);
});

test('a Your PC value the launcher does not know stays empty, with no dash', () => {
  const r = { systems: [shared([line('cpu', 'x'), line('vram', '2 GB')])], yours: '', pc };
  const html = load(r).sysReqCard({ id: 'g' });
  // The vram row: the developer gave it, the launcher has nothing beside it.
  assert.match(html, /vram<\/span><span class="sr-v end" dir="auto" title="2 GB"><span>2 GB<\/span><\/span><span class="sr-v you end" dir="auto"><span><\/span><\/span>/);
  assert.doesNotMatch(html, /sr-none/);
});

test('a cell the developer left empty gets a dash saying so', () => {
  const r = { systems: [shared([line('ram', '8 GB')], [line('cpu', 'Ryzen 5')])], yours: '', pc: {} };
  const html = load(r).sysReqCard({ id: 'g' });
  const dashes = html.match(/class="sr-v sr-none[^"]*" title="Not stated by the developer"><span>—<\/span>/g);
  // No processor in Minimum, no memory in Recommended.
  assert.equal(dashes.length, 2);
  assert.doesNotMatch(html, /Same as minimum/i);
});

test('the free space is asked for each time the card is drawn', async () => {
  const r = { systems: [shared([line('storage', '12 GB')])], yours: '', pc };
  const card = load(r, { free: 412 * GB, drive: 'D:' });
  card.sysReqCard({ id: 'g' });
  await settle();
  assert.match(card.sysReqCard({ id: 'g' }), /412 GB free on D:/);
  await settle();
  card.sysReqCard({ id: 'g' });
  assert.equal(card.calls.filter((c) => c === 'install_room').length, 3);
});

test('a drive with nothing known about it shows no free space', () => {
  const r = { systems: [shared([line('storage', '12 GB')])], yours: '', pc: {} };
  const tb = load(r).sysReqTable(r, { free: 0, drive: '' });
  assert.equal(tb.cols.some((c) => c.you), false);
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

// The core's pills (sysneeds::Pill), as LAS on an old PC gives them.
const pill = (row, what, version, have, level = 'minimum') => ({ row, level, what, version, have });
const lasOld = {
  systems: [shared([line('os', 'Windows 10 or 11'), line('cpu', 'Haswell or newer'), line('gpu', 'GTX 900')])], yours: '', pc,
  pills: [pill('os', 'windows', '10.0.19041', false), pill('gpu', 'vulkan', '1.3', true), pill('gpu', 'd3d12', '12_0', null), pill('cpu', 'avx2', '', false)],
};

test('a pill goes under its row\'s text in the Minimum column, unmarked', () => {
  const html = load(lasOld).sysReqCard({ id: 'g' });
  assert.match(html, /title="Haswell or newer"><span>Haswell or newer<\/span><span class="sr-pills"><span class="sr-pill" dir="auto">AVX2<\/span><\/span><\/span>/);
});

test('under Your PC a pill this PC has gets a tick', () => {
  const html = load(lasOld).sysReqCard({ id: 'g' });
  assert.match(html, /<span class="sr-pill ok" dir="auto" title="Yes"><svg[^>]*aria-label="Yes">[^]*?<\/svg>Vulkan 1\.3<\/span>/);
});

test('under Your PC a pill this PC lacks gets a cross, said as Missing', () => {
  const html = load(lasOld).sysReqCard({ id: 'g' });
  assert.match(html, /<span class="sr-pill no" dir="auto" title="Missing"><svg[^>]*aria-label="Missing">[^]*?<\/svg>AVX2<\/span>/);
  assert.match(html, /<span class="sr-pill no"[^>]*><svg[^>]*>[^]*?<\/svg>Windows 10 2004<\/span>/);
});

test('under Your PC a pill the launcher cannot tell is grey, with no mark', () => {
  const html = load(lasOld).sysReqCard({ id: 'g' });
  assert.match(html, /<span class="sr-pill unk" dir="auto" title="Not sure">Direct3D 12<\/span>/);
});

test('pills alone give the table their rows and the Minimum column', () => {
  const r = { systems: [], yours: '', pc: {}, pills: [pill('os', 'windows', '10', true), pill('gpu', 'd3d11', '11_0', null)] };
  const tb = load(r).sysReqTable(r);
  assert.deepEqual(tb.rows.map((x) => x.label), ['Operating System', 'Graphics Card']);
  assert.deepEqual(tb.cols.map((c) => c.label), ['Minimum', 'Your PC']);
});

test('a row with only a pill gets no dash', () => {
  const r = { systems: [], yours: '', pc: {}, pills: [pill('gpu', 'd3d11', '11_0', null)] };
  const html = load(r).sysReqCard({ id: 'g' });
  assert.doesNotMatch(html, /sr-none/);
  assert.match(html, /<span class="sr-pill" dir="auto">Direct3D 11<\/span>/);
});

test('a recommended pill goes in the Recommended column, and Your PC shows it once', () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', pc: {}, pills: [pill('cpu', 'avx2', '', true, 'recommended'), pill('cpu', 'avx2', '', true)] };
  const tb = load(r).sysReqTable(r);
  const cpu = tb.rows.find((x) => x.label === 'Processor');
  assert.deepEqual(cpu.pills.map((list) => list.length), [1, 1, 1]);
  assert.deepEqual(tb.cols.map((c) => c.label), ['Minimum', 'Recommended', 'Your PC']);
});

test('Big Picture shows the same pills, and no list under its table', () => {
  assert.match(tv, /sysReqGrid\(tb, 'tv'\)/);
  assert.match(tvCss, /\.sr-grid\.tv \.sr-pill\.no\{/);
  assert.doesNotMatch(tv, /tv-sr-also/);
});

test('a pill\'s marks use the theme\'s colours, light and dark alike', () => {
  assert.match(appCss, /\.sr-pill\.ok\{color:var\(--ok/);
  assert.match(appCss, /\.sr-pill\.no\{color:var\(--bad\)/);
});

test('Big Picture shows the same table', () => {
  // The same grid, so the same dashes; the same free-space read on each draw.
  assert.match(tv, /sysReqTable\(r, sysRoomOf\(a\.id, redraw\)\)/);
  assert.match(tv, /sysReqGrid\(/);
  assert.match(tvCss, /\.sr-grid\.tv \.sr-v\.sr-none\{/);
});

test("Your PC is tinted with the theme's accent, not a fixed colour", () => {
  assert.match(appCss, /\.sr-grid>\.you\{background:color-mix\(in srgb,var\(--cyan\)/);
  assert.match(appCss, /\.sr-h\.you\{color:var\(--cyan\)/);
  assert.match(tvCss, /\.sr-grid\.tv>\.you\{background:color-mix\(in srgb,var\(--acc/);
  assert.doesNotMatch(appCss + tvCss, /body\.light[^{]*\.sr-/);
});

test('a full drive shows no free space, not nothing', () => {
  assert.equal(load(null).sysRoomText({ free: 0, drive: 'D:' }), '0 B free on D:');
});

test("a developer's own key named like a built-in one keeps its name", () => {
  const r = { systems: [shared([line('constructor', 'A good one')])], yours: '', pc: { os: 'Windows 11' } };
  const tb = load(r).sysReqTable(r);
  assert.equal(tb.rows[0].label, 'constructor');
  assert.deepEqual(tb.rows[0].cells, ['A good one', '']);
});

test('everyone waiting on the requirements is drawn again when they come', async () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', pc: {} };
  const card = load(undefined, null, () => Promise.resolve(r));
  let desktop = 0, bigPicture = 0;
  card.sysReqOf('g', () => desktop++);
  card.sysReqOf('g', () => bigPicture++);
  await settle();
  assert.deepEqual([desktop, bigPicture], [1, 1]);
  assert.equal(card.calls.filter((c) => c === 'system_requirements').length, 1);
});

test('a read that failed is asked for again', async () => {
  const card = load(undefined, null, () => Promise.reject(new Error('busy')));
  card.sysReqOf('g', () => {});
  await settle();
  card.sysReqOf('g', () => {});
  assert.equal(card.calls.filter((c) => c === 'system_requirements').length, 2);
});

test('the requirements are read again when Change Build swaps Linux for Windows at the same release', () => {
  const card = load(undefined, null, () => new Promise(() => {}));
  card.S.library.g = { tag: 'v1', asset: 'game-linux.zip', proton: false };
  card.sysReqOf('g', () => {});
  card.S.library.g = { tag: 'v1', asset: 'game-windows.zip', proton: true };
  card.sysReqOf('g', () => {});
  assert.equal(card.calls.filter((c) => c === 'system_requirements').length, 2);
});

// Big Picture's block, run from tv.js with the desktop's table and grid.
function tvBlock(r) {
  const body = tv.match(/^ {2}function tvSysReq\(a\) \{[^]*?^ {2}\}/m)[0];
  const card = load(r);
  const TV = { on: true, view: 'game', arg: 'g' };
  const make = new Function('TV', 'draw', 'sysReqOf', 'sysReqTable', 'sysRoomOf', 'sysReqGrid', 'esc', 't', 'OS_NAME', `${body}\nreturn tvSysReq;`);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return make(TV, () => {}, card.sysReqOf, card.sysReqTable, () => null, card.sysReqGrid, esc, (s) => s, { windows: 'Windows' })({ id: 'g' });
}

test('Big Picture shows nothing for a game that gives nothing', () => {
  assert.equal(tvBlock(null), '');
});

test('Big Picture shows the lines and a pill in its table', () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', pc: {}, pills: [pill('cpu', 'avx2', '', false)] };
  const html = tvBlock(r);
  assert.match(html, /class="sr-grid tv/);
  assert.match(html, /8 GB/);
  assert.match(html, /AVX2/);
});

test("Big Picture's notes are a stop of their own, apart from the table", () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', pc: {}, notes: 'Beta minimums.' };
  const html = tvBlock(r);
  assert.equal((html.match(/data-f/g) || []).length, 2);
  assert.match(html, /data-key="g-sysreq-notes"><p class="tv-sr-notes" dir="auto">Beta minimums\.<\/p>/);
});

test('Big Picture shows notes alone when there is no table', () => {
  const html = tvBlock({ systems: [], yours: '', pc: {}, notes: 'Beta minimums.' });
  assert.doesNotMatch(html, /sr-grid/);
  assert.match(html, /Beta minimums\./);
});

test("Big Picture doesn't cut the text: it has no pointer for the tooltip", () => {
  assert.match(tvCss, /\.sr-grid\.tv \.sr-v>span\{display:block;-webkit-line-clamp:unset/);
});

test('before install, the requirements are read again when only the Linux build gets a new release', () => {
  const card = load(undefined, null, () => new Promise(() => {}));
  card.catalog.g = { tag: 'v1', linux_tag: 'v1-linux' };
  card.sysReqOf('g', () => {});
  card.catalog.g = { tag: 'v1', linux_tag: 'v2-linux' };
  card.sysReqOf('g', () => {});
  assert.equal(card.calls.filter((c) => c === 'system_requirements').length, 2);
});
