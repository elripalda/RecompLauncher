// A heading inside a quote or a GitHub note box ("> [!IMPORTANT]" then "> ## Please read") shows as
// a bold line, not as "## Please read" in the text (COGBox 0.7.5.2's notes).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const mdSrc = app.slice(app.indexOf('const MD_ALERT'), app.indexOf('// Titles never wrap'));
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = new Function('esc', 't', 'N_', 'tn', `${mdSrc} return md;`)(esc, (s) => s, (s) => s, (n, a, b) => (n === 1 ? a : b).replace('{n}', n));

test('a heading in a note box is a bold line', () => {
  const out = md('> [!IMPORTANT]\n> ## ⚠️ PLEASE READ THE INSTRUCTIONS\n> Put your discs in the **games** folder.');
  assert.equal(out, '<div class="md-alert important"><b>Important</b><p><b>⚠️ PLEASE READ THE INSTRUCTIONS</b></p><p>Put your discs in the <b>games</b> folder.</p></div>');
  assert.doesNotMatch(out, /##/);
});

test('in a plain quote too, closing hashes and all', () => {
  assert.equal(md('> ### Heads up ###\n> one\n> two'), '<blockquote><p><b>Heads up</b></p><p>one two</p></blockquote>');
});

test('lines without a heading are joined as before, bold across lines included', () => {
  assert.equal(md('> one **bold\n> still** two\n>\n> three'), '<blockquote><p>one <b>bold still</b> two</p><p>three</p></blockquote>');
  assert.equal(md('> #hashtag stays'), '<blockquote><p>#hashtag stays</p></blockquote>');
});
