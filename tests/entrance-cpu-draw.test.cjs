const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = name => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// A class list that writes what happens to it in `log`.
function classes(log, start = []) {
  const set = new Set(start);
  return {
    set,
    add: (c) => { log.push(`add ${c}`); set.add(c); },
    remove: (...cs) => cs.forEach((c) => set.delete(c)),
    contains: (c) => set.has(c)
  };
}

// playEntrance as app.js has it, on a page of `tiles` tiles, with the window drawing on the
// processor or not. `log` has the style flush and the classes added, in order. `held` are a game
// page's columns and play time bars, which come in by themselves.
function enter({ cpuDraw, tiles = 3, anim = 'enter', had = [] }) {
  const log = [];
  const main = { classList: classes(log, had) };
  const els = Array.from({ length: tiles }, () => ({ vars: {}, style: { setProperty(k, v) { this.owner.vars[k] = v; } } }));
  for (const el of els) el.style.owner = el;
  const held = Array.from({ length: 3 }, () => ({ style: {} }));
  const c = vm.createContext({
    S: { away: false },
    document: { hidden: false, body: { classList: classes([], cpuDraw ? ['cpu-draw'] : []) } },
    getComputedStyle: () => { log.push('flush'); return {}; },
    $$: (sel) => (sel === '.g-body > .stack, .g-body .bars i' ? held : els)
  });
  vm.runInContext(fn('playEntrance') + fn('enterStill'), c);
  c.playEntrance(main, anim);
  return { log, main, els, held };
}

test('a PC drawing on the processor shows the page at once, without its entrance', () => {
  const { log, main } = enter({ cpuDraw: true });
  assert.equal(main.classList.contains('enter'), false);
  assert.deepEqual(log, []);
});

test('a PC drawing on the processor leaves the tiles without an entrance order', () => {
  const { els } = enter({ cpuDraw: true });
  assert.deepEqual(els.map((el) => el.vars['--i']), [undefined, undefined, undefined]);
});

test('a PC drawing on the processor takes off the entrance of the page before', () => {
  const { main } = enter({ cpuDraw: true, had: ['enter-game'] });
  assert.equal(main.classList.contains('enter-game'), false);
});

test('a PC drawing on the processor holds a game page\'s columns and play time bars still', () => {
  const { held } = enter({ cpuDraw: true, anim: 'enter-game' });
  assert.deepEqual(held.map((el) => el.style.animation), ['none', 'none', 'none']);
});

test('a PC drawing on its graphics card lets a game page\'s columns and bars come in', () => {
  const { held } = enter({ cpuDraw: false, anim: 'enter-game' });
  assert.deepEqual(held.map((el) => el.style.animation), [undefined, undefined, undefined]);
});

test('held still in their own style, they stay still when the page is drawn again', () => {
  // morphNode as app.js has it, on an element whose own style the new markup doesn't have.
  const node = (attrs) => {
    const a = new Map(Object.entries(attrs));
    return {
      nodeType: 1, tagName: 'DIV',
      get attributes() { return [...a].map(([name, value]) => ({ name, value })); },
      hasAttribute: (k) => a.has(k), getAttribute: (k) => (a.has(k) ? a.get(k) : null),
      setAttribute: (k, v) => a.set(k, String(v)), removeAttribute: (k) => a.delete(k),
      classList: { contains: (c) => (a.get('class') || '').split(' ').includes(c), add() {} }
    };
  };
  const c = vm.createContext({ morphKids() {}, document: { activeElement: null } });
  vm.runInContext(fn('morphNode'), c);
  const column = node({ class: 'stack', style: 'animation: none;' });
  c.morphNode(column, node({ class: 'stack' }));
  assert.equal(column.getAttribute('style'), 'animation: none;');
});

test('a PC drawing on its graphics card plays the entrance, styles flushed first so it starts again', () => {
  const { log } = enter({ cpuDraw: false, anim: 'enter-soft' });
  assert.deepEqual(log, ['flush', 'add enter-soft']);
});

test('the tiles come in one after another, the twentieth and after with the nineteenth', () => {
  const { els } = enter({ cpuDraw: false, tiles: 21 });
  assert.deepEqual(els.map((el) => el.vars['--i']), [...Array(19).keys(), 18, 18]);
});

// render() as app.js has it, drawing the Library, with each entrance it plays written in `log`.
function draw(S, log) {
  const main = { dataset: { v: 'library' }, scrollTop: 0, innerHTML: '' };
  const nothing = () => {};
  const c = vm.createContext({
    S, window: {}, document: { activeElement: null },
    $: (sel) => (sel === '#main' ? main : sel === '#offline' ? {} : null),
    pageLibrary: () => '<div class="page"></div>',
    morph: nothing,
    playEntrance: (_, anim) => log.push(anim),
    offNow: () => false,
    scrollAnchor: () => null,
    ...Object.fromEntries(['expandLib', 'renderSide', 'paintIsland', 'paintTileCtl', 'paintStick', 'evenGrids',
      'layoutShelves', 'fitTitles', 'moveTabPill', 'stickCheck', 'watchMore', 'reviveSoon'].map((k) => [k, nothing]))
  });
  vm.runInContext(fn('render'), c);
  return c.render;
}

test('going to a page plays its entrance once, and a redraw after it plays none', () => {
  const log = [];
  const S = { os: 'linux', view: 'library', anim: 'enter' };
  const render = draw(S, log);
  render();
  render(true);
  assert.deepEqual(log, ['enter']);
});
