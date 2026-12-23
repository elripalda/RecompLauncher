// node perf.cjs <repo with ui/ and tools/> <bp|full> <out> <udid> <name> [variant,variant]
// Runs the launcher's page in Perf.app on a simulator, moves around Big Picture and says what it cost:
// processor time per process, frames, and memory at the start, after many page changes and after leaving.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync, spawn, spawnSync } = require('child_process');
const [repo, mode, out, udid, tag, only] = process.argv.slice(2);
const S = require(path.resolve(repo, 'tools/ios-sim/steps.cjs'));
const VARIANTS = require('./variants.cjs');
const PORT = 8766;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const log = (s) => { console.log(s); fs.appendFileSync(path.join(out, `${tag}-${mode}.txt`), s + '\n'); };
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

// The page asks for something to run (/rig/next, held open until there is some) and posts the answer.
let ask = null, waiting = null, n = 0; const answers = new Map();
http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/rig/next') { if (waiting) waiting.end('null'); r.writeHead(200, { 'content-type': 'application/json' }); if (ask) { r.end(JSON.stringify(ask)); ask = null; } else waiting = r; return; }
  if (u === '/rig/done') { let b = ''; q.on('data', (c) => { b += c; }); q.on('end', () => { r.end('ok'); const a = JSON.parse(b); const f = answers.get(a.n); answers.delete(a.n); if (f) f(a); }); return; }
  const f = u.startsWith('/rig/') ? path.join(__dirname, u.slice(5)) : path.join(repo, 'ui', u === '/' ? 'index.html' : u);
  fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(b); });
}).listen(PORT, '127.0.0.1');
function page(code, args = {}, ms = 60000) {
  return new Promise((ok, no) => {
    const id = ++n, t = setTimeout(() => { answers.delete(id); no(new Error('no answer in ' + ms + ' ms')); }, ms);
    answers.set(id, (a) => { clearTimeout(t); a.error ? no(new Error(a.error)) : ok(a.value); });
    const m = { n: id, code: S.page(code), args };
    if (waiting) { waiting.end(JSON.stringify(m)); waiting = null; } else ask = m;
  });
}
const DRIVER = `;(() => { const Fn = Object.getPrototypeOf(async () => {}).constructor;
  const go = async () => { for (;;) { let c = null; try { c = await (await fetch('/rig/next')).json(); } catch (e) { await new Promise((ok) => setTimeout(ok, 500)); continue; } if (!c) continue;
    let a = { n: c.n }; try { const v = await new Fn('args', c.code)(c.args); a.value = v === undefined ? null : v; } catch (e) { a.error = String(e && e.message || e); }
    await fetch('/rig/done', { method: 'POST', body: JSON.stringify(a) }); } };
  addEventListener('load', () => go());
  window.__frames = { on: false, t: [] }; const F = window.__frames; let last = 0; const tick = (t) => { if (!F.on) { last = 0; return; } if (last) F.t.push(Math.round((t - last) * 10) / 10); last = t; requestAnimationFrame(tick); };
  window.__watch = () => { F.on = true; F.t = []; requestAnimationFrame(tick); }; window.__watched = () => { F.on = false; const g = F.t.slice().sort((a, b) => a - b); return { frames: g.length, worst: g.slice(-5).reverse(), late: g.filter((x) => x > 34).length, lost: Math.round(g.reduce((a, x) => a + Math.max(0, x - 17), 0)) }; };
})();`;

