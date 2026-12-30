// Big Picture's Settings: a setting with its choices in a row (Size, Theme, Backdrop...). A tap or
// click on one of the choices moved to the next one, whichever was tapped. Now it picks the one
// tapped. A press anywhere else on the row, or A, still moves to the next.
//
// Runs tv.js's own Settings page, segStep, activate and click handler on a small fake page: each
// row is drawn at a saved value, a choice in it is clicked, and what got saved is checked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name, indent = '') => src.match(new RegExp(`^${indent}(?:async )?function ${name}\\([^]*?^${indent}}`, 'm'))[0];
const line = (src, start) => src.split('\n').find((l) => l.trimStart().startsWith(start)) + '\n';
// From a line's start to the end of the statement, for one that runs over several lines.
const upTo = (src, start, end) => { const at = src.indexOf(start); return src.slice(at, src.indexOf(end, at) + end.length) + '\n'; };
// The click handler on Big Picture's root, as it is in tv.js.
const clickAt = tv.indexOf("  root.addEventListener('click', (e) => {");
const clickHandler = tv.slice(clickAt, tv.indexOf('\n  });\n', clickAt) + '\n  });\n'.length);

// Each row: what its choices save, in the order they're shown, and how to set or read the value.
const ROWS = {
  size: { vals: ['', 'small', 'medium', 'large'], set: (s, v) => { s.tv_size = v; }, get: (s) => s.tv_size || '' },
  libview: { vals: ['', 'wide', 'list', 'flow'], set: (s, v) => { s.ui.tv_view = v; }, get: (s) => s.ui.tv_view || '' },
  casecolor: { vals: ['', 'blue'], set: (s, v) => { s.ui.tv_case = v; }, get: (s) => s.ui.tv_case || '' },
  covsize: { vals: ['small', '', 'large'], set: (s, v) => { s.ui.tv_covers = v; }, get: (s) => s.ui.tv_covers || '' },
  bare: { vals: [false, true], set: (s, v) => { s.ui.hide_names = v; }, get: (s) => !!s.ui.hide_names },
  // Only on the page while the Library is in Cover Flow.
  flowlay: { vals: ['', 'flat', 'arc'], set: (s, v) => { s.ui.tv_view = 'flow'; s.ui.tv_flow = v; }, get: (s) => s.ui.tv_flow || '' },
  flowmot: { vals: ['', 'snap', 'ease'], set: (s, v) => { s.ui.tv_view = 'flow'; s.ui.tv_motion = v; }, get: (s) => s.ui.tv_motion || '' },
  flowdet: { vals: ['', 'pill'], set: (s, v) => { s.ui.tv_view = 'flow'; s.ui.tv_details = v; }, get: (s) => s.ui.tv_details || '' },
  theme: {
    vals: ['', 'oled', 'light'],
    set: (s, v) => { s.ui.theme = v === 'light' ? 'light' : ''; s.ui.oled = v === 'oled'; },
    get: (s) => (s.ui.theme === 'light' ? 'light' : s.ui.oled ? 'oled' : ''),
  },
  homeview: { vals: ['', 'pinned'], set: (s, v) => { s.ui.tv_home = v; }, get: (s) => s.ui.tv_home || '' },
  bgmode: { vals: ['', 'grid', 'drift', 'art', 'pic'], set: (s, v) => { s.ui.tv_bg = v; if (v === 'pic') s.ui.tv_bg_file = '/data/covers/backdrop/backdrop-1.jpg'; }, get: (s) => s.ui.tv_bg || '' },
  dockview: { vals: ['', 'wide'], set: (s, v) => { s.ui.tv_dock = v; }, get: (s) => s.ui.tv_dock || '' },
  accent: { vals: ['', 'teal', 'purple', 'orange', 'pink'], set: (s, v) => { s.ui.tv_accent = v; }, get: (s) => s.ui.tv_accent || '' },
  glyphs: { vals: ['', 'xbox', 'ps', 'nintendo', 'steam'], set: (s, v) => { s.ui.tv_glyphs = v; }, get: (s) => s.ui.tv_glyphs || '' },
  clock: { vals: ['', '12', '24'], set: (s, v) => { s.ui.clock = v; }, get: (s) => s.ui.clock || '' },
  hidename: { vals: ['', 'always', 'never'], set: (s, v) => { s.hide_name = v; }, get: (s) => s.hide_name || '' },
  saver: { vals: ['', '5', '10', '30'], set: (s, v) => { s.ui.tv_saver = v; }, get: (s) => s.ui.tv_saver || '' },
};

