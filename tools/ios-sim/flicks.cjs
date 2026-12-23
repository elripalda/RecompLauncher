// What a page did under a finger, out of what it wrote down in every picture it drew (play.cjs WATCH):
// how far its lists went in each picture before and after the finger let go.
'use strict';

// The pictures of `log` between two times, as how far the list that went furthest moved in each.
function steps(log, from, to) {
  const seen = log.filter((x) => x.kind === 'picture' && x.t >= from && x.t <= to);
  const went = (a, b) => Math.max(0, ...b.lists.map((at, i) => { const was = a.lists[i] || at; return Math.max(Math.abs(at[0] - was[0]), Math.abs(at[1] - was[1])); }));
  return seen.slice(1).map((x, i) => (x.view === seen[i].view && x.lists.length === seen[i].lists.length ? went(seen[i], x) : 0));
}
const middle = (list) => (list.length ? [...list].sort((a, b) => a - b)[list.length >> 1] : 0);

// flicks: for each, how far a picture went while the finger held the list (held), the most in any
// picture after it let go (most), and how far the list went on by itself (after).
// tap: how far anything had moved between the finger landing and the click.
function flicks(log) {
  const out = [], downs = log.filter((x) => x.kind === 'touchstart');
  let tap = null;
  downs.forEach((down, i) => {
    const next = downs[i + 1] ? downs[i + 1].t : Infinity;
    const click = log.find((x) => x.kind === 'click' && x.t >= down.t && x.t < next);
    if (click) { tap = { at: down.at, moved: Math.round(steps(log, down.t, click.t).reduce((a, b) => a + b, 0)) }; return; }
    const up = log.find((x) => (x.kind === 'touchend' || x.kind === 'touchcancel') && x.t >= down.t && x.t < next);
    if (!up) return;
    const under = steps(log, down.t, up.t).filter((d) => d > 0).slice(-5), after = steps(log, up.t, next).filter((d) => d > 0);
    out.push({ ended: up.kind, held: Math.round(middle(under)), most: Math.round(Math.max(0, ...after)), after: Math.round(after.reduce((a, b) => a + b, 0)), pictures: after.length });
  });
  return { flicks: out, tap };
}

module.exports = { flicks, steps };
