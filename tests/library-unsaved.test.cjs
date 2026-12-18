const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// A game list (library.json) that couldn't be saved: the notice, once per failure, the same on the
// desktop and in Big Picture. The real functions from app.js run against small stand-ins.
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const fn = (name) => app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const tf = (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// libraryUnsaved with every notice it asks for written down.
function notices() {
  const asked = [];
  const stubs = { S: {}, t: (s) => s, tf, esc, ask: (...a) => asked.push(a) };
  const src = `${fn('libraryUnsaved')}; ${fn('libraryUnsavedNotice')}; return libraryUnsaved;`;
  const said = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  return { said, asked };
}

const failure = (n) => ({ error: 'No space left on device', file: '/home/p/.local/share/RecompLauncher/library.json', n });

test('a failure is said once, though the event and the state both bring it', () => {
  const { said, asked } = notices();
  said(failure(1));
  said(failure(1));
  assert.equal(asked.length, 1);
});

test('a later failure is said again', () => {
  const { said, asked } = notices();
  said(failure(1));
  said(null);
  said(failure(2));
  assert.equal(asked.length, 2);
});

test('a state with nothing unsaved says nothing', () => {
  const { said, asked } = notices();
  said(null);
  said(undefined);
  assert.equal(asked.length, 0);
});

test('the notice names the error and where the list is', () => {
  const { said, asked } = notices();
  said(failure(1));
  const [title, body] = asked[0];
  assert.equal(title, 'Your Game List Couldn\'t Be Saved');
  assert.match(body, /No space left on device/);
  assert.match(body, /<code>\/home\/p\/\.local\/share\/RecompLauncher\/library\.json<\/code>/);
});

test('Big Picture gets the same notice in its own sheet', () => {
  const { said, asked } = notices();
  said(failure(1));
  const [title, body, , , tv] = asked[0];
  assert.equal(tv, `<h2>${title}</h2>${body}`);
});

test('the window hears the failure at once, and from the state for a window opened later', () => {
  assert.match(app, /T\.event\.listen\('library-unsaved', \(\{ payload \}\) => libraryUnsaved\(payload\)\);/);
  assert.match(app, /^ {2}libraryUnsaved\(st\.librarySave\);$/m);
});
