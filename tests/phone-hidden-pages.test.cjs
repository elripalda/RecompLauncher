// Pages out of sight on the phone are inert, so TalkBack (and a keyboard or pad) can't reach them:
// the tabs beside the one showing, and whatever lies under the page on top. TalkBack used to list
// Home's buttons while Catalog or a game's page was on screen.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const fn = (name) => { const i = phone.indexOf(`function ${name}(`); assert.ok(i > 0, name); return phone.slice(i, phone.indexOf('\n  }\n', i) + 4); };
const top = phone.match(/^ {2}const topPage = .*$/m)[0];

function phoneAt(state) {
  const box = (id) => ({ id, inert: false });
  const views = ['home', 'catalog', 'library', 'settings'].map((k) => box(`ph-v-${k}`));
  const el = { pager: { children: views }, sp: box('sp'), so: box('so'), gp: box('gp') };
  const P = { tab: 'home', panes: 1, stack: [], subs: [], search: false, ...state };
  const c = vm.createContext({ el, P, bp: state.bp || null });
  vm.runInContext(`${top}\n${fn('hideUnder')}\nhideUnder();`, c);
  const off = [...views.filter((v) => v.inert).map((v) => v.id.slice(5)), ...['sp', 'so', 'gp'].filter((k) => el[k].inert)];
  return off;
}

test('only the tab on screen can be reached', () => {
  assert.deepEqual(phoneAt({ tab: 'catalog' }), ['home', 'library', 'settings']);
});

test("a game's page hides everything under it", () => {
  assert.deepEqual(phoneAt({ tab: 'library', stack: ['a'], subs: ['x'], search: true }), ['home', 'catalog', 'library', 'settings', 'sp', 'so']);
});

test('search hides the tabs and a page open in a tab', () => {
  assert.deepEqual(phoneAt({ search: true, subs: ['x'] }), ['home', 'catalog', 'library', 'settings', 'sp']);
});

test('side by side, the game page beside the list stays in reach', () => {
  assert.deepEqual(phoneAt({ panes: 2, stack: ['a'] }), ['catalog', 'library', 'settings']);
  assert.deepEqual(phoneAt({ panes: 2, stack: ['a'], subs: ['x'] }), ['home', 'catalog', 'library', 'settings']);
});

test('Big Picture keeps its own hold on the layout', () => {
  assert.deepEqual(phoneAt({ tab: 'catalog', bp: {} }), []);
});

test('it follows every change of page', () => {
  for (const name of ['depth', 'setPager', 'openSearch', 'closeSearch']) assert.match(fn(name), /hideUnder\(\);/, name);
  assert.match(fn('under'), /if \(!on\) hideUnder\(\);/);
});
