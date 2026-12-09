const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');

// Everything the desktop's Launcher Support box is made of (as integration-ownership.test.cjs takes
// it), with the RetroAchievements rule and the note's lines that Big Picture uses too.
const block = app.match(/^\/\/ The part of recomplauncher\.json that adds each feature[^]*?^function supportCard\([^]*?^}/m)[0];
const esc = app.match(/^const esc = .*/m)[0];
// Big Picture's note, and its game page's side panel (both ways: installed, and not yet).
const tvRa = tv.match(/^  function tvRa\(a\) \{[^]*?^  \}/m)[0];
const aside = tv.match(/^    const aside = g\n[^]*?<\/aside>`;$/m)[0];

const INSTALLED = { path: '/games/game', tag: 'v1.0.0', updated_at: 1 };
const fill = (s, args) => s.replace(/\{(\w+)\}/g, (m, k) => (k in args ? String(args[k]) : m));
// The core's answer for a release whose own file sets the game up.
const OWN = { from: 'release', easy: true, tag: true, ours: [], easy_setup: 'p', settings: '', prepare: '', verified: '', saves: 'p' };
const NOTE_HEAD = 'Works with RetroAchievements (casual)';
const NOTE_LINE = 'Sign in with your RetroAchievements account from the game&#39;s own menu.';

// The window with the core's answers: `sup` what game_support gave for every game, `local` what
// support_local read again from the installed release (then the game is installed).
function ctxFor({ entry = {}, sup = null, local = null } = {}) {
  const c = vm.createContext({
    S: { library: local ? { game: INSTALLED } : {}, sup: sup ? { game: sup } : {}, supLocal: {} },
    invoke: async () => local,
    t: (s) => s, N_: (s) => s, tf: fill, curLocale: () => 'en',
    devOf: () => null,
    repoOwner: (a) => (a.repo || '').split('/')[0],
    byDev: () => '<span class="bydev"></span>',
    isSF: () => false, isLab: () => false, repoHome: (r) => `https://github.com/${r}`, repoIssues: (r) => `https://github.com/${r}/issues`,
    a: { id: 'game', name: 'Example Game', repo: 'studio/game', ...entry },
  });
  vm.runInContext(esc + '\n' + block + '\n' + tvRa, c);
  // The block starts the card's own cache empty; the installed release's answer goes in after it.
  c.S.supLocal = local ? { game: { key: vm.runInContext('supLocalKey', c)(INSTALLED), v: local } } : {};
  return c;
}
const card = (opts) => vm.runInContext('supportCard(a)', ctxFor(opts));
const noteOf = (html) => (html.match(/<div class="(?:sup|tv)-ra">[^]*?<\/p><\/div>/) || [''])[0];

// Big Picture's side panel on the game page, its other parts stood in for.
function panel(opts, installed) {
  const c = ctxFor(opts);
  Object.assign(c, { g: installed ? INSTALLED : null, bad: 0, ab: null, info: null, rows: [['Version', 'v1.0.0']], devText: 'A recomp.', facts: [['Size', '1 GB']], tvRuns: () => '<div class="tv-runs"></div>' });
  return vm.runInContext(`(() => { ${aside}\nreturn aside; })()`, c);
}

test("the desktop's Launcher Support shows the note when the developer's own file says so", () => {
  const note = noteOf(card({ sup: { ...OWN, retroachievements: true } }));
  assert.match(note, /^<div class="sup-ra"><svg class="sup-i"/);
  assert.match(note, new RegExp(`<b>${NOTE_HEAD.replace(/[()]/g, '\\$&')}</b><span>${NOTE_LINE}</span>`));
});

test('the note sits under the list of features, above the Ask box', () => {
  const html = card({ sup: { ...OWN, retroachievements: true } });
  const at = (s) => html.indexOf(s);
  assert.ok(at('class="sup-list"') < at('class="sup-ra"'));
  assert.ok(at('class="sup-ra"') < at('class="sup-ask"'), 'this setup still asks the developer for the rest');
});

test("no note when the core doesn't say so, even when the website's list does", () => {
  // The core reads the release the player has: the website's flag is for the one it lists now.
  assert.equal(noteOf(card({ entry: { retroachievements: true }, sup: OWN })), '');
  assert.equal(noteOf(card({ sup: { ...OWN, retroachievements: false } })), '');
});

test("an installed game goes by its own release's answer", () => {
  assert.equal(noteOf(card({ sup: { ...OWN, retroachievements: true }, local: { ...OWN, from: 'folder' } })), '');
  assert.notEqual(noteOf(card({ sup: OWN, local: { ...OWN, from: 'folder', retroachievements: true } })), '');
});

test('a game that is coming soon has no note', () => {
  const c = ctxFor({ entry: { soon: true }, sup: { ...OWN, retroachievements: true } });
  assert.equal(vm.runInContext('worksWithRA(a)', c), false);
  assert.equal(vm.runInContext('tvRa(a)', c), '');
});

test("Big Picture's game page ends its side panel with the same note", () => {
  for (const installed of [false, true]) {
    const html = panel({ sup: { ...OWN, retroachievements: true } }, installed);
    const note = noteOf(html);
    assert.match(note, /^<div class="tv-ra"><svg /, installed ? 'installed' : 'not installed');
    assert.ok(note.includes(`<b>${NOTE_HEAD}</b><span>${NOTE_LINE}</span>`));
    assert.ok(html.endsWith(note + '</aside>'), 'last in the panel');
  }
});

test("Big Picture's side panel has no note when the core doesn't say so", () => {
  for (const installed of [false, true]) {
    assert.equal(noteOf(panel({ entry: { retroachievements: true }, sup: OWN }, installed)), '');
  }
});
