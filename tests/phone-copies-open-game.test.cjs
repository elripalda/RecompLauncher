// Settings > Your Game Copies on a phone: a copy opens the page of the game it's for, or the list
// of its games when it's for more than one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8').replace(/\r\n/g, '\n');

// The copies page and its sheet, out of phone.js, for these files. The Catalog here has two ports
// of one game (mm, mm2) and another game (banjo).
function page(files) {
  const from = phone.indexOf('  // Settings > Your Game Copies: every copy found');
  const src = phone.slice(from, phone.indexOf('  // ---------- Saves: the copies kept after each game', from));
  const apps = { mm: { id: 'mm', name: 'MM Port' }, mm2: { id: 'mm2', name: 'Other MM Port' }, banjo: { id: 'banjo', name: 'Banjo Port' } };
  const shown = { sheet: '' };
  const same = (s) => String(s);
  const env = {
    CP: { files, access: true, looked: true },
    appOf: (id) => apps[id],
    esc: same,
    t: same,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    ic: () => '',
    img: () => '',
    coverUrl: () => '',
    coverBox: () => '',
    consoleHTML: () => '',
    fmtB: same,
    copyBtn: () => '',
    copiesLine: () => '',
    subHead: () => '',
    sheet: (html) => { shown.sheet = html; },
  };
  const made = new Function(...Object.keys(env), `${src}\nreturn { copiesHTML, copyGamesSheet: typeof copyGamesSheet === 'function' ? copyGamesSheet : null };`)(...Object.values(env));
  return { ...made, shown };
}
const copy = (name, games) => ({ path: `/s/ROMs/${name}`, name, folder: 'ROMs', size: 0, games });
const opened = (html) => [...html.matchAll(/data-open="([^"]*)"/g)].map((m) => m[1]);

test('a copy for one game opens that game', () => {
  const html = page([copy('banjo.z64', ['banjo'])]).copiesHTML();
  assert.deepEqual(opened(html), ['banjo']);
});

test('a copy for several games opens the list of them', () => {
  const p = page([copy('mm.z64', ['mm', 'mm2'])]);
  assert.match(p.copiesHTML(), /<button[^>]*data-act="copy-games" data-k="\/s\/ROMs\/mm\.z64"/);
  p.copyGamesSheet('/s/ROMs/mm.z64');
  assert.deepEqual(opened(p.shown.sheet), ['mm', 'mm2']);
});

test('a copy for a game that left the Catalog opens nothing', () => {
  const html = page([copy('old.z64', ['gone'])]).copiesHTML();
  assert.match(html, /old\.z64/);
  assert.doesNotMatch(html, /<button/);
});
