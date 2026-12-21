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
  const run = new Function('S', 't', 'looksHere', 'BETA_MARK', 'window', `${hasSettings}; ${gameTabs}; return gameTabs;`);
  return run(S, (x) => x, () => false, () => '', {})({ id: 'g', repo: 'dev/g' }).map(([key]) => key);
}
const EMPTY = { needs: null, settings: [], actions: [] };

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
const entry = tv.match(/\.\.\.\((.*?) \? \[\{ label: t\('Game settings'\)/)[1];
function shows(condition, setup, shaders, os = 'windows') {
  const run = new Function('S', 'g', 'id', 'looksHere', 'ios', `${hasSettings}; const su = S.setup[id]; return !!(${condition});`);
  return run({ setup: { g: setup } }, { id: 'g' }, 'g', () => shaders, () => os === 'ios');
}

test('Big Picture: no Game settings button on an iPhone, where a game\'s settings are out of reach', () => {
  assert.equal(shows(button, { ...EMPTY, settings: [{ id: 'res' }] }, true, 'ios'), false);
});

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
