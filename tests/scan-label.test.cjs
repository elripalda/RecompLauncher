// The label for how the store checked a file: about the exact file the player has or is about to
// get, as the core answers for it (scans.rs), and drawn by one function on every screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { scanCode } = require('./scan-context.cjs');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js'), phone = read('phone.js');
const REPORT = 'https://www.virustotal.com/gui/file/ba0b';

// The window with one game in its Library; `answer` is what the core says about a file asked for.
function page(answer = () => null, library = {}) {
  const asked = [];
  const c = vm.createContext({
    S: { library, updates: {} }, updateOf: (id) => c.S.updates[id], asked, t: (s) => s, esc: String, CSS: { escape: String }, window: {},
    document: { body: { classList: { contains: () => false } }, querySelectorAll: () => [] },
    storeTag: (a) => a.tag || '', byId: (id) => ({ id, tag: 'v1.7.0' }),
    invoke: async (cmd, args) => { asked.push(args); return answer(args); },
  });
  vm.runInContext(scanCode, c);
  c.run = (code) => vm.runInContext(code, c);
  // The label once the core has answered.
  c.label = async (h) => { c.h = h; c.run('scanPill(h)'); await new Promise(setImmediate); return c.run('scanPill(h)'); };
  return c;
}

test('the scanned file is Safe and opens its own report', async () => {
  const html = await page(() => ({ check: 'ok', link: REPORT })).label({ id: 'g', tag: 'v1', file: 'g.zip', sha256: 'aa' });
  assert.match(html, /^<button[^>]*class="scan-pill ok"[^>]*data-act="scan-report" data-url="https:\/\/www\.virustotal\.com\/gui\/file\/ba0b"/);
  assert.match(html, /<\/i>Safe<\/button>$/);
});

test('a file the store never scanned says so, with no report and no warning', async () => {
  const html = await page(() => ({ check: 'none', link: '' })).label({ id: 'g', tag: 'v1', file: 'other.zip', sha256: 'bb' });
  assert.match(html, /class="scan-pill none"/);
  assert.match(html, /Not Scanned/);
  assert.doesNotMatch(html, /Safe|scan-report|Warning/);
});

test('a bad file has a Virus Warning, which opens its report', async () => {
  const html = await page(() => ({ check: 'bad', link: REPORT })).label({ id: 'g', tag: 'v1', file: 'g.zip', sha256: 'aa' });
  assert.match(html, /^<button[^>]*class="scan-pill bad"[^>]*data-act="scan-report"[^]*Virus Warning/);
});

test('a file with something minor in it has a Minor Warning, which opens its report', async () => {
  const html = await page(() => ({ check: 'minor', link: REPORT })).label({ id: 'g', tag: 'v1', file: 'g.zip', sha256: 'aa' });
  assert.match(html, /^<button[^>]*class="scan-pill warn"[^>]*data-act="scan-report"[^]*Minor Warning/);
});

test('each label has a tip of its own', async () => {
  const tip = async (check) => (await page(() => ({ check, link: '' })).label({ id: 'g', tag: 'v1', file: 'g.zip' })).match(/title="([^"]*)"/)[1];
  assert.equal(await tip('ok'), 'The store scanned this file for viruses and cleared it.');
  assert.equal(await tip('wait'), 'The store hasn\'t finished checking this file yet.');
  assert.equal(await tip('minor'), 'One or two virus scanners found something in this file. That\'s often a false alarm.');
  assert.equal(await tip('bad'), 'The virus scan found something in this file.');
  assert.equal(await tip('none'), 'The store hasn\'t scanned this file. That doesn\'t mean anything is wrong with it.');
});

test('a file still being checked is Checking', async () => {
  assert.match(await page(() => ({ check: 'wait', link: '' })).label({ id: 'g', tag: 'v1', file: 'g.zip' }), /scan-pill wait.*Checking/);
});

