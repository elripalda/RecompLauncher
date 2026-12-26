// Escape on a page with a Back button (a game's page) goes back, as that button, Alt+Left and a
// controller's B do. One press does one thing: an Escape that closes a dialog, a menu, a list or a
// picture, or that belongs to a field, never leaves the page as well.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = ui('app.js');
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const pageKeys = app.match(/^document\.addEventListener\('keydown', \(e\) => \{\n {2}\/\/ The setup dialog[^]*?^\}\);/m)[0];

// ---------- a page small enough to read, where a key travels as it does in a window: down from the
// document, then up again from what has focus. A selector is looked up by its last part only.
class El {
  constructor(tag, attrs = {}) {
    Object.assign(this, { tag, attrs, children: [], parent: null, heard: [], dataset: {}, style: {}, options: [], selectedIndex: 0 });
    for (const [k, v] of Object.entries(attrs)) if (k.startsWith('data-')) this.dataset[k.slice(5)] = v;
    this.classList = { add: (c) => { this.className += ' ' + c; }, remove: (c) => { this.className = this.classes().filter((x) => x !== c).join(' '); }, contains: (c) => this.classes().includes(c) };
  }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = v; }
  get id() { return this.attrs.id || ''; }
  classes() { return this.className.split(' ').filter(Boolean); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  // Every tag in it becomes a child: enough to find a button by its attributes.
  set innerHTML(html) {
    this.children = [];
    for (const [, tag, rest] of html.matchAll(/<(\w+)([^>]*)>/g)) this.append(new El(tag, Object.fromEntries([...rest.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] || '']))));
  }
  get innerHTML() { return ''; }
  get firstElementChild() { return this.children[0]; }
  get nextElementSibling() { return this.parent.children[this.parent.children.indexOf(this) + 1]; }
  get isConnected() { return this.tag === 'body' || !!(this.parent && this.parent.isConnected); }
  append(c) { c.remove(); c.parent = this; this.children.push(c); }
  appendChild(c) { this.append(c); }
  after(c) { this.parent.append(c); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  contains(el) { return !!el && (el === this || this.contains(el.parent)); }
  // This element alone against one part of a selector, like ".ds-panel:not([hidden])".
  fits(part) {
    const except = [...part.matchAll(/:not\(([^)]*)\)/g)].map((m) => m[1]);
    if (except.some((one) => this.fits(one))) return false;
    return part.replace(/:not\([^)]*\)/g, '').match(/\[[^\]]+\]|[.#]?[\w-]+/g).every((bit) => {
      if (bit[0] === '.') return this.classes().includes(bit.slice(1));
      if (bit[0] === '#') return this.id === bit.slice(1);
      if (bit[0] !== '[') return this.tag === bit;
      const [k, v] = bit.slice(1, -1).split('=');
      return k in this.attrs && (v === undefined || this.attrs[k] === v.replace(/"/g, ''));
    });
  }
  // And what it's inside of, for "#main [data-act]".
  is(sel) {
    return sel.split(',').some((one) => {
      const parts = one.trim().split(/\s+/);
      if (!this.fits(parts.pop())) return false;
      let up = this.parent;
      for (const part of parts.reverse()) {
        while (up && !up.fits(part)) up = up.parent;
        if (!up) return false;
        up = up.parent;
      }
      return true;
    });
  }
  matches(sel) { return this.is(sel); }
  closest(sel) { return this.is(sel) ? this : this.parent ? this.parent.closest(sel) : null; }
  querySelectorAll(sel) { return this.children.flatMap((c) => [...(c.is(sel) ? [c] : []), ...c.querySelectorAll(sel)]); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getBoundingClientRect() { return { left: 0, right: 100, top: 0, bottom: 30, width: 100, height: 30 }; }
  scrollIntoView() {}
  focus() { El.document.activeElement = this; }
  blur() { El.document.activeElement = El.document.body; }
  addEventListener(type, run, capture = false) { this.heard.push({ type, run, capture }); }
  removeEventListener(type, run) { this.heard = this.heard.filter((h) => h.run !== run); }
  dispatchEvent(e) {
    const up = [];
    for (let el = this; el; el = el.parent) up.push(el);
    const way = [[El.document, true], ...up.map((el) => [el, false]), [El.document, false]];
    let stopped = false;
    Object.assign(e, { target: this, stopPropagation: () => { stopped = true; }, preventDefault: () => { e.defaultPrevented = true; } });
    for (const [at, capture] of way) {
      for (const h of at.heard.filter((x) => x.type === e.type && x.capture === capture)) h.run(e);
      if (stopped) return;
    }
  }
}

