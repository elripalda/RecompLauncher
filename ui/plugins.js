// Plugins: their pages, their places in the sidebar and game menus, Settings → Plugins, and the
// requests their pages send. A plugin's page runs in a sandboxed frame with no way into the
// launcher; it asks through postMessage, and this file checks and answers. Anything that
// downloads, installs or adds to the Library asks the player first, and so does the first
// connection to each site.
'use strict';

S.plugins = { all_off: false, plugins: [] };
const PLUG_NOTE = N_('Plugins add pages, tools and mod stores. Each one runs walled off, can only do what it asked for, and asks you before it downloads anything or connects to a new site.');
const PERM_WORDS = {
  'library.read': N_('See the games in your Library'),
  'library.add': N_('Add folders to your Library (asks you each time)'),
  network: N_('Connect to {sites} (asks you the first time for each)'),
  install: N_('Download and install add-ons from {sites} (asks you each time)'),
  notify: N_('Show notifications in the launcher'),
};

const plugOn = () => (S.plugins.all_off ? [] : S.plugins.plugins.filter((p) => p.enabled));
const plugMan = (id) => (S.plugins.plugins.find((p) => p.manifest.id === id) || {}).manifest;
const plugCan = (m, perm) => (m.permissions || []).includes(perm);
// A plugin file's address: rlplug:// (http://rlplug.localhost on Windows).
const plugUrl = (id, rel) => (S.os === 'windows' ? 'http://rlplug.localhost/' : 'rlplug://localhost/') + [id, ...String(rel).split('/')].map(encodeURIComponent).join('/');
const plugIcon = (m, file) => (file ? `<img class="plug-ic" src="${esc(plugUrl(m.id, file))}" alt="" width="20" height="20">` : PUZZLE);

async function loadPlugins() {
  try { S.plugins = await invoke('plugin_list'); } catch (e) { S.plugins = { all_off: false, plugins: [] }; }
  // A mod store's hidden page goes with its plugin, or for its new version.
  storeSweep();
  // The list kept on disk, so Installed knows which updates are out.
  try { S.plugCat = await invoke('plugin_catalog'); } catch (e) { /* the one read before stays */ }
  syncPluginNav();
  paintPlugDots();
  if (window.tvRefresh) window.tvRefresh();
  if (S.view === 'settings' || S.view.startsWith('plug:')) {
    // A plugin that was turned off takes its page with it.
    if (S.view.startsWith('plug:') && !plugOn().some((p) => p.manifest.id === S.view.slice(5))) return leavePage('home');
    render(true);
  }
}
// A plugin that was installed or updated: its program in the Library may follow it (no_reports).
async function pluginsChanged() {
  await refreshState();
  await loadPlugins();
  if (S.view === 'game') refreshGame();
}

// Each plugin with a page gets a place in the sidebar, which the player can move or hide like the rest.
function syncPluginNav() {
  const nav = $('#side .navs');
  if (!nav) return;
  const want = plugOn().filter((p) => p.manifest.page);
  for (const b of $$('.nav[data-plug]', nav)) if (!want.some((p) => p.manifest.id === b.dataset.plug)) b.remove();
  for (const p of want) {
    const m = p.manifest, title = (m.page.title || m.name).slice(0, 24);
    let b = $(`.nav[data-plug="${CSS.escape(m.id)}"]`, nav);
    if (!b) {
      b = document.createElement('button');
      b.type = 'button';
      b.className = 'nav';
      b.dataset.plug = m.id;
      b.dataset.go = 'plug:' + m.id;
      b.dataset.i = 50 + $$('.nav[data-plug]', nav).length;
      nav.append(b);
    }
    const html = `${plugIcon(m, m.page.icon || m.icon)}<span class="lbl">${esc(title)}</span>`;
    if (b.dataset.html !== html) { b.innerHTML = html; b.dataset.html = html; }
  }
  renderSide();
}

window.pagePlugin = (id) => {
  const m = plugOn().map((p) => p.manifest).find((x) => x.id === id && x.page);
  if (!m) return `<div class="empty"><p>${esc(t('This plugin is off.'))}</p></div>`;
  // No allow-same-origin: the page gets an empty origin of its own and can't reach the launcher.
  return `<div class="plug-page"><iframe class="plug-frame" data-id="${esc(id)}" title="${esc(m.name)}" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer" src="${esc(plugUrl(id, m.page.entry || 'index.html'))}"></iframe></div>`;
};

// Game menu items from plugins.
window.pluginMenu = (gameId) => {
  const items = [];
  for (const p of plugOn()) for (const it of p.manifest.menu || []) items.push({ act: 'plug-menu', id: gameId, k: p.manifest.id + '\n' + it.id, label: it.label, icon: 'puzzle' });
  return items.length ? ['-', ...items] : [];
};

// What a plugin page is waiting to hear once it's ready (a menu item picked before it was open).
const plugPending = {};
function plugSend(id, msg) {
  for (const f of $$('iframe.plug-frame').filter((x) => x.dataset.id === id)) if (f.contentWindow) f.contentWindow.postMessage(Object.assign({ rl: 1 }, msg), '*');
}
// The plugins with a page open now, a mod store's hidden one too: an automatic update waits for them
// (plugin_pages_open). Pages come and go with every redraw, so what's in the window is watched.
const plugFrames = document.getElementsByClassName('plug-frame');
let plugOpenTold = null;
// One after the other: two sent at once could reach the core in the wrong order, and a closed page
// would count as open.
let plugTelling = Promise.resolve();
function plugTellOpen() {
  const ids = [...new Set([...plugFrames].map((f) => f.dataset.id))].sort();
  const now = ids.join(' ');
  if (now === plugOpenTold) return;
  plugOpenTold = now;
  plugTelling = plugTelling.then(() => invoke('plugin_pages_open', { ids })).catch(() => {});
}
new MutationObserver(plugTellOpen).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-id'] });
plugTellOpen();
// A plugin's tab on a game's page: its page for that game (it reads the game from #game=…).
window.pluginTabs = (gameId) => (S.library[gameId] ? plugOn().map((p) => p.manifest).filter((m) => m.game_tab && plugCan(m, 'library.read')).map((m) => ['plug-' + m.id, m.game_tab.title || m.name]) : []);
window.pluginTabBody = (tab, gameId) => {
  const m = plugOn().map((p) => p.manifest).find((x) => 'plug-' + x.id === tab && x.game_tab);
  if (!m) return `<div class="empty"><p>${esc(t('This plugin is off.'))}</p></div>`;
  return `<div class="plug-tab"><iframe class="plug-frame" data-id="${esc(m.id)}" title="${esc(m.game_tab.title || m.name)}" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer" src="${esc(plugUrl(m.id, m.game_tab.entry || 'index.html') + '#game=' + encodeURIComponent(gameId))}"></iframe></div>`;
};
// A game's name as the player sees it: plugins get the same one everywhere.
const plugGameName = (g) => (libApp(g) || {}).name || g.name;
// Games starting and closing, for plugins that can see the Library (while their page is open).
T.event.listen('game', ({ payload: p }) => {
  const g = S.library[p.id];
  const data = { id: p.id, name: g ? plugGameName(g) : p.id, state: p.state, code: p.code == null ? null : p.code, secs: p.secs || 0 };
  for (const m of plugOn().map((x) => x.manifest)) if (plugCan(m, 'library.read')) plugSend(m.id, { event: 'game', data });
});
async function plugMenuPicked(gameId, key) {
  const [pid, item] = key.split('\n');
  const m = plugMan(pid);
  if (!m) return;
  const g = S.library[gameId], x = byId(gameId);
  const game = { id: gameId, name: g ? plugGameName(g) : (x && x.name) || gameId };
  if (g && plugCan(m, 'library.read')) game.folder = g.path;
  const msg = { event: 'menu', data: { item, game } };
  if (S.view === 'plug:' + pid) return plugSend(pid, msg);
  plugPending[pid] = msg;
  go('plug:' + pid);
}

