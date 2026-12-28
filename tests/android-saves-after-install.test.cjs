// Android: a game that keeps its saves in its own folders says how to reach them (its save door).
// That was only asked at start and when the launcher came back to the front, so a game played right
// after its install had no cloud saves for that first time.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const installEvent = app.match(/^onInstall\(\(\{ payload: p \}\) => \{[^]*?^\}\);/m)[0];

// The launcher's own end of an install, on a phone or a PC: how often it looked at what's installed.
function looksAfter(os, phase, hidden = false) {
  const S = { os, library: {}, updates: {}, jobs: {}, mods: {}, setup: {}, recent: [], easy: new Set(), afterUpd: new Set() };
  let ended, looks = 0;
  const c = vm.createContext({
    S, document: { hidden }, window: {}, ENDED: {}, DLSPD: {}, setTimeout() {}, console,
    t: (s) => s, tf: (s) => s, toast() {}, render() {}, cleanMsg: String, blocked: () => false,
    modsFreeAgain() {}, loadDlHist() {}, forgetSetup() {}, loadNews() {}, pumpUpdates() {},
    byId: (id) => ({ id, name: id }), setupOpen: () => false, autoInstall: () => true,
    refreshState: async () => {}, invoke: async () => ({}), gameList: () => [], groupGames: () => [],
    androidSync: async () => { looks += 1; }, onInstall: (f) => { ended = f; },
  });
  vm.runInContext(installEvent, c);
  ended({ payload: { id: 'example', phase, msg: 'The download stopped.' } });
  return looks;
}

test('what is installed is looked at again once an install on a phone is done', () => {
  assert.equal(looksAfter('android', 'done'), 1);
});

test('an install that ends while the player is in another game waits for them to come back', () => {
  assert.equal(looksAfter('android', 'done', true), 0);
});

test('an install that failed changes nothing, and a PC has nothing to look at', () => {
  assert.equal(looksAfter('android', 'error'), 0);
  assert.equal(looksAfter('windows', 'done'), 0);
});
