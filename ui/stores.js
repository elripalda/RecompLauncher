// Mod stores from plugins (store API 1). A plugin that adds a mod store (`provides` in its
// plugin.json) has a page the launcher runs out of sight: one hidden frame per store plugin, shared
// by the desktop and Big Picture, made when a Mods page first asks and gone after two idle minutes.
// The Mods pages ask it for lists, a mod's page and updates. The launcher still downloads, unpacks
// and installs, from addresses checked against the plugin's sites, and keeps the records.
'use strict';

// How long each kind of question may take, the page's start included. A page's first question gets
// `first` at least: a store may read its whole list before it can answer anything.
const STORE_LIMITS = { first: 60000, list: 20000, detail: 20000, all: 60000, updates: 60000 };
const STORE_IDLE = 2 * 60 * 1000;
// Update checks ask about this many mods at a time.
const STORE_BATCH = 50;
// A game's update answer is kept this long, for the same mods at the same versions.
const STORE_KEEP_UPDATES = 6 * 3600 * 1000;
// What a store's hidden page may ask the launcher. Nothing that asks the player or opens anything:
// nobody sees that page.
const STORE_PAGE_CALLS = ['ready', 'info', 'net.fetch', 'storage.get', 'storage.all', 'storage.set'];
// The stores the Mods pages know: a game's file names them in mods.stores.
const STORE_NAMES = { gamebanana: 'GameBanana', thunderstore: 'Thunderstore' };
// A mod and the mods it needs, at most, for one Thunderstore install (MAX_PKGS in mods.rs).
const STORE_MAX_PKGS = 100;

const storeFrames = {};
const storeWaits = new Map();
const storeTurns = {};
let storeSn = 0;

// ---------- the plugin behind a store ----------

// The installed plugin that adds `store` (one per store: Installed keeps it to the first by id).
function storeOwner(store) {
  return (S.plugins.plugins || []).find((p) => (p.manifest.stores || []).some((s) => s.store === store)) || null;
}
// Its manifest when it's on, else null.
function storePlugin(store) {
  const p = storeOwner(store);
  if (!p || !p.enabled || S.plugins.all_off) return null;
  return p.manifest;
}
const storeName = (store) => STORE_NAMES[store] || store;

// A failure from a store, with the code its page gave (store API 1) or one of the launcher's own:
// "no-plugin", "time", "plugin-off".
function storeErr(code, e) {
  const more = e || {};
  return Object.assign(new Error('STORE|' + code), { code, status: Number(more.status) || 0, site: typeof more.site === 'string' ? more.site : '' });
}
// What the player reads when a store couldn't answer.
function storeWords(store, e) {
  const name = storeName(store);
  const code = e && e.code;
  if (code === 'no-plugin') return tf('{store} mods come from the {store} plugin.', { store: name });
  if (code === 'gone') return tf('That mod isn\'t on {store} anymore.', { store: name });
  // The launcher's own words (a site the player didn't allow, say) are already the player's.
  const msg = String((e && e.message) || '');
  if (msg && !msg.startsWith('STORE|')) return t(msg.replace(/^[A-Z_]+\|/, ''));
  return tf('{store} couldn\'t answer. Try again in a moment.', { store: name });
}

// ---------- the hidden page ----------

function storeFrameFor(m, entry) {
  const had = storeFrames[m.id];
  if (had && had.version === m.version && had.entry === entry && had.frame.isConnected) return had;
  if (had) dropStoreFrame(m.id);
  const f = document.createElement('iframe');
  f.className = 'plug-frame plug-store';
  f.dataset.id = m.id;
  // No allow-same-origin, as for plugin pages: an empty origin of its own.
  f.setAttribute('sandbox', 'allow-scripts');
  f.setAttribute('referrerpolicy', 'no-referrer');
  f.setAttribute('aria-hidden', 'true');
  f.setAttribute('inert', '');
  f.tabIndex = -1;
  f.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;border:0;opacity:0;pointer-events:none';
  f.src = plugUrl(m.id, entry);
  const one = { frame: f, version: m.version, entry, idle: 0 };
  one.ready = new Promise((ok) => { one.readyOk = ok; });
  storeFrames[m.id] = one;
  document.body.append(f);
  return one;
}

