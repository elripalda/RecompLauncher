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
