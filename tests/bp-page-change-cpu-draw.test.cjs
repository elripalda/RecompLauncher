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

// tv.js's own words for the system it runs on (android, ios, and mobile for either), reading S.os.
const osLines = ['android', 'ios', 'mobile'].map((k) => tv.match(new RegExp(`^ {2}const ${k} = .*$`, 'm'))[0]).join('\n');

// tv.js's own cpuDraw and the function named, in a page whose body has the classes given, on a PC
// unless another system is named.
function withBody(classes, name, os = 'windows') {
  const c = vm.createContext({ S: { os }, document: { body: { classList: { contains: (k) => classes.includes(k) } } } });
  vm.runInContext(osLines + '\n' + cpuDrawLine + '\n' + fn(tv, name, '  '), c);
  return c;
}

// fly() as far as the camera starting: opening the page at once goes through go(); flying on reaches
// libAppOf, which stops it there.
function flyFrom(classes, os = 'windows') {
  const c = withBody(classes, 'fly', os);
  const opened = [], lifted = [];
  Object.assign(c, {
    TV: { flying: false },
    stage: () => ({}),
    faceOf: () => ({ left: 0, top: 0, width: 200, height: 300 }),
    calm: () => false,
    flyLight: (el, id) => lifted.push(id),
    go: (view, id) => opened.push([view, id]),
    libAppOf: () => { throw new Error('flying'); },
  });
  return { c, opened, lifted };
}

test('on a graphics card a new page comes in with its entrance', () => {
  assert.equal(withBody([], 'entranceOf').entranceOf('in'), ' tvx-in');
});

test('drawn on the processor a new page comes in without its entrance', () => {
  assert.equal(withBody(['cpu-draw'], 'entranceOf').entranceOf('back'), '');
});

test('on Android a new page still comes in with its entrance', () => {
  assert.equal(withBody([], 'entranceOf', 'android').entranceOf('in'), ' tvx-in');
});

test('on an iPhone or iPad a new page has no entrance but at start-up', () => {
  assert.equal(withBody([], 'entranceOf', 'ios').entranceOf('in'), '');
  assert.equal(withBody([], 'entranceOf', 'ios').entranceOf('game'), '');
  assert.equal(withBody([], 'entranceOf', 'ios').entranceOf('boot'), ' tvx-boot');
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

// A phone's or tablet's graphics chip: only the cover lifts (flyLight), the page is never flown through.
for (const os of ['android', 'ios']) {
  test(`on a phone or tablet (${os}), opening a game lifts its cover instead of flying the camera`, () => {
    const { c, opened, lifted } = flyFrom([], os);
    c.fly({}, 'game-1');
    assert.deepEqual(lifted, ['game-1']);
    assert.deepEqual(opened, []);
  });

  test(`on a phone or tablet (${os}) drawn on the processor, the game's page simply opens`, () => {
    const { c, opened, lifted } = flyFrom(['cpu-draw'], os);
    c.fly({}, 'game-1');
    assert.deepEqual(opened, [['game', 'game-1']]);
    assert.deepEqual(lifted, []);
  });
}
