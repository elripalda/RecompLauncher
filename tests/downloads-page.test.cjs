const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { tvDownloadsCode, tvDownloadsParts } = require('./tv-downloads-context.cjs');

const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
const topFn = (name) => app.match(new RegExp(`^function ${name}\\([^]*?^}`, 'm'))[0];
const topConst = (name) => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const topBlock = (name) => app.match(new RegExp(`^const ${name} = \\{[^]*?^\\};`, 'm'))[0];

const helpers = {
  curLocale: () => 'en-US',
  timeOpts: (o) => Object.assign({}, o, { hourCycle: 'h23' }),
  t: (s) => s,
  esc: String,
  tf: (s, values) => s.replace(/\{(\w+)\}/g, (_, k) => values[k]),
  tn: (n, one, many) => (n === 1 ? one : many.replace('{n}', n)),
  parentId: (id) => id.split('--')[0],
};

function appContext() {
  const c = vm.createContext({ ...helpers });
  vm.runInContext(topFn('latestPerGame') + topFn('dayOf') + topConst('clockOf') + topFn('withNewVer') + topFn('didWhat') + 'globalThis.clockOf = clockOf;', c);
  return c;
}

const at = (daysAgo, h, m) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, h, m).getTime() / 1000;
};

test('Recent keeps only the newest download of a game installed three times', () => {
  const hist = [
    { id: 'lostodyssey', when: 30 },
    { id: 'lostodyssey', when: 20 },
    { id: 'odyssey', when: 15 },
    { id: 'lostodyssey', when: 10 },
  ];
  const rows = appContext().latestPerGame(hist);
  assert.deepEqual(rows.map((h) => `${h.id}@${h.when}`), ['lostodyssey@30', 'odyssey@15']);
});

test('a download finished today goes under today', () => {
  assert.equal(appContext().dayOf(at(0, 10, 1)), 'today');
});

test('a download finished late last night goes under yesterday', () => {
  assert.equal(appContext().dayOf(at(1, 23, 50)), 'yesterday');
});

test('an older download goes under its date', () => {
  assert.doesNotMatch(appContext().dayOf(at(5, 9, 5)), /today|yesterday/);
});

test('a row shows only the time, in the player\'s clock', () => {
  assert.equal(appContext().clockOf(at(0, 9, 5)), '09:05');
});

test('an update says which version it came from and went to, the new one in the update blue', () => {
  assert.equal(appContext().didWhat({ update: true, from: 'v1.0.0', tag: 'v1.1.0' }), 'Updated v1.0.0 → <span class="gs-new">v1.1.0</span>');
});

test('a fresh install says the version it installed', () => {
  assert.equal(appContext().didWhat({ update: false, tag: 'v1.1.0' }), 'Installed v1.1.0');
});

// Big Picture's Downloads page, drawn for real with plain stand-ins for its helpers.
function tvPage(more = {}) {
  const c = vm.createContext({
    ...helpers, ...tvDownloadsParts, TV: {},
    S: { running: new Set(), uninstalling: new Set(), jobs: {}, recent: [], updates: {}, library: {}, dlHist: [], settings: {}, launcherUpd: null, version: '0.90.0-beta.67', building: null, buildQ: [], setupJobs: {}, ...more },
    verName: (v) => v,
    backdrop: () => '', bar: () => '', region: (s) => s, pageHead: (s) => s, hints: () => '',
    byId: (id) => ({ id, name: id }), plugMan: () => null, PUZZLE: '[puzzle]', SCAN_TIP: '', progress: () => '', cleanMsg: String,
    scanPill: () => '', wasFile: (h) => h, haveFile: (g) => g, nextFile: (id, tag, more) => ({ id, tag, ...more }),
    // The Check for Updates line has its own tests in tv-downloads.test.cjs.
    checkAllState: () => ({ look: '', label: '' }), checkedAgo: () => '', checkAllIcon: () => '',
  });
  vm.runInContext(topFn('buildsNow') + topFn('buildPct') + topFn('setupProg') + topFn('setupLine') + topFn('buildLine') + topFn('buildBar') + tvDownloadsCode, c);
  return c.pageDownloads();
}

test('Big Picture lists a game installed three times once', () => {
  const html = tvPage({ dlHist: [1, 2, 3].map((n) => ({ id: 'lostodyssey', tag: 'v1.1.0', when: n })) });
  assert.equal(html.match(/data-key="scan:lostodyssey@v1\.1\.0"/g).length, 1);
});

