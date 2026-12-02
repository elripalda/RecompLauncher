// Big Picture's Settings: a setting with its choices in a row (Size, Theme, Backdrop...). A tap or
// click on one of the choices moved to the next one, whichever was tapped. Now it picks the one
// tapped. A press anywhere else on the row, or A, still moves to the next.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tv = fs.readFileSync(path.join(__dirname, '..', 'ui/tv.js'), 'utf8');
const at = tv.indexOf("const seg = el.dataset.seg && e.target.closest('.tv-seg > span');");
const block = tv.slice(at, tv.indexOf('activate(el);', at) + 'activate(el);'.length);

test('a tap on a choice steps straight to it', () => {
  assert.ok(at > 0);
  assert.match(block, /to = all\.indexOf\(seg\), at = all\.findIndex\(\(x\) => x\.classList\.contains\('on'\)\)/);
  assert.match(block, /return to === at \? sfx\('select'\) : segStep\(el\.dataset\.tvact, to - at\);/);
  // Anything else still goes through the usual press.
  assert.match(block, /\}\s*activate\(el\);$/);
});

test('segStep takes any step, not only one either way', () => {
  const body = tv.match(/^ {2}async function segStep\(act, dir\) \{[\s\S]*?^ {2}\}$/m)[0];
  assert.match(body, /list\[\(list\.indexOf\(cur\) \+ dir \+ list\.length\) % list\.length\]/);
  assert.match(body, /\(now \+ dir \+ 3\) % 3/);
});

test('every row lists its choices in the order segStep rolls through them', () => {
  const rows = { size: ["'', 'small', 'medium', 'large'", "N_('Auto'), N_('Smaller'), N_('Medium'), N_('Larger')"],
    bgmode: ["'', 'grid', 'drift', 'art'", "N_('Aurora'), N_('Grid'), N_('Drift'), N_('Game Art')"],
    glyphs: ["'', 'xbox', 'ps', 'nintendo', 'steam'", "N_('Automatic'), 'Xbox', 'PlayStation', 'Nintendo', 'Steam'"],
    clock: ["'', '12', '24'", "['', t('Auto')], ['12', clockSample('12')], ['24', clockSample('24')]"] };
  for (const [act, [roll, shown]] of Object.entries(rows)) {
    assert.ok(tv.includes(`roll([${roll}]`), act);
    assert.ok(tv.includes(shown), act);
  }
});
