// Full Big Picture's Achievements page follows the open beta: no tester sign-up while it's open.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8').replace(/\r\n/g, '\n');
const at = src.indexOf('const closed = st.open === false;');
const end = src.indexOf("t('Loading…');", at);
const block = src.slice(at, end + "t('Loading…');".length);
// eslint-disable-next-line no-new-func
const lineFor = new Function('signed', 'st', 'pending', 't', `${block}\nreturn line;`);
const t = (s) => s;

test('signed out during the open beta: sign in, nothing to sign up for', () => {
  assert.ok(at > 0 && end > at);
  assert.equal(lineFor(false, {}, false, t), 'Sign in to start unlocking achievements.');
  assert.equal(lineFor(false, { open: true }, false, t), 'Sign in to start unlocking achievements.');
});

test('closed to new players: the tester sign-up, worded Sign up', () => {
  assert.equal(lineFor(false, { open: false }, false, t), 'Sign in, then sign up as a tester on the Achievements page in the desktop view.');
  assert.equal(lineFor(true, { open: false }, false, t), 'Sign up as a tester on the Achievements page in the desktop view.');
});

test('signed in while open waits for the website instead of asking to apply', () => {
  assert.equal(lineFor(true, {}, false, t), 'Loading…');
  assert.match(lineFor(true, { open: false }, true, t), /on the list/);
});

test('the pill says Beta, not Alpha', () => {
  assert.ok(!src.includes("t('Alpha')"));
  assert.ok(src.includes("pending ? t('On the List') : t('Beta')"));
  assert.ok(!/apply to be a tester/i.test(src));
});
