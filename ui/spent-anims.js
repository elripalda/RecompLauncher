// iPhone and iPad: an animation that's over is let go of.
//
// WebKit, which draws the launcher there, keeps every animation ever started for as long as the page
// is open, with the element it moved and everything its onfinish holds on to. A Big Picture page that
// faded out was gone from the screen but stayed in memory whole, about 2 MB of it for every page
// opened. So once an animation has ended, or was stopped, it's cut loose from all of that.
// Every animation the launcher starts goes through here, so no page has to remember to do it.
(() => {
  'use strict';
  if (window.__RL_OS__ !== 'ios') return;
  const start = Element.prototype.animate;
  // Over, but still holding the look it left its element with (fill: 'forwards'): [animation, element].
  let holding = [];
  // What an animation without an effect or a timeline does to the page is nothing, so this is only for
  // one that has nothing left to show.
  function letGo(a) {
    a.onfinish = a.oncancel = null;
    a.effect = null;
    a.timeline = null;
  }
  // The ones whose element has left the page since, or that a newer one took over from.
  function sweep() {
    holding = holding.filter(([a, el]) => {
      if (el.isConnected && a.replaceState !== 'removed') return true;
      letGo(a);
      return false;
    });
  }
  Element.prototype.animate = function (frames, opts) {
    sweep();
    const a = start.call(this, frames, opts);
    const holds = /^(forwards|both)$/.test((opts && opts.fill) || '');
    // A moment later: this listener is in before the caller's own onfinish, which still has to run.
    a.addEventListener('finish', () => setTimeout(() => {
      if (holds) { holding.push([a, this]); sweep(); } else letGo(a);
    }, 0), { once: true });
    a.addEventListener('cancel', () => setTimeout(() => letGo(a), 0), { once: true });
    return a;
  };
})();
