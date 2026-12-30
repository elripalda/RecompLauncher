// Where the web view can't play a sound (S.noSound), the Sounds setting stays on the page, greyed
// out and saying why, in Settings on the desktop and in Big Picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = ui('app.js'), tv = ui('tv.js');

const WHY = /Sounds can&#39;t play: GStreamer&#39;s base or good plugins are missing\./;
const USUAL = /The start-up sound and a soft click as you move around/;

// What both pages ask for, stood in for.
const shared = (noSound) => ({
  S: { os: 'linux', settings: { sounds: true }, noSound, library: {}, libs: [], monitors: [], setup: {}, setTab: 'bigpicture' },
  t: (s) => s, tf: (s) => s, tc: (s) => s, tn: (n, s) => s, N_: (s) => s,
  esc: (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;'),
});
const nothing = () => '';

// Settings' Big Picture page on the desktop: its Sounds row, drawn by the page's own code.
function desktopRow(noSound) {
  const c = vm.createContext({
    ...shared(noSound), okMark: nothing, ownedGames: () => [], devAllowed: () => false,
    SET_SECTIONS: [['bigpicture', 'Big Picture']], SET_ICONS: {}, monitorPicked: () => null, monitorName: nothing,
  });
  vm.runInContext(app.match(/^function pageSettings\([^]*?^}/m)[0], c);
  return c.pageSettings().match(/<div class="set-row[^"]*"><div class="k"><b>Sounds<\/b>.*?<\/button><\/div>/)[0];
}

// Big Picture's settings: its Sounds row.
function tvRow(noSound) {
  const c = vm.createContext({
    ...shared(noSound), backdrop: nothing, bar: nothing, region: (html) => html, pageHead: nothing, svg: nothing,
    langName: nothing, clockRow: nothing, hideNameItem: nothing, startAtLoginNote: nothing, touchHere: () => false, sponsAccountOff: () => false, onThis: (pc) => pc, shares: () => false, usageText: () => '', statsText: () => '', hints: nothing, buildsAloneNote: nothing, HEART: '',
  });
  c.window = c;
  c.monitorPicked = () => null;
  vm.runInContext(tv.match(/^  function pageSettings\([^]*?^  }/m)[0], c);
  return c.pageSettings().match(/<button[^>]*data-key="s:sounds".*?<\/button>/)[0];
}

test('desktop: the Sounds switch works where sounds can play', () => {
  const row = desktopRow(false);
  assert.match(row, USUAL);
  assert.match(row, /aria-checked="true"/);
  assert.doesNotMatch(row, /disabled| na\b/);
});

test('desktop: greyed out with the reason where no sound can play', () => {
  const row = desktopRow(true);
  assert.match(row, /class="set-row na"/);
  assert.match(row, WHY);
  assert.match(row, /aria-checked="false"[^>]* disabled/);
});

test('Big Picture: the Sounds row works where sounds can play', () => {
  const row = tvRow(false);
  assert.match(row, USUAL);
  assert.match(row, /data-toggle="sounds" data-sw="1"/);
  assert.doesNotMatch(row, /disabled| na\b/);
});

test('Big Picture: greyed out with the reason, and nothing to press, where no sound can play', () => {
  const row = tvRow(true);
  assert.match(row, /class="tv-item na"/);
  assert.match(row, WHY);
  assert.match(row, /aria-disabled="true"/);
  assert.doesNotMatch(row, /data-toggle/);
});
