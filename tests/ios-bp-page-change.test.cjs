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
const CODE = OS + line('const ACCENTS =') + line('const wait =') + line('const REVEAL_MS =') + line('const CLEAR_MS =') + line('const HELD =') + line('const STILL =') + line('const handedOver =') + line('const nextFrames =') + line('const COME =') + line('const TONE_VARS =') + line('const TONED =') + line('const LAZY =') + line('let lazyN =') + line('const AHEAD_AFTER =') + line('const coversAhead =') + line('let restTimer =') + ['entranceOf', 'draw', 'paneOf', 'inPane', 'softly', 'revealOver', 'revealEnd', 'revealCut', 'inSight', 'setTone', 'flyLight', 'comeThenShow', 'artAhead', 'wearTone', 'toneNow', 'outOfSight', 'showLater', 'dropLazy', 'backTo', 'grid', 'flatCard', 'lookAhead', 'growAtRest'].map(fn).join('\n');

const tick = () => new Promise((ok) => setTimeout(ok, 5));
const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
// What the page's own code made, read as plain values (it was made in another realm).
const plain = (v) => JSON.parse(JSON.stringify(v));

// Just enough of an element for draw(): classes, style, a place among its parent's children, and
// the animations started on it.
class El {
  constructor(page) { this.page = page; this.kids = []; this.up = null; this.style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }; this.cls = new Set(); this.imgs = []; this.blocks = []; this.anims = []; this.html = ''; }
  set className(v) { this.cls = new Set(v.split(/\s+/).filter(Boolean)); }
  get className() { return [...this.cls].join(' '); }
  get classList() { const c = this.cls; return { add: (...k) => k.forEach((x) => c.add(x)), remove: (...k) => k.forEach((x) => c.delete(x)), contains: (k) => c.has(k), toggle: (k, on) => (on ? c.add(k) : c.delete(k)) }; }
  set innerHTML(v) { this.html = v; }
  querySelector(q) { return this.querySelectorAll(q)[0] || null; }
  querySelectorAll(q) { return q === 'img' ? this.imgs : []; }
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
function page(os, pictures = [], blocks = []) {
  const P = {};
  P.root = new El(P);
  const stages = () => P.root.kids.flatMap((k) => (k.cls.has('tv-pane') ? k.kids : [k])).filter((k) => k.cls.has('tv-stage'));
  const $$ = (q, el) => (q === '.tv-stage.leaving' ? stages().filter((s) => s.cls.has('leaving')) : q === 'img' ? el.imgs : q.includes('.tv-block') ? el.blocks : []);
  const c = vm.createContext({
    S: { os, settings: { ui: {} }, library: {} },
    TV: { on: true, booting: false, flying: false, view: 'home', back: [], enter: null },
    root: P.root, document: { createElement: () => { const el = new El(P); el.imgs = pictures; el.blocks = blocks; return el; }, body: { classList: { contains: () => false } } },
    stage: () => stages().find((s) => !s.cls.has('leaving')) || null,
    $: (q, el) => (q === '.tv-region' ? el.rows || null : q === ':scope > .tv-ahead' ? el.kids.find((k) => k.cls.has('tv-ahead')) || null : null), $$, CSS: { escape: (x) => x },
    VIEWS: { home: () => '<p>Home</p>', library: () => '<p>Library</p>', soon: () => '<p>Soon</p>' }, pageHome: () => '<p>Home</p>',
    GAMEVIEWS: ['game'], focused: () => null, focus() {}, expandLib() {}, ambient() {}, morph() {}, fit() {}, fitAll() {}, setScroll() {},
    movePill() {}, moveTabPill() {}, sponsWatch() {}, libTone: () => null, calm: () => false, cpuDraw: () => false,
    innerWidth: 932, innerHeight: 430, performance: { now: () => Date.now() },
    requestAnimationFrame: (f) => setTimeout(() => f(Date.now()), 1), window: {},
    setTimeout, clearTimeout,
  });
  vm.runInContext(CODE + '\nfunction lazyLeft() { return LAZY.size; }', c);
  // Home, on screen.
  const home = new El(P);
  home.className = 'tv-stage';
  home.rows = new El(P);
  P.root.put(home, 0);
  return { c, P, stages, home };
}

