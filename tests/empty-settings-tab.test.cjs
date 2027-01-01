const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const gameTabs = app.match(/^function gameTabs\([^]*?^}/m)[0];
const hasSettings = app.match(/^const hasSettings = .*$/m)[0];

// The tabs on an installed game's page, by their keys, for what game_setup answered.
function tabs(setup, easy = []) {
  const S = { tab: 'overview', library: { g: { id: 'g' } }, setup: { g: setup }, easy: new Set(easy), mods: {} };
  const run = new Function('S', 't', 'looksHere', 'BETA_MARK', 'settingsWord', 'window', `${hasSettings}; ${gameTabs}; return gameTabs;`);
  return run(S, (x) => x, () => false, () => '', () => 'Game settings', {})({ id: 'g', repo: 'dev/g', added: '2026-10-26' }).map(([key]) => key);
}
const EMPTY = { needs: null, settings: [], actions: [] };

test('a game from the catalog has the Updates tab', () => {
  assert.ok(tabs(EMPTY).includes('updates'));
});

test('no Game settings tab when the setup file has nothing for it', () => {
  assert.ok(!tabs(EMPTY).includes('settings'));
});

test('the tab shows for a game that needs the player\'s copy', () => {
  assert.ok(tabs({ ...EMPTY, needs: 'Your disc' }).includes('settings'));
});

test('the tab shows for a game with settings', () => {
  assert.ok(tabs({ ...EMPTY, settings: [{ id: 'res' }] }).includes('settings'));
});

test('the tab shows for a game with only buttons', () => {
  assert.ok(tabs({ ...EMPTY, actions: [{ id: 'saves' }] }).includes('settings'));
});

test('an Easy Setup game keeps the tab while its setup loads', () => {
  assert.ok(tabs('loading', ['g']).includes('settings'));
});

test('no tab for a game without a setup file', () => {
  assert.ok(!tabs(null).includes('settings'));
});

// Big Picture: the conditions its Game settings button and its Options entry are drawn on.
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const button = tv.match(/^ *(.*) \? btn\('g-set', /m)[1];
const entry = tv.match(/\.\.\.\((.*?) \? \[\{ label: settingsWord\(id\)/)[1];
// Big Picture's Game settings page of a game with nothing to set, and this about its shaders.
function settingsPage(looks, failed = false) {
  const src = tv.match(/^  function pageGameSettings\([^]*?^  }/m)[0];
  const Looks = { defs: () => ({ looks: [] }), failed: () => failed };
  const env = {
    S: { os: 'windows', setup: { g: { ...EMPTY, actions: [] } }, looks: { g: looks }, library: {} }, Looks, window: { Looks }, looksHere: () => true,
    byId: () => ({ id: 'g', name: 'G' }), loadSetup() {}, loadLooks() {}, tvSettingRows: () => [], t: String, tf: String, esc: String, svg: () => '',
    backdrop: () => '', gameBar: () => '', region: String, pageHead: (title, sub) => sub, hints: () => '', settingName: String, changeDot: () => '',
  };
  return new Function(...Object.keys(env), `${src}\nreturn pageGameSettings('g');`)(...Object.values(env));
}

test('Big Picture says why a game can\'t have shaders, on a row a controller reaches', () => {
  const html = settingsPage({ ok: false, why: 'This game draws with Metal.' });
  assert.match(html, /data-f data-key="gs:__look"><span class="k">Shaders aren't available for this game<small>This game draws with Metal\.<\/small>/);
  assert.doesNotMatch(html, /Nothing to set for this game/);
});

test('Big Picture says when the shaders didn\'t load', () => {
  assert.match(settingsPage(undefined, true), /Shaders didn't load<small>Restart the launcher to try again\./);
});

function shows(condition, setup, shaders) {
  const run = new Function('S', 'g', 'id', 'looksHere', `${hasSettings}; const su = S.setup[id]; return !!(${condition});`);
  return run({ setup: { g: setup } }, { id: 'g' }, 'g', () => shaders);
}

for (const [name, condition] of [['button', button], ['Options entry', entry]]) {
  test(`Big Picture: no Game settings ${name} with nothing to set and no shaders`, () => {
    assert.equal(shows(condition, EMPTY, false), false);
  });

  test(`Big Picture: the Game settings ${name} shows for a game with settings`, () => {
    assert.equal(shows(condition, { ...EMPTY, settings: [{ id: 'res' }] }, false), true);
  });

  test(`Big Picture: the Game settings ${name} shows where shaders work`, () => {
    assert.equal(shows(condition, EMPTY, true), true);
  });
}

test('a page without shaders to pick doesn\'t say how to fine-tune one', () => {
  assert.match(settingsPage({ ok: true, look: '', amount: 50 }), /Press Home while you play/);
  assert.doesNotMatch(settingsPage({ ok: false, why: 'This game draws with Metal.' }), /Press Home while you play/);
});
