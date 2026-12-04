// Big Picture's Settings has Graphics Mode on Linux, so a player in Steam's Gaming Mode can change
// how the window draws without leaving Big Picture (#761). Same choices as the desktop view.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js');
const tv = read('tv.js');

// One function from a file, by its first line, up to the closing brace at its own indent.
function fn(src, head) {
  const at = src.indexOf(head);
  assert.ok(at >= 0, head);
  const indent = src.slice(src.lastIndexOf('\n', at) + 1, at);
  return src.slice(at, src.indexOf(`\n${indent}}`, at) + indent.length + 2);
}
const line = (src, head) => src.split('\n').find((l) => l.startsWith(head));

function bigPicture(os, linux_graphics) {
  const calls = [];
  const c = vm.createContext({
    S: { os, settings: { linux_graphics, ui: {} } },
    TV: {},
    t: (x) => x,
    N_: (x) => x,
    esc: (x) => String(x),
    sfx: () => {},
    draw: () => {},
    saveUi: async () => {},
    saveSettings: async (s) => { calls.push(['save', s]); Object.assign(c.S.settings, s); },
    toast: (m) => calls.push(['toast', m]),
  });
  vm.runInContext(`${line(app, 'const GFX_MODES = ')}\n${line(app, 'const GFX_NOTE = ')}\n${fn(tv, 'function graphicsItem() {')}\n${fn(tv, 'async function segStep(act, dir) {')}`, c);
  return { c, calls };
}

test('only Linux has the item', () => {
  for (const os of ['windows', 'mac', 'android']) assert.equal(bigPicture(os, '').c.graphicsItem(), '');
  assert.match(bigPicture('linux', '').c.graphicsItem(), /data-tvact="gfxmode"/);
});

test('it shows the mode that is set, Auto when none is', () => {
  for (const [set, shown] of [['', 'Auto'], [undefined, 'Auto'], ['fast', 'Faster'], ['safe', 'Safer'], ['odd', 'Auto']]) {
    const html = bigPicture('linux', set).c.graphicsItem();
    assert.match(html, new RegExp(`data-val="${shown}"`), String(set));
    assert.match(html, new RegExp(`<span class="on">${shown}</span>`), String(set));
  }
});

test('A steps Auto, Faster, Safer and round again, and says when it takes effect', async () => {
  const { c, calls } = bigPicture('linux', '');
  const seen = [];
  for (let i = 0; i < 3; i++) {
    await c.segStep('gfxmode', 1);
    seen.push(c.S.settings.linux_graphics);
  }
  assert.deepEqual(seen, ['fast', 'safe', '']);
  assert.deepEqual(calls[1], ['toast', 'Graphics Mode changes the next time the launcher opens.']);
});

test('left steps back', async () => {
  const { c } = bigPicture('linux', '');
  await c.segStep('gfxmode', -1);
  assert.equal(c.S.settings.linux_graphics, 'safe');
});
