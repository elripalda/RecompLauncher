// iPhone and iPad: how the big-screen Big Picture keeps up, written in the launcher's own record
// (Settings > Copy Logs) with how warm the device is. A stutter that only comes after a while, or
// only once the phone is warm, can't be seen on a simulator: the player's own phone says it here.
// One line for every ten page changes, and one for each that took long. On every other system this
// file does nothing.
(() => {
  'use strict';
  if (window.__RL_OS__ !== 'ios') return;
  const EVERY = 10, LONG = 600, STILL = 150;
  const say = (text) => window.__TAURI__.core.invoke('ui_note', { text }).catch(() => {});
  const heat = () => window.__TAURI__.core.invoke('ios_frame', { cmd: 'heat' }).then((h) => h || {}, () => ({}));
  const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
  let done = [], since = 0;
  // The time from one picture to the next, over all the page changes of a line: the speed the page is
  // really drawn at, which can be 60 on a screen that does 120.
  let gaps = [];

  function tell() {
    if (!done.length) return;
    const list = done, from = since, rate = Math.round(1000 / middle(gaps));
    done = [];
    since = 0;
    gaps = [];
    const ready = list.map((x) => x.ready), still = list.map((x) => x.still);
    const mins = Math.max(1, Math.round((performance.now() - from) / 60000));
    heat().then((h) => say(`Big Picture: ${list.length} page changes in ${mins} min, ready in ${middle(ready)} ms (longest ${Math.max(...ready)}), standing still ${middle(still)} ms at most (longest ${Math.max(...still)}), ${rate} pictures a second${h.screen ? ` on a screen that does ${h.screen}` : ''}, heat: ${h.heat || 'not known'}${h.low ? ', Low Power Mode' : ''}`));
  }

  // A page change that began at `began` (performance.now()): in() once the new page starts to show,
  // end() once it's all there. One that another page took the place of is never ended, and not counted.
  window.iosPace = (page, began) => {
    let last = performance.now(), still = 0, ready = 0, on = true;
    const beat = () => {
      const now = performance.now();
      still = Math.max(still, now - last);
      if (now > last) gaps.push(now - last);
      last = now;
      if (on) requestAnimationFrame(beat);
    };
    requestAnimationFrame(beat);
    // One left behind stops counting by itself.
    const guard = setTimeout(() => { on = false; }, 5000);
    return {
      in() { ready = performance.now() - began; },
      end() {
        if (!on || !ready) return;
        on = false;
        clearTimeout(guard);
        const x = { ready: Math.round(ready), still: Math.round(still) };
        if (!since) since = began;
        done.push(x);
        if (x.ready > LONG || x.still > STILL) say(`Big Picture: ${page} was ready in ${x.ready} ms and stood still for ${x.still} ms`);
        if (done.length >= EVERY) tell();
      },
    };
  };
  // Leaving the launcher, or a game taking its place: what there is so far.
  document.addEventListener('visibilitychange', () => { if (document.hidden) tell(); });
})();