// Just enough of a page for the handler: a row (button) with its label and its choices.
function rowElements(html) {
  const rows = {};
  for (const [, attrs, inner] of html.matchAll(/<button ([^>]*\bdata-seg="1"[^>]*)>([^]*?)<\/button>/g)) {
    const dataset = {};
    for (const [, k, v] of attrs.matchAll(/data-([\w-]+)(?:="([^"]*)")?/g)) dataset[k.replace(/-(\w)/g, (_, c) => c.toUpperCase())] = v === undefined ? '' : v;
    const segHtml = inner.match(/<span class="tv-seg">([^]*)<\/span>$/)[1];
    const btn = {
      dataset, disabled: false,
      classList: { contains: (c) => c === 'f' },
      matches: () => false,
      closest: (sel) => (sel === '[data-f]' ? btn : null),
    };
    btn.label = { closest: (sel) => (sel === '[data-f]' ? btn : null) };
    btn.segs = [...segHtml.matchAll(/<span class="(on)?">([^<]*)<\/span>/g)].map(([, on, text]) => {
      const span = { text, classList: { contains: (c) => c === 'on' && !!on } };
      span.closest = (sel) => (sel === '.tv-seg > span' ? span : sel === '[data-f]' ? btn : null);
      return span;
    });
    rows[dataset.tvact] = btn;
  }
  return rows;
}

function bigPicture() {
  const saves = [], sounds = [];
  let onClick;
  const c = vm.createContext({ sponsAccountOff: () => false,
    S: { os: 'linux', settings: { ui: {} }, libs: [], library: {}, owned: {}, monitors: [] },
    TV: {},
    t: (s) => s, N_: (s) => s, tc: (s) => s.split('|')[0], esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    curLocale: () => 'en-US', LANGS: [['en', 'English']], systemLang: () => 'en',
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s) => s, hints: () => '', svg: () => '', HEART: '',
    touchHere: () => false, onThis: (pc) => pc, shares: () => false, usageText: () => '', statsText: () => '', buildsAloneNote: () => '', startAtLoginNote: () => '',
    window: { monitorPicked: () => null, monitorName: () => '' },
    performance: { now: () => 0 },
    sfx: (n) => sounds.push(n),
    saveUi: async (p) => { saves.push(p); c.S.settings.ui = { ...c.S.settings.ui, ...p }; },
    saveSettings: async (p) => { saves.push(p); Object.assign(c.S.settings, p); },
    draw: () => {}, setTone: () => {}, focus: () => {},
    // Backdrop: Your Picture with none kept yet asks for one: the player picks a picture.
    pickFile: async () => '/home/me/Pictures/wall.jpg', invoke: async () => '/data/covers/backdrop/backdrop-2.jpg', fail: (e) => { throw e; },
    $$: (sel, el) => (sel === '.tv-seg > span' ? el.segs : []),
    root: { addEventListener: (type, f) => { if (type === 'click') onClick = f; } },
  });
  vm.runInContext(line(app, 'const HIDE_NAME =') + line(app, 'const HIDE_NAME_NOTE =') + line(app, 'const clockSample ='), c);
  vm.runInContext(line(tv, 'const homePinned =') + line(tv, 'const bgMode =') + line(tv, 'const ownBg =') + line(tv, 'const bgModes =') + upTo(tv, 'const langName =', '\n  };') + upTo(tv, 'const FLOW_LAY =', '\n  };') + line(tv, 'const flowLayKey =') + line(tv, 'const flowMotion =') + line(tv, 'const flowDet ='), c);
  vm.runInContext(['hideNameItem', 'clockRow', 'pageSettings', 'pageCustom', 'pickBackdrop', 'segStep', 'activate'].map((n) => fn(tv, n, '  ')).join('\n'), c);
  vm.runInContext(clickHandler, c);
  assert.equal(typeof onClick, 'function');
  return {
    c, saves, sounds,
    // The row drawn by the Settings page with the setting at choice i.
    row(act, i) {
      c.S.settings = { ui: {} };
      ROWS[act].set(c.S.settings, ROWS[act].vals[i]);
      // Settings, or its Customization page (the look rows).
      const el = rowElements(c.pageSettings() + c.pageCustom())[act];
      assert.ok(el, `${act} row is on the Settings or Customization page`);
      saves.length = 0; sounds.length = 0;
      return el;
    },
    // The click handler doesn't wait for what it starts; a choice that first asks for a file
    // (Backdrop: Your Picture) saves once the picker answers.
    click: async (target) => { onClick({ target, stopPropagation() {} }); await new Promise((r) => setImmediate(r)); },
    now: (act) => ROWS[act].get(c.S.settings),
  };
}

