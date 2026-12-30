// Settings > Controllers, drawn from the real file: what to do when Steam's Desktop Layout presses keys too.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const pageSettings = app.match(/^function pageSettings\([^]*?^}/m)[0];

function controllersPage(pads) {
  const none = () => '';
  const c = vm.createContext({
    S: { settings: {}, libs: [], library: {}, setTab: 'pads', pads },
    SET_SECTIONS: [['pads', 'Controllers']], SET_ICONS: {},
    t: (s) => s, esc: String, okMark: none, pageHead: none, ownedGames: () => [], buttonGuide: () => [],
  });
  vm.runInContext(pageSettings, c);
  return c.pageSettings();
}
const tip = /Steam's Desktop Layout is pressing keys too\. Hold Menu in the game to switch it off, or start the game from Steam\./;

test('with a Steam controller, Settings says why a button does two things in a game and what to do', () => {
  assert.match(controllersPage([{ name: 'Steam Deck', kind: 'steam' }]), tip);
});

test('another controller, or none, gets no word about Steam\'s layout', () => {
  assert.doesNotMatch(controllersPage([{ name: 'DualSense', kind: 'ps' }]), tip);
  assert.doesNotMatch(controllersPage([]), tip);
});
