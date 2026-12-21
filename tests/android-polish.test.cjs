const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const phone = read('ui/phone.js'), css = read('ui/phone.css');
const screen = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ScreenPlugin.kt');

test('Phone Big Picture: a shade sits under the top bar, so what scrolls up never runs into it', () => {
  assert.match(phone, /<div class="ph-bpshade" data-key="shade"><\/div><div class="ph-bptop"/);
  assert.match(css, /\.ph-bpshade\{position:absolute;left:0;right:0;top:0;/);
  assert.match(phone, /el\.bp\.classList\.toggle\('sct', n\.scrollTop > 6\)/);
});

test('Phone Big Picture: a page pulled past its end stretches its content, not its box (no dark strip)', () => {
  assert.match(phone, /if \(inner\(n\)\) n\.style\.setProperty\('--band'/);
  assert.match(css, /\.ph-bpscroll\[style\*="--band"\]>\*\{translate:0 var\(--band\)\}/);
});

test('Phone Big Picture draws under the camera hole and keeps its words clear of it', () => {
  assert.match(phone, /const insets = bp \? \{ top: 0, right: edges\.right, bottom: 0, left: edges\.left \} : edges;/);
});

test('Phone Big Picture: pages change with a fade of a still copy, never by blurring the art', () => {
  for (const f of ['bpTab', 'bpGame', 'bpMenu']) {
    const body = phone.slice(phone.indexOf(`function ${f}(`), phone.indexOf('\n  }\n', phone.indexOf(`function ${f}(`)));
    assert.match(body, /bpTurn\(/, f);
  }
  assert.ok(!/\.ph-bp\.dim \.ph-bpbg\{[^}]*filter:blur/.test(css));
  assert.match(css, /\.ph-bpghost,\.ph-bpghost \*\{animation:none !important;transition:none !important\}/);
});

test('Vibration has its own feel for moving, opening, going back, switches and the end of a row', () => {
  for (const k of ['tick', 'tab', 'open', 'back', 'on', 'off', 'ok', 'bump']) assert.match(screen, new RegExp(`"${k}" -> `));
  assert.match(phone, /if \(!best\) return buzz\('bump'\);/);
  assert.match(phone, /buzz\('tick'\);\n    bpFocus\(best\);/);
});

const tv = fs.readFileSync(path.join(__dirname, '..', 'ui', 'tv.js'), 'utf8');

test('Full Big Picture on a phone: the stage is zoomed, not scaled, so it is drawn at the screen\'s pixels', () => {
  assert.match(tv, /const zoomed = \(\) => android\(\) && engine >= 128;/);
  assert.match(tv, /if \(zoomed\(\)\) \{[\s\S]*?st\.style\.zoom = String\(k\);/);
});

test('Full Big Picture on a phone patches the page in place when something changes, so covers never blink', () => {
  assert.match(tv, /const patch = keep && old && mobile\(\) && !old\.classList\.contains\('leaving'\);/);
  assert.match(tv, /if \(patch\) \{\n\s+\/\/[^\n]*\n\s+for \(const k of keepers\) k\.remove\(\);\n\s+morph\(old, html\);/);
});

test('Full Big Picture on a phone opens a game with a fade, not the camera flying through the page', () => {
  // The cover alone lifts (flyLight, tests/android-tv-open.test.cjs); the page is never blown up.
  assert.match(tv, /if \(calm\(\) \|\| mobile\(\) \|\| cpuDraw\(\) \|\| !old \|\| !r\.width\) return go\('game', id\);/);
  assert.match(tv, /fresh\.animate\(\[\{ opacity: 0 \}, \{ opacity: 1 \}\], \{ duration: 200/);
});

test('Out of Full Big Picture on a phone, a controller brings the phone\'s own Big Picture back', () => {
  const app = read('ui/app.js');
  assert.match(tv, /if \(\(S\.settings\.ui \|\| \{\}\)\.bp_style === 'full' && droidPhoneSized\(\)\) saveUi\(\{ bp_style: null \}, true\)/);
  assert.match(app, /^function droidPhoneSized\(\) \{/m);
});

test('Phone covers: a console band the site marks to push sits above the art, not over its top', () => {
  assert.match(phone, /<span class="ph-cover \$\{cls\}\$\{coverLabelPush\(a\)\}"/);
  assert.match(css, /\.ph-cover\.cvl-push>img:not\(\.cvl\)\{top:calc\(var\(--cvl-h\) \* 100%\)/);
  assert.match(css, /\.ph-jump img\.bg\{[^}]*object-position:50% 28%\}/);
});

test('Catalog has a Sort button in the phone layout and in its Big Picture mode, kept for next time', () => {
  for (const k of ['popular', 'new', 'updated', 'played', 'az']) assert.match(phone, new RegExp(`\\['${k}', N_\\('`));
  assert.match(phone, /sort: \(\) => \(SORTS\.some\(\(\[k\]\) => k === ui\(\)\.phone_sort\) \? ui\(\)\.phone_sort : 'popular'\)/);
  assert.match(phone, /const az = sortList\(all\);/);
  assert.match(phone, /secHead\(t\('All Games'\), sortBtn\)/);
  assert.match(phone, /case 'sort-pick': await save\('phone_sort', b\.dataset\.k\);/);
  assert.match(phone, /let list = sortList\(pool\(\)\);/);
  assert.match(phone, /data-bp="sort" data-key="sort"/);
});

test('Phone Big Picture with a controller: a list never skips a row, and up stays on the page before the bar', () => {
  assert.match(phone, /function bpNext\(list, cur, r, dir\) \{/);
  assert.match(phone, /if \(across > 1 && \(gap < near - 16 \|\| \(Math\.abs\(gap - near\) <= 16 && across > wide\)\)\) \{ near = gap; wide = across; lined = b; \}/);
  assert.match(phone, /return lined && near <= bestGap \+ 24 \? lined : best;/);
  assert.match(phone, /let best = dir === 'up' && !bar\(cur\) \? bpNext\(all\.filter\(\(b\) => !bar\(b\)\), cur, r, dir\) : null;/);
});

test('Full Big Picture on a phone: Smaller, Medium and Larger are steps around Auto, and Home fits a short screen', () => {
  assert.match(tv, /const PHONE_SIZES = \{ small: \[1840, 1035\], medium: PHONE, large: \[1480, 832\] \};/);
  // A Steam Deck's screen draws the same way (tv-deck-size.test.cjs).
  // An iPhone the same (mobile: a phone or tablet of either kind).
  assert.match(tv, /const shortSide = ios\(\) \? Math\.min\(screen\.width, screen\.height\) : Math\.min\(innerWidth, innerHeight\);\n\s+if \(\(mobile\(\) && shortSide < 600\) \|\| smallScreen\(\)\) return PHONE_SIZES\[k\] \|\| PHONE;/);
  assert.match(tv, /st\.classList\.toggle\('short', H < 1080\);/);
  const tvcss = read('ui/tv.css');
  assert.match(tvcss, /\.tv-home1 \.tv-hero>\*\{flex-shrink:0\}/);
  assert.match(tvcss, /\.tv-stage\.short \.tv-h1\{font-size:64px\}/);
});

test('Phone Big Picture has Cover Flow in the Library, shared with the full Big Picture mode\'s Library View', () => {
  assert.match(phone, /const flowOn = \(\) => ui\(\)\.tv_view === 'flow';/);
  assert.match(phone, /if \(flow && list\.length\) return bpFlowHTML\(list, head\);/);
  assert.match(phone, /case 'flow': if \(performance\.now\(\) - \(bp\.swiped \|\| 0\) < 350\) return; return d\.id === bp\.flow \? bpGame\(d\.id\) : bpFlowGo\(Number\(d\.i\)\);/);
  assert.match(phone, /if \(cur && cur\.classList\.contains\('ph-fc'\) && !P\.sheet\) \{ bpFlowGo\(/);
  assert.match(phone, /box\.addEventListener\('pointerdown', bpFlowDown, \{ passive: true \}\);/);
  assert.match(phone, /data-bp="libview" data-key="s-lv"/);
  // The covers move frame by frame (flowTick, the Cover Flow Motion setting), not by a transition.
  assert.match(css, /\.ph-fc\{position:absolute;inset:0;[^}]*will-change:transform/);
});

test('A controller in the phone layout: a prompt to switch views, or the phone view with a highlight', () => {
  assert.match(phone, /padMode: \(\) => \(ui\(\)\.pad_tv === true \? 'bp' : ui\(\)\.pad_tv === false \? 'phone' : 'ask'\),/);
  assert.match(phone, /if \(want === 'ask'\) \{ padAsk\(\); return true; \}/);
  assert.match(phone, /data-act="pad-bp">[^`]*Switch to Controller View/);
  assert.match(phone, /data-act="pad-phone"[^`]*Keep Phone View/);
  assert.match(phone, /if \(P\.padKeep\) await save\('pad_tv', k === 'bp'\);/);
  // The highlight scrolls only the rows and page around it, never the pages side by side.
  assert.match(phone, /function padShow\(b\) \{/);
  assert.ok(!/ph-padon[^\n]*scrollIntoView/.test(phone));
  assert.match(css, /#phone\.ph-padnav \.ph-padon\{outline:3px solid var\(--acc\)/);
  assert.match(phone, /window\.phonePad = phonePad;/);
});

test('Start-up: the wall of covers shows once its covers have decoded, and is plain to see', () => {
  assert.match(phone, /Promise\.race\(\[Promise\.all\(first\), wait\(350\)\]\)\.then\(\(\) => requestAnimationFrame\(\(\) => w\.classList\.add\('on'\)\)\);/);
  // Dimmed by the veil (as at 52%), never by opacity on the moving wall itself, and shown by fading the veil's cover.
  assert.match(css, /\.ph-boot \.veil\{[^}]*\) rgba\(11,18,32,\.48\)\}/);
  assert.match(css, /\.ph-wall\.on~\.veil::before\{opacity:0\}/);
  assert.doesNotMatch(css, /\.ph-wall(\.on)?\{[^}]*opacity/);
});

test('Phone Big Picture has a Saves section: copies to restore, back up now, and cloud saves', () => {
  assert.match(phone, /\['saves', N_\('Saves'\)\]/);
  assert.match(phone, /else if \(k === 'saves'\) body = bpSaves\(\);/);
  assert.match(phone, /function bpSaves\(\) \{/);
  assert.match(phone, /\.replace\(`data-open="\$\{esc\(x\.id\)\}"`, `data-act="copies" data-id="\$\{esc\(x\.id\)\}"`\)/);
  assert.match(phone, /data-act="backup" data-id="\$\{esc\(x\.id\)\}" data-key="svb:/);
});

test('Which games are installed is asked off the screen\'s thread, once, so the start-up wall keeps moving', () => {
  const apk = read('src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/ApkPlugin.kt');
  const body = apk.slice(apk.indexOf('fun installed(invoke: Invoke)'), apk.indexOf('private fun offScreen'));
  assert.match(body, /offScreen\(invoke\) \{/);
  assert.match(body, /pm\.getInstalledPackages\(0\)\.map \{ it\.packageName \}\.filter \{ it in want \}/);
  assert.match(apk, /private fun offScreen\(invoke: Invoke, work: \(\) -> Unit\) \{\r?\n    Thread \{/);
  const rd = apk.slice(apk.indexOf('fun read(invoke: Invoke)'), apk.indexOf('fun installed(invoke: Invoke)'));
  assert.match(rd, /offScreen\(invoke\) \{/);
});

test('Start-up: Home is there whole when the wall fades, its first screen\'s pictures in, no sections rising one by one', () => {
  const end = phone.slice(phone.indexOf('function endBoot()'), phone.indexOf('function firstScreen('));
  assert.match(end, /Promise\.race\(\[Promise\.all\(pics\.map\(pictureIn\)\), wait\(1200\)\]\)/);
  assert.match(end, /fresh\(P\.tab\);/);
  assert.ok(!/classList\.add\('enter'\)/.test(end));
  assert.match(phone, /function pictureIn\(i\) \{\n    i\.loading = 'eager';/);
});
