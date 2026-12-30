// Big Picture's file browser: a long folder is shown to its end, and an archive is unpacked on the
// spot, as in the desktop's.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), tv = read('tv.js');
const tvFn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const appLine = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const code = [
  ...['FB_ARCHIVE', 'fbArchive', 'fbAccepts'].map(appLine), app.match(/^function fbTakes\([^]*?^}/m)[0],
  tv.match(/^  const TB_ROWS = .*$/m)[0], ...['tbGo', 'tbDraw', 'tbMore', 'tbExtract', 'tbPaste', 'tbAgain', 'tbMenuClose'].map(tvFn),
].join('\n');

const file = (name) => ({ name, path: `/games/${name}`, dir: false, size: 5, kind: 'file' });
const DISC = { filters: [{ extensions: ['iso'] }] };

// The browser opened on /games. `folders`: what fs_list answers for each folder.
async function browser(folders, opts = DISC, unpack = async () => '/games/Hopper') {
  const el = { innerHTML: '' }, picked = [], said = [];
  const c = vm.createContext({
    TB: { el, opts, places: { games: [], quick: [], drives: [], library: [] }, path: '', list: null, games: {}, rows: 400, n: 0, menu: null, busy: '' },
    TV: {}, focusedKey: '',
    $: (sel) => { const m = String(sel).match(/^\[data-key="(.*)"\]$/); return m && el.innerHTML.includes(`data-key="${m[1]}"`) ? { dataset: { key: m[1] } } : null; },
    $$: () => [], CSS: { escape: String }, esc: String, t: String, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    svg: () => '', fmtB: (n) => `${n} B`, hints: () => '', fbPins: () => [], fbProgramBundle: () => false, sfx() {},
    focus: (x) => { c.focusedKey = x.dataset.key; }, focused: () => ({ dataset: { key: c.focusedKey } }), railFor() {}, requestAnimationFrame() {},
    tbPick: (p) => picked.push(p), toast: (s) => said.push(s), fail: (e) => said.push(e.message),
    invoke: (cmd, a) => (cmd === 'fs_list' ? Promise.resolve(folders[a.path]).then((v) => ({ path: a.path, parent: '/', entries: [], ...v })) : unpack(a.path || a.from, c)),
  });
  vm.runInContext(code, c);
  await c.tbGo('/games');
  const press = (key) => c.TV.sheet.items[Number(el.innerHTML.match(new RegExp(`data-key="${key}" data-sheet="(\\d+)"`))[1])].run();
  const rows = () => [...el.innerHTML.matchAll(/data-key="tb:e:([^"]*)"/g)].map((m) => m[1]);
  return { c, el, picked, said, press, rows };
}
const many = (n) => Array.from({ length: n }, (_, i) => file(`${i}.iso`));

test('a folder with more than 400 files says so, and shows the rest', async () => {
  const b = await browser({ '/games': { entries: many(450) } });
  assert.equal(b.rows().length, 400);
  assert.match(b.el.innerHTML, /Show More<small>400 of 450</);
  b.press('tb:more');
  assert.equal(b.rows().length, 450);
  assert.equal(b.c.focusedKey, 'tb:e:/games/400.iso');
  assert.doesNotMatch(b.el.innerHTML, /tb:more/);
});

test('up from a folder far down the list goes back to it', async () => {
  const entries = many(899).concat({ name: 'Last', path: '/games/Last', dir: true, kind: 'folder' });
  const b = await browser({ '/games': { entries }, '/games/Last': { parent: '/games' } });
  await b.c.tbGo('/games/Last');
  await b.c.tbGo('/games');
  assert.equal(b.c.focusedKey, 'tb:e:/games/Last');
});

test('a folder longer than the core lists says that at its end', async () => {
  const b = await browser({ '/games': { entries: many(3), more: true } });
  assert.match(b.el.innerHTML, /Only the first 2,000 items are shown\./);
});

