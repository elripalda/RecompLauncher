const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8');
const app = read('app.js');
const between = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));

// The sliders' part of the page, with one slider the game has at 0 on a scale from -10 to 10.
function sliders(value = '0', invoke = async () => '') {
  const slider = { min: -10, max: 10, step: 1, value };
  const setting = { id: 'offset', label: 'Offset', help: '', applies: true, choices: [], slider };
  const heard = {}, waiting = [], failed = [];
  const page = vm.createContext({
    S: { setup: { hopper: { settings: [setting] } }, settings: {} },
    document: { addEventListener: (kind, run) => { heard[kind] = run; } },
    esc: String, t: String, tf: String,
    setTimeout: (run) => waiting.push(run), clearTimeout: (n) => { waiting[n - 1] = null; }, setPanel: () => {}, invoke, fail: (e) => failed.push(e),
  });
  vm.runInContext(between(app, 'const stepPlaces', 'async function setGameSetting'), page);
  vm.runInContext(between(app, 'const advOpen', '// ---------- key bindings'), page);
  // What waits for the last press to be over.
  const settle = () => Promise.all(waiting.splice(0).map((run) => run && run()));
  return { page, slider, setting, heard, failed, settle };
}

// The range input on the desktop page, with its number beside it.
function rangeInput(shown) {
  const output = { textContent: shown };
  const input = { dataset: { id: 'hopper', k: 'offset' }, disabled: false, value: shown, parentNode: { querySelector: () => output } };
  input.closest = () => input;
  return { input, output };
}

function press(heard, input, key) {
  heard.keydown({ target: input, key, preventDefault() {}, stopPropagation() {} });
}

test('Right on a slider standing on 0 goes one step up on the desktop', () => {
  const { heard } = sliders();
  const { input, output } = rangeInput('0');
  press(heard, input, 'ArrowRight');
  assert.equal(output.textContent, '1');
});

test('each press on the desktop goes on from the last one', () => {
  const { heard } = sliders('-2');
  const { input, output } = rangeInput('-2');
  for (let n = 0; n < 4; n++) press(heard, input, 'ArrowRight');
  assert.equal(output.textContent, '2');
});

test('a slider standing on 0 is drawn there, not at its lowest', () => {
  const { page } = sliders();
  const html = vm.runInContext("gameSettingRows('hopper', S.setup.hopper, () => '')", page);
  assert.match(html, /<input type="range" min="-10" max="10" step="1" value="0"/);
});

test('a slider the game has no number for is drawn at its lowest', () => {
  const { page } = sliders('');
  const html = vm.runInContext("gameSettingRows('hopper', S.setup.hopper, () => '')", page);
  assert.match(html, /value="-10"/);
});

// The setting's row in Big Picture, the one the player is on. `shown`: its number.
const tvRow = (shown) => ({ dataset: { id: 'hopper' }, classList: { contains: () => true }, querySelector: () => shown });

test('Big Picture steps a slider the same way', () => {
  const { page, slider, setting } = sliders();
  const tv = read('tv.js');
  vm.runInContext(between(tv, 'function stepSlider', '  function pageGameSettings') + '\nthis.stepSlider = stepSlider;', page);
  page.stepSlider(tvRow(null), setting, 1);
  assert.equal(slider.value, '1');
});

const refuse = async () => { throw new Error('disk full'); };

test('a value that can\'t be saved goes back to the one the game has', async () => {
  const { heard, slider, failed, settle } = sliders('2', refuse);
  const { input, output } = rangeInput('2');
  press(heard, input, 'ArrowRight');
  press(heard, input, 'ArrowRight');
  assert.equal(output.textContent, '4');
  await settle();
  assert.deepEqual([slider.value, output.textContent, input.value, failed.length], ['2', '2', 2, 1]);
});

test('the same in Big Picture', async () => {
  const { page, slider, setting, settle } = sliders('2', refuse);
  const shown = { textContent: '2', classList: { remove() {}, add() {} } };
  vm.runInContext(between(read('tv.js'), 'function stepSlider', '  function pageGameSettings') + '\nthis.stepSlider = stepSlider;', page);
  page.stepSlider(tvRow(shown), setting, 1);
  await settle();
  assert.deepEqual([slider.value, shown.textContent], ['2', '2']);
});

test('a write that ends after a newer press leaves the newer value', async () => {
  let done;
  const { heard, slider, settle } = sliders('2', () => new Promise((ok) => { done = ok; }));
  const { input, output } = rangeInput('2');
  press(heard, input, 'ArrowRight');
  const first = settle();
  press(heard, input, 'ArrowRight');
  done('3');
  await first;
  assert.deepEqual([slider.value, output.textContent], ['4', '4']);
});

test('two writes that end in the wrong order leave the newer value', async () => {
  const done = [];
  const { heard, slider, settle } = sliders('2', () => new Promise((ok) => done.push(ok)));
  const { input, output } = rangeInput('2');
  press(heard, input, 'ArrowRight');
  const first = settle();
  press(heard, input, 'ArrowRight');
  const second = settle();
  done[1]('4');
  await second;
  done[0]('3');
  await first;
  assert.deepEqual([slider.value, output.textContent], ['4', '4']);
});