const pane = (st) => st.up;
// A move or fade of tv.js's softly(): what it goes from and to, when it sets off and when it's there.
const soft = (a) => ({ from: a.frames[0], still: a.frames[1], to: a.frames[2], sets: Math.round(a.frames[1].offset * a.opts.duration), done: a.opts.duration });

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
  assert.ok(![...fresh.cls].some((k) => k.startsWith('tvx-')), 'no row or tile comes in on its own');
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
  assert.deepEqual([pane(fresh).anims.length, pane(home).anims.length], [1, 1]);
  assert.equal(pane(fresh).style.opacity, '');
  // The old page's rows are as good as gone by the time the new page's can be read.
  const [rows, show, under] = [home.rows, pane(fresh), pane(home)].map((el) => soft(el.anims[0]));
  assert.deepEqual([rows.from.opacity, rows.to.opacity], [1, 0]);
  assert.deepEqual([show.from.opacity, show.still.opacity, show.to.opacity], [0.001, 0.001, 1], 'not showing until its turn');
  assert.ok(rows.done - show.sets <= 60);
  // Its art stays under the new page until that one is in.
  assert.deepEqual([under.from.opacity, under.to.opacity, under.done], [1, 0, show.done]);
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

// Every colour a page or Big Picture was given, in order.
function tones(el) {
  const now = {}, all = [];
  el.style.setProperty = (k, v) => { now[k] = v; all.push([k, v]); };
  el.style.removeProperty = (k) => { delete now[k]; };
  el.style.getPropertyValue = (k) => now[k] || '';
  return { now, all };
}

test('an iPhone\'s new page has its colours before it shows, and the page on screen keeps its own', async () => {
  const pic = picture(true);
  const { c, P, stages, home } = page('ios', [pic]);
  const around = tones(P.root), old = tones(home);
  let fresh = null;
  c.document.createElement = () => { const el = new El(P); el.imgs = [pic]; el.tones = tones(el); return el; };
  c.byId = (id) => ({ id });
  c.toneOf = () => Promise.resolve({ h: 200, s: 60 });
  c.pageGame = () => '<p>Game</p>';
  c.TV.view = 'game';
  c.TV.arg = 'a-game';
  c.draw();
  fresh = stages()[1];
  await tick();
  assert.equal(fresh.tones.now['--acc'], 'hsl(200 60% 64%)');
  assert.equal(around.all.length + old.all.length, 0, 'nothing around the two pages is painted again');
  pic.done();
  await later(20);
  assert.equal(around.all.length, 0, 'not while it fades in either');
  pane(fresh).anims[0].finish();
  assert.equal(around.all.length, 0, 'nor once it\'s in: only the page wears them');
  assert.equal(fresh.tones.all.length, 3, 'each of the three was given to it once');
});

test('colours an iPhone knows already are on the new page before it goes in', () => {
  const { c, P, stages } = page('ios', [picture(true)]);
  let worn = null;
  c.document.createElement = () => { const el = new El(P); el.imgs = []; el.tones = tones(el); return el; };
  c.toneNow = () => ({ h: 200, s: 60 });
  c.fitAll = () => { worn = Object.assign({}, stages()[1].tones.now); };
  c.pageGame = () => '<p>Game</p>';
  c.byId = (id) => ({ id });
  c.TV.view = 'game';
  c.TV.arg = 'a-game';
  c.draw();
  assert.equal(worn['--acc'], 'hsl(200 60% 64%)', 'the first time it\'s measured');
  assert.equal(stages()[1].tones.all.length, 3);
});

