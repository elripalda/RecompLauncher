// The question before the launcher closes or updates while something runs (closing.js), run for real with the
// ask() of account.js, on the desktop and in Big Picture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8').replace(/\r\n/g, '\n');
const fn = (src, name) => src.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'))[0];
const account = read('account.js'), closing = read('closing.js'), tv = read('tv.js'), app = read('app.js');

const SETUP = { kind: 'setup', id: 'zelda', pct: 80 };
const GAME = { kind: 'game', id: 'zelda', pct: null };
const SETTINGS = { kind: 'settings', id: 'zelda', pct: null };
const settle = () => new Promise((done) => setTimeout(done, 5));

// A page with just enough to ask on: `open` is what's on it (a selector's class each), `desk` and
// `sheets` are the questions that were drawn.
function page({ tvOn = false, covered = false } = {}) {
  const p = { sent: [], desk: [], sheets: [], errors: [], open: false, shut: 0 };
  const c = vm.createContext({
    S: { jobs: {}, library: {} },
    N_: (s) => s,
    t: (s) => s,
    tf: (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => v[k]),
    esc: (s) => s,
    idOnPage: (id) => id,
    byId: (id) => (id === 'zelda' ? { id, name: 'Zelda' } : undefined),
    recompName: (a) => a.name,
    inTV: () => tvOn,
    pageError: (what, e) => p.errors.push(String(e)),
    invoke: async (cmd, args) => { p.sent.push(args ? [cmd, args.n] : [cmd]); },
    T: { event: { listen: (name, f) => { p[name] = (payload) => f({ payload }); } } },
    document: {
      body: {},
      querySelector: (sel) => (sel.includes('.closing-q') ? p.open : covered) || null,
    },
    MutationObserver: class { constructor(f) { p.gone = () => { p.open = false; f([], { disconnect() {} }); }; } observe() {} },
    modal: (html, onClick) => {
      p.open = true;
      p.desk.push(html);
      p.click = (x) => onClick({ dataset: { x } }, p.gone);
      return { get isConnected() { return p.open; }, querySelector: () => null };
    },
  });
  c.window = {
    tvShutSheet: () => { p.shut++; },
    tvAsk: (title, items, head) => new Promise((done) => {
      p.open = true;
      p.sheets.push({ labels: items.map((x) => x.label), head });
      p.pick = (i) => { p.open = false; done(i); };
    }),
  };
  vm.runInContext(`${fn(account, 'ask')}\n${fn(account, 'askDesk')}\n${closing}`, c);
  p.S = c.S;
  p.context = c;
  return p;
}

