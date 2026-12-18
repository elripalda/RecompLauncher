const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), tv = read('tv.js'), appCss = read('app.css'), tvCss = read('tv.css');

// The System requirements card out of app.js, with the core's answer (system_requirements) given
// as already read. Other calls (install_room) are counted and answered with `room`. `also` stands in
// for alsoNeedsRows (tested in system-needs.test.cjs), and `cover` keeps what the card passed it.
function load(answer, room = null, also = []) {
  const start = app.indexOf('S.sysreq = {};');
  const end = app.indexOf('const parseSize');
  assert.ok(start >= 0 && end > start);
  const S = { library: {}, view: 'game', arg: 'g' };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const tf = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);
  const fmtB = (b) => `${Math.round(b / 1073741824)} GB`;
  const calls = [];
  const invoke = (cmd) => { calls.push(cmd); return Promise.resolve(room); };
  const seen = {};
  const alsoNeedsRows = (a, cover) => { seen.cover = cover; return also; };
  const okMark = (v) => `<i class="mark" data-v="${v}"></i>`;
  const fns = new Function('S', 'N_', 't', 'tf', 'esc', 'fmtB', 'osIcon', 'OS_NAME', 'invoke', 'refreshGame', 'alsoNeedsRows', 'okMark',
    `${app.slice(start, end)} return { sysReqCard, sysReqTable, sysReqCover };`);
  const out = fns(S, (s) => s, (s) => s, tf, esc, fmtB, () => '', { windows: 'Windows', linux: 'Linux', macos: 'macOS' },
    invoke, () => {}, alsoNeedsRows, okMark);
  S.sysreq['g@'] = answer;
  return Object.assign(out, { S, calls, seen });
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
  assert.deepEqual(tb.rows.map((x) => x.label), ['Operating system', 'Memory', 'vram']);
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

const vcRow = { k: 'Visual C++ runtime', v: false, d: 'Almost every Windows recomp needs it', fix: '<button type="button" class="btn sm main" data-act="vcredist">Get it</button>' };

test('a game that declares nothing but needs the Visual C++ runtime still has the card, with only the list', () => {
  const html = load(null, null, [vcRow]).sysReqCard({ id: 'g' });
  assert.match(html, /<h4>Also needs<\/h4>/);
  assert.doesNotMatch(html, /sr-grid|sr-os/);
});

test('an Also needs row keeps its state and its button', () => {
  const html = load(null, null, [vcRow]).sysReqCard({ id: 'g' });
  assert.match(html, /<b>Visual C\+\+ runtime<\/b><span>Almost every Windows recomp needs it<\/span><\/div><div class="acts"><button[^>]*data-act="vcredist">Get it<\/button><\/div>/);
});

test('a row that is fine gets its tick, with no button', () => {
  const html = load(null, null, [{ k: 'Graphics (Vulkan)', v: true, d: 'Your graphics driver has it', fix: '' }]).sysReqCard({ id: 'g' });
  assert.match(html, /<div class="acts"><i class="mark" data-v="true"><\/i><\/div>/);
});

test('the list goes under the table and the notes', () => {
  const r = { systems: [shared([line('ram', '8 GB')])], yours: '', notes: 'Note.', pc: {} };
  const html = load(r, null, [vcRow]).sysReqCard({ id: 'g' });
  assert.ok(html.indexOf('sr-grid') < html.indexOf('sr-notes'));
  assert.ok(html.indexOf('sr-notes') < html.indexOf('sr-also'));
});

test('the list is told what the table already shows', () => {
  const r = { systems: [shared([line('os', 'Windows 10'), line('gpu', 'Vulkan 1.3 card')])], yours: '', pc: {} };
  const card = load(r);
  card.sysReqCard({ id: 'g' });
  assert.deepEqual({ ...card.seen.cover }, { os: true, gpu: 'Vulkan 1.3 card' });
});

test('with no table the list is told nothing is covered', () => {
  const card = load(null, null, [vcRow]);
  card.sysReqCard({ id: 'g' });
  assert.deepEqual({ ...card.seen.cover }, {});
});

test('Big Picture lists the same rows under its table', () => {
  assert.match(tv, /alsoNeedsRows\(a, sysReqCover\(tb\)\)/);
  assert.match(tv, /<div class="tv-sr-also"><h4>/);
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
