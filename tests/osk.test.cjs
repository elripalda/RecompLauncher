// Big Picture's on-screen keyboard (ui/keyboard.js) as a controller and a PC keyboard use it, and the
// way tv.js opens it for a field in one of the desktop's windows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { keyboard } = require('./osk-context.cjs');

const LANGS = fs.readdirSync(path.join(__dirname, '../ui/i18n')).map((f) => f.replace('.json', ''));
const press = (kb, ...names) => names.forEach((n) => kb.osk.press(n));
const drawn = (kb, o) => kb.osk.rowsFor({ ok: 'Done', ...o }).flat();
const typed = (keys) => new Set(keys.filter((k) => !k.act).flatMap((k) => [k.c, k.s]));

test('every sign a PC keyboard types is there in every language', () => {
  const kb = keyboard();
  const ascii = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i));
  for (const lang of ['en', ...LANGS]) {
    const pages = [{ lang }, { lang, signs: true }, { lang, latin: true }, { lang, latin: true, signs: true }];
    const all = typed(pages.flatMap((p) => drawn(kb, p)));
    assert.deepEqual(ascii.filter((c) => !all.has(c)), [], lang);
  }
});

test('no key types the same as another on its page', () => {
  const kb = keyboard();
  for (const lang of ['en', ...LANGS]) {
    for (const signs of [false, true]) {
      const keys = drawn(kb, { lang, signs }).filter((k) => !k.act).map((k) => k.c);
      assert.equal(new Set(keys).size, keys.length, lang);
    }
  }
});

