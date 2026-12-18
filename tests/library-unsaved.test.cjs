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

// libraryUnsaved with every notice it asks for written down. `S`: the window's state, the player's
// language in unless it says otherwise. `tv`: Big Picture, with a sheet open while `sheet()` says so.
function notices({ S = { langLoaded: true }, tv = false, sheet = () => false } = {}) {
  const asked = [], later = [];
  const stubs = {
    S, t: (s) => s, tf, esc, ask: (...a) => asked.push(a), inTV: () => tv,
    window: { tvSheetOpen: sheet }, setTimeout: (f) => later.push(f),
  };
  const src = `${fn('libraryUnsaved')}; ${fn('langIsIn')}; ${fn('libraryUnsavedNotice')}; return { said: libraryUnsaved, langIsIn };`;
  const { said, langIsIn } = new Function(...Object.keys(stubs), src)(...Object.values(stubs));
  return { said, langIsIn, asked, later };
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

test('an older failure that arrives after a newer one is not said', () => {
  const { said, asked } = notices();
  said(failure(2));
  said(failure(1));
  assert.equal(asked.length, 1);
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

test('a failure found before the player\'s language is in waits for it', () => {
  const { said, langIsIn, asked } = notices({ S: {} });
  said(failure(1));
  assert.equal(asked.length, 0);
  langIsIn();
  assert.equal(asked.length, 1);
});

// start runs once the page loads, with the whole window behind it, so only its order is checked.
test('start says a waiting notice once the language is in', () => {
  assert.match(app, /^ {2}await loadLang\(.*\);\n {2}tDom\(\);\n {2}langIsIn\(\);$/m);
});

test('in Big Picture, a question already open is answered before the notice shows', () => {
  let open = true;
  const { said, asked, later } = notices({ tv: true, sheet: () => open });
  said(failure(1));
  assert.equal(asked.length, 0);
  open = false;
  later.shift()();
  assert.equal(asked.length, 1);
});

// One line of app.js run as it is, with the stand-ins named.
function runLine(source, stubs) {
  return new Function(...Object.keys(stubs), source)(...Object.values(stubs));
}

test('the library-unsaved event brings the notice at once', () => {
  const { said, asked } = notices();
  const heard = {};
  const T = { event: { listen: (name, f) => { heard[name] = f; } } };
  runLine(app.match(/^T\.event\.listen\('library-unsaved'.*$/m)[0], { T, libraryUnsaved: said });
  heard['library-unsaved']({ payload: failure(1) });
  assert.equal(asked.length, 1);
});

test('the state brings the notice to a window opened since', () => {
  const { said, asked } = notices();
  const st = { librarySave: failure(1) };
  runLine(fn('refreshState').match(/^ {2}libraryUnsaved\(st\.librarySave\);$/m)[0], { st, libraryUnsaved: said });
  assert.equal(asked.length, 1);
});