test('all ten rows are drawn with their choices, the saved one lit', () => {
  const bp = bigPicture();
  for (const [act, { vals }] of Object.entries(ROWS)) {
    for (let i = 0; i < vals.length; i++) {
      const el = bp.row(act, i);
      assert.equal(el.segs.length, vals.length, act);
      assert.deepEqual(el.segs.map((s) => s.classList.contains('on')), vals.map((_, j) => j === i), `${act} at ${vals[i] || 'default'}`);
    }
  }
});

test('a tap on a choice saves that choice, from any choice', async () => {
  const bp = bigPicture();
  for (const [act, { vals }] of Object.entries(ROWS)) {
    for (let i = 0; i < vals.length; i++) {
      for (let j = 0; j < vals.length; j++) {
        if (i === j) continue;
        const el = bp.row(act, i);
        await bp.click(el.segs[j]);
        const what = `${act}: ${vals[i] || 'default'} -> ${vals[j] || 'default'}`;
        assert.equal(bp.saves.length, 1, what);
        assert.equal(bp.now(act), vals[j], what);
        // Drawn again, the tapped choice is the lit one.
        const lit = vm.runInContext('pageSettings() + pageCustom()', bp.c);
        assert.equal(rowElements(lit)[act].segs.findIndex((s) => s.classList.contains('on')), j, what);
      }
    }
  }
});

test('a tap on the lit choice saves nothing', async () => {
  const bp = bigPicture();
  for (const [act, { vals }] of Object.entries(ROWS)) {
    for (let i = 0; i < vals.length; i++) {
      const el = bp.row(act, i);
      await bp.click(el.segs[i]);
      assert.deepEqual(bp.saves, [], act);
      assert.equal(bp.now(act), vals[i], act);
      assert.deepEqual(bp.sounds, ['select'], act);
    }
  }
});

test('a press elsewhere on the row, or A, still steps to the next choice', async () => {
  const bp = bigPicture();
  for (const [act, { vals }] of Object.entries(ROWS)) {
    for (let i = 0; i < vals.length; i++) {
      const next = vals[(i + 1) % vals.length];
      let el = bp.row(act, i);
      await bp.click(el.label);
      assert.equal(bp.saves.length, 1, act);
      assert.equal(bp.now(act), next, `${act} label click from ${vals[i] || 'default'}`);
      el = bp.row(act, i);
      await bp.c.activate(el);
      assert.equal(bp.saves.length, 1, act);
      assert.equal(bp.now(act), next, `${act} A from ${vals[i] || 'default'}`);
    }
  }
});
