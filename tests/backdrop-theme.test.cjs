// The OLED theme's windows sat on the Dark theme's navy backdrop: over black it showed as a blue
// tint behind About and every other window. A backdrop now dims with the theme's own deepest
// colour (--shade). This reads the real stylesheet and works out which background wins in each
// theme, the way the browser's cascade does for these rules.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// Top-level rules in file order, as [selector, declarations]. Rules inside @media and the like
// are left out: none of them colours a backdrop.
const rules = [];
let depth = 0, start = 0, sel = '';
for (let i = 0; i < css.length; i++) {
  if (css[i] === '{') {
    if (depth === 0) { sel = css.slice(start, i).trim(); start = i + 1; }
    depth++;
  } else if (css[i] === '}') {
    depth--;
    if (depth > 0) continue;
    if (!sel.startsWith('@')) rules.push([sel, css.slice(start, i)]);
    start = i + 1;
  }
}

// "a:b;c:d" as [[a, b], [c, d]]. A ; inside brackets (a data: URL) stays in its value.
function decls(text) {
  const out = [];
  let level = 0, from = 0;
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '(') level++;
    if (text[i] === ')') level--;
    if (i < text.length && (text[i] !== ';' || level > 0)) continue;
    const one = text.slice(from, i), colon = one.indexOf(':');
    if (colon > 0) out.push([one.slice(0, colon).trim(), one.slice(colon + 1).trim()]);
    from = i + 1;
  }
  return out;
}

// A theme's custom properties: :root's first, then the theme's own on <body>, which win.
function vars(theme) {
  const own = (s) => rules.filter(([x]) => x === s).flatMap(([, d]) => decls(d));
  const all = [...own(':root'), ...own(`body.${theme}`)].filter(([k]) => k.startsWith('--'));
  return Object.fromEntries(all);
}

// Every selector of every rule on its own, with the rule's place in the file.
const parts = rules.flatMap(([s, d], order) => s.split(',').map((one) => ({ sel: one.trim(), d, order })));
const background = (d) => decls(d).filter(([k]) => k === 'background').map(([, v]) => v).pop();

// The backdrop colour of .<cls> in a theme, as [r, g, b, a]. `extra` stands in for custom
// properties a theme could set.
function backdrop(cls, theme, extra = {}) {
  const rank = (s) => (s === `body.${theme} .${cls}` ? 2 : s === `.${cls}` ? 1 : 0);
  const matching = parts.filter((p) => rank(p.sel) && background(p.d));
  // The most specific rule wins, then the last one in the file.
  const win = matching.sort((a, b) => rank(a.sel) - rank(b.sel) || a.order - b.order).pop();
  const v = { ...vars(theme), ...extra };
  const filled = background(win.d).replace(/var\((--[\w-]+)\)/g, (_, k) => v[k]);
  return filled.match(/rgba\([^)]*\)/g).pop().slice(5, -1).split(',').map(Number);
}

test('in the OLED theme every backdrop dims to black, as strongly as before', () => {
  assert.deepEqual(backdrop('scrim', 'oled'), [0, 0, 0, 0.78]);
  assert.deepEqual(backdrop('viewer', 'oled'), [0, 0, 0, 0.95]);
  assert.deepEqual(backdrop('upd-start', 'oled'), [0, 0, 0, 0.78]);
});

test('the Dark theme keeps its navy backdrops', () => {
  assert.deepEqual(backdrop('scrim', 'dark'), [3, 6, 12, 0.78]);
  assert.deepEqual(backdrop('viewer', 'dark'), [3, 6, 12, 0.95]);
  assert.deepEqual(backdrop('upd-start', 'dark'), [3, 6, 12, 0.78]);
});

test('the Light theme keeps its backdrops', () => {
  assert.deepEqual(backdrop('scrim', 'light'), [14, 22, 38, 0.35]);
  assert.deepEqual(backdrop('viewer', 'light'), [3, 6, 12, 0.95]);
  assert.deepEqual(backdrop('upd-start', 'light'), [3, 6, 12, 0.78]);
});

test('every backdrop takes its colour from the theme, none has one of its own', () => {
  for (const cls of ['scrim', 'viewer', 'upd-start']) {
    assert.deepEqual(backdrop(cls, 'dark', { '--shade': '9,9,9' }).slice(0, 3), [9, 9, 9], cls);
  }
});
