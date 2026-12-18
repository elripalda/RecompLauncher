// The Screenshots page names its folder with the slash the player's system uses.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const js = fs.readFileSync(path.join(__dirname, '..', 'ui', 'app.js'), 'utf8');
const line = js.split('\n').find((l) => l.startsWith('const shotsWhere = '));
const shotsWhere = (os, text) => new Function('S', `${line}; return shotsWhere;`)({ os })(text);
const de = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'ui', 'i18n', 'de.json'), 'utf8'));
const EN = "F12, or View + RB on a controller, while you play. They're kept in Pictures\\RecompLauncher.";

test('Windows keeps the backslash', () => {
  assert.equal(shotsWhere('windows', EN), EN);
});

test('Linux and macOS get a forward slash', () => {
  assert.ok(shotsWhere('linux', EN).endsWith('Pictures/RecompLauncher.'));
  assert.ok(shotsWhere('macos', EN).endsWith('Pictures/RecompLauncher.'));
});

test('a translation gets the forward slash too', () => {
  const out = shotsWhere('linux', de[EN]);
  assert.ok(out.includes('Pictures/RecompLauncher'));
  assert.ok(!out.includes('Pictures\\RecompLauncher'));
});

// The page names the folder the core gave (S.pictures); this line is for when it gave none.
test('the Screenshots page passes its line through it when the core named no folder', () => {
  const page = js.match(/^function pageShots\([^]*?^}/m)[0];
  const S = { os: 'linux', settings: {}, pictures: '', allShots: [], shotsGame: '', library: {} };
  const deps = { t: (s) => s, tf: (s) => s, esc: String, MI: { shot: '' }, uniq: (a) => [...new Set(a)], fmtNum: String, shotList: () => [], fileSrc: (p) => p, when: () => '' };
  const html = new Function('S', ...Object.keys(deps), `${line}; ${page}; return pageShots();`)(S, ...Object.values(deps));
  assert.ok(html.includes('Pictures/RecompLauncher.'));
});
