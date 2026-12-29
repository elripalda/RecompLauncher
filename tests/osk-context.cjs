// Big Picture's on-screen keyboard (ui/keyboard.js), the real file, for tests.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../ui/keyboard.js'), 'utf8').replace(/\r\n/g, '\n');

// Puts window.osk in a test's context, as the page has it before tv.js runs. Closed until it's opened.
function withKeyboard(context) {
  context.window ??= {};
  context.addEventListener ??= () => {};
  vm.runInContext(code, context);
  return context.window.osk;
}

// A text field with the parts of the browser's own that the keyboard uses.
function textField() {
  return {
    value: '', selectionStart: 0, selectionEnd: 0, style: {}, scrollHeight: 40, on: {},
    addEventListener(name, fn) { this.on[name] = fn; },
    setAttribute() {},
    focus() { this.focused = true; },
    select() { this.setSelectionRange(0, this.value.length); },
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    setRangeText(text, a, b) {
      this.value = this.value.slice(0, a) + text + this.value.slice(b);
      this.setSelectionRange(a + text.length, a + text.length);
    },
  };
}

// The keyboard with a page just big enough for it: a field, and boxes that keep the HTML put in them.
// `open(options)` opens it; `env` adds to what the page has (for tv.js's functions run in `context`).
function keyboard({ lang = 'en', clipboard = '', env = {} } = {}) {
  let field = null;
  const boxes = {}, timers = new Map(), toasts = [], events = {}, went = [];
  let lit = null;
  const box = (left = 0, width = 10) => {
    const el = { style: {}, getBoundingClientRect: () => ({ left, width, right: left + width }), scrollIntoView() {} };
    el.classList = { add() { lit = el; }, remove() { lit = null; } };
    return el;
  };
  // The keys and the covers as they're drawn, side by side, each as wide as its share of the row.
  const keys = (y) => {
    const drawn = boxes['.osk-keys'].innerHTML.matchAll(new RegExp(`id="osk-${y}-(\\d+)"[^>]*flex:([\\d.]+)`, 'g'));
    let left = 0;
    return [...drawn].map(([, x, w]) => { const el = boxes[`#osk-${y}-${x}`] = box(left, Number(w)); left += Number(w); return el; });
  };
  const covers = () => [...boxes['.osk-hits'].innerHTML.matchAll(/data-hit/g)].map((_, i) => box(i * 5, 5));
  const every = (sel) => {
    if (sel === '.f') return lit ? [lit] : [];
    return sel === '.osk-hit' ? covers() : keys(sel.match(/data-y="(\d)"/)[1]);
  };
  const element = () => ({
    ...box(), on: {},
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {},
    addEventListener(name, fn) { this.on[name] = fn; },
    querySelector: (sel) => {
      if (sel === 'textarea') return field;
      const key = sel.match(/^#osk-(\d)-/);
      if (key) keys(key[1]);
      return sel === '.f' ? lit : (boxes[sel] ??= box());
    },
    querySelectorAll: every,
    remove() { this.gone = true; },
  });
  const document = { documentElement: { lang }, createElement: () => { field = textField(); return element(); }, get activeElement() { return field; } };
  let n = 0;
  const getComputedStyle = () => ({ direction: lang === 'ar' ? 'rtl' : 'ltr' });
  const context = vm.createContext({
    window: {}, document, getComputedStyle, addEventListener: (name, fn) => { events[name] = fn; },
    setTimeout: (fn) => { timers.set(++n, fn); return n; }, clearTimeout: (id) => timers.delete(id),
    esc: String, t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), toast: (s) => toasts.push(s), ...env,
  });
  const osk = withKeyboard(context);
  const root = { append(el) { this.el = el; }, classList: { add() {}, remove() {} } };
  const own = { root, stage: () => null, glyph: () => '', sfx: () => {}, clip: async () => clipboard, closed: () => went.push('closed') };
  const open = (o = {}) => osk.open({ title: 'Note', ...own, ...o });
  return { osk, open, context, own, toasts, events, went, boxes, root, timers, get field() { return field; }, get text() { return field.value; } };
}

module.exports = { withKeyboard, keyboard };
