// Big Picture's page changes where the web view draws on the processor (body.cpu-draw): a new page is
// simply there, without its entrance, and opening a game opens its page without the camera flying
// through the page you were on. With a graphics card both stay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const cpuDrawLine = tv.match(/^ {2}const cpuDraw = .*$/m)[0];

// tv.js's own cpuDraw and the function named, in a page whose body has the classes given.
function withBody(classes, name) {
  const c = vm.createContext({ document: { body: { classList: { contains: (k) => classes.includes(k) } } } });
  vm.runInContext(cpuDrawLine + '\n' + fn(tv, name, '  '), c);
  return c;
}

// fly() as far as the camera starting: opening the page at once goes through go(); flying on reaches
// libAppOf, which stops it there.
function flyFrom(classes) {
  const c = withBody(classes, 'fly');
  const opened = [];
  Object.assign(c, {
    TV: { flying: false },
    stage: () => ({}),
    faceOf: () => ({ left: 0, top: 0, width: 200, height: 300 }),
    calm: () => false,
    android: () => false,
    go: (view, id) => opened.push([view, id]),
    libAppOf: () => { throw new Error('flying'); },
  });
  return { c, opened };
}

test('on a graphics card a new page comes in with its entrance', () => {
  assert.equal(withBody([], 'entranceOf').entranceOf('in'), ' tvx-in');
});

test('drawn on the processor a new page comes in without its entrance', () => {
  assert.equal(withBody(['cpu-draw'], 'entranceOf').entranceOf('back'), '');
});

test('a redraw of the page that is up has no entrance', () => {
  assert.equal(withBody([], 'entranceOf').entranceOf(''), '');
});

test('every page Big Picture draws takes its entrance from entranceOf', () => {
  assert.match(fn(tv, 'draw', '  '), /fresh\.className = 'tv-stage' \+ entranceOf\(anim\);/);
  assert.equal((tv.match(/tvx-' \+/g) || []).length, 1);
});

test('drawn on the processor, opening a game opens its page without the camera flying', () => {
  const { c, opened } = flyFrom(['cpu-draw']);
  c.fly({}, 'game-1');
  assert.deepEqual(opened, [['game', 'game-1']]);
  assert.equal(c.TV.flying, false);
});

test('on a graphics card, opening a game still flies the camera into it', () => {
  const { c } = flyFrom([]);
  assert.throws(() => c.fly({}, 'game-1'), /flying/);
});