test('colours that change on the page that\'s up change on that page alone', () => {
  const { c, P, home } = page('ios');
  const around = tones(P.root), on = tones(home);
  c.byId = (id) => ({ id });
  c.S.settings.ui.tv_accent = 'purple';
  c.setTone('a-game');
  assert.equal(on.now['--acc'], 'hsl(268 80% 64%)');
  assert.equal(around.all.length, 0);
});

test('an iPhone\'s new page without colours of its own doesn\'t borrow the last page\'s', async () => {
  const { c, P, stages } = page('ios', [picture(true)]);
  c.TV.view = 'soon';
  c.draw();
  const fresh = stages()[1];
  assert.ok(fresh.cls.has('tv-plain'));
  await later(300);
  pane(fresh).anims[0].finish();
  assert.ok(fresh.cls.has('tv-plain'), 'and keeps asking for the launcher\'s own');
});

test('colours that come while an iPhone\'s page fades in wait until it\'s in', async () => {
  const { c, stages } = page('ios');
  let known;
  c.byId = (id) => ({ id });
  c.toneOf = () => new Promise((ok) => { known = ok; });
  c.pageGame = () => '<p>Game</p>';
  c.TV.view = 'game';
  c.TV.arg = 'a-game';
  c.draw();
  await later(300);
  assert.ok(c.TV.revealing);
  const on = tones(stages()[1]);
  known({ h: 200, s: 60 });
  await tick();
  assert.equal(on.all.length, 0);
  pane(stages()[1]).anims[0].finish();
  assert.equal(on.now['--acc'], 'hsl(200 60% 64%)');
});

// flyLight as far as the page it opens: the cover's lift, then go().
function lift(os, pic = picture(true), card = null) {
  const { c, P, stages, home } = page(os, [pic]);
  card = card || new El(P);
  P.root.put(card, 1);
  const landed = [];
  Object.assign(c, {
    libAppOf: (id) => ({ id }), sfx() {}, setTone() {}, toneOf: () => Promise.resolve(null), heroOf: () => '', preload() {}, PRE: new Map(), backdrop: (a, cls) => `<div class="tv-full ${cls}" id="tv-bg"></div>`,
    shelfCard: () => null, tileCard: () => card, cardPose: (x, y, k) => `${x},${y},${k}`,
    landed: () => landed.push(Date.now()), FLY: { OUT: 'ease' },
    go: (view, id) => { c.TV.view = view; c.TV.arg = id; c.draw(); },
  });
  c.pageGame = () => '<p>Game</p>';
  const el = { matches: () => false, style: {} };
  c.flyLight(el, 'a-game', home, { left: 0, top: 0, width: 100, height: 150 });
  return { c, card, stages, home, landed, el };
}

const artIn = (st) => st.kids.find((k) => k.cls.has('tv-ahead'));

test('opening a game on an iPhone: the cover lifts and is gone on its own, while the page is made ready', async () => {
  const { card, stages } = lift('ios');
  await later(30);
  assert.equal(stages().length, 2, 'the page is being built');
  const [move, fade] = card.anims.map(soft);
  assert.ok(fade.done <= 400, 'gone in less than half a second');
  assert.ok(fade.done < move.done, 'while it\'s still on its way: it\'s never seen to stop');
  assert.equal(fade.to.opacity, 0);
  card.anims[1].finish();
  assert.ok(!card.isConnected);
});

