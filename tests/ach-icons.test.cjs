// Achievement icons (ui/ach-icons.js, the same file as the website's): what a list's "icon" draws,
// and that every window that shows achievements has it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');

const box = { globalThis: {} };
box.window = box;
vm.runInNewContext(read('ach-icons.js'), box);
const I = box.RLAchIcons;

test('built-in names, colours and uploads', () => {
  assert.ok(I.names.length >= 40);
  assert.equal(I.parse('trophy').kind, 'builtin');
  assert.equal(I.parse('trophy').color, 'gold');
  assert.equal(I.parse('trophy:blue').color, 'blue');
  assert.equal(I.parse('trophy:rainbow').color, 'gold', 'a colour we don\'t have keeps its own');
  assert.equal(I.parse('/media/ach/sm64/0123456789abcdef.svg').kind, 'upload');
  for (const bad of ['dragon', 'https://elsewhere.example/a.png', '/media/ach/../x.svg', 'constructor', 'hasOwnProperty', '', null, 7]) assert.equal(I.parse(bad), null, String(bad));
});

test('what it draws', () => {
  assert.match(I.html('flame', { size: 40 }), /rl-achi c-orange.*--achi:40px.*<svg/);
  assert.match(I.html('flame', { locked: true }), /rl-achi locked/);
  assert.match(I.html('/media/ach/g/aaaaaaaaaaaaaaaa.png', { src: (p) => 'rlimg://x' + p }), /<img src="rlimg:\/\/x\/media\/ach\/g\/aaaaaaaaaaaaaaaa.png"/);
  assert.match(I.html('nope'), /rl-achi star/, 'unknown: the plain star');
  assert.match(I.html('constructor'), /rl-achi star/, 'built-in object names are not icons');
  assert.equal(I.label('constructor'), '');
  assert.match(I.html('/media/ach/g/aaaaaaaaaaaaaaaa.png', { locked: true }), /rl-achi locked pic.*<svg.*<\/svg><img/, 'the star stays behind a picture that fails to load');
  assert.doesNotMatch(I.html('<img onerror=x>'), /onerror/);
});

test('every window that shows achievements loads it, and falls back to the star', () => {
  assert.match(read('index.html'), /<script src="ach-icons.js"><\/script>\s*<script src="app.js">/);
  assert.match(read('toast.html'), /<script src="ach-icons.js"><\/script>\s*<script src="toast.js">/);
  assert.match(read('achievements.js'), /achIcon\(a\.icon, 40, !got\) \|\| STAR\(got\)/);
  assert.match(read('tv.js'), /achIcon\(x\.icon, 56, !on\) \|\|/);
  assert.match(read('phone.js'), /achIcon\(x\.icon, 36, !got\) \|\| ic\('star', 's'\)/);
  assert.match(read('toast.js'), /c\.icon && window\.RLAchIcons/);
});
