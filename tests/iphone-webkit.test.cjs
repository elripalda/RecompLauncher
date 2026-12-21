// An iPhone shows the page in its own web engine, which differs from Android's in a few ways the
// phone layout has to know about: what stops a whole file from loading, when the keyboard comes up,
// what a flick does to a list, and what it has the speed to draw.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js');
const css = read('ui/phone.css');
const index = read('ui/index.html');

test('no script the page loads writes a look-behind between slashes', () => {
  // Written that way it's a mistake to iOS before 16.4, and the whole file stops loading there.
  // As text handed to new RegExp it only fails where it's used.
  const scripts = ['droid.js', ...[...index.matchAll(/<script src="([^"]+\.js)"/g)].map((m) => m[1])];
  assert.ok(scripts.includes('app.js') && scripts.includes('phone.js') && scripts.includes('tv.js'));
  for (const f of new Set(scripts)) {
    read(`ui/${f}`).split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/\(\?<[=!]/g)) {
        const before = line.slice(0, m.index), at = before.lastIndexOf('new RegExp(');
        // Since new RegExp( there is only its text, still open.
        assert.ok(at >= 0 && /^new RegExp\(\s*(['"`])(?:(?!\1).)*$/.test(before.slice(at)), `${f}:${i + 1} has a look-behind outside new RegExp('...')`);
      }
    });
  }
});

// openSearch, run with stand-ins that write down what happens and in which order.
function search(ios) {
  const body = phone.match(/^ {2}function openSearch\(\) \{[\s\S]*?^ {2}\}$/m)[0];
  const did = [], timers = [];
  const box = { focus: () => did.push('focus') };
  const so = {
    html: '',
    set innerHTML(v) { this.html = v; },
    get offsetWidth() { did.push('laid out'); return 0; },
    classList: { add: (c) => did.push(c) },
    scrollTop: 0,
  };
  const P = {};
  const run = new Function('el', 'P', '$', 'esc', 't', 'ic', 'searchResults', 'hideUnder', 'frameSync', 'buzz', 'IOS', 'setTimeout', `${body} return openSearch;`);
  run({ so }, P, () => box, (x) => x, (x) => x, () => '', () => '', () => {}, () => {}, () => {}, ios, (f, ms) => timers.push([f, ms]))();
  return { did, timers, so, P };
}

test('on an iPhone the search box is picked while the tap is handled, so the keyboard comes up', () => {
  const { did, timers } = search(true);
  assert.deepEqual(did, ['laid out', 'on', 'focus']);
  assert.equal(timers.length, 0);
});

test('on Android the search box is picked once the search has faded in, as before', () => {
  const { did, timers, P } = search(false);
  assert.deepEqual(did, ['on']);
  assert.equal(timers.length, 1);
  assert.equal(timers[0][1], 260);
  timers[0][0]();
  assert.deepEqual(did, ['on', 'focus']);
  // Closed again before the moment came: left alone.
  did.length = 0;
  P.search = false;
  timers[0][0]();
  assert.deepEqual(did, []);
});

test('an iPhone types a search as it is spelled: no corrections, no capital first letter', () => {
  assert.match(search(true).so.html, /enterkeyhint="search" autocorrect="off" autocapitalize="off" spellcheck="false">/);
  assert.match(search(false).so.html, /autocomplete="off" enterkeyhint="search"><\/label>/);
});

// The iPhone's keyboard rules, run against a stand-in page.
function keyboard(ios) {
  const block = phone.match(/^ {2}if \(IOS\) \{\n {4}\/\/ The keyboard lies over[\s\S]*?^ {2}\}$/m)[0];
  const on = {}, timers = [], scrolls = [];
  const doc = { activeElement: null };
  const field = (id) => ({ id, blurred: 0, blur() { this.blurred++; doc.activeElement = null; }, matches: (s) => s === 'input,textarea' });
  new Function('IOS', 'root', 'document', 'setTimeout', 'scrollTo', block)(ios, { addEventListener: (k, f) => { on[k] = f; } }, doc, (f) => timers.push(f), (x, y) => scrolls.push([x, y]));
  return { on, timers, scrolls, doc, field };
}
const inside = (sel) => ({ closest: (s) => (s === sel ? {} : null) });

test('Android gets none of the iPhone keyboard rules', () => {
  assert.deepEqual(Object.keys(keyboard(false).on), []);
});

test('the Search key puts the iPhone keyboard away, but not while a word is being put together', () => {
  const k = keyboard(true), q = k.field('ph-q');
  k.doc.activeElement = q;
  k.on.keydown({ key: 'Enter', isComposing: true });
  assert.equal(q.blurred, 0);
  k.on.keydown({ key: 'a' });
  assert.equal(q.blurred, 0);
  k.on.keydown({ key: 'Enter' });
  assert.equal(q.blurred, 1);
  // Another box (a review being written): Enter is a new line there.
  const other = k.field('');
  k.doc.activeElement = other;
  k.on.keydown({ key: 'Enter' });
  assert.equal(other.blurred, 0);
});

test('dragging what the search found puts the keyboard away; touching the bar does not', () => {
  const k = keyboard(true), q = k.field('ph-q');
  k.doc.activeElement = q;
  k.on.touchmove({ target: inside('.ph-sobar') });
  assert.equal(q.blurred, 0);
  k.on.touchmove({ target: inside('.ph-sores') });
  assert.equal(q.blurred, 1);
});

test('the page goes back to its top once the keyboard is done with, not while moving to another box', () => {
  const k = keyboard(true), a = k.field('a'), b = k.field('b');
  // A button losing focus isn't the keyboard going.
  k.on.focusout({ target: { matches: () => false } });
  assert.equal(k.timers.length, 0);
  k.on.focusout({ target: a });
  k.doc.activeElement = b;
  k.timers.pop()();
  assert.deepEqual(k.scrolls, []);
  k.on.focusout({ target: b });
  k.doc.activeElement = null;
  k.timers.pop()();
  assert.deepEqual(k.scrolls, [[0, 0]]);
});

test('on an iPhone Home settles in whole as the wall lifts off it; Android keeps its plain fade', () => {
  const end = phone.slice(phone.indexOf('function endBoot()'), phone.indexOf('function firstScreen('));
  const settle = "if (IOS && v && v.animate && !still()) v.animate([{ transform: 'scale(.955)' }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.22,1,.36,1)' });";
  assert.ok(end.includes(settle));
  // Begun with the fade, and over before redraws are let through again (700 ms).
  assert.ok(end.indexOf(settle) < end.indexOf("b.classList.add('out');"));
  assert.equal((end.match(/\.animate\(/g) || []).length, 1);
});

test('the iPhone-only looks are only for iPhone, and Android\'s rules are as they were', () => {
  // One banner a swipe.
  assert.match(css, /^\.ph-hero>button\{flex:none;width:100%;height:494px;position:relative;scroll-snap-align:center;overflow:hidden\}$/m);
  assert.match(css, /^html\.ios \.ph-hero>button\{scroll-snap-stop:always\}$/m);
  // A long grid is drawn whole.
  assert.match(css, /^\.ph-grid\.long \.ph-gcard\{content-visibility:auto;contain-intrinsic-size:auto 200px\}$/m);
  assert.match(css, /^html\.ios \.ph-grid\.long \.ph-gcard\{content-visibility:visible\}$/m);
  // Search is frosted, and solid again in Performance mode and with Reduce Transparency.
  assert.match(css, /^\.ph-so\{position:absolute;inset:0;z-index:35;background:rgb\(var\(--bgc\)\);/m);
  assert.match(css, /^html\.ios body \.ph-so\{background:rgba\(var\(--bgc\),\.78\);-webkit-backdrop-filter:blur\(26px\) saturate\(1\.6\) !important;backdrop-filter:blur\(26px\) saturate\(1\.6\) !important\}$/m);
  assert.match(css, /^html\.ios body #phone\.ph-lite \.ph-so,html\.ios body #phone\.ph-solid \.ph-so\{background:rgb\(var\(--bgc\)\);-webkit-backdrop-filter:none !important;backdrop-filter:none !important\}$/m);
  // The wide button under Achievements stays inside the page's edges.
  assert.match(css, /^html\.ios \.ph-btn\.wide\.ph-achsign\{width:calc\(100% - var\(--ol\) - var\(--or\)\)\}$/m);
});