test('a move on an iPhone stands still until iOS has taken it over, and only then sets off, softly', async () => {
  const { card } = lift('ios');
  await later(30);
  const move = soft(card.anims[0]);
  assert.equal(card.anims[0].opts.delay, undefined, 'one that begins later is taken over later too');
  assert.equal(move.still.transform, move.from.transform);
  assert.ok(move.sets >= 35 && move.sets <= 50);
  assert.match(move.still.easing, /^cubic-bezier\(\.\d+,0,/, 'from a standstill');
});

test('opening a game on an iPhone: its art comes in over the shelf with the cover, not with the page', async () => {
  const { home, stages } = lift('ios');
  const art = artIn(home);
  assert.match(art.html, /tv-full game/);
  assert.doesNotMatch(art.html, /id=/, 'the page that comes has that name');
  assert.equal(Number(art.style.opacity) < 0.01, true, 'painted before it shows');
  await later(30);
  assert.equal(art.anims[0].frames.at(-1).opacity, 1);
  assert.equal(pane(stages()[1]).anims.length, 0, 'the page isn\'t in yet');
});

test('opening a game on an iPhone: the shelf keeps its cover until the lifted one is painted', async () => {
  const pic = picture(true), card = new El({});
  card.imgs = [pic];
  const { el } = lift('ios', picture(true), card);
  await later(20);
  assert.equal(el.style.visibility, undefined);
  pic.done();
  await later(20);
  assert.equal(el.style.visibility, 'hidden');
});

// iOS 27's way of taking a move over: it has its start time in a task after the first frame, and is
// iOS's own from the end of the next frame, once that frame's calls have run.
function handingOver() {
  const card = new El({}), calls = [], moves = [];
  const seen = { byItself: false };
  card.animate = (frames, opts) => {
    const move = { frames, opts, started: false };
    move.ready = new Promise((ok) => { move.start = () => { move.started = true; ok(); }; });
    moves.push(move);
    return move;
  };
  const frame = () => {
    calls.splice(0).forEach((f) => f(Date.now()));
    // What those calls promised runs before the frame leaves the page.
    queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => {
      if (moves.some((m) => m.started)) seen.byItself = true;
      setImmediate(() => moves.forEach((m) => m.start()));
    })));
    if (!seen.stop) setTimeout(frame, 4).unref();
  };
  setTimeout(frame, 4);
  return { card, seen, requestAnimationFrame: (f) => calls.push(f) };
}

test('opening a game on an iPhone: iOS moves the cover itself before the page is built', async () => {
  const { card, seen, requestAnimationFrame } = handingOver();
  const { c } = lift('ios', picture(true), card);
  c.requestAnimationFrame = requestAnimationFrame;
  let builtOn = null;
  c.go = () => { builtOn = seen.byItself; };
  await later(100);
  seen.stop = true;
  assert.equal(builtOn, true);
});

test('opening a game on an iPhone: the page comes in as the cover goes, over the art, and lands after', async () => {
  const pic = picture(true);
  const { card, stages, home, landed } = lift('ios', pic);
  await later(60);
  const fresh = stages()[1];
  pic.done();
  await later(60);
  assert.equal(pane(fresh).anims.length, 0, 'not while the cover is on its own');
  const asked = Date.now();
  await later(180);
  assert.ok(Date.now() - asked < 400, 'a slow computer can\'t say');
  assert.ok(soft(card.anims[1]).sets < 200 && soft(card.anims[1]).done > 230, 'the two overlap');
  assert.equal(pane(fresh).anims.length, 1);
  assert.equal(pane(home).anims.length, 0, 'the art stays whole under it: nothing blinks darker');
  assert.equal(landed.length, 0);
  pane(fresh).anims[0].finish();
  assert.ok(!home.isConnected);
  await tick();
  assert.equal(landed.length, 1);
});

test('a game left before its page was in gives the shelf back as it was', async () => {
  const { c, el, home, landed } = lift('ios');
  await later(40);
  c.revealCut();
  await tick();
  assert.equal(artIn(home), undefined);
  assert.equal(el.style.visibility, '');
  assert.equal(landed.length, 1);
});

test('opening a game on Android keeps its timer', async () => {
  const { card, stages, landed } = lift('android');
  await later(400);
  assert.equal(card.anims.length, 2);
  assert.equal(stages().length, 2);
  assert.equal(landed.length, 1);
});

// A row or block of the new page, so far down.
function block(P, top) {
  const b = new El(P);
  b.getBoundingClientRect = () => ({ top });
  return b;
}