// A plugin's download, shown in Downloads and the island like any other, and passed on to the
// plugin's own page as `progress` events.
T.event.listen('plugin-progress', async ({ payload: p }) => {
  const id = p.id;
  plugSend(p.plugin, { event: 'progress', data: { name: p.name, phase: p.phase, done: p.done, total: p.total, speed: p.speed } });
  if (['done', 'error', 'cancelled'].includes(p.phase)) {
    // In the Library before its download goes, so its tile doesn't leave for a moment.
    if (p.phase === 'done' && p.kind) await refreshState();
    delete S.jobs[id];
    ENDED[id] = Date.now();
    // The program a plugin brings: getProgram, which asked for it, says why it failed.
    if (p.phase === 'error' && !p.kind) toast(tf('{name}: {msg}', { name: p.name, msg: cleanMsg(p.msg || '') }), true);
    else if (p.phase === 'cancelled') toast(tf('{name} was cancelled.', { name: p.name }));
    render(true);
    return;
  }
  const had = S.jobs[id];
  S.jobs[id] = Object.assign(p, { plug: true, at: Date.now() });
  if (!had || had.phase !== p.phase) render(true); else { paintProgress(id); paintIsland(); }
});

// ---------- asking the player ----------

// One question at a time, whichever plugin asks.
let plugAsking = Promise.resolve();
function plugAsk(build) {
  const next = plugAsking.then(() => new Promise((done) => {
    const { html, buttons } = build();
    const s = modal(`${html}<div class="acts grid${buttons.length}">${buttons.map(([k, label, main]) => `<button type="button" class="btn${main ? ' main' : ''}" data-x="${k}">${esc(label)}</button>`).join('')}</div>`, (x, close) => { close(); done(x.dataset.x); }, t('A plugin is asking'));
    // Closed another way (Escape, outside): no.
    new MutationObserver((_, o) => { if (!s.isConnected) { o.disconnect(); done('no'); } }).observe(document.body, { childList: true });
  }));
  plugAsking = next.catch(() => {});
  return next;
}
const plugNoAsk = (id) => !!(((S.settings.ui || {}).plug_noask || {})[id]);
const plugPrefs = (m) => ({ folder: ((S.settings.ui || {}).plug_dirs || {})[m.id] || S.settings.library_dir || '', ask: !plugNoAsk(m.id) });
const plugHead = (m) => `<div class="plug-ask-h">${plugIcon(m, m.icon)}<b>${esc(m.name)}</b></div>`;

// A plugin installed fresh asks before each download, as its install sheet says, even when an
// earlier install of the same plugin was told not to ask: that choice and its folder go first.
async function forgetPlugPrefs(id) {
  const ui = S.settings.ui || {};
  const noask = Object.assign({}, ui.plug_noask || {});
  const dirs = Object.assign({}, ui.plug_dirs || {});
  if (!(id in noask) && !(id in dirs)) return;
  delete noask[id];
  delete dirs[id];
  await saveUi({ plug_noask: noask, plug_dirs: dirs }, true);
}

function askSite(m, host) {
  return plugAsk(() => ({
    html: `${plugHead(m)}<h2>${esc(tf('Let {name} connect to {site}?', { name: m.name, site: host }))}</h2><p>${esc(t('It sends and gets data from that site through the launcher. Nothing from your other sites or your sign-in goes along.'))}</p>`,
    buttons: [['no', t('Don\'t Allow')], ['once', t('Allow Once')], ['always', t('Always Allow This Site'), true]],
  }));
}

// ---------- requests from plugin pages ----------

// A plugin request, asking the player about each site it reaches that they haven't been asked about
// (a site's own download server after a redirect, say).
async function withSites(m, cmd, args) {
  for (let tries = 0; tries < 4; tries++) {
    try { return await invoke(cmd, args); } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      if (!msg.startsWith('ASK_SITE|')) throw e;
      const host = msg.slice(9);
      const ans = await askSite(m, host);
      if (ans === 'no') throw new Error(tf('You didn\'t allow {site}.', { site: host }));
      await invoke('plugin_allow_site', { id: m.id, host, always: ans === 'always' });
    }
  }
  throw new Error('Not allowed.');
}
const plugFetchArgs = (m, a) => ({ id: m.id, url: String(a.url || ''), method: a.method || null, headers: a.headers || null, body: a.body == null ? null : String(a.body), binary: !!a.binary });
function plugFetch(m, a) {
  return withSites(m, 'plugin_fetch', plugFetchArgs(m, a));
}
// A site as a plugin lists it covers `host`: "*.example.com" covers example.com and its subdomains.
const plugSiteMatches = (listed, host) => (listed.startsWith('*.') ? host === listed.slice(2) || host.endsWith(listed.slice(1)) : host === listed);