test('Big Picture names a plugin\'s download as the desktop does, and opens no game page for it', () => {
  const jobs = { 'plugin:emu:core': { plug: true, plugin: 'emu', name: 'Hopper Core', phase: 'download' } };
  const html = tvPage({ jobs });
  assert.match(html, /<span class="nm">Hopper Core<\/span>/);
  assert.match(html, /\[puzzle\]/);
  assert.doesNotMatch(html, /data-go-game="plugin:emu:core"/);
});

test("Big Picture's Downloads shows a running build with its bar", () => {
  const html = tvPage({ setupJobs: { banjo: { step: 'extras', pct: 0.42, whole: 66, extras: true } } });
  assert.match(html, /data-key="b:banjo".*?<span data-build-line="banjo">Building the game · 66%<\/span>/);
});

test("on Big Picture's Downloads, A on a running build opens its window too", () => {
  const html = tvPage({ setupJobs: { banjo: { step: 'extras', pct: 0.42, extras: true } } });
  assert.match(html, /data-key="b:banjo" data-go-game="banjo" data-build-open="1">/);
});

test("on Big Picture's Downloads, a build that hasn't sent its first step only opens the game", () => {
  const html = tvPage({ building: 'banjo' });
  assert.match(html, /data-key="b:banjo" data-go-game="banjo">/);
});

test("on Big Picture's Downloads, a build waiting its turn only opens the game", () => {
  const html = tvPage({ buildQ: ['zelda'] });
  assert.doesNotMatch(html, /data-build-open/);
});

test("Big Picture's Downloads shows a build waiting its turn", () => {
  const html = tvPage({ buildQ: ['zelda'] });
  assert.match(html, /data-key="b:zelda".*?<small>Waiting to build<\/small>/);
});

test("Big Picture's Downloads leaves out a setup with no build step", () => {
  const html = tvPage({ setupJobs: { banjo: { step: 'verify', pct: 0.4, extras: false } } });
  assert.doesNotMatch(html, /b:banjo/);
});

test('Update All is there only when two updates or more can start', () => {
  const two = { library: { odyssey: { tag: 'v1' }, mine: { tag: 'v1' } }, updates: { odyssey: 'v2', mine: 'v2' } };
  assert.match(desktopPage([], two.library, { updates: two.updates }), /data-act="update-all"/);
  assert.doesNotMatch(desktopPage([], two.library, { updates: two.updates, running: new Set(['mine']) }), /data-act="update-all"/);
});

const CATALOG = {
  lostodyssey: { name: 'Lost Odyssey', repo: 'freefrank/LostOdysseyRecomp' },
  odyssey: { name: 'Odyssey Recomp', repo: 'aboood40091/odyssey' },
  mine: { name: 'Mine', repo: 'me/mine' },
};

// The desktop Downloads page, drawn for real with plain stand-ins for its helpers.
function desktopPage(hist, library, more = {}) {
  const c = vm.createContext({
    ...helpers,
    S: { running: new Set(), uninstalling: new Set(), jobs: {}, paused: {}, recent: [], updates: {}, library, dlHist: hist, settings: { ui: {} }, launcherUpd: null, building: null, buildQ: [], setupJobs: {}, ...more },
    fmtB: String, byId: (id) => CATALOG[id], libApp: (g) => g, scanPill: (h) => (h.update && h.tag ? `[safe ${h.tag}]` : ''), wasFile: (h) => h, haveFile: (g) => ({ tag: g.tag }), nextFile: (id, tag, more) => ({ id, tag, ...more }), pic: () => '', thumbOf: String, N_: (s) => s,
    pct: () => 0, DOWN: '', dlLine: (id) => `line of ${id}`, dlTarget: () => 'Update to v2', buildLine: () => 'Building the game · 3%', buildPct: () => 3,
    updateBuildDue: (id) => (more.due || []).includes(id),
  });
  const consts = ['INFO_I', 'BUILT_I', 'BUILT_TIP', 'OPEN_I', 'CHEV_D', 'XS', 'when', 'clockOf', 'canPause', 'canCancel', 'canSkip', 'failedDownloads', 'canSkipUpdate'].map(topConst).join('\n');
  const code = consts + topFn('latestPerGame') + topFn('recentDownloads') + topFn('dayOf') + topFn('withNewVer') + topFn('didWhat') + topFn('unpackStep') + topFn('progLabel') + topFn('progress') + topFn('buildsNow') + topFn('dlTitle') + topFn('checkedAgo') + topFn('checkAllState') + topBlock('CHECK_ALL_P') + topConst('checkAllIcon') + topFn('checkAllBtn') + topFn('settingUp') + topFn('readyUpdates') + topFn('updatesForAll') + topFn('downloadOf') + topFn('pageDownloads');
  vm.runInContext(code, c);
  return c.pageDownloads();
}

