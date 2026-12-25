// Server is a fact on the game's listing and multiplayer one of its labels, the only places
// they're read: the catalog's old-style boot profiles and multiplayer field are gone.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const line = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const facts = new Function(`${['isServer', 'isMulti'].map(line).join('\n')} return { isServer, isMulti };`)();

test('the listing\'s server fact is read', () => {
  assert.equal(facts.isServer({ id: 'g', server: true }), true);
});

test('a multiplayer label makes it multiplayer', () => {
  assert.equal(facts.isMulti({ id: 'g', tags: ['Local Multiplayer'] }), true);
});

test('the old multiplayer field is not read', () => {
  assert.equal(facts.isMulti({ id: 'g', multiplayer: 'local', tags: [] }), false);
});

test('an old-style boot profile is not read', () => {
  const a = { id: 'g', boot: { multiplayer: 'local', server: true } };
  assert.equal(facts.isMulti(a), false);
  assert.equal(facts.isServer(a), false);
});

test('without them, there is nothing to show', () => {
  assert.equal(facts.isMulti({ id: 'g', tags: [] }), false);
  assert.equal(facts.isServer({ id: 'g' }), false);
});