let plugToastAt = 0;
const PLUG_CALLS = {
  ready: (m) => { const p = plugPending[m.id]; if (p) { delete plugPending[m.id]; setTimeout(() => plugSend(m.id, p), 0); } return true; },
  info: () => ({ launcher: S.version, os: S.os, language: document.documentElement.lang || 'en', theme: (S.settings.ui || {}).theme || 'dark' }),
  'library.list': async (m) => {
    const games = await invoke('plugin_library', { id: m.id });
    return games.map((x) => ({ ...x, name: S.library[x.id] ? plugGameName(S.library[x.id]) : x.name }));
  },
  'library.addFolder': async (m, a) => {
    if (!plugCan(m, 'library.add')) throw new Error(t('It didn\'t ask for permission to do that.'));
    const folder = String(a.folder || ''), name = String(a.name || '').slice(0, 80);
    const ans = await plugAsk(() => ({
      html: `${plugHead(m)}<h2>${esc(tf('Add {name} to your Library?', { name: name || t('this folder') }))}</h2><p>${esc(tf('{plugin} wants to add this folder as a game:', { plugin: m.name }))}</p><p class="path">${esc(folder)}</p>`,
      buttons: [['no', t('Cancel')], ['yes', t('Add to Library'), true]],
    }));
    if (ans !== 'yes') throw new Error(t('You said no.'));
    const g = await invoke('plugin_add_folder', { id: m.id, folder, name: name || null, igdb: a.igdb || null });
    await refreshState();
    return { id: g.id, name: g.name };
  },
  'net.fetch': (m, a) => plugFetch(m, a),
  'install.zip': async (m, a) => {
    if (!plugCan(m, 'install')) throw new Error(t('It didn\'t ask for permission to do that.'));
    const url = String(a.url || ''), name = String(a.name || '').trim().slice(0, 80);
    const gid = a.game ? String(a.game) : '', into = a.into ? String(a.into).slice(0, 200) : '';
    const game = gid ? S.library[gid] : null;
    // A new version of a program this plugin installed. The core checks that it did.
    const update = !!a.update;
    if ((gid || update) && !game) throw new Error(t('That game isn\'t installed.'));
    const gname = game ? plugGameName(game) : '';
    let host = '', file = '';
    try { const u = new URL(url); host = u.hostname; file = decodeURIComponent(u.pathname.split('/').pop() || ''); } catch (e) { throw new Error(t('That isn\'t an address.')); }
    // Where it goes when it isn't for a game: the folder last picked for this plugin, or the
    // default Recomp Library. The player can change it right here.
    const dirs = (S.settings.ui || {}).plug_dirs || {};
    let dir = game ? '' : (dirs[m.id] || S.settings.library_dir || '');
    // The player can let a plugin download without asking each time (Settings → Plugins).
    let ans = plugNoAsk(m.id) ? 'yes' : '';
    if (update && !ans) {
      ans = await plugAsk(() => ({
        html: `${plugHead(m)}<h2>${esc(tf('Update {name}?', { name: gname }))}</h2><p>${esc(tf('{plugin} wants to download {file} from {site} and put it in place of the version you have.', { plugin: m.name, file, site: host }))}</p><p class="muted">${esc(t('Only say yes if you trust this plugin and where the file comes from.'))}</p>`,
        buttons: [['no', t('Cancel')], ['yes', t('Update'), true]],
      }));
    }
    while (!ans) {
      ans = await plugAsk(() => ({
      html: `${plugHead(m)}<h2>${esc(tf('Download and install {name}?', { name }))}</h2><p>${esc(game ? (into ? tf('{plugin} wants to download {file} from {site} and add it to {game}, in its {folder} folder.', { plugin: m.name, file, site: host, game: gname, folder: into }) : tf('{plugin} wants to download {file} from {site} and add it to {game}\'s folder.', { plugin: m.name, file, site: host, game: gname })) : tf('{plugin} wants to download {file} from {site} and add it to your Library.', { plugin: m.name, file, site: host }))}</p>${game ? '' : `<div class="plug-where"><div><span class="muted">${esc(t('It goes in'))}</span><b>${esc(dir)}</b></div><button type="button" class="btn sm" data-x="where">${esc(t('Change…'))}</button></div>`}<p class="muted">${esc(t('Only say yes if you trust this plugin and where the file comes from.'))}</p>`,
      buttons: [['no', t('Cancel')], ['yes', t('Download and Install'), true]],
      }));
      if (ans === 'where') ans = '';
      else break;
      const p = await pickFile({ title: t('Where it goes'), directory: true, defaultPath: dir || undefined }).catch(() => null);
      const picked = p && (typeof p === 'string' ? p : p.path);
      if (picked) { dir = picked; await saveUi({ plug_dirs: Object.assign({}, dirs, { [m.id]: picked }) }, true); }
    }
    if (ans !== 'yes') throw new Error(t('You said no.'));
    await invoke('plugin_allow_site', { id: m.id, host, always: false });
    toast(tf('Downloading {name}…', { name }));
    let g;
    try { g = await withSites(m, 'plugin_install_zip', { id: m.id, url, name, headers: a.headers && typeof a.headers === 'object' ? a.headers : null, game: gid || null, into: into || null, dir: game ? null : (dir || null), sha256: a.sha256 == null ? null : String(a.sha256), manifest: a.manifest ? String(a.manifest) : null, igdb: a.igdb || null, update }); }
    catch (e) { if (/^cancell?ed$/i.test(String(e && e.message ? e.message : e))) throw new Error(t('Cancelled.')); throw e; }
    await refreshState();
    if (update) {
      toast(tf('{name} is updated.', { name: gname }));
      return { id: g.id, name: gname };
    }
    toast(game ? tf('{name} is added to {game}.', { name, game: gname }) : tf('{name} is in your Library.', { name: g.name }));
    return { id: g.id, name: game ? name : g.name };
  },
  'install.prefs': (m) => plugPrefs(m),
  'install.chooseFolder': async (m) => {
    if (!plugCan(m, 'install')) throw new Error(t('It didn\'t ask for permission to do that.'));
    const dirs = (S.settings.ui || {}).plug_dirs || {};
    const p = await pickFile({ title: tf('Where {name}\'s downloads go', { name: m.name }), directory: true, defaultPath: dirs[m.id] || S.settings.library_dir || undefined }).catch(() => null);
    const picked = p && (typeof p === 'string' ? p : p.path);
    if (picked) await saveUi({ plug_dirs: Object.assign({}, dirs, { [m.id]: picked }) }, true);
    return plugPrefs(m);
  },
  'install.setAsk': async (m, a) => {
    if (!plugCan(m, 'install')) throw new Error(t('It didn\'t ask for permission to do that.'));
    const off = Object.assign({}, (S.settings.ui || {}).plug_noask || {});
    if (a.ask) delete off[m.id];
    else if (!off[m.id]) {
      const ans = await plugAsk(() => ({
        html: `${plugHead(m)}<h2>${esc(tf('Let {name} download without asking?', { name: m.name }))}</h2><p>${esc(t('Its downloads start right away and go to the folder you picked. They still show in Downloads, where you can cancel them, and you can turn asking back on in Settings → Plugins.'))}</p>`,
        buttons: [['no', t('Keep Asking')], ['yes', t('Don\'t Ask'), true]],
      }));
      if (ans !== 'yes') return plugPrefs(m);
      off[m.id] = true;
    }
    await saveUi({ plug_noask: off }, true);
    return plugPrefs(m);
  },
  // A page in the player's browser: right away for the sites it lists, after asking for others.
  openUrl: async (m, a) => {
    let u;
    try { u = new URL(String(a.url || '')); } catch (e) { throw new Error(t('That isn\'t an address.')); }
    if (!/^https?:$/.test(u.protocol)) throw new Error(t('That isn\'t an address.'));
    const listed = (m.sites || []).some((s) => plugSiteMatches(s, u.hostname));
    if (!listed) {
      const ans = await plugAsk(() => ({ html: `${plugHead(m)}<h2>${esc(tf('Open {site} in your browser?', { site: u.hostname }))}</h2><p class="path">${esc(u.href)}</p>`, buttons: [['no', t('Cancel')], ['yes', t('Open'), true]] }));
      if (ans !== 'yes') throw new Error(t('You said no.'));
    }
    await invoke('open_url', { url: u.href });
    return true;
  },
  'library.files': (m, a) => {
    if (!plugCan(m, 'library.read')) throw new Error(t('It didn\'t ask for permission to do that.'));
    return invoke('plugin_game_files', { id: m.id, game: String(a.game || ''), sub: a.sub ? String(a.sub) : null });
  },
  'storage.get': async (m, a) => { const all = await invoke('plugin_store_get', { id: m.id }); return all[String(a.key)] ?? null; },
  'storage.all': (m) => invoke('plugin_store_get', { id: m.id }),
  'storage.set': (m, a) => invoke('plugin_store_set', { id: m.id, key: String(a.key), value: a.value === undefined ? null : a.value }),
  notify: (m, a) => {
    if (!plugCan(m, 'notify')) throw new Error(t('It didn\'t ask for permission to do that.'));
    toast(`${m.name}: ${String(a.title || '').slice(0, 80)}${a.body ? ' · ' + String(a.body).slice(0, 160) : ''}`);
    return true;
  },
  toast: (m, a) => {
    // From the page the player has open, now and then.
    if (S.view !== 'plug:' + m.id || Date.now() - plugToastAt < 1500) return false;
    plugToastAt = Date.now();
    toast(String(a.text || '').slice(0, 160));
    return true;
  },
  'game.open': (m, a) => {
    if (!plugCan(m, 'library.read')) throw new Error(t('It didn\'t ask for permission to do that.'));
    // Its page is behind Big Picture: the player didn't press anything on it.
    if (inTV()) return false;
    go('game', String(a.id));
    return true;
  },
};

