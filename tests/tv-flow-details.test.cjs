// Big Picture's Cover Flow details (Settings, Cover Flow Details): under the game in front, when you
// last played it, for how long, your achievements in it and the room it takes, each after its own
// icon. Icons is the default; Pill holds them in one strip. Above them the name every other view shows,
// and the game it's based on when that's another name. Runs tv.js's own flowCap and size asking, with
// games.js basedGame and app.js shownName.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const achJs = fs.readFileSync(path.join(__dirname, '../ui/achievements.js'), 'utf8');
const gamesJs = fs.readFileSync(path.join(__dirname, '../ui/games.js'), 'utf8');
const appJs = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (src, name, indent = '  ') => src.match(new RegExp(`^${indent}function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (src, start) => src.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';
const upTo = (src, start, end) => { const at = src.indexOf(start); return src.slice(at, src.indexOf(end, at) + end.length) + '\n'; };

const DAY = 86400, NOW = 1796900000;
function bigPicture({ ui = {}, ach = null } = {}) {
  const asked = [];
  const cap = { innerHTML: '' };
  const c = vm.createContext({
    S: { settings: { ui }, library: { sonic3air: GAME } },
    TV: { flowId: null, sizes: null },
    window: { achTV: { count: (id) => (ach && ach[id]) || null } },
    t: (s) => s, esc: String, isPackPage: () => false,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]),
    fmtN: String,
    fmtB: (n) => `${Math.round(n / 1e6)} MB`,
    agoCap: (ts) => (NOW - ts < DAY ? 'Today' : 'Yesterday'),
    playedFor: (g) => `${Math.round(g.played_secs / 3600)} h`,
    gamePlaytime: () => null, byId: () => null,
    libAppOf: (id) => ({ id, name: id }),
    $: (sel) => (sel === '#tv-flowcap' ? cap : null),
    invoke: (cmd, args) => { asked.push([cmd, args]); return Promise.resolve(c.sizeOf(args.id)); },
    sizeOf: () => 0,
  });
  vm.runInContext(require('./play-order.cjs') + line(tv, 'const htmlIn =') + fn(gamesJs, 'basedGame', '') + line(appJs, 'const htmlFill =')
    + line(appJs, 'const gameKey =') + fn(appJs, 'ownName', '') + fn(appJs, 'shownName', '')
    + line(tv, 'const flowDet =') + upTo(tv, 'const FACT_ICON =', '\n  };') + line(tv, 'const factIcon =')
    + fn(tv, 'flowFacts') + fn(tv, 'flowCap') + line(tv, 'const FLOWSZ =') + line(tv, 'const sizeKey =') + line(appJs, 'const parseSize =') + line(appJs, 'const roomOf =') + line(tv, 'const flowSize =') + fn(tv, 'flowSizeAsk')
    + 'Object.assign(globalThis, { flowDet, FACT_ICON, factIcon, FLOWSZ, sizeKey, flowSize });', c);
  return { c, asked, cap };
}
// Out of the page's own world, for comparing.
const plain = (x) => JSON.parse(JSON.stringify(x));
const facts = (html) => [...html.matchAll(/<span><svg[^>]*><path[^>]*d="([^"]+)"\/><\/svg>([^<]*)<\/span>/g)].map((m) => m[2]);
const GAME = { id: 'sonic3air', tag: 'v1', installed_at: 1, last_played: NOW - 3600, played_secs: 27000 };

test('Icons is the default: the name, then each fact after its icon', () => {
  const { c } = bigPicture({ ach: { sonic3air: { got: 25, total: 30 } } });
  c.FLOWSZ.set(c.sizeKey(GAME), 164e6);
  const html = c.flowCap({ name: 'sonic3air', game: 'Sonic 3 & Knuckles' }, GAME);
  assert.match(html, /^<b>sonic3air<\/b><span class="tv-flow-based">Based on <b>Sonic 3 & Knuckles<\/b><\/span><div class="tv-flow-det">/);
  assert.deepEqual(facts(html), ['Today', '8 h', '25 of 30', '164 MB']);
  assert.doesNotMatch(html, /<i><\/i>/);
  for (const k of ['last', 'time', 'ach', 'size']) assert.ok(html.includes(c.FACT_ICON[k]), k);
});

test('Pill holds the same facts in one strip, with a line between each', () => {
  const { c } = bigPicture({ ui: { tv_details: 'pill' }, ach: { sonic3air: { got: 25, total: 30 } } });
  c.FLOWSZ.set(c.sizeKey(GAME), 164e6);
  const html = c.flowCap({ name: 'sonic3air' }, GAME);
  assert.match(html, /<div class="tv-flow-det pill">/);
  assert.deepEqual(facts(html), ['Today', '8 h', '25 of 30', '164 MB']);
  assert.equal(html.split('<i></i>').length - 1, 3);
  // Anything else saved is Icons.
  for (const v of [undefined, '', 'icons', 'line']) assert.equal(bigPicture({ ui: { tv_details: v } }).c.flowDet(), '');
});

test('what it doesn\'t know is left out: never played, no achievements, size not in yet', () => {
  const { c } = bigPicture();
  assert.deepEqual(facts(c.flowCap({ name: 'x' }, { id: 'x' })), ['Not played yet']);
  assert.deepEqual(facts(c.flowCap({ name: 'x' }, GAME)), ['Today', '8 h']);
  // Not in the Library (or not installed): the name alone.
  assert.equal(c.flowCap({ name: 'x' }, null), '<b>x</b><div class="tv-flow-det"></div>');
  // Without the achievements script at all.
  c.window.achTV = undefined;
  assert.deepEqual(facts(c.flowCap({ name: 'x' }, GAME)), ['Today', '8 h']);
});

test('the size is asked once per install, and lands under the game if it\'s still in front', async () => {
  const bp = bigPicture();
  const { c, asked, cap } = bp;
  c.sizeOf = () => 2.31e9;
  c.S.library.sonic3air = GAME;
  c.TV.flowId = 'sonic3air';
  c.flowSizeAsk(GAME);
  c.flowSizeAsk(GAME);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(plain(asked), [['game_size', { id: 'sonic3air' }]]);
  assert.equal(c.flowSize(GAME), 2.31e9);
  assert.deepEqual(facts(cap.innerHTML), ['Today', '8 h', '2310 MB']);
  // Updated: asked again. Moved on before it came back: the line under the new game is left alone.
  const after = { ...GAME, tag: 'v2' };
  c.TV.flowId = 'other';
  cap.innerHTML = 'other';
  c.flowSizeAsk(after);
  await new Promise((r) => setImmediate(r));
  assert.equal(asked.length, 2);
  assert.equal(cap.innerHTML, 'other');
  // The Storage page's sizes count too.
  c.TV.sizes = { sizes: { srb2: 231e6 } };
  assert.equal(c.flowSize({ id: 'srb2' }), 231e6);
});

test('the size is only asked once a game has been in front for a moment', () => {
  const lay = fn(tv, 'flowLayout');
  assert.match(lay, /cap\.innerHTML = flowCap\(a, g\);/);
  assert.match(lay, /clearTimeout\(FLOW\.szT\);\n    if \(g && !flowSize\(g\)\) FLOW\.szT = setTimeout\(\(\) => flowSizeAsk\(g\), 350\);/);
});

test('the icons are solid shapes with their details cut out', () => {
  const { c } = bigPicture();
  assert.deepEqual(Object.keys(c.FACT_ICON), ['last', 'time', 'ach', 'size']);
  for (const k of Object.keys(c.FACT_ICON)) {
    const s = c.factIcon(k);
    assert.match(s, /^<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M[^"]+z"\/><\/svg>$/, k);
    assert.ok(c.FACT_ICON[k].split('M').length > 3, `${k} has shapes cut out of it`);
  }
});

test('achievements: the count is your own, from what\'s loaded already, and only for a game with a list', () => {
  const A = { allowed: true, list: [{ id: 'a', achievements: 30, points: 300 }, { id: 'b', achievements: 0 }], profile: { games: [{ id: 'a', unlocked: 25 }] } };
  const c = vm.createContext({ A });
  const count = achJs.match(/^ {4}count\(id\) \{[^\n]*\},$/m)[0].trim().replace(/,$/, '');
  vm.runInContext(fn(achJs, 'games') + `globalThis.AT = { ${count} };`, c);
  const run = (id) => vm.runInContext(`AT.count(${JSON.stringify(id)})`, c);
  assert.deepEqual(plain(run('a')), { got: 25, total: 30 });
  assert.equal(run('b'), null);
  assert.equal(run('nope'), null);
  A.profile = null;
  assert.deepEqual(plain(run('a')), { got: 0, total: 30 });
  A.allowed = false;
  assert.equal(run('a'), null);
});

// The heading and the line under it, as the Library shows a game: its name worked out by shownName
// (what applyCover puts in a.name), with nothing in the Library so there are no facts.
function heading(app, ui = {}) {
  const { c } = bigPicture({ ui });
  const a = { ...app, name: c.shownName(app) };
  return c.flowCap(a, null).replace('<div class="tv-flow-det"></div>', '');
}
const ZELDA64 = { id: 'zelda64recomp', name: 'Zelda 64: Recompiled', game: 'The Legend of Zelda: Majora\'s Mask' };
const SHIP = { id: '2ship', name: '2 Ship 2 Harkinian', game: 'The Legend of Zelda: Majora\'s Mask' };

test('a recomp named apart from its game: its own name big, the game it\'s based on under it', () => {
  assert.equal(heading(ZELDA64), '<b>Zelda 64: Recompiled</b><span class="tv-flow-based">Based on <b>The Legend of Zelda: Majora\'s Mask</b></span>');
  // Two recomps of one game no longer read the same.
  assert.notEqual(heading(SHIP), heading(ZELDA64));
  assert.match(heading(SHIP), /^<b>2 Ship 2 Harkinian<\/b>/);
});

test('a recomp named after its game: the name once, no line under it', () => {
  assert.equal(heading({ id: 'sonic3air', name: 'Sonic 3 & Knuckles', game: 'Sonic 3 & Knuckles' }), '<b>Sonic 3 & Knuckles</b>');
});

test('Show Game Names: the game\'s name big, and no line repeating it', () => {
  assert.equal(heading(ZELDA64, { game_names: true }), '<b>The Legend of Zelda: Majora\'s Mask</b>');
});

test('a game the player renamed: their name big, the game it\'s based on under it', () => {
  const ui = { game_names: true, names: { zelda64recomp: 'My Zelda' } };
  assert.equal(heading(ZELDA64, ui), '<b>My Zelda</b><span class="tv-flow-based">Based on <b>The Legend of Zelda: Majora\'s Mask</b></span>');
});

test('one game of a pack is that game: its name alone, also when renamed', () => {
  const pack = { id: 'sonicpack|sonic1', name: 'Sonic the Hedgehog', game: 'Sonic the Hedgehog', parent: 'sonicpack' };
  assert.equal(heading(pack), '<b>Sonic the Hedgehog</b>');
  assert.equal(heading(pack, { names: { 'sonicpack|sonic1': 'Sonic 1' } }), '<b>Sonic 1</b>');
});

test('the name and the game are escaped', () => {
  const { c } = bigPicture();
  c.esc = (s) => String(s).replace(/</g, '&lt;');
  const html = c.flowCap({ name: '<i>x', game: '<i>y' }, null);
  assert.match(html, /^<b>&lt;i>x<\/b><span class="tv-flow-based">Based on <b>&lt;i>y<\/b><\/span>/);
});
