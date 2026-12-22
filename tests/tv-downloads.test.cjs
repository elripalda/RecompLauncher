const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tv = fs.readFileSync(path.join(__dirname, '../ui/tv.js'), 'utf8');
const fn = (src, name) => src.match(new RegExp(`^  (?:async )?function ${name}\\([^]*?^  }`, 'm'))[0];
const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const appFn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
// What the desktop Check for Updates button says, shared with Big Picture's Downloads line.
const { scanCode } = require('./scan-context.cjs');
const looks = [appFn('checkedAgo'), appFn('checkAllState'), app.match(/^const CHECK_ALL_P = \{[^]*?^\};/m)[0], app.match(/^const checkAllIcon = .*$/m)[0]].join('\n');

function downloadsContext(launcherUpd, updatesItself = true) {
  const c = vm.createContext({
    S: { jobs: {}, recent: [], updates: {}, library: {}, dlHist: [], launcherUpd, updatesItself, version: '0.90.0-beta.39', buildQ: [] },
    // No builds here: these tests are about downloads and the launcher's own update.
    buildsNow: () => [], buildBar: () => '',
    TV: {},
    t: (s) => s, esc: String,
    tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
    tn: (n, one, many) => (n === 1 ? one : many).replace('{n}', n),
    Date, CSS: { escape: String }, invoke: async () => null, storeTag: (a) => a.tag, byId: () => null, N_: (s) => s,
    verName: (v) => v,
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s) => s,
    hints: (list) => `<footer>${list.map(([k, l]) => `[${k}] ${l}`).join(' · ')}</footer>`,
    libAppOf: (id) => ({ id, name: id }), media: String, SCAN_TIP: 'Scanned before release and checked by the RecompStore team.', progress: () => '', cleanMsg: String,
    sfx: () => {}, calls: [],
  });
  c.selfUpdate = () => c.calls.push('selfUpdate');
  const latestPerGame = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8').match(/^function latestPerGame\([^]*?^}/m)[0];
  vm.runInContext(looks + latestPerGame + scanCode + tv.match(/^  const scanTag = .*$/m)[0] + fn(tv, 'pageDownloads'), c);
  vm.runInContext(fn(tv, 'activate'), c);
  return c;
}

test('Big Picture Downloads lists the launcher update the badge counts', () => {
  const html = downloadsContext({ version: '0.90.0-beta.40' }).pageDownloads();
  assert.match(html, /data-key="u:@launcher" data-tvact="selfupdate"><img class="mark" src="img\/mark.svg"/);
  assert.match(html, /RecompLauncher 0.90.0-beta.40 is ready<small>You have 0.90.0-beta.39\./);
  assert.doesNotMatch(html, /Nothing downloading\./);
});

