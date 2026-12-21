// The iPhone simulator tour's check of a page of the big-screen Big Picture
// (tools/ios-sim/facts.cjs checkBigScreen): the page covers the whole screen, iOS's tab bar is
// away, and no words run out of their box.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkBigScreen } = require('../tools/ios-sim/facts.cjs');

// An iPhone 17 Pro Max held sideways with Big Picture up: the page is laid out 932 by 430, the
// screen shows all of it, and the stage covers it. No safe area, so nothing is noted.
// `changes` are laid over it, one part at a time (layout, visual, stage, edges, room, textOut).
function facts(changes = {}) {
  const iosFrame = {
    device: { answer: { system: 'iOS 26.2', model: 'iPhone18,2' } },
    edges: changes.edges || { answer: { top: 0, left: 0, bottom: 0, right: 0 } },
    room: changes.room || { answer: { height: 0 } },
  };
  const stage = changes.stage === null ? null : Object.assign({ left: 0, top: 0, right: 932, bottom: 430, width: 1951, height: 900, cut: '0px' }, changes.stage);
  return {
    layout: Object.assign({ width: 932, height: 430 }, changes.layout),
    visual: changes.visual === null ? null : Object.assign({ width: 932, height: 430, scale: 1 }, changes.visual),
    safeArea: changes.safeArea || { top: 0, right: 0, bottom: 0, left: 0 },
    textOut: changes.textOut || [],
    stage, iosFrame,
  };
}

test('a Big Picture that covers the screen, with the tab bar away and every word in its box, has nothing wrong', () => {
  assert.deepEqual(checkBigScreen(facts()), { failures: [], notes: [] });
});

test('the real iPhone: the screen showed 938.5 px of a page laid out 932 wide, so Big Picture stopped short', () => {
  const found = checkBigScreen(facts({ visual: { width: 938.5 } }));
  assert.deepEqual(found.failures, ['the screen shows 938.5 px of the page\'s width, which is laid out 932 px: Big Picture stops 6.5 px short of the right edge']);
});

test('the same downwards: a screen that shows more of the page than is laid out leaves the bottom bare', () => {
  const found = checkBigScreen(facts({ visual: { height: 454 } }));
  assert.deepEqual(found.failures, ['the screen shows 454 px of the page\'s height, which is laid out 430 px: Big Picture stops 24 px short of the bottom edge']);
});

test('a screen that shows less of the page than is laid out has part of Big Picture off its edge', () => {
  const found = checkBigScreen(facts({ visual: { width: 900 } }));
  assert.deepEqual(found.failures, ['the screen shows 900 px of the page\'s width, which is laid out 932 px: 32 px of Big Picture are off the right edge']);
});

test('the screen and the page may differ by the rounding of the page\'s scale', () => {
  assert.deepEqual(checkBigScreen(facts({ visual: { width: 933.4, height: 429.6 } })).failures, []);
  assert.equal(checkBigScreen(facts({ visual: { width: 933.6 } })).failures.length, 1);
});

test('where the page can\'t say what the screen shows, the stage is still checked', () => {
  assert.deepEqual(checkBigScreen(facts({ visual: null })).failures, []);
  assert.equal(checkBigScreen(facts({ visual: null, stage: { right: 900 } })).failures.length, 1);
});

test('a stage that ends before the right edge fails, with how far', () => {
  const found = checkBigScreen(facts({ stage: { right: 925 } }));
  assert.deepEqual(found.failures, ['Big Picture\'s page stops 7 px short of the right edge of the screen (it ends at 925 px of 932)']);
});

test('a stage that ends before the bottom edge fails', () => {
  const found = checkBigScreen(facts({ stage: { bottom: 406 } }));
  assert.deepEqual(found.failures, ['Big Picture\'s page stops 24 px short of the bottom edge of the screen (it ends at 406 px of 430)']);
});

test('a stage that runs past an edge fails too: what is past it can\'t be seen', () => {
  const found = checkBigScreen(facts({ stage: { right: 940 } }));
  assert.deepEqual(found.failures, ['Big Picture\'s page runs 8 px past the right edge of the screen (it ends at 940 px of 932)']);
});

test('a stage that starts away from the left or top edge fails', () => {
  assert.deepEqual(checkBigScreen(facts({ stage: { left: 3.5 } })).failures, ['Big Picture\'s page starts 3.5 px from the left edge of the screen']);
  assert.deepEqual(checkBigScreen(facts({ stage: { top: -2 } })).failures, ['Big Picture\'s page starts -2 px from the top edge of the screen']);
});

test('the stage may miss an edge by the rounding of its scale', () => {
  assert.deepEqual(checkBigScreen(facts({ stage: { left: -0.08, top: 0.9, right: 932.08, bottom: 428.6 } })).failures, []);
});

test('with no stage drawn there is no Big Picture to check, and that fails', () => {
  assert.deepEqual(checkBigScreen(facts({ stage: null })).failures, ['the big-screen Big Picture has no page drawn']);
});

test('iOS\'s tab bar has to be hidden', () => {
  const found = checkBigScreen(facts({ room: { answer: { height: 83 } } }));
  assert.deepEqual(found.failures, ['iOS\'s tab bar is up (83 points tall) in Big Picture mode, where it should be hidden']);
});

test('words that run out of their box fail, each with what it says and how far it runs', () => {
  const textOut = [
    { words: 'The Legend of Zelda: Twilight Princess', element: 'h2.tv-g-name', runs: 'past the right edge of div.tv-panel', by: 41.52 },
    { words: '3,528 PCs, last 90 days', element: 'b', runs: 'wider than its own box', by: 12 },
  ];
  assert.deepEqual(checkBigScreen(facts({ textOut })).failures, [
    '"The Legend of Zelda: Twilight Princess" runs 41.5 px past the right edge of div.tv-panel (h2.tv-g-name)',
    '"3,528 PCs, last 90 days" runs 12 px wider than its own box (b)',
  ]);
});

test('the safe area is a note, never a failure: Big Picture keeps clear of the camera by its own margin', () => {
  const found = checkBigScreen(facts({ edges: { answer: { top: 0, left: 62, bottom: 21, right: 62 } }, safeArea: { top: 0, right: 62, bottom: 21, left: 62 }, stage: { cut: '130px' } }));
  assert.deepEqual(found, { failures: [], notes: ['iOS\'s safe area is bottom 21, left 62, right 62 points here, and Big Picture keeps 130px of its own pixels clear at each side for the camera'] });
});

test('CSS\'s own safe area differing from iOS\'s is noted, as it is for the phone layout', () => {
  const found = checkBigScreen(facts({ edges: { answer: { top: 0, left: 62, bottom: 21, right: 62 } } }));
  assert.deepEqual(found.failures, []);
  assert.equal(found.notes[0], 'CSS env() gives the page a safe area of top 0, bottom 0, left 0, right 0 points where iOS says top 0, bottom 21, left 62, right 62');
});

test('a command iOS never answered fails, and the page is still checked', () => {
  const found = checkBigScreen(facts({ edges: { error: 'no answer in 5 s' }, stage: { right: 925 } }));
  assert.deepEqual(found.failures, ['iOS gave the page no answer (ios_frame edges: no answer in 5 s)', 'Big Picture\'s page stops 7 px short of the right edge of the screen (it ends at 925 px of 932)']);
  assert.deepEqual(found.notes, []);
});
