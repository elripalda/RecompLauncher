const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (src, start) => src.match(new RegExp(`^${start}.*$`, 'm'))[0];
const tvPickVersion = tv.match(/^ {2}function pickVersion\([^]*?^ {2}}/m)[0];

// One game in three versions. The store recommends the Windows-only one, for a reason that is only
// true of it.
const WHY = 'Easy Setup · Most downloaded';
const APPS = [
  { id: 'win', name: 'Win Recomp', title: 'zelda', os: ['windows'], downloads: 900 },
  { id: 'lin', name: 'Lin Recomp', title: 'zelda', os: ['windows', 'linux'], downloads: 500 },
  { id: 'old', name: 'Old Recomp', title: 'zelda', os: ['windows', 'linux'], downloads: 100 },
];
const CAT = { titles: [{ id: 'zelda', name: 'Zelda', pc: ['win', 'lin', 'old'], pick: 'pc:win', why: WHY, suggest: true }] };

function ctx(os) {
  const sheets = [];
  const c = vm.createContext({
    S: { cat: CAT, os, library: {}, builds: {}, running: new Set(), settings: { ui: {} } },
    TV: { sheet: {} }, sheets, root: null, $: () => null, focus: () => {},
    all: () => APPS.map((a) => Object.assign({}, a)),
    wearEdition: () => {}, addGameApps: () => {}, sfold: (s) => String(s).toLowerCase(),
    byDl: (x, y) => (y.downloads || 0) - (x.downloads || 0),
    forOS: (a) => a.os.includes(os),
    recompName: (v) => v.name, packLine: () => '', packTag: () => '', devOf: () => null,
    recompPlaytime: () => null, updatedSay: () => '', OS_SHORT: () => [], OS_NAME: {}, osIcon: () => '', verIcon: () => '',
    pic: () => '', runScore: () => '', TICK: () => '', playedFor: () => '', fmtN: String,
    sheet: (title, items) => sheets.push(items),
    t: (s) => s, tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]), esc: (s) => String(s),
  });
  const src = [line(app, 'let IDX = '), line(app, 'let LISTED = '), fn(app, 'delisted'), fn(app, 'index'), app.match(/^const verGroup = [^]*?^};/m)[0], line(app, 'const pickWhy = '), fn(app, 'verRow'), fn(app, 'betterOf'), fn(app, 'betterNote'), tvPickVersion].join('\n');
  vm.runInContext(src, c);
  c.byId = (id) => vm.runInContext('index()', c).ids.get(id);
  return c;
}
const group = (c) => vm.runInContext("index().titles.get('zelda')", c);
const bpRecommendedLine = (c) => {
  vm.runInContext("pickVersion('old')", c);
  const g = group(c);
  return c.sheets.at(-1)[g.list.findIndex((v) => v.id === g.pick)].sub;
};
const desktopRow = (c, id) => vm.runInContext(`verRow(byId('${id}'), 'old', index().titles.get('zelda'))`, c);

test('on a PC that can\'t run the store\'s pick, another version is Recommended', () => {
  assert.equal(group(ctx('linux')).pick, 'lin');
});

test('Big Picture: a fallback Recommended version shows no reason', () => {
  assert.equal(bpRecommendedLine(ctx('linux')), 'Recommended · 500 downloads');
});

test('Big Picture: the store\'s own pick shows its reason', () => {
  assert.equal(bpRecommendedLine(ctx('windows')), `Recommended · 900 downloads · ${WHY}`);
});

test('desktop: a fallback Recommended version is marked, with no reason', () => {
  const row = desktopRow(ctx('linux'), 'lin');
  assert.match(row, /vtag rec/);
  assert.doesNotMatch(row, /v-why/);
  assert.doesNotMatch(row, /Easy Setup/);
});

test('desktop: the store\'s own pick shows its reason', () => {
  const row = desktopRow(ctx('windows'), 'win');
  assert.match(row, /vtag rec/);
  assert.match(row, new RegExp(`<small class="v-why" title="${WHY}">${WHY}</small>`));
});

test('desktop: a better version that is only the fallback isn\'t given the store pick\'s reason', () => {
  const c = ctx('linux');
  c.S.library.old = { id: 'old' };
  const note = vm.runInContext("betterNote(byId('old'))", c);
  assert.match(note, /Lin Recomp is the version of Zelda most players should use now\./);
  assert.doesNotMatch(note, /Easy Setup/);
});

test('desktop: a better version that is the store\'s pick says the store\'s reason', () => {
  const c = ctx('windows');
  c.S.library.old = { id: 'old' };
  assert.match(vm.runInContext("betterNote(byId('old'))", c), new RegExp(WHY));
});
