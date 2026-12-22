// Big Picture fits each game's name to its tile: smaller, then the short name, then a glide when
// focused. A verified developer's tick after the name has a spoken label inside its picture; that
// label must never be read as part of the name. Runs tv.js's own fitReset and fitNames on a stand-in
// element that measures 10px a letter and 24px for the tick.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (src, start) => src.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';
const TICK = '<svg class="vtick" width="18" height="18" viewBox="0 0 24 24" role="img" aria-label="Verified developer"><title>Verified developer</title><path d="M1 1"/></svg>';

// A name element: text nodes, maybe the tick, maybe a glide span holding both.
function nameEl(html, width) {
  const el = {
    nodes: [], dataset: {}, clientWidth: width, style: { fontSize: '', props: {}, setProperty(k, v) { this.props[k] = v; } },
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    set innerHTML(h) {
      const glide = h.match(/^<span class="glide">([^]*)<\/span>$/);
      const inner = glide ? glide[1] : h;
      const at = inner.indexOf('<svg');
      const text = (at < 0 ? inner : inner.slice(0, at)).replace(/&amp;/g, '&');
      const tick = at < 0 ? null : { nodeType: 1, outerHTML: inner.slice(at), title: 'Verified developer' };
      this.nodes = glide ? [{ nodeType: 1, glide: true, text, tick }] : [{ nodeType: 3, data: text }, ...(tick ? [tick] : [])];
    },
    get innerHTML() { return this.nodes.map((n) => (n.nodeType === 3 ? n.data : n.glide ? `<span class="glide">${n.text}${n.tick ? n.tick.outerHTML : ''}</span>` : n.outerHTML)).join(''); },
    get childNodes() { return this.nodes; },
    get firstElementChild() { return this.nodes.find((n) => n.nodeType === 1) || null; },
    // What a browser gives: every bit of text inside, the tick's label too.
    get textContent() { return this.nodes.map((n) => (n.nodeType === 3 ? n.data : n.glide ? n.text + (n.tick ? n.tick.title : '') : n.title)).join(''); },
    set textContent(v) { this.nodes = [{ nodeType: 3, data: v }]; },
    querySelector(sel) { assert.equal(sel, ':scope > .vtick'); return this.nodes.find((n) => n.nodeType === 1 && !n.glide) || null; },
    get scrollWidth() {
      const k = (parseFloat(this.style.fontSize) || 20) / 20;
      const n = this.nodes[0] || {};
      const text = n.nodeType === 3 ? n.data : n.text || '';
      const tick = this.nodes.some((x) => x.tick || (x.nodeType === 1 && !x.glide));
      return Math.max(width, Math.round(text.length * 10 * k) + (tick ? 24 : 0));
    },
  };
  el.innerHTML = html;
  return el;
}
function fitter() {
  const c = vm.createContext({ getComputedStyle: () => ({ fontSize: '20px' }) });
  vm.runInContext(line(app, 'const esc =') + line(app, 'const shortName =') + line(tv, 'const nameText =') + line(tv, 'const nameHtml =') + fn('fitReset') + fn('fitNames'), c);
  c.fitName = (el, floor) => { c.fitReset(el); c.fitNames([[el, floor]]); };
  return c;
}
const shown = (el) => (el.nodes[0].nodeType === 3 ? el.nodes[0].data : el.nodes[0].text);
const hasTick = (el) => el.innerHTML.includes('class="vtick"');

test("the tick's label is never part of the name", () => {
  const c = fitter(), el = nameEl('Ship of Harkinian' + TICK, 400);
  c.fitReset(el);
  assert.equal(el.dataset.full, 'Ship of Harkinian');
  assert.ok(el.dataset.tick.startsWith('<svg class="vtick"'));
});

test('a name that fits keeps its tick, fitted again and again', () => {
  const c = fitter(), el = nameEl('Ship of Harkinian' + TICK, 400);
  for (let i = 0; i < 3; i++) { c.fitName(el, 15); assert.equal(shown(el), 'Ship of Harkinian'); assert.ok(hasTick(el)); assert.ok(!el.classList.contains('long')); }
  assert.doesNotMatch(el.textContent.replace('Verified developer', ''), /Verified/);
});

test("a verified developer's game gets its short name like any other, with its tick", () => {
  const c = fitter(), el = nameEl('Ship of Harkinian PC Port' + TICK, 210);
  c.fitName(el, 15);
  assert.equal(shown(el), 'Ship of Harkinian');
  assert.ok(hasTick(el));
});

test('a name that still does not fit glides with its tick, as far as it is long', () => {
  const c = fitter(), el = nameEl('Ship of Harkinian: Ocarina of Time PC Port' + TICK, 200);
  c.fitName(el, 15);
  assert.ok(el.classList.contains('long'));
  assert.equal(el.nodes[0].text, 'Ship of Harkinian: Ocarina of Time');
  assert.ok(el.nodes[0].tick, 'the tick glides with the name');
  // 34 letters at 15px (7.5px a letter) and the tick: 279px in 200px, so 79 + 8 to glide.
  assert.equal(el.style.props['--shift'], '-87px');
  // And back to the whole name, tick and all, when fitted afresh.
  c.fitReset(el);
  assert.equal(shown(el), 'Ship of Harkinian: Ocarina of Time PC Port');
  assert.ok(hasTick(el));
});

test('names without a tick fit as before', () => {
  const c = fitter(), el = nameEl('Super Mario 64: Recompiled', 150);
  c.fitName(el, 15);
  assert.equal(shown(el), 'Super Mario 64');
  assert.ok(!hasTick(el) && !el.dataset.tick);
  c.fitReset(el);
  assert.equal(shown(el), 'Super Mario 64: Recompiled');
});

test('a page of names is measured a few times, not once for every pixel of every name', () => {
  const c = fitter();
  const names = ['Super Mario 64', 'The Legend of Zelda: Twilight Princess', 'Mega Man 64', 'Ship of Harkinian: Ocarina of Time PC Port', 'Banjo-Kazooie', 'Sonic Unleashed Recompiled'];
  // Reading a size after something was written lays the page out again.
  let layouts = 0, dirty = true;
  const read = () => { if (dirty) { layouts++; dirty = false; } };
  const page = names.flatMap((name) => [90, 120, 170, 260].map((width) => {
    const el = nameEl(name + TICK, width);
    const wide = Object.getOwnPropertyDescriptor(el, 'scrollWidth').get;
    let size = '';
    Object.defineProperty(el, 'clientWidth', { get: () => { read(); return width; } });
    Object.defineProperty(el, 'scrollWidth', { get: () => { read(); return wide.call(el); } });
    Object.defineProperty(el.style, 'fontSize', { get: () => size, set: (v) => { size = v; dirty = true; } });
    return el;
  }));
  page.forEach((el) => c.fitReset(el));
  dirty = true;
  c.fitNames(page.map((el) => [el, 15]));
  assert.ok(layouts <= 8, `${layouts} layouts`);
  // As large as fits: a pixel more would be too wide, or it's as small as it goes and glides.
  for (const el of page) {
    const size = parseFloat(el.style.fontSize) || 20, text = shown(el).length, w = (s) => Math.round(text * 10 * s / 20) + 24;
    if (el.classList.contains('long')) { assert.equal(size, 15); continue; }
    assert.ok(w(size) <= el.clientWidth, `${shown(el)} at ${size}px`);
    assert.ok(size === 20 || w(size + 1) > el.clientWidth, `${shown(el)} could be larger than ${size}px in ${el.clientWidth}`);
  }
});