test('a Recent row has the time and a quiet Patch Notes button that opens the game\'s Updates tab', () => {
  const html = desktopPage([{ id: 'lostodyssey', tag: 'v1.1.0', when: at(0, 10, 1) }], { lostodyssey: { tag: 'v1.1.0' } });
  assert.match(html, /<span class="dl-time">10:01<\/span><button type="button" class="dl-notes" data-act="upd-game" data-id="lostodyssey"/);
});

test('a local build has no releases, so its Recent row has no Patch Notes', () => {
  const html = desktopPage([{ id: 'mine', tag: 'own', when: at(0, 9, 0) }], { mine: { tag: 'own', local: true } });
  assert.doesNotMatch(html, /data-act="upd-game"/);
  assert.match(html, /<span class="dl-notes" aria-hidden="true"><\/span>/);
});

test('Recent puts each day under its own header', () => {
  const html = desktopPage([{ id: 'lostodyssey', tag: 'v1.1.0', when: at(0, 10, 1) }, { id: 'odyssey', tag: '0.2.6', when: at(5, 9, 0) }], {});
  assert.equal(html.match(/<div class="dl-day">/g).length, 2);
  assert.match(html, /<div class="dl-day">today<\/div>/);
});

test("a game downloaded several times is one Recent row, with nothing folded under it", () => {
  const hist = [3, 2, 1].map((n) => ({ id: 'lostodyssey', tag: 'v1.1.0', update: n > 1, from: 'v1.0.0', when: at(0, 10, n) }));
  const html = desktopPage(hist, {});
  assert.equal(html.match(/<b>Lost Odyssey<\/b>/g).length, 1);
  assert.doesNotMatch(html, /earlier/);
});

test('Downloads is one page: no tabs and no launcher banner, even with a launcher update', () => {
  const html = desktopPage([{ id: 'lostodyssey', tag: 'v1.1.0', when: at(0, 10, 1) }], {}, { launcherUpd: { version: '0.90.0-beta.68' } });
  assert.doesNotMatch(html, /data-act="dl-tab"/);
  assert.doesNotMatch(html, /self-update|RecompLauncher/);
});

test('the totals line is gone: each download shows its own numbers', () => {
  const hist = [{ id: 'lostodyssey', tag: 'v1.1.0', update: true, size: 100, secs: 2, when: at(0, 10, 1) }];
  assert.doesNotMatch(desktopPage(hist, {}), /dl-totals|average/);
});

// Lost Odyssey downloading, Odyssey waiting its turn, Mine held back for the build before it.
const MOVING = { lostodyssey: { id: 'lostodyssey', phase: 'download', done: 50, total: 100 }, odyssey: { id: 'odyssey', phase: 'queued' }, mine: { id: 'mine', phase: 'queued', held: true } };

test('every download is one Downloading list, with no Up Next', () => {
  const html = desktopPage([], {}, { jobs: MOVING });
  assert.match(html, /<h2>Downloading<span class="dl-n">3<\/span><\/h2>/);
  assert.doesNotMatch(html, /Up Next|dl-hero/);
});

test('the download that is moving comes first, with its line and progress', () => {
  const html = desktopPage([], {}, { jobs: MOVING });
  assert.match(html, /<div class="dl-list"><div class="dl-row dl-moving">.*?<div class="dl-name"><b>Lost Odyssey<\/b><\/div><span class="dl-phase" data-dl-phase="lostodyssey">line of lostodyssey<\/span><div class="prog" data-prog="lostodyssey">/);
});

test('a download waiting its turn is a quiet row that says what it will be, Queued, and a cancel cross', () => {
  const html = desktopPage([], {}, { jobs: MOVING });
  assert.match(html, /<b>Odyssey Recomp<\/b><span class="dl-sub"><span>Update to v2<\/span><\/span><\/div><span class="dl-state">Queued<\/span><button type="button" class="btn sm sq" data-act="cancel" data-id="odyssey" aria-label="Cancel"/);
  assert.doesNotMatch(html, /data-prog="odyssey"/);
});

