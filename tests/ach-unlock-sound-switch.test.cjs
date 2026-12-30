// Where the web view can't play a sound (S.noSound), the toast plays no chime (ach.rs), so the
// Achievements tab leaves out the switch for it, as Big Picture and the phone do with Sounds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../ui/achievements.js'), 'utf8');

// The Achievements tab of one game, drawn by the page's own code.
function tab(noSound) {
  const game = { allowed: true, unlocks: [], unlocked: [], sound: true };
  const ctx = vm.createContext({
    window: {}, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    S: { view: 'game', arg: 'g', tab: 'ach', library: {}, settings: {}, account: {}, noSound, ach: { allowed: true, games: { g: game }, log: {}, mem: {}, rule: {} } },
    T: { event: { listen() {} } },
    invoke: async () => game,
    document: { addEventListener() {}, querySelectorAll: () => [], querySelector: () => null },
    t: (s) => s, tf: (s) => s, tn: (n, one, many) => many, N_: (s) => s, esc: String,
    $: () => null, byId: () => null, refreshGame() {}, render() {}, devOn: () => false,
  });
  vm.runInContext(code, ctx);
  return ctx.window.achBody({ id: 'g' });
}

test('the Unlock Sound switch shows where the chime can play', () => {
  assert.match(tab(false), /data-ach="sound"/);
});

test('no Unlock Sound switch where the web view cannot play a sound', () => {
  const html = tab(true);
  assert.doesNotMatch(html, /Unlock Sound|data-ach="sound"/);
  assert.match(html, /No achievements for this game yet\./, 'the rest of the tab is there');
});