addEventListener('message', async (e) => {
  const d = e.data;
  if (!d || d.rl !== 1 || !d.call) return;
  // Only from a plugin frame, and answered only to it.
  const f = $$('iframe.plug-frame').find((x) => x.contentWindow === e.source);
  if (!f) return;
  const m = plugOn().map((p) => p.manifest).find((x) => x.id === f.dataset.id);
  const reply = (ok, v) => { try { e.source.postMessage({ rl: 1, n: d.n, ok, [ok ? 'value' : 'error']: v }, '*'); } catch (err) { /* gone */ } };
  if (!m) return reply(false, 'This plugin is off.');
  const args = d.args && typeof d.args === 'object' ? d.args : {};
  // A mod store's hidden page asks only what it may from out of sight (stores.js).
  if (f.classList.contains('plug-store')) {
    try { reply(true, await storePageCall(f, m, String(d.call), args)); } catch (err) { reply(false, String(err && err.message ? err.message : err)); }
    return;
  }
  const fn = Object.prototype.hasOwnProperty.call(PLUG_CALLS, d.call) ? PLUG_CALLS[d.call] : null;
  if (!fn) return reply(false, 'Unknown request: ' + String(d.call).slice(0, 40));
  try { reply(true, await fn(m, args)); } catch (err) { reply(false, String(err && err.message ? err.message : err)); }
});

// ---------- Settings → Plugins ----------

// Whether a plugin has downloads of its own, which it asks the player for. Not one that only brings a
// program: that comes with the player's press, and the core refuses it any other.
const asksToDownload = (m, program) => (m.permissions || []).includes('install') && (!program || program.own_downloads);
// The permissions the player is told of.
const toldPerms = (m, program) => (m.permissions || []).filter((p) => p !== 'install' || asksToDownload(m, program));
// A site as the list writes it: "*.example.com" covers its subdomains, and the sheet says so.
const siteWords = (s) => (s.startsWith('*.') ? tf('{site} and its subdomains', { site: s.slice(2) }) : s);
// What a plugin can do (`m`: its manifest, or its entry in the list). Only a site that isn't in
// `allowed` is asked about the first time.
function canLines(m, allowed, program) {
  const all = m.sites || [], words = (sites) => sites.map(siteWords).join(', ');
  const free = all.filter((s) => allowed.includes(s)), asks = all.filter((s) => !allowed.includes(s));
  const lines = [];
  for (const p of toldPerms(m, program)) {
    if (p !== 'network') { lines.push(tf(PERM_WORDS[p] || p, { sites: words(all) })); continue; }
    if (free.length) lines.push(tf('Connect to {sites}', { sites: words(free) }));
    if (asks.length) lines.push(tf(PERM_WORDS.network, { sites: words(asks) }));
  }
  lines.push(t('Keep its own settings'));
  return lines;
}
// The sites an installed plugin may connect to without asking.
const allowedSites = (id) => (S.plugins.plugins.find((p) => p.manifest.id === id) || {}).sites || [];

// The plugins whose "What It Can Do" is open, for this window's life: closed at first.
const plugCanOpen = new Set();
// A plugin's "What It Can Do": a button that folds the list open and shut in place.
function plugCanFold(m) {
  const open = plugCanOpen.has(m.id);
  const chev = '<svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const btn = `<button type="button" class="plug-can" data-act="plug-can" data-id="${esc(m.id)}" aria-expanded="${open}" aria-controls="plug-can-${esc(m.id)}">${esc(t('What It Can Do'))}${chev}</button>`;
  return `${btn}<ul class="plug-perms" id="plug-can-${esc(m.id)}"${open ? '' : ' hidden'}>${canLines(m, allowedSites(m.id), m.program).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`;
}

// ---------- Get Plugins: the signed list ----------

// The list as the launcher keeps it ({state, plugins: [row]}), read with the installed plugins so
// Installed can say when an update is out. Get Plugins reads it again from the site when opened.
S.plugCat = { state: 'none', plugins: [] };
let plugTab = 'inst', plugKind = '', plugQ = '', plugListing = false;
// What a Get Plugins button is doing now (Installing…, Updating…), by plugin.
const plugBusy = {};

const KIND_HEADS = [['mod-store', N_('Mod stores')], ['emulator', N_('Emulators')], ['tool', N_('Pages and tools')]];
// Which of them a plugin is, on both tabs: the core says so, by what the plugin adds.
const listedKind = (r) => r.kind || 'tool';
// The list's rows a player can act on: a version to install (one with every version pulled has none).
const catRows = () => (S.plugCat.plugins || []).filter((r) => r.plugin && r.plugin.version);
const catRow = (id) => catRows().find((r) => r.plugin.id === id);
// Installed plugins with a newer version in the list, waiting for the player. None while the list is
// too old to install from.
const plugUpdates = () => (S.plugCat.state === 'ok' ? catRows().filter((r) => r.installed && r.update && !r.needs_newer) : []);
window.plugUpdates = plugUpdates;
window.plugUpdateCount = () => plugUpdates().length;
// The update dot, with words for a screen reader.
const plugDot = () => `<i class="plug-dot"><span class="sr">${esc(t('An update is waiting'))}</span></i>`;
window.plugDot = plugDot;

// "Version 1.0.0 · Made by RecompLauncher", or who made it and whether the list checked it.
function whoLine(version, author, ours, checked) {
  const parts = [tf('Version {v}', { v: version })];
  if (ours) parts.push(t('Made by RecompLauncher'));
  else if (author) parts.push(tf('by {name}', { name: author }));
  if (!ours && checked) parts.push(t('Checked by RecompLauncher'));
  return parts.join(' · ');
}

// What a plugin from the list can do. Its sites count as allowed once it's installed, so they
// aren't asked about the first time.
const listedLines = (e, program) => canLines(e, e.sites || [], program);

async function loadPlugList(fresh) {
  if (fresh) plugListing = true;
  try { S.plugCat = await invoke(fresh ? 'plugin_catalog_refresh' : 'plugin_catalog'); } catch (e) { /* the one kept stays */ }
  plugListing = false;
  paintPlugDots();
  if (S.view === 'settings') render(true);
  // Big Picture opened Plugins without waiting for the list.
  if (window.tvRefresh) window.tvRefresh();
}

