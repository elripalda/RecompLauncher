const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '../ui/app.css'), 'utf8');

// A game with no cover (or one whose cover couldn't be had) kept its placeholder shimmering
// forever, which redrew the window all the time: about 78% of a core on an idle Library.
test('a cover placeholder only shimmers while its picture is on its way', () => {
  const base = css.match(/^\.poster \.ph\{[^}]*\}/m)[0];
  assert.doesNotMatch(base, /animation/, 'the placeholder itself stands still');
  assert.match(css, /^\.poster \.ph:has\(~ img:not\(\.ld\)\),\.ghost \.ph\{animation:shimmer 1\.6s linear infinite\}/m);
  assert.doesNotMatch(css, /\.ph:has\(~ img\),img ~ \.ph\{animation:none/, 'the old rule that left picture-less ones shimmering is gone');
});
