#!/usr/bin/env node
// Picks the Xcode the simulator build uses, and prints its path.
//
//   node tools/ios-sim/xcode.cjs
//
// The newest Xcode isn't always usable: a hosted Mac can carry an Xcode whose iOS simulator was
// never put on it (a release candidate, say), and Tauri's build refuses that one ("Xcode Simulator
// SDK ... is not installed"). So this takes the newest finished Xcode that passes Tauri's own check,
// then the newest unfinished one that does, and only then the newest of all (with `"runtime": false`,
// for the workflow to fetch the simulator). What it looked at goes to stderr; the answer, one line of
// JSON, to stdout.
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { compareVersions } = require('./devices.cjs');

const SDK = 'Contents/Developer/Platforms/iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator.sdk';

// "Xcode_26.1.1.app" is 26.1.1; a beta or a release candidate says so in its name.
function describe(app) {
  const name = path.basename(app);
  const m = /^Xcode[_-]?(\d+(?:\.\d+)*)/.exec(name);
  return { app, version: m ? m[1] : '0', finished: !/beta|candidate|_rc\b/i.test(name) };
}

// Newest first, the finished ones before the others.
function order(apps) {
  const all = apps.map(describe);
  const newestFirst = (a, b) => compareVersions(b.version, a.version) || a.app.localeCompare(b.app);
  return [...all.filter((x) => x.finished).sort(newestFirst), ...all.filter((x) => !x.finished).sort(newestFirst)];
}

// Tauri's check before a simulator build (cargo-mobile2, apple/target.rs validate_sdk): some
// simulator on this Mac is the SDK's version, or its version's text sorts after it.
function hasSimulator(sdkVersion, runtimes) {
  return (runtimes || []).some((r) => r.isAvailable && String(r.version) >= String(sdkVersion));
}

// The first Xcode whose simulator is here. `sdkOf(app)` and `runtimesOf(app)` read the Mac.
function choose(apps, sdkOf, runtimesOf, log = () => {}) {
  const ordered = order(apps);
  for (const x of ordered) {
    const sdk = sdkOf(x.app);
    const runtimes = sdk ? runtimesOf(x.app) : [];
    const here = runtimes.filter((r) => r.isAvailable).map((r) => `${r.name || r.version}`).join(', ');
    const ok = !!sdk && hasSimulator(sdk, runtimes);
    log(`${x.app}: Xcode ${x.version}${x.finished ? '' : ' (not finished)'}, simulator SDK ${sdk || 'not found'}, simulators here: ${here || 'none'} -> ${ok ? 'usable' : 'no simulator for its SDK'}`);
    if (ok) return Object.assign({ sdk, runtime: true }, x);
  }
  if (!ordered.length) return null;
  return Object.assign({ sdk: sdkOf(ordered[0].app) || '', runtime: false }, ordered[0]);
}

function installed() {
  const seen = new Set();
  for (const name of fs.readdirSync('/Applications')) {
    if (!/^Xcode.*\.app$/.test(name)) continue;
    // Most of them are second names for the same folder.
    seen.add(fs.realpathSync(path.join('/Applications', name)));
  }
  return [...seen];
}

function sdkOf(app) {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(app, SDK, 'SDKSettings.json'), 'utf8')).Version || '');
  } catch (e) { /* an older Xcode only has the plist */ }
  try {
    return execFileSync('plutil', ['-extract', 'Version', 'raw', '-o', '-', path.join(app, SDK, 'SDKSettings.plist')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (e) {
    return '';
  }
}

function runtimesOf(app) {
  const env = Object.assign({}, process.env, { DEVELOPER_DIR: path.join(app, 'Contents/Developer') });
  try {
    const out = execFileSync('xcrun', ['simctl', 'list', 'runtimes', '--json'], { encoding: 'utf8', env, timeout: 180000, stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(out).runtimes || [];
  } catch (e) {
    console.error(`${app}: its simulators couldn't be listed (${String(e.message).split('\n')[0]})`);
    return [];
  }
}

if (require.main === module) {
  const picked = choose(installed(), sdkOf, runtimesOf, (line) => console.error(line));
  if (!picked) { console.error('No Xcode in /Applications.'); process.exit(1); }
  console.log(JSON.stringify(picked));
}

module.exports = { describe, order, hasSimulator, choose };