test('an update held back for a build says it waits for the build before it', () => {
  const html = desktopPage([], {}, { jobs: MOVING });
  assert.match(html, /<b>Mine<\/b><span class="dl-sub"><span>Update to v2 · Waiting for the build before it<\/span>/);
});

// The list's title says what's moving now.
const titleOf = (more) => desktopPage([], {}, more).match(/<h2>([^<]*)<span class="dl-n">/)[1];
const BUILDING = { setupJobs: { odyssey2: { step: 'extras', extras: true } } };

test('the title says Downloading while only downloads move', () => {
  assert.equal(titleOf({ jobs: MOVING }), 'Downloading');
});

test('the title says Building while only a build moves', () => {
  assert.equal(titleOf(BUILDING), 'Building');
});

test('the title says Downloading and building while a download and a build both move', () => {
  assert.equal(titleOf({ ...BUILDING, jobs: { lostodyssey: MOVING.lostodyssey } }), 'Downloading and building');
});

test('a download waiting for the build does not change the title', () => {
  assert.equal(titleOf({ ...BUILDING, jobs: { mine: MOVING.mine } }), 'Building');
});

test('a build waiting behind a moving download does not change the title', () => {
  assert.equal(titleOf({ jobs: { lostodyssey: MOVING.lostodyssey }, buildQ: ['odyssey2'] }), 'Downloading');
});

test('with nothing moving, the title says what waits', () => {
  assert.equal(titleOf({ buildQ: ['odyssey2'] }), 'Building');
});

test('a build right after an update is in the list, moving, with a cross that stops the build', () => {
  const html = desktopPage([], {}, { building: 'odyssey' });
  assert.match(html, /<h2>Building<span class="dl-n">1<\/span><\/h2>/);
  assert.match(html, /<div class="dl-row dl-moving">.*?<span class="dl-phase" data-build-line="odyssey">Building the game · 3%<\/span><div class="prog" data-build-prog="odyssey"><div class="track"><i style="width:3%">/);
  assert.match(html, /data-act="build-cancel" data-id="odyssey"/);
});

test("a build started from its game's page is in the list, moving, with a cross that stops it", () => {
  const html = desktopPage([], {}, { setupJobs: { odyssey: { step: 'extras', extras: true } } });
  assert.match(html, /<div class="dl-row dl-moving">.*?<span class="dl-phase" data-build-line="odyssey">Building the game · 3%<\/span>/);
  assert.match(html, /data-act="build-cancel" data-id="odyssey"/);
});

test("a first Easy Setup build has no pill: it isn't an update", () => {
  const html = desktopPage([], { odyssey: { tag: 'v3' } }, { setupJobs: { odyssey: { step: 'extras', extras: true } } });
  assert.match(html, /<div class="dl-name"><b>Odyssey Recomp<\/b><\/div>/);
});

test("An update's build has the pill of the version it builds", () => {
  const html = desktopPage([], { odyssey: { tag: 'v3' } }, { setupJobs: { odyssey: { step: 'extras', extras: true } }, due: ['odyssey'] });
  assert.match(html, /<div class="dl-name"><b>Odyssey Recomp<\/b>\[safe v3\]<\/div>/);
});

test('a game queued to build whose build already runs shows once, building', () => {
  const html = desktopPage([], {}, { buildQ: ['odyssey'], setupJobs: { odyssey: { step: 'extras', extras: true } } });
  assert.equal(html.match(/data-act="build-cancel" data-id="odyssey"/g).length, 1);
  assert.doesNotMatch(html, /Waiting to build/);
});

// The builds running now, with the real helper.
function buildsNowOf(more) {
  const c = vm.createContext({ S: { jobs: {}, building: null, setupJobs: {}, ...more } });
  vm.runInContext(topFn('buildsNow'), c);
  // Copied into this realm's array, so deepEqual compares the items, not the Array types.
  return [...vm.runInContext('buildsNow()', c)];
}

test('the builds running now count each game once: after an update, or from its page', () => {
  assert.deepEqual(buildsNowOf({ building: 'a', setupJobs: { a: { extras: true }, b: { extras: true } } }), ['a', 'b']);
});

test("a game still downloading isn't counted as building", () => {
  assert.deepEqual(buildsNowOf({ jobs: { a: {} }, setupJobs: { a: { extras: true } } }), []);
});

