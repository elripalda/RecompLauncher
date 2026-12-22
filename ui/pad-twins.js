'use strict';
// One controller press can reach a page by two roads: the launcher reads the controller itself, and
// something also turns the press into a key (Android does for the D-pad and B, or into the system's
// Back; on a PC, Steam Input or another program that maps a controller to keys). One press moved two
// places, skipped a section on the tab bar, or went back two pages. The same button from another
// road within 150 ms is the same press. Back carries no time of its own, so it gets a wider window.
const PAD_TWINS = {};
// The keys whose last press was a controller's (keyTwinPC).
const PAD_KEYS = {};
// The last presses, for Settings > Controller Test.
const PAD_LOG = [];
// A time from an event or a controller, if it's on the page's own clock and not in the future;
// else now.
const pressAt = (t) => { const now = performance.now(); return t > 0 && t <= now + 1 && now - t < 3000 ? t : now; };
function padTwin(b, from, at = performance.now()) {
  at = pressAt(at);
  const last = PAD_TWINS[b];
  const win = from === 'back' || (last && last.roads.has('back')) ? 400 : 150;
  // Up to one arrival from each road makes one press: a second from the same road is a new press.
  const twin = !!last && !last.roads.has(from) && Math.abs(at - last.at) < win;
  if (twin) last.roads.add(from); else PAD_TWINS[b] = { at, roads: new Set([from]) };
  if (twin || from === 'key') PAD_KEYS[b] = twin;
  PAD_LOG.push({ b, from, at: Math.round(at), twin });
  if (PAD_LOG.length > 40) PAD_LOG.shift();
  return twin;
}
// On a PC: true for a key that's a controller's press already counted, and for its repeats while
// it's held (the launcher repeats a held direction itself). A keyboard's own keys all count. Timed
// by when it got here, as the core's presses are: those don't say when they happened.
const keyTwinPC = (e, b) => (e.repeat ? !!PAD_KEYS[b] : padTwin(b, 'key'));
