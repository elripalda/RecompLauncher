// The iPhone simulator tour's check of what the page says about its screen against what iOS says
// (tools/ios-sim/facts.cjs): the room the page keeps at the screen's edges, and iOS's tab bar.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { check } = require('../tools/ios-sim/facts.cjs');

// An iPhone held upright on Home, its page drawn at its own size and keeping clear of everything.
// `changes` are laid over it, one part at a time (page, at, edges, room and so on).
function facts(changes = {}) {
  const page = Object.assign({ top: '59.00px', bottom: '34.00px', left: '0.00px', right: '0.00px', bar: '83.00px' }, changes.page);
  const at = Object.assign({ tab: 'home', game: false, page: false, search: false, sheet: false, bigPicture: false, wall: false }, changes.at);
  const iosFrame = {
    device: { answer: { system: 'iOS 26.2', model: 'iPhone18,3' } },
    edges: changes.edges || { answer: { top: 59, left: 0, bottom: 34, right: 0 } },
    room: changes.room || { answer: { height: 83 } },
  };
  return {
    viewport: changes.viewport || 'initial-scale=1,minimum-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover,shrink-to-fit=no',
    safeArea: changes.safeArea || { top: 59, right: 0, bottom: 34, left: 0 },
    bodyClass: changes.bodyClass || 'phone-on',
    phoneClass: changes.phoneClass || '',
    inFront: changes.inFront || '',
    page, at, iosFrame,
  };
}

test('a page that keeps clear of the safe area, with the tab bar up and its room left, has nothing wrong', () => {
  assert.deepEqual(check(facts()), { failures: [], notes: [] });
});

test('a page that keeps no room under the clock fails, in plain words', () => {
  const found = check(facts({ page: { top: '0.00px' } }));
  assert.deepEqual(found.failures, ['the page keeps 0 px clear at the top, where iOS\'s safe area is 59 points (59 px at the page\'s scale)']);
});

test('a page that keeps no room over the Home bar fails', () => {
  const found = check(facts({ page: { bottom: '0.00px' } }));
  assert.deepEqual(found.failures, ['the page keeps 0 px clear at the bottom, where iOS\'s safe area is 34 points (34 px at the page\'s scale)']);
});

test('a page that never set its room counts as keeping none', () => {
  const found = check(facts({ page: { top: '' } }));
  assert.match(found.failures[0], /^the page keeps 0 px clear at the top/);
});

test('sideways the safe area is at the sides, and the page has to keep clear there', () => {
  const sideways = { answer: { top: 0, left: 59, bottom: 21, right: 59 } };
  const kept = facts({ edges: sideways, safeArea: { top: 0, left: 59, bottom: 21, right: 59 }, page: { top: '0.00px', bottom: '21.00px', left: '59.00px', right: '59.00px', bar: '70.00px' }, room: { answer: { height: 70 } } });
  assert.deepEqual(check(kept).failures, []);
  const not = facts({ edges: sideways, safeArea: { top: 0, left: 59, bottom: 21, right: 59 }, page: { top: '0.00px', bottom: '21.00px', bar: '70.00px' }, room: { answer: { height: 70 } } });
  assert.deepEqual(check(not).failures, [
    'the page keeps 0 px clear at the left, where iOS\'s safe area is 59 points (59 px at the page\'s scale)',
    'the page keeps 0 px clear at the right, where iOS\'s safe area is 59 points (59 px at the page\'s scale)',
  ]);
});

test('the page\'s pixels are iOS\'s points divided by the page\'s scale', () => {
  // A small iPhone draws the page smaller: 20 points are 23.1 of its pixels.
  const small = { viewport: 'initial-scale=0.866051,minimum-scale=0.866051', edges: { answer: { top: 20, left: 0, bottom: 0, right: 0 } }, safeArea: { top: 20, right: 0, bottom: 0, left: 0 }, room: { answer: { height: 49 } } };
  const kept = check(facts(Object.assign({ page: { top: '23.09px', bottom: '0.00px', bar: '56.58px' } }, small)));
  assert.deepEqual(kept.failures, []);
  const points = check(facts(Object.assign({ page: { top: '20.00px', bottom: '0.00px', bar: '49.00px' } }, small)));
  assert.deepEqual(points.failures, [
    'the page keeps 20 px clear at the top, where iOS\'s safe area is 20 points (23.1 px at the page\'s scale)',
    'the page leaves 49 px for iOS\'s tab bar, which is 49 points tall (56.6 px at the page\'s scale)',
  ]);
});

