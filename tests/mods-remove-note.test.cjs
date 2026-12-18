const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// One click on the bin can take out more than the mod clicked; the player is told which.
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const removeModSrc = app.match(/^async function removeMod\([^]*?^}/m)[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);

async function remove(alsoOut) {
  const toasts = [];
  const stubs = {
    S: { mods: { g: { installed: [{ full: 'A-Cool', name: 'Cool' }] } } },
    modBusy: {}, window: {}, tf, render() {}, fail() {}, loadMods: async () => {}, loadModUpdates() {}, modWorkStart() {}, modWorkEnd() {},
    invoke: async () => alsoOut, toast: (s) => toasts.push(s), listOf: (w) => w.join(' and '),
  };
  const run = new Function(...Object.keys(stubs), `${removeModSrc}; return removeMod;`)(...Object.values(stubs));
  await run('g', 'A-Cool');
  return toasts;
}

test('removing a mod says which needed mods came out with it', async () => {
  assert.deepEqual(await remove(['ModLib', 'Core']), ['Cool is out, and so is what only it needed: ModLib and Core.']);
});

test('removing a mod that brought nothing in says nothing more', async () => {
  assert.deepEqual(await remove([]), []);
});
