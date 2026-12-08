// A page change is drawn at once and never passes through black. Windows cross-faded pages (a view
// transition): it held the old page for a frame or more and faded into a page whose parts were still
// coming in, and Back faded the old page out to nothing before drawing the one you came from.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../ui/app.css'), 'utf8');

function fn(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let i = app.indexOf('{', start), depth = 0;
  for (; i < app.length; i++) {
    if (app[i] === '{') depth++;
    if (app[i] === '}' && --depth === 0) break;
  }
  return app.slice(start, i + 1);
}

test('no page change waits for a cross-fade', () => {
  assert.doesNotMatch(app, /startViewTransition/);
  assert.doesNotMatch(css, /::view-transition/);
});

test('Back draws the page you came from straight away, where you left it', () => {
  const S = { back: [{ view: 'home', arg: null, tab: null, scroll: 420 }], view: 'game', arg: 'a', tab: 'overview' };
  const main = { scrollTop: 0 };
  const seen = [];
  const back = new Function('S', '$', 'closeMenu', 'go', 'render', `${fn('back')} return back;`)(
    S, () => main, () => {}, () => assert.fail('nothing to go back to'), () => seen.push({ view: S.view, anim: S.anim }));
  back();
  assert.deepEqual(seen, [{ view: 'home', anim: 'enter-back' }]);
  assert.equal(main.scrollTop, 420);
  assert.doesNotMatch(fn('back'), /\.animate\(/);
});

test('a page comes in visible: no entrance starts from nothing', () => {
  for (const k of ['pageIn', 'tileIn', 'backIn']) {
    const rule = css.match(new RegExp(`@keyframes ${k}\\{from\\{([^}]*)\\}\\}`));
    assert.ok(rule, k);
    const opacity = Number((rule[1].match(/opacity:([\d.]+)/) || [])[1]);
    assert.ok(opacity >= 0.5, `${k} starts at opacity ${opacity}`);
  }
  assert.doesNotMatch(css.match(/@keyframes heroIn\{[^}]*\}\}/)[0], /opacity/);
});

test('a page settles in under a third of a second', () => {
  const lines = css.split('\n').filter((l) => /^main\.enter/.test(l));
  const secs = [], delays = [0];
  for (const l of lines) {
    for (const [, d, wait] of l.matchAll(/animation:(?:pageIn|tileIn|backIn) ([\d.]+)s var\(--ease\)(?: ([\d.]+)s)? backwards/g)) { secs.push(Number(d)); delays.push(Number(wait || 0)); }
    for (const [, wait] of l.matchAll(/animation-delay:([\d.]+)s/g)) delays.push(Number(wait));
  }
  assert.ok(secs.length >= 5);
  const longest = Math.max(...secs) + Math.max(...delays);
  assert.ok(longest <= 0.3, `the last part settles at ${longest}s`);
  // A grid's tiles follow one another 5 ms apart, at most 18 of them (render() caps --i).
  assert.match(css, /animation-delay:calc\(var\(--i,0\)\*5ms\)/);
  assert.match(app, /el\.style\.setProperty\('--i', Math\.min\(i\+\+, 18\)\)/);
});