test('a language with its own letters has them on the first page', () => {
  const kb = keyboard();
  const has = (lang, letters) => { const all = typed(drawn(kb, { lang })); return [...letters].every((c) => all.has(c)); };
  assert.ok(has('de', 'äöüßÄÖÜ'));
  assert.ok(has('fr', 'éèçàù'));
  assert.ok(has('es', 'ñÑ'));
  assert.ok(has('ru', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'));
  assert.ok(has('uk', 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя'));
  assert.ok(has('bg', 'абвгдежзийклмнопрстуфхцчшщъьюя'));
  assert.ok(has('el', 'αβγδεζηθικλμνξοπρσςτυφχψω'));
  assert.ok(has('ar', 'ابتثجحخدذرزسشصضطظعغفقكلمنهويةىءأإآؤئ'));
  assert.ok(has('th', 'กขคฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ'));
  assert.ok(has('tr', 'ığüşöçİĞ'));
  assert.ok(has('vi', 'ươđ'));
});

test('letters that share a key with a sign have their capital on the second page', () => {
  const has = (lang, letters) => { const all = typed(drawn(keyboard(), { lang, signs: true })); return [...letters].every((c) => all.has(c)); };
  assert.ok(has('fr', 'ÉÈÇÀÙ'));
  assert.ok(has('it', 'ÈÉÒÀÙÌ'));
  assert.ok(has('de', 'ẞ'));
});

test('the second page is full in every language, so its keys are as big as the first page\'s', () => {
  for (const lang of ['en', ...LANGS]) {
    const rows = keyboard().osk.rowsFor({ lang, ok: '', signs: true });
    assert.deepEqual(Array.from(rows, (r) => r.filter((k) => !k.act).length), [13, 13, 11, 10, 0], lang);
  }
});

test('Polish letters come first on the second page', () => {
  const second = drawn(keyboard(), { lang: 'pl', signs: true }).filter((k) => !k.act).map((k) => k.c);
  assert.ok([...'ąćęłńóśźż'].every((c) => second.includes(c)));
});

test('A types the lit key', () => {
  const kb = keyboard();
  kb.open();
  press(kb, 'a', 'right', 'a');
  assert.equal(kb.text, 'gh');
});

test('LT tapped makes the next letter a capital', () => {
  const kb = keyboard();
  kb.open();
  press(kb, 'lt');
  kb.osk.up('lt');
  press(kb, 'a', 'a');
  assert.equal(kb.text, 'Gg');
});

test('LT held makes capitals until it is let go', () => {
  const kb = keyboard();
  kb.open();
  press(kb, 'lt', 'a', 'a');
  kb.osk.up('lt');
  press(kb, 'a');
  assert.equal(kb.text, 'GGg');
});

test('the left stick pressed keeps capitals on', () => {
  const kb = keyboard();
  kb.open();
  press(kb, 'ls', 'a', 'a', 'ls', 'a');
  assert.equal(kb.text, 'GGg');
});

test('Y is a space, X deletes, LB and RB move in the text', () => {
  const kb = keyboard();
  kb.open({ start: 'ac' });
  press(kb, 'lb', 'y', 'rb', 'x');
  assert.equal(kb.text, 'a ');
});

test('LB moves left on the screen in Arabic text too', () => {
  const kb = keyboard({ lang: 'ar' });
  kb.open({ start: 'مرح' });
  press(kb, 'rb', 'x');
  assert.equal(kb.text, 'مح');
});

test('X held carries on deleting, and Y held does nothing more', () => {
  const kb = keyboard();
  kb.open({ start: 'abcd' });
  press(kb, 'x');
  kb.osk.held('x');
  kb.osk.held('x');
  kb.osk.held('y');
  assert.equal(kb.text, 'a');
});

test('X held since before the keyboard opened deletes nothing', () => {
  const kb = keyboard();
  kb.open({ start: 'abcd' });
  kb.osk.held('x');
  assert.equal(kb.text, 'abcd');
});

test('LT let go after the keyboard opened leaves small letters', () => {
  const kb = keyboard();
  kb.open();
  kb.osk.up('lt');
  press(kb, 'a');
  assert.equal(kb.text, 'g');
});

test('French digits need Shift, its accented letters don\'t, as on a French keyboard', () => {
  const [digits] = keyboard().osk.rowsFor({ lang: 'fr', ok: '' });
  assert.equal(digits.filter((k) => !k.act).map((k) => k.c).join(''), '²&é"\'(-è_çà)=');
  assert.equal(digits.slice(1, 11).map((k) => k.s).join(''), '1234567890');
});

test('delete takes a whole emoji', () => {
  const kb = keyboard();
  kb.open({ start: 'a🎮' });
  press(kb, 'x');
  assert.equal(kb.text, 'a');
});

test('RT answers with the text, without spaces around it', async () => {
  const kb = keyboard();
  const answer = kb.open({ start: ' a note ' });
  press(kb, 'rt');
  assert.equal(await answer, 'a note');
});

test('too few letters keep it open and say so', () => {
  const kb = keyboard();
  kb.open({ start: 'short', min: 15 });
  press(kb, 'rt');
  assert.ok(kb.osk.isOpen());
  assert.equal(kb.toasts.length, 1);
});

test('B answers null, and the text is there when it is asked again', async () => {
  const kb = keyboard();
  const answer = kb.open();
  press(kb, 'a', 'b');
  assert.equal(await answer, null);
  kb.open();
  assert.equal(kb.text, 'g');
});

test('what was sent is not kept', () => {
  const kb = keyboard();
  kb.open();
  press(kb, 'a', 'rt');
  kb.open();
  assert.equal(kb.text, '');
});

test('what was typed about one game is not shown for another', () => {
  const kb = keyboard();
  kb.open({ about: 'one' });
  press(kb, 'a', 'b');
  kb.open({ about: 'two' });
  assert.equal(kb.text, '');
});

test('a button the keyboard has no use for does not reach the page', () => {
  const kb = keyboard();
  kb.open({ start: 'text' });
  assert.equal(kb.osk.press('menu'), true);
  assert.equal(kb.text, 'text');
});

test('closed, it leaves every button to the page', () => {
  assert.equal(keyboard().osk.press('a'), false);
});

test('an accent goes on the letter before it', () => {
  const kb = keyboard({ lang: 'es' });
  kb.open({ start: 'a' });
  const at = kb.osk.rowsFor({ lang: 'es', ok: '' })[2].findIndex((k) => k.c === '\u0301');
  for (let x = 5; x < at; x++) press(kb, 'right');
  press(kb, 'a');
  assert.equal(kb.text, 'á');
});

test('the text stops at the most letters it may have', () => {
  const kb = keyboard();
  kb.open({ start: 'abc', max: 3 });
  press(kb, 'a', 'y');
  assert.equal(kb.text, 'abc');
});

test('LB steps over a whole emoji', () => {
  const kb = keyboard();
  kb.open({ start: 'A😀B' });
  press(kb, 'lb', 'lb', 'x');
  assert.equal(kb.text, '😀B');
});

const onKey = (y, x) => ({ button: 0, detail: 1, stopPropagation() {}, target: { closest: (s) => (s === '.osk-key' ? { dataset: { y, x } } : null) } });
const PASTE = onKey(4, 0);

test('Paste leaves out an emoji there is only half the room for', async () => {
  const kb = keyboard({ clipboard: 'a😀' });
  kb.open({ max: 2 });
  kb.root.el.on.pointerdown(PASTE);
  await new Promise(setImmediate);
  assert.equal(kb.text, 'a');
});

test('Paste that comes after the keyboard asks something else is left out', async () => {
  const kb = keyboard({ clipboard: 'late' });
  kb.open();
  kb.root.el.on.pointerdown(PASTE);
  press(kb, 'b');
  kb.open({ title: 'Another' });
  await new Promise(setImmediate);
  assert.equal(kb.text, '');
});

test('Enter sends after a paste from the PC', async () => {
  const kb = keyboard();
  const answer = kb.open();
  kb.field.setRangeText('pasted', 0, 0);
  kb.field.on.input();
  hit(kb, 'Enter');
  assert.equal(await answer, 'pasted');
});

test('Paste puts the clipboard in at the cursor, on one line', async () => {
  const kb = keyboard({ clipboard: 'one\ntwo' });
  kb.open();
  kb.root.el.on.pointerdown(PASTE);
  await new Promise(setImmediate);
  assert.equal(kb.text, 'one two');
});

// The tap would go on to the page under it if the keyboard were gone before the finger lifts.
test('a tap on the last key answers when the finger lifts, not before', () => {
  const kb = keyboard();
  kb.open({ start: 'text' });
  const x = kb.osk.rowsFor({ lang: 'en', ok: '' })[2].findIndex((k) => k.act === 'done');
  const tap = onKey(2, x);
  kb.root.el.on.pointerdown(tap);
  assert.ok(kb.osk.isOpen());
  kb.root.el.on.click(tap);
  assert.ok(!kb.osk.isOpen());
});

// ---------- a keyboard on the PC ----------
const hit = (kb, key, more = {}) => {
  const e = { key, stopPropagation() {}, preventDefault() { e.stopped = true; }, ...more };
  kb.osk.key(e);
  return e;
};

test('letters on a PC keyboard are the field\'s own', () => {
  const kb = keyboard();
  kb.open();
  for (const c of ['q', 'e', 'x', 'y', ' ', 'Backspace']) assert.equal(hit(kb, c).stopped, undefined, c);
});

test('Enter presses the lit key until something is typed, then sends', async () => {
  const kb = keyboard();
  const answer = kb.open();
  hit(kb, 'Enter');
  assert.equal(kb.text, 'g');
  hit(kb, 'q');
  hit(kb, 'Enter');
  assert.equal(await answer, 'g');
});

test('Esc closes it', () => {
  const kb = keyboard();
  kb.open();
  hit(kb, 'Escape');
  assert.ok(!kb.osk.isOpen());
});

test('putting letters together (Japanese, Chinese) is left to the PC keyboard', () => {
  const kb = keyboard();
  kb.open();
  hit(kb, 'Enter', { isComposing: true });
  assert.equal(kb.text, '');
});

// ---------- a search ----------
test('a search shows what it finds, and A on one opens it with the text kept', async () => {
  const kb = keyboard();
  const opened = [];
  const results = (q) => ({ say: '1 recomp', list: [{ name: q, pic: '', run: () => opened.push(q) }] });
  const answer = kb.open({ start: 'moon', results });
  press(kb, 'up', 'up', 'up', 'a');
  assert.equal(await answer, 'moon');
  assert.deepEqual(opened, ['moon']);
});

// ---------- a field in one of the desktop's windows ----------
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => tv.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const fieldLine = tv.match(/^ {2}const TEXT_FIELD = .*$/m)[0];

function windowField(more = {}) {
  const events = [];
  return { tagName: 'TEXTAREA', type: 'textarea', value: '', placeholder: '', maxLength: -1, isConnected: true, labels: [], getAttribute: () => null, closest: () => null, dispatchEvent: (e) => events.push(e.type), focus() {}, events, ...more };
}
function typeInto(field, answer) {
  const asked = [];
  const c = vm.createContext({ t: (s) => s, root: null, $: () => ({ textContent: 'Game closed unexpectedly' }), Event: class { constructor(type) { this.type = type; } }, field, typeOver: async (o) => { asked.push(o); return answer; } });
  return vm.runInContext(`${fn('typeInto')}\ntypeInto(field)`, c).then(() => asked[0]);
}

test('what is typed for a window\'s field is put in it as if typed there', async () => {
  const field = windowField({ value: 'before' });
  const asked = await typeInto(field, 'after');
  assert.equal(asked.start, 'before');
  assert.equal(field.value, 'after');
  assert.deepEqual(field.events, ['input', 'change']);
});

test('a field with only an example in it is named by its window', async () => {
  const asked = await typeInto(windowField({ placeholder: 'What were you doing?' }), '');
  assert.equal(asked.title, 'Game closed unexpectedly');
  assert.equal(asked.ask, 'What were you doing?');
});

test('B keeps what was typed in a window\'s field', async () => {
  const kb = keyboard();
  const answer = kb.open({ stays: true, start: 'a note' });
  press(kb, 'b');
  assert.equal(await answer, 'a note');
});

test('Done gives a window\'s field its spaces back', async () => {
  const kb = keyboard();
  const answer = kb.open({ stays: true, start: ' pass ' });
  press(kb, 'rt');
  assert.equal(await answer, ' pass ');
});

// A drop-down's menu open with its search (drops.js), and what a click or a scroll at `at` does to it.
function menuStays(type, at) {
  const drops = fs.readFileSync(path.join(__dirname, '../ui/drops.js'), 'utf8').replace(/\r\n/g, '\n');
  const on = {};
  const c = vm.createContext({ document: { addEventListener: (n, f) => { on[n] = f; } }, addEventListener() {} });
  const code = drops.slice(drops.indexOf('  const onKeys = '), drops.indexOf('  // Selects added by any render'));
  vm.runInContext(`let open = { menu: { contains: () => false } };\nfunction close() { open = null; }\n${code}`, c);
  on[type]({ target: { closest: (s) => (s === at ? {} : null) } });
  return vm.runInContext('!!open', c);
}

test('a click on the keyboard leaves the drop-down it types for open', () => {
  assert.equal(menuStays('click', '.tv-osk'), true);
  assert.equal(menuStays('click', '.page'), false);
});

test('a long text that scrolls in the keyboard leaves the drop-down open', () => {
  assert.equal(menuStays('scroll', '.tv-osk'), true);
  assert.equal(menuStays('scroll', '.page'), false);
});

test('a password is typed as dots, a note with its line breaks', async () => {
  assert.equal((await typeInto(windowField({ tagName: 'INPUT', type: 'password' }), '')).secret, true);
  assert.equal((await typeInto(windowField(), '')).lines, true);
});

// Big Picture's dialogPad on a window with this in focus: what A did.
function pressA(lit) {
  const did = [];
  const dlg = { contains: () => true };
  const c = vm.createContext({ dlg, TV: { on: true }, document: { activeElement: lit }, $: () => null, $$: () => [], typeInto: () => did.push('keyboard'), dialogReads: () => false, window: { deskPad: () => did.push('desktop') } });
  vm.runInContext(`${fieldLine}\n${fn('textIn')}\n${fn('dialogPad')}\ndialogPad(dlg, 'a')`, c);
  return did;
}

test('A on a window\'s text field opens the keyboard', () => {
  assert.deepEqual(pressA({ matches: () => true }), ['keyboard']);
});

test('A on a field that can\'t be typed in is the window\'s own', () => {
  assert.ok(!pressA({ matches: () => true, readOnly: true }).includes('keyboard'));
});

// Big Picture's answer to a key on a PC keyboard: whether the field it's typed in keeps it.
function fieldKeeps(key, { inWindow = true, droid = false } = {}) {
  const target = { matches: () => true, closest: () => (inWindow ? {} : null) };
  const keys = tv.match(/^ {2}const FIELD_KEYS = .*$/m)[0];
  const c = vm.createContext({ e: { key, target }, android: () => droid });
  return vm.runInContext(`${fieldLine}\n${keys}\n${fn('typesInField')}\ntypesInField(e)`, c);
}

test('letters that are buttons elsewhere are typed in a window\'s field', () => {
  for (const k of ['q', 'e', 'x', 'y', ' ', 'Backspace', 'Enter']) assert.equal(fieldKeeps(k), true, k);
});

test('Esc and up and down stay Big Picture\'s in a window\'s field', () => {
  for (const k of ['Escape', 'ArrowUp', 'ArrowDown']) assert.equal(fieldKeeps(k), false, k);
});

// tv.js's whole answer to a key while the keyboard is up on Android, with a controller connected or not.
function androidKey(key, { pad = true, twin = false } = {}) {
  const did = [];
  const from = tv.indexOf('  const PADS_KEYS = '), at = tv.indexOf("  document.addEventListener('keydown', (e) => {\n    const onPage", from);
  const consts = tv.slice(from, tv.indexOf('  // F11 switches', from));
  const handler = tv.slice(at, tv.indexOf('  }, true);', at) + 11);
  const window = { osk: { isOpen: () => true, key: () => { did.push('typed'); return true; } } };
  const document = { addEventListener: (_, fn) => { document.key = fn; } };
  const c = vm.createContext({ window, document, TV: { on: true }, starting: () => false, pageKeys: new Set(), android: () => true, padHere: () => pad, typesInField: () => false, keyTwin: () => twin, root: { classList: { add() {} } }, press: (b) => did.push(b) });
  vm.runInContext(consts + handler, c);
  document.key({ key, preventDefault() {}, stopPropagation() {} });
  return did;
}

test('on Android a controller\'s A that comes as Enter presses the lit key', () => {
  assert.deepEqual(androidKey('Enter'), ['a']);
});

test('on Android a press that came both ways counts once', () => {
  assert.deepEqual(androidKey('ArrowRight', { twin: true }), []);
});

test('on Android letters are typed with a controller connected', () => {
  assert.deepEqual(androidKey('x'), ['typed']);
});

test('on Android without a controller, Enter is the PC keyboard\'s', () => {
  assert.deepEqual(androidKey('Enter', { pad: false }), ['typed']);
});

test('on Android, Enter and the arrows in a field are the controller\'s', () => {
  assert.equal(fieldKeeps('Enter', { droid: true }), false);
  assert.equal(fieldKeeps('q', { droid: true }), true);
});
