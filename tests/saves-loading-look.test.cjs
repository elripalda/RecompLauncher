// While the Saves page reads its list, it shows its own shape (heading, cards, folder, rows) with
// pulsing bars where the numbers and games will be, instead of a small "Loading…" line in an empty
// page. pageSaves runs here with stand-ins for what it calls.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const accountJs = fs.readFileSync(path.join(__dirname, '..', 'ui/account.js'), 'utf8');
const appCss = fs.readFileSync(path.join(__dirname, '..', 'ui/app.css'), 'utf8');

const line = (name) => accountJs.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const fn = (name) => accountJs.match(new RegExp(`^function ${name}\\([^)]*\\) \\{[\\s\\S]*?^\\}$`, 'm'))[0];
const PAGE = [line('savesHead'), line('bigSave'), line('slotCover'), ...['blocks', 'rootCard', 'noSavesLine', 'savesWait', 'saveBadgeInfo', 'savePlace', 'miniSlot', 'pageSaves'].map(fn)].join('\n');

const GAMES = [{ id: 'sm64', copies: 2, size: 2048, state: 'up-to-date', newest: { when: 1, device: 'PC' } }];

// The Saves page's HTML with this overview (null: not read yet), and whether it asked for the list.
function savesPage(overview) {
  const asked = [];
  const context = {
    S: { savesAll: overview, account: { signedIn: true, used: 0, quota: 300 * 1024 * 1024 }, library: { sm64: { name: 'Super Mario 64' } }, running: new Set() },
    loadSavesAll: () => asked.push(true),
    parentId: (id) => id,
    byId: (id) => ({ id, name: 'Super Mario 64' }),
    pic: (u) => `<img src="${u}">`,
    esc: (s) => String(s),
    t: (s) => s,
    tf: (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]),
    tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n),
    fmtB: (n) => `${n} B`,
    ago: () => 'just now',
    whenText: () => 'today',
    CARD_ICON: '<svg width="20" height="20"></svg>',
    CLOUD_ICON: '<svg></svg>',
  };
  const html = runInNewContext(`${PAGE}\npageSaves()`, context);
  return { html, asked: asked.length > 0 };
}

const count = (html, re) => (html.match(re) || []).length;
function head(html) {
  const start = html.indexOf('<div class="head">');
  return html.slice(start, html.indexOf('</div></div>', start) + '</div></div>'.length);
}

test('before the list is read, the page asks for it and shows no Loading line', () => {
  const { html, asked } = savesPage(null);
  assert.ok(asked);
  assert.doesNotMatch(html, /class="loading"|Loading…/);
});

test('before the list is read, the page shows its own shape', () => {
  const { html } = savesPage(null);
  assert.match(html, /^<div class="page saves-page waiting"/);
  assert.equal(count(html, /class="mc[ "]/g), 2);
  assert.match(html, /<b>Backup Folder<\/b>/);
  assert.equal(count(html, /class="slot"/g), 6);
});

test('the heading is the same before and after the list comes in', () => {
  const waiting = head(savesPage(null).html), loaded = head(savesPage({ games: GAMES, root: 'C:/Games/.backups' }).html);
  assert.match(waiting, /<h1>Saves<\/h1>/);
  assert.equal(waiting, loaded);
});

test('screen readers hear the page is busy only until the list is in', () => {
  assert.match(savesPage(null).html, /aria-busy="true"/);
  assert.doesNotMatch(savesPage({ games: GAMES, root: 'C:/Games/.backups' }).html, /aria-busy|waiting/);
});

// Every rule inside `@media (prefers-reduced-motion:reduce){…}` blocks, as [selectors, declarations].
function reducedMotionRules() {
  const blocks = [...appCss.matchAll(/@media ?\(prefers-reduced-motion: ?reduce\) ?\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)].map((m) => m[1]);
  const rules = blocks.flatMap((b) => [...b.matchAll(/([^{}]+)\{([^{}]*)\}/g)]);
  return rules.map((r) => [r[1].split(',').map((x) => x.trim()), r[2]]);
}

test('the bars stand still for players who ask for less motion', () => {
  const still = reducedMotionRules().some(([sel, decl]) => sel.includes('.waiting .bar') && /animation:none/.test(decl));
  assert.ok(still);
});
