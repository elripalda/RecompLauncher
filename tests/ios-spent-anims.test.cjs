// An iPhone's web view keeps every animation ever started, and the page it moved with it. Once one is
// over, ui/spent-anims.js cuts it loose, but never while its element still wears the look it ended
// on, and never before whoever started it has heard that it's done. Other systems keep theirs as is.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../ui/spent-anims.js'), 'utf8');
const later = () => new Promise((ok) => setTimeout(ok, 5));

function page(os) {
  class Anim extends EventTarget {
    constructor() { super(); this.effect = {}; this.timeline = {}; this.onfinish = this.oncancel = null; this.replaceState = 'active'; }
    // As a browser does: listeners in the order they were added, the caller's onfinish last.
    say(what) { this.dispatchEvent(new Event(what)); if (this['on' + what]) this['on' + what](); }
  }
  class Element { constructor() { this.isConnected = true; } animate() { return new Anim(); } }
  const own = Element.prototype.animate;
  const w = { __RL_OS__: os };
  vm.runInNewContext(code, { window: w, Element, setTimeout });
  return { el: () => new Element(), changed: Element.prototype.animate !== own };
}
const kept = (a) => !!(a.effect || a.timeline || a.onfinish || a.oncancel);

test('only the iPhone and iPad are touched', () => {
  for (const os of ['windows', 'linux', 'macos', 'android']) assert.equal(page(os).changed, false, os);
  assert.equal(page('ios').changed, true);
});

test('one that ended is let go of, after whoever started it was told', async () => {
  const a = page('ios').el().animate([], { duration: 100 });
  let told = 0;
  a.onfinish = () => { told++; };
  assert.equal(kept(a), true);
  a.say('finish');
  await later();
  assert.equal(told, 1);
  assert.equal(kept(a), false);
});

test('one that was stopped is let go of too', async () => {
  const a = page('ios').el().animate([], { duration: 100, fill: 'forwards' });
  let told = 0;
  a.oncancel = () => { told++; };
  a.say('cancel');
  await later();
  assert.equal(told, 1);
  assert.equal(kept(a), false);
});

test('one that leaves its element looking different stays until that element is gone', async () => {
  const p = page('ios');
  const old = p.el();
  const a = old.animate([], { duration: 100, fill: 'forwards' });
  a.say('finish');
  await later();
  assert.equal(kept(a), true, 'the look it ended on would be lost');
  old.isConnected = false;
  p.el().animate([], { duration: 100 });
  assert.equal(kept(a), false);
});

test('one whose onfinish takes its element away goes at once', async () => {
  const old = page('ios').el();
  const a = old.animate([], { duration: 100, fill: 'both' });
  a.onfinish = () => { old.isConnected = false; };
  a.say('finish');
  await later();
  assert.equal(kept(a), false);
});

test('one that a newer animation took over from is let go of while its element stays', async () => {
  const p = page('ios');
  const el = p.el();
  const a = el.animate([], { duration: 100, fill: 'forwards' });
  a.say('finish');
  await later();
  a.replaceState = 'removed';
  el.animate([], { duration: 100 });
  assert.equal(kept(a), false);
});