// A store's page goes, and what it was asked fails: its plugin went off or away, or it sat idle.
function dropStoreFrame(id) {
  const one = storeFrames[id];
  if (!one) return;
  delete storeFrames[id];
  clearTimeout(one.idle);
  one.frame.remove();
  for (const [sn, w] of storeWaits) {
    if (w.id !== id) continue;
    storeWaits.delete(sn);
    clearTimeout(w.timer);
    w.no(storeErr('plugin-off'));
  }
}

// Which plugin, at which version, answers for `store` now, or ''.
function storeOnNow(store) {
  const m = storePlugin(store);
  return m ? `${store}:${m.id}@${m.version}` : '';
}
// None until the plugins are first read: a mod update check that ran before that asked no store, so
// the first read counts as a change when a store plugin is on.
let storesOnWas = '';
// After the plugins were read again: the page of a store plugin that's off, gone or updated goes.
// When the store plugins that are on changed, app.js forgets what failed and checks updates again.
function storeSweep() {
  const on = new Map(plugOn().map((p) => [p.manifest.id, p.manifest.version]));
  for (const id of Object.keys(storeFrames)) {
    if (on.get(id) !== storeFrames[id].version) dropStoreFrame(id);
  }
  const now = Object.keys(STORE_NAMES).map(storeOnNow).filter(Boolean).join(' ');
  const changed = now !== storesOnWas;
  storesOnWas = now;
  // The store answers kept for six hours came from the plugins as they were.
  if (changed) Object.keys(storeKept).forEach((k) => delete storeKept[k]);
  if (changed && window.storesChanged) window.storesChanged();
}
window.storeSweep = storeSweep;

function storeIdleLater(id) {
  const one = storeFrames[id];
  if (!one) return;
  clearTimeout(one.idle);
  const busy = [...storeWaits.values()].some((w) => w.id === id);
  if (!busy) one.idle = setTimeout(() => dropStoreFrame(id), STORE_IDLE);
}

// A request from a store's hidden page (plugins.js passes them here). A site the player hasn't
// been asked about fails at once, as ASK_SITE: the Mods page asks where the player can see it.
async function storePageCall(f, m, call, args) {
  // Plain English: only the hidden page's own log ever shows it.
  if (!STORE_PAGE_CALLS.includes(call)) throw new Error('A store\'s page can\'t do that.');
  if (call === 'ready') {
    const one = storeFrames[m.id];
    if (one && one.frame === f) one.readyOk();
    return true;
  }
  if (call === 'net.fetch') return invoke('plugin_fetch', plugFetchArgs(m, args));
  return PLUG_CALLS[call](m, args);
}
window.storePageCall = storePageCall;

// A store's answer, from its page.
addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.rl !== 1 || d.sn == null || d.call) return;
  const w = storeWaits.get(d.sn);
  if (!w) return;
  const one = storeFrames[w.id];
  if (!one || one.frame.contentWindow !== e.source) return;
  storeWaits.delete(d.sn);
  clearTimeout(w.timer);
  if (d.ok) w.ok(d.value);
  else w.no(storeErr(String((d.error || {}).code || ''), d.error));
});

async function storeSend(m, entry, method, args) {
  const one = storeFrameFor(m, entry);
  clearTimeout(one.idle);
  const sn = ++storeSn;
  const limit = STORE_LIMITS[method] || 20000;
  const wait = one.asked ? limit : Math.max(limit, STORE_LIMITS.first);
  one.asked = true;
  const answer = new Promise((ok, no) => {
    const timer = setTimeout(() => { storeWaits.delete(sn); no(storeErr('time')); }, wait);
    storeWaits.set(sn, { ok, no, timer, id: m.id });
  });
  await Promise.race([one.ready, answer.catch(() => {})]);
  if (storeWaits.has(sn) && one.frame.contentWindow) one.frame.contentWindow.postMessage({ rl: 1, sn, method, args }, '*');
  try { return await answer; } finally { storeIdleLater(m.id); }
}

