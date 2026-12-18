// The player's note, multiplayer and server are facts on the game's listing, the only place they're
// read: the catalog's old-style boot profiles are gone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const facts = new Function(`${['listingFact', 'isServer', 'isMulti', 'bootNote'].map(line).join('\n')} return { isServer, isMulti, bootNote };`)();

test('the listing\'s own facts are read', () => {
  const a = { id: 'g', player_note: 'Pick your USA ROM.', multiplayer: 'local', server: true };
  assert.equal(facts.bootNote(a), 'Pick your USA ROM.');
  assert.equal(facts.isMulti(a), true);
  assert.equal(facts.isServer(a), true);
});

test('an old-style boot profile is not read', () => {
  const a = { id: 'g', boot: { player_note: 'Answer Yes to its questions.', multiplayer: 'local', server: true } };
  assert.equal(facts.bootNote(a), '');
  assert.equal(facts.isMulti(a), false);
  assert.equal(facts.isServer(a), false);
});

test('without them, there is nothing to show', () => {
  assert.equal(facts.bootNote({ id: 'g' }), '');
  assert.equal(facts.isMulti({ id: 'g', tags: [] }), false);
  assert.equal(facts.isServer({ id: 'g' }), false);
});