test('an iPhone doesn\'t paint what the new page has below the screen until the page is in', async () => {
  const later1 = (b) => b.cls.has('tv-later');
  const blocks = [];
  const { c, P, stages } = page('ios', [], blocks);
  blocks.push(block(P, 20), block(P, 400), ...Array.from({ length: 14 }, (_, i) => block(P, 430 + i * 50)));
  c.TV.view = 'library';
  c.draw();
  await later(300);
  assert.deepEqual(blocks.map(later1), blocks.map((_, i) => i >= 2), 'what\'s on screen, even in part, is there');
  assert.ok(c.TV.revealing);
  pane(stages()[1]).anims[0].finish();
  assert.deepEqual(blocks.map(later1), blocks.map((_, i) => i >= 8), 'a few at a time, from the top');
  await later(30);
  assert.ok(!blocks.some(later1), 'and soon all of it');
});

test('a page on its way in when the next one is asked for doesn\'t keep anything hidden', async () => {
  const blocks = [];
  const { c, P } = page('ios', [], blocks);
  blocks.push(block(P, 900));
  c.TV.view = 'library';
  c.draw();
  await later(300);
  assert.ok(c.TV.revealing && blocks[0].cls.has('tv-later'));
  c.revealCut();
  assert.ok(!blocks[0].cls.has('tv-later'));
});

// The Catalog's covers, on a stage as wide as an iPhone 15 Pro Max's.
function catalog(os) {
  const { c } = page(os);
  const list = Array.from({ length: 300 }, (_, i) => ({ id: 'g' + i }));
  Object.assign(c, { SX: 60, evenCols: () => 8, poster: (a) => `<i>${a.id}</i>` });
  c.TV.w = 1952;
  c.VIEWS.discover = () => c.grid(list, 'd');
  c.TV.view = 'discover';
  const shown = () => (c.grid(list, 'd').match(/<i>/g) || []).length;
  return { c, list, shown };
}

test('the Catalog on an iPhone starts with its first rows again, however far it was scrolled before', () => {
  const { c, shown } = catalog('ios');
  assert.equal(shown(), 40);
  c.TV.gridShown = { 'discover:d:300:g0': 280 };
  assert.equal(shown(), 280, 'a refresh of the page keeps the rows that are there');
  c.draw();
  assert.equal(shown(), 40, 'opened anew, it has the first ones');
});

test('Back to the Catalog on an iPhone has the rows down to the game you were on, and a few more', () => {
  const { c, shown } = catalog('ios');
  c.TV.focusKey = 'd:g100';
  assert.equal(shown(), 128, 'row 13 has it, and three more follow');
  c.TV.focusKey = null;
  assert.equal(shown(), 128, 'a refresh right after keeps them');
  c.TV.gridShown = {};
  c.TV.focusKey = 'm:g100';
  assert.equal(shown(), 40, 'another row\'s game is not this grid\'s');
});

test('other systems keep eight rows at first, and the ones scrolled past', () => {
  const { c, shown } = catalog('windows');
  assert.equal(shown(), 64);
  c.TV.gridShown = { 'discover:d:300:g0': 280 };
  c.TV.focusKey = 'd:g100';
  assert.equal(shown(), 280);
});

test('grids that are gone from the page aren\'t kept in mind', () => {
  const { c, shown } = catalog('windows');
  for (let i = 0; i < 5; i++) shown();
  c.$ = (q) => (q === '[data-lazy="z5"]' ? {} : null);
  c.dropLazy();
  c.$ = () => null;
  assert.equal(c.lazyLeft(), 1);
});

test('the lifted cover is drawn together with its picture, not dark first', () => {
  const pic = { loading: 'lazy', decoding: 'async' };
  const { c, P } = page('ios');
  const made = new El(P);
  made.querySelectorAll = () => [pic];
  let when;
  P.root.append = (el) => { when = { ...pic, el }; };
  c.document.createElement = () => made;
  c.flatCard('<img>', 1, 2, 3, 4);
  assert.deepEqual(when, { loading: 'eager', decoding: 'sync', el: made }, 'asked for before it goes on the page');
  assert.equal(made.style.left + made.style.top + made.style.width + made.style.height, '1px2px3px4px');
});

