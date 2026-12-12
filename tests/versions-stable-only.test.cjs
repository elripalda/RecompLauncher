const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js'), phone = read('phone.js');

// shownRels, relChipsNeeded and setStableOnly out of app.js, the way the player's Versions list
// uses them. setStableOnly reads S and calls saveUi, so it is grabbed with the test's own ones.
function grab(name, end, S, saveUi) {
  const start = app.indexOf(`function ${name}(`);
  const stop = app.indexOf(end, start);
  assert.ok(start >= 0 && stop > start);
  const relKey = (tag) => String(tag || '').replace(/^v/i, '').toLowerCase();
  return new Function('relKey', 'S', 'saveUi', `${app.slice(start, stop)} return ${name};`)(relKey, S, saveUi);
}
const shownRels = grab('shownRels', '// One release in the Updates tab as a drawer.');
const relChipsNeeded = grab('relChipsNeeded', '// The two chips on top of the release drawers');

const nightly = (n) => ({ tag_name: `nightly-${n}`, prerelease: true });
const tags = (l) => l.map((x) => x.tag_name);
// Longshot: 52 nightlies, then v3.2.0 and older stable releases.
const longshot = [...Array.from({ length: 52 }, (_, i) => nightly(1077 - i)), { tag_name: 'v3.2.0-draft', draft: true }, { tag_name: 'v3.2.0' }, { tag_name: 'v3.1.1' }];

test('stable only keeps the list to real releases', () => {
  assert.deepEqual(tags(shownRels(longshot, 10, undefined, true)), ['v3.2.0', 'v3.1.1']);
});

test('the installed release shows on stable only too, in date order', () => {
  assert.deepEqual(tags(shownRels(longshot, 10, 'nightly-1040', true)), ['nightly-1040', 'v3.2.0', 'v3.1.1']);
  assert.deepEqual(tags(shownRels(longshot, 10, 'v3.1.1', true)), ['v3.2.0', 'v3.1.1']);
});

test('stable only caps the list at the same number of rows', () => {
  const stables = Array.from({ length: 14 }, (_, i) => ({ tag_name: `v2.${14 - i}.0` }));
  const list = [nightly(3), stables[0], nightly(2), ...stables.slice(1)];
  assert.equal(shownRels(list, 10, undefined, true).length, 10);
  assert.equal(shownRels(list, 10, undefined, false).length, 10);
});

test('the chips are offered only when the list has both kinds', () => {
  assert.equal(relChipsNeeded(longshot), true);
  assert.equal(relChipsNeeded([{ tag_name: 'v1.0' }, { tag_name: 'v1.1' }]), false);
  assert.equal(relChipsNeeded(Array.from({ length: 5 }, (_, i) => nightly(9 - i))), false);
  assert.equal(relChipsNeeded([]), false);
});

test('turning the chips writes the pick per game, and off takes it out', async () => {
  const patches = [];
  const S = { settings: { ui: {} } };
  const saveUi = (p) => { patches.push(p); Object.assign(S.settings.ui, p); return Promise.resolve(); };
  const setStableOnly = grab('setStableOnly', '// The chips are worth showing', S, saveUi);
  await setStableOnly('longshot', true);
  await setStableOnly('hopper', true);
  await setStableOnly('longshot', false);
  assert.deepEqual(patches.map((p) => p.stable_only), [{ longshot: true }, { longshot: true, hopper: true }, { hopper: true }]);
});

test('the phone and the desktop pass the pick the same way', () => {
  assert.match(app, /shownRels\(r\.list, 10, inst && inst\.tag, on\)/);
  assert.match(phone, /shownRels\(r\.list, 15, lib && lib\.tag, on\)/);
  assert.match(app, /case 'rel-channel': await setStableOnly\(id, !!el\.dataset\.on\); return showTab\(S\.tab\);/);
  assert.match(phone, /case 'rel-channel': buzz\(\); await setStableOnly\(id, !!b\.dataset\.on\); return relsSheet\(id\);/);
});

// relPickOn out of app.js with the two it calls (stableOnly, relChipsNeeded), on a saved pick.
function grabPick(S) {
  const start = app.indexOf('function stableOnly(');
  const stop = app.indexOf('// The two chips on top of the release drawers', start);
  assert.ok(start >= 0 && stop > start);
  return new Function('S', 'saveUi', `${app.slice(start, stop)} return relPickOn;`)(S, () => Promise.resolve());
}

test('a saved Stable Only pick never empties a list of only nightlies', () => {
  const relPickOn = grabPick({ settings: { ui: { stable_only: { longshot: true } } } });
  const nightlies = Array.from({ length: 12 }, (_, i) => nightly(1077 - i));
  assert.equal(relPickOn('longshot', nightlies), false);
  assert.deepEqual(tags(shownRels(nightlies, 10, undefined, relPickOn('longshot', nightlies))), tags(nightlies.slice(0, 10)));
  // With both kinds in the list, the saved pick still holds.
  assert.equal(relPickOn('longshot', longshot), true);
  assert.equal(relPickOn('hopper', longshot), false);
});

test('the phone and the desktop take the pick through relPickOn', () => {
  assert.match(app, /const on = relPickOn\(id, r\.list\);/);
  assert.match(phone, /const on = relPickOn\(id, r && r\.list\);/);
});
