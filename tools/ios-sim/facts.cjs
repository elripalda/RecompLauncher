// Checks what the page said about its screen (steps.cjs FACTS) against what iOS says: that the
// page keeps clear of the clock, the camera and the Home bar, and that iOS's tab bar is where the
// page thinks it is. And what a page of the big-screen Big Picture said (FACTS_BIG): that it
// covers the whole screen and none of its words run out of their box. The first real run passed with the page keeping no room at all under a clock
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

// iOS's tab bar: away in Big Picture mode, and where the launcher's own menu stands down the side (an
// iPad, an open Duo); up, with the room the page leaves for it, when nothing is over the tabs. Under
// a game's page, a sheet, Search or first-time setup it may be either.
function barFailures(facts, room, k) {
  const at = facts.at || {};
  const height = number(room.height);
  if (at.bigPicture && height > 0) return [`iOS's tab bar is up (${height} points tall) in Big Picture mode, where it should be hidden`];
  const sideMenu = /\bph-rail\b/.test(facts.phoneClass || '');
  if (sideMenu && height > 0) return [`iOS's tab bar is up (${height} points tall) though the menu is down the side`];
  if (at.bigPicture || sideMenu) return [];
  const covered = at.game || at.page || at.search || at.sheet || at.wall || facts.inFront;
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

// The big-screen Big Picture (steps.cjs FACTS_BIG) draws one page, its stage, scaled to fill the
// screen. A stage may start this far from the left and top edges and end this far from the right
// and bottom ones, in the page's pixels: its scale is rounded.
const STAGE_START = 1;
const STAGE_END = 1.5;

// The screen must show exactly the page as it's laid out. On an iPhone the page's scale was once
// changed in the moment the screen turned: the screen then showed 938.5 px across of a page laid
// out 932 wide, and Big Picture, which filled the 932, stopped short of the right and bottom edges.
function shownFailures(facts) {
  const out = [];
  const layout = facts.layout || {}, visual = facts.visual;
  if (!visual) return out;
  for (const [side, edge] of [['width', 'right'], ['height', 'bottom']]) {
    const apart = number(visual[side]) - number(layout[side]);
    if (Math.abs(apart) <= STAGE_END) continue;
    const what = apart > 0 ? `Big Picture stops ${tenth(apart)} px short of the ${edge} edge` : `${tenth(-apart)} px of Big Picture are off the ${edge} edge`;
    out.push(`the screen shows ${tenth(number(visual[side]))} px of the page's ${side}, which is laid out ${tenth(number(layout[side]))} px: ${what}`);
  }
  return out;
}

// The stage against the page it has to cover.
function stageFailures(facts) {
  const stage = facts.stage;
  if (!stage) return ['the big-screen Big Picture has no page drawn'];
  const out = [];
  const layout = facts.layout || {};
  for (const side of ['left', 'top']) {
    if (Math.abs(number(stage[side])) <= STAGE_START) continue;
    out.push(`Big Picture's page starts ${tenth(number(stage[side]))} px from the ${side} edge of the screen`);
  }
  for (const [side, size] of [['right', 'width'], ['bottom', 'height']]) {
    const short = number(layout[size]) - number(stage[side]);
    if (Math.abs(short) <= STAGE_END) continue;
    const what = short > 0 ? `stops ${tenth(short)} px short of` : `runs ${tenth(-short)} px past`;
    out.push(`Big Picture's page ${what} the ${side} edge of the screen (it ends at ${tenth(number(stage[side]))} px of ${tenth(number(layout[size]))})`);
  }
  return out;
}

// Words that run out of their box, one failure each: what they say and how far they go.
function textFailures(facts) {
  return (facts.textOut || []).map((t) => `"${t.words}" runs ${tenth(number(t.by))} px ${t.runs} (${t.element})`);
}

// The same for a page of the big-screen Big Picture: it covers the whole screen, iOS's tab bar is
// away, and no words run out of their box. The safe area is only noted: this Big Picture keeps
// clear of the camera by its own margin, and the clock and Home bar are hidden while it's up.
function checkBigScreen(facts) {
  const failures = [], notes = [];
  answerOf(facts, 'device', failures);
  const edges = answerOf(facts, 'edges', failures);
  const room = answerOf(facts, 'room', failures);
  failures.push(...shownFailures(facts));
  failures.push(...stageFailures(facts));
  const bar = room ? number(room.height) : 0;
  if (bar > 0) failures.push(`iOS's tab bar is up (${bar} points tall) in Big Picture mode, where it should be hidden`);
  failures.push(...textFailures(facts));
  if (edges) notes.push(...envNotes(facts, edges));
  // The margin the stage adds at each side for the camera (tv.js fit, --cut), in its own pixels.
  const cut = (facts.stage || {}).cut || '0px';
  const sides = edges ? SIDES.filter((side) => number(edges[side]) > 0) : [];
  if (sides.length) notes.push(`iOS's safe area is ${sides.map((side) => `${side} ${number(edges[side])}`).join(', ')} points here, and Big Picture keeps ${cut} of its own pixels clear at each side for the camera`);
  return { failures, notes };
}

module.exports = { check, checkBigScreen };