test('with nobody to ask there is no label, and never a Safe one', async () => {
  const html = await page(() => { throw new Error('offline'); }).label({ id: 'g', tag: 'v1', file: 'g.zip' });
  assert.equal(html.replace(/ data-scan="[^"]*"/, ''), '<span></span>');
});

// The label after SCAN_AGAIN has passed, when it's asked about once more.
async function labelLater(c, h) {
  await c.label(h);
  c.run('scanAsk.clear()');
  return c.label(h);
}

test('a game the store took down loses its Safe', async () => {
  const answers = [{ check: 'ok', link: '' }, null];
  const html = await labelLater(page(() => answers.shift()), { id: 'g', tag: 'v1', file: 'g.zip' });
  assert.doesNotMatch(html, /scan-pill/);
});

test('a label stays when it can\'t be asked about again', async () => {
  const answers = [() => ({ check: 'ok', link: '' }), () => { throw new Error('offline'); }];
  const html = await labelLater(page(() => answers.shift()()), { id: 'g', tag: 'v1', file: 'g.zip' });
  assert.match(html, /Safe/);
});

test('only an answer that can change any moment is asked for past the core\'s kept one', async () => {
  const forced = async (check) => {
    const c = page(() => ({ check, link: '' }));
    await labelLater(c, { id: 'g', tag: 'v1', file: 'g.zip' });
    return c.asked.map((a) => a.force);
  };
  assert.deepEqual(await forced('wait'), [false, true]);
  assert.deepEqual(await forced('minor'), [false, true]);
  assert.deepEqual(await forced('ok'), [false, false]);
});

test('an update\'s scanned file is a Safe Update', async () => {
  const c = page(() => ({ check: 'ok', link: '' }));
  assert.match(await c.label(c.run("nextFile('g', 'v2', { update: true })")), /Safe Update/);
});

test('the update of one game of a pack is asked about as the pack, from the build the pack has', async () => {
  const c = page(() => ({ check: 'ok', link: '' }), { p: { id: 'p', tag: 'v1', asset: 'p-linux.zip' } });
  c.S.subs = { 'p--one': { rid: 'p' } };
  assert.match(await c.label(c.run("nextFile('p--one', 'v2', { update: true })")), /Safe Update/);
  assert.equal(c.asked[0].id, 'p');
  assert.equal(c.run("nextFile('p--one', 'v2').had"), 'p-linux.zip');
});

test('an installed game of a pack asks about the file as its pack\'s', async () => {
  const c = page(() => ({ check: 'ok', link: '' }), { 'p--one': { id: 'p--one', tag: 'v1', asset: 'p.zip', sha256: 'aa' } });
  c.S.subs = { 'p--one': { rid: 'p', game: { id: 'one' } } };
  assert.match(await c.label(c.run("haveFile(S.library['p--one'])")), /Safe/);
  assert.equal(c.asked[0].id, 'p');
});

test('a game from the player\'s own file never takes its program\'s label', async () => {
  const c = page((a) => (a.id === 'p' ? { check: 'ok', link: '' } : null), { 'p--mine': { id: 'p--mine', tag: 'v1', asset: 'p.zip' } });
  c.S.subs = { 'p--mine': { rid: 'p', game: { id: 'mine', file: 'C:/mine.z64' } } };
  assert.doesNotMatch(await c.label(c.run("haveFile(S.library['p--mine'])")), /scan-pill/);
});

test('inside a row that is pressed as a whole the label is no button', async () => {
  assert.match(await page(() => ({ check: 'ok', link: REPORT })).label({ id: 'g', tag: 'v1', file: 'g.zip', plain: true }), /^<span class="scan-pill ok"/);
});

test('an installed game asks about the file it has, by name and SHA-256', async () => {
  const c = page(() => ({ check: 'ok', link: '' }), { g: { id: 'g', tag: 'v1', asset: 'g.zip', sha256: 'aa' } });
  await c.label(c.run('haveFile(S.library.g)'));
  assert.deepEqual({ ...c.asked[0] }, { id: 'g', tag: 'v1', file: 'g.zip', sha256: 'aa', next: false, force: false });
});

test('another build of the same release is asked about anew, never the last one\'s Safe', async () => {
  const c = page((a) => ({ check: a.sha256 === 'aa' ? 'ok' : 'none', link: '' }), { g: { id: 'g', tag: 'v1', asset: 'g.zip', sha256: 'aa' } });
  assert.match(await c.label(c.run('haveFile(S.library.g)')), /Safe/);
  Object.assign(c.S.library.g, { asset: 'g-jp.zip', sha256: 'bb' });
  assert.doesNotMatch(c.run('scanPill(haveFile(S.library.g))'), /Safe/);
  assert.match(await c.label(c.run('haveFile(S.library.g)')), /Not Scanned/);
});

test('a finished download is about the file its record names', () => {
  const c = page(undefined, { g: { id: 'g', tag: 'v1', asset: 'now.zip', sha256: 'bb' } });
  assert.equal(c.run("wasFile({ id: 'g', tag: 'v1', file: 'then.zip', sha256: 'aa' }).file"), 'then.zip');
});

test('a record from before the file was kept uses the file the game still has from that release', () => {
  const c = page(undefined, { g: { id: 'g', tag: 'v1', asset: 'g.zip', sha256: 'aa' } });
  c.S.dlHist = [{ id: 'g', tag: 'v1' }];
  assert.equal(c.run('wasFile(S.dlHist[0]).sha256'), 'aa');
});

test('an older download of the same release is not taken for the build the game has now', () => {
  const c = page(undefined, { g: { id: 'g', tag: 'v1', asset: 'g.zip', sha256: 'aa' } });
  c.S.dlHist = [{ id: 'g', tag: 'v1', file: 'g.zip', sha256: 'aa' }, { id: 'g', tag: 'v1' }];
  assert.equal(c.run('wasFile(S.dlHist[1]).sha256'), undefined);
});

test('a record from before with no such game asks with no file, which the core answers Not Scanned', async () => {
  const c = page((a) => ({ check: a.file ? 'ok' : 'none', link: '' }), { g: { id: 'g', tag: 'v2', asset: 'g.zip', sha256: 'aa' } });
  assert.match(await c.label(c.run("wasFile({ id: 'g', tag: 'v1' })")), /Not Scanned/);
});

// ---- the question that asks for the Linux build or the Windows one ----
const builds = { linux: 'reincomp-1.7.0-linux.tar.gz', windows: 'reincomp-1.7.0-windows.zip' };
const onlyWindows = (a) => ({ check: a.file === builds.windows ? 'ok' : 'none', link: REPORT });

test('the build question labels each build by its own file', async () => {
  const c = page(onlyWindows);
  const labels = () => [builds.linux, builds.windows].map((f) => { c.file = f; return c.run("buildPill('reincomp', null, file)"); });
  labels();
  await new Promise(setImmediate);
  const [linux, windows] = labels();
  assert.match(linux, /Not Scanned/);
  assert.match(windows, /^<span class="scan-pill ok".*Safe/);
  assert.deepEqual(c.asked.map((a) => [a.tag, a.next]), [['v1.7.0', true], ['v1.7.0', true]]);
});

test('Change Build labels the builds of the release that is installed', () => {
  const c = page(onlyWindows);
  c.run("buildPill('reincomp', 'v1.6.0', 'a.zip')");
  assert.equal(c.asked[0].tag, 'v1.6.0');
});

test('the desktop\'s question shows each build\'s label', () => {
  const c = page();
  Object.assign(c, { S: { library: {} }, tf: (s) => s, buildPill: (id, tag, file) => `[label ${file}]`, modal: (html) => { c.html = html; } });
  vm.runInContext(app.match(/^function pickBuild\([^]*?^}/m)[0], c);
  c.pickBuild('reincomp', builds);
  for (const f of [builds.linux, builds.windows]) assert.ok(c.html.includes(`[label ${f}]</button>`));
});

test('Big Picture\'s question shows each build\'s label', () => {
  const c = page();
  Object.assign(c, { TV: { on: true }, sheet: (title, items) => { c.items = items; } });
  vm.runInContext(tv.match(/^ {2}window\.tvPickBuild = [^]*?^ {2}};/m)[0], c);
  c.window.tvPickBuild('', '', [{ system: 'linux', pill: '[linux]' }, { system: 'windows', pill: '[windows]' }], () => {});
  assert.deepEqual([...c.items].slice(0, 2).map((x) => x.pill), ['[linux]', '[windows]']);
});

