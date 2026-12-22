'use strict';
// index.html loads every script into one page, so a const that repeats another script's function
// stops that whole script, and a repeated function quietly replaces the first.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ui = path.join(__dirname, '..', 'ui');
const scripts = [...fs.readFileSync(path.join(ui, 'index.html'), 'utf8').matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]);

function topNames(file) {
  const code = fs.readFileSync(path.join(ui, file), 'utf8');
  const found = code.matchAll(/^(?:const|let|class|(?:async )?function) +([\w$]+)/gm);
  return new Set([...found].map((m) => m[1]));
}

test('no two scripts of the page use the same top-level name', () => {
  const owner = new Map();
  const twice = [];
  for (const file of scripts) {
    for (const name of topNames(file)) {
      if (owner.has(name)) twice.push(`${name}: ${owner.get(name)} and ${file}`);
      owner.set(name, file);
    }
  }
  assert.ok(owner.size > 1000, 'the scripts were read');
  assert.deepEqual(twice, []);
});
