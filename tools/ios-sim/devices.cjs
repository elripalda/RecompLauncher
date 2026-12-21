// Which simulators the tour runs on, picked from what this Mac's Xcode offers. No device is asked
// for by a name that might not be there: the list comes from `xcrun simctl list`, and the picks are
// made by screen size and by the shape of the names.
'use strict';

const { execFileSync } = require('node:child_process');
const path = require('node:path');

// A foldable iPhone, whatever Apple calls it.
const FOLD = /\b(duo|fold)\b/i;
// The screen most players hold: the iPhone 14 Pro, 15, 15 Pro and 16 all have it.
const COMMON = { w: 393, h: 852 };

// A screen size for a device whose own file couldn't be read, from what its name says.
const GUESSES = [
  [/^iPhone SE/i, 375, 667],
  [/^iPhone .*mini/i, 375, 812],
  [/^iPhone .*Pro Max/i, 440, 956],
  [/^iPhone .*(Plus|Max)/i, 430, 932],
  [/^iPhone Air/i, 420, 912],
  [/^iPhone .*Pro/i, 402, 874],
  [/^iPhone \d+e/i, 390, 844],
  [/^iPhone/i, 393, 852],
  [/^iPad mini/i, 744, 1133],
  [/^iPad .*13-inch/i, 1032, 1376],
  [/^iPad .*11-inch/i, 834, 1210],
  [/^iPad/i, 820, 1180],
];

function guessSize(name) {
  const hit = GUESSES.find(([re]) => re.test(name));
  return hit ? { w: hit[1], h: hit[2] } : { w: 0, h: 0 };
}

// "26.2" against "26.10": by its numbers, not as text.
function compareVersions(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

const area = (t) => t.w * t.h;
// The model's number: 17 in "iPhone 17 Pro". A higher one is a newer device.
const model = (t) => { const m = /(\d+)/.exec(t.name); return m ? Number(m[1]) : 0; };
const newerFirst = (a, b) => model(b) - model(a) || a.name.localeCompare(b.name);
const newest = (list) => list.slice().sort(newerFirst)[0];
const smallToLarge = (list) => list.slice().sort((a, b) => area(a) - area(b) || newerFirst(a, b));

function standard(phones) {
  const common = phones.filter((t) => t.w === COMMON.w && t.h === COMMON.h);
  const plain = (list) => list.filter((t) => /^iPhone \d+$/.test(t.name));
  const sized = smallToLarge(phones);
  return newest(plain(common)) || newest(common) || newest(plain(phones)) || sized[Math.floor((sized.length - 1) / 2)];
}

// The simulators for one run: the most common iPhone first (the boot is filmed on the first), then
// the smallest and the largest iPhone, a foldable when there is one, and a middle-sized iPad.
function pick(types) {
  const phones = types.filter((t) => t.family === 'iPhone');
  const flat = phones.filter((t) => !FOLD.test(t.name));
  const pads = smallToLarge(types.filter((t) => t.family === 'iPad'));
  const sized = smallToLarge(flat);
  const largest = sized.length ? sized.filter((t) => area(t) === area(sized[sized.length - 1])) : [];
  const out = [];
  const add = (role, t) => {
    if (!t || out.some((o) => o.id === t.id)) return;
    out.push(Object.assign({}, t, { role }));
  };
  add('standard', standard(flat));
  add('smallest', sized[0]);
  add('largest', newest(largest));
  add('foldable', newest(phones.filter((t) => FOLD.test(t.name))));
  add('tablet', pads[Math.floor((pads.length - 1) / 2)]);
  return out;
}

// The devices asked for by name (the workflow's `devices` box), in that order. A name that isn't
// offered is left out and said.
function named(types, names) {
  const out = [], missing = [];
  for (const n of names) {
    const t = types.find((x) => x.name.toLowerCase() === n.toLowerCase());
    if (!t) { missing.push(n); continue; }
    if (!out.some((o) => o.id === t.id)) out.push(Object.assign({}, t, { role: 'asked' }));
  }
  return { out, missing };
}

const isIos = (r) => r.isAvailable !== false && (r.platform === 'iOS' || /^iOS/.test(r.name || ''));

// Every device the newest iOS on this Mac can be, each with the newest runtime that has it (a new
// kind of iPhone can come in a runtime of its own). `sizeOf(bundlePath)` reads a device's screen.
function offered(runtimesJson, typesJson, sizeOf) {
  const all = (runtimesJson.runtimes || []).filter(isIos).sort((a, b) => compareVersions(b.version, a.version));
  if (!all.length) return [];
  const major = String(all[0].version).split('.')[0];
  const runtimes = all.filter((r) => String(r.version).split('.')[0] === major);
  const known = new Map((typesJson.devicetypes || []).map((t) => [t.identifier, t]));
  const out = new Map();
  for (const r of runtimes) {
    for (const s of r.supportedDeviceTypes || []) {
      if (out.has(s.identifier)) continue;
      const k = known.get(s.identifier) || {};
      const bundle = s.bundlePath || k.bundlePath || '';
      const read = bundle ? sizeOf(bundle) : null;
      const size = read && read.w && read.h ? read : guessSize(s.name);
      out.set(s.identifier, { name: s.name, id: s.identifier, family: s.productFamily || k.productFamily || '', w: size.w, h: size.h, scale: (read && read.scale) || 0, runtime: r.identifier, os: r.version });
    }
  }
  return [...out.values()];
}

// A device's screen in points, from its own file in Xcode.
function readSize(bundlePath) {
  const file = path.join(bundlePath, 'Contents/Resources/profile.plist');
  const key = (k) => Number(execFileSync('plutil', ['-extract', k, 'raw', '-o', '-', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
  try {
    const scale = key('mainScreenScale') || 1;
    return { w: Math.round(key('mainScreenWidth') / scale), h: Math.round(key('mainScreenHeight') / scale), scale };
  } catch (e) {
    return null;
  }
}

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

module.exports = { pick, named, offered, readSize, compareVersions, guessSize, slug };