// A build row's line, with the real helpers.
function buildLineOf(ev) {
  const c = vm.createContext({ ...helpers, S: { setupJobs: { g: ev } } });
  vm.runInContext(topFn('buildPct') + topFn('setupProg') + topFn('setupLine') + topFn('buildLine'), c);
  return vm.runInContext("buildLine('g')", c);
}

test('a build that has just started says Building the game, with no percentage', () => {
  assert.equal(buildLineOf({ step: 'read', whole: 0, extras: true }), 'Building the game');
});

test('an update held back for a build says so everywhere, a queued download names the download', () => {
  const label = vm.runInNewContext(`${topFn('progLabel')} progLabel`, { t: (s) => s });
  assert.equal(label({ phase: 'queued', held: true })[0], 'Waiting for the build before it');
  assert.equal(label({ phase: 'queued' })[0], 'Waiting for the download before it');
});

test('a setup with no build step is not on Downloads', () => {
  assert.deepEqual(buildsNowOf({ setupJobs: { a: { step: 'verify', extras: false } } }), []);
});

test('a build after an update counts before its first step comes in', () => {
  assert.deepEqual(buildsNowOf({ building: 'a' }), ['a']);
});

test('a build says how far the whole of it is', () => {
  assert.equal(buildLineOf({ step: 'extras', pct: 0.42, whole: 66, extras: true }), 'Building the game · 66%');
});