test('the question says what runs and what closing does to it, one line each', () => {
  const p = page();
  p.closing({ n: 1, tray: true, work: [SETUP, GAME] });
  assert.equal(p.desk.length, 1);
  assert.match(p.desk[0], /Zelda is still setting up \(80%\)\. If you close now, it has to start again\./);
  assert.match(p.desk[0], /Zelda is still running\. It stays open, but its play time won't be counted\./);
});

test('the core hears that the question shows', () => {
  const p = page();
  p.closing({ n: 7, tray: true, work: [SETUP] });
  assert.deepEqual(p.sent, [['closing_shown', 7]]);
});

test('X again while the question is open is answered without a second one', () => {
  const p = page();
  p.closing({ n: 1, tray: true, work: [SETUP] });
  p.closing({ n: 2, tray: true, work: [SETUP] });
  assert.equal(p.desk.length, 1);
  assert.deepEqual(p.sent, [['closing_shown', 1], ['closing_shown', 2]]);
});

test('Keep Running in the Tray, Close Anyway and Cancel each do what they say', async () => {
  const sentBy = async (button) => {
    const p = page();
    p.closing({ n: 1, tray: true, work: [SETUP] });
    p.click(button);
    await settle();
    return p.sent.slice(1);
  };
  assert.deepEqual(await sentBy('b0'), [['closing_tray']]);
  assert.deepEqual(await sentBy('b1'), [['closing_close']]);
  assert.deepEqual(await sentBy('b2'), []);
});

// The answer to a question about unsaved settings, and what the core heard after it.
async function answered(button, saved) {
  const p = page();
  p.context.saveAllGameSettings = async () => saved;
  p.closing({ n: 1, tray: false, work: [SETTINGS] });
  p.click(button);
  await settle();
  return p.sent.slice(1);
}

test('unsaved settings are named, with a button that saves them', () => {
  const p = page();
  p.closing({ n: 1, tray: false, work: [SETTINGS] });
  assert.match(p.desk[0], /The settings you changed for Zelda aren't saved\./);
  assert.match(p.desk[0], /Save and Close.*Close Anyway.*Cancel/s);
});

test('no Save button when nothing is unsaved', () => {
  const p = page();
  p.closing({ n: 1, tray: true, work: [GAME] });
  assert.doesNotMatch(p.desk[0], /Save and Close/);
});

test('Save and Close closes once the settings are saved', async () => {
  assert.deepEqual(await answered('b0', true), [['closing_close']]);
});

test('Save and Close stays open when they can\'t be saved', async () => {
  assert.deepEqual(await answered('b0', false), []);
});

test('without a tray there is no button for it', () => {
  const p = page();
  p.closing({ n: 1, tray: false, work: [SETUP] });
  assert.doesNotMatch(p.desk[0], /Keep Running in the Tray/);
  assert.match(p.desk[0], /Close Anyway/);
  assert.match(p.desk[0], /Cancel/);
});

test('closed without an answer, the next X asks again', async () => {
  const p = page();
  p.closing({ n: 1, tray: true, work: [SETUP] });
  p.gone();
  await settle();
  p.closing({ n: 2, tray: true, work: [SETUP] });
  assert.equal(p.desk.length, 2);
});

test('Big Picture asks in a sheet with the same lines and choices, Close Anyway last', async () => {
  const p = page({ tvOn: true });
  p.closing({ n: 1, tray: true, work: [SETUP] });
  assert.equal(p.desk.length, 0);
  assert.equal(p.shut, 1);
  assert.deepEqual([...p.sheets[0].labels], ['Keep Running in the Tray', 'Cancel', 'Close Anyway']);
  assert.match(p.sheets[0].head, /Zelda is still setting up \(80%\)/);
  p.pick(2);
  await settle();
  assert.deepEqual(p.sent, [['closing_shown', 1], ['closing_close']]);
});

test('Big Picture without a tray starts on Cancel', () => {
  const p = page({ tvOn: true });
  p.closing({ n: 1, tray: false, work: [SETUP] });
  assert.deepEqual([...p.sheets[0].labels], ['Cancel', 'Close Anyway']);
});

test('B on the Big Picture sheet closes nothing', async () => {
  const p = page({ tvOn: true });
  p.closing({ n: 1, tray: true, work: [SETUP] });
  p.pick(-1);
  await settle();
  assert.deepEqual(p.sent, [['closing_shown', 1]]);
});

test('with a window or the setup screen over Big Picture, the question comes on top of it', () => {
  const p = page({ tvOn: true, covered: true });
  p.closing({ n: 1, tray: true, work: [SETUP] });
  assert.equal(p.desk.length, 1);
  assert.equal(p.sheets.length, 0);
});

test('a question that could not be drawn is not reported as shown', async () => {
  const p = page();
  p.closing({ n: 1, tray: true, work: [{ kind: 'unknown', id: 'zelda', pct: null }] });
  await settle();
  assert.equal(p.errors.length, 1);
  assert.deepEqual(p.sent, []);
});

test('a plugin\'s download is named as the plugin named it', () => {
  const p = page();
  p.S.jobs['plugin-mods-pack'] = { plug: true, name: 'Texture Pack' };
  p.closing({ n: 1, tray: true, work: [{ kind: 'install', id: 'plugin-mods-pack', pct: null }] });
  assert.match(p.desk[0], /Texture Pack is still installing\./);
});

test('every kind of work the core lists has a sentence', () => {
  const rust = fs.readFileSync(path.join(__dirname, '../src-tauri/src/unfinished.rs'), 'utf8');
  const kinds = rust.match(/pub enum Kind \{([^}]*)\}/)[1].match(/^ {4}\w+(?=,)/gm).map((k) => k.trim());
  assert.ok(kinds.length > 5);
  for (const kind of kinds) {
    const p = page();
    p.closing({ n: 1, tray: true, work: [{ kind: kind.replace(/(?!^)[A-Z]/g, '-$&').toLowerCase(), id: 'zelda', pct: null }] });
    assert.equal(p.desk.length, 1, kind);
  }
});

// An update pressed on a page() whose core has `work` under way: answers 'asks' until it's told
// anyway. `win` is the update window, when it was started from there.
function updating({ work = [SETUP], win = null, ...rest } = {}) {
  const p = page(rest);
  const c = p.context;
  p.toasts = [];
  Object.assign(c, { toast: (msg) => p.toasts.push(msg), blocked: () => false, cantReplace: () => false, fail: (e) => p.errors.push(String(e)), lookForLauncher() {}, updWinReset: (w) => { w.busy = false; } });
  c.S.os = 'windows';
  c.document.body.classList = { contains: () => !!rest.tvOn };
  c.document.querySelectorAll = () => p.toasts.map((msg) => ({ dataset: { msg }, remove: () => { p.toasts = p.toasts.filter((x) => x !== msg); } }));
  c.invoke = async (cmd, args) => {
    p.sent.push(args && args.anyway ? [cmd, 'anyway'] : [cmd]);
    if (cmd === 'closing_work') return work;
    return work.length && !(args && args.anyway) ? 'asks' : null;
  };
  vm.runInContext(fn(app, 'selfUpdate'), c);
  p.done = c.selfUpdate(win);
  return p;
}

test('an update with nothing under way starts at once', async () => {
  const p = updating({ work: [] });
  await p.done;
  assert.deepEqual(p.sent, [['update_launcher']]);
  assert.equal(p.desk.length, 0);
});

test('an update over a setup asks first, with the same line and two buttons', async () => {
  const p = updating();
  await settle();
  assert.deepEqual(p.sent, [['update_launcher'], ['closing_work']]);
  assert.match(p.desk[0], /Close RecompLauncher to Update\?/);
  assert.match(p.desk[0], /Zelda is still setting up \(80%\)\. If you close now, it has to start again\./);
  assert.equal(p.desk[0].match(/<button/g).length, 2);
  assert.deepEqual(p.toasts, []);
});

test('Update Anyway goes on with the update', async () => {
  const p = updating();
  await settle();
  p.click('b0');
  await p.done;
  assert.deepEqual(p.sent.at(-1), ['update_launcher', 'anyway']);
});

test('Cancel updates nothing and leaves the update window usable', async () => {
  const win = { busy: true };
  const p = updating({ win });
  await settle();
  p.click('b1');
  assert.equal(await p.done, false);
  assert.equal(p.sent.length, 2);
  assert.equal(win.busy, false);
  assert.equal(p.S.selfUpdating, false);
});

test('work that ended before the question came up lets the update go on', async () => {
  const p = updating();
  p.context.invoke = async (cmd, args) => (cmd === 'closing_work' ? [] : p.sent.push([cmd, args.anyway]) && null);
  await p.done;
  assert.equal(p.desk.length, 0);
  assert.deepEqual(p.sent.at(-1), ['update_launcher', true]);
});

test('Big Picture asks before an update in a sheet, Update Anyway last', async () => {
  const p = updating({ tvOn: true });
  await settle();
  assert.deepEqual([...p.sheets[0].labels], ['Cancel', 'Update Anyway']);
  assert.match(p.sheets[0].head, /Zelda is still setting up \(80%\)/);
  p.pick(1);
  await p.done;
  assert.deepEqual(p.sent.at(-1), ['update_launcher', 'anyway']);
});

test('running the installer again asks the same way', async () => {
  const p = updating({ work: [] });
  p.context.invoke = async (cmd, args) => { p.sent.push([cmd]); return cmd === 'closing_work' ? [GAME] : args ? null : 'asks'; };
  const f = { bad: false, there: true, to: '2', installer: 'x' };
  Object.assign(p.context, { $: () => null, verName: (v) => v });
  vm.runInContext(`${fn(app, 'updateFailedSaid')}\n${fn(app, 'updateFailedModal')}`, p.context);
  p.context.updateFailedModal(f);
  await settle();
  p.click('b1');
  await settle();
  assert.match(p.desk.at(-1), /Zelda is still running\./);
  p.click('b0');
  await settle();
  assert.deepEqual(p.sent.slice(1), [['update_retry'], ['closing_work'], ['update_retry']]);
});

test('Big Picture\'s open sheet is closed, and answered, before the question', () => {
  const said = [];
  const c = vm.createContext({ TV: { sheet: { onClose: () => said.push('answered') } }, topSheet: () => null, window: {} });
  const closeSheet = tv.match(/^ {2}function closeSheet\(\) \{[^]*?^ {2}\}/m)[0];
  const shut = tv.match(/^ {2}window\.tvShutSheet = .*$/m)[0];
  vm.runInContext(`${closeSheet}\n${shut}\nwindow.tvShutSheet();\nwindow.tvShutSheet();`, c);
  assert.deepEqual(said, ['answered']);
  assert.equal(c.TV.sheet, null);
});

// tv.js's own questions, and the ways off their page. `drawn` is every question that came up, and
// tick() runs what waits on a timer, as a question behind another one does.
function bigPicture() {
  const inTv = (name) => tv.match(new RegExp(`^ {2}(?:async )?function ${name}\\([^]*?^ {2}\\}`, 'm'))[0];
  const line = (start) => tv.match(new RegExp(`^ {2}window\\.${start} = [^]*?;$`, 'm'))[0];
  const nothing = () => {};
  let timers = [];
  const c = vm.createContext({
    TV: { on: true, view: 'home', back: [], sheet: null }, TS: { id: null }, GAMEVIEWS: [], window: {}, console, drawn: [],
    root: { classList: { add: nothing, remove: nothing }, style: {}, innerHTML: '' },
    document: { body: { classList: { remove: nothing } } },
    W: { setFullscreen: async () => {} }, invoke: async () => {}, wait: async () => {}, still: () => true, android: () => false,
    saverClose: nothing, unwatchNav: nothing, render: nothing, draw: nothing, sfx: nothing, focused: () => null, packStop: nothing, topSheet: () => null,
    requestAnimationFrame: nothing, setTimeout: (f) => { timers.push(f); }, $: () => null, $$: () => [],
    sheet: (title) => { c.TV.sheet = {}; c.drawn.push(title); },
    tick: () => { const due = timers; timers = []; for (const f of due) f(); },
  });
  const tvAsk = tv.match(/^ {2}window\.tvAsk = [^]*?^ {2}\}\);/m)[0];
  vm.runInContext([tvAsk, line('tvShutSheet'), ...['sheetGone', 'closeSheet', 'tsLeft', 'go', 'leave'].map(inTv)].join('\n'), c);
  c.asks = (title) => c.window.tvAsk(title, [{ label: 'Cancel' }], '<h3></h3>');
  return c;
}