// A grid of 100 games, seven to a row, five rows drawn; the one at `at` is on.
function growing(os, at, list = 100) {
  const { c } = page(os);
  const el = {}, drawn = Array.from({ length: 35 }, (_, i) => ({ contains: (x) => x === el && i === at }));
  const g = { dataset: { lazy: 'z1' }, closest: () => null, children: drawn, added: 0, insertAdjacentHTML(_, html) { this.added = html.split('|').length - 1; }, removeAttribute() {} };
  el.closest = () => g;
  c.TV.gridShown = {};
  c.poster = () => '|';
  c.games = Array.from({ length: list }, (_, i) => ({ id: 'g' + i }));
  vm.runInContext(fn('growGrid') + fn('moreRows') + "\nLAZY.set('z1', { list: games, key: 'k', opts: {}, shown: 35, cols: 7, sig: 's' });", c);
  c.growGrid(el);
  return g.added;
}

test('on an iPhone a step down a long list builds one row, and three always follow', () => {
  assert.equal(growing('ios', 13), 0, 'three rows follow already');
  assert.equal(growing('ios', 14), 7);
  assert.equal(growing('ios', 34), 21, 'a jump to the last row');
  assert.equal(growing('ios', 14, 38), 3, 'no more than there are');
  assert.equal(growing('android', 14), 42);
});

test('a finger that scrolls down a long list on an iPhone gets its next rows two screens ahead', () => {
  const { c } = page('ios');
  const g = { dataset: { lazy: 'z1' }, closest: () => null, bottom: 0, added: 0, insertAdjacentHTML(_, html) { this.added += html.split('|').length - 1; }, removeAttribute() {}, getBoundingClientRect() { return { bottom: this.bottom }; } };
  const reg = { getBoundingClientRect: () => ({ bottom: 800, height: 684 }) };
  Object.assign(c, { $$: () => [g], r0: (e) => e.getBoundingClientRect(), poster: () => '|', games: Array.from({ length: 100 }, (_, i) => ({ id: 'g' + i })) });
  c.TV.gridShown = {};
  vm.runInContext(fn('growDown') + fn('moreRows') + "\nLAZY.set('z1', { list: games, key: 'k', opts: {}, shown: 35, cols: 7, sig: 's' });", c);
  g.bottom = 2300;
  assert.equal(c.growDown(reg, 2), false);
  assert.equal(g.added, 0, 'its end is further away');
  g.bottom = 2100;
  assert.equal(c.growDown(reg, 2), true);
  assert.equal(g.added, 14);
});

test('an iPhone keeps the place of the saves line while where they stand is looked up', () => {
  const room = (os, saveStat, library = { zelda: {} }) => {
    const { c } = page(os);
    Object.assign(c, { S: { ...c.S, library, saveStat }, parentId: (id) => id, saveIdOf: (id) => id });
    vm.runInContext(fn('sbRoom'), c);
    return c.sbRoom('zelda') !== '';
  };
  assert.equal(room('ios', {}), true);
  assert.equal(room('ios', { zelda: null }), false, 'no answer: there is no line');
  assert.equal(room('ios', {}, {}), false, 'not installed');
  assert.equal(room('android', {}), false);
});

test('an iPhone builds the rows a swipe may reach while the page rests, two at a time', () => {
  const { c } = page('ios');
  const waits = [], reg = { isConnected: true, closest: () => null };
  let left = 3;
  Object.assign(c, { clearTimeout: () => {}, setTimeout: (f, ms) => { waits.push({ f, ms }); }, growDown: (r, screens) => { assert.equal(screens, 4); return left-- > 0; } });
  c.growAtRest(reg, 200);
  for (let i = 0; i < waits.length; i++) waits[i].f();
  assert.deepEqual(waits.map((x) => x.ms), [200, 50, 50, 50], 'until there are enough');
  left = 1;
  reg.isConnected = false;
  c.growAtRest(reg, 200);
  waits.pop().f();
  assert.equal(left, 1, 'nothing for a page that has gone');
});
