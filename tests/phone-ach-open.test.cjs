// The phone's Achievements page for a player who isn't in yet. They're open to everyone in the beta
// (the website's ach_open), so signing in is all it takes: no "apply to be a tester", and no
// "desktop view", which a phone doesn't have. Only while they're closed do testers sign up, on a PC.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const phone = fs.readFileSync(path.join(__dirname, '..', 'ui/phone.js'), 'utf8');
const body = phone.match(/^ {2}function achLine\(signed, st, pending\) \{[\s\S]*?^ {2}\}$/m)[0];
const achLine = new Function('t', `${body} return achLine;`)((s) => s);

test('signed out: sign in, that\'s all', () => {
  assert.equal(achLine(false, {}, false), 'Sign in to start unlocking achievements.');
});

test('signed in while they\'re open: the page is on its way', () => {
  assert.equal(achLine(true, {}, false), 'Loading…');
  assert.equal(achLine(true, { open: true }, false), 'Loading…');
});

test('closed: on the list, or sign up on a PC', () => {
  assert.match(achLine(true, { open: false }, true), /on the list/);
  assert.equal(achLine(true, { open: false }, false), 'Sign up as a tester on the Achievements page on your PC.');
});

test('the phone never says apply or desktop view', () => {
  assert.doesNotMatch(phone, /apply to be a tester|desktop view/i);
  assert.equal((phone.match(/achLine\(signed, st, pending\)/g) || []).length, 4, 'both pages and a game\'s page use it');
});
