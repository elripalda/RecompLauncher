// The big-screen Big Picture on an iPhone or iPad changing page: the new page is built over the one
// on screen without showing, until the pictures in its first screen are decoded (a quarter of a
// second at most), and then fades in as the old one fades out, each in a pane of its own. A page
// asked for meanwhile never leaves two pages behind. Android's page change stays as it was.
// tv.js's own draw() and the reveal run here, on a stand-in page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const line = (start) => tv.split('\n').find((l) => l.startsWith('  ' + start)) + '\n';
const OS = line('const android =') + line('const ios =') + line('const mobile =');
const CODE = OS + line('const ACCENTS =') + line('const wait =') + line('const REVEAL_MS =') + line('const CLEAR_MS =') + line('const HELD =') + line('const nextFrames =') + ['entranceOf', 'draw', 'paneOf', 'inPane', 'revealOver', 'revealEnd', 'revealCut', 'inSight', 'setTone', 'flyLight', 'liftThenShow'].map(fn).join('\n');

const tick = () => new Promise((ok) => setTimeout(ok, 5));
const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
// What the page's own code made, read as plain values (it was made in another realm).
const plain = (v) => JSON.parse(JSON.stringify(v));

// Just enough of an element for draw(): classes, style, a place among its parent's children, and
// the animations started on it.
class El {
  constructor(page) { this.page = page; this.kids = []; this.up = null; this.style = { setProperty() {}, removeProperty() {} }; this.cls = new Set(); this.imgs = []; this.anims = []; this.html = ''; }
  set className(v) { this.cls = new Set(v.split(/\s+/).filter(Boolean)); }
  get className() { return [...this.cls].join(' '); }
  get classList() { const c = this.cls; return { add: (...k) => k.forEach((x) => c.add(x)), remove: (...k) => k.forEach((x) => c.delete(x)), contains: (k) => c.has(k), toggle: (k, on) => (on ? c.add(k) : c.delete(k)) }; }
  set innerHTML(v) { this.html = v; }
  get parentElement() { return this.up; }
  append(el) { this.put(el, this.kids.length); }
  get isConnected() { return this === this.page.root || (!!this.up && this.up.isConnected); }
  remove() { if (this.up) this.up.kids.splice(this.up.kids.indexOf(this), 1); this.up = null; }
  put(el, at) { el.remove(); el.up = this; this.kids.splice(at, 0, el); }
  before(el) { this.up.put(el, this.up.kids.indexOf(this)); }
  after(el) { this.up.put(el, this.up.kids.indexOf(this) + 1); }
  prepend(el) { this.put(el, 0); }
  replaceWith(el) { const up = this.up, at = up.kids.indexOf(this); this.remove(); up.put(el, at); }
  animate(frames, opts) {
    const a = { frames, opts, onfinish: null, oncancel: null, finish() { if (this.onfinish) this.onfinish(); }, cancel() { if (this.oncancel) this.oncancel(); } };
    this.anims.push(a);
    return a;
  }
}

// A picture of the new page: on screen or not, and decoded when the test says.
function picture(onScreen) {
  let decoded;
  const im = { decodes: 0, decode() { this.decodes++; return new Promise((ok) => { decoded = ok; }); }, getBoundingClientRect: () => (onScreen ? { width: 100, top: 10, left: 10, bottom: 110, right: 110 } : { width: 100, top: 2000, left: 10, bottom: 2100, right: 110 }) };
  im.done = () => decoded();
  return im;
}

// tv.js on a stand-in page, on the system named, with Home up.
function page(os, pictures = []) {
  const P = {};
  P.root = new El(P);
  const stages = () => P.root.kids.flatMap((k) => (k.cls.has('tv-pane') ? k.kids : [k])).filter((k) => k.cls.has('tv-stage'));
  const $$ = (q, el) => (q === '.tv-stage.leaving' ? stages().filter((s) => s.cls.has('leaving')) : q === 'img' ? el.imgs : []);
  const c = vm.createContext({
    S: { os, settings: { ui: {} }, library: {} },
    TV: { on: true, booting: false, flying: false, view: 'home', back: [], enter: null },
    root: P.root, document: { createElement: () => { const el = new El(P); el.imgs = pictures; return el; }, body: { classList: { contains: () => false } } },
    stage: () => stages().find((s) => !s.cls.has('leaving')) || null,
    $: (q, el) => (q === '.tv-scroll' ? el.rows || null : null), $$, CSS: { escape: (x) => x },
    VIEWS: { home: () => '<p>Home</p>', library: () => '<p>Library</p>', soon: () => '<p>Soon</p>' }, pageHome: () => '<p>Home</p>',
    GAMEVIEWS: ['game'], focused: () => null, focus() {}, expandLib() {}, ambient() {}, morph() {}, fit() {}, fitAll() {}, setScroll() {},
    movePill() {}, moveTabPill() {}, sponsWatch() {}, libTone: () => null, calm: () => false, cpuDraw: () => false,
    innerWidth: 932, innerHeight: 430, performance: { now: () => Date.now() },
    requestAnimationFrame: (f) => setTimeout(() => f(Date.now()), 1), window: {},
    setTimeout, clearTimeout,
  });
  vm.runInContext(CODE, c);
  // Home, on screen.
  const home = new El(P);
  home.className = 'tv-stage';
  home.rows = new El(P);
  P.root.put(home, 0);
  return { c, P, stages, home };
}

