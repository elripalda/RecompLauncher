// Grid art on phones: the phone layout's Home rows and Library, and the phone's own Big Picture
// (its Home shelf and rows, and its Library), can show each game's wide Grid picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.css'), 'utf8');
const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');

// The wide tile helpers, run on their own with stand-ins for the page's pieces.
function helpers(ui = {}) {
  const start = phone.indexOf('  const gridUrl = ');
  const end = phone.indexOf('  const coverBox = ');
  assert.ok(start > 0 && end > start, 'gridUrl and wideBox sit just before coverBox');
  const ctx = {
    ui: () => ui,
    esc: (s) => String(s),
    media: (u) => 'M:' + u,
    sharpOf: (u, css) => u + '@' + css,
    img: (u) => `<img src="${u}">`,
    heroUrl: (a, css) => (a.hero ? 'M:' + a.hero + '@' + css : ''),
    easyDot: () => '',
    packFour: () => '', gridOf: (a) => a.grid || '',
    window: { devicePixelRatio: 1 },
  };
  vm.runInNewContext(phone.slice(start, end) + ';this.gridUrl = gridUrl; this.wideBox = wideBox;', ctx);
  return ctx;
}

test('a wide tile shows the Grid picture, with nothing drawn over it', () => {
  const h = helpers();
  const box = h.wideBox({ name: 'Dusklight', grid: 'g.jpg', hero: 'h.jpg' });
  assert.match(box, /class="ph-cover wide /);
  assert.match(box, /<img src="M:g\.jpg@240">/);
  assert.doesNotMatch(box, /class="cap"/);
});

test('without a Grid picture it shows the background, with the name along its foot', () => {
  const h = helpers();
  const box = h.wideBox({ name: 'Dusklight', hero: 'h.jpg' });
  assert.match(box, /<img src="M:h\.jpg@240">/);
  assert.match(box, /<b class="cap" dir="auto">Dusklight<\/b>/);
  // Covers Only: no name, there either.
  assert.doesNotMatch(helpers({ hide_names: true }).wideBox({ name: 'Dusklight', hero: 'h.jpg' }), /class="cap"/);
});

test('Covers Only turned on or off draws the tabs again, so the names on wide tiles follow it', async () => {
  const from = phone.indexOf('  async function flip(b)');
  const drawn = [];
  const c = vm.createContext({
    P: {}, bp: null, buzz() {}, drawn,
    saveUi: async (patch) => { drawn.push(patch.hide_names); },
    applyLook: () => drawn.push('look'), refresh: () => drawn.push('refresh'),
  });
  vm.runInContext(phone.slice(from, phone.indexOf('\n  }\n', from) + 4), c);
  await c.flip({ dataset: { sw: 'bare' }, getAttribute: () => 'false', setAttribute() {} });
  assert.deepEqual(drawn, [true, 'look', 'refresh'], 'saved first, then drawn with it');
});

test('the phone layout: Home Rows and a Wide Library view, kept with the settings', () => {
  assert.match(phone, /rows: \(\) => \(ui\(\)\.phone_rows === 'wide' \? 'wide' : 'covers'\)/);
  assert.match(phone, /libview: \(\) => \(\['list', 'wide'\]\.includes\(ui\(\)\.phone_libview\)/);
  assert.match(phone, /card\(a, sub \? sub\(a\) : null, pref\.rows\(\) === 'wide'\)/);
  assert.match(phone, /data-act="libview" data-v="\$\{k\}"/);
  assert.match(phone, /if \(key === 'rows'\) \{ await save\('phone_rows', i \? 'wide' : null\)/);
  assert.match(phone, /if \(key === 'libview'\) \{ await save\('phone_libview', \[null, 'wide', 'list'\]\[i\]/);
});

test("the phone's Big Picture follows the full one's Home Row and Library View", () => {
  assert.match(phone, /const bpDockWide = \(\) => ui\(\)\.tv_dock === 'wide';/);
  assert.match(phone, /const BP_VIEWS = \['', 'wide', (?:'list', )?'flow'\];/);
  assert.match(phone, /<div class="ph-bpshelf\$\{wide \? ' wide' : ''\}"/);
  assert.match(phone, /case 'dockview': buzz\('tab'\); await save\('tv_dock', bpDockWide\(\) \? null : 'wide'\)/);
});

test('wide tiles keep the Grid shape, also on web engines without aspect-ratio', () => {
  assert.match(css, /\.ph-cover\.wide\{aspect-ratio:920\/430;/);
  assert.match(css, /\.ph-cover\.wide\{padding-top:46\.74%\}/);
  // A wide card in the Library grid takes its column's width, not the row's fixed one.
  assert.match(css, /\.ph-grid\.wide \.ph-gcard\.wide\{width:auto\}/);
});
