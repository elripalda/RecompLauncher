// Whose button pictures are shown (Xbox letters, PlayStation shapes) is one rule, app.js's padKind:
// the desktop's guide in Settings, Big Picture and the phone's Big Picture all draw with it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = (name) => fs.readFileSync(path.join(__dirname, '../ui', name), 'utf8').replace(/\r\n/g, '\n');
const app = ui('app.js');
const start = app.indexOf('// What the controller buttons do');
const end = app.indexOf('window.buttonGuide = buttonGuide;', start);
assert.ok(start >= 0 && end > start);
const glyphOf = (name) => ui(name).match(/^ {2}const glyph = \([^]*?^ {2}};/m)[0];

// The picture of the A button on each screen, with the player's pick, the pads and the PC given.
function pictures({ picked, ...state }) {
  const c = vm.createContext({ S: { settings: { ui: { tv_glyphs: picked } }, ...state }, t: (s) => s, N_: (s) => s, esc: String });
  c.window = c;
  vm.runInContext(app.slice(start, end), c);
  const urlOf = (html) => html.match(/img\/pad\/(\w+)-a\./)[1];
  const drawnBy = (name) => urlOf(vm.runInContext(`(() => {\n${glyphOf(name)}\nreturn glyph('a');\n})()`, c));
  const guide = c.buttonGuide().map(([buttons]) => buttons).join('');
  return { desktop: urlOf(guide), bigPicture: drawnBy('tv.js'), phone: drawnBy('phone.js') };
}
const everywhere = (kind) => ({ desktop: kind, bigPicture: kind, phone: kind });

test('the controller picked in Button Icons is shown on every screen, whatever is in use', () => {
  assert.deepEqual(pictures({ picked: 'ps', padKind: 'xbox' }), everywhere('ps'));
});

test('on Automatic, the controller in use is shown', () => {
  assert.deepEqual(pictures({ padKind: 'nintendo', pads: [{ kind: 'ps' }] }), everywhere('nintendo'));
});

test('on Automatic, a connected controller is shown before its first press', () => {
  assert.deepEqual(pictures({ pads: [{ kind: 'ps' }] }), everywhere('ps'));
});

test('without a controller, Xbox buttons are shown', () => {
  assert.deepEqual(pictures({}), everywhere('xbox'));
});

test('a Steam Deck shows its own buttons', () => {
  assert.deepEqual(pictures({ deck: true }), everywhere('steam'));
});

test('a Steam Deck shows Xbox buttons when the player picked them', () => {
  assert.deepEqual(pictures({ deck: true, picked: 'xbox' }), everywhere('xbox'));
});