// A game's page open over the Catalog, with the window's own keys. key() presses one where focus is.
function page({ backButton = true } = {}) {
  const body = new El('body');
  const document = { body, documentElement: body, activeElement: body, heard: [], createElement: (tag) => new El(tag), querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s), addEventListener: El.prototype.addEventListener, removeEventListener: El.prototype.removeEventListener };
  El.document = document;
  const main = new El('main', { id: 'main' });
  body.append(main);
  if (backButton) main.append(new El('button', { 'data-act': 'back' }));
  class KeyboardEvent { constructor(type, init) { Object.assign(this, { type, defaultPrevented: false, isTrusted: false }, init); } }
  const c = {
    document, KeyboardEvent, wentBack: 0, SU: { el: null }, S: { q: '', lq: '' },
    $: (s, root) => (root || body).querySelector(s), $$: (s, root) => (root || body).querySelectorAll(s),
    back: () => { c.wentBack += 1; }, refreshList: () => {}, focusSearch: () => {},
    t: (x) => x, tf: (x) => x, esc: (x) => String(x), when: () => '', fileSrc: (x) => x, MI: {},
    MutationObserver: class { observe() {} }, addEventListener: () => {}, setTimeout: (run) => { run(); }, innerWidth: 1200, innerHeight: 800,
  };
  c.window = c;
  vm.createContext(c);
  vm.runInContext(['closeMenu'].map((n) => app.match(new RegExp(`^function ${n}\\(\\) .*$`, 'm'))[0]).join('\n'), c);
  vm.runInContext([fn('modal'), 'let viewerClose = null;', fn('viewShot'), pageKeys].join('\n'), c);
  vm.runInContext(ui('drops.js'), c);
  const key = (k, more) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key: k, isTrusted: true }, more)));
  const put = (tag, attrs) => { const el = new El(tag, attrs); main.append(el); return el; };
  return { c, body, main, document, key, put };
}

test('Escape on a game\'s page goes back', () => {
  const { c, key } = page();
  key('Escape');
  assert.equal(c.wentBack, 1);
});

test('Escape goes back with a button of the page in focus', () => {
  const { c, key, put } = page();
  put('button', { 'data-act': 'tab' }).focus();
  key('Escape');
  assert.equal(c.wentBack, 1);
});

test('Escape does nothing on a page without a Back button', () => {
  const { c, key } = page({ backButton: false });
  key('Escape');
  assert.equal(c.wentBack, 0);
});

test('Escape does nothing for a Back button outside the page itself', () => {
  const { c, body, key } = page({ backButton: false });
  body.append(new El('button', { 'data-act': 'back' }));
  key('Escape');
  assert.equal(c.wentBack, 0);
});

test('Escape in a dialog closes the dialog and stays on the page', () => {
  const { c, body, key } = page();
  c.modal('<button data-x="yes"></button>');
  key('Escape');
  assert.equal(body.querySelector('.scrim'), null);
  assert.equal(c.wentBack, 0);
});

test('Escape goes back again once a dialog is closed', () => {
  const { c, body, document, key } = page();
  c.modal('<button data-x="yes"></button>');
  key('Escape');
  document.activeElement = body;
  key('Escape');
  assert.equal(c.wentBack, 1);
});

test('Escape closes a dialog that lost its focus, and stays on the page', () => {
  const { c, body, document, key } = page();
  c.modal('<button data-x="yes"></button>');
  document.activeElement = body;
  key('Escape');
  assert.equal(body.querySelector('.scrim'), null);
  assert.equal(c.wentBack, 0);
});