// One question to a store: { m, value } with the plugin that answered and its answer as given
// (clean it with the store* helpers below before showing any of it). One question of each kind per
// store at a time; a newer one waits for the one before. `ask`: the player is waiting on this, so a
// site they weren't asked about is asked about now, and the question goes again on Allow.
// A question that waited its turn goes only to the plugin it was for, still on at that version: one
// turned off or updated meanwhile would get a page the core no longer serves.
function storeStillOn(store, m) {
  const now = storePlugin(store);
  if (!now || now.id !== m.id || now.version !== m.version) throw storeErr('plugin-off');
}
async function storeAsk(store, method, args, ask) {
  for (let tries = 0; tries < 4; tries++) {
    const m = storePlugin(store);
    if (!m) throw storeErr('no-plugin');
    const entry = m.stores.find((s) => s.store === store).entry;
    const key = m.id + ' ' + method;
    const mine = (storeTurns[key] || Promise.resolve()).then(() => storeStillOn(store, m)).then(() => storeSend(m, entry, method, args));
    storeTurns[key] = mine.catch(() => {});
    try {
      return { m, value: await mine };
    } catch (e) {
      e.store = store;
      // Its plugin was updated meanwhile (still on): the question goes to the new version.
      if (e.code === 'plugin-off' && storePlugin(store)) continue;
      if (e.code !== 'site' || !ask || !e.site) throw e;
      const ans = await askSite(m, e.site);
      if (ans === 'no') throw new Error(tf('You didn\'t allow {site}.', { site: e.site }));
      await invoke('plugin_allow_site', { id: m.id, host: e.site, always: ans === 'always' });
    }
  }
  throw storeErr('site');
}

// ---------- answers are cleaned before anything shows ----------

