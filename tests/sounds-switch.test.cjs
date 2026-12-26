// Where the web view can't play a sound (S.noSound), Big Picture is silent and leaves out its Sounds
// switch, and so does Settings on the desktop.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').replace(/\r\n/g, '\n');
const pageSettings = app.match(/^function pageSettings\([^]*?^}/m)[0];

// Settings' Big Picture page on the desktop, drawn by the page's own code.
function bigPicture(noSound) {
  const c = vm.createContext({
    S: { settings: {}, library: {}, libs: [], monitors: [], setTab: 'bigpicture', view: 'settings', noSound },
    t: (s) => s, tf: (s) => s, tc: (s) => s, esc: String, okMark: () => '', ownedGames: () => [], devAllowed: () => false,
    SET_SECTIONS: [['bigpicture', 'Big Picture']], SET_ICONS: {}, monitorPicked: () => null, monitorName: () => '',
  });
  vm.runInContext(pageSettings, c);
  return c.pageSettings();
}

test('Settings has the Sounds switch where Big Picture can play them', () => {
  assert.match(bigPicture(false), /aria-label="Sounds in Big Picture mode"/);
});

test('no Sounds switch where the web view cannot play a sound', () => {
  const html = bigPicture(true);
  assert.doesNotMatch(html, /Sounds/);
  assert.match(html, /Start in Big Picture mode/, 'the rest of the page is there');
});
