// Release notes and READMEs with HTML in them (Ship of Harkinian's start with a logo link and end in
// download buttons laid out over several lines). No HTML may show as text: links stay links, a link
// made of a picture is named by its alt text or goes, and the one-line summaries (Home's news,
// Big Picture's text about a game) carry words only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');

const mdSrc = app.slice(app.indexOf('const MD_ALERT'), app.indexOf('// Titles never wrap'));
const notesSrc = app.split('\n').find((l) => l.startsWith('const notesLine ='));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const { md, mdText, notesLine } = new Function('esc', 't', 'N_', 'tn', `${mdSrc}\n${notesSrc}\nreturn { md, mdText, notesLine };`)(
  esc, (s) => s, (s) => s, (n, a, b) => (n === 1 ? a : b).replace('{n}', n));

const SOH = `<a href="https://www.shipofharkinian.com/"><picture><source media="(prefers-color-scheme: dark)" srcset="https://example.com/logo-dark.png"><img alt="Ship of Harkinian" src="https://example.com/logo.png"></picture></a>

## What's new
- Fixed the boomerang
- **Faster** loading, see [the list](https://github.com/HarbourMasters/Shipwright/pull/1)

[
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://example.com/win-dark.svg">
    <img alt="Download for Windows" src="https://example.com/win.svg">
  </picture>
](https://github.com/HarbourMasters/Shipwright/releases/download/9.3.2/SoH-Windows.zip)
[
  <picture><img src="https://example.com/linux.svg"></picture>
](https://github.com/HarbourMasters/Shipwright/releases/download/9.3.2/SoH-Linux.zip)`;

test('no HTML and no stray link brackets show in the notes', () => {
  const html = md(SOH);
  const text = html.replace(/<[^>]+>/g, '');
  assert.doesNotMatch(text, /&lt;|&gt;|<|>/, 'no tag shows as text');
  assert.doesNotMatch(text, /\]\(|^\s*\[\s*$/m, 'no "[" or "](https://..." shows');
});

test('a link made of a picture is named by its alt text, one laid over several lines too', () => {
  const html = md(SOH);
  assert.match(html, /<a href="#" data-url="https:\/\/www\.shipofharkinian\.com\/">Ship of Harkinian<\/a>/);
  assert.match(html, /<a href="#" data-url="https:\/\/github\.com\/HarbourMasters\/Shipwright\/releases\/download\/9\.3\.2\/SoH-Windows\.zip">Download for Windows<\/a>/);
});

test('a link made of a picture with no alt text goes', () => {
  assert.doesNotMatch(md(SOH), /SoH-Linux\.zip/);
  assert.equal(md('[![](https://example.com/b.svg)](https://example.com/)'), '');
});

test('Markdown links and badges work as before', () => {
  assert.match(md(SOH), /<b>Faster<\/b> loading, see <a href="#" data-url="https:\/\/github\.com\/HarbourMasters\/Shipwright\/pull\/1">the list<\/a>/);
  assert.equal(md('[![Discord](https://img.shields.io/x.svg)](https://discord.gg/x)'), '<p><a href="#" data-url="https://discord.gg/x">Discord</a></p>');
  assert.equal(md('See [this](https://example.com/a) and https://example.com/b.'), '<p>See <a href="#" data-url="https://example.com/a">this</a> and <a href="#" data-url="https://example.com/b">https://example.com/b</a>.</p>');
});

test('other tags go, as before, and so does one cut short at the end', () => {
  assert.equal(md('<p align="center"><img src="x.png"></p>\nHello <b>there</b>'), '<p>Hello there</p>');
  assert.equal(mdText('Fixed it.\n<a href="https://example.com/"><pic'), 'Fixed it.\n');
  assert.equal(md('a <!-- hidden --> b'), '<p>a  b</p>');
});

test("Home's news line is the notes' first words, with no HTML and no pictures", () => {
  assert.equal(notesLine(SOH), 'Fixed the boomerang Faster loading, see the list');
  // The news keeps the first 1,200 letters: a tag cut in half is not shown either.
  assert.equal(notesLine(SOH.slice(0, 60)), '');
  assert.equal(notesLine('[![Build](https://x/b.svg)](https://x/) Now with saves.\n- And more'), 'Now with saves. And more');
});