// ---- the phone ----
function phoneLabel(a, library = {}, updates = {}, installed = false) {
  const c = page(undefined, library);
  c.S.updates = updates;
  c.scanPill = (h) => h;
  vm.runInContext(phone.match(/^ {2}function scanOf\([^]*?^ {2}}/m)[0], c);
  return c.scanOf(a, installed);
}

test('the phone labels the file a game has, else the one Install gets', () => {
  const g = { id: 'g', tag: 'v1', asset: 'g.apk', sha256: 'aa' };
  assert.equal(phoneLabel({ id: 'g', tag: 'v1' }, { g }).sha256, 'aa');
  assert.equal(phoneLabel({ id: 'g', tag: 'v1' }).next, true);
});

test('the phone labels an update by the file the update gets', () => {
  const got = phoneLabel({ id: 'g', tag: 'v2' }, { g: { id: 'g', tag: 'v1', asset: 'g.apk' } }, { g: 'v2' });
  assert.deepEqual([got.tag, got.next, got.update, got.plain], ['v2', true, true, true]);
});

test('the phone\'s game page labels the file the game has, with an update ready too', () => {
  const got = phoneLabel({ id: 'g', tag: 'v2' }, { g: { id: 'g', tag: 'v1', asset: 'g.apk' } }, { g: 'v2' }, true);
  assert.deepEqual([got.tag, got.file, got.next], ['v1', 'g.apk', undefined]);
});

test('a local build has no label', () => {
  assert.equal(phoneLabel({ id: 'g' }, { g: { id: 'g', tag: 'own', local: true } }), '');
});

test('Big Picture says how the store checked the file of a game that isn\'t installed', () => {
  const c = vm.createContext({
    window: { verText: String }, t: (s) => s, esc: String, date: () => '', fmtN: String, playersText: () => '',
    storeVersion: (a) => a.version, starsLabel: () => 'Stars', starsText: () => '',
  });
  vm.runInContext(tv.match(/^  function storeFacts\([\s\S]*?^  \}$/m)[0], c);
  const rows = (label) => JSON.parse(JSON.stringify(c.storeFacts({ version: '1.7.0', downloads: 10 }, label)));
  assert.deepEqual(rows('<b>Not Scanned</b>'), [['Version', '1.7.0'], ['Safety', '<b>Not Scanned</b>'], ['Downloads', '10']]);
  assert.deepEqual(rows(''), [['Version', '1.7.0'], ['Downloads', '10']]);
});
