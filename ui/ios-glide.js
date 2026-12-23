// iPhone and iPad: how a controller moves the pages and rows of the big-screen Big Picture. A finger
// scrolls them itself, as in any app (tv.css); a controller goes from one game to the next, and the
// page follows on a spring that never swings past its place. It starts softly, and a step taken while
// it's still moving only moves the place it's going to, so holding a direction down runs on evenly.
// (iOS's own smooth scrolling comes to a stop and starts again at every step.) On every other system
// this file does nothing.
(() => {
  'use strict';
  if (window.__RL_OS__ !== 'ios') return;
  // How hard the spring pulls: there in about a third of a second, whatever the way.
  const PULL = 16;
  // A page that stood still for longer (a busy moment) goes on from where it was, without a leap.
  const LONGEST = 1 / 30;
  // Everything on its way: the list that scrolls -> which way it goes, where to, where it is, how fast.
  const going = new Map();
  let frame = 0;

  function step(g, dt) {
    const off = g.at - g.to, slow = Math.exp(-PULL * dt), push = (g.speed + PULL * off) * dt;
    g.at = g.to + (off + push) * slow;
    g.speed = (g.speed - PULL * push) * slow;
    return Math.abs(g.at - g.to) < 0.5 && Math.abs(g.speed) < 20;
  }
  function draw(now) {
    frame = 0;
    for (const [box, g] of going) {
      const there = step(g, Math.min(LONGEST, g.now ? (now - g.now) / 1000 : 1 / 120));
      g.now = now;
      if (there) { g.at = g.to; going.delete(box); }
      box[g.way] = g.at;
    }
    if (going.size) frame = requestAnimationFrame(draw);
  }

  window.iosGlide = {
    // `box` scrolled to `to`; way: 'scrollTop' or 'scrollLeft'.
    to(box, way, to, instant) {
      if (instant) { going.delete(box); if (Math.abs(box[way] - to) >= 1) box[way] = to; return; }
      const g = going.get(box);
      if (g) { g.to = to; return; }
      const at = box[way];
      if (Math.abs(at - to) < 1) return;
      going.set(box, { way, to, at, speed: 0, now: 0 });
      if (!frame) frame = requestAnimationFrame(draw);
    },
    on: (box) => going.has(box),
    // A finger is on the screen: it moves things from here on.
    stop() { going.clear(); },
  };
})();