const storeObj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const storeText = (v, max) => (typeof v === 'string' ? Array.from(v).slice(0, max).join('') : '');
const storeNum = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const storeStrings = (v, max) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x) => storeText(x, 200)) : []);
// An id from a store, whole or not at all: a shortened one would be another mod's.
const storeId = (v) => (typeof v === 'string' && v.length <= 300 ? v : '');
const storeIds = (v, max) => (Array.isArray(v) ? v.slice(0, max).map(storeId).filter(Boolean) : []);
// The most rows one list may have. A bigger one fails as too big, rather than lose mods from search.
const STORE_MAX_ROWS = 100000;
// An address from a store: kept only when it's https on one of its plugin's sites.
function storeUrl(m, v) {
  if (typeof v !== 'string' || v.length > 2000) return '';
  let u;
  try { u = new URL(v); } catch (e) { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return '';
  const host = u.hostname.toLowerCase();
  return (m.sites || []).some((s) => plugSiteMatches(s, host)) ? u.href : '';
}

function storeRow(m, v) {
  const r = storeObj(v);
  return {
    id: storeId(r.id), name: storeText(r.name, 200), author: storeText(r.author, 100), desc: storeText(r.desc, 1000),
    image: storeUrl(m, r.image), page: storeUrl(m, r.page), category: storeText(r.category, 100), categories: storeStrings(r.categories, 20),
    version: storeText(r.version, 60), likes: storeNum(r.likes), downloads: storeNum(r.downloads), updated: storeNum(r.updated),
  };
}
function storeRows(m, v) {
  const list = Array.isArray(storeObj(v).mods) ? v.mods : [];
  if (list.length > STORE_MAX_ROWS) throw storeErr('too-big');
  return list.map((r) => storeRow(m, r)).filter((r) => r.id);
}
function storeFile(m, v) {
  const f = storeObj(v);
  const url = storeUrl(m, f.url);
  return {
    id: storeText(f.id, 60), name: storeText(f.name, 200), version: storeText(f.version, 60), size: storeNum(f.size), desc: storeText(f.desc, 500),
    added: storeNum(f.added), downloads: storeNum(f.downloads), ok: f.ok === true && !!url, why: storeText(f.why, 300), url,
  };
}
function storeDetail(m, v) {
  const d = storeObj(v);
  const images = Array.isArray(d.images) ? d.images.slice(0, 8).map((u) => storeUrl(m, u)).filter(Boolean) : [];
  const files = Array.isArray(d.files) ? d.files.slice(0, 100).map((f) => storeFile(m, f)) : [];
  return {
    id: storeId(d.id), name: storeText(d.name, 200), author: storeText(d.author, 100), text: storeText(d.text, 4000), images,
    icon: storeUrl(m, d.icon), page: storeUrl(m, d.page), likes: storeNum(d.likes), downloads: storeNum(d.downloads), files, deps: storeIds(d.deps, 100),
  };
}
// An update answer: { found: { id: { version, file } }, failed: [id] }.
function storeUpdatesOf(v) {
  const found = {};
  for (const [id, u] of Object.entries(storeObj(storeObj(v).found)).slice(0, 5000)) {
    const one = storeObj(u);
    const version = storeText(one.version, 60);
    if (version && storeId(id)) found[id] = { version, file: storeText(one.file, 60) };
  }
  return { found, failed: storeIds(storeObj(v).failed, 5000) };
}

// ---------- what the Mods pages ask ----------

// A game's mods on Thunderstore, whole, as rows for the Mods pages.
async function tsMods(id) {
  const got = await storeAsk('thunderstore', 'all', { game: S.mods[id].community }, true);
  return storeRows(got.m, got.value).map(tsPkg);
}
const tsPkg = (r) => ({ full: r.id, name: r.name, owner: r.author, desc: r.desc, icon: r.image, version: r.version, page: r.page, downloads: r.downloads, rating: r.likes, updated: r.updated, categories: r.categories });

// GameBanana's ids are numbers, and the Mods pages key its mods as gb:<id>.
const gbMod = (r) => ({ id: Number(r.id) || 0, name: r.name, author: r.author, image: r.image, category: r.category, likes: r.likes, updated: r.updated, page: r.page });

// A page of a game's mods on GameBanana: { mods, total }.
async function gbModsPage(id, sort, page, q) {
  const got = await storeAsk('gamebanana', 'list', { game: String(S.mods[id].gamebanana), sort, page, q }, true);
  return { mods: storeRows(got.m, got.value).map(gbMod).filter((x) => x.id), total: storeNum(storeObj(got.value).total) };
}

// A GameBanana mod's page, files and all.
async function gbDetail(id, modId, ask = true) {
  const game = String(((S.mods[id] || {}).gamebanana) || '');
  const got = await storeAsk('gamebanana', 'detail', { game, id: String(modId) }, ask);
  const d = storeDetail(got.m, got.value);
  const files = d.files.map((f) => Object.assign(f, { id: Number(f.id) || 0 })).filter((f) => f.id);
  return Object.assign(d, { id: Number(d.id) || Number(modId), files, plugin: got.m.id });
}

// One of a GameBanana mod's files by its id, from the mod's page as it is now: { d, file }.
async function gbFileOf(id, modId, fileId, ask) {
  const d = await gbDetail(id, modId, ask);
  const file = d.files.find((f) => f.id === fileId);
  if (!file) throw new Error(t('That file isn\'t on the mod\'s page anymore.'));
  return { d, file };
}

// Both stores' mods in one list, "popular" or "new" first; null when GameBanana has more than
// All Stores takes (its page says "too-big"), so the store switch goes without All Stores.
async function storesAll(id, sort) {
  const m = S.mods[id];
  const ask = (store, game) => storeAsk(store, 'all', { game }, true);
  const [ts, gb] = await Promise.all([ask('thunderstore', m.community), ask('gamebanana', String(m.gamebanana)).catch((e) => (e.code === 'too-big' ? null : Promise.reject(e)))]);
  if (!gb) return null;
  return allStores(storeRows(ts.m, ts.value).map(tsPkg), storeRows(gb.m, gb.value).map(gbMod), sort);
}

// Both stores' mods in one list. Each row's place is its rank in its own store's most popular
// order, as (rank + 1) / (count + 1), so a store with few mods doesn't put its last ones above a
// bigger store's middle; Thunderstore first on a tie. "new": the most recently changed first, a mod
// with no date last.
function allStores(ts, gb, sort) {
  const place = (rank, count) => (rank + 1) / (count + 1);
  const byDownloads = ts.slice().sort((a, b) => b.downloads - a.downloads);
  // GameBanana's list comes in its own most downloaded order already.
  const fromTs = byDownloads.map((p, i) => ({ place: place(i, ts.length), store: 0, date: p.updated, row: { ts: p } }));
  const fromGb = gb.map((x, i) => ({ place: place(i, gb.length), store: 1, date: x.updated, row: { gb: x } }));
  const popular = (a, b) => a.place - b.place || a.store - b.store;
  const newest = (a, b) => b.date - a.date || popular(a, b);
  return fromTs.concat(fromGb).sort(sort === 'new' ? newest : popular).map((s) => s.row);
}

// A Thunderstore package id, Owner-Name: the only kind the core installs (ts_name_ok in
// mods.rs). The id becomes the mod's record, so a plugin's "gb:7" mustn't pass for a GameBanana mod.
const tsNameOk = (s) => typeof s === 'string' && /^[A-Za-z0-9_]{1,128}-[A-Za-z0-9_]{1,128}$/.test(s);

// A Thunderstore mod and the ones it needs, at the version the store gives now, for mod_install:
// { plugin, pkgs }. `ask` as for storeAsk. Read one at a time; a mod it needs that the store
// doesn't list for this game is left out, as the store's own app does.
async function tsPkgs(id, full, ask) {
  if (!tsNameOk(full)) throw new Error(t('That isn\'t a Thunderstore mod.'));
  const game = S.mods[id].community;
  const pkgs = [], seen = new Set(), todo = [full];
  let plugin = '';
  while (todo.length) {
    const name = todo.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    let got;
    try { got = await storeAsk('thunderstore', 'detail', { game, id: name }, ask); } catch (e) {
      if (name !== full && e.code === 'gone') continue;
      throw e;
    }
    plugin = got.m.id;
    const d = storeDetail(got.m, got.value);
    const file = d.files[0];
    // No file that installs from here (store API 1 says so with ok: false): as one the store doesn't have.
    if (!file || !file.ok) {
      if (name === full) throw storeErr('gone');
      continue;
    }
    // The core takes no more than this for one install: say so rather than leave some out.
    if (pkgs.length >= STORE_MAX_PKGS) throw new Error(t('That mod needs too many others to install from here.'));
    // A mod it needs with a name that isn't a Thunderstore one is left out, as one the store doesn't list.
    const deps = d.deps.filter(tsNameOk);
    pkgs.push({ full: name, name: d.name, version: file.version, url: file.url, icon: d.icon, deps });
    todo.push(...deps);
  }
  return { plugin, pkgs };
}

// ---------- updates ----------

const storeKept = {};
// One store's answer about a game's mods: kept for six hours for the same mods at the same versions,
// so an install, an update or a removal asks again.
async function storeUpdatesFor(store, game, mods) {
  const key = store + '\n' + game + '\n' + JSON.stringify(mods);
  const kept = storeKept[key];
  if (kept && Date.now() - kept.at < STORE_KEEP_UPDATES) return kept.got;
  const got = { found: {}, failed: [] };
  for (let i = 0; i < mods.length; i += STORE_BATCH) {
    const batch = mods.slice(i, i + STORE_BATCH);
    let one;
    try { one = storeUpdatesOf((await storeAsk(store, 'updates', { game, mods: batch }, false)).value); } catch (e) {
      one = { found: {}, failed: batch.map((x) => x.id) };
    }
    Object.assign(got.found, one.found);
    got.failed.push(...one.failed);
  }
  if (!got.failed.length) storeKept[key] = { at: Date.now(), got };
  return got;
}

// Which of a game's installed mods have a newer version: { found, failed }, keyed by the records'
// `full`. A store whose plugin isn't on isn't asked (storesUnchecked).
async function storeUpdates(id) {
  const m = S.mods[id];
  const out = { found: {}, failed: [] };
  if (!m || m === 'loading') return out;
  const mine = m.installed || [];
  const gb = mine.filter((x) => x.full.startsWith('gb:') && x.added > 0 && m.gamebanana);
  const ts = mine.filter((x) => !x.full.startsWith('gb:') && m.community);
  const ask = async (store, game, mods, fullOf) => {
    if (!mods.length) return;
    if (!storePlugin(store)) return;
    const got = await storeUpdatesFor(store, game, mods);
    for (const [k, u] of Object.entries(got.found)) out.found[fullOf(k)] = { version: u.version, file: u.file };
    out.failed.push(...got.failed.map(fullOf));
  };
  const gbAsk = gb.map((x) => ({ id: x.full.slice(3), added: x.added }));
  const tsAsk = ts.map((x) => ({ id: x.full, version: x.version }));
  await Promise.all([ask('gamebanana', String(m.gamebanana), gbAsk, (k) => 'gb:' + k), ask('thunderstore', m.community, tsAsk, (k) => k)]);
  // A GameBanana update names the file only when it replaced the one installed (a number).
  for (const [full, u] of Object.entries(out.found)) if (full.startsWith('gb:')) u.file = Number(u.file) || 0;
  return out;
}

// The stores of a game's installed mods whose plugin isn't on: their updates aren't checked.
function storesUnchecked(m) {
  // The same mods storeUpdates would ask about: of a store the game still names, and a GameBanana
  // mod only with the time its file was added.
  const mine = m.installed || [];
  const ts = !!m.community && mine.some((x) => !x.full.startsWith('gb:'));
  const gb = !!m.gamebanana && mine.some((x) => x.full.startsWith('gb:') && x.added > 0);
  return [ts ? 'thunderstore' : '', gb ? 'gamebanana' : ''].filter((s) => s && !storePlugin(s));
}
// Where Open Plugins goes for a store: Installed when its plugin is there but off, else Get Plugins.
const storePlugTab = (store) => (storeOwner(store) ? 'inst' : 'get');

// A store's failure in a note, in the player's words; anything else as the launcher says it.
function storeFail(store, e) {
  const msg = String((e && e.message) || e);
  if (msg.startsWith('STORE|')) return toast(storeWords(store, e), true);
  return fail(e);
}

// ---------- installs ----------

// A Thunderstore mod, and the ones it needs, go in. `ask`: the player pressed the button, so a site
// they weren't asked about is asked about now; an automatic update fails instead, and tries again
// at the next check.
async function tsInstall(id, full, update, ask) {
  const { plugin, pkgs } = await tsPkgs(id, full, ask);
  const m = storePlugin('thunderstore');
  if (!m) throw storeErr('no-plugin');
  const args = { id, plugin, full, pkgs, update: !!update };
  return ask ? withSites(m, 'mod_install', args) : invoke('mod_install', args);
}

// One of a GameBanana mod's files goes in. `d`: the mod's page from gbDetail; `file`: one of its files.
async function gbInstall(id, d, file, variant, ask) {
  const m = storePlugin('gamebanana');
  if (!m) throw storeErr('no-plugin');
  const args = { id, plugin: m.id, gb: { id: d.id, name: d.name, icon: d.icon || '' }, file, variant };
  return ask ? withSites(m, 'gb_install', args) : invoke('gb_install', args);
}
