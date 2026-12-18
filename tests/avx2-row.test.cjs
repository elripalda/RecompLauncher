// The Processor (AVX2) row on a game's Before you play card (Big Picture shows the same rows): it
// comes only from what the game's listing asks for, never from its console.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const fn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];

// The real readyRows on a Windows PC whose processor has AVX but not AVX2.
function rowsOnAvxOnlyPc(a) {
  const c = vm.createContext({
    S: { os: 'windows', easy: new Set(), cat: {}, library: {}, owned: {}, setup: {}, pc: { avx: true, avx2: false } },
    t: (s) => s, tf: (s) => s, esc: String,
    status: () => 'get', buildWaits: () => false, copyState: () => null, setupStatus: () => null, copyNotNeeded: () => false,
    copyFormats: () => ({ exts: [] }), fmtTags: () => '', copyLine: () => '', missLine: () => '', otherFileRows: () => [], systemRows: () => [],
  });
  vm.runInContext(`${line('feedsCopy')}\n${fn('readyRows')}\nthis.readyRows = readyRows;`, c);
  return Array.from(c.readyRows(a));
}

test('an Xbox 360 recomp whose listing doesn\'t ask for AVX2 has no AVX2 row', () => {
  const rows = rowsOnAvxOnlyPc({ id: 'sonic', name: 'Sonic', origin: 'x360' });
  assert.equal(rows.find((r) => r.k === 'Processor (AVX2)'), undefined);
});

test('a recomp whose listing asks for AVX2 shows it missing on a PC without it', () => {
  const rows = rowsOnAvxOnlyPc({ id: 'other', name: 'Other', origin: 'x360', requires: { avx2: true } });
  const row = rows.find((r) => r.k === 'Processor (AVX2)');
  assert.equal(row.v, false);
  assert.equal(row.d, 'It needs a processor from 2013 or later');
});
