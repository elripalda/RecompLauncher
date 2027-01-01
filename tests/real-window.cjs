// The launcher's whole window code, run as the window runs it: every script index.html names, in its
// order. A test that lifts out one function decides itself what that function sees; this one doesn't,
// so a field two parts of the code use differently shows. There is no page: every element is a
// stand-in that takes anything and holds nothing, and the core never answers.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = (file) => fs.readFileSync(path.join(__dirname, '../ui', file), 'utf8');
const scripts = () => [...ui('index.html').matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);

// What an element answers with a value of its own; anything else is another stand-in.
const PLAIN = { length: 0, innerHTML: '', textContent: '', value: '', className: '', id: '', parentNode: null, parentElement: null, nextSibling: null, firstChild: null, children: [], scrollTop: 0, offsetWidth: 0, clientWidth: 0, then: undefined };
function standIn() {
  const kept = { ...PLAIN };
  return new Proxy(function () {}, {
    get(_, key) {
      if (key === Symbol.toPrimitive) return () => '';
      if (key === Symbol.iterator) return () => [][Symbol.iterator]();
      if (key === 'querySelectorAll') return () => [];
      if (key === 'contains' || key === 'matches') return () => false;
      if (!(key in kept)) kept[key] = standIn();
      return kept[key];
    },
    set(_, key, value) { kept[key] = value; return true; },
    apply: () => standIn(),
    construct: () => standIn(),
  });
}

// Big Picture keeps its pages to itself, so its last line hands out the two asked for here.
function handOut(file, code) {
  if (file !== 'tv.js') return code;
  return code.replace(/\}\)\(\);\s*$/, 'window.tvForTest = { pageGame, gameSheetParts };\n})();');
}

function realWindow() {
  const never = () => new Promise(() => {});
  const off = () => 0;
  const page = standIn();
  page.fonts = null;
  const c = {
    console, URL, URLSearchParams, TextEncoder, TextDecoder, Intl, AbortController, structuredClone, performance,
    setTimeout: off, setInterval: off, clearTimeout: off, clearInterval: off, requestAnimationFrame: off, cancelAnimationFrame: off, queueMicrotask: off,
    document: page, navigator: { language: 'en', languages: ['en'], userAgent: '', getGamepads: () => [] },
    location: { href: '', search: '', hash: '' }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }), getComputedStyle: () => standIn(), fetch: never,
    addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1, screen: { width: 1280, height: 800 },
    CSS: { escape: String }, __RL_OS__: 'linux',
    __TAURI__: { core: { invoke: never, convertFileSrc: String }, event: { listen: never, emit: never }, window: standIn() },
  };
  for (const name of ['Image', 'Audio', 'Element', 'HTMLElement', 'Event', 'CustomEvent', 'KeyboardEvent', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'Node']) c[name] = standIn();
  c.window = c.self = c.globalThis = c;
  vm.createContext(c);
  for (const file of scripts()) vm.runInContext(handOut(file, ui(file)), c, { filename: file });
  return { window: c, run: (code) => vm.runInContext(code, c) };
}
module.exports = { realWindow };