test('it says that too when none of them can be picked', async () => {
  const b = await browser({ '/games': { entries: [file('notes.txt')], more: true } });
  assert.match(b.el.innerHTML, /Nothing you can pick in here\./);
  assert.match(b.el.innerHTML, /Only the first 2,000 items are shown\./);
});

test('an archive is listed and unpacked, and what came out opens', async () => {
  const b = await browser({ '/games': { entries: [file('Hopper.zip')] }, '/games/Hopper': { entries: [file('Hopper.iso')] } });
  assert.match(b.el.innerHTML, /Hopper\.zip<small>5 B · Extract here</);
  await b.press('tb:e:/games/Hopper.zip');
  assert.equal(b.c.TB.path, '/games/Hopper');
  assert.deepEqual(b.said, ['Extracted.']);
  assert.deepEqual(b.picked, []);
});

test('an archive the picker asks for is picked', async () => {
  const b = await browser({ '/games': { entries: [file('Hopper.zip')] } }, { filters: [{ extensions: ['zip'] }] });
  await b.press('tb:e:/games/Hopper.zip');
  assert.deepEqual(b.picked, ['/games/Hopper.zip']);
});

test('one the player left the folder of meanwhile opens nothing', async () => {
  const b = await browser({ '/games': { entries: [file('Hopper.zip')] }, '/other': {} }, DISC, async (_, c) => { await c.tbGo('/other'); return '/games/Hopper'; });
  await b.press('tb:e:/games/Hopper.zip');
  assert.equal(b.c.TB.path, '/other');
  assert.equal(b.c.TB.busy, '');
});

test('an archive that can\'t be unpacked leaves the player where they were', async () => {
  const b = await browser({ '/games': { entries: [file('Hopper.zip')] } }, DISC, async () => { throw new Error('It is damaged.'); });
  await b.press('tb:e:/games/Hopper.zip');
  assert.equal(b.c.TB.path, '/games');
  assert.deepEqual(b.said, ['It is damaged.']);
  assert.equal(b.c.TB.busy, '');
});

test('one unpacked while another folder opens leaves the player to that folder', async () => {
  let opens;
  const other = new Promise((done) => { opens = done; });
  let going;
  const b = await browser({ '/games': { entries: [file('Hopper.zip')] }, '/other': other }, DISC, async (_, c) => { going = c.tbGo('/other'); return '/games/Hopper'; });
  await b.press('tb:e:/games/Hopper.zip');
  opens({});
  await going;
  assert.equal(b.c.TB.path, '/other');
});

test('what came out opens without the Options menu of the folder before', async () => {
  const b = await browser({ '/games': { entries: [file('Hopper.zip')] } }, DISC, async (_, c) => { c.TB.menu = { path: '/games/Hopper.zip' }; return '/games/Hopper'; });
  await b.press('tb:e:/games/Hopper.zip');
  assert.equal(b.c.TB.path, '/games/Hopper');
  assert.equal(b.c.TB.menu, null);
});

// Closed and opened again while something runs: the new browser may be busy with something else.
function openedAgain(c) {
  Object.assign(c.TB, { el: { innerHTML: '' }, path: '/other', busy: 'Copying…' });
}
for (const [what, run] of [['an archive', (c) => c.tbExtract('/games/Hopper.zip')], ['a paste', (c) => c.tbPaste()]]) {
  for (const fails of [false, true]) {
    test(`${what} that ${fails ? 'fails' : 'ends'} after its browser was closed leaves the next one alone`, async () => {
      const b = await browser({ '/games': { entries: [file('Hopper.zip')] } }, DISC, async (_, c) => {
        openedAgain(c);
        if (fails) throw new Error('It is damaged.');
        return '/games/Hopper';
      });
      b.c.TB.clip = { path: '/games/Hopper.zip', cut: false, name: 'Hopper.zip' };
      await run(b.c);
      assert.deepEqual([b.c.TB.path, b.c.TB.busy, b.c.TB.el.innerHTML], ['/other', 'Copying…', '']);
    });
  }
}
