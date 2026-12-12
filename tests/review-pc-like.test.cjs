// Reviews from PCs like this one: the core puts them first and marks them like_this_pc (pc_like.rs);
// the desktop and the phone say so on each one, and keep the order the core gave.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('app.js'), phone = read('phone.js');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const line = (src, name) => src.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
// A function or a const inside phone.js's closure, two spaces in.
const inner = (src, name) => src.match(new RegExp(`^  function ${name}\\([^]*?^  }`, 'm'))[0];
const innerLine = (src, name) => src.match(new RegExp(`^  const ${name} = .*$`, 'm'))[0];

const base = () => ({ esc: (s) => String(s), t: (s) => s, tf: (s) => s, N_: (s) => s, ago: () => '2 days ago', DECK_ICON: () => '', osIcon: () => '' });

function desktopItem() {
  const c = vm.createContext(base());
  const src = [line(app, 'RUN_WORD'), line(app, 'REP_SYS'), fn(app, 'repSys'), line(app, 'REP_CHECK'), fn(app, 'repFixed'), line(app, 'REP_LONG'), fn(app, 'devReplies'), line(app, 'viaPx'), fn(app, 'repItem')].join('\n');
  vm.runInContext(`${src}\nglobalThis.item = repItem;`, c);
  return c.item;
}

function phoneList() {
  const c = vm.createContext(base());
  const src = [innerLine(phone, 'RV_SYS'), innerLine(phone, 'RV_WORD'), innerLine(phone, 'rvPill'), innerLine(phone, 'written'), inner(phone, 'revItem')].join('\n');
  vm.runInContext(`${src}\nglobalThis.item = revItem;\nglobalThis.written = written;`, c);
  return c;
}

const like = { verdict: 'runs', sys: 'windows', specs: 'Windows 11 · RTX 5060 · 16 GB', like_this_pc: true };
const other = { verdict: 'issues', sys: 'windows', specs: 'Windows 11 · RTX 5090 · 64 GB' };

test('on the desktop, a review from a PC like this one says so', () => {
  assert.match(desktopItem()(like), /class="rep-pxtag rep-like">PC Like Yours</);
});

test('on the desktop, a review from another PC says nothing about it', () => {
  assert.doesNotMatch(desktopItem()(other), /PC Like Yours/);
});

test('on the phone, a review from a PC like this one says so', () => {
  assert.match(phoneList().item(like), /<span class="ph-tag acc">PC Like Yours<\/span>/);
});

test('on the phone, a review from another PC says nothing about it', () => {
  assert.doesNotMatch(phoneList().item(other), /PC Like Yours/);
});

test('on the phone, reviews with words keep the core\'s order among themselves', () => {
  const list = [Object.assign({ note: 'Smooth at 60.' }, like), Object.assign({ note: 'Stutters a bit.' }, other), { verdict: 'runs' }];
  const shown = phoneList().written(list);
  assert.equal(shown[0], list[0]);
  assert.equal(shown[1], list[1]);
});
