// The phone's Updates sheet (Android): the production relsSheet out of phone.js, with the window's
// helpers given by the test. sheet() records what it draws and counts the sheets opened, as
// phone.js' own does with P.sheetN.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const fn = (name) => { const i = phone.indexOf(`  function ${name}(`); assert.ok(i > 0, name); return phone.slice(i, phone.indexOf('\n  }\n', i) + 4); };
const constLine = (name) => phone.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0].replace(/^ {2}const /, 'globalThis.');

const id = 'mkw-recomp';
const repo = 'adriadam10/mkw-recomp';
const older = [{ tag_name: 'v0.1.11', body: 'First race.' }];

// The sheet with the releases the window has (`rels`), and how many times it was drawn.
function updatesSheet(rels) {
  const drawn = [];
  const P = { sheet: false, sheetN: 0 };
  const c = vm.createContext({
    P, S: { library: {}, os: 'android', rels: { [repo]: rels } },
    appOf: () => ({ id, repo, name: 'Mario Kart World' }),
    relsFor: () => rels, relPickOn: () => false, relChipsNeeded: () => false,
    shownRels: (list) => list, sameTag: (x, y) => x === y, apkIn: () => true,
    esc: String, t: (x) => x, md: (x) => x, date: (x) => x || '', ic: () => '',
    sheet: (html) => { P.sheet = true; P.sheetN++; drawn.push(html); },
  });
  vm.runInContext([fn('relsSheet'), constLine('relsShowing'), fn('redrawRelsWhenRead')].join('\n'), c);
  return { c, P, drawn };
}

test('a read that ends after another sheet opened leaves that sheet as it is', async () => {
  let done;
  const wait = new Promise((ok) => { done = ok; });
  const { c, P, drawn } = updatesSheet({ loading: true, list: older, wait });
  c.relsSheet(id);
  P.sheetN++;
  done();
  await wait;
  assert.equal(drawn.length, 1);
});

test('a read that ends while the sheet is still open draws it again', async () => {
  let done;
  const rels = { loading: true, list: older };
  rels.wait = new Promise((ok) => { done = ok; });
  const { c, drawn } = updatesSheet(rels);
  c.relsSheet(id);
  rels.loading = false;
  done();
  await rels.wait;
  assert.equal(drawn.length, 2);
});

test('a list that couldn\'t be read keeps its releases and says so above them', () => {
  const { c, drawn } = updatesSheet({ list: older, error: 'Can\'t reach GitHub right now.' });
  c.relsSheet(id);
  assert.match(drawn[0], /Can't reach GitHub right now\.<\/p><div class="ph-rels">.*First race\./s);
});
