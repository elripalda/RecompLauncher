const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];

// Just enough of a page for showTab: elements with children, and a <template> whose innerHTML
// is a list of the elements the test wants drawn.
const el = (name, cls) => {
  const e = { name, parent: null, kids: [], classList: { contains: (c) => c === cls, remove() {}, toggle() {} }, setAttribute() {} };
  e.remove = () => { if (e.parent) e.parent.kids.splice(e.parent.kids.indexOf(e), 1); e.parent = null; };
  return e;
};
const box = (kids) => {
  const b = { kids: [], classList: { remove() {} } };
  const take = (k) => { if (k.parent) k.remove(); k.parent = b; return k; };
  Object.defineProperties(b, {
    children: { get: () => b.kids },
    firstChild: { get: () => b.kids[0] || null },
    lastElementChild: { get: () => b.kids[b.kids.length - 1] || null },
  });
  b.removeChild = (k) => k.remove();
  b.insertBefore = (frag, ref) => { const add = frag.kids.slice(); const at = b.kids.indexOf(ref); add.forEach(take); b.kids.splice(b.kids.indexOf(ref), 0); b.kids = [...b.kids.filter((k) => !add.includes(k)).slice(0, at), ...add, ...b.kids.filter((k) => !add.includes(k)).slice(at)]; };
  b.replaceChildren = (frag) => { const add = frag.kids.slice(); b.kids.slice().forEach((k) => k.remove()); add.forEach(take); b.kids = add; };
  kids.forEach((k) => { take(k); b.kids.push(k); });
  return b;
};

function page(now, drawn) {
  const body = box(now);
  const morphed = [];
  const c = vm.createContext({
    inTV: () => false,
    S: { arg: 'g', tab: 'overview', library: {} },
    byId: () => ({ id: 'g' }),
    $: (q) => (q === '#g-body' ? body : null),
    $$: () => [],
    moveTabPill() {}, fitTitles() {}, paintLooks() {}, render() { throw new Error('the whole page was drawn again'); },
    gameBody: () => 'next',
    morphNode: (o, n) => morphed.push([o.name, n.name]),
    document: { createElement: () => { const t = { content: box(drawn) }; Object.defineProperty(t, 'innerHTML', { set() {} }); return t; } },
  });
  vm.runInContext(fn('showTab'), c);
  return { c, body, morphed };
}

test('switching tabs keeps the column beside them and brings in only the tab', () => {
  const rail = el('rail', 'stack');
  const { c, body, morphed } = page([el('overview', 'stack'), rail], [el('updates', 'stack'), el('new rail', 'stack')]);
  c.showTab('updates');
  assert.deepEqual(body.kids.map((k) => k.name), ['updates', 'rail']);
  assert.equal(body.kids[1], rail, 'the column is the same element, so it does not slide in again');
  assert.deepEqual(morphed, [['rail', 'new rail']]);
});

test('a tab drawn as one part replaces everything', () => {
  const { c, body, morphed } = page([el('overview', 'stack'), el('rail', 'stack')], [el('wide', 'stack')]);
  c.showTab('looks');
  assert.deepEqual(body.kids.map((k) => k.name), ['wide']);
  assert.deepEqual(morphed, []);
});
