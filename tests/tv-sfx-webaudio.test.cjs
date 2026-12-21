// Big Picture's sounds play through Web Audio. Linux's WebKitGTK and the Mac's WebKit refuse an
// <audio> from the app's own tauri:// address, so the files are fetched and decoded instead, with an
// AAC copy for a WebKit that can't decode the WebM (Opus) one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const sounds = tv.slice(tv.indexOf('  // ---------- sounds ----------'), tv.indexOf('  // ---------- the stage ----------'));
const tick = () => new Promise((r) => setImmediate(r));

// The sounds code in a page where only the files named in `decodes` decode.
function page({ decodes = ['webm'], settings = {}, noSound = false } = {}) {
  const seen = { fetched: [], started: [], stopped: 0, audioTags: 0 };
  class Ctx {
    constructor() { this.state = 'running'; this.currentTime = 0; this.destination = {}; }
    resume() {}
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createBufferSource() {
      const src = { connect() {}, start() { seen.started.push(src.buffer.name); }, stop() { seen.stopped++; } };
      return src;
    }
    decodeAudioData(b, ok, no) { if (decodes.includes(b.ext)) ok({ name: b.name }); else no(new Error('EncodingError')); }
  }
  const c = vm.createContext({
    S: { settings, noSound },
    ios: () => false,
    Date,
    setTimeout: (f) => { f(); return 0; },
    window: { AudioContext: Ctx },
    Audio: function () { seen.audioTags++; },
    fetch: (url) => {
      seen.fetched.push(url);
      const [, name, ext] = url.match(/sfx\/(\w+)\.(\w+)$/);
      return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve({ name, ext }) });
    },
  });
  vm.runInContext(`${sounds}; this.sfx = sfx;`, c);
  return { sfx: c.sfx, seen };
}

test('a sound is fetched, decoded and played through Web Audio, never an <audio>', async () => {
  const { sfx, seen } = page();
  sfx('boot');
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(seen.started, ['boot']);
  assert.equal(seen.audioTags, 0);
  assert.ok(seen.fetched.includes('sfx/boot.webm'));
});

test('the first sound gets move, back and tab ready, each decoded once', async () => {
  const { sfx, seen } = page();
  sfx('boot');
  for (let i = 0; i < 5; i++) await tick();
  sfx('move'); sfx('move');
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(seen.fetched.sort(), ['sfx/back.webm', 'sfx/boot.webm', 'sfx/move.webm', 'sfx/tab.webm']);
  assert.deepEqual(seen.started, ['boot', 'move', 'move']);
  assert.equal(seen.stopped, 1, 'pressing again restarts the sound instead of stacking it');
});

test('a WebKit that cannot decode the WebM file plays the AAC copy', async () => {
  const { sfx, seen } = page({ decodes: ['m4a'] });
  sfx('back');
  for (let i = 0; i < 8; i++) await tick();
  assert.deepEqual(seen.started, ['back']);
  assert.ok(seen.fetched.includes('sfx/back.webm') && seen.fetched.includes('sfx/back.m4a'));
});

test('a sound that cannot load at all stays quiet', async () => {
  const { sfx, seen } = page({ decodes: [] });
  sfx('back');
  for (let i = 0; i < 8; i++) await tick();
  assert.deepEqual(seen.started, []);
});

test('Sounds off, or no sound on this PC, plays nothing and fetches nothing', async () => {
  for (const opts of [{ settings: { sounds: false } }, { noSound: true }]) {
    const { sfx, seen } = page(opts);
    sfx('boot'); sfx('move');
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(seen.fetched, []);
    assert.deepEqual(seen.started, []);
  }
});

test('every sound the code fetches has both its WebM and its AAC file', () => {
  for (const n of ['boot', 'move', 'back', 'tab']) {
    for (const ext of ['webm', 'm4a']) assert.ok(fs.existsSync(path.join(__dirname, `../ui/sfx/${n}.${ext}`)), `${n}.${ext}`);
  }
});
