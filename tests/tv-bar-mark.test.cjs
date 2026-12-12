// Big Picture's bar: the name beside the mark only where it fits next to the sections. On a 1080p
// TV or a Steam Deck (both a 1920-wide stage) the sections filled the bar in English, the name ran
// right up to them, and in French or Ukrainian the clock was pushed past the edge.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../ui/tv.css'), 'utf8');
const px = (re) => Number(css.match(re)[1]);

test('the mark sits in a box as wide as the bar\'s end, outside the narrow bar', () => {
  assert.match(css, /\.tv-stage:not\(\.narrow\) \.tv-brand\{container:tv-brand\/inline-size;justify-self:stretch\}/);
  // The narrow bar (a phone or small tablet) already shows the mark alone, its ends sized to what they hold.
  assert.match(css, /\.tv-stage\.narrow \.tv-wm,html\.droid \.tv-wm\{display:none\}/);
});

test('the name goes when that box is too small for the mark and the name with room to spare', () => {
  const q = css.match(/@container tv-brand \(max-width:(\d+)px\)\{([^{]+)\{display:none\}\}/);
  assert.ok(q, 'the query is there');
  // More specific than the plain .tv-wm rule that shows it, which comes later.
  assert.equal(q[2], '.tv-brand .tv-wm');
  assert.match(css, /\.tv-wm\{height:24px;width:auto;display:block\}/);
  const [, , , w, h] = fs.readFileSync(path.join(__dirname, '../ui/img/wordmark.svg'), 'utf8').match(/viewBox="([\d.-]+) ([\d.-]+) ([\d.]+) ([\d.]+)"/).map(Number);
  const name = Math.ceil((px(/\.tv-wm\{height:(\d+)px/) * w) / h);
  const full = px(/\.tv-brand svg\{width:(\d+)px/) + px(/\.tv-brand\{[^}]*gap:(\d+)px/) + name;
  const limit = Number(q[1]);
  assert.ok(limit >= full + 24, `hidden below ${limit}px; mark and name take ${full}px`);
  // A 1440p screen (a 2133-wide stage) still has room for it in English: its sections take 1214px.
  assert.ok(limit < (2133 - 2 * 96 - 1214 - 2 * 28) / 2);
});