// The dot on Settings and its Plugins section while an update waits for the player.
function paintPlugDots() {
  const n = plugUpdates().length;
  for (const el of $$('#side .nav[data-go="settings"], #main .set-tab[data-k="plugins"]')) {
    const dot = $(':scope > .plug-dot', el);
    if (n && !dot) el.insertAdjacentHTML('beforeend', plugDot());
    if (!n && dot) dot.remove();
  }
}

// ---------- Settings → Plugins ----------

const BIN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
const PLUG_TICK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

// ---------- the program a plugin brings ----------

const programJob = (id) => Object.values(S.jobs).find((j) => j.plug && j.kind && j.plugin === id);
const siteOf = (p) => tf('{name} {v} ({size}) from {site}', { name: p.name, v: p.version, size: fmtB(p.size), site: p.site });
const isPlugOn = (id) => plugOn().some((p) => p.manifest.id === id);

// The program (of the list, or of a file) that comes along when the plugin is installed or updated.
// None when it's in the Library already, from before the plugin was uninstalled for example, and on
// an update when the player took it out: only the plugin goes in then. None either while the plugin
// is off.
function programWith(id, program, update) {
  if (!program) return null;
  const have = programOf(id);
  if (have && have.sha256 === program.sha256) return null;
  if (update) return have && isPlugOn(id) ? program : null;
  return S.plugins.all_off ? null : program;
}
// What the player is told about it before the press.
function programLine(id, program, update) {
  const comes = programWith(id, program, update);
  if (comes) return tf('Also downloads {program}.', { program: siteOf(comes) });
  if (program && !update && !programOf(id)) return tf('{name} isn\'t downloaded while every plugin is turned off.', { name: program.name });
  return '';
}
const programNote = (id, program, update) => { const line = programLine(id, program, update); return line ? `<span class="plug-brings">${esc(line)}</span>` : ''; };

// The program's folder in an install window, with the button to pick another. `where.dir` has the pick.
function programFolder(id, program, where) {
  if (programOf(id) || !programWith(id, program, false)) return '';
  where.dir = where.dir || S.settings.library_dir || '';
  return `<div class="plug-dl"><span data-prog-dir>${esc(tf('Downloads go to {folder}', { folder: where.dir }))}</span><button type="button" class="btn sm" data-x="where">${esc(t('Change…'))}</button></div>`;
}
async function pickProgramFolder(where, box) {
  const p = await pickFile({ title: t('Where it goes'), directory: true, defaultPath: where.dir || undefined }).catch(() => null);
  const picked = p && (typeof p === 'string' ? p : p.path);
  if (!picked) return;
  where.dir = picked;
  if (box) $('[data-prog-dir]', box).textContent = tf('Downloads go to {folder}', { folder: picked });
}

// Downloads the plugin's program into the Library, or its new version in the old one's place. Only
// ever from a press by the player: Install or Update at the plugin, or the program's own button.
async function getProgram(id) {
  const m = plugMan(id), p = m && m.program;
  if (!p || programJob(id)) return;
  const update = !!programOf(id);
  try {
    // The press said where it comes from.
    await invoke('plugin_allow_site', { id, host: p.site, always: false });
    await withSites(m, 'plugin_program_install', { id, dir: plugPrefs(m).folder || null });
    await refreshState();
    toast(update ? tf('{name} is updated.', { name: p.name }) : tf('{name} is in your Library.', { name: p.name }));
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    if (!/^cancell?ed$/i.test(msg)) toast(tf('{name}: {msg}', { name: p.name, msg: cleanMsg(msg) }), true);
  }
  render(true);
  if (window.tvRefresh) window.tvRefresh();
}
// After the plugin went in: the program the player was told of, and no other one.
async function getSaidProgram(id, said, dir) {
  const m = plugMan(id);
  if (!said || !m || !m.program || m.program.sha256 !== said.sha256) return;
  if (dir && dir !== S.settings.library_dir) await saveUi({ plug_dirs: Object.assign({}, (S.settings.ui || {}).plug_dirs || {}, { [id]: dir }) }, true);
  await getProgram(id);
}

// What can be done with a plugin's program now: { act: 'get' | 'open' | '', label }. Null without one,
// and while the plugin is off.
function programDo(id) {
  const m = plugMan(id), p = m && m.program;
  if (!p || !isPlugOn(id)) return null;
  // The plugin's own update waits and brings a newer one: that press does both.
  const r = catRow(id);
  if (r && r.update && !r.needs_newer && programWith(id, r.program, true)) return null;
  if (programJob(id)) return { act: '', label: t('Downloading…') };
  const have = programOf(id);
  if (!have) return { act: 'get', label: tf('Add {name}', { name: p.name }), note: siteOf(p) };
  if (have.sha256 !== p.sha256) return { act: 'get', label: tf('Update {name} to {v}', { name: p.name, v: p.version }), note: siteOf(p) };
  return { act: 'open', label: tf('Open {name}', { name: p.name }), game: have.id };
}
window.programDo = programDo;
function programButton(id) {
  const d = programDo(id);
  if (!d) return '';
  if (d.act === 'open') return `<button type="button" class="btn sm" data-act="open" data-id="${esc(d.game)}">${esc(d.label)}</button>`;
  return `<button type="button" class="btn sm" data-act="plug-program" data-id="${esc(id)}"${d.act ? '' : ' disabled'}>${esc(d.label)}</button>`;
}
// The plugin whose program this Library entry is, when it can update it now.
function programPlugin(gameId) {
  const by = (S.library[gameId] || {}).added_by;
  return by && by.kind && (programOf(by.plugin) || {}).id === gameId ? by.plugin : '';
}
// On the program's page: its update, when the plugin has a newer one.
function programNewer(gameId) {
  const id = programPlugin(gameId), d = id && programDo(id);
  return d && d.act !== 'open' ? { plugin: id, act: d.act, label: d.act ? tf('Update to {v}', { v: plugMan(id).program.version }) : d.label } : null;
}
function programUpdate(gameId) {
  const n = programNewer(gameId);
  return n ? `<button type="button" class="btn big" data-act="plug-program" data-id="${esc(n.plugin)}"${n.act ? '' : ' disabled'}>${esc(n.label)}</button>` : '';
}
window.programAbout = (gameId) => { const m = plugMan(programPlugin(gameId)); return (m && m.program && m.program.about) || []; };
window.programLine = programLine;
window.programWith = programWith;
window.pickProgramFolder = pickProgramFolder;
window.getProgram = getProgram;

// What stays when the plugin is uninstalled: its program, with the games the player added to it.
function programStays(id) {
  const all = t('Its files and the settings it kept go too. Games it put in your Library stay.');
  const have = programOf(id);
  if (!have) return all;
  const name = libApp(have).name;
  const games = gamesOf(have.id, null).some((x) => x.file);
  const stays = games ? tf('{name} and the games you added to it stay too, but {name} gets no more updates.', { name }) : tf('{name} stays too, but gets no more updates.', { name });
  return `${all} ${stays}`;
}

