// The window's scripts (ui/index.html) share one global scope: a top-level const, let or class
// declared in two of them, or one that has a function of the same name in another, stops the
// second script from loading at all ("Identifier has already been declared"), and with it the
// launcher. Each file's own tests load it alone, so they can't see this.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = path.join(__dirname, '../ui');
const scripts = [...fs.readFileSync(path.join(ui, 'index.html'), 'utf8').matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);

test('no two window scripts declare the same top-level name', () => {
  assert.ok(scripts.includes('app.js') && scripts.includes('games.js'));
  const lexical = new Map(), funcs = new Map();
  const clashes = [];
  for (const f of scripts) {
    const src = fs.readFileSync(path.join(ui, f), 'utf8');
    for (const m of src.matchAll(/^(?:const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      const n = m[1], was = lexical.get(n) || funcs.get(n);
      if (was && was !== f) clashes.push(`${n}: ${was} and ${f}`);
      lexical.set(n, f);
    }
    for (const m of src.matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm)) {
      const n = m[1], was = lexical.get(n);
      if (was && was !== f) clashes.push(`${n}: ${was} and ${f}`);
      if (!funcs.has(n)) funcs.set(n, f);
    }
  }
  assert.deepEqual(clashes, []);
});

// Two top-level functions of the same name don't stop a script: the later one quietly replaces the
// earlier for every file, so the earlier file then runs code that isn't its own.
test('no two window scripts declare the same top-level function', () => {
  const seen = new Map();
  const clashes = [];
  for (const f of scripts) {
    const src = fs.readFileSync(path.join(ui, f), 'utf8');
    for (const m of src.matchAll(/^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm)) {
      const was = seen.get(m[1]);
      if (was && was !== f) clashes.push(`${m[1]}: ${was} and ${f}`);
      if (!was) seen.set(m[1], f);
    }
  }
  assert.deepEqual(clashes, []);
});