test('leaving Big Picture with F11 answers the open question and the one waiting', async () => {
  const c = bigPicture();
  const open = c.asks('One'), waiting = c.asks('Two');
  await c.leave();
  c.tick();
  assert.equal(await Promise.race([open, settle()]), -1);
  assert.equal(await Promise.race([waiting, settle()]), null);
  assert.deepEqual([...c.drawn], ['One']);
});

test('the next time in Big Picture, a question comes up again', async () => {
  const c = bigPicture();
  c.asks('One');
  await c.leave();
  c.TV.on = true;
  c.asks('Two');
  assert.deepEqual([...c.drawn], ['One', 'Two']);
});

test('another page in Big Picture answers its open question as closed', async () => {
  const c = bigPicture();
  const open = c.asks('One');
  c.go('library');
  assert.equal(await Promise.race([open, settle()]), -1);
});

test('the question before closing goes ahead of one that waits, which comes after it', async () => {
  const c = bigPicture();
  const open = c.asks('One');
  c.asks('Two');
  c.window.tvShutSheet();
  c.asks('Close RecompLauncher?');
  assert.deepEqual([...c.drawn], ['One', 'Close RecompLauncher?']);
  c.tick();
  assert.equal(await Promise.race([open, settle()]), -1);
  assert.equal(c.drawn.length, 2);
  c.window.tvShutSheet();
  c.tick();
  assert.deepEqual([...c.drawn], ['One', 'Close RecompLauncher?', 'Two']);
});

// The Mac's own Quit ends the app with no word to the launcher, so the menu bar has one that asks.
test('Quit in the Mac menu bar asks like the other ways to close', () => {
  const rs = (f) => fs.readFileSync(path.join(__dirname, '../src-tauri/src', f), 'utf8');
  const menu = rs('closing.rs').match(/pub fn mac_menu\([^]*?\n}/)[0];
  assert.match(menu, /own\.remove_at\(last\)/);
  assert.match(menu, /MenuItem::with_id\(app, MAC_QUIT, "Quit RecompLauncher", true, Some\("Cmd\+Q"\)\)/);
  assert.match(rs('lib.rs'), /builder\.menu\(closing::mac_menu\)[^]{0,120}closing::MAC_QUIT \{\s*closing::asked\(app, closing::Way::Quit\)/);
  // The tray's handler hears this menu too, and closes on "quit": one press, one question.
  assert.doesNotMatch(rs('closing.rs'), /MAC_QUIT: &str = "quit"/);
});