// The lines under an installed plugin: an update that's out, a version we pulled, another system.
function plugNotes(p) {
  const m = p.manifest;
  const out = [];
  if (!p.here) out.push(`<div class="plug-note">${esc(t('This plugin isn\'t made for this system.'))}</div>`);
  const r = plugUpdates().find((x) => x.plugin.id === m.id);
  if (r) {
    const more = r.more && ((r.more.permissions || []).length || (r.more.sites || []).length);
    const words = more ? tf('Version {v} is out. It wants to do more than this one.', { v: r.plugin.version }) : tf('Version {v} is out.', { v: r.plugin.version });
    out.push(`<div class="plug-note"><i class="plug-dot"></i>${esc([words, programLine(m.id, r.program, true)].filter(Boolean).join(' '))}</div>`);
  }
  const d = programDo(m.id);
  if (d && d.note) out.push(`<div class="plug-note">${esc(d.note)}</div>`);
  if (p.pulled && !p.enabled && p.here) {
    out.push(`<div class="plug-pulled"><b>${esc(t('Turned off: RecompLauncher pulled this version.'))}</b><span>${esc(p.pulled)}</span><button type="button" class="btn sm" data-act="plug-enable" data-id="${esc(m.id)}">${esc(t('Turn On Anyway'))}</button></div>`);
  }
  return out.join('');
}

function installedCard(p) {
  const m = p.manifest;
  const sites = (p.sites || []).map((h) => `<span class="plug-chip">${esc(h)}<button type="button" class="chip-x" data-act="plug-forget" data-id="${esc(m.id)}" data-k="${esc(h)}" aria-label="${esc(tf('Stop always allowing {site}', { site: h }))}">×</button></span>`).join('');
  const on = p.enabled && !S.plugins.all_off;
  const r = plugUpdates().find((x) => x.plugin.id === m.id);
  const update = r ? getButton(r) : '';
  const asks = asksToDownload(m, m.program) ? `<button type="button" class="btn sm" data-act="plug-ask" data-id="${esc(m.id)}">${esc(plugNoAsk(m.id) ? t('Ask Before Each Download') : t('Don\'t Ask Each Time'))}</button>` : '';
  return `<div class="set-row plug-row" data-plug="${esc(m.id)}"><div class="plug-ic-big">${plugIcon(m, m.icon)}</div><div class="k"><b>${esc(m.name)}</b><span>${esc(whoLine(m.version, m.author, p.ours, p.checked))}</span>${m.description ? `<span>${esc(m.description)}</span>` : ''}
      ${plugCanFold(m)}${plugNotes(p)}${sites ? `<div class="plug-sites"><span>${esc(t('Always allowed:'))}</span>${sites}</div>` : ''}${plugCan(m, 'install') ? `<div class="plug-dl"><span>${esc(tf('Downloads go to {folder}', { folder: plugPrefs(m).folder }))}</span><button type="button" class="btn sm" data-act="plug-dir" data-id="${esc(m.id)}">${esc(t('Change…'))}</button>${asks}</div>` : ''}</div>
    <span class="acts">${update}${programButton(m.id)}${m.settings && on ? `<button type="button" class="btn sm" data-act="plug-settings" data-id="${esc(m.id)}">${esc(t('Settings'))}</button>` : ''}${m.page && on ? `<button type="button" class="btn sm" data-go="plug:${esc(m.id)}">${esc(t('Open'))}</button>` : ''}
      <button type="button" class="icon-btn red-bin" data-act="plug-remove" data-id="${esc(m.id)}" aria-label="${esc(tf('Uninstall {name}', { name: m.name }))}" title="${esc(t('Uninstall'))}">${BIN}</button>
      <button type="button" class="switch" role="switch" aria-checked="${!!p.enabled}" aria-label="${esc(tf('Turn on {name}', { name: m.name }))}" data-act="plug-enable" data-id="${esc(m.id)}"${p.here ? '' : ' disabled'}></button></span></div>`;
}

// Rows under a small heading per kind, mod stores first; a kind with none has no heading.
function byKind(items, kindOf, draw, head = (k, name) => `<h4 class="plug-kind">${esc(name)}</h4>`) {
  let html = '';
  for (const [k, name] of KIND_HEADS) {
    const mine = items.filter((x) => kindOf(x) === k);
    if (mine.length) html += head(k, t(name)) + mine.map(draw).join('');
  }
  return html;
}

function plugTabs() {
  const n = S.plugins.plugins.length;
  const dot = plugUpdates().length ? plugDot() : '';
  const tab = (k, label) => `<button type="button" role="radio" aria-checked="${plugTab === k}" data-act="plug-tab" data-k="${k}">${label}</button>`;
  return `<div class="seg plug-tabs" role="radiogroup" aria-label="${esc(t('Plugins'))}">${tab('inst', esc(tf('Installed ({n})', { n })) + dot)}${tab('get', esc(t('Get Plugins')))}</div>`;
}

function installedView(group, row, sw) {
  const list = S.plugins.plugins;
  const cards = byKind(list, listedKind, installedCard);
  const fromFile = `<button type="button" class="btn sm" data-act="plug-add">${esc(t('Install From File…'))}</button>`;
  const guide = `<button type="button" class="btn sm" data-url="https://github.com/elripalda/RecompLauncher/blob/main/docs/PLUGINS.md">${esc(t('Read the Guide'))}</button>`;
  return group(t('Plugins'), `<p class="set-note">${esc(t(PLUG_NOTE))}</p>` + (cards || `<p class="set-foot">${esc(t('No plugins yet. Find one in Get Plugins.'))}</p>`))
    + group(t('Updates'), row(t('Update Plugins Automatically'), t('New versions install on their own. One that asks to do more waits for you.'), sw('plugins_auto', !!S.settings.plugins_auto, t('Update Plugins Automatically'))))
    + group(t('Safety'), row(t('Turn Off Every Plugin'), t('Stops all plugins at once, without uninstalling them.'), sw('all_off', S.plugins.all_off, t('Turn Off Every Plugin'), 'plug-alloff')))
    + group(t('For Developers'), row(t('Install From File'), t('For a plugin you got somewhere else. It isn\'t checked by RecompLauncher: only install ones you trust.'), fromFile)
      + row(t('Making a Plugin'), t('The developer guide shows how plugins are made and what they can ask for.'), guide));
}

function getButton(r) {
  const e = r.plugin;
  if (plugBusy[e.id]) return `<button type="button" class="btn sm" disabled>${esc(plugBusy[e.id])}</button>`;
  if (r.needs_newer) return `<span class="plug-have">${esc(t('Needs a newer launcher'))}</span>`;
  if (S.plugCat.state !== 'ok') return '';
  if (r.installed && r.update) return `<button type="button" class="btn sm main" data-act="plug-update" data-id="${esc(e.id)}">${esc(tf('Update to {v}', { v: e.version }))}</button>`;
  if (r.installed) return `<span class="plug-have">${PLUG_TICK}${esc(t('Installed'))}</span>`;
  return `<button type="button" class="btn sm main" data-act="plug-get" data-id="${esc(e.id)}">${esc(t('Install'))}</button>`;
}

