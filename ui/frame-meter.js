'use strict';
// Show Frame Rate (Settings → Appearance): a small bar at the top of the window with the frames it
// drew in the last second, the slowest frame on the page you're on, how many of its frames took
// over 50 ms (the ones you see as a hitch), and a strip of the last two seconds. It's there to find
// which page isn't smooth on a given PC, so each page's numbers also go to the launcher's trail when
// you leave it. Off, nothing here runs. On, it rests whenever the launcher does, so it never keeps
// an idle launcher drawing, or one left open behind a game.
(() => {
  const SLOW = 50; // ms: three missed frames at 60 Hz
  // ms: a gap this long isn't a frame. The PC slept (on Windows the clock frames run on counts
  // sleep), or frames stopped without the page being told. A real freeze that long is plain to see,
  // and a shorter one is what the counter is for, so it counts.
  const GAP = 10000;
  const STRIP = 120; // frames in the strip: about two seconds at 60 Hz
  // ms between redraws of the numbers and the strip. Each redraw makes the window draw a new frame,
  // which on a PC drawing without a graphics card cost about 4% of a core each time a second.
  const EVERY = 1000;
  const NOTE_FROM = 30; // frames on a page before its numbers are worth a line in the trail
  let box = null, raf = 0, last = 0, drawn = 0, page = null;
  let times = []; // the strip's frame times, ms
  let stamps = []; // when each frame of the last second came
  const el = {}; // the counter's parts

  // The launcher rests while it's hidden or minimized, behind another window, or untouched for a
  // minute (app.js marks the body, and app.css pauses everything). Nothing moves then, so there's
  // nothing to measure, and asking for frames would keep it drawing.
  const still = () => document.hidden || ['away', 'unfocused', 'idle'].some((c) => document.body.classList.contains(c));
  // Those marks change on the body: the counter rests and comes back with them, with no timer.
  const watch = new MutationObserver(() => check());

  // The page on screen: Big Picture's own, or the desktop's, with what it shows (a game's page is
  // that game's: going from one game to another starts the numbers over).
  function where() {
    const tv = document.body.classList.contains('tv-on') && window.tvWhere ? window.tvWhere() : null;
    const [view, arg] = tv ? ['Big Picture ' + tv.view, tv.arg] : [S.view, S.arg];
    return typeof arg === 'string' || typeof arg === 'number' ? `${view} ${arg}` : view;
  }

  // A page's numbers, for the trail: what a player's report then shows about each page.
  function leave() {
    if (!page || page.frames < NOTE_FROM) return;
    const secs = page.ms / 1000;
    const text = `Frames on ${page.key}: ${Math.round(page.frames / secs)} fps over ${secs.toFixed(1)} s, slowest ${page.slowest} ms, ${page.slow} over ${SLOW} ms`;
    invoke('ui_note', { text }).catch(() => {});
  }

  // One frame of `ms`, drawn at `now`, on `key`'s page. A frame that changes the page counts for
  // the new one: it's the frame that built it.
  function count(key, now, ms) {
    if (!page || page.key !== key) {
      leave();
      page = { key, frames: 0, ms: 0, slowest: 0, slow: 0 };
    }
    // Whole milliseconds, as the counter shows them: a frame it shows as 50 ms isn't over 50.
    const whole = Math.round(ms);
    page.frames++;
    page.ms += ms;
    if (whole > page.slowest) page.slowest = whole;
    if (whole > SLOW) page.slow++;
    times.push(whole);
    if (times.length > STRIP) times.shift();
    stamps.push(now);
    expire(now);
  }

  // The last second's frames: older ones drop off.
  function expire(now) {
    while (stamps.length && now - stamps[0] >= 1000) stamps.shift();
  }

  const shade = (ms) => (ms > SLOW ? '#ff6b6b' : ms > 20 ? '#ffc94a' : '#5ee08a');

  function paint() {
    const fps = stamps.length;
    el.fps.textContent = tf('{n} fps', { n: fps });
    el.fps.className = fps >= 50 ? 'ok' : fps >= 30 ? 'meh' : 'bad';
    el.slowest.textContent = tf('Slowest frame: {ms} ms', { ms: page ? page.slowest : 0 });
    el.slow.textContent = tf('Slow frames: {n}', { n: page ? page.slow : 0 });
    const g = el.strip.getContext && el.strip.getContext('2d');
    if (!g) return;
    // One bar per frame, newest on the right; 100 ms fills the strip.
    const { width, height } = el.strip;
    g.clearRect(0, 0, width, height);
    times.forEach((ms, i) => {
      const h = Math.max(1, Math.min(height, (ms / 100) * height));
      g.fillStyle = shade(ms);
      g.fillRect(width - (times.length - i), height - h, 1, h);
    });
  }

  // The launcher started or stopped resting. Resting, the bar dims and keeps its numbers, so they
  // can still be read; the time away isn't a frame, and the last second's count starts over.
  function check() {
    if (!box) return;
    const resting = still();
    box.classList.toggle('rest', resting);
    if (!resting) return ask();
    last = 0;
    stamps = [];
  }

  function frame(now) {
    raf = 0;
    if (!box) return;
    if (still()) return check();
    if (last && now - last < GAP) count(where(), now, now - last);
    last = now;
    if (now - drawn >= EVERY) {
      drawn = now;
      // Also after a gap that wasn't counted, so the count never shows frames from before it.
      expire(now);
      paint();
    }
    ask();
  }
  const ask = () => {
    if (box && !raf && !still()) raf = requestAnimationFrame(frame);
  };

  function part(tag) {
    return box.appendChild(document.createElement(tag));
  }

  window.frameMeter = (on) => {
    if (!on === !box) return;
    if (!on) {
      leave();
      cancelAnimationFrame(raf);
      watch.disconnect();
      document.removeEventListener('visibilitychange', check);
      raf = last = drawn = 0;
      page = null;
      times = [];
      stamps = [];
      box.remove();
      box = null;
      return;
    }
    box = document.createElement('div');
    box.className = 'fmeter';
    box.setAttribute('aria-hidden', 'true');
    el.fps = part('b');
    el.slowest = part('span');
    el.slow = part('span');
    el.strip = part('canvas');
    el.strip.width = STRIP;
    el.strip.height = 18;
    document.body.appendChild(box);
    watch.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', check);
    check();
  };

  // app.js asks for the settings as it starts and turns the counter on from them, and that answer
  // can come before this file has run: the counter follows them now too, whichever came first.
  if (typeof applyFrameMeter === 'function') applyFrameMeter();
})();