const pane = (st) => st.up;

test('an iPhone builds the new page over the one on screen, in a pane of its own, without showing it', () => {
  const { c, P, stages, home } = page('ios', [picture(true)]);
  c.TV.view = 'library';
  c.draw();
  const [under, fresh] = stages();
  assert.equal(under, home);
  assert.ok(home.cls.has('leaving'));
  assert.deepEqual(P.root.kids, [pane(home), pane(fresh)], 'each page in a pane, the new one on top');
  assert.ok(pane(home).cls.has('tv-pane') && pane(fresh).cls.has('tv-pane'));
  assert.equal(pane(fresh).style.opacity, '0.001', 'not showing yet, but painted');
  assert.equal(pane(home).anims.length + pane(fresh).anims.length, 0, 'nothing fades yet');
  assert.equal(fresh.anims.length + home.anims.length, 0, 'a page is never faded by itself');
  assert.equal(fresh.className, 'tv-stage', 'no row or tile comes in on its own');
  assert.equal(c.stage(), fresh, 'a press goes to the new page at once');
});

test('an iPhone shows the new page once its pictures on screen are decoded, then the old page goes', async () => {
  const near = picture(true), far = picture(false);
  const { c, stages, home } = page('ios', [near, far]);
  c.TV.view = 'library';
  c.draw();
  const fresh = stages()[1];
  await later(20);
  assert.equal(pane(fresh).anims.length, 0, 'it waits for the picture');
  assert.equal(near.decodes, 1);
  assert.equal(far.decodes, 0, 'a picture off screen isn\'t waited for');
  near.done();
  await later(20);
  assert.deepEqual(plain(pane(fresh).anims.map((a) => a.frames)), [[{ opacity: 0.001 }, { opacity: 1 }]]);
  assert.deepEqual(plain(pane(home).anims.map((a) => a.frames)), [[{ opacity: 1 }, { opacity: 0 }]]);
  assert.equal(pane(fresh).style.opacity, '');
  // The old page's rows are as good as gone by the time the new page's can be read.
  const [rows] = home.rows.anims, [show] = pane(fresh).anims, [under] = pane(home).anims;
  assert.deepEqual(plain(rows.frames), [{ opacity: 1 }, { opacity: 0 }]);
  assert.ok(rows.opts.duration - show.opts.delay <= 40);
  assert.equal(show.opts.fill, 'backwards', 'not showing until its turn');
  // Its art stays under the new page until that one is in.
  assert.equal(under.opts.duration, show.opts.delay + show.opts.duration);
  assert.ok(c.TV.revealing);
  pane(fresh).anims[0].finish();
  assert.deepEqual(stages(), [fresh]);
  assert.ok(!home.isConnected);
  assert.ok(!c.TV.revealing);
});

test('an iPhone waits a quarter of a second at most for a picture', async () => {
  const slow = picture(true);
  const { c, stages } = page('ios', [slow]);
  c.TV.view = 'library';
  c.draw();
  const fresh = stages()[1];
  await later(150);
  assert.equal(pane(fresh).anims.length, 0);
  await later(200);
  assert.equal(pane(fresh).anims.length, 1);
});

test('a page asked for before the last one shows leaves that one out, over the page on screen', async () => {
  const pic = picture(true);
  const { c, P, stages, home } = page('ios', [pic]);
  c.TV.view = 'library';
  c.draw();
  const first = stages()[1];
  c.TV.view = 'soon';
  c.draw();
  assert.ok(!first.isConnected, 'the page never shown is gone');
  const next = stages()[1];
  assert.deepEqual(stages(), [home, next]);
  assert.deepEqual(P.root.kids, [pane(home), pane(next)]);
  await tick();
  pic.done();
  await later(20);
  assert.equal(pane(next).anims.length, 1, 'one fade, for the last page asked for');
  pane(next).anims[0].finish();
  assert.deepEqual(stages(), [next]);
  assert.ok(!next.cls.has('leaving'));
});