function getCard(r) {
  const e = r.plugin;
  return `<div class="set-row plug-row plug-get" data-plug="${esc(e.id)}"><div class="plug-ic-big">${PUZZLE}</div><div class="k"><b>${esc(e.name)}</b><span>${esc(whoLine(e.version, e.by, r.ours, true))}</span>${e.description ? `<span>${esc(e.description)}</span>` : ''}${r.installed ? '' : programNote(e.id, r.program, false)}
      <button type="button" class="plug-link" data-act="plug-info" data-id="${esc(e.id)}">${esc(t('What It Can Do'))}</button></div>
    <span class="acts">${getButton(r)}</span></div>`;
}

// The rows the kind switch and the search leave.
function getMatches() {
  const q = plugQ.trim().toLowerCase();
  const fits = (r) => !q || [r.plugin.name, r.plugin.description, r.plugin.by].join(' ').toLowerCase().includes(q);
  return catRows().filter((r) => (!plugKind || listedKind(r) === plugKind) && fits(r));
}

function getListHtml() {
  const rows = getMatches();
  if (!rows.length) return `<p class="set-foot plug-get-list">${esc(t('Nothing matches.'))}</p>`;
  return `<div class="plug-get-list">${byKind(rows, listedKind, getCard)}</div>`;
}

function getView(group) {
  const again = `<button type="button" class="btn sm" data-act="plug-relist">${esc(t('Try Again'))}</button>`;
  if (S.plugCat.state === 'none') {
    const words = plugListing ? t('Getting the plugin list…') : t('The plugin list couldn\'t be loaded. Check your connection.');
    return group(t('Get Plugins'), `<p class="set-foot">${esc(words)}</p>${plugListing ? '' : `<div class="plug-again">${again}</div>`}`);
  }
  const old = S.plugCat.state === 'expired' ? `<p class="set-note plug-old">${esc(t('This plugin list is too old to install from. The launcher gets a newer one when it can reach recomplauncher.com.'))}</p><div class="plug-again">${again}</div>` : '';
  const kinds = [['', t('All')], ...KIND_HEADS.map(([k, n]) => [k, t(n)])];
  const seg = `<div class="seg" role="radiogroup" aria-label="${esc(t('Get Plugins'))}">${kinds.map(([k, n]) => `<button type="button" role="radio" aria-checked="${plugKind === k}" data-act="plug-kind" data-k="${k}">${esc(n)}</button>`).join('')}</div>`;
  const ctl = `<div class="plug-get-ctl">${seg}<input class="field" type="search" placeholder="${esc(t('Search plugins'))}" value="${esc(plugQ)}" data-plugq aria-label="${esc(t('Search plugins'))}"></div>`;
  return group(t('Get Plugins'), `<p class="set-note">${esc(t('Every plugin here was checked by RecompLauncher before it was listed.'))}</p>${old}${ctl}${getListHtml()}`);
}

window.pluginSettings = (group, row, sw) => plugTabs() + (plugTab === 'get' ? getView(group) : installedView(group, row, sw));

// The Get Plugins list redrawn as the player types, so the search box keeps its focus.
document.addEventListener('input', (e) => {
  if (!e.target.matches('[data-plugq]')) return;
  plugQ = e.target.value;
  const box = $('#main .plug-get-list');
  if (!box) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = getListHtml();
  box.replaceWith(tmp.firstElementChild);
});

// What a plugin from the list can do, in a window; with `ask`, the Install sheet. Resolves true
// when the player pressed Install, with the program's folder in `where`.
function listedSheet(r, ask, where = {}) {
  const e = r.plugin;
  const who = whoLine(e.version, e.by, r.ours, true);
  const on = S.plugins.all_off ? t('Every plugin is turned off now, so it stays off until you turn them back on.') : t('It\'s turned on once it\'s installed.');
  const acts = ask ? `<button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Install'))}</button>` : `<button type="button" class="btn main" data-x="no">${esc(t('Close'))}</button>`;
  return new Promise((done) => {
    const s = modal(`<div class="plug-ask-h">${PUZZLE}<b>${esc(e.name)}</b></div><h2>${esc(ask ? tf('Install {name}?', { name: e.name }) : e.name)}</h2>${e.description ? `<p class="muted">${esc(e.description)}</p>` : ''}
      <p><b>${esc(t('It can:'))}</b></p><ul class="plug-perms">${listedLines(e, r.program).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      ${ask || !r.installed ? programNote(e.id, r.program, false) : ''}${ask ? programFolder(e.id, r.program, where) : ''}
      <p class="muted plug-sheet-foot">${esc(who)}</p>${ask ? `<p class="muted plug-sheet-foot">${esc(on)}</p>` : ''}
      <div class="acts${ask ? ' grid2' : ''}">${acts}</div>`, (x, close) => {
      if (x.dataset.x === 'where') return pickProgramFolder(where, s);
      close(); done(x.dataset.x === 'yes');
    }, e.name);
    new MutationObserver((_, o) => { if (!s.isConnected) { o.disconnect(); done(false); } }).observe(document.body, { childList: true });
  });
}

// What an update asks for that the installed version doesn't. Its new sites are allowed once it's
// in, as on Install, so network gets the same words as there, not "asks you the first time".
// A permission it adds reaches every site it lists, the ones allowed before too, so it names them all.
function moreLines(r) {
  const e = r.plugin, more = r.more || {}, added = more.permissions || [];
  const sites = (more.sites || []).map(siteWords).join(', ');
  const all = (e.sites || []).map(siteWords).join(', ');
  const others = added.filter((p) => p !== 'network');
  const lines = others.map((p) => tf(PERM_WORDS[p] || p, { sites: all }));
  const connect = added.includes('network') ? all : sites;
  if (connect) lines.push(tf('Connect to {sites}', { sites: connect }));
  return lines;
}

// An update that asks for more than the installed version: what it adds, before it goes in.
function askMore(r) {
  const e = r.plugin, lines = moreLines(r);
  return new Promise((done) => {
    const s = modal(`<h2>${esc(tf('Update {name}?', { name: e.name }))}</h2><p class="muted">${esc(tf('Version {v} also wants to:', { v: e.version }))}</p><ul class="plug-perms">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${programNote(e.id, r.program, true)}
      <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Not Now'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Update'))}</button></div>`, (x, close) => { close(); done(x.dataset.x === 'yes'); }, e.name);
    new MutationObserver((_, o) => { if (!s.isConnected) { o.disconnect(); done(false); } }).observe(document.body, { childList: true });
  });
}