test('Big Picture Downloads offers the download where the launcher can\'t update itself', () => {
  const html = downloadsContext({ version: '0.90.0-beta.40' }, false).pageDownloads();
  assert.match(html, /<small>You're on 0\.90\.0-beta\.39\.<\/small>/);
  assert.match(html, /Download It<\/span>/);
  assert.doesNotMatch(html, /opens again by itself/);
});

test('Big Picture Downloads has no launcher row without a launcher update', () => {
  const html = downloadsContext(null).pageDownloads();
  assert.doesNotMatch(html, /u:@launcher/);
  assert.match(html, /Nothing downloading\./);
});

test('pressing A on the launcher row starts the same selfUpdate as the desktop', async () => {
  const c = downloadsContext({ version: '0.90.0-beta.40' });
  await c.activate({ dataset: { tvact: 'selfupdate', key: 'u:@launcher' }, closest: () => null });
  assert.deepEqual(c.calls, ['selfUpdate']);
});

function checkedRow(check) {
  const c = downloadsContext(null);
  c.S.dlHist = [{ id: 'prime', tag: 'v0.0.11', file: 'prime.zip', sha256: 'aa' }];
  c.S.scans['prime@v0.0.11|have|prime.zip|aa'] = { check, link: 'https://www.virustotal.com/gui/file/aa' };
  c.thumbOf = String;
  return c.pageDownloads();
}

test('a checked download shows the Safe pill and opens the game', () => {
  const html = checkedRow('ok');
  assert.match(html, /<span class="scan-pill ok"[^>]*title="Checked by the RecompStore team"><i>.*?<\/i>Safe<\/span><\/button>/);
  assert.match(html, /<small>Installed v0\.0\.11<\/small>/);
  assert.match(html, /data-go-game="prime"/);
  assert.doesNotMatch(html, /data-tvact="scan"/);
});

test('an update-ready row shows how the new version was checked', () => {
  const c = downloadsContext(null);
  c.S.library = { prime: { tag: 'v0.0.10' } };
  c.S.updates = { prime: 'v0.0.11' };
  c.S.library.prime.asset = 'prime-0.0.10.zip';
  c.S.scans['prime@v0.0.11|next||prime-0.0.10.zip'] = { check: 'ok', link: '' };
  const html = c.pageDownloads();
  assert.match(html, /Update ready: v0\.0\.10 → v0\.0\.11<\/small><\/span><span class="scan-pill ok"[^>]*><i>.*?<\/i>Safe Update</);
});

// The Check for Updates line under the title: the same state and words as the desktop button.
const line = (html) => html.match(/<div class="tv-chk[^"]*">.*?<\/div>/)[0];

test('Big Picture Downloads shows when updates were last looked at', () => {
  const c = downloadsContext(null);
  assert.equal(line(c.pageDownloads()), '<div class="tv-chk"></div>');
  c.S.updLookedAt = Date.now() - 3 * 60e3;
  assert.equal(line(c.pageDownloads()), '<div class="tv-chk"><span>Checked 3 min ago</span></div>');
});

test('Big Picture Downloads says what the check is doing and what it found', () => {
  const c = downloadsContext(null);
  c.S.updLookedAt = Date.now();
  c.S.updBtn = { busy: true };
  assert.match(line(c.pageDownloads()), /^<div class="tv-chk is-busy"><svg [^>]+>.*<\/svg><b>Checking…<\/b><span>Checked just now<\/span><\/div>$/);
  c.S.updBtn = { found: 2 };
  assert.match(line(c.pageDownloads()), /class="tv-chk is-found".*<b>2 Updates Found<\/b>/);
  c.S.updBtn = { found: 0 };
  assert.match(line(c.pageDownloads()), /class="tv-chk is-ok".*<b>Up to Date<\/b>/);
  c.S.updBtn = { bad: true };
  assert.match(line(c.pageDownloads()), /class="tv-chk is-bad".*<b>Couldn't Check<\/b>/);
});

test('Big Picture Downloads hints that Y checks for updates', () => {
  assert.match(downloadsContext(null).pageDownloads(), /\[Y\] Check for Updates/);
});

// Big Picture's real controller press, on Downloads with nothing open on top.
function pressOn(view) {
  const c = downloadsContext(null);
  c.TV = { on: true, view, back: [] };
  c.document = { querySelectorAll: () => [] };
  c.$ = () => null; c.root = {}; c.focused = () => null; c.performance = { now: () => 0 };
  c.checks = 0; c.checkAll = () => { c.checks += 1; };
  c.saverClose = () => false; // no screensaver up
  vm.runInContext(fn(tv, 'press'), c);
  return c;
}

test('Y on Big Picture Downloads checks for updates', () => {
  const c = pressOn('downloads');
  c.press('y');
  assert.equal(c.checks, 1);
});

test('Y on other Big Picture pages does not check for updates', () => {
  const c = pressOn('library');
  try { c.press('y'); } catch (e) { /* the rest of Y needs more of Big Picture */ }
  assert.equal(c.checks, 0);
});