test('a page asked for while the last one fades in leaves one page under the next', async () => {
  const { c, P, stages, home } = page('ios', []);
  c.TV.view = 'library';
  c.draw();
  await later(300);
  const library = stages()[1];
  assert.equal(pane(library).anims.length, 1, 'fading in');
  c.TV.view = 'soon';
  c.draw();
  assert.ok(!home.isConnected, 'the page fading away is gone');
  const next = stages()[1];
  assert.deepEqual(stages(), [library, next]);
  assert.deepEqual(P.root.kids.length, 2);
  assert.ok(library.cls.has('leaving'));
  await later(300);
  pane(next).anims[0].finish();
  assert.deepEqual(stages(), [next]);
  assert.equal(c.TV.reveal, null);
});

test('with less motion an iPhone swaps the page at once', () => {
  const { c, stages, home } = page('ios', [picture(true)]);
  c.calm = () => true;
  c.TV.view = 'library';
  c.draw();
  assert.equal(stages().length, 1);
  assert.ok(!home.isConnected);
  assert.equal(c.TV.reveal || null, null);
});

test('Android still fades the new page in over the old one, with its entrance, and no panes', () => {
  const { c, P, stages, home } = page('android', [picture(true)]);
  c.TV.view = 'library';
  c.draw();
  const [under, fresh] = stages();
  assert.equal(under, home);
  assert.deepEqual(P.root.kids, [home, fresh]);
  assert.equal(fresh.className, 'tv-stage tvx-in');
  assert.deepEqual(plain(fresh.anims[0].frames), [{ opacity: 0 }, { opacity: 1 }]);
  assert.equal(home.anims.length, 0);
  assert.equal(c.TV.reveal || null, null);
  fresh.anims[0].finish();
  assert.deepEqual(stages(), [fresh]);
});

test('an iPhone\'s colours for the new page wait until it\'s in', async () => {
  const { c, P } = page('ios');
  const set = {};
  P.root.style.setProperty = (k, v) => { set[k] = v; };
  c.byId = (id) => ({ id });
  c.toneOf = () => Promise.resolve({ h: 200, s: 60 });
  c.TV.revealing = true;
  c.setTone('a-game');
  await tick();
  assert.equal(set['--acc'], undefined);
  c.TV.revealing = false;
  c.TV.afterReveal();
  assert.equal(set['--acc'], 'hsl(200 60% 64%)');
});

// flyLight as far as the page it opens: the cover's lift, then go().
function lift(os) {
  const { c, P, stages, home } = page(os, [picture(true)]);
  const card = new El(P);
  P.root.put(card, 1);
  const landed = [];
  Object.assign(c, {
    libAppOf: (id) => ({ id }), sfx() {}, setTone() {}, heroOf: () => '', preload() {}, PRE: new Map(),
    shelfCard: () => null, tileCard: () => card, cardPose: (x, y, k) => `${x},${y},${k}`,
    landed: () => landed.push(Date.now()), FLY: { OUT: 'ease' },
    go: (view, id) => { c.TV.view = view; c.TV.arg = id; c.draw(); },
  });
  c.pageGame = () => '<p>Game</p>';
  const el = { matches: () => false, style: {} };
  c.flyLight(el, 'a-game', home, { left: 0, top: 0, width: 100, height: 150 });
  return { c, card, stages, home, landed };
}

test('opening a game on an iPhone: the cover fades as the page shows, never before, and lands after', async () => {
  const { card, stages, home, landed } = lift('ios');
  assert.equal(card.anims.length, 1, 'the cover lifts');
  await later(60);
  assert.equal(stages().length, 2, 'the page is built while the cover lifts');
  const fresh = stages()[1];
  assert.equal(pane(fresh).anims.length, 0);
  assert.equal(card.anims.length, 1, 'the cover stays up');
  await later(300);
  assert.equal(pane(fresh).anims.length, 1, 'the page shows once the lift is done');
  assert.equal(card.anims.length, 2, 'and the cover goes on and fades with it');
  assert.equal(landed.length, 0);
  pane(fresh).anims[0].finish();
  assert.ok(!home.isConnected);
  await tick();
  assert.equal(landed.length, 1);
});

test('opening a game on Android keeps its timer', async () => {
  const { card, stages, landed } = lift('android');
  await later(400);
  assert.equal(card.anims.length, 2);
  assert.equal(stages().length, 2);
  assert.equal(landed.length, 1);
});
