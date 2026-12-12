const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), phone = read('phone.js');

// shownRels out of app.js: which releases a Versions list shows.
function load() {
  const start = app.indexOf('function shownRels(list, max, have, onlyStable) {');
  const end = app.indexOf('// One release in the Updates tab as a drawer.');
  assert.ok(start >= 0 && end > start);
  const relKey = (tag) => String(tag || '').replace(/^v/i, '').toLowerCase();
  return new Function('relKey', `${app.slice(start, end)} return shownRels;`)(relKey);
}
const nightly = (n) => ({ tag_name: `nightly-${n}`, prerelease: true });
const tags = (l) => l.map((x) => x.tag_name);
// Longshot: 52 nightlies, then v3.2.0 and older stable releases.
const longshot = [...Array.from({ length: 52 }, (_, i) => nightly(1077 - i)), { tag_name: 'v3.2.0-draft', draft: true }, { tag_name: 'v3.2.0' }, { tag_name: 'v3.1.1' }];

test('the newest stable release follows the newest ten when nightlies push it out', () => {
  const out = load()(longshot, 10);
  assert.equal(out.length, 11);
  assert.deepEqual(tags(out.slice(0, 10)), tags(longshot.slice(0, 10)));
  assert.equal(out[10].tag_name, 'v3.2.0');
});

test('the installed release shows too, in date order', () => {
  const out = load()(longshot, 10, 'nightly-1040');
  assert.deepEqual(tags(out.slice(10)), ['nightly-1040', 'v3.2.0']);
  assert.equal(load()(longshot, 10, 'v3.1.1').at(-1).tag_name, 'v3.1.1');
});

test('nothing is added when they are already there', () => {
  const list = [nightly(3), { tag_name: 'v1.1' }, nightly(2), { tag_name: 'v1.0' }];
  assert.deepEqual(tags(load()(list, 10, 'v1.0')), tags(list));
  assert.deepEqual(tags(load()(list, 2, '1.1')), ['nightly-3', 'v1.1']);
});

test('drafts never show, and a list of only pre-releases stays the newest ten', () => {
  const only = Array.from({ length: 30 }, (_, i) => nightly(100 - i));
  assert.equal(load()(only, 10).length, 10);
  assert.ok(!tags(load()(longshot, 60)).includes('v3.2.0-draft'));
});

test('the phone and the desktop use the same list', () => {
  assert.match(app, /shownRels\(r\.list, 10, inst && inst\.tag, on\)/);
  assert.match(phone, /shownRels\(r\.list, 15, lib && lib\.tag, on\)/);
});
