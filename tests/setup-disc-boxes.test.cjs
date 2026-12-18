// A game on several discs: each disc the core found goes in its own box (Setup::found, by the
// number the disc says), and a disc picked for another disc's box is turned away in words the
// player's language has. One drawing for the desktop and Big Picture (setup-steps.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stepsContext: context } = require('./steps-context.cjs');

const disc = (n, x) => Object.assign({ id: `disc${n}`, label: `Disc ${n}`, role: 'disc', file: true, active: true, path: null, extensions: ['iso'] }, x);
const fourDiscs = (x) => Object.assign({ needs: 'Disc 1', kind: 'iso', copy: null, copy_extensions: ['iso'], inputs: [disc(2), disc(3), disc(4)], prepare_options: [] }, x);
const game = { name: 'Recomp', game: 'Long Voyage' };

test('discs the core found fill their own boxes, tagged as found', () => {
  const c = context({ lv: { path: '/roms/Long Voyage (Disk 1).iso' } });
  const found = { disc2: '/roms/Long Voyage (Disk 2).iso', disc3: '/roms/Long Voyage (Disk 3).iso', disc4: '/roms/Long Voyage (Disk 4).iso' };
  const rows = c.stepsRows('lv', fourDiscs({ found }), {});
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(byId.game.path, '/roms/Long Voyage (Disk 1).iso');
  assert.equal(byId.disc2.path, found.disc2);
  assert.equal(byId.disc4.path, found.disc4);
  assert.equal(byId.disc4.how, 'found');
  assert.equal(c.stepsModel('lv', fourDiscs({ found }), {}).missing.length, 0);
});

test('a disc box the core found nothing for still asks for its disc', () => {
  const c = context({ lv: { path: '/roms/Long Voyage (Disk 1).iso' } });
  const m = c.stepsModel('lv', fourDiscs({ found: { disc2: '/roms/Long Voyage (Disk 2).iso' } }), {});
  assert.deepEqual(m.missing.map((r) => r.id), ['disc3', 'disc4']);
});

test('a disc the player picked stays in its box over a found one', () => {
  const c = context();
  const su = fourDiscs({ inputs: [disc(2, { path: '/mine/Disc 2.iso' }), disc(3), disc(4)], found: { disc2: '/roms/Long Voyage (Disk 2).iso' } });
  const row = c.stepsRows('lv', su, {}).find((r) => r.id === 'disc2');
  assert.equal(row.path, '/mine/Disc 2.iso');
  assert.notEqual(row.how, 'found');
});

test('a disc picked for another disc\'s box is refused with both numbers, translated', () => {
  const said = [];
  const tf = (s, v) => { said.push([s, v]); return s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)); };
  const c = context({}, { tf });
  const html = c.stepsView('lv', fourDiscs(), { error: 'This is Disc 4. This box needs Disc 1.' }, game);
  assert.match(html, /<p class="su-err" role="alert">This is Disc 4\. This box needs Disc 1\.<\/p>/);
  const [key, values] = said.find(([s]) => s.startsWith('This is Disc'));
  assert.equal(key, 'This is Disc {disc}. This box needs Disc {box}.');
  assert.equal(values.disc, 4);
  assert.equal(values.box, 1);
});

test('any other message is translated as it is', () => {
  const c = context({}, { t: (s) => (s === 'That file is already picked for another slot.' ? 'Schon gewählt.' : s) });
  assert.equal(c.stepsSaid('That file is already picked for another slot.'), 'Schon gewählt.');
});