// A controller's B reaches a dialog as an Escape sent to it (deskPad).
test('a controller\'s B in a dialog closes it and stays on the page', () => {
  const { c, body } = page();
  const box = c.modal('<button data-x="yes"></button>');
  box.dispatchEvent(new c.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(body.querySelector('.scrim'), null);
  assert.equal(c.wentBack, 0);
});

test('Escape in a dialog that is busy leaves it open and stays on the page', () => {
  const { c, body, key } = page();
  c.modal('<button data-x="yes"></button>').dataset.busy = '1';
  key('Escape');
  assert.ok(body.querySelector('.scrim'));
  assert.equal(c.wentBack, 0);
});

// The setup window goes away in its own listener, which marks the key as used.
test('Escape that a window used for itself does not go back', () => {
  const { c, key, put } = page();
  const box = put('div', { class: 'su-flying' });
  box.addEventListener('keydown', (e) => e.preventDefault());
  box.focus();
  key('Escape');
  assert.equal(c.wentBack, 0);
});

test('Escape closes an open menu and stays on the page', () => {
  const { c, body, key } = page();
  body.append(new El('div', { class: 'menu vermenu' }));
  key('Escape');
  assert.equal(body.querySelector('.menu'), null);
  assert.equal(c.wentBack, 0);
});

// A drop-down on the page, opened with a click (focus stays on its button) or a key (focus goes into it).
function dropDown(p, withKey) {
  const sel = new El('select', { class: 'sel' });
  sel.options = ['One', 'Two'].map((textContent, i) => ({ textContent, dataset: {}, selected: !i }));
  p.main.append(sel);
  p.c.syncDrops();
  const btn = p.body.querySelector('.drop');
  btn.focus();
  if (withKey) p.key('ArrowDown');
  else btn.dispatchEvent({ type: 'click', detail: 1 });
  assert.ok(p.body.querySelector('.dropmenu'));
}
for (const [how, withKey] of [['the mouse', false], ['the keyboard', true]]) {
  test(`Escape closes a drop-down opened with ${how} and stays on the page`, () => {
    const p = page();
    dropDown(p, withKey);
    p.key('Escape');
    assert.equal(p.body.querySelector('.dropmenu'), null);
    assert.equal(p.c.wentBack, 0);
  });
}

test('Escape closes the picture viewer and stays on the page', () => {
  const { c, body, key } = page();
  c.viewShot(0, [{ path: '/shots/one.png' }]);
  assert.ok(body.querySelector('.viewer'));
  key('Escape');
  assert.equal(body.querySelector('.viewer'), null);
  assert.equal(c.wentBack, 0);
});

test('Escape in the search field empties it and stays on the page', () => {
  const { c, key, put } = page();
  const q = put('input', { id: 'dq' });
  q.value = 'race';
  q.focus();
  key('Escape');
  assert.equal(q.value, '');
  assert.equal(c.wentBack, 0);
});

for (const tag of ['input', 'textarea']) {
  test(`Escape in a field on the page (${tag}) keeps the page and what was typed`, () => {
    const { c, key, put } = page();
    const field = put(tag, {});
    field.value = 'half a sentence';
    field.focus();
    key('Escape');
    assert.equal(field.value, 'half a sentence');
    assert.equal(c.wentBack, 0);
  });
}

test('Escape held down after it closed something does not go back', () => {
  const { c, key } = page();
  key('Escape', { repeat: true });
  assert.equal(c.wentBack, 0);
});

test('Escape does not change the page under a launcher update that is required', () => {
  const { c, body, key } = page();
  body.append(new El('div', { class: 'upd-start' }));
  key('Escape');
  assert.equal(c.wentBack, 0);
});

test('Alt+Left still goes back', () => {
  const { c, key } = page();
  key('ArrowLeft', { altKey: true });
  assert.equal(c.wentBack, 1);
});
