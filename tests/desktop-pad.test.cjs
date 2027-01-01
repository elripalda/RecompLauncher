const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const start = app.indexOf('// ---------- a controller on the desktop view ----------');
const end = app.indexOf('// The window has no system title bar', start);
assert.ok(start >= 0 && end > start);

// bar: the buttons of the Save bar.
function desktop(focused = false, bar = []) {
  const classes = () => {
    const values = new Set();
    return { add: x => values.add(x), remove: x => values.delete(x), contains: x => values.has(x) };
  };
  const listeners = {};
  const body = { classList: classes() };
  const document = { body, activeElement: body, querySelectorAll: () => [], addEventListener: (name, fn) => { listeners[name] = fn; } };
  let clicks = 0;
  const button = {
    id: 'play', tagName: 'BUTTON', dataset: {}, classList: classes(), isConnected: true,
    getAttribute: () => null, closest: () => null, contains: el => el === button,
    matches: selector => selector === '.btn.main' || selector.includes('[aria-selected'),
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 }),
    focus: () => { document.activeElement = button; }, click: () => { clicks++; },
  };
  const root = { id: 'app', querySelectorAll: () => [button], contains: el => el === button };
  const main = { contains: el => el === button, getBoundingClientRect: () => ({ top: 0, bottom: 500 }) };
  if (focused) document.activeElement = button;
  const windowListeners = {};
  const window = { addEventListener: (name, fn) => { windowListeners[name] = fn; } };
  const ctx = vm.createContext({
    window, document, SU: {}, S: { back: [], view: 'home' },
    $: selector => selector === '#app' ? root : selector === '#main' ? main : null,
    $$: selector => selector.startsWith('#setbar') ? bar : [], MutationObserver: class { observe() {} },
    getComputedStyle: () => ({ visibility: 'visible' }), performance: { now: () => 1000 },
    calm: () => true, setTimeout: () => {}, requestAnimationFrame: () => {},
    MouseEvent: class { constructor(type) { this.type = type; } },
  });
  vm.runInContext(app.slice(start, end), ctx);
  return { window, windowListeners, document, body, button, listeners, get clicks() { return clicks; } };
}

test('A does not focus a desktop control before directional input', () => {
  const d = desktop();
  d.window.deskPad('a');
  assert.equal(d.document.activeElement, d.body);
});

test('A does not activate a pre-focused desktop control before directional input', () => {
  const d = desktop(true);
  d.window.deskPad('a');
  assert.equal(d.clicks, 0);
});

test('directional input focuses a desktop control and A activates it', () => {
  const d = desktop();
  d.window.deskPad('down');
  assert.equal(d.document.activeElement, d.button);
  d.window.deskPad('a');
  assert.equal(d.clicks, 1);
});

test('mouse movement disarms A until another direction is pressed', () => {
  const d = desktop();
  d.window.deskPad('down');
  d.listeners.mousemove({ movementX: 4, movementY: 0 });
  d.window.deskPad('a');
  assert.equal(d.clicks, 0);
  d.window.deskPad('down');
  d.window.deskPad('a');
  assert.equal(d.clicks, 1);
});

test('losing window focus disarms A until another direction is pressed', () => {
  const d = desktop();
  d.window.deskPad('down');
  d.window.deskPad('a');
  assert.equal(d.clicks, 1);
  d.windowListeners.blur();
  d.window.deskPad('a');
  assert.equal(d.clicks, 1);
  d.window.deskPad('down');
  d.window.deskPad('a');
  assert.equal(d.clicks, 2);
});

test('losing window focus removes the controller highlight', () => {
  const d = desktop();
  d.window.deskPad('down');
  assert.ok(d.button.classList.contains('pad-focus'));
  d.windowListeners.blur();
  assert.equal(d.body.classList.contains('pad-nav'), false);
  assert.equal(d.button.classList.contains('pad-focus'), false);
});

test('A can activate a dialog without first navigating the desktop', () => {
  const d = desktop(true);
  d.document.querySelectorAll = selector => selector === '.scrim, .oob' ? [d.dialog] : [];
  d.dialog = { id: 'dialog', querySelectorAll: () => [d.button], contains: el => el === d.button };
  d.window.deskPad('a');
  assert.equal(d.clicks, 1);
});

function onAGame(d) {
  const menus = [];
  d.button.closest = selector => selector === '[data-id]' ? d.button : null;
  d.button.dispatchEvent = event => { menus.push(event.type); return true; };
  return menus;
}

test('X does not open a pre-focused game\'s menu before directional input', () => {
  const d = desktop(true);
  const menus = onAGame(d);
  d.window.deskPad('x');
  assert.deepEqual(menus, []);
});

test('directional input lets X open the highlighted game\'s menu', () => {
  const d = desktop();
  const menus = onAGame(d);
  d.window.deskPad('down');
  d.window.deskPad('x');
  assert.deepEqual(menus, ['contextmenu']);
});

// A button of the Save bar, under the page's one.
function barButton(act, left) {
  const values = new Set();
  const b = {
    id: '', tagName: 'BUTTON', dataset: { act }, isConnected: true, lit: () => values.has('pad-focus'),
    classList: { add: x => values.add(x), remove: x => values.delete(x) },
    getAttribute: () => null, closest: selector => selector === '#setbar' ? b : null, contains: el => el === b, matches: () => false,
    pressed: 0, click: () => { b.pressed++; },
    getBoundingClientRect: () => ({ left, top: 450, right: left + 80, bottom: 490, width: 80, height: 40 }), focus() {},
  };
  return b;
}
function withSaveBar() {
  const discard = barButton('set-discard', 0), save = barButton('set-save', 100);
  const d = desktop(false, [discard, save]);
  d.window.deskPad('down');
  d.window.deskPad('down');
  return Object.assign(d, { discard, save });
}

test('Down from the last row of a page reaches Save', () => {
  assert.ok(withSaveBar().save.lit());
});

test('Left on the Save bar goes from Save to Discard', () => {
  const d = withSaveBar();
  d.window.deskPad('left');
  assert.ok(d.discard.lit());
});

test('Y presses Save from any row', () => {
  const d = withSaveBar();
  d.window.deskPad('up');
  d.window.deskPad('y');
  assert.equal(d.save.pressed, 1);
});

test('Up on the Save bar goes back to the row', () => {
  const d = withSaveBar();
  d.window.deskPad('up');
  assert.ok(d.button.classList.contains('pad-focus'));
});

// A button as the page has it: its attributes, and its classes in one of them.
function pageButton(attributes) {
  const held = new Map(Object.entries(attributes));
  const classes = () => (held.get('class') || '').split(' ').filter(Boolean);
  return {
    nodeType: 1, tagName: 'BUTTON', childNodes: [],
    get attributes() { return [...held].map(([name, value]) => ({ name, value })); },
    hasAttribute: name => held.has(name), getAttribute: name => held.get(name) ?? null,
    setAttribute: (name, value) => held.set(name, value), removeAttribute: name => held.delete(name),
    classList: { contains: c => classes().includes(c), add: c => held.set('class', [...classes(), c].join(' ')) },
  };
}

test('a redraw keeps the highlight on a button without a class of its own', () => {
  const morphNode = vm.runInNewContext(`${app.match(/^function morphNode\([^]*?^}/m)[0]}\nmorphNode`, { morphKids() {} });
  const button = pageButton({ 'aria-checked': 'true', class: 'pad-focus' });
  morphNode(button, pageButton({ 'aria-checked': 'true' }));
  assert.ok(button.classList.contains('pad-focus'));
});
