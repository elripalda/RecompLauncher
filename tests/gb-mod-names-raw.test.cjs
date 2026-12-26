const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// A mod's name, its file names and its versions are its maker's, so Title Case leaves them alone:
// "kazz_Over_mario.zip" looks like a broken file. The real sheet and update choice from tv.js run
// against small stand-ins; the desktop window's markup is read from app.js.
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const tc = fs.readFileSync(path.join(__dirname, '../ui/titlecase.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (src, name, indent = '') => src.match(new RegExp(`^${indent}const ${name} = .*$`, 'm'))[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const titleCase = () => {
  const window = {};
  const document = { body: null, documentElement: { lang: 'en' }, addEventListener() {} };
  vm.runInNewContext(tc, { window, document, MutationObserver: class { observe() {} } });
  return window.titleCase;
};

// Big Picture's update choice for an installed mod with a newer version, as the sheet draws it.
function updateSheet(name, newer) {
  const drawn = {};
  const stubs = {
    TV: {}, S: { mods: { g: { installed: [{ full: 'gb:7', name }] } } }, t: String, tf, esc,
    modNewer: () => newer, modsBusyHere: () => false, modsBlocked: () => '', removeMod() {}, updateMod() {},
    focused: () => null, document: { createElement: () => drawn }, stage: () => ({ append() {} }),
    svg: () => '', focus() {}, $: () => null, sfx() {},
  };
  const code = [line(tv, 'modHead', '  '), line(tv, 'sheetHTML', '  '), fn(tv, 'sheet', '  '), fn(tv, 'tvInstalledMod', '  ')].join('\n');
  new Function(...Object.keys(stubs), `${code}; tvInstalledMod('g', 'gb:7');`)(...Object.values(stubs));
  return drawn.innerHTML;
}

test('Title Case would change a mod\'s name, file name and version', () => {
  assert.equal(titleCase()('A random mod'), 'A Random Mod');
  assert.equal(titleCase()('kazz_over_mario.zip'), 'kazz_Over_mario.zip');
  assert.equal(titleCase()('Update to 1.2.3'), 'Update To 1.2.3');
});

test('Title Case leaves alone what is marked data-raw', () => {
  assert.match(tc, /const SKIP = '[^']*\[data-raw\]/);
});

test('the GameBanana window marks the mod\'s name and its file names data-raw', () => {
  const open = fn(app, 'gbOpen');
  assert.match(open, /<h2 data-raw>\$\{esc\(d\.name\)\}<\/h2>/);
  assert.match(open, /<b data-raw>\$\{esc\(f\.name\)\}<\/b>/);
});

test('the desktop version choice marks each version data-raw', () => {
  assert.match(fn(app, 'gbChooseDesk'), /data-x="v" data-i="\$\{i\}" data-raw>\$\{esc\(v\)\}/);
  assert.match(fn(app, 'gbChoose'), /list\.map\(\(v\) => \(\{ label: v, raw: true \}\)\)/);
});

test('Big Picture\'s update choice keeps the mod\'s name and the version as written', () => {
  const html = updateSheet('A random mod', '1.2.3');
  assert.match(html, /<h3 data-raw>A random mod<\/h3>/);
  assert.match(html, /<span class="k" data-raw>Update to 1\.2\.3<\/span>/);
});

test('Big Picture\'s update choice keeps a file name as written', () => {
  assert.match(updateSheet('Kazz', 'kazz_over_mario.zip'), /<span class="k" data-raw>Update to kazz_over_mario\.zip<\/span>/);
});

test('Big Picture\'s Remove in the same sheet is still the launcher\'s own word', () => {
  assert.match(updateSheet('A random mod', '1.2.3'), /<span class="k">Remove<\/span>/);
});

test('Big Picture\'s file list and version list mark each one raw', () => {
  const files = fn(tv, 'tvGbFiles', '  ');
  assert.match(files, /label: f\.name, raw: true/);
  assert.match(files, /label: v, raw: true/);
  assert.match(files, /, '', modHead\(d\.name\)\);/);
});