// Installs or updates a plugin from the list: the version the player was shown, nothing newer.
// `ask(row, update)` shows the question: Big Picture passes its own sheets, the desktop its windows.
// The program the plugin brings comes with it, as the question and the row say.
async function getListed(id, update, ask) {
  const r = catRow(id);
  if (!r || plugBusy[id]) return;
  const e = r.plugin;
  const more = r.more && ((r.more.permissions || []).length || (r.more.sites || []).length);
  const where = {};
  const question = ask || ((row, upd, at) => (upd ? askMore(row) : listedSheet(row, true, at)));
  const yes = update ? (!more || await question(r, true)) : await question(r, false, where);
  if (!yes) return;
  const program = programWith(id, r.program, update);
  let done = false;
  plugBusy[id] = update ? t('Updating…') : t('Installing…');
  window.tvRefresh && window.tvRefresh();
  render(true);
  try {
    if (!update) await forgetPlugPrefs(id);
    await invoke('plugin_get', { id, version: e.version, update: !!update });
    const words = update ? tf('{name} is updated.', { name: e.name }) : S.plugins.all_off ? tf('{name} is installed.', { name: e.name }) : tf('{name} is installed and on.', { name: e.name });
    toast(words);
    done = true;
  } catch (err) { fail(err); }
  delete plugBusy[id];
  await pluginsChanged();
  if (done) await getSaidProgram(id, program, where.dir);
}

// For Big Picture's Plugins page.
window.plugGetListed = getListed;
window.plugWho = whoLine;
window.plugListedLines = listedLines;
window.plugMoreLines = moreLines;
window.plugByKind = (rows, draw, head) => byKind(rows, listedKind, draw, head);
window.plugBusyText = (id) => plugBusy[id] || '';
window.plugLoadCatalog = loadPlugList;
// Settings > Plugins from a Mods page: Get Plugins, or Installed when the store's plugin is there but off.
// `kind`: Get Plugins with only that kind, as the Library's Get More opens it.
window.plugOpen = (tab, kind) => {
  plugTab = tab;
  if (kind) { plugKind = kind; plugQ = ''; }
  setSection('plugins');
  if (tab === 'get') loadPlugList(true);
};

// Opens or shuts one plugin's "What It Can Do" where it is, with no redraw.
function plugCanToggle(el, id) {
  const open = !plugCanOpen.has(id);
  if (open) plugCanOpen.add(id); else plugCanOpen.delete(id);
  el.setAttribute('aria-expanded', String(open));
  const list = document.getElementById(el.getAttribute('aria-controls'));
  if (list) list.hidden = !open;
}

async function installPlugin() {
  const p = await pickFile({ title: t('A plugin file'), directory: false, multiple: false, filters: [{ name: t('RecompLauncher plugins'), extensions: ['rlplugin', 'zip'] }] }).catch(fail);
  if (!p) return;
  const path = typeof p === 'string' ? p : p.path;
  let info;
  try { info = await invoke('plugin_inspect', { path }); } catch (e) { return fail(e); }
  const m = info.manifest;
  const title = info.installed ? tf('Update {name} from {from} to {to}?', { name: m.name, from: info.installed, to: m.version }) : tf('Install {name}?', { name: m.name });
  const update = !!info.installed, program = programWith(m.id, m.program, update), where = {};
  const s = modal(`${plugHead(m)}<h2>${esc(title)}</h2>${m.author ? `<p class="muted">${esc(tf('by {name}', { name: m.author }))}</p>` : ''}${m.description ? `<p>${esc(m.description)}</p>` : ''}
    <p><b>${esc(t('It will be able to:'))}</b></p><ul class="plug-perms">${canLines(m, allowedSites(m.id), m.program).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${programNote(m.id, m.program, update)}${update ? '' : programFolder(m.id, m.program, where)}
    <p class="muted">${esc(t('Only install plugins from people you trust.'))}</p>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(info.installed ? t('Update') : t('Install'))}</button></div>`, async (x, close) => {
    if (x.dataset.x === 'where') return pickProgramFolder(where, s);
    if (x.dataset.x !== 'yes') return close();
    close();
    let done = false;
    try {
      if (!info.installed) await forgetPlugPrefs(m.id);
      await invoke('plugin_install', { path });
      // On once the player confirmed, as from Get Plugins; under All Off it stays off with the rest.
      if (!info.installed && !S.plugins.all_off) await invoke('plugin_enable', { id: m.id, on: true });
      const fresh = S.plugins.all_off ? tf('{name} is installed.', { name: m.name }) : tf('{name} is installed and on.', { name: m.name });
      toast(info.installed ? tf('{name} is updated.', { name: m.name }) : fresh);
      done = true;
    } catch (e) { fail(e); }
    await pluginsChanged();
    if (done) await getSaidProgram(m.id, program, where.dir);
  }, t('Install a plugin'));
}

function removePlugin(id) {
  const m = plugMan(id);
  if (!m) return;
  modal(`${plugHead(m)}<h2>${esc(tf('Uninstall {name}?', { name: m.name }))}</h2><p>${esc(programStays(id))}</p>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn danger" data-x="yes">${esc(t('Uninstall'))}</button></div>`, async (x, close) => {
    close();
    if (x.dataset.x !== 'yes') return;
    try { await invoke('plugin_uninstall', { id }); toast(tf('{name} is uninstalled.', { name: m.name })); } catch (e) { fail(e); }
    if (S.view === 'plug:' + id) leavePage('home');
    loadPlugins();
  }, t('Uninstall a plugin'));
}

// Clicks on plugin controls (before app.js's own handler sees them).
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act^="plug-"]');
  if (!el) return;
  e.stopPropagation();
  if (el.closest('.menu')) closeMenu();
  const id = el.dataset.id;
  try {
    switch (el.dataset.act) {
      case 'plug-add': return installPlugin();
      case 'plug-remove': return removePlugin(id);
      case 'plug-can': return plugCanToggle(el, id);
      case 'plug-enable': { const p = S.plugins.plugins.find((x) => x.manifest.id === id); await invoke('plugin_enable', { id, on: !(p && p.enabled) }); return loadPlugins(); }
      case 'plug-alloff': await invoke('plugin_all_off', { off: !S.plugins.all_off }); return loadPlugins();
      case 'plug-forget': await invoke('plugin_forget_site', { id, host: el.dataset.k }); return loadPlugins();
      case 'plug-settings': { const msg = { event: 'settings', data: {} }; if (S.view === 'plug:' + id) return plugSend(id, msg); plugPending[id] = msg; return go('plug:' + id); }
      case 'plug-dir': { const m = plugMan(id); if (m) await PLUG_CALLS['install.chooseFolder'](m); return render(true); }
      case 'plug-ask': { const m = plugMan(id); if (m) await PLUG_CALLS['install.setAsk'](m, { ask: plugNoAsk(id) }).catch(() => null); return render(true); }
      case 'plug-menu': return plugMenuPicked(id, el.dataset.k);
      case 'plug-tab': {
        plugTab = el.dataset.k;
        render(true);
        // Opened: the list is read again from the site, once each time.
        if (plugTab === 'get') loadPlugList(true);
        return;
      }
      case 'plug-kind': plugKind = el.dataset.k; return render(true);
      case 'plug-program': return getProgram(id);
      case 'plug-coming': return go('downloads');
      case 'plug-more': return window.plugOpen('get', el.dataset.k);
      case 'plug-relist': return loadPlugList(true);
      case 'plug-info': { const r = catRow(id); if (r) listedSheet(r, false); return; }
      case 'plug-get': return getListed(id, false);
      case 'plug-update': return getListed(id, true);
    }
  } catch (err) { fail(err); }
}, true);

// The launcher turned a pulled version off, added a default plugin or updated one, on its own.
T.event.listen('plugins-changed', () => pluginsChanged());

loadPlugins();