const ps = () => execFileSync('ps', ['-axo', 'pid=,ppid=,time=,rss=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: +m[1], time: m[3].split(':').reduce((a, x) => a * 60 + parseFloat(x), 0), rss: +m[4], cmd: m[5] }));
const PROC = [['web', /com\.apple\.WebKit\.WebContent/], ['gpu', /com\.apple\.WebKit\.GPU/], ['app', /Perf\.app\/Perf/], ['screen', /\/backboardd/]];
function procs() { const all = ps(), got = {}; for (const [k, re] of PROC) { const l = all.filter((p) => re.test(p.cmd) && !/node|simctl/.test(p.cmd)).sort((a, b) => b.pid - a.pid); if (l.length) got[k] = k === 'web' ? l.sort((a, b) => b.rss - a.rss)[0] : l[0]; } return got; }
const cost = (a, b, secs) => Object.keys(b).map((k) => `${k} ${((b[k].time - (a[k] ? a[k].time : 0)) * 1000 / secs).toFixed(0)}`).join('  ');
function memory(p) {
  const all = {};
  for (const k of ['web', 'gpu', 'app', 'screen']) { if (!p[k]) continue; const r = spawnSync('sudo', ['footprint', String(p[k].pid)], { encoding: 'utf8', timeout: 30000 }); const t = (r.stdout || '') + (r.stderr || ''); const m = /[Ff]ootprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(t); all[k] = m ? Math.round(+m[1] * ({ KB: 1 / 1024, MB: 1, GB: 1024 })[m[2]]) : t.slice(0, 80); if (k !== 'screen') all[k + 'Top'] = t.split('\n').filter((l) => /^\s*[\d.]+ (MB|GB)/.test(l)).slice(0, 9).map((l) => l.trim().replace(/\s+/g, ' ')).join(' | '); }
  return all;
}
// What the web process holds, by size: a picture's and a layer's show in how big each piece is.
function pieces(p) {
  if (!p.web) return '';
  const t = spawnSync('sudo', ['vmmap', '--wide', String(p.web.pid)], { encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 27 }).stdout || '', by = {};
  for (const l of t.split('\n')) { const m = /^(\S.*?)\s+[0-9a-f]+-[0-9a-f]+\s+\[\s*([\d.]+)([KMG])\s+([\d.]+)([KMG])/.exec(l); if (!m) continue; const kb = m[2] * { K: 1, M: 1024, G: 1048576 }[m[3]], res = m[4] * { K: 1, M: 1024, G: 1048576 }[m[5]]; if (kb < 200 || !res || !/ALLOCATE|IOSurface|IOAccel|CoreAnim|CG|Image|shared/i.test(m[1])) continue; const k = `${m[1].trim()} ${Math.round(kb)}K`; (by[k] = by[k] || { n: 0, kb: 0 }).n++; by[k].kb += res; }
  return Object.entries(by).sort((a, b) => b[1].kb - a[1].kb).slice(0, 16).map(([k, v]) => `${v.n}x ${k} = ${Math.round(v.kb / 1024)} MB`).join(' | ');
}
const memLine = (m) => `web ${m.web} MB  gpu ${m.gpu} MB  app ${m.app} MB  screen ${m.screen} MB`;
const g = (id, name) => { const now = Date.now() / 1000; return { id, name, repo: 'x/y', tag: 'v1', version: '1', path: '/x', inside: true, installed_at: now - 9e4, updated_at: now - 9e4, played_secs: 5400, last_played: now - 500, size: 35e6 }; };
const lib = { techmino: g('techmino', 'Techmino'), dusklight: g('dusklight', 'Dusklight'), gen1recomp: g('gen1recomp', 'G1R Deluxe'), devilutionx: g('devilutionx', 'DevilutionX'), vcmi: g('vcmi', 'VCMI') };

const KEY = 'const key = (k) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));';
// What's done over and over, one kind at a time. [name, times, code]
const MOVES = {
  bp: [
    ['along Home\'s row', 12, KEY + 'for (let i = 0; i < args.n; i++) { key(i % 12 < 6 ? "ArrowRight" : "ArrowLeft"); await sleep(420); }'],
    ['open a game, go back', 10, KEY + 'for (let i = 0; i < args.n; i++) { document.querySelector(\'.ph-bpshelf .f\').click(); await sleep(900); if (!document.querySelector(".ph-bpscroll.game")) throw new Error("no game page"); key("Escape"); await sleep(900); }'],
    ['Home to Library and back', 10, KEY + 'for (let i = 0; i < args.n; i++) { key("e"); await sleep(800); key("q"); await sleep(800); }'],
    ['down Home and up', 4, KEY + 'for (let i = 0; i < args.n; i++) { for (let j = 0; j < 4; j++) { key("ArrowDown"); await sleep(380); } for (let j = 0; j < 4; j++) { key("ArrowUp"); await sleep(380); } }'],
  ],
  full: [
    ['along Home\'s row', 12, KEY + 'for (let i = 0; i < args.n; i++) { key(i % 12 < 6 ? "ArrowRight" : "ArrowLeft"); await sleep(420); }'],
    ['open a game, go back', 10, 'const ids = Object.keys(S.library); await tvSection("library"); await sleep(900); for (let i = 0; i < args.n; i++) { await gameOpen(ids[i % ids.length]); await sleep(900); tvBack(); await sleep(900); await until(() => tvAt().view === "library" && !!tvFind(".tv-tab"), 8000, "the Library to be back"); }'],
    ['Home to Library and back', 10, 'for (let i = 0; i < args.n; i++) { await tvSection("home"); await sleep(800); await tvSection("library"); await sleep(800); }'],
    ['Catalog: 14 rows down, a game, back', 3, KEY + 'for (let i = 0; i < args.n; i++) { await tvSection("discover"); await sleep(900); for (let j = 0; j < 14; j++) { key("ArrowDown"); await sleep(140); } await sleep(500); key("Enter"); await sleep(1100); tvBack(); await sleep(1100); await tvSection("home"); await sleep(800); }'],
  ],
};

async function one(name, v) {
  log(`\n======== ${mode} / ${name}`);
  const boot = path.join(os.tmpdir(), 'boot.js');
  const set = (k, x) => `localStorage.setItem('${k}', ${JSON.stringify(JSON.stringify(x))});`;
  fs.writeFileSync(boot, `try { ${set('rig-lib', lib)} ${set('rig-ui', mode === 'full' ? { bp_style: 'full' } : {})} ${set('rig-opt', { games: { certificate: true, until: 1829000000 } })} } catch (e) {}\n` + fs.readFileSync(path.join(__dirname, 'fake.js'), 'utf8') + DRIVER + (v.js || '') + (v.css ? `;addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(v.css)}; document.head.appendChild(s); });` : ''));
  ask = null; if (waiting) { try { waiting.end('null'); } catch (e) {} waiting = null; }
  spawnSync('xcrun', ['simctl', 'terminate', udid, 'test.perf'], { timeout: 30000 });
  await sleep(1500);
  const r = spawnSync('xcrun', ['simctl', 'launch', udid, 'test.perf'], { encoding: 'utf8', timeout: 90000, env: { ...process.env, SIMCTL_CHILD_BOOT: boot } });
  if (r.status !== 0) return log('did not start: ' + (r.stderr || r.error));
  await page('return await until(() => typeof S === "object" && S && S.cat && window.phoneOn && window.phoneOn(), 60000, "the launcher");', {}, 100000);
  await sleep(6000);
  let m = memory(procs()); log(`memory, phone Home:      ${memLine(m)}`);
  await page(S.STEPS[mode === 'full' ? 'full-bp-home' : 'big-picture'], {}, 60000).catch((e) => log('  opening: ' + e.message));
  await sleep(5000);
  log('size ' + JSON.stringify(await page('return { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, scale: visualViewport.scale, nodes: document.getElementsByTagName("*").length };')));
  if (v.filmCat) {
    await page('await tvSection("discover"); await sleep(4000);', {}, 60000);
    const go = 'const ids = [...document.querySelectorAll(".tv-stage:not(.leaving) [data-go-game]")].map((x) => x.dataset.goGame).filter((x, i, l) => x && l.indexOf(x) === i); const id = ids[args.i]; const t0 = performance.now(), at = []; let on = true; const tick = () => { at.push(Math.round(performance.now() - t0)); if (on) requestAnimationFrame(tick); }; requestAnimationFrame(tick); const anims = []; const ask = (what) => webkit.messageHandlers.layers.postMessage(what); window.__layers = (x) => anims.push(x.asked + ": " + (x.anims || []).join(", ")); tvTap("[data-go-game=\'" + CSS.escape(id) + "\']", "cover"); ask("right after the click"); requestAnimationFrame(() => requestAnimationFrame(() => ask("two frames later"))); await sleep(2500); on = false; const from = at.filter((x) => x < 2200); await sleep(200); const r = { id, view: tvAt().view, frames: from.map((x, i) => x - (from[i - 1] || 0)).join(" "), anims }; tvBack(); await sleep(2500); return r;';
    const file = path.join(out, `${tag}-${mode}.mp4`), rec = spawn('xcrun', ['simctl', 'io', udid, 'recordVideo', '--codec=h264', '--force', file], { stdio: 'ignore' });
    await sleep(3000);
    for (let i = 0; i < 4; i++) {
      if (i === 2) { const p = procs(); for (const k of ['web', 'gpu', 'app']) if (p[k]) spawn('sudo', ['sample', String(p[k].pid), '3', '1', '-mayDie', '-file', path.join(path.resolve(out), `${tag}-${mode}-${k}.sample`)], { stdio: 'ignore' }); await sleep(500); }
      try { const r = await page(go, { i }, 40000); log(`${r.id} (${r.view})\n   frames, ms apart: ${r.frames}\n   ${r.anims.join('\n   ')}`); } catch (e) { log('STOPPED: ' + e.message); }
    }
    rec.kill('SIGINT'); await sleep(4000);
    return;
  }
  const first = memory(procs()); log(`memory, Big Picture:     ${memLine(first)}`);
  for (const k of ['web', 'gpu', 'app']) log(`   ${k}: ${first[k + 'Top']}`);
  if (v.after) { log('after: ' + JSON.stringify(await page(v.after))); await sleep(2500); spawnSync('xcrun', ['simctl', 'io', udid, 'screenshot', '--type=jpeg', path.join(out, `${tag}-${mode}-${name}-home.jpg`)], { timeout: 40000 }); }
  if (mode === 'full') {
    const LAY = 'const lay = () => new Promise((ok) => { window.__layers = ok; webkit.messageHandlers.layers.postMessage(1); setTimeout(() => ok({ mp: -1, top: [] }), 3000); }); const f = (x) => Math.round(x.mp * 10) / 10 + " MP in " + x.layers; ';
    for (const [what, code] of [['Home', ''], ['Library', 'await tvSection("library"); await sleep(1500);'], ['Catalog', 'await tvSection("discover"); await sleep(1500);'], ['game', 'await gameOpen("dusklight"); await sleep(1500);']]) {
      try { const r = await page(LAY + code + 'const x = await lay(); return { sum: f(x), top: x.top };'); log(`layers, ${what}: ${r.sum}\n    ` + r.top.join('\n    ')); } catch (e) { log('layers: ' + e.message); }
    }
    // While a page changes: how much is held, and painted, every tenth of a second.
    for (const [what, code] of [['open a game', 'gameOpen("gen1recomp");'], ['back', 'tvBack();'], ['Home', 'tvSection("home");']]) {
      try { const r = await page(LAY + 'await tvSection("library"); await sleep(1500); ' + (what === 'back' ? 'await gameOpen("gen1recomp"); await sleep(1500); ' : '') + 'await lay(); const t0 = performance.now(), out = []; ' + code + ' while (performance.now() - t0 < 1500) { const x = await lay(); out.push(Math.round(performance.now() - t0) + "ms " + Math.round(x.mp) + "/+" + Math.round(x.fresh * 10) / 10); await sleep(60); } return out;'); log(`painting, ${what} (held / painted, MP): ` + r.join('  ')); } catch (e) { log('painting: ' + e.message); }
    }
    await page('await tvSection("home"); await sleep(1500);').catch(() => {});
  }
  let a = procs(); await sleep(6000); let b = procs(); log(`idle, ms a second:       ${cost(a, b, 6)}`);
  for (const [what, times, code] of MOVES[mode]) {
    await page('window.__watch();'); a = procs(); const t = Date.now();
    let trouble = '';
    if (v.sample && /open a game/.test(what)) for (const k of ['web', 'app', 'gpu']) if (a[k]) spawn('sudo', ['sample', String(a[k].pid), '5', '-mayDie', '-file', path.join(path.resolve(out), `${tag}-${mode}-${k}.sample`)], { stdio: 'ignore' });
    try { await page(code, { n: times }, 90000); } catch (e) { trouble = '  STOPPED: ' + e.message; }
    b = procs(); const f = await page('return window.__watched();');
    const after = memory(procs());
    log(`${what} x${times}, ms each: ${cost(a, b, times)}   frames ${f.frames} in ${((Date.now() - t) / 1000).toFixed(1)} s, late ${f.late}, lost ${Math.round(f.lost / times)} ms each, worst ${f.worst.join(' ')}  -> web ${after.web} MB${trouble}`);
  }
  if (v.film) { const file = path.join(out, `${tag}-${mode}.mp4`); const rec = spawn('xcrun', ['simctl', 'io', udid, 'recordVideo', '--codec=h264', '--force', file], { stdio: 'ignore' }); await sleep(2500); await page(MOVES[mode][1][2], { n: 2 }).catch(() => {}); await page(MOVES[mode][2][2], { n: 1 }).catch(() => {}); rec.kill('SIGINT'); await sleep(2500); }
  log('pieces: ' + pieces(procs()));
  // Once more round: what stays the same the second time isn't piling up.
  for (const [what, times, code] of v.sample ? [] : MOVES[mode].slice(0, 0)) { try { await page(code, { n: times }, 90000); } catch (e) { log("STOPPED: " + e.message); } const x = memory(procs()); log(`again, ${what}: web ${x.web} MB`); }
  await sleep(3000);
  log('pieces: ' + pieces(procs()));
  log('page: ' + JSON.stringify(await page('const im = [...document.images]; return { nodes: document.getElementsByTagName("*").length, images: im.length, loaded: im.filter((i) => i.naturalWidth).length, different: new Set(im.map((i) => i.currentSrc)).size, mb: Math.round(im.reduce((n, i) => n + i.naturalWidth * i.naturalHeight * 4, 0) / 1048576) };')));
  m = memory(procs()); log(`memory, after the moves: ${memLine(m)}`);
  for (const k of ['web', 'gpu', 'app']) log(`   ${k}: ${m[k + 'Top']}`);
  spawnSync('xcrun', ['simctl', 'io', udid, 'screenshot', '--type=jpeg', path.join(out, `${tag}-${mode}-${name}.jpg`)], { timeout: 40000 });
}
(async () => {
  fs.mkdirSync(out, { recursive: true });
  for (const name of (only || 'as-is').split(',')) { try { await one(name, VARIANTS[name] || {}); } catch (e) { log('STOPPED ' + e.message); } }
  process.exit(0);
})();
