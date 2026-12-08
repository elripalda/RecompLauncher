// A page's entrance animations let go once they end. One that kept its last frame (fill mode both
// or forwards) kept its element on a layer of its own for as long as the page was open: every tile
// of a 120-game Library was its own layer, and a scroll moved all of them on every frame. Backwards
// looks the same (each keyframe here only says where it comes in from) and still shows the first
// frame while a tile waits for its turn. app.css's rules are read here as the window reads them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'ui/app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// The top-level rules as { selectors, body }, with @media, @keyframes and the like taken out first.
const flat = css.replace(/@[^{;]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
const RULES = [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1].split(',').map((x) => x.trim()), body: m[2] }));

// The words of the animation on the rule for this exact selector.
function animationOf(selector) {
  const rule = RULES.find((r) => r.selectors.includes(selector) && /(^|;)animation:/.test(r.body));
  assert.ok(rule, `${selector} has an animation`);
  return /(?:^|;)animation:([^;]+)/.exec(rule.body)[1].trim().split(/\s+/);
}

// It lets go once it ends: it doesn't keep its last frame.
function letsGo(selector) {
  const words = animationOf(selector);
  assert.ok(!words.includes('both') && !words.includes('forwards'), `${selector}: ${words.join(' ')}`);
}

test('each part of a page lets go of its entrance once it ends', () => {
  letsGo('main.enter .page>*');
  letsGo('main.enter-back>*');
});

test('each tile of the Library, Catalog and Screenshots lets go of its entrance', () => {
  for (const s of ['main.enter .grid>.tile', 'main.enter-soft .grid>.tile', 'main.enter .shotgrid>.shot', 'main.enter-soft .shotgrid>.shot']) letsGo(s);
});

test('a game page\'s parts and its tabs let go of their entrance', () => {
  for (const s of ['main.enter-game .gp-hero>img', 'main.enter-game .gp-top', 'main.enter-game .tabs', 'main.enter-game .g-body', '.g-body>.stack']) letsGo(s);
});

test('a Settings section, the Home banner and the play time bars let go of their entrance', () => {
  for (const s of ['.set-body.swap', '.slide.on .sl-in>*', '.slide.on .sl-cover', '.bars i']) letsGo(s);
});

test('a tile waiting for its turn still shows its entrance\'s first frame', () => {
  assert.ok(animationOf('main.enter .grid>.tile').includes('backwards'));
  assert.ok(animationOf('main.enter .page>*').includes('backwards'));
});