test('a pixel and a half either way is rounding, not a fault', () => {
  assert.deepEqual(check(facts({ page: { top: '60.40px', bottom: '32.60px' } })).failures, []);
  assert.equal(check(facts({ page: { top: '60.60px' } })).failures.length, 1);
  assert.equal(check(facts({ page: { bottom: '32.40px' } })).failures.length, 1);
});

test('no room at the top is right under the announcement bar, which covers the clock itself', () => {
  assert.deepEqual(check(facts({ page: { top: '0.00px' }, bodyClass: 'phone-on anb-fixed' })).failures, []);
});

test('under the announcement bar the page may still keep the clock\'s room, but nothing in between', () => {
  assert.deepEqual(check(facts({ bodyClass: 'phone-on anb-fixed' })).failures, []);
  assert.equal(check(facts({ page: { top: '30.00px' }, bodyClass: 'phone-on anb-fixed' })).failures.length, 1);
});

test('the announcement bar excuses the top only', () => {
  const found = check(facts({ page: { top: '0.00px', bottom: '0.00px' }, bodyClass: 'anb-fixed' }));
  assert.equal(found.failures.length, 1);
  assert.match(found.failures[0], /clear at the bottom/);
});

test('CSS env() and iOS disagreeing about the safe area is a note, not a failure', () => {
  const found = check(facts({ safeArea: { top: 0, right: 0, bottom: 0, left: 0 } }));
  assert.deepEqual(found.failures, []);
  assert.deepEqual(found.notes, ['CSS env() gives the page a safe area of top 0, bottom 0, left 0, right 0 points where iOS says top 59, bottom 34, left 0, right 0']);
});

test('CSS env() within a point of iOS is the same safe area', () => {
  assert.deepEqual(check(facts({ safeArea: { top: 59.67, right: 0, bottom: 34, left: 0 } })).notes, []);
});

test('with nothing over the tabs, a hidden tab bar fails', () => {
  const found = check(facts({ room: { answer: { height: 0 } } }));
  assert.deepEqual(found.failures, ['iOS\'s tab bar is hidden (its height is 0) though nothing is over the tabs']);
});

test('with nothing over the tabs, the page has to leave the tab bar its height', () => {
  const found = check(facts({ page: { bar: '49.00px' } }));
  assert.deepEqual(found.failures, ['the page leaves 49 px for iOS\'s tab bar, which is 83 points tall (83 px at the page\'s scale)']);
});

test('under a game\'s page the tab bar may be away', () => {
  assert.deepEqual(check(facts({ at: { game: true }, room: { answer: { height: 0 } } })).failures, []);
});

test('side by side, a game\'s page is beside the tabs: the tab bar still has to be up', () => {
  const tablet = { at: { game: true }, phoneClass: 'ph-two ph-panes' };
  assert.deepEqual(check(facts(tablet)).failures, []);
  const hidden = check(facts(Object.assign({ room: { answer: { height: 0 } } }, tablet)));
  assert.deepEqual(hidden.failures, ['iOS\'s tab bar is hidden (its height is 0) though nothing is over the tabs']);
});

test('under a sheet, Search or a page of Settings the tab bar may be away', () => {
  for (const over of ['sheet', 'search', 'page']) assert.deepEqual(check(facts({ at: { [over]: true }, room: { answer: { height: 0 } } })).failures, [], over);
});

test('under first-time setup the tab bar may be away', () => {
  assert.deepEqual(check(facts({ inFront: 'first-time setup', room: { answer: { height: 0 } } })).failures, []);
});

test('in Big Picture mode the tab bar has to be hidden', () => {
  assert.deepEqual(check(facts({ at: { bigPicture: true }, room: { answer: { height: 0 } } })).failures, []);
  const up = check(facts({ at: { bigPicture: true } }));
  assert.deepEqual(up.failures, ['iOS\'s tab bar is up (83 points tall) in Big Picture mode, where it should be hidden']);
});

test('in Big Picture mode the page still has to keep clear of the safe area', () => {
  const found = check(facts({ at: { bigPicture: true }, room: { answer: { height: 0 } }, page: { top: '0.00px' } }));
  assert.equal(found.failures.length, 1);
  assert.match(found.failures[0], /clear at the top/);
});

test('a command iOS never answered fails, and what it would have checked is left alone', () => {
  const found = check(facts({ edges: { error: 'no answer in 5 s' }, page: { top: '0.00px' } }));
  assert.deepEqual(found, { failures: ['iOS gave the page no answer (ios_frame edges: no answer in 5 s)'], notes: [] });
});

test('a command that answers nothing fails too: nothing would be checked otherwise', () => {
  const found = check(facts({ room: { answer: null } }));
  assert.deepEqual(found.failures, ['iOS gave the page no answer (ios_frame room: it answered null)']);
});
