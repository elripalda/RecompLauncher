// Optimization Mode comes on by itself on an older phone (Android says it's low on memory, or it has
// under 5 GB or 4 cores or fewer), until the player turns it on or off themselves.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js');
const kt = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ScreenPlugin.kt');

const body = phone.match(/^ {2}function weakPhone\(\) \{[\s\S]*?^ {2}\}$/m)[0];
const weak = (dev, nav = {}, ios = false) => new Function('S', 'navigator', 'IOS', `${body} return weakPhone();`)({ droidDev: dev }, nav, ios);

test('older phones are weak, a Galaxy S24 is not', () => {
  assert.equal(weak({ ram: 7600, cores: 8, low: false }), false);
  assert.equal(weak({ ram: 3700, cores: 8, low: false }), true);
  assert.equal(weak({ ram: 5600, cores: 8, low: false }), false);
  assert.equal(weak({ ram: 7600, cores: 4, low: false }), true);
  assert.equal(weak({ ram: 7600, cores: 8, low: true }), true);
});

test("without the phone's answer, the page's guess", () => {
  assert.equal(weak(null, { deviceMemory: 2, hardwareConcurrency: 8 }), true);
  assert.equal(weak(null, { deviceMemory: 8, hardwareConcurrency: 8 }), false);
  assert.equal(weak(null, {}), false);
});

test('an iPhone is never weak, whatever its web view says about its cores', () => {
  assert.equal(weak(null, { hardwareConcurrency: 2 }, true), false);
});

test("the player's own choice wins over the guess", () => {
  assert.match(phone, /lite: \(\) => \(typeof ui\(\)\.phone_lite === 'boolean' \? ui\(\)\.phone_lite : weakPhone\(\)\),/);
  assert.match(phone, /\{ lite: 'phone_lite', still: 'phone_still', contrast: 'phone_contrast' \}\[key\]/);
});

test('Settings says when it came on by itself', () => {
  assert.match(phone, /typeof ui\(\)\.phone_lite !== 'boolean' && weakPhone\(\) \? ' ' \+ t\('On by itself on this phone\.'\)/);
  assert.equal((phone.match(/t\('Optimization Mode'\), liteLine\(\)/g) || []).length, 2);
});

test('Android tells the page its memory and cores', () => {
  assert.match(kt, /ret\.put\("ram", mem\.totalMem \/ \(1024 \* 1024\)\)/);
  assert.match(kt, /ret\.put\("low", am\.isLowRamDevice\)/);
  assert.match(kt, /ret\.put\("cores", Runtime\.getRuntime\(\)\.availableProcessors\(\)\)/);
});