test('the build comes after the downloads that are moving and before the ones waiting', () => {
  const html = desktopPage([], {}, { jobs: MOVING, building: 'odyssey2' });
  const order = [...html.matchAll(/data-act="(?:cancel|build-cancel)" data-id="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['lostodyssey', 'odyssey2', 'odyssey', 'mine']);
});

test('a game queued to build says it waits to build', () => {
  const html = desktopPage([], {}, { buildQ: ['lostodyssey'] });
  assert.match(html, /<b>Lost Odyssey<\/b><span class="dl-sub"><span>Waiting to build<\/span>/);
});

test('the build running now has an Open button just before its cross', () => {
  const html = desktopPage([], {}, BUILDING);
  assert.match(html, /<button type="button" class="btn sm sq" data-act="build-open" data-id="odyssey2" aria-label="Open" title="Open"><svg[^]*?<\/svg><\/button><button type="button" class="btn sm sq" data-act="build-cancel" data-id="odyssey2"/);
});

test("a build after an update that hasn't sent its first step has no Open button yet", () => {
  const html = desktopPage([], {}, { building: 'odyssey' });
  assert.match(html, /data-act="build-cancel" data-id="odyssey"/);
  assert.doesNotMatch(html, /build-open/);
});

test('a game waiting to build has no Open button', () => {
  const html = desktopPage([], {}, { buildQ: ['lostodyssey'] });
  assert.doesNotMatch(html, /build-open/);
});

test('a download has no Open button', () => {
  assert.doesNotMatch(desktopPage([], {}, { jobs: MOVING }), /build-open/);
});

// The click on a build's Open, with the real action and stand-ins for the page and the window.
function openClick(setupJobs) {
  const calls = [];
  const c = vm.createContext({ S: { setupJobs }, go: (view, id) => calls.push(`go ${view} ${id}`), setupModal: (id) => calls.push(`window ${id}`) });
  const line = app.match(/^ {4}case 'build-open': .*$/m)[0].replace(/^ *case 'build-open': /, '');
  vm.runInContext(`(function (id) { ${line} })('odyssey')`, c);
  return calls;
}

test("Open on a running build goes to the game's page and opens the build's window", () => {
  assert.deepEqual(openClick({ odyssey: { step: 'extras', extras: true } }), ['go game odyssey', 'window odyssey']);
});

test("Open on a build that ended before the click only goes to the game's page", () => {
  assert.deepEqual(openClick({}), ['go game odyssey']);
});

test('Pause all shows while something can be paused', () => {
  assert.match(desktopPage([], {}, { jobs: MOVING }), /data-act="dl-pause-all">Pause all</);
});

test('no Pause all when only updates held for a build are waiting', () => {
  const html = desktopPage([], {}, { jobs: { mine: MOVING.mine } });
  assert.doesNotMatch(html, /dl-pause-all/);
});

// The moving download's one line, with the real helpers it uses.
function lineContext(jobs, library = {}, updates = {}) {
  const c = vm.createContext({ ...helpers, S: { jobs, library, updates }, fmtB: String, pct: () => 0 });
  vm.runInContext('const DLSPD = { g: [10] };' + topConst('took') + topFn('unpackStep') + topFn('progLabel') + topFn('dlPhase') + topFn('withNewVer') + topFn('dlTarget') + topFn('dlLine'), c);
  return c;
}

test("the moving download's line has the version, sizes, speed and time left", () => {
  const c = lineContext({ g: { phase: 'download', done: 0, total: 100, speed: 1 } }, { g: { tag: 'v1' } }, { g: 'v2' });
  assert.equal(c.dlLine('g'), 'Update to <span class="gs-new">v2</span> · 0 of 100 · 10/s · 10 sec left');
});

test('a first install says Install on its line', () => {
  const c = lineContext({ g: { phase: 'download', done: 0, total: 100, speed: 1 } });
  assert.match(c.dlLine('g'), /^Install · /);
});

test('before its bytes come, the line says what the download is doing', () => {
  const c = lineContext({ g: { phase: 'unpack', done: 0, total: 0 } });
  assert.equal(c.dlLine('g'), 'Install · Unpacking');
});

test('after the bytes, the line names the step the files are at', () => {
  const c = lineContext({ g: { phase: 'unpack', step: 'swap', done: 0, total: 0 } });
  assert.equal(c.dlLine('g'), 'Install · Swapping in the new files');
});

test('an Updates ready row shows the version it goes to in the update blue', () => {
  const html = desktopPage([], { lostodyssey: { tag: 'v1.1.0' } }, { updates: { lostodyssey: 'v1.2.0' } });
  assert.match(html, /<span>v1\.1\.0 → <span class="gs-new">v1\.2\.0<\/span><\/span>/);
});

test("a moving update shows the store's pill for the version it's getting, beside its name", () => {
  const html = desktopPage([], { lostodyssey: { tag: 'v1' } }, { jobs: { lostodyssey: MOVING.lostodyssey }, updates: { lostodyssey: 'v2' } });
  assert.match(html, /<div class="dl-name"><b>Lost Odyssey<\/b>\[safe v2\]<\/div>/);
});

test("a queued update shows the store's pill after what it will be", () => {
  const html = desktopPage([], { odyssey: { tag: 'v1' } }, { jobs: { odyssey: MOVING.odyssey }, updates: { odyssey: 'v3' } });
  assert.match(html, /<span>Update to v2<\/span>\[safe v3\]<\/span>/);
});

test("a build shows the store's pill for the version it just downloaded", () => {
  const html = desktopPage([], { odyssey: { tag: 'v3' } }, { building: 'odyssey' });
  assert.match(html, /<div class="dl-name"><b>Odyssey Recomp<\/b>\[safe v3\]<\/div>/);
});

test('a first install has no pill while it downloads: its version is not known yet', () => {
  const html = desktopPage([], {}, { jobs: { lostodyssey: MOVING.lostodyssey } });
  assert.match(html, /<div class="dl-name"><b>Lost Odyssey<\/b><\/div>/);
});

const BUILT_HIST = [{ id: 'lostodyssey', tag: 'v1.2.0', from: 'v1.1.0', update: true, when: at(0, 10, 1) }];

test('an update whose build finished says Built in Recent, explained on hover', () => {
  const html = desktopPage(BUILT_HIST, {}, { settings: { ui: { built_after: { lostodyssey: 'v1.2.0' } } } });
  assert.match(html, /<span class="scan-pill built" title="Built again after this update, so it's ready to play\.">.*?Built<\/span>/);
});

test('no Built pill when the build was for another version', () => {
  const html = desktopPage(BUILT_HIST, {}, { settings: { ui: { built_after: { lostodyssey: 'v1.1.0' } } } });
  assert.doesNotMatch(html, /scan-pill built/);
});

test('no Built pill on a game that never built after an update', () => {
  assert.doesNotMatch(desktopPage(BUILT_HIST, {}), /scan-pill built/);
});

test('the Downloads header has Check for Updates, with when the games were last looked at', () => {
  const html = desktopPage([], {}, { updLookedAt: Date.now() - 3 * 60e3 });
  assert.match(html, /<div class="head">.*<div class="dl-checkall"><button type="button" class="btn sm" data-act="check-all">.*<span class="w">Check for Updates<\/span>.*<\/button><small>Checked 3 min ago<\/small><\/div><\/div>/s);
});

test('a build waiting for the one before it says so on Downloads', () => {
  assert.equal(buildLineOf({ step: 'queued', extras: true }), 'Waiting for the build before it');
});
