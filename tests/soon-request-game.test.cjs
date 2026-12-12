// Coming Soon links to the website's Request a Game page (recomplauncher.com/requests), where
// players ask for a game nobody has rebuilt yet. The desktop page, Big Picture and the phone each
// have it, beside what was already there.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const app = read('ui/app.js');
const tv = read('ui/tv.js');
const phone = read('ui/phone.js');

// A top-level function of app.js, one inside tv.js or phone.js (two spaces in), or one line, as source.
function fnApp(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
function fnIn(src, name) {
  const start = src.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n  }', start) + 4);
}
function line(src, start) {
  const i = src.indexOf(start);
  assert.ok(i >= 0, start);
  return src.slice(i, src.indexOf('\n', i));
}
// An icon map (ICON = { ... }) inside tv.js or phone.js.
const icons = (src) => src.slice(src.indexOf('  const ICON = {'), src.indexOf('\n  };', src.indexOf('  const ICON = {')) + 5);
const same = (x) => x;
const URL = 'https://recomplauncher.com/requests';
const MARK = 'M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6';

// The desktop Coming Soon page, with the games drawn as [id].
function desktop(list) {
  const c = vm.createContext({ S: { cat: {} }, soonList: () => list, esc: same, t: same, tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)), offlineNote: () => '', tile: (a) => `[${a.id}]` });
  vm.runInContext(['const PLUS', 'const GAME_REQUESTS', 'const LIST_PLUS', 'const CAL_CLOCK'].map((k) => line(app, k)).join('\n') + '\n' + fnApp('pageSoon'), c);
  return vm.runInContext('pageSoon()', c);
}
// Big Picture's Coming Soon page, with its frame left out and the games drawn as [grid n].
function bigPicture(list) {
  const c = vm.createContext({ window: { soonList: () => list }, esc: same, t: same, tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
    backdrop: () => '', bar: () => '', region: same, pageHead: (h, sub) => `<h1>${h}</h1><p>${sub}</p>`, grid: (l) => `[grid ${l.length}]`, hints: () => '' });
  vm.runInContext(icons(tv) + '\n' + line(tv, 'const svg = ') + '\n' + fnIn(tv, 'pageSoonTV'), c);
  return vm.runInContext('pageSoonTV()', c);
}
// The phone's Coming Soon tab, with the games' rows drawn as [row id].
function phoneSoon(list) {
  const c = vm.createContext({ visible: () => list, forOS: () => true, isSaved: () => false, esc: same, t: same, lrow: (a) => `[row ${a.id}]`, document: { documentElement: {} } });
  vm.runInContext(icons(phone) + '\n' + line(phone, 'const sx = ') + '\n' + line(phone, 'const ic = ') + '\n' + line(phone, 'const empty = ') + '\n' + fnIn(phone, 'viewSoon'), c);
  return vm.runInContext('viewSoon()', c);
}
// The address every view opens, as app.js sets it (tv.js and phone.js read the same one).
const GAME_REQUESTS = vm.runInNewContext(line(app, 'const GAME_REQUESTS') + '; GAME_REQUESTS');
// What one press of a case in a switch does, with the link it opens caught. `el` is the button.
function press(src, act, el = { dataset: {} }) {
  const opened = [];
  const run = new Function('sfx', 'invoke', 'fail', 'GAME_REQUESTS', 'e', 'el', `switch (${JSON.stringify(act)}) { ${line(src, `case '${act}':`)} }`);
  run(() => {}, (cmd, args) => { opened.push([cmd, args.url]); return Promise.resolve(); }, () => {}, GAME_REQUESTS, { preventDefault() {} }, el);
  return opened;
}

test('the desktop page has Request a Game beside Request a Recomp, which stays last', () => {
  for (const list of [[{ id: 'leonida', soon: true }], []]) {
    const html = desktop(list);
    const head = html.slice(html.indexOf('<div class="head">'), html.indexOf('</div></div>', html.indexOf('<div class="dctl">')));
    assert.match(head, new RegExp(`<div class="dctl"><button type="button" class="btn" data-act="url" data-url="${URL}" title="Opens recomplauncher.com in your browser"><svg[^>]*><path d="${MARK}"/></svg>Request a Game</button><button type="button" class="btn main" data-act="recomp-req">`));
    assert.ok(head.indexOf('Request a Game') < head.indexOf('Request a Recomp'));
  }
  // The games and the empty page are as before.
  assert.match(desktop([{ id: 'leonida', soon: true }]), /<div class="grid" data-n="1">\[leonida\]<\/div>/);
  assert.match(desktop([]), /Nothing announced right now/);
});

test('pressing it on the desktop opens the page in the browser', () => {
  const url = desktop([]).match(/data-act="url" data-url="([^"]+)"[^>]*>(?:<svg[^]*?<\/svg>)Request a Game</)[1];
  assert.deepEqual(press(app, 'url', { dataset: { url } }), [['open_url', URL]]);
});

test('Big Picture has it on the row after Request a Recomp, which is still first', () => {
  for (const list of [[{ id: 'leonida', soon: true }], []]) {
    const html = bigPicture(list);
    const row = html.match(/<div class="tv-row tv-chips" data-row="soon-tools">([^]*?)<\/div><\/div>/)[1];
    const chips = row.match(/<button [^>]*>/g);
    assert.equal(chips.length, 2);
    assert.match(chips[0], /data-key="c:@req" data-tvact="recomp-req"/);
    assert.match(chips[1], /class="tv-chip tool" data-f data-key="c:@greq" data-tvact="game-req"/);
    assert.match(row, new RegExp(`<path d="${MARK}"/></svg>Request a Game</button>$`));
  }
});

test('pressing it in Big Picture opens the page in the browser', () => {
  assert.deepEqual(press(tv, 'game-req'), [['open_url', URL]]);
});

test('the phone has it after the games, and after the empty box when nothing is coming', () => {
  const panel = new RegExp(`<button type="button" class="ph-panel ph-set link ph-press" data-act="game-req" data-key="greq"><span class="ph-ei"><svg class="ph-ic " viewBox="0 0 24 24" aria-hidden="true"><path d="${MARK}"/></svg></span><span class="ph-col ph-grow"><b>Request a Game</b><small>Opens recomplauncher.com in your browser</small></span>`);
  const some = phoneSoon([{ id: 'a', name: 'A', soon: true }, { id: 'b', name: 'B', soon: true }]);
  assert.match(some, panel);
  assert.ok(some.indexOf('[row b]') < some.indexOf('data-act="game-req"'));
  const none = phoneSoon([]);
  assert.match(none, panel);
  assert.ok(none.indexOf('Nothing is announced right now.') < none.indexOf('data-act="game-req"'));
});

test('tapping it on the phone opens the page in the browser', () => {
  assert.deepEqual(press(phone, 'game-req'), [['open_url', URL]]);
});

test('every language has the button and its line', () => {
  for (const f of fs.readdirSync(path.join(__dirname, '../ui/i18n'))) {
    const code = f.replace('.json', '');
    // English (UK) and French (Canada) show their base language's text where they have none.
    if (code === 'en-GB' || code === 'fr-CA') continue;
    const d = JSON.parse(read(`ui/i18n/${f}`));
    for (const k of ['Request a Game', 'Opens recomplauncher.com in your browser']) assert.ok(d[k] && d[k] !== k, `${code}: ${k}`);
  }
});
