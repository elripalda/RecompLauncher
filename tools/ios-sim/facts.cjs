// Checks what the page said about its screen (steps.cjs FACTS) against what iOS says: that the
// page keeps clear of the clock, the camera and the Home bar, and that iOS's tab bar is where the
// page thinks it is. The first real run passed with the page keeping no room at all under a clock
// 59 points tall: the facts were written down and nothing looked at them.
'use strict';

// The page rounds the room it keeps to a hundredth of a pixel and its scale to a whole number of
// pixels across, so its pixels and iOS's points may differ by this much.
const PAGE_SLACK = 1.5;
const POINT_SLACK = 1;
const SIDES = ['top', 'bottom', 'left', 'right'];

const number = (v) => parseFloat(v) || 0;
const tenth = (v) => Math.round(v * 10) / 10;

// How many points one of the page's pixels is: the scale the page gave its viewport (ui/droid.js
// iosScale). 1 when it gave none.
function scaleOf(facts) {
  const found = /initial-scale=([\d.]+)/.exec(facts.viewport || '');
  return (found && parseFloat(found[1])) || 1;
}

// One of ios_frame's answers, null when there is none to go by. Then `failures` says so: a command
// that never answers is how the app once froze on its first screen.
function answerOf(facts, cmd, failures) {
  const got = (facts.iosFrame || {})[cmd] || {};
  if (got.answer) return got.answer;
  failures.push(`iOS gave the page no answer (ios_frame ${cmd}: ${got.error || 'it answered ' + JSON.stringify(got.answer)})`);
  return null;
}

// The room the page keeps at each edge against iOS's safe area there.
function edgeFailures(facts, edges, k) {
  const out = [];
  const page = facts.page || {};
  // Under the announcement bar the bar itself covers the clock, so the page keeps no room up there.
  const barOnTop = /\banb-fixed\b/.test(facts.bodyClass || '');
  for (const side of SIDES) {
    const have = number(page[side]);
    const want = number(edges[side]) / k;
    if (Math.abs(have - want) <= PAGE_SLACK) continue;
    if (side === 'top' && barOnTop && have === 0) continue;
    out.push(`the page keeps ${tenth(have)} px clear at the ${side}, where iOS's safe area is ${number(edges[side])} points (${tenth(want)} px at the page's scale)`);
  }
  return out;
}

// The safe area as the page's CSS reads it (env()) against iOS's own answer. The page can still be
// right when they differ (it may go by iOS's answer), so this is a note.
function envNotes(facts, edges) {
  const css = facts.safeArea || {};
  const apart = SIDES.some((side) => Math.abs(number(css[side]) - number(edges[side])) > POINT_SLACK);
  if (!apart) return [];
  const list = (o) => SIDES.map((side) => `${side} ${tenth(number(o[side]))}`).join(', ');
  return [`CSS env() gives the page a safe area of ${list(css)} points where iOS says ${list(edges)}`];
}

// iOS's tab bar: away in Big Picture mode; up, with the room the page leaves for it, when nothing
// is over the tabs. Under a game's page, a sheet, Search or first-time setup it may be either.
function barFailures(facts, room, k) {
  const at = facts.at || {};
  const height = number(room.height);
  if (at.bigPicture && height > 0) return [`iOS's tab bar is up (${height} points tall) in Big Picture mode, where it should be hidden`];
  if (at.bigPicture) return [];
  // Side by side (a tablet) a game's page is always open, beside the tabs and not over them.
  const beside = /\bph-panes\b/.test(facts.phoneClass || '');
  const covered = (at.game && !beside) || at.page || at.search || at.sheet || at.wall || facts.inFront;
  if (covered) return [];
  if (height <= 0) return ['iOS\'s tab bar is hidden (its height is 0) though nothing is over the tabs'];
  const have = number((facts.page || {}).bar);
  const want = height / k;
  if (Math.abs(have - want) <= PAGE_SLACK) return [];
  return [`the page leaves ${tenth(have)} px for iOS's tab bar, which is ${height} points tall (${tenth(want)} px at the page's scale)`];
}

// What is wrong with the facts (failures) and what is only worth knowing (notes), in plain words.
function check(facts) {
  const failures = [], notes = [];
  const k = scaleOf(facts);
  answerOf(facts, 'device', failures);
  const edges = answerOf(facts, 'edges', failures);
  const room = answerOf(facts, 'room', failures);
  if (edges) failures.push(...edgeFailures(facts, edges, k));
  if (edges) notes.push(...envNotes(facts, edges));
  if (room) failures.push(...barFailures(facts, room, k));
  return { failures, notes };
}

module.exports = { check };
