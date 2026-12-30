// The launcher's short messages ("Backed up.", or why that failed) show in the phone layout. They
// sit in the same box as the desktop's downloads button, and hiding that box hid them all.
// This reads the real stylesheets and works out which rule wins, the way the browser's cascade does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const html = read('index.html');

// Every top-level rule of the three stylesheets, in the order the phone loads them. Rules inside
// @media and @keyframes are left out: none of them is about these messages.
const css = ['app.css', 'tv.css', 'phone.css'].map(read).join('\n').replace(/\/\*[^]*?\*\//g, '');
const flat = css.replace(/@[^{;]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').replace(/@[^;{}]*;/g, '');
const rules = [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, sels, body], order) => sels.split(/,(?![^(]*\))/).map((sel) => ({ sel: sel.trim(), body, order })));

// The page around a message, outside in. `phone` is the box just before the island.
const page = (phone, ...message) => [['body', 'phone-on'], ['#island', 'island'], ['#toasts', 'toasts'], ['div', 'toast', ...message]].map(([id, ...classes]) => new Set([id, ...classes.map((k) => '.' + k)])).map((el, i) => Object.assign(el, { before: i === 1 ? new Set(['#phone', ...phone]) : null }));
const fits = (el, part) => part === '*' || part.match(/[#.]?[\w-]+/g).every((x) => el.has(x));

// Whether a selector of plain names, with spaces, > and ~ between them, is about page[at].
function matches(sel, els, at) {
  if (/[:[+]/.test(sel)) return false;
  const [, front, sign, last] = sel.replace(/\s*([>~])\s*/g, '$1').match(/^(?:(.*)([ >~]))?([^ >~]+)$/);
  if (!els[at] || !fits(els[at], last)) return false;
  if (!front) return true;
  if (sign === '~') return !!els[at].before && fits(els[at].before, front);
  if (sign === '>') return matches(front, els, at - 1);
  return els.slice(0, at).some((_, i) => matches(front, els, i));
}

const weight = (sel) => (sel.match(/#/g) || []).length * 100 + (sel.match(/\./g) || []).length * 10 + (sel.match(/(^|[ >~])[a-z]/g) || []).length;

// What the winning rule says for one property of page[at].
function style(els, at, prop) {
  const said = rules.filter((r) => matches(r.sel, els, at)).flatMap((r) => [...r.body.matchAll(new RegExp(`(?:^|;)\\s*${prop}:([^;]*)`, 'g'))].map(([, v]) => ({ ...r, v })));
  return (said.sort((a, b) => weight(a.sel) - weight(b.sel) || a.order - b.order).pop() || {}).v;
}

const [ISLAND, BOX, MESSAGE] = [1, 2, 3];
const els = page([]);

test('the messages are in the box the phone layout changes, right after the phone itself', () => {
  assert.match(html, /<div id="phone" hidden><\/div>\s*<div class="island" id="island"[^>]*>\s*<div class="toasts" id="toasts">/);
});

test('nothing around a message is hidden', () => {
  assert.deepEqual([ISLAND, BOX, MESSAGE].filter((at) => style(els, at, 'display') === 'none'), []);
});

test('the messages are placed by the screen, not by the box around them', () => {
  // A box with display:contents is not there for the layout, so its own transform doesn't count.
  assert.equal(style(els, ISLAND, 'display'), 'contents');
  assert.equal(style(els, BOX, 'position'), 'fixed');
});

test('the desktop downloads button in it stays away', () => {
  const button = [...els.slice(0, 2), new Set(['button', '#isl', '.isl'])];
  assert.equal(style(button, 2, 'display'), 'none');
});

test('a message that goes fades out', () => {
  assert.match(style(page([], 'out'), MESSAGE, 'animation'), /^islOut /);
});

test("a message has the phone's letters", () => {
  assert.match(style(els, ISLAND, '--ff'), /^Figtree,/);
});

test('with Bold Text on, a message has the bold ones', () => {
  assert.match(style(page(['.ph-bold']), ISLAND, '--ff'), /^FigtreeBold,/);
});
