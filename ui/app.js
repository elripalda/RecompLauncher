'use strict';
// RecompLauncher's window. Everything it shows comes from the Rust side (src-tauri/src/lib.rs):
// the RecompLauncher catalog, each game's GitHub releases, and what's installed. Long jobs report back
// through two events: `install` (download progress) and `game` (a game started or closed).

const T = window.__TAURI__;
// A game of a recomp that carries several is asked about as its recomp, except for what's its own (games.js).
const invoke = (cmd, args) => { args = gameArgs(cmd, args); return cmd === 'game_setup' ? T.core.invoke(cmd, args).then(screenLabels) : T.core.invoke(cmd, args); };
// A game's settings: Match My Screen, the launcher's own last choice, in the player's language.
function screenLabels(su) {
  for (const o of (su && su.settings) || []) if (o.screen && o.choices.length) o.choices[o.choices.length - 1] = tf('Match my screen · {size}', { size: o.screen });
  return su;
}

const GENRES = { action: N_('Action'), adventure: N_('Adventure'), platformer: N_('Platformers'), racing: N_('Racing'), fighting: N_('Fighting'), shooter: N_('Shooters'), sports: N_('Sports'), rpg: N_('RPG'), puzzle: N_('Puzzle') };
const OS_NAME = { windows: 'Windows', macos: 'Mac', linux: 'Linux', android: 'Android' };
// Text for searching: lower case and without accents, so "pokemon" finds Pokémon.
const fold = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// Search: accents folded and punctuation as spaces, so "sky racer", "skyracer" and "Sky-Racer!!"
// all find the same game.
const sfold = (x) => fold(x).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sMatch = (hay, q) => {
  const n = sfold(q);
  if (!n) return true;
  const h = sfold(hay);
  return h.includes(n) || h.replace(/ /g, '').includes(n.replace(/ /g, ''));
};
window.sMatch = sMatch;
window.fold = fold;
// Looks run on ReShade on Windows and on vkBasalt on Linux.
window.looksHere = () => S.os === 'windows' || S.os === 'linux';
const AI_USE = { code: N_('code'), art: N_('art'), text: N_('writing'), audio: N_('voice or music') };

const S = {
  // The system is known before any page script runs (window.__RL_OS__, the page-os plugin in
  // lib.rs); the rest of the state comes later from the core. A script that loads before that
  // answer (they load one by one, and the answer can land between two of them) sees the real
  // system, never a stand-in: Linux, Mac or Android are never taken for Windows at start.
  os: window.__RL_OS__ || 'windows', arch: 'x64', version: '', site: 'https://recomplauncher.com',
  // settingsMissing: the settings haven't come in from the core yet, so they're changed here but never
  // written back (a half-empty copy would be refused, or lose the real ones).
  library: {}, arts: {}, settings: {}, settingsMissing: true, running: new Set(), uninstalling: new Set(), setupJobs: {}, jobs: {}, recent: [], roms: [], owned: {}, steam: false, pc: null, libs: [], shots: {},
  cat: null, offline: false, updates: {}, rels: {}, builds: {}, reports: {}, runCounts: {}, info: {}, mods: {}, modList: {}, news: null, modQ: '', setup: {}, looks: {}, gb: {}, allSt: {}, modSrc: {}, modTab: {}, modUpd: {}, easy: new Set(), easyAll: new Set(), sup: {}, shelf: {}, slide: 0, lq: '',
  view: 'home', arg: null, back: [], q: '', dev: {}, setTab: 'general', endedOpen: false,
  find: { genre: '', origin: '', sort: 'popular', mine: true, great: false, easy: false, hideEnded: false },
  lib: { sel: null, filter: 'all', sort: 'played' },
  tab: 'overview',
};

// ---------- little helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// A translated sentence with markup in its gaps: the text is escaped, the values (already HTML) go in as they are.
const htmlFill = (s, v) => esc(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? (typeof v[k] === 'number' ? fmtNum(v[k]) : String(v[k])) : m));
// The RecompLauncher Discord (the catalog can name a newer invite).
const discordUrl = () => { const u = (S.cat && S.cat.site && S.cat.site.discord) || ''; return /^https:\/\//.test(u) ? u : 'https://discord.gg/FUzqGM2cvf'; };
const webUrl = (u) => (!u ? '' : /^(https?:|data:)/.test(u) ? u : S.site + (u[0] === '/' ? '' : '/') + u);
// A cover at the size a tile shows it: the site's smaller copy (its thumb.php, the same one the
// website uses) for pictures in its /media folder; anything else as it is.
const THUMB_RE = /^https:\/\/(?:www\.)?recomp(?:store|launcher)\.com\/media\/([A-Za-z0-9][A-Za-z0-9._-]{0,150}\.(?:jpe?g|png|webp))$/i;
// The site makes these widths only (any other width fails): the request goes up to the next one.
const THUMB_W = [160, 256, 320, 400, 640, 960];
const thumbW = (w) => THUMB_W.find((x) => x >= (Number(w) || 400)) || 960;
const thumbOf = (u, w = 400) => { if (!u || !S.thumbs) return u; const m = THUMB_RE.exec(webUrl(u)); return m ? `${S.thumbs}?f=${encodeURIComponent(m[1])}&w=${thumbW(w)}` : u; };
// A picture shown `css` pixels wide, sharp on this screen: the site's copy when one is big enough for
// the screen's pixel density (a phone has about three pixels per CSS pixel), otherwise the original.
const sharpOf = (u, css) => { const px = Math.ceil((Number(css) || 400) * Math.min(window.devicePixelRatio || 1, 3)); return px > THUMB_W[THUMB_W.length - 1] ? u : thumbOf(u, px); };
// The site makes covers 160, 400 or 640 pixels wide. A tile shows about 160: the smallest copy
// is exact on a normal screen and a sixth of the pixels of the 400 one; high-DPI screens keep 400.
const tileThumb = () => (devicePixelRatio || 1) > 1.1 ? 400 : 160;
// Pictures come through the launcher's disk cache, so they show at once and work offline.
// An achievement's own icon (ach-icons.js): a built-in one, or a picture uploaded on the website
// through the picture cache. '' when it has none, so the caller keeps its star.
const achIcon = (icon, size, locked) => (icon && window.RLAchIcons && window.RLAchIcons.parse(icon) ? window.RLAchIcons.html(icon, { size, locked, src: (p) => media(p) }) : '');
const media = (u) => { if (u && String(u).startsWith('local:')) return fileSrc(String(u).slice(6)); const w = webUrl(u); return !w || w.startsWith('data:') || !T.core.convertFileSrc ? w : T.core.convertFileSrc(w, 'rlimg'); };
// A picture a mod store's plugin named: its address was checked against the plugin's sites
// (stores.js storeUrl), so the core takes it from there and follows no redirect (?stay, lib.rs).
const modMedia = (u) => { const s = media(u); return s && s !== webUrl(u) ? s + '?stay' : s; };
const fmtN = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n || 0));
const SIZE_UNITS = [N_('{n} B'), N_('{n} KB'), N_('{n} MB'), N_('{n} GB'), N_('{n} TB')];
const fmtB = (b) => { if (!b) return ''; let i = 0; while (b >= 1024 && i < 4) { b /= 1024; i++; } return tf(SIZE_UNITS[i], { n: i > 1 ? fmtNum(Number(b.toFixed(b >= 100 ? 0 : 1))) : fmtNum(Math.round(b)) }); };
const fmtTime = (s) => {
  if (!s) return t('Not yet');
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  if (!h) return tf('{n} min', { n: Math.max(1, m) });
  if (m && h < 10) return h === 1 ? tf('1 hour {m} min', { m }) : tf('{n} hours {m} min', { n: h, m });
  return tn(h, '1 hour', '{n} hours');
};
// A time in few letters, for tight spots: "2 hrs 8 min", "1 hr", "46 min". Other languages keep their
// own words (theirs are short already).
const fmtTimeShort = (s) => {
  if (!/^en\b/i.test(document.documentElement.lang || 'en')) return fmtTime(s);
  if (!s) return t('Not yet');
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  if (!h) return `${Math.max(1, m)} min`;
  const hs = h === 1 ? '1 hr' : `${fmtNum(h)} hrs`;
  return m && h < 100 ? `${hs} ${m} min` : hs;
};
const playedFor = (g) => (!g || !g.last_played ? t('Not played yet') : g.played_secs < 60 ? t('Under a minute') : fmtTime(g.played_secs));
// On its own (a date column): "Today", not "today".
const agoCap = (ts) => ago(ts).replace(/^./, (c) => c.toLocaleUpperCase(curLocale()));
const ago = (ts) => {
  if (!ts) return '';
  const d = (Date.now() / 1000 - ts) / 86400;
  if (d < 1) return t('today'); if (d < 2) return t('yesterday'); if (d < 7) return t('this week'); if (d < 14) return t('last week'); if (d < 31) return t('this month');
  return new Date(ts * 1000).toLocaleDateString(curLocale(), { month: 'short', day: 'numeric', year: 'numeric' });
};
// A bare day ("2026-11-29", as the catalog gives release dates) is that day wherever you are. Date
// reads it as midnight UTC, which is the day before anywhere west of UTC.
const DAY_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const date = (s) => {
  const day = typeof s === 'string' && DAY_ONLY.exec(s);
  const d = day ? new Date(+day[1], +day[2] - 1, +day[3]) : new Date(s);
  return isNaN(d) ? '' : d.toLocaleDateString(curLocale(), { month: 'short', day: 'numeric', year: 'numeric' });
};
const catIcon = (k) => (GENRES[k] ? `<i class="cat-ico" style="--m:url(img/cat/${k}.png)" aria-hidden="true"></i>` : '');
const osIcon = (k) => `<i class="os-ico" style="--m:url(img/${k}.svg)" title="${OS_NAME[k] || k}" aria-hidden="true"></i>`;
const originName = (id) => ((S.cat && S.cat.origins) || []).find((o) => o.id === id)?.name || id || '';
// The catalog's consoles A to Z for the pickers: the catalog keeps its own order, which reads as random.
const originsAZ = () => [...((S.cat && S.cat.origins) || [])].sort((x, y) => x.name.localeCompare(y.name));
// Each console's own colour (the website's), for its dot in lists.
const CONSOLE_COLORS = { n64: '#e2453c', x360: '#5dc21e', xbox: '#2fa84f', xseries: '#107c10', xone: '#0b8f52', vita: '#5c8de6', pce: '#c25bd6', mobile: '#7dd3a8', ps1: '#9aa4b2', ps2: '#3d7dd8', ps3: '#7b8794', ps4: '#2f6fe0', gc: '#8a6cf0',
  wii: '#4fc3f7', wiiu: '#00a2c7', snes: '#b38cf2', gba: '#6c63ff', gb: '#9bbc0f', ds: '#aab4c2', dc: '#ff8a3d', saturn: '#4f7cff', psp: '#5b6b8c', switch: '#e60012', switch2: '#ff3b47',
  nes: '#c8102e', gbc: '#f2c12e', '3ds': '#d6262d', vb: '#c4121b', atari2600: '#d36b2c', ps5: '#e8edf3', genesis: '#1f6fd1', s32x: '#d4a017', gg: '#3b82c4', arcade: '#ff5fa2', cdi: '#2bb3a3', amiga: '#e5762b', other: '#a7b3c4' };
// An icon for a list's choice (drops.js asks for it by the option's data-ico): "c:ps2" a console's
// dot, "os:linux" a system's icon.
window.dropIcon = (k) => {
  const [kind, v] = String(k || '').split(':');
  if (kind === 'c') return `<span class="c-dot" style="--c:${CONSOLE_COLORS[v] || CONSOLE_COLORS.other}"></span>`;
  if (kind === 'os' && ['windows', 'linux', 'macos', 'android'].includes(v)) return osIcon(v);
  return '';
};
const isAI = (a) => !!(a && a.ai);
// A community server, not the game itself: it starts the server, so its button says so.
const isServer = (a) => !!(a && a.server);
// More than one player (split-screen, co-op, online), from its labels in the store.
const isMulti = (a) => !!(a && Array.isArray(a.tags) && a.tags.some((x) => /multiplayer|co-op|split.?screen|online|netplay/i.test(String(x))));
// A game's tags (Widescreen, 60 FPS, Online…), as the site lists them. They stay in English.
const tagsOf = (a) => (a && Array.isArray(a.tags) ? a.tags.filter((x) => typeof x === 'string' && x.trim()) : []);
// Where the facts about the original game came from, for the line under them: LaunchBox's
// database when the store got them there (src "launchbox"), else IGDB's page for the game.
// -> { label, url } or null when there's nothing to credit.
function aboutSource(ab) {
  if (!ab) return null;
  if (ab.src === 'launchbox') return { label: t('Game info from LaunchBox Games Database'), url: 'https://gamesdb.launchbox-app.com/' };
  if (ab.url && /^https:\/\//.test(ab.url)) return { label: t('Game info from IGDB'), url: ab.url };
  return null;
}
// Facts about the original game (from IGDB or LaunchBox), only the ones there are.
function aboutFacts(ab) {
  if (!ab) return [];
  const list = (v, n) => (Array.isArray(v) ? v.filter(Boolean).slice(0, n || 99).join(', ') : v || '');
  // A plain day ("2000-04-27") is that day wherever you are, not midnight in London.
  const day = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(curLocale(), { month: 'long', day: 'numeric', year: 'numeric' }) : /^\d{4}$/.test(String(v || '')) ? String(v) : date(v); };
  return [[t('Released'), ab.released ? day(ab.released) : ''], [t('Developer'), ab.developer], [t('Publisher'), ab.publisher], [t('Series'), ab.series], [t('Genre'), list(ab.genres)], [t('Modes'), list(ab.modes)], [t('First on'), list(ab.platforms, 5)]]
    .filter(([, v]) => v && String(v).trim());
}
// Other recomps a player of this one might like: shared tags count twice, then the same genre,
// series and console. Other versions of the same game and ones still to come are left out, and
// each game shows once (its best match), however many versions of it there are.
function moreLike(a, max = 12) {
  const tags = new Set(tagsOf(a)), series = a.about && a.about.series, cons = shownConsoles(a);
  const same = (x) => (a.game && x.game === a.game) || (a.title && x.title === a.title) || x.id === a.id;
  return visible().filter((x) => !x.soon && !same(x) && forOS(x)).map((x) => {
    let sc = tagsOf(x).filter((tg) => tags.has(tg)).length * 2;
    if (a.genre && x.genre === a.genre) sc += 3;
    if (cons.some((o) => shownConsoles(x).includes(o))) sc += 1.5;
    if (series && x.about && x.about.series === series) sc += 4;
    return [x, sc];
  }).filter(([, sc]) => sc >= 3).sort((p, q) => q[1] - p[1] || (q[0].downloads || 0) - (p[0].downloads || 0))
    .filter(([x], i, all) => { const k = x.title || x.game || x.id; return all.findIndex(([y]) => (y.title || y.game || y.id) === k) === i; })
    .slice(0, max).map(([x]) => x);
}
const LOADED = new Set();
// A picture through the disk cache; one that has loaded before shows at once instead of fading in again.
const pic = (u, cls = '', more = '') => { const s = media(u); if (!s) return ''; const c = [cls, LOADED.has(s) ? 'ld' : ''].filter(Boolean).join(' '); return `<img src="${esc(s)}" alt=""${c ? ` class="${c}"` : ''}${more ? ' ' + more : ''} decoding="${LOADED.has(s) ? 'sync' : 'async'}">`; };
// The full picture behind a small copy, as data-orig: if the copy can't be had (offline with only
// the full one kept, or the site's small copies not answering), the picture error handler swaps the
// full one in, once.
const origAttr = (u) => { const s = media(u); return s ? `data-orig="${esc(s)}"` : ''; };
const cssUrl = (s) => String(s).replace(/['"()\\\s]/g, (c) => encodeURIComponent(c));
const baseName = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || String(p || '');
const pins = () => ((S.settings.ui && S.settings.ui.pins) || []).filter((id) => byId(id) || S.library[id]);
// The player's favourite games (Library filter, Home row).
const STAR = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="margin-right:5px;vertical-align:-1px"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
const favs = () => ((S.settings.ui && S.settings.ui.favs) || []).filter((id) => S.library[id]);
// A favourite shows it: a star on its Library tile and after its name in the sidebar's pins.
const FAV_STAR = '<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';
const favMark = (id, cls) => (favs().includes(id) ? `<span class="${cls}" title="${esc(t('Favorite'))}">${FAV_STAR}</span>` : '');
// A word that means different things in different places ("Light" as a theme, not a strength):
// its key carries the context after a bar, and English shows only the word.
const tc = (k) => { const v = t(k); return v === k ? k.split('|')[0] : v; };
const saveUi = (patch, quiet) => saveSettings({ ui: Object.assign({}, S.settings.ui || {}, patch) }, quiet);
// Settings > Game Art: the player's own LaunchBox folder, where Customize finds the pictures and
// descriptions LaunchBox already saved (launchbox.rs). Shown on Windows, or anywhere once it's set.
function launchboxRow(ui) {
  const dir = String(ui.launchbox_dir || '').trim();
  if (S.os !== 'windows' && !dir) return '';
  const acts = dir ? `<button type="button" class="btn sm" data-act="folder" data-path="${esc(dir)}">${esc(t('Open'))}</button><button type="button" class="btn sm" data-act="lb-pick">${esc(t('Change'))}</button><button type="button" class="btn sm danger" data-act="lb-forget">${esc(t('Remove'))}</button>`
    : `<button type="button" class="btn sm" data-act="lb-find">${esc(t('Find It'))}</button><button type="button" class="btn sm" data-act="lb-pick">${esc(t('Pick Its Folder…'))}</button>`;
  return `<div class="set-row"><div class="k"><b>${esc(t('LaunchBox Folder'))}</b><span>${dir ? `<span class="path">${esc(dir)}</span>` : esc(t('Optional. If you use LaunchBox, Customize can use the box art, logos, backgrounds and descriptions it already saved for your games.'))}</span></div><span class="acts">${acts}</span></div>`;
}
// A LaunchBox folder checked and kept: the one picked, or (none) the one found where it usually is.
async function launchboxSet(path) {
  try {
    const r = await invoke('launchbox_find', { path });
    if (!r) return toast(t('LaunchBox wasn\'t found in the usual places. Pick its folder.'), true);
    await saveUi({ launchbox_dir: r.path });
    toast(t('Saved. Customize can use your LaunchBox pictures now.'));
    if (S.view === 'settings') setSection(S.setTab, false);
  } catch (e) { fail(e); }
}
// Cloud saves for an installed game: its own switch (Manage) when it was set, otherwise what the
// player picked for every game (account.js askCloudAll). Paired with Installed::cloud_on in
// src-tauri/src/library.rs, which decides what really syncs: change both together.
const cloudOn = (g) => (g && g.cloud != null ? g.cloud === true : (S.settings.ui || {}).cloud_all === true);
// Download speed limits the player can pick (MB a second; 0 is none), sent to the app at start and
// whenever they change.
const DL_LIMITS = [0, 1, 2, 5, 10, 25, 50];
function sendLimits() {
  const ui = S.settings.ui || {};
  return invoke('download_limits', { mb: Number(ui.dl_limit) || 0, slowPlaying: ui.dl_slow_play !== false }).catch(() => {});
}
// Once, for a sidebar saved before Beta 26: Discover goes second (after Home) and Achievements to
// the bottom, where new players have them. The player can move them again after that.
function sideOnce() {
  const ui = S.settings.ui || {};
  if (ui.side_v26) return;
  let order = Array.isArray(ui.side_order) ? ui.side_order.slice() : [];
  if (order.length) {
    order = order.filter((k) => k !== 'discover' && k !== 'achievements');
    const h = order.indexOf('home');
    order.splice(h >= 0 ? h + 1 : 0, 0, 'discover');
    order.push('achievements');
  }
  saveUi({ side_v26: true, side_order: order }, true);
}
// (A game in several editions: the edition played's game, else each edition's, games.js basedGame.)
function based(a) { const game = basedGame(a); return game ? `<div class="based">${DISC_S}<span>${htmlFill(t('Based on {game}'), { game })}</span></div>` : ''; }
// Settings → Auto-Install: a finished download goes straight on to its setup. On
// unless the player turned it off (settings saved before the switch existed have no value).
const autoInstall = () => S.settings.auto_install !== false;
// Settings → Update All Games Automatically, or the game's own Update automatically. A game turned
// off in its own Manage tab while Settings has it on is remembered apart (ui.auto_update_skip), so
// that one game waits for the player; Pause Updates is different: it hides the update altogether.
// A local build has no releases to update from, so it never updates.
const autoUpdateAll = () => !!S.settings.auto_update_all;
const autoUpSkipped = () => new Set(((S.settings.ui || {}).auto_update_skip || []).filter((x) => typeof x === 'string'));
function autoUpdates(id) {
  const g = S.library[id];
  if (!g || g.local) return false;
  if (g.auto_update) return true;
  return autoUpdateAll() && !autoUpSkipped().has(id);
}
// Settings → Update Every Game's Mods Automatically, or the game's own switch at the bottom of its
// Mods tab: the same rules as autoUpdates, with a skip list of its own (ui.mods_auto_skip).
const modsAutoAll = () => !!S.settings.mods_auto_all;
const modsAutoSkipped = () => new Set(((S.settings.ui || {}).mods_auto_skip || []).filter((x) => typeof x === 'string'));
function modsAuto(id) {
  const g = S.library[id];
  if (!g) return false;
  if (g.mods_auto) return true;
  return modsAutoAll() && !modsAutoSkipped().has(id);
}
// The line under a game's own switch, on both Mods pages.
function modsAutoSub() {
  if (modsAutoAll()) return t('On for every game in Settings. Off here: this game\'s mods wait.');
  return t('New versions of this game\'s mods install on their own while it\'s closed.');
}
// Easy Setup's answer for a game, worked out by the core (game_setup's status): {ready, reason,
// detail}, or null until it's loaded. Play, the game's page and Big Picture all go by it, so a game
// built from the player's copy, or their own build, never reads as not set up.
const setupStatus = (id) => { const su = S.setup[id]; return su && su !== 'loading' && su.status ? su.status : null; };
// Whether the Game settings tab has anything in it: a game's setup file can do other things only
// (how it starts, its saves, its mods), and an empty tab looks broken.
const hasSettings = (id) => { const su = S.setup[id]; return !!su && su !== 'loading' && !!(su.needs || su.settings.length || su.actions.length); };
// An Easy Setup game that isn't set up: its main button is Set up instead of Play.
// One game of several is set up as its recomp is (feedsCopy), with its own status.
const easyNotReady = (id) => { const st = setupStatus(id); return S.easy.has(parentId(id)) && !!st && !st.ready && !st.changed; };
// Its update changed how it's built (prepare.version): it's set up, and needs a new build to finish
// the update. Play stays Play, with a line under it, and opens the update window (update-build.js).
// The core's status alone says it: a game the player sets up their own way is never `changed`.
const updateBuildDue = (id) => { const st = setupStatus(id); return !!st && !st.ready && !!st.changed; };
// Built from the player's copy, which isn't where it was anymore: the core says the game plays
// without it, so its copy rows say so (desktop and Big Picture) instead of asking for it.
// After an update, one built again from what its setup step kept doesn't need the copy either.
const copyNotNeeded = (id) => { const su = S.setup[id], st = setupStatus(id); return !!(su && su !== 'loading' && !su.copy && st && ((st.ready && st.reason === 'built') || (updateBuildDue(id) && st.detail === 'kept'))); };
const copyGoneText = (id) => updateBuildDue(id) ? t('Your copy isn\'t needed: it\'s built again from what it kept last time.') : tf('Your copy isn\'t here anymore. {name} doesn\'t need it: it\'s already built.', { name: (byId(id) || S.library[id] || { name: id }).name });
// The launcher hands the player's copy to the game: Easy Setup, as the core says (S.easy, from
// game_support), and not skipped. Otherwise the game asks for it itself on its first start.
// A game of a multi-game recomp is set up as its recomp is.
// (Never on Android: a game there is an app that keeps its own files, out of the launcher's reach.)
const feedsCopy = (a) => S.os !== 'android' && S.easy.has(a.parent || a.id);
// Turnkey: the launcher sets it up for the player, with no setup steps on its first start.
const turnkey = (a) => !!a && !a.soon && feedsCopy(a);
// A game shown as an Easy Setup game (the tile badge and game page tag, the Easy Setup filter, the
// Ready to Play and Drop in Your Copy rows, and the sorting that puts them first; desktop and Big
// Picture): one the launcher sets up whose setup is the project's own file or our profile turned
// on for it by hand (the core's `tag`), never an older profile of ours. Those still set up the same
// way (turnkey); they just aren't shown as Easy Setup games.
const easyTag = (a) => turnkey(a) && !!(supOf(a) || {}).tag;
// Easy Setup recomps first, each group in the order it had. Nothing is left out.
const turnkeyFirst = (list) => [...list.filter(easyTag), ...list.filter((a) => !easyTag(a))];
// Games added to the Library without installing them yet (like a store's library): id → when.
// Text Size: the whole window zoomed, like a browser's zoom, and kept for next time.
const UI_SCALES = [0.9, 1, 1.1, 1.25, 1.5];
// Never picked a size: 110% on a computer, 100% on phones and tablets (kept in step with
// TEXT_SIZE_DEFAULT in lib.rs). A size someone picked, 100% too, is kept.
const uiScaleDefault = () => (S.os === 'android' || S.os === 'ios' ? 1 : 1.1);
const uiScale = () => { const v = Number(((S.settings && S.settings.ui) || {}).ui_scale); return UI_SCALES.includes(v) ? v : uiScaleDefault(); };
// A Mac draws its window buttons itself, at one size whatever Text Size is: the page is told the zoom
// it's shown at, so what sits beside them stays lined up (app.css, body.mac). 0.93 is TEXT_SIZE_BASE
// in lib.rs.
function paintMacZoom() {
  if (S.os === 'macos') document.body.style.setProperty('--zoom', uiScale() * 0.93);
}
async function setUiScale(v) {
  if (!UI_SCALES.includes(v)) return;
  try { await invoke('set_ui_scale', { scale: v }); } catch (e) { return fail(e); }
  await saveUi({ ui_scale: v }, true);
  render(true);
}
// Ctrl with + or - steps through the sizes, Ctrl+0 goes back to the default size.
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !S.settings) return;
  const i = UI_SCALES.indexOf(uiScale());
  const to = ['+', '='].includes(e.key) ? UI_SCALES[Math.min(i + 1, UI_SCALES.length - 1)] : e.key === '-' ? UI_SCALES[Math.max(i - 1, 0)] : e.key === '0' ? uiScaleDefault() : null;
  if (to == null) return;
  e.preventDefault();
  if (to !== uiScale()) setUiScale(to);
});
const saved = () => ((S.settings && S.settings.ui) || {}).saved || {};
const isSaved = (id) => !!saved()[id];
// Games only a scan of the player's folders put in the Library, not the player.
const foundOnly = (id) => (((S.settings && S.settings.ui) || {}).found_saved || []).includes(id);
// Whether a game stays in the Library, under Not Installed, once it's uninstalled: it does when the
// player put it there (Add to Library, Save, their account or its setup). One a scan found leaves
// with its files (keepOut). What Uninstall says it does comes from here, so it can't drift.
const staysInLibrary = (id) => isSaved(id) && !!byId(id) && !foundOnly(id);
const PLUS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
async function addToLibrary(id) {
  // Added by the player: it stays, whatever a scan finds later.
  const mine = (((S.settings.ui || {}).found_saved) || []).filter((x) => x !== id);
  const skip = (((S.settings.ui || {}).found_skip) || []).filter((x) => x !== id);
  await saveUi({ saved: Object.assign({}, saved(), { [id]: Math.floor(Date.now() / 1000) }), found_saved: mine, found_skip: skip }, true);
  libSend(id, true);
  const a = byId(id);
  render(true);
  if (a && a.soon) return toast(tf('{name} is saved. We\'ll let you know when it comes out.', { name: a.name }));
  // A computer's game saved from a phone (PC Discovery, phone.js): it's for the PC launcher.
  if (a && a.pc_only) return toast(S.account && S.account.signedIn ? tf('{name} is saved. It\'s in your Library on your PC.', { name: a.name }) : tf('{name} is saved. Sign in to find it on your PC too.', { name: a.name }));
  toast(tf('{name} is in your Library. Install it whenever you like.', { name: a ? a.name : id }));
}
async function removeFromLibrary(id) {
  const s2 = Object.assign({}, saved());
  delete s2[id];
  // A look at the player's games doesn't put it back.
  const skip = [...new Set([...(((S.settings.ui || {}).found_skip) || []), id])];
  await saveUi({ saved: s2, found_skip: skip }, true);
  libSend(id, false);
  // One added by its link goes away altogether.
  const a = byId(id);
  if (a && a.custom && !S.library[id]) { await invoke('remove_github', { id }).catch(() => {}); if (S.arts) delete S.arts[id]; await loadCatalog(false); }
  render(true);
}
// The player's saved ("Not installed") choices go with the account when signed in, the same list as the
// website's library: merged with this PC's on sign-in, each save and unsave sent as it happens, and
// read again when the launcher opens and every 10 minutes. Signed out, it's this PC's own list.
// Games a scan of the player's folders found, and installed games, stay per PC. Each change waits
// in a queue, kept with the settings, until the website's list shows it: a launcher closed before
// the website answered, or an answer that didn't take, never loses a game the player added.
const accountId = () => (S.account && S.account.signedIn && S.account.user ? String(S.account.user.uid || S.account.user.username || '') : '');
async function libSend(id, on) {
  if (!accountId()) return;
  await libQueue([{ id, on }]);
  invoke('library_push', { games: [id], on }).catch(() => {});
}
// The website's list with the changes it doesn't show yet laid over it.
const libMerge = (remote, queue, local) => {
  const next = Object.assign({}, remote);
  for (const x of queue) {
    if (x.on) next[x.id] = local[x.id] || next[x.id] || Math.floor(Date.now() / 1000);
    else delete next[x.id];
  }
  return next;
};
// The queued changes the website's list doesn't show yet.
const libPending = (remote, queue) => queue.filter((x) => (x.on ? !remote[x.id] : !!remote[x.id]));
async function libQueue(items) {
  const ui = (S.settings && S.settings.ui) || {};
  const q = (ui.lib_queue || []).filter((x) => !items.some((y) => y.id === x.id)).concat(items);
  await saveUi({ lib_queue: q }, true);
}
async function libPushAll(ids, on) {
  for (let i = 0; i < ids.length; i += 500) await invoke('library_push', { games: ids.slice(i, i + 500), on });
}
async function libSync() {
  const uid = accountId();
  if (!uid || (S.account && S.account.offline) || S.libSyncing) return;
  S.libSyncing = true;
  try {
    const ui = (S.settings && S.settings.ui) || {};
    const queue = () => { const q = ((S.settings && S.settings.ui) || {}).lib_queue; return Array.isArray(q) ? q : []; };
    // Changes the website's list doesn't show yet go (again) first.
    const q = queue();
    if (q.length) {
      await libPushAll(q.filter((x) => x.on).map((x) => x.id), true);
      await libPushAll(q.filter((x) => !x.on).map((x) => x.id), false);
    }
    const r = await invoke('library_pull');
    const now = Math.floor(Date.now() / 1000);
    const remote = Object.fromEntries(((r && r.saved) || []).filter((x) => x && typeof x.id === 'string').map((x) => [x.id, Number(x.at) || now]));
    let base = remote;
    if (ui.lib_synced !== uid) {
      // Only explicit choices go up. Automatic discoveries follow this PC's scans.
      const found = new Set(((S.settings.ui || {}).found_saved) || []);
      const local = Object.fromEntries(Object.entries(saved()).filter(([id]) => !found.has(id)));
      const up = Object.keys(local).filter((id) => !remote[id]);
      if (up.length) {
        // Keep first-sign-in additions until the website lists them, just like later additions.
        await libQueue(up.map((id) => ({ id, on: true })));
        await libPushAll(up, true);
      }
      base = Object.assign({}, remote, local);
    }
    // Read again just before writing: a game added while the website answered is in the queue.
    const pending = libPending(remote, queue());
    const next = libMerge(base, pending, saved());
    // A scan may have finished while the request waited: what it added stays on this PC. A game
    // also saved on the account is the player's own choice from now on, and scans leave it alone.
    const current = saved();
    const foundNow = (((S.settings.ui || {}).found_saved) || []).filter((id) => !remote[id]);
    for (const id of foundNow) { if (current[id]) next[id] = current[id]; }
    const before = Object.keys(current).sort().join('|');
    await saveUi({ saved: next, found_saved: foundNow, lib_synced: uid, lib_queue: pending }, true);
    if (Object.keys(next).sort().join('|') !== before && ['library', 'home'].includes(S.view)) render(true);
  } catch (e) { /* the website can't be reached: this PC's list stays, and it's tried again later */ } finally { S.libSyncing = false; }
}
// Playtime kept with the account: this PC's time goes up and every PC's total comes back for the
// game pages (games.js). All of this PC's time goes up after signing in and then once a day; after
// a session, just that game's. Signed out, or the website can't say, it's this PC's own numbers.
const PLAY_FULL_EVERY = 24 * 3600;
// True when the totals the pages show changed, so the caller draws again.
async function playSync(ids) {
  const before = JSON.stringify(S.cloudPlay || null);
  const uid = accountId();
  if (!uid || (S.account && S.account.offline)) {
    S.cloudPlay = null;
    return before !== 'null';
  }
  const ui = S.settings.ui || {};
  const now = Math.floor(Date.now() / 1000);
  const fullDue = ui.play_synced !== uid || now - (Number(ui.play_full_at) || 0) >= PLAY_FULL_EVERY;
  try {
    const all = !ids && fullDue;
    const sent = await invoke('playtime_push', { games: all ? null : ids || [] });
    if (all && sent) await saveUi({ play_synced: uid, play_full_at: now }, true);
    const r = await invoke('playtime_pull');
    S.cloudPlay = r && typeof r === 'object' ? { games: r.games || {}, titles: r.titles || {} } : null;
  } catch (e) { /* this PC's own numbers stay */ }
  return JSON.stringify(S.cloudPlay || null) !== before;
}
// The account's library, play time, sponsor spots and Home blocks, asked again every 30 minutes,
// and only while the window is in front: a launcher left open behind other windows all day asked
// every 10 minutes, and thousands of those were most of the website's load (2026-12-02). Coming
// back to the window after that long asks at once, so nothing looks stale when it's seen.
const SYNC_EVERY = 30 * 60e3;
let syncedAt = Date.now();
function periodicSync() {
  if (Date.now() - syncedAt < SYNC_EVERY) return;
  syncedAt = Date.now();
  libSync();
  playSync().then((changed) => changed && render(true));
  sponsSync();
  homeSync();
}
setInterval(() => { if (windowInFront()) periodicSync(); }, 60e3);
addEventListener('focus', periodicSync);
// Sponsor spots in the app for this account, from the website (Sponsors in the admin). Home shows
// one between Ready to Play and Recently Updated when there is one, unless Show sponsored content is
// off (sponsOff).
async function sponsSync() {
  const before = JSON.stringify(S.spons || []);
  let s = [];
  if (accountId() && !(S.account && S.account.offline)) {
    try { const r = await invoke('spons_mine'); s = r && Array.isArray(r.s) ? r.s.filter((x) => x && x.id && x.img) : []; } catch (e) { s = []; }
  }
  S.spons = s;
  if (JSON.stringify(s) !== before && S.view === 'home') render(true);
}
const sponsFor = (slot) => (S.spons || []).find((x) => x.slot === slot) || null;
// Show sponsored content off in Settings (desktop or Big Picture): no sponsor spot or banner on
// Home in either view, and no partner store card on game pages.
const sponsLocalOff = () => !!((S.settings || {}).ui || {}).hide_buy;
// Off for the signed-in account on recomplauncher.com (its Account page): off here too, on every PC,
// and the switch in Settings is hidden, since the account is where it's changed. The last answer is
// kept with the account, so it holds while the website can't be reached.
const sponsAccountOff = () => !!(S.account && S.account.signedIn && S.account.user && S.account.user.sponsored === false);
const sponsOff = () => sponsLocalOff() || sponsAccountOff();
function sponsBand(slot) {
  const x = sponsFor(slot);
  if (!x || sponsOff()) return '';
  const img = /^https?:/i.test(x.img) ? x.img : SITE + x.img;
  return `<section class="shelf sp-band"><button type="button" class="sp-tile" data-act="sp-go" data-id="${esc(String(x.id))}" data-sp="${esc(String(x.id))}" aria-label="${esc(x.alt || '')}"><img src="${esc(media(img))}" alt="${esc(x.alt || '')}" loading="lazy" decoding="async"><span class="sp-tag">${esc(x.house ? t('From us') : t('Sponsored'))}</span></button></section>`;
}
// One view per spot per launch, once it's on screen (on Home, or Big Picture's Home).
const SP_SEEN = new Set();
let spObs = null;
function sponsWatch() {
  if (!('IntersectionObserver' in window)) return;
  if (!spObs) spObs = new IntersectionObserver((list) => {
    for (const en of list) {
      if (!en.isIntersecting) continue;
      spObs.unobserve(en.target);
      const id = Number(en.target.dataset.sp);
      if (!id || SP_SEEN.has(id)) continue;
      SP_SEEN.add(id);
      invoke('spons_seen', { id }).catch(() => {});
    }
  }, { threshold: 0.5 });
  for (const el of $$('[data-sp]')) spObs.observe(el);
}
// A folder with ROMs or game backups, picked by the player (with a controller in Big Picture), then
// looked through for games that have a recomp.
async function addRomFolder() {
  const p = await pickFile({ title: t('A folder with your ROMs or game backups'), directory: true }).catch(fail);
  if (!p) return;
  await saveSettings({ rom_dirs: uniq([...(S.settings.rom_dirs || []), typeof p === 'string' ? p : p.path]) });
  return scanRoms();
}
// Which folder gets the console folders: the ROM folders listed in Settings, each with whether it
// can take them (the core says: empty, or holding only console folders made before), and a way to
// add an empty one. Resolves to 'dir:<path>', 'pick' or null.
async function pickTreeFolder() {
  const dirs = S.settings.rom_dirs || [];
  const states = dirs.length ? (await invoke('console_folders_targets', { folders: dirs }).catch(fail)) || [] : [];
  const SAY = {
    empty: t('Empty'),
    consoles: t('Has console folders. The missing ones are added.'),
    files: t('Has files in it, so it can\'t be used.'),
    drive: t('A whole drive. Use a folder on it.'),
    missing: t('Not found. Is its drive connected?'),
  };
  const ok = (s) => s.state === 'empty' || s.state === 'consoles';
  const card = (s, i) => (ok(s)
    ? `<button type="button" class="pick-card pick-btn" data-x="d${i}"><b class="path">${esc(s.dir)}</b><span>${esc(SAY[s.state])}</span></button>`
    : `<div class="pick-card off" aria-disabled="true"><b class="path">${esc(s.dir)}</b><span>${esc(SAY[s.state] || '')}</span></div>`);
  const none = states.some(ok) ? '' : `<p class="muted">${esc(dirs.length ? t('None of your ROM folders is empty. Add an empty one to make them in.') : t('You have no ROM folders yet. Add an empty one to make them in.'))}</p>`;
  const title = t('Where Should the Console Folders Go?');
  const html = `<h2>${esc(title)}</h2><p>${esc(t('A folder for each console, in one of your ROM folders. It has to be empty, so nothing you already have gets mixed in.'))}</p>${none}
    <div class="pick-list">${states.map(card).join('')}<button type="button" class="pick-card pick-btn" data-x="pick"><b>${esc(t('Add an Empty Folder…'))}</b><span>${esc(t('Pick or make an empty folder. It joins your ROM folders.'))}</span></button></div>`;
  return new Promise((res) => {
    let picked = null;
    const box = modal(html, (x, close) => {
      const k = x.dataset.x, s = k && k[0] === 'd' ? states[Number(k.slice(1))] : null;
      if (k === 'pick') picked = 'pick';
      else if (s) picked = 'dir:' + s.dir;
      else return;
      close();
    }, title);
    new MutationObserver((m, o) => { if (!box.isConnected) { o.disconnect(); res(picked); } }).observe(document.body, { childList: true });
  });
}
// Create Console Folders: a folder for each console in an empty folder (one of the player's ROM
// folders, or a new one they add). The core checks it's empty again, makes them and says what the
// ROM folders become, so a folder already listed is never scanned twice.
async function makeConsoleFolders() {
  const where = await pickTreeFolder();
  if (!where) return;
  let dir = where.startsWith('dir:') ? where.slice(4) : '';
  if (where === 'pick') {
    const p = await pickFile({ title: t('An empty folder for your console folders'), directory: true }).catch(fail);
    if (!p) return;
    dir = typeof p === 'string' ? p : p.path;
    const [st] = (await invoke('console_folders_targets', { folders: [dir] }).catch(fail)) || [];
    if (!st) return;
    if (st.state !== 'empty' && st.state !== 'consoles') return toast(t('That folder has files in it. Pick an empty one, or make a new folder in the picker.'), true);
  }
  const made = await invoke('console_folders_make', { dir }).catch(fail);
  if (!made) return;
  // Looked through only when the list changed: new console folders are empty. What was made is
  // said last, so the scan's own message doesn't cover it.
  const listed = S.settings.rom_dirs || [];
  if (made.rom_dirs.length !== listed.length || made.rom_dirs.some((d, i) => d !== listed[i])) {
    await saveSettings({ rom_dirs: made.rom_dirs });
    await scanRoms();
  }
  const folders = made.failed.join(', ');
  if (folders) toast(tf('Couldn\'t make {folders} in {dir}. The other console folders are there.', { folders, dir }));
  else toast(tf('Console folders made in {dir}.', { dir }));
}
// The folder names the scanner reads a console from, by console, from the core's own list, so
// what this shows is what it follows.
async function consoleFolderNames() {
  const list = (await invoke('console_folder_names').catch(fail)) || [];
  const byConsole = new Map(), names = {};
  for (const f of list) { byConsole.set(f.console, [...(byConsole.get(f.console) || []), f.name]); names[f.console] = f.label; }
  // "playstation" is the one name that fits two consoles. The catalog's names first, as everywhere
  // else; the core's when it isn't loaded (offline, or before it comes).
  const label = (c) => (c === 'playstation' ? t('PlayStation or PlayStation 2') : c === 'arcade' ? t('Arcade') : originName(c) !== c ? originName(c) : names[c] || c);
  const rows = [...byConsole].map(([c, names]) => `<li><b>${esc(label(c))}</b> <span class="muted">${esc(names.join(', '))}</span></li>`).join('');
  const how = t('The launcher reads what a file is from the file itself. A folder\'s name only decides for a disc it can\'t read inside (like a .chd), for a disc two consoles share (Xbox and Xbox 360, PlayStation and PlayStation 2), for arcade sets, and for an Atari 2600 .bin or .rom and a Genesis / Mega Drive .bin. Any part of a folder\'s name can say it, in any case; a Switch folder has to be named exactly.');
  const carts = t('Other cartridge games are known by their file type, so their folders can have any name.');
  await ask(t('Console Folder Names'), `<p>${esc(how)}</p><ul class="lacks">${rows}</ul><p class="muted">${esc(carts)}</p>`, [{ label: t('Close'), v: null, main: true }]);
}
// Brought in from a folder where it already plays, or played a while already (one session of two
// minutes or more): whatever it needed set up, by Easy Setup or by hand, is in place.
const playsAlready = (g) => !!g && (!!g.files_in_place || (g.sessions || []).some((x) => Array.isArray(x) && x[1] >= 120));
// Where a recomp lives: GitHub, GitLab for a project kept as gitlab:group/project, SourceForge
// for sourceforge:<name>, or a Forgejo server for forgejo:<server>/<owner>/<name>.
const isLab = (repo) => /^gitlab:/i.test(String(repo || ''));
// A release's version as shown: "v1.2" for a number, a build name ("nightly-80-…") as it is.
const verText = (v) => { const s = String(v || '').replace(/^v(?=\d)/i, ''); return /^\d/.test(s) ? 'v' + s : s; };
window.verText = verText;
// Big Picture's monitor: the saved choice among those connected (one saved by its name alone still
// counts), else none (the main display), and how each one is named here.
const monitorPicked = (list, cur) => (cur ? (list || []).find((m) => m.id === cur || m.id.startsWith(`${cur}|`) || m.name === cur) : null) || null;
const monitorName = (m) => `${tf('Monitor {num}', { num: m.number || 1 })} · ${m.width} × ${m.height}${m.is_primary ? ' · ' + t('Main') : ''}`;
window.monitorPicked = monitorPicked;
window.monitorName = monitorName;
const isSF = (repo) => /^sourceforge:/i.test(String(repo || ''));
const isFJ = (repo) => /^forgejo:[^/]+\/[^/]+\/[^/]+$/i.test(String(repo || ''));
const sfName = (repo) => String(repo).slice(12);
// A Forgejo project's server/owner/name, and its server alone (what its links are labelled with).
const fjPath = (repo) => String(repo).slice(8);
const fjServer = (repo) => fjPath(repo).split('/')[0];
const hostName = (repo) => (isSF(repo) ? 'SourceForge' : isLab(repo) ? 'GitLab' : isFJ(repo) ? fjServer(repo) : 'GitHub');
// Stars are counted by whichever site hosts the project, so the label names that site. SourceForge has none.
const starsLabel = (repo) => (isLab(repo) ? t('Stars on GitLab') : isFJ(repo) || isSF(repo) ? tf('Stars on {host}', { host: hostName(repo) }) : t('Stars on GitHub'));
const starsText = (a) => (a.stars && !isSF(a.repo) ? fmtN(a.stars) : '');
const repoHome = (repo) => isSF(repo) ? `https://sourceforge.net/projects/${sfName(repo)}/` : isLab(repo) ? `https://gitlab.com/${String(repo).slice(7)}` : isFJ(repo) ? `https://${fjPath(repo)}` : `https://github.com/${repo}`;
const repoIssues = (repo) => isSF(repo) ? `https://sourceforge.net/projects/${sfName(repo)}/support` : isLab(repo) ? `${repoHome(repo)}/-/issues/new` : isFJ(repo) ? `${repoHome(repo)}/issues` : `https://github.com/${repo}/issues`;
const repoFiles = (repo) => isSF(repo) ? `https://sourceforge.net/projects/${sfName(repo)}/files/` : isLab(repo) ? `${repoHome(repo)}/-/releases` : isFJ(repo) ? `${repoHome(repo)}/releases` : `https://github.com/${repo}/releases`;
// "View on GitHub", or on whichever site the project is on (a Forgejo project's server by name).
const viewOn = (repo) => (isSF(repo) ? t('View on SourceForge') : isFJ(repo) ? tf('View on {host}', { host: fjServer(repo) }) : hostName(repo));
// Where Report a problem goes: the catalog's own link when it gives one (https), else the project's.
const reportUrl = (a) => (a && /^https:\/\//i.test(String(a.report_url || '')) ? String(a.report_url) : repoIssues(a.repo));
// project_gone in the catalog: the project's page doesn't exist any more (players get the store's kept
// copy). A button that would open it is greyed out with a line saying why; one whose link goes
// somewhere else (a report_url of its own) stays as it is.
function goneLine(a, url) {
  if (!a || !a.project_gone || !a.repo) return '';
  const home = repoHome(a.repo).replace(/\/$/, '');
  if (!`${url}/`.startsWith(`${home}/`)) return '';
  return tf('This project is no longer on {host}.', { host: hostName(a.repo) });
}
// Such a button in a window: greyed out, with the line under its name.
const goneButton = (cls, label, gone) => `<button type="button" class="${cls} has-why" disabled><span>${esc(label)}<small>${esc(gone)}</small></span></button>`;
// no_reports in the catalog: its developer doesn't take reports for games run from a launcher. Nothing
// points players to them or to us: the crash window says so in red and offers nowhere to send it.
const noReports = (a) => !!(a && a.no_reports);
window.isSF = isSF;
window.isFJ = isFJ;
window.repoFiles = repoFiles;
// A Coming soon game announced before it has a project: the post to follow it on (https only), and
// the button's name for it.
const followLink = (a) => (a && !a.repo && /^https:\/\/[^\s/]+\//i.test(String(a.follow || '')) ? String(a.follow) : '');
const onX = (url) => /^https:\/\/(?:[a-z0-9-]+\.)?(?:x|twitter)\.com\//i.test(String(url || ''));
const followLabel = (url) => (onX(url) ? t('Follow It on X') : t('Follow It'));
window.onX = onX;
window.followLink = followLink;
window.followLabel = followLabel;
// A link to a project: GitHub's mark for GitHub, a plain branch for anywhere else.
const BRANCH_S = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 7.2v9.6M18 10.2c0 4-6 3.4-11 6.6"/></svg>';
window.repoHome = repoHome;
const DISC_S = '<svg class="disc" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>';
const DISC_L = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M12 6a6 6 0 0 1 6 6" opacity=".5"/></svg>';
const CHEV_L = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>';
const CHEV_R = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
const SEARCH = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
// An open folder: Locate Installed, a recomp the player already has in a folder.
const FOLDER_OPEN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17.5V7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h7.5A1.5 1.5 0 0 1 20 9.5V11"/><path d="M3 17.5 5.4 12a1.5 1.5 0 0 1 1.4-1H21a1 1 0 0 1 .9 1.4l-2.3 5.7a1.5 1.5 0 0 1-1.4.9H4.5A1.5 1.5 0 0 1 3 17.5z"/></svg>';
const XMARK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
const MINMARK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12"/></svg>';
const CHECK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
const aiUses = (a) => { const w = ((a.ai && a.ai.uses) || ['code']).map((u) => (AI_USE[u] ? t(AI_USE[u]) : u)); try { return new Intl.ListFormat(curLocale(), { type: 'conjunction' }).format(w); } catch (e) { return w.join(', '); } };

function toast(msg, bad, html, ms) {
  const box = $('#toasts');
  if (!box) return;
  if ([...box.children].some((el) => el.dataset.msg === String(msg))) return;
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.dataset.msg = String(msg);
  if (html) el.innerHTML = html; else el.textContent = msg;
  box.append(el);
  while (box.children.length > 3) box.firstElementChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, ms || (bad ? 7000 : 3800));
}
// "Checking for updates…" at the bottom, then what it found, in the same spot.
async function checkLauncher(btn) {
  const box = $('#toasts');
  if (!box || box.querySelector('.toast.checking')) return;
  if (btn) btn.disabled = true;
  const el = document.createElement('div');
  el.className = 'toast checking';
  el.setAttribute('role', 'status');
  el.innerHTML = `<i class="spin" aria-hidden="true"></i><span>${esc(t('Checking for updates…'))}</span>`;
  box.append(el);
  const t0 = Date.now();
  let v = null, bad = false;
  // Asks the site once a minute at most; a second press within it reads the answer just given.
  const ask = Date.now() - (S.selfCheckedAt || 0) >= 60e3;
  if (ask) S.selfCheckedAt = Date.now();
  try { v = await invoke('launcher_update', { force: ask }); } catch { bad = true; }
  if (!v && offNow()) bad = true;
  await new Promise((r) => setTimeout(r, Math.max(0, 900 - (Date.now() - t0))));
  if (btn) btn.disabled = false;
  // Found one when asked: the update window on the desktop, so it can be installed right there.
  if (v) { el.remove(); return document.body.classList.contains('tv-on') ? updateToast(v) : updateStart(v); }
  el.classList.add('found');
  el.classList.toggle('bad', bad);
  el.innerHTML = bad ? `<span>${esc(t('Couldn\'t check for updates right now.'))}</span>` : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg><span>${esc(t('You have the newest RecompLauncher.'))}</span>`;
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 3600);
}
// Smart App Control stopped a program because it isn't signed. What it stopped differs by place;
// what the player can do about it is the same, except that the game's developer can't sign a program
// the player put in the launch options.
const UNSIGNED_SAID = {
  GAME: N_('Smart App Control blocked {file}, because it isn\'t signed.'),
  WRAPPER: N_('Smart App Control blocked {file}, because it isn\'t signed. It\'s set in this game\'s launch options: remove it there to play.'),
  SETUP: N_('Smart App Control blocked {file}, this game\'s setup program, because it isn\'t signed.'),
  CRASH: N_('Smart App Control (or an app policy on this PC) blocked this recomp, because it isn\'t signed.'),
};
const UNSIGNED_SIGN = N_('Ask the game\'s developer to sign it.');
const UNSIGNED_OFF = N_('Or turn Smart App Control off in Windows Security → App & browser control → Smart App Control settings, since Windows can\'t allow just one program. On a work or school PC, ask whoever manages it.');
function unsignedText(place, file, say = tf) {
  const said = say(UNSIGNED_SAID[place], { file });
  if (place === 'WRAPPER') return `${said} ${say(UNSIGNED_OFF)}`;
  return `${said} ${say(UNSIGNED_SIGN)} ${say(UNSIGNED_OFF)}`;
}
// The core's code for it (GAME_UNSIGNED|<file>, and the same for WRAPPER and SETUP) in words. ''
// for any other error.
function unsignedSaid(e, say = tf) {
  const m = String(e && e.message ? e.message : e).match(/^(GAME|WRAPPER|SETUP)_UNSIGNED\|(.*)$/);
  return m ? unsignedText(m[1], m[2], say) : '';
}
// The program the player starts the game through (launch options, before %command%) didn't start: the
// core sends which way it failed, its name and the system's own words (wrapper_error in lib.rs).
// '' for any other error, and for a block by Smart App Control (unsignedSaid).
const WRAPPER_SAID = {
  MISSING: N_('{wrapper} isn\'t on this PC. It\'s set in this game\'s launch options: install it, or remove it there.'),
  BLOCKED: N_('Windows Security blocked {wrapper}: it thinks the file is harmful. It\'s set in this game\'s launch options: if you trust it, allow it in Windows Security, or remove it from the launch options.'),
  DENIED: N_('Windows didn\'t let {wrapper} start. It\'s set in this game\'s launch options. Your antivirus may be blocking it: allow it there, or remove it from the launch options.'),
  MEMORY: N_('Windows ran out of memory to start {wrapper}, which is set in this game\'s launch options. Close other games and apps, then press Play again.'),
  FAILED: N_('Couldn\'t start {wrapper}, which is set in this game\'s launch options: {error}'),
};
// It started, then stopped with an error before the game ran (the "stopped" event's wrapper).
const WRAPPER_STOPPED = N_('{wrapper} stopped with code {code} before the game started. It\'s set in this game\'s launch options: check them, or remove it there to play without it.');
function wrapperSaid(e) {
  const m = String(e && e.message ? e.message : e).match(/^WRAPPER_([A-Z]+)\|([^|]*)(?:\|([^]*))?$/);
  return m && WRAPPER_SAID[m[1]] ? tf(WRAPPER_SAID[m[1]], { wrapper: m[2], error: m[3] || '' }) : '';
}
const fail = (e) => toast(unsignedSaid(e) || wrapperSaid(e) || t(String(e && e.message ? e.message : e).replace(/^[A-Z_]+\|/, '')), true);

// Markdown from README sections and release notes, made safe: HTML tags dropped, everything escaped,
// links opened in the browser. Tables come out as tables, and GitHub's note boxes ("> [!NOTE]") as
// boxes. foldTables: a table longer than a few rows starts folded (release notes' file lists).
const MD_ALERT = { note: N_('Note'), tip: N_('Tip'), important: N_('Important'), warning: N_('Warning'), caution: N_('Caution') };
// Notes and READMEs as Markdown with no HTML left in them. HTML links stay links, and a link made of
// a picture (a logo, a download button, even one laid over several lines) is named by the picture's
// alt text, or goes if it has none (or, with pics false, always: a one-line summary has no use for
// them). Every other tag goes, a tag cut short at the end too (the news keeps the first 1,200
// letters of a release's notes).
function mdText(src, pics = true) {
  const alt = (_, d, s) => (pics ? ` ${d != null ? d : s} ` : ' ');
  const words = (h) => h.replace(/<img\b[^>]*?\balt\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi, alt).replace(/<[^>]*>/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, d) => alt(_, d)).replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
  const text = String(src || '').replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<a\b[^>]*?\bhref\s*=\s*["'](https?:\/\/[^"'\s]+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi, (_, url, inner) => { const w = words(inner); return w ? `[${w}](${url})` : ''; })
    .replace(/\[((?:[^[\]]|!\[[^\]]*\])*)\]\((https?:\/\/[^)\s]+)\)/g, (m, inner, url) => {
      if (!/[<\n]|!\[/.test(inner)) return m;
      const w = words(inner);
      return w ? `[${w}](${url})` : '';
    })
    .replace(/<[^>]+>/g, '').replace(/<[a-z/!][^>]*$/i, '');
  return pics ? text : text.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
}
function md(src, githubMentions = false, opts = {}) {
  const inline = (s) => s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/(^|[\s(])_([^_\s][^_]*)_(?=[\s.,)!?]|$)/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="#" data-url="$2">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, '$1<a href="#" data-url="$2">$2</a>')
    // Link GitHub handles only in text, never inside an existing link, code or HTML attribute.
    .split(/(<a\b[^>]*>[\s\S]*?<\/a>|<code>[\s\S]*?<\/code>|<[^>]*>)/g)
    .map((part, i) => !githubMentions || i % 2 ? part : part.replace(/(^|[\s([{,:;!?])@([a-z\d](?:[a-z\d-]{0,37}[a-z\d])?)(?![\w\/-])/gi,
      '$1<a href="#" class="md-mention" data-url="https://github.com/$2">@$2</a>')).join('');
  const lines = esc(mdText(src)).split('\n');
  const out = []; let para = [], list = null, code = null;
  const flush = () => { if (para.length) out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; if (list) { out.push(`</${list}>`); list = null; } };
  // GitHub's tables: rows of cells split by |, the outer pipes optional, a line of dashes under the first.
  const isRow = (l) => l.includes('|');
  const isRule = (l) => l.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n];
    if (code !== null) { if (/^\s*```/.test(raw)) { out.push('<pre><code>' + code.join('\n') + '</code></pre>'); code = null; } else code.push(raw); continue; }
    if (/^\s*```/.test(raw)) { flush(); code = []; continue; }
    const l = raw.trimEnd();
    let m;
    if (!l.trim()) { flush(); continue; }
    // A table: a row of cells, the line of dashes under it, then rows until the pipes stop.
    if (isRow(l) && n + 1 < lines.length && isRule(lines[n + 1])) {
      flush();
      const head = cells(l), rows = [];
      n += 2;
      while (n < lines.length && /\|/.test(lines[n]) && lines[n].trim()) { rows.push(cells(lines[n])); n++; }
      n--;
      const table = `<div class="md-table"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => `<td>${r[k] || ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      out.push(opts.foldTables && rows.length > 3 ? `<details class="md-fold"><summary>${esc(tn(rows.length, 'A table of 1 row', 'A table of {n} rows'))}</summary>${table}</details>` : table);
      continue;
    }
    if ((m = l.match(/^\s{0,3}(#{1,6})\s+(.*)$/))) { flush(); const h = Math.min(4, m[1].length + 1); out.push(`<h${h}>${inline(m[2].replace(/#+$/, ''))}</h${h}>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); continue; }
    if ((m = l.match(/^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/))) {
      if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; }
      const kind = m[1] ? 'ol' : 'ul';
      if (list !== kind) { if (list) out.push(`</${list}>`); out.push(`<${kind}>`); list = kind; }
      out.push('<li>' + inline(m[2].replace(/^\[[ xX]\]\s*/, '')) + '</li>');
      continue;
    }
    // A quote, all its lines together; GitHub's "> [!NOTE]" on its first line makes it a note box.
    if (/^\s*&gt;/.test(l)) {
      flush();
      const body = [];
      while (n < lines.length && /^\s*&gt;/.test(lines[n])) { body.push(lines[n].replace(/^\s*&gt;\s?/, '').trimEnd()); n++; }
      n--;
      const kind = (body[0] || '').match(/^\[!(note|tip|important|warning|caution)\]\s*$/i);
      // A heading inside it ("> ## Please read") is a bold line of its own, not "##" in the text.
      const text = (kind ? body.slice(1) : body).reduce((acc, x) => {
        const h = x.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
        if (h) acc.push(Object.assign([h[1]], { head: true }), []);
        else if (!x.trim()) acc.push([]);
        else acc[acc.length - 1].push(x.trim());
        return acc;
      }, [[]]).filter((x) => x.length).map((x) => (x.head ? `<p><b>${inline(x[0])}</b></p>` : '<p>' + inline(x.join(' ')) + '</p>')).join('');
      out.push(kind ? `<div class="md-alert ${kind[1].toLowerCase()}"><b>${esc(t(MD_ALERT[kind[1].toLowerCase()]))}</b>${text}</div>` : `<blockquote>${text}</blockquote>`);
      continue;
    }
    if (list && /^\s{2,}/.test(raw)) { out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ' ' + inline(l.trim()) + '</li>'); continue; }
    if (list) { out.push(`</${list}>`); list = null; }
    para.push(l.trim());
  }
  if (code !== null) out.push('<pre><code>' + code.join('\n') + '</code></pre>');
  flush();
  return out.join('');
}

// Titles never wrap or get cut off: a long one gets smaller, then its short form ("Banjo" for
// "Banjo: Recompiled"), then smaller still; past that its end fades and the line glides across on hover.
const shortName = (n) => String(n).replace(/[\s:-]+(recompiled|recompilation|recomp|pc port|port|decomp(ilation)?|for pc|pc)$/i, '').trim();
function fitOne(el) {
  if (el.dataset.full) el.textContent = el.dataset.full;
  el.style.fontSize = '';
  el.classList.remove('long');
  const w = el.clientWidth;
  if (!w) return;
  const base = parseFloat(getComputedStyle(el).fontSize);
  const shrink = (floor) => { let size = parseFloat(el.style.fontSize) || base; while (el.scrollWidth > w + 0.5 && size > floor) { size -= 0.5; el.style.fontSize = size + 'px'; } };
  shrink(13);
  if (el.scrollWidth > w + 0.5 && el.dataset.short) { el.textContent = el.dataset.short; el.style.fontSize = ''; shrink(13); }
  shrink(11.5);
  const over = el.scrollWidth - w;
  if (over > 0.5) {
    const txt = el.textContent;
    el.classList.add('long');
    el.innerHTML = `<span class="glide">${esc(txt)}</span>`;
    el.style.setProperty('--shift', -Math.ceil(over + 8) + 'px');
    el.style.setProperty('--glide', Math.max(1.2, over / 40).toFixed(2) + 's');
  }
}
// Puts back what an earlier fit changed (writes only), then measures every title at once (one
// layout for all of them), and fits only the ones that don't fit.
function fitBatch(els) {
  for (const el of els) {
    if (el.dataset.full && el.textContent !== el.dataset.full) el.textContent = el.dataset.full;
    if (el.style.fontSize) el.style.fontSize = '';
    if (el.classList.contains('long')) el.classList.remove('long');
  }
  const over = els.filter((el) => { const w = el.clientWidth; return w && el.scrollWidth > w + 0.5; });
  for (const el of over) fitOne(el);
}
// A big list's tiles off screen aren't drawn until they come near (content-visibility), and
// measuring one makes it draw: their titles are fitted as they come near instead.
const FIT_LATER = new Set();
const FIT_IO = typeof IntersectionObserver === 'function' ? new IntersectionObserver((ents) => {
  const els = [];
  for (const e of ents) {
    if (!e.isIntersecting) continue;
    FIT_IO.unobserve(e.target);
    FIT_LATER.delete(e.target);
    const t = e.target.querySelector('.t');
    if (t) els.push(t);
  }
  if (els.length) fitBatch(els);
}, { rootMargin: '600px 0px' }) : null;
function fitTitles(root = document) {
  for (const tile of FIT_LATER) if (!tile.isConnected) { FIT_IO.unobserve(tile); FIT_LATER.delete(tile); }
  const els = $$('.tile .t', root);
  if (FIT_IO && els.length > 40) {
    // A big list: measuring each tile here would draw every off-screen one (content-visibility),
    // which is the very cost this avoids. They're fitted as they come near instead.
    for (const el of els) {
      const tile = el.closest('.tile');
      if (tile && !FIT_LATER.has(tile)) { FIT_LATER.add(tile); FIT_IO.observe(tile); }
    }
  } else fitBatch(els);
  // The small numbers on a game's page: a long date (Russian, Japanese) gets a little smaller
  // instead of cut off.
  for (const el of $$('.stats b', root)) {
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize);
    while (el.clientWidth && el.scrollWidth > el.clientWidth + 0.5 && size > 12) { size -= 0.5; el.style.fontSize = size + 'px'; }
  }
}

// ---------- the catalog ----------
const all = () => (S.cat ? S.cat.apps : []);
// The same, each with the pictures and name it shows by (applyCover): a list draws a recomp before
// anything looked it up with byId. Done again only when something they come from changed.
let DRESSED = [];
function dressed() {
  const ui = S.settings.ui || {};
  const from = [index(), S.library, S.arts, ui.names, ui.game_names, ui.game_media];
  if (from.every((x, i) => x === DRESSED[i])) return all();
  DRESSED = from;
  for (const a of all()) byId(a.id);
  return all();
}
// Discover and Home list the catalog's recomps; ones the player added by link live in their Library.
const visible = () => { const hid = hiddenSet(); return dressed().filter((a) => !a.custom && !(S.settings.hide_ai && isAI(a)) && !hid.has(a.id)); };
// Games the player hid from Discover and Home (a game's versions all go together). Their Library
// entries and pages stay; Settings → Discover shows them again.
const HID = { src: null, set: new Set() };
function hiddenSet() {
  const h = (S.settings && S.settings.ui && S.settings.ui.hidden) || [];
  if (HID.src !== h) { HID.src = h; HID.set = new Set(h); }
  return HID.set;
}
const isHidden = (id) => hiddenSet().has(id);
async function hideGame(id) {
  const g = verGroup(byId(id)), ids = g ? g.list.map((v) => v.id) : [id];
  await saveUi({ hidden: [...new Set([...hiddenSet(), ...ids])] }, true);
  toast(t('Hidden from the Catalog and Home. Settings → Catalog shows it again.'));
  render(true);
}
async function unhideGame(id) {
  const g = verGroup(byId(id)), ids = new Set(g ? g.list.map((v) => v.id) : [id]);
  await saveUi({ hidden: [...hiddenSet()].filter((x) => !ids.has(x)) }, true);
  render(true);
}
window.hideGame = hideGame; window.unhideGame = unhideGame; window.isHidden = isHidden;
// Settings → Discover: the hidden games, each with a way back.
function hiddenModal() {
  const draw = () => {
    const seen = new Set(), list = [];
    for (const id of hiddenSet()) { const a = byId(id); if (!a) continue; const g = verGroup(a), k = g ? 't:' + g.id : a.id; if (seen.has(k)) continue; seen.add(k); list.push(g ? leadOf(g) : a); }
    return `<h2>${esc(t('Hidden Games'))}</h2><p>${esc(t('These don\'t show in the Catalog or on Home. Ones in your Library stay there.'))}</p>
      ${list.length ? `<div class="choices">${list.map((a) => `<div class="choice"><span><b>${esc(a.game || a.name)}</b><small>${consoleHTML(a)}</small></span><button type="button" class="btn sm" data-x="show" data-id="${esc(a.id)}">${esc(t('Show Again'))}</button></div>`).join('')}</div>` : `<p class="muted">${esc(t('Nothing is hidden.'))}</p>`}
      <div class="acts">${list.length > 1 ? `<button type="button" class="btn" data-x="all">${esc(t('Show All Again'))}</button>` : ''}<button type="button" class="btn main" data-x="no">${esc(t('Done'))}</button></div>`;
  };
  modal(draw(), async (x, close) => {
    const box = x.closest('.modal');
    if (x.dataset.x === 'show') { await unhideGame(x.dataset.id); if (box) box.innerHTML = draw(); }
    else if (x.dataset.x === 'all') { await saveUi({ hidden: [] }, true); render(true); close(); }
  }, t('Hidden Games'));
}
// Looked up by id, and grouped by game: the catalog's titles put the recomps of one game together
// as its versions, the recommended one first, then the most downloaded.
let IDX = { key: '', cat: null, ids: new Map(), titles: new Map() };
function index() {
  const apps = all();
  const key = apps.length + '|' + Object.keys(S.library).length + '|' + Object.keys(S.builds || {}).length + '|' + (S.gameSetsV || 0) + '|' + (S.supV || 0);
  if (IDX.cat !== S.cat || IDX.key !== key) {
    // A recomp that is one game in several editions wears the edition played (games.js).
    for (const a of apps) wearEdition(a);
    const ids = new Map(apps.map((a) => [a.id, a]));
    // Each game of a recomp that carries several, by its full id (not in Discover's list).
    addGameApps(ids);
    const titles = new Map();
    const packGames = [...ids.values()].filter((a) => a.parent);
    for (const ti of (S.cat && S.cat.titles) || []) {
      // A game inside a multi-game recomp is one more version of its game: listed by its full id,
      // or found by its name, as the website's "Also in" finds it.
      const named = packGames.filter((c) => !(ti.pc || []).includes(c.id) && sfold(c.name) === sfold(ti.name));
      const listed = (ti.pc || []).map((id) => ids.get(id)).filter((a) => a && a.parent);
      for (const c of [...listed, ...named]) c.title = ti.id;
      const every = [...(ti.pc || []).map((id) => ids.get(id)), ...named].filter((a) => a && a.title === ti.id);
      if (every.length < 2) continue;
      const pick = String(ti.pick || '').replace(/^pc:/, '');
      every.sort((x, y) => (y.id === pick) - (x.id === pick) || (x.soon ? 1 : 0) - (y.soon ? 1 : 0) || byDl(x, y));
      // Only the versions this computer can run (or that are already installed) are offered.
      const list = every.filter((a) => forOS(a) || S.library[a.id]);
      const shown = (list.find((a) => a.id === pick) || list[0] || every[0]).id;
      // The store's reason is about its own pick (whyFor), so pickWhy() keeps it off a version
      // marked instead because the store's pick doesn't run here.
      titles.set(ti.id, { id: ti.id, name: ti.name || every[0].game || every[0].name, pick: shown, list, every, suggest: !!ti.suggest, saves: ['same', 'maybe', 'no'].includes(ti.saves) ? ti.saves : 'maybe', why: String(ti.why || ''), whyFor: pick });
    }
    const devs = new Map(((S.cat && S.cat.developers) || []).filter((d) => d && d.slug).map((d) => [d.slug, d]));
    IDX = { key, cat: S.cat, ids, titles, devs };
  }
  return IDX;
}
// The pictures Customize changes, and where a catalog object keeps its own while another shows.
// Grid is the website's wide picture (920x430, the game's title in it), for wide tiles.
const ART_KINDS = [['cover', '_cov'], ['hero', '_hero'], ['logo', '_logo'], ['icon', '_icon'], ['grid', '_grid']];
// What a game's versions share: the name, description and pictures the player set for every
// version (Customize's "every version" box) are kept under this key, so versions the catalog adds
// later look the same too.
const gameKey = (a) => (a && a.title ? 'game--' + a.title : '');
// The game's own picture of a kind (cover, hero, logo, icon: always the game itself), as the
// catalog has it, whatever shows in its place.
function gameArt(a, k) {
  const stash = ART_KINDS.find((x) => x[0] === k)[1];
  return a[stash] !== undefined ? a[stash] : a[k] || '';
}
// The catalog has two sets of pictures for a recomp: the game's, and the project's
// (project_cover...: the look its developer gave it on their website page). A recomp shows the
// project's first and the game's for any it lacks. `gameOnly` (Show Game Names): the game's only,
// to match the names. A picture at the same address as developer_avatar is left out: a safety
// net only, the catalog itself takes old avatar icons out.
function pickArt(a, k, gameOnly) {
  const avatar = a.developer_avatar || '';
  const notAvatar = (u) => (u && u !== avatar ? u : '');
  const game = notAvatar(gameArt(a, k));
  if (gameOnly) return game;
  return notAvatar(a['project_' + k]) || game;
}
// A version's own picture of a kind, as the catalog has it for how recomps show now. A pack keeps its
// project's with Show Game Names on, as it keeps its name: it has no one game to look like.
const catalogArt = (a, k) => pickArt(a, k, !!(S.settings.ui || {}).game_names && !isPackPage(a));
// Desktop and Steam shortcuts show the same set as the launcher, so Show Game Names changes
// theirs too. Quietly: a shortcut keeps its old pictures when they can't be fetched.
const refreshShortcutArt = () => invoke('refresh_shortcut_art').catch(() => {});
// What shows for a kind when this version has no picture of its own: the one the player set for
// every version, else (Show Game Media) the recommended version's, else the catalog's.
function usualArt(a, k) {
  const shared = (S.arts || {})[gameKey(a)] || {};
  if (shared[k + '_file']) return 'local:' + shared[k + '_file'];
  const g = (S.settings.ui || {}).game_media ? verGroup(a) : null;
  const lead = g && g.pick !== a.id ? index().ids.get(g.pick) : null;
  return catalogArt(lead || a, k);
}
// The name the player gave a game themselves (Rename), for this version or every one, or ''.
function ownName(a, id) {
  const names = (S.settings.ui || {}).names || {}, gk = gameKey(a);
  return names[id] || (gk && names[gk]) || '';
}
// A recomp's own name, whatever Show Game Names put in its place (applyCover keeps that in
// _name). A name the player gave it still wins.
const recompName = (a) => ownName(a, a.id) || (a._name !== undefined ? a._name : a.name);
// The name the app shows for a recomp everywhere but the desktop Catalog (whose Show switch picks
// the names there): the player's own, else with Show Game Names the game's own ("Tears of the
// Kingdom", not "TotK Recomp"), else the recomp's. A pack keeps its own name: its games each show
// theirs. Worked out from the catalog's fields, so it's the same whether applyCover already ran
// on the object or not (Big Picture's lists take the catalog's objects as they are).
function shownName(a, id = a.id) {
  const own = ownName(a, id);
  if (own) return own;
  const gameNames = !!(S.settings.ui || {}).game_names;
  if (gameNames && a.game && !isPackPage(a)) return a.game;
  return a._name !== undefined ? a._name : a.name;
}
// What a search finds a recomp by, the same on every screen: its names (the player's, its own and
// the game's), its developer, consoles, genre and tags. Only the desktop Catalog's Games view goes
// by less: the game names it shows.
const searchText = (a) => [recompName(a), a._name, a.game, a.parentName, a.author, (devOf(a) || {}).name, ...shownConsoles(a).map(originName), GENRES[a.genre], t(GENRES[a.genre]), ...tagsOf(a)].filter(Boolean).join(' ');
// The pictures the player set for a game: on its Library record, or kept beside the Library for one
// that isn't installed (Customize from Discover, or uninstalled). A pack's game always has them
// beside it: its record is only made from the pack's (games.js, expandLib).
function ownPics(id) {
  const g = S.library[id];
  return (g && !g._sub ? g : (S.arts || {})[artId(id)]) || {};
}
// A cover the player picked for a game (Change Cover) shows instead of the catalog's, and a name
// they gave it (Rename) instead of its own.
function applyCover(a, id) {
  if (!a) return a;
  const gk = gameKey(a);
  const nm = shownName(a, id);
  const native = a._name !== undefined ? a._name : a.name;
  if (nm !== native) { if (a._name === undefined) a._name = a.name; a.name = nm; } else if (a._name !== undefined) { a.name = a._name; delete a._name; }
  const own = ownPics(id);
  // The player's own background or logo (Customize), for this version or every one.
  const shared = (gk && (S.arts || {})[gk]) || {};
  const mine = (k) => own[k + '_file'] || shared[k + '_file'];
  for (const [k, stash] of ART_KINDS) {
    const f = own[k + '_file'];
    // The field itself holds the game's picture: anything else shown is stashed over it.
    const native = gameArt(a, k);
    let want = f ? 'local:' + f : usualArt(a, k);
    // The catalog's Grid picture gives way to the player's own background or logo: wide tiles are
    // made from theirs, as before.
    if (k === 'grid' && !String(want || '').startsWith('local:') && (mine('hero') || mine('logo'))) want = '';
    if (want === native) { if (a[stash] !== undefined) { a[k] = a[stash]; delete a[stash]; } continue; }
    if (a[stash] === undefined) a[stash] = a[k] || '';
    a[k] = want;
  }
  return a;
}
const byId = (id) => applyCover(index().ids.get(id), id);
// A game in the Library the catalog doesn't have (added by the player, a local build).
const libApp = (g) => byId(g.id) || { id: g.id, name: ((S.settings.ui || {}).names || {})[g.id] || ((S.settings.ui || {}).game_names && g.game) || g.name, _name: g.name, game: g.game || '', repo: g.repo, systems: [S.os], cover: g.cover_file ? 'local:' + g.cover_file : '', hero: g.hero_file ? 'local:' + g.hero_file : '', logo: g.logo_file ? 'local:' + g.logo_file : '', icon: g.icon_file ? 'local:' + g.icon_file : '', grid: g.grid_file ? 'local:' + g.grid_file : '' };
// The developer behind a recomp, when they have an account: { slug, name, verified, avatar }.
const devOf = (a) => (a && a.dev ? index().devs.get(a.dev) || null : null);
// The signed-in account's developer page, when it's a verified developer. The website can say so
// itself (user.dev); until it does, a verified page with the same name as the account counts.
function devAccount() {
  const u = S.account && S.account.signedIn && S.account.user;
  if (!u) return null;
  const devs = index().devs;
  if (u.dev && u.dev.slug) { const d = devs.get(u.dev.slug); return (d && d.verified) || u.dev.verified ? Object.assign({}, u.dev, d || {}) : null; }
  const n = String(u.username || '').trim().toLowerCase();
  if (!n) return null;
  for (const d of devs.values()) if (d.verified && (String(d.slug).toLowerCase() === n || String(d.name || '').trim().toLowerCase() === n)) return d;
  return null;
}
// Developer tools are for verified developers (and anyone who already has a local build here).
const devAllowed = () => !!devAccount() || Object.values(S.library).some((g) => g.local && g.tag !== 'own');
const devOn = () => !!(S.settings.ui || {}).dev && devAllowed();
const TICK = (s = 16) => `<svg class="vtick" width="${s}" height="${s}" viewBox="0 0 24 24" role="img" aria-label="${esc(t('Verified developer'))}"><title>${esc(t('Verified developer'))}</title><path d="M12 2.5l2.4 1.8 3-.1.9 2.8 2.5 1.7-.9 2.9.9 2.8-2.5 1.8-.9 2.8-3-.1L12 21.5l-2.4-1.8-3 .1-.9-2.8-2.5-1.8.9-2.8-.9-2.9 2.5-1.7.9-2.8 3 .1z" fill="currentColor"/><path d="M8.3 12.2l2.5 2.5 5-5.1" fill="none" stroke="#0B1220" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
// Who made it, under a game's name: their picture, their name, and the Verified badge.
// Who owns a project, from its address: owner/repo, gitlab:owner/..., forgejo:host/owner/repo.
const repoOwner = (a) => ((a && a.repo) || '').replace(/^[a-z]+:/, '').split('/')[/^forgejo:/.test((a && a.repo) || '') ? 1 : 0] || '';
// The developer's picture, for their line on a recomp's page only (never a game's icon): the one
// the catalog gives with the recomp, else their developer page's.
const devPic = (a) => (a && a.developer_avatar) || (devOf(a) || {}).avatar || '';
function devLine(a) {
  const d = devOf(a);
  const face = devPic(a);
  const img = face ? `<img src="${esc(face)}" alt="" width="24" height="24" loading="lazy">` : '';
  // No developer page: the project's owner, as words.
  if (!d) { const own = a.author || repoOwner(a); return own && a.repo ? `<div class="dev-row"><span class="dev-line">${img}<span>${htmlFill(t('By {who}'), { who: `<b>${esc(own)}</b>` })}</span></span></div>` : ''; }
  const name = d.name || a.author || '';
  const pic = img || `<span class="dev-ph">${esc(name.slice(0, 1).toUpperCase())}</span>`;
  const by = `<span class="dev-line">${pic}<span>${htmlFill(t('By {who}'), { who: `<b>${esc(name)}</b>` })}</span></span>`;
  // The byline is plain words for everyone; only the Verified badge is a pill, and it's the link to their page.
  const devPage = esc(SITE + '/dev/' + encodeURIComponent(d.slug));
  const badge = d.verified ? `<button type="button" class="vpill" data-act="url" data-url="${devPage}" title="${esc(t('See their page'))}">${TICK(14)}${esc(t('Verified developer'))}</button>` : '';
  return `<div class="dev-row">${by}${badge}${followBtn(d)}</div>`;
}
const follows = () => ((S.settings.ui || {}).follow || []);
const followBtn = (d) => { const on = follows().includes(d.slug); return `<button type="button" class="follow-btn${on ? ' on' : ''}" data-act="follow" data-dev="${esc(d.slug)}" aria-pressed="${on}">${on ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>${esc(t('Following'))}` : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>${esc(t('Follow'))}`}</button>`; };
async function toggleFollow(slug) {
  const d = index().devs.get(slug);
  const list = follows(), on = list.includes(slug);
  await saveUi({ follow: on ? list.filter((x) => x !== slug) : [...list, slug] }, true);
  toast(on ? tf('You stopped following {name}.', { name: (d && d.name) || slug }) : tf('Following {name}. You\'ll hear about their new recomps and versions.', { name: (d && d.name) || slug }));
  for (const b of $$(`.follow-btn[data-dev="${CSS.escape(slug)}"]`)) b.outerHTML = followBtn(d || { slug });
  if (S.view === 'home') render(true);
  if (window.tvRefresh) window.tvRefresh();
}
// A game with more than one version for this computer: { id, name, pick, list }, or null. A page of
// a version that doesn't run here still points at the ones that do.
const verGroup = (a) => {
  const g = a && a.title ? index().titles.get(a.title) : null;
  return g && (g.list.length >= 2 || (g.list.length && !g.list.includes(a))) ? g : null;
};
// Why the store recommends the version marked Recommended (titles[].why), or '' when the marked
// version isn't the store's own pick: the reason is true only of the one the store chose. Every
// screen shows the reason through this, desktop, Big Picture and phone alike.
const pickWhy = (g) => (g && g.pick === g.whyFor ? g.why : '');
// A recomp whose latest release isn't its first one: an update, not a new arrival.
const wasUpdated = (a) => !!a.released && (Number(a.releases) || (a.releases || []).length || 0) > 1 && a.released !== a.first;
// Recomps that put out a new version lately (not just their first one), each game once.
function recentlyUpdated(list) {
  const seen = new Set();
  return list.filter((a) => notPC(a) && wasUpdated(a))
    .sort((x, y) => String(y.released).localeCompare(String(x.released)) || byDl(x, y))
    .filter((a) => { const k = a.title && index().titles.has(a.title) ? 't:' + a.title : a.id; if (seen.has(k)) return false; seen.add(k); return true; });
}
// Installed, this version or another of the same game.
const haveAny = (a) => !!(a && (S.library[a.id] || (verGroup(a) && verGroup(a).list.some((v) => S.library[v.id]))));
// The version to show for a game: the one you play (installed, played last), else the
// recommended one, else the first.
function leadOf(g, among = g.list) {
  const inst = among.filter((x) => S.library[x.id]).sort((x, y) => (S.library[y.id].last_played || 0) - (S.library[x.id].last_played || 0) || (S.library[y.id].installed_at || 0) - (S.library[x.id].installed_at || 0));
  return inst[0] || among.find((x) => x.id === g.pick) || among[0];
}
// Each game once in a list, where its first version comes. keep: show that first one itself
// (Newest, Recently updated), instead of the one you'd play.
function oneEach(list, keep) {
  const groups = new Map();
  for (const a of list) { const g = verGroup(a); if (g) { if (!groups.has(g.id)) groups.set(g.id, []); groups.get(g.id).push(a); } }
  if (!groups.size) return list;
  const out = [];
  for (const a of list) {
    const g = verGroup(a);
    if (!g) { out.push(a); continue; }
    const here = groups.get(g.id);
    if (!here) continue;
    groups.delete(g.id);
    out.push(keep ? a : leadOf(g, here));
  }
  return out;
}
// A search lists every version that matches, not only the one each game opens on, so a recomp is
// always found by its own name (a game's other versions, like Perfect Dark Zero Restored, never
// showed). A game's versions stay side by side, where the first of them came, the one you'd play first.
function sideBySide(list) {
  const groups = new Map();
  for (const a of list) { const g = verGroup(a); if (g) { if (!groups.has(g.id)) groups.set(g.id, []); groups.get(g.id).push(a); } }
  if (!groups.size) return list;
  const out = [];
  for (const a of list) {
    const g = verGroup(a);
    if (!g) { out.push(a); continue; }
    const here = groups.get(g.id);
    if (!here) continue;
    groups.delete(g.id);
    const lead = leadOf(g, here);
    out.push(lead, ...here.filter((x) => x !== lead));
  }
  return out;
}
const forOS = (a) => (a.systems || []).includes(S.os) || !!(a.assets && a.assets[S.os]) || !!S.builds[a.id] || viaProton(a);
// On Linux with Proton on, a recomp with only a Windows version plays through Proton.
const viaProton = (a) => S.os === 'linux' && !!S.settings.proton && ((a.systems || []).includes('windows') || !!(a.assets && a.assets.windows));
// A Windows build to fall back on (through Proton on Linux).
const hasWindowsBuild = (a) => (a.systems || []).includes('windows') || !!(a.assets && a.assets.windows);
// A Windows-only recomp that Linux leaves out of every list only because Proton is off.
const hiddenByProton = (a) => S.os === 'linux' && !S.settings.proton && !forOS(a) && hasWindowsBuild(a);
// The other versions of this game that Linux leaves out of every list only because Proton is off.
// Without a word about them, a game looks like it has fewer versions here than on another PC.
function protonHidden(a) {
  if (S.os !== 'linux' || S.settings.proton) return [];
  const g = a && a.title ? index().titles.get(a.title) : null;
  if (!g) return [];
  const left = (v) => !v.soon && hiddenByProton(v) && !S.library[v.id] && !isHidden(v.id) && !(S.settings.hide_ai && isAI(v));
  return g.every.filter(left);
}
// Linux, Proton off (or none on this PC): turned on, with GE-Proton first when nothing can run
// Windows programs yet. Then the recomp can be added and installed like any other.
async function useProton(id) {
  try {
    const now = S.protonNow || await invoke('proton_now').catch(() => null);
    S.protonNow = now;
    if (!now || !now.runner) {
      toast(t('Getting GE-Proton first. It takes a minute.'));
      await geInstall();
      if (!(S.protonNow || {}).runner) return;
    }
    await saveSettings({ proton: true });
    toast(t('Proton is on. Windows recomps play through it now.'));
    if (S.view === 'game') refreshGame(); else render(true);
  } catch (e) { fail(e); }
}
// The systems a recomp has a build for, in a fixed order.
const runsOn = (a) => ['windows', 'linux', 'macos'].filter((k) => (a.systems || []).includes(k) || !!(a.assets && a.assets[k]) || (k === S.os && !!S.builds[a.id]));
// Runs On. On Linux: native builds, Linux or Proton, or Windows only, kept between launches.
// Android: ones that also have an Android version, for playing on a phone too.
const RUNS_LINUX = [['', N_('Any')], ['linux', N_('Linux (native)')], ['proton', N_('Linux or Proton')], ['winonly', N_('Windows only')], ['android', 'Android']];
const RUNS_OTHER = [['', N_('Any')], ['windows', 'Windows'], ['linux', 'Linux'], ['macos', 'Mac'], ['android', 'Android']];
const hasAndroid = (a) => (a.systems || []).includes('android') || !!(a.assets && a.assets.android);
const runsList = () => (S.os === 'linux' ? RUNS_LINUX : RUNS_OTHER);
const runsPick = () => (S.os === 'linux' ? String((S.settings.ui || {}).runs_linux || '') : S.find.runs || '');
function runsFits(a, k) {
  if (!k) return true;
  if (k === 'android') return hasAndroid(a);
  const on = runsOn(a);
  if (k === 'proton') return on.includes('linux') || on.includes('windows');
  if (k === 'winonly') return on.includes('windows') && !on.includes('linux');
  return on.includes(k);
}
async function setRuns(k) {
  if (S.os === 'linux') await saveUi({ runs_linux: k }, true); else S.find.runs = k;
}
// Small marks for those under a cover. On Linux, a Windows-only one says it plays through Proton.
function osMarks(a) {
  const on = runsOn(a);
  if (!on.length) return '';
  const px = S.os === 'linux' && !on.includes('linux') && on.includes('windows');
  return `<span class="osm${px ? ' px' : ''}" title="${esc(px ? t('Windows version, through Proton') : on.map((k) => OS_NAME[k]).join(' · '))}">${on.map(osIcon).join('')}${px ? `<b>${esc(t('Proton'))}</b>` : ''}</span>`;
}
const byDl = (x, y) => (y.downloads || 0) - (x.downloads || 0);
const byNew = (x, y) => String(y.added || y.released || '').localeCompare(String(x.added || x.released || ''));
// Old PC games and their open-source remakes (origin "pc"): their download counts go back years,
// so the rows ranked by downloads keep to console recomps, or put them first.
const isPC = (a) => !!a && a.origin === 'pc';
const notPC = (a) => !isPC(a);
const byDlConsolesFirst = (x, y) => (isPC(x) ? 1 : 0) - (isPC(y) ? 1 : 0) || byDl(x, y);
// How many recomps a list holds: every version, not every tile (a game with three versions is
// one tile and three recomps). Coming Soon ones aren't counted.
const recompCount = (list) => recompsIn(list);
// Updated recomps first, as on Home's Recently updated, so a brand-new one doesn't read as an update.
const byUpdated = (x, y) => (wasUpdated(y) ? 1 : 0) - (wasUpdated(x) ? 1 : 0) || String(y.released || '').localeCompare(String(x.released || ''));
// Discover's Show filter: everything, what's installed, what isn't, and the same games as Home's
// From developers you follow and Found in your folders.
const SHOWS = [['', N_('Everything')], ['inst', N_('Installed')], ['notinst', N_('Not installed')], ['lib', N_('In your Library')], ['handheld', N_('Great on Handhelds')], ['follow', N_('From developers you follow')], ['owned', N_('Found in your folders')]];
// The Show choices that can find something: Following once you follow a developer, Found once a
// folder scan found a game. The one picked stays, so the menu still names it.
const showsNow = (cur = '') => SHOWS.filter(([k]) => k === cur || showHasAny(k));
const showHasAny = (k) => {
  if (k === 'follow') return follows().length > 0;
  if (k === 'owned') return Object.keys(S.owned).length > 0;
  return true;
};
// Several handheld players say it runs well (the catalog's "handheld", worked out by the site).
const greatHandheld = (a) => !!(a && a.handheld && a.handheld.ok);
window.greatHandheld = greatHandheld;
const HH_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="6.5" width="19" height="11" rx="3.5"/><path d="M7 10.5v3M5.5 12h3"/><circle cx="16.5" cy="11" r=".8" fill="currentColor"/><circle cx="18" cy="13" r=".8" fill="currentColor"/></svg>';
function showOk(a, k) {
  if (!k) return true;
  if (k === 'inst') return !!S.library[a.id];
  if (k === 'notinst') return !S.library[a.id];
  if (k === 'lib') return !!S.library[a.id] || isSaved(a.id);
  if (k === 'handheld') return greatHandheld(a);
  if (k === 'follow') return !!a.dev && follows().includes(a.dev);
  // As on Home: found in a folder and not in the Library yet, this version or another.
  if (k === 'owned') return !!S.owned[a.id] && !haveAny(a);
  return true;
}

function status(a) {
  // One game of several: its install, downloads and updates are the recomp's.
  const id = a.id, rid = parentId(id), job = S.jobs[rid], inst = S.library[id];
  if (S.running.has(id)) return 'running';
  if (S.uninstalling.has(rid)) return 'uninstalling';
  if (S.setupJobs && (S.setupJobs[id] || S.setupJobs[rid])) return 'settingup';
  if (job) return 'busy';
  if ((S.paused || {})[rid]) return 'paused';
  if (inst && S.updates[rid]) return 'update';
  if (inst) return 'installed';
  if (a.soon) return 'soon';
  // Android: a game this phone can't run (too old an Android, another kind of processor) has no
  // version for it either. The core decides (catalog.rs android_needs); never set on a PC.
  if (!forOS(a) || a.android_needs) return 'nobuild';
  return 'get';
}
// What a game without a version for this system says in place of Install: on Android, why this
// phone can't run the one it has.
function noBuildText(a) {
  const n = a && a.android_needs;
  if (n && n.android) return tf('Needs Android {version} or Newer', { version: n.android });
  if (n && n.abi) return t('Not Made for This Phone');
  return tf('No {os} version yet', { os: OS_NAME[S.os] || 'Android' });
}

// ---------- pieces ----------
// Where a recomp's project stands, from the catalog: ended (or archived), on hold, or quiet (no new
// release in 60 days or more). Coming Soon recomps never get one. Null when there's nothing to say.
function projectState(a) {
  if (!a || a.soon) return null;
  // Finished: everything it set out to do is in. Never shown as ended or quiet, however old its
  // last release is, and it wins over an old catalog's "archived".
  if (a.status === 'complete') return { kind: 'complete', note: a.status_note || t('The developer considers it finished: everything it set out to do is in. Fixes may still come now and then.') };
  const remote = (S.rels[a.repo] || {}).archived;
  const archived = typeof a.archived === 'boolean' ? a.archived : typeof remote === 'boolean' ? remote : a.github_archived === true;
  const ended = a.status === 'ended' || a.status === 'abandoned';
  if (ended || archived) return { kind: 'ended', note: a.status_note || (ended ? t('The developer isn\'t planning any more updates.') : t('The developer archived this project, so no more updates are coming.')) };
  if (a.status === 'paused') return { kind: 'paused', note: a.status_note || t('The developer has put it on hold. Updates may pick up again later.') };
  const r = Date.parse(a.released || '');
  if (!r) return null;
  const days = (Date.now() - r) / 864e5;
  if (days < 60) return null;
  const months = Math.floor(days / 30.4);
  return { kind: 'quiet', label: months >= 24 ? tn(Math.floor(months / 12), 'No updates in 1 year', 'No updates in {n} years') : months >= 12 ? t('No updates in over a year') : tn(months, 'No updates in 1 month', 'No updates in {n} months') };
}
// Ended means archived or abandoned. Discover's "Hide ended" switch takes those out of the list
// and puts them in the "Ended projects" box under it.
function isEnded(a) {
  return projectState(a)?.kind === 'ended';
}
function keepEnded(a, f) {
  return !f.hideEnded || !isEnded(a);
}
const STATE_NAME = { ended: N_('Ended'), paused: N_('On hold'), complete: N_('Feature Complete') };
const STATE_PILL = { ended: N_('Project ended'), paused: N_('On hold'), complete: N_('Feature Complete') };
// A check mark before "Feature Complete" on its pill.
const STATE_ICON = { complete: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' };
// The page's pill for it (Feature Complete explains itself in the pill's tooltip), and (ended or on
// hold) the notice by Play/Install.
function statePill(a) {
  const ps = projectState(a);
  if (!ps) return '';
  return ps.kind === 'quiet' ? `<span class="tag quiet" title="${esc(t('No new release in a while. It may still get updates.'))}">${esc(ps.label)}</span>`
    : `<span class="tag ${ps.kind}"${ps.kind === 'complete' ? ` title="${esc(ps.note)}"` : ''}>${STATE_ICON[ps.kind] || ''}${esc(t(STATE_PILL[ps.kind]))}</span>`;
}
// The site found the installed version (or the update on offer) crashing for a lot of players: say
// so by Play, with the version to go back to when there is one.
function badNote(a) {
  const g = S.library[a.id];
  if (!g) return '';
  const now = badVersion(a, g.tag), next = S.updates[a.id] && badVersion(a, S.updates[a.id]);
  if (now) {
    const back = now.use || g.prev_tag || '';
    return `<div class="gp-note bad-ver" role="note"><b>${esc(t('This Version Is Crashing a Lot'))}</b><span dir="auto">${esc(now.note || (back ? tf('{version} is crashing for a lot of players. {old} works for most.', { version: g.tag, old: back }) : tf('{version} is crashing for a lot of players. A fix may be on its way.', { version: g.tag })))}</span>${back && verKey(back) !== verKey(g.tag) ? `<button type="button" class="btn sm" data-act="goback" data-id="${esc(a.id)}" data-tag="${esc(back)}">${esc(tf('Go Back to {version}', { version: back }))}</button>` : ''}</div>`;
  }
  if (next) return `<div class="gp-note bad-ver" role="note"><b>${esc(t('The Update Is Crashing a Lot'))}</b><span dir="auto">${esc(next.note || tf('{version} is crashing for a lot of players. It\'s fine to wait for the next one.', { version: S.updates[a.id] }))}</span></div>`;
  if ((S.held || {})[a.id]) return `<div class="gp-note held" role="note"><b>${esc(t('Updates Paused'))}</b><span dir="auto">${esc(tf('{version} is out. This game stays on {old} until you resume updates.', { version: S.held[a.id], old: g.tag || t('the version it has') }))}</span><button type="button" class="btn sm" data-act="hold-up" data-id="${esc(a.id)}">${esc(t('Resume Updates'))}</button></div>`;
  return '';
}
// A listing the catalog replaced ("replaced": {old id: new id}): the new one, when this game is
// installed under the old id and the new one is listed. Nothing moves until the player says so.
function replacedBy(id) {
  const r = S.cat && S.cat.replaced && typeof S.cat.replaced === 'object' ? S.cat.replaced : null;
  const to = r && typeof r[id] === 'string' ? r[id] : '';
  const g = S.library[id];
  return to && to !== id && g && !g._sub && !g.local && !S.library[to] ? byId(to) || null : null;
}
function replacedNote(a) {
  const to = replacedBy(a.id);
  if (!to) return '';
  return `<div class="gp-note moved" role="note"><b>${esc(tf('This listing was replaced by {name}', { name: recompName(to) }))}</b><span dir="auto">${esc(t('Move to it to keep getting updates. Your saves, play time and game files come along.'))}</span><button type="button" class="btn sm main" data-act="move-listing" data-id="${esc(a.id)}" data-to="${esc(to.id)}">${esc(t('Move to It'))}</button></div>`;
}
// A better version of a game the player has (the catalog says so for that game: titles[].suggest):
// its recommended version, when they have another one and not that one. "Not Now" hides it until
// the recommendation changes.
function betterOf(a) {
  const g = verGroup(a), g0 = S.library[a.id];
  if (!g || !g.suggest || !g0 || g0.local || g0._sub || a.id === g.pick || S.library[g.pick]) return null;
  const to = byId(g.pick);
  if (!to || to.soon || !forOS(to)) return null;
  const off = ((S.settings.ui || {}).better_off || {})[a.id];
  return off === g.pick ? null : to;
}
function betterNote(a) {
  const to = betterOf(a);
  if (!to) return '';
  const g = verGroup(a);
  return `<div class="gp-note better" role="note"><b>${esc(t('A Better Version Is Out'))}</b><span dir="auto">${esc(pickWhy(g) || tf('{name} is the version of {game} most players should use now.', { name: recompName(to), game: g.name }))}</span>
    <div class="note-acts"><button type="button" class="btn sm main" data-act="better-go" data-id="${esc(a.id)}" data-to="${esc(to.id)}">${esc(tf('Switch to {name}', { name: recompName(to) }))}</button><button type="button" class="btn sm" data-act="better-off" data-id="${esc(a.id)}" data-to="${esc(to.id)}">${esc(t('Not Now'))}</button></div></div>`;
}
// A Better Version Is Out: the same question as installing any other version of a game that's
// installed (askSwitch, account.js), about the version whose page it's on.
async function betterGo(from, to) {
  if (!byId(from) || !byId(to)) return;
  if (!(await askSwitch(to, from))) return;
  return startInstall(to, undefined, undefined, false, true);
}
async function moveListing(from, to) {
  if (S.running.has(from) || S.jobs[from]) return toast(t('Close the game and wait for its downloads first.'), true);
  try {
    const r = await invoke('move_listing', { from, to });
    for (const cache of [S.setup, S.mods, S.modList, S.info, S.builds, S.reports, S.updates]) { delete cache[from]; delete cache[to]; }
    await refreshState();
    if (S.arg === from) S.arg = to;
    render(true); renderSide();
    if (window.tvRefresh) window.tvRefresh();
    const name = (byId(to) || {}).name || to;
    if (r && r.reinstall) { toast(tf('Moved to {name}. Its release goes in the same folder now, and your saves are backed up first.', { name })); startInstall(to); }
    else toast(tf('Moved to {name}. Nothing else changed.', { name }));
  } catch (e) { fail(e); }
}
// Feature Complete has no notice: its pill says it, with the explanation in its tooltip.
function stateNote(a) {
  const ps = projectState(a);
  return ps && ps.kind !== 'quiet' && ps.kind !== 'complete' ? `<div class="gp-note ${ps.kind}" role="note"><b>${STATE_ICON[ps.kind] || ''}${esc(t(STATE_PILL[ps.kind]))}</b><span dir="auto">${esc(ps.note)}</span></div>` : '';
}

// inPack: one of the games on its pack's page, whose button says the pack is installed: no Installed
// label on it (its other labels stay).
// name: the one the tile shows under it (tile).
// inLibrary: on the Library page, where every game is in the Library: no In Library label.
function poster(a, mine, inst, wide, w, rank, move, inPack, name = a.name, inLibrary = false) {
  const st = status(a), job = S.jobs[a.id];
  const own = !S.library[a.id] && S.owned[a.id];
  const badge = S.missing && S.missing.has(a.id) ? `<span class="badge tr miss">${esc(t('Missing'))}</span>`
    : st === 'update' ? `<span class="badge tr">${esc(t('Update'))}</span>`
    : st === 'running' ? `<span class="badge tr">${esc(t('Playing'))}</span>`
    : st === 'uninstalling' ? `<span class="badge tr">${esc(t('Uninstalling…'))}</span>`
      : st === 'soon' ? `<span class="badge tr soon"${savedSoon(a) ? ` title="${esc(soonNoteText(a))}"` : ''}>${savedSoon(a) ? SAVE_ICON(12, true) : ''}${esc(t('Soon'))}</span>`
        : st === 'installed' && !mine && !inPack ? `<span class="badge tl">${esc(t('Installed'))}</span>`
          : !S.library[a.id] && isSaved(a.id) && !mine ? (inLibrary ? '' : `<span class="badge tl lib">${esc(t('In Library'))}</span>`)
            : own ? `<span class="badge tl">${esc(t('You have it'))}</span>` : '';
  const lb = S.library[a.id] && S.library[a.id].local ? `<span class="badge tl dev">${esc(S.library[a.id].tag === 'own' ? t('Added by You') : t('Local build'))}</span>` : '';
  const prog = job ? `<span class="bar-p"><i data-prog-bar="${esc(a.id)}" style="width:${pct(job)}%"></i></span>` : '';
  const vg = !mine && !prog && verGroup(a);
  // One label at the bottom: with a versions count there, Easy Setup shrinks to its icon, so nothing
  // overlaps on small posters.
  const easy = !S.library[a.id] && easyTag(a) ? (vg ? `<span class="badge easy ico" title="${esc(t('Easy Setup'))}" aria-label="${esc(t('Easy Setup'))}">${DISC_S}</span>` : `<span class="badge easy">${DISC_S}${esc(t('Easy Setup'))}</span>`) : '';
  const vers = vg ? `<span class="badge vers" title="${esc(tn(vg.list.length, '1 version', '{n} versions'))}">${LAYERS}${fmtNum(vg.list.length)}</span>`
    : inst > 1 && !prog ? `<span class="badge tl" title="${esc(tn(inst, '1 installed', '{n} installed'))}">${LAYERS}${esc(tn(inst, '1 installed', '{n} installed'))}</span>` : '';
  // Only two feature flags on a card: Easy Setup and the versions count (icons when both). Great
  // on Deck, Handhelds and the project's state are on the game's page.
  // A chart's rank takes the top-left corner as a plain number in a square (gold for the top three,
  // like the website). Like the site, that row's covers show only the rank and its change: no
  // other tags (Installed, Update, the versions count and the rest show in every other row).
  const rk = rank ? `<span class="badge rank${rank <= 3 ? ' top' : ''}" title="${esc(tf('Number {n} this week', { n: rank }))}">${fmtNum(rank)}</span>` : '';
  const down = (h) => (rank ? '' : h);
  // A favourite in the player's own Library: a star in the corner the versions count uses elsewhere.
  const fav = mine ? favMark(a.id, 'badge fav') : '';
  // A pack's collage of its games' covers, when it has no picture of its own.
  const coverW = Math.max(w || 0, tileThumb());
  const four = packFour(a, wide ? 640 : coverW, wide ? 'grid' : 'cover');
  if (wide && four) return `<div class="poster wide${lb ? ' local' : ''}"><span class="ph">${esc(name)}</span>${four}${lb || badge}${prog ? prog : easy}${vers}${fav}</div>`;
  // A wide tile shows the game's Grid picture: the website's wide picture, made with the game's
  // title in it, so the tile needs nothing drawn over it.
  const grid = wide ? gridOf(a) : '';
  if (grid) {
    return `<div class="poster wide wgridp${lb ? ' local' : ''}"><span class="ph"></span><img class="wgrid" src="${esc(media(thumbOf(grid, 640)))}" alt="" loading="lazy" decoding="async">${lb || badge}${prog ? prog : easy}${vers}${fav}</div>`;
  }
  if (wide) {
    // A game with no Grid picture yet: its art, blurred and darkened, with its logo in the middle
    // (its name when there's no logo).
    const art = a.hero || a.cover, logo = logoOf(a);
    return `<div class="poster wide${lb ? ' local' : ''}"><span class="ph"></span>${art ? `<img class="wbg" src="${esc(media(thumbOf(art)))}" alt="" loading="lazy" decoding="async">` : ''}<span class="wshade"></span>${logo ? `<img class="wlogo" src="${esc(media(logo))}" alt="${esc(name)}" loading="lazy" decoding="async">` : `<span class="wname">${esc(name)}</span>`}${lb || badge}${prog ? prog : easy}${vers}${fav}</div>`;
  }
  return `<div class="poster${lb ? ' local' : ''}${coverLabelPush(a)}"><span class="ph">${esc(name)}</span>${four || pic(thumbOf(a.cover, coverW), '', 'loading="lazy"')}${coverLabel(a)}${rk}${down(lb || badge)}${prog ? prog : rank ? '' : easy}${rank ? (prog ? '' : move || '') : down(vers)}${fav}</div>`;
}

// One game of a recomp is picked in the recomp's own menu: it has no options of its own, or the
// player sets the recomp up (Easy Setup skipped, or a program they picked), and Play then sends
// none. The core says which, by the same rule Play goes by (its games' `own`).
function picksInMenu(a) {
  if (a.menuPick) return true;
  const set = a.parent && (S.gameSets || {})[a.parent];
  return !!(set && set.own);
}
// The line under one game of a recomp's tile: its setup still to do, that it's picked in the
// recomp's own menu, or which recomp it's part of.
function gameTileLine(a) {
  const g = S.library[a.id];
  if (g && g.ready === false) return `<span class="tl-setup">${esc(t('Set Up'))}</span>`;
  if (picksInMenu(a)) return `<span>${esc(t('Pick the game in its menu'))}</span>`;
  return `<span>${esc(tf('Part of {name}', { name: a.parentName || (byId(a.parent) || {}).name || '' }))}</span>`;
}
// On one game's page: a pill naming the recomp it's part of and how many games that holds,
// opening the recomp's page.
function partOfLine(a) {
  if (!a.parent) return '';
  const name = a.parentName || (byId(a.parent) || {}).name || '';
  const n = gamesOf(a.parent, byId(a.parent)).length;
  const count = n ? `<em>${esc(tn(n, '1 game', '{n} games'))}</em>` : '';
  const pill = `<button type="button" class="ver-pill part-pill" data-act="open" data-id="${esc(a.parent)}">${LAYERS}<span>${esc(tf('Part of {name}', { name }))}</span>${count}</button>`;
  const pick = picksInMenu(a) ? `<span>${esc(t('Pick the game in its menu when it starts.'))}</span>` : '';
  return `<div class="part-of">${pill}${pick}</div>`;
}
// On a recomp's page: the games it includes, each a tile. One row when they fit, else rows
// split evenly (never one left over on its own).
function includesBox(a) {
  if (a.parent) return '';
  const list = gamesOf(a.id, a).map((g) => byId(a.id + '--' + g.id)).filter(Boolean);
  if (!list.length) return '';
  const rows = Math.ceil(list.length / 6), cols = Math.ceil(list.length / rows);
  const note = list.length >= 2 && !a.custom ? `<p class="inc-note">${esc(t('Pick a game to set it up and play. They share one download.'))}</p>` : '';
  return `<section class="gp-includes" id="gp-includes"><h2>${esc(tn(list.length, 'Includes 1 Game', 'Includes {n} Games'))}</h2>${note}<div class="grid inc-grid" data-n="${list.length}" style="--inc-cols:${cols}">${list.map((x) => tile(x, { quick: true, inPack: true })).join('')}</div></section>`;
}
// A recomp tile's own line: the game it's based on. A pack's tile with the console line on names
// the games it's built from (it has no one game); without a game, the console, unless the console
// line already says it.
function tileBasedOn(a, conShown) {
  const packGames = conShown && isPackPage(a) ? gamesOf(a.id, a).map((g) => g.name) : [];
  if (packGames.length) return `${DISC_S}<span>${esc(listOf(packGames))}</span>`;
  if (a.game) return `${DISC_S}<span>${esc(a.game)}</span>`;
  return conShown ? '' : `<span>${consoleHTML(a)}</span>`;
}
// The console line's list on the desktop (each edition, version, or game or console of a pack): one
// floating box at the line, inside the window, as a tile clips what spills out of it. On hover, and
// on keyboard focus of the tile, so the versions count the Games view's line gave up stays in reach
// without a mouse.
function conPopShow(line) {
  let pop = document.getElementById('con-pop');
  const tip = line && line.querySelector('.con-tip');
  // A focused tile scrolled off the screen closes its list, and opens it again when it's back.
  const r = tip ? line.getBoundingClientRect() : null;
  const off = !r || r.bottom < 0 || r.top > innerHeight;
  if (off) { if (pop) pop.remove(); return; }
  if (!pop) { pop = document.createElement('div'); pop.id = 'con-pop'; pop.className = 'con-pop'; pop.setAttribute('role', 'tooltip'); }
  pop.innerHTML = tip.innerHTML;
  pop.classList.toggle('eds', tip.classList.contains('eds'));
  document.body.append(pop);
  pop.style.left = Math.max(8, Math.min(r.left - 6, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.max(8, r.top - pop.offsetHeight - 8) + 'px';
}
// The console line with a list on the tile that has keyboard or controller focus, if any, or the
// game page's edition line when it has focus itself.
function focusedConLine() {
  const el = document.activeElement;
  if (!el || !el.closest) return null;
  const own = el.closest('.gp-name .con-line.has-tip');
  if (own) return own;
  const b = el.closest('.tile-b');
  return b && b.querySelector('.con-line.has-tip');
}
// Off a tile's line, the focused tile (if any) keeps its list.
const HOVER_LINES = '.tile .con-line.has-tip, .gp-name .con-line.has-tip';
document.addEventListener('mouseover', (e) => conPopShow((e.target.closest && e.target.closest(HOVER_LINES)) || focusedConLine()));
document.addEventListener('focusin', () => conPopShow(focusedConLine()));
// Scrolling closes a list opened by the mouse; a focused tile's list moves with it (a controller
// focuses a tile before it scrolls the tile into view).
document.addEventListener('scroll', () => conPopShow(focusedConLine()), true);
function tile(a, opts = {}) {
  // The name the app shows (shownName), or the one the desktop Catalog's Show switch picked.
  const name = opts.name != null ? opts.name : shownName(a);
  // The glow behind a tile is blurred, so its smallest copy is plenty (the poster itself is the
  // one that has to be sharp, and can still load only when it scrolls in). A collage glows in its
  // first cover's colours.
  const glow = packWall(a, opts.wide ? 'grid' : 'cover')[0] || a.cover;
  const cov = glow ? media(thumbOf(glow, 160)) : '';
  // The console line goes under the name; in the Catalog's Games view it is the tile's line itself
  // (the tile already is the game, so there's no game it's based on).
  const conId = newConId();
  const con = consoleLine(a, 'con-line', conId);
  const conIsLine = !!con && !!a._game;
  const sub = conIsLine ? con : opts.sub != null ? opts.sub : a.parent ? gameTileLine(a) : tileBasedOn(a, !!con);
  const vt = (devOf(a) || {}).verified;
  const quick = opts.quick && S.library[a.id] && !S.jobs[a.id] && !S.uninstalling.has(parentId(a.id));
  // Not in the Library yet: add it from the cover; added: install from the cover.
  const qadd = !quick && !opts.mine && !S.library[a.id] && !S.jobs[a.id] && status(a) === 'get';
  const qsaved = qadd && isSaved(a.id);
  // With the setting on every tile keeps the line, empty when there's no version, so names in a row stay level.
  const ver = opts.ver != null ? `<span class="s tver"><span>${opts.ver ? esc(verText(opts.ver)) : '&nbsp;'}</span></span>` : '';
  return `<div class="tile${opts.on ? ' on' : ''}" data-id="${esc(a.id)}">${cov ? `<span class="glow" style="background-image:url('${cssUrl(cov)}')"></span>` : ''}
    <button type="button" class="tile-b" data-act="${opts.act || 'open'}" data-id="${esc(a.id)}" aria-label="${esc(name)}"${con ? ` aria-describedby="${conId}"` : ''}>${poster(a, opts.mine, opts.inst, opts.wide, opts.w, opts.rank, opts.move, opts.inPack, name, opts.inLibrary)}${vt ? '<span class="trow">' : ''}<span class="t"${shortName(name) !== name ? ` data-short="${esc(shortName(name))}" data-full="${esc(name)}"` : ''} title="${esc(name)}">${esc(name)}</span>${vt ? `${TICK(15)}</span>` : ''}${conIsLine ? '' : con}${ver}<span class="s">${sub}${opts.wide ? '' : osMarks(a)}</span></button>
    ${quick ? `<span class="qpw"><button type="button" class="qp" data-act="${S.running.has(a.id) ? 'resume' : 'play'}" data-id="${esc(a.id)}" aria-label="${esc(tf('Play {name}', { name }))}" title="${esc(t('Play'))}">${PLAY}</button></span>` : ''}${qadd ? `<span class="qpw"><button type="button" class="qp${qsaved ? '' : ' add'}" data-act="${qsaved ? 'install' : 'addlib'}" data-id="${esc(a.id)}" aria-label="${esc(qsaved ? tf('Install {name}', { name }) : tf('Add {name} to your Library', { name }))}" title="${esc(qsaved ? t('Install') : t('Add to Library'))}">${qsaved ? DOWN : PLUS}</button></span>` : ''}</div>`;
}

const pct = (j) => (j && j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : 0);
// After the download the bar only moves back and forth, for minutes on a big game: the line says
// which step the core is on (Progress::step), so the player knows what's happening to the folder.
function unpackStep(step) {
  if (step === 'unpack') return t('Unpacking the download');
  if (step === 'place') return t('Moving the files into the game folder');
  if (step === 'swap') return t('Swapping in the new files');
  if (step === 'settings') return t('Putting your settings back');
  if (step === 'tidy') return t('Removing the old version\'s files');
  return t('Unpacking');
}
function progLabel(j) {
  if (!j) return '';
  if (j.phase === 'prepare') return [t('Getting ready'), ''];
  if (j.phase === 'queued') return [t('Waiting for the download before it'), ''];
  if (j.phase === 'paused') return [t('Paused'), j.total ? tf('{done} of {total}', { done: fmtB(j.done), total: fmtB(j.total) }) : ''];
  if (j.phase === 'backup') return [t('Backing up your saves'), ''];
  if (j.phase === 'verify') return [t('Checking the download'), ''];
  if (j.phase === 'unpack') return [unpackStep(j.step), ''];
  // Android only: Android's installer has the game now.
  // Android asks about one game at a time.
  if (j.phase === 'installing' && j.step === 'turn') return [t('Waiting for the install before it'), ''];
  if (j.phase === 'installing') return [t('Installing…'), ''];
  if (j.phase === 'clone') return [t('Getting its project files'), ''];
  return [tf('{done} of {total}', { done: fmtB(j.done), total: fmtB(j.total) }), j.speed ? tf('{speed}/s', { speed: fmtB(j.speed) }) : ''];
}
function progress(id) {
  const j = S.jobs[id] || (S.paused || {})[id];
  const [l, r] = progLabel(j);
  const busy = !j || (j.phase !== 'download' && j.phase !== 'paused') || !j.total;
  // A backup that takes too long can be skipped: the update goes on without it.
  const right = j && j.phase === 'backup' ? `<button type="button" class="link-btn" data-act="skip-backup">${esc(t('Skip'))}</button>` : esc(r);
  return `<div class="prog" data-prog="${esc(id)}"><div class="track${busy ? ' busy' : ''}"><i style="width:${pct(j)}%"></i></div><div class="lbl"><span>${esc(l)}</span><span>${right}</span></div></div>`;
}

const HEART = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#FF5E7A" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.5 1.2 4.4 2.6.9-1.4 2.3-2.6 4.4-2.6 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z"/></svg>';
// Every Support Us button opens this address. The website sends it on to wherever we take support
// (set in its admin), so that can change for everyone without a launcher update.
const SUPPORT = 'https://recomplauncher.com/support';
const DISCORD = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.3 5.4A16.6 16.6 0 0 0 15.2 4l-.5 1a15.4 15.4 0 0 0-5.4 0l-.5-1a16.5 16.5 0 0 0-4.1 1.4C2.1 9.3 1.4 13.1 1.8 16.9a16.7 16.7 0 0 0 5 2.6l1.1-1.7a10.8 10.8 0 0 1-1.7-.8l.4-.3a11.9 11.9 0 0 0 10.8 0l.4.3c-.5.3-1.1.6-1.7.8l1.1 1.7a16.6 16.6 0 0 0 5-2.6c.5-4.4-.8-8.2-2.9-11.5zM8.7 14.6c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2z"/></svg>';
// What the controller buttons do, for Settings > Controllers (desktop and Big Picture mode).
const PAD_NAME = { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', view: N_('View'), menu: N_('Menu') };
const PAD_PS = { a: N_('Cross'), b: N_('Circle'), x: N_('Square'), y: N_('Triangle'), lb: 'L1', rb: 'R1', view: N_('Create'), menu: N_('Options') };
// On a Steam Deck its own buttons (L1/R1) unless another kind of pad is in use.
const padKind = () => { const k = S.padKind || ((S.pads || [])[0] || {}).kind || 'xbox'; return S.deck && k === 'xbox' ? 'steam' : k; };
const PAD_NIN = { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'L', rb: 'R', view: N_('Minus'), menu: N_('Plus') };
// The icon file and button names for a kind of controller: xbox, ps or nintendo.
const PAD_STEAM = { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'L1', rb: 'R1', view: N_('View'), menu: N_('Menu') };
window.padArt = (k, n) => { const ps = k === 'ps', nin = k === 'nintendo', st = k === 'steam'; return { url: `img/pad/${ps ? 'ps' : nin ? 'nintendo' : st ? 'steam' : 'xbox'}-${n}.${ps ? 'png' : 'svg'}`, name: (ps ? PAD_PS : nin ? PAD_NIN : st ? PAD_STEAM : PAD_NAME)[n] || n }; };
const padGlyph = (n) => { const p = padArt(padKind(), n); return `<i class="glyph g-${n}" style="--m:url(${p.url})" role="img" aria-label="${esc(t(p.name))}"></i>`; };
function buttonGuide(g = padGlyph) {
  const plus = '<em>+</em>';
  return [
    [`<small>${esc(t('Hold'))}</small>${g('view')}`, t('Quick menu'), t('While you play. Ctrl+F12 on a keyboard.')],
    [g('view') + plus + g('rb'), t('Screenshot'), t('While you play. F12 on a keyboard.')],
    [`<small>${esc(t('Hold'))}</small>${g('menu')}`, t('Big Picture mode'), t('Opens it from the desktop view.')],
    [g('lb') + g('rb'), t('Sections'), t('Moves between Home, Library and the rest.')],
    [g('a') + g('b'), t('Select and back'), t('Opens, picks and changes things, or goes back.')],
    [g('y'), t('Game page'), t('On a game, opens its page.')],
  ];
}
window.buttonGuide = buttonGuide;
// 0.75.0-beta.1 as people say it: 0.75 Beta 1.
function verName(v) {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:-(beta|test)\.?(\d+))?/i.exec(String(v || ''));
  if (!m) return String(v || '');
  const base = m[3] && m[3] !== '0' ? `${m[1]}.${m[2]}.${m[3]}` : `${m[1]}.${m[2]}`;
  if (!m[5]) return base;
  return m[4].toLowerCase() === 'test' ? tf('{version} Test {b}', { version: base, b: m[5] }) : tf('{version} Beta {b}', { version: base, b: m[5] });
}
const LAYERS = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/></svg>';
const PLAY = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.5-7.2a.8.8 0 0 0 0-1.4L8.2 4.1A.8.8 0 0 0 7 4.8z" fill="currentColor"/></svg>';
const DOWN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>';
const MORE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';

const PAUSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4" height="15" rx="1.2"/><rect x="14" y="4.5" width="4" height="15" rx="1.2"/></svg>';
const XS = '<svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="m1.5 1.5 9 9m0-9-9 9" stroke="currentColor" stroke-width="1.6"/></svg>';
// Only a game's own download can pause (and carry on later): not unpacking, setting up or a plugin.
const canPause = (id) => { const j = S.jobs[id]; return !!j && !j.plug && !j.held && (j.phase === 'download' || j.phase === 'queued'); };

// Play on the game's page, with the line of an update still to build hung under it: it takes no
// room, so the buttons stay where they are (updateBuildDue).
const withBuildLine = (a, size, html) => (size === 'big' && updateBuildDue(a.id)
  ? `<span class="play-wrap">${html}<span class="play-line">${esc(t('Needs a new build after the update'))}</span></span>` : html);

// A release's own page when it carries several games: its games stand in for it (see actions()).
function isPackPage(a) { return !!a && !a.parent && !a.custom && !a.soon && gamesOf(a.id, a).length >= 2; }
// Whether the picture a pack shows for a kind is its own: one the player set, or its project's art.
// The catalog's plain one doesn't count, as it's the art of one of the pack's games. Read from what
// shows (applyCover).
const playerPic = (a, k) => String(a[k] || '').startsWith('local:');
const ownPic = (a, k) => playerPic(a, k) || (!!a[k] && a[k] === a['project_' + k]);
// The logo that stands in for a game's name, '' where the name is written instead. A pack's catalog
// logo is one of its games' too, so only its own counts. Every place that draws a logo asks here.
function logoOf(a) {
  if (!isPackPage(a)) return a.logo || '';
  const shown = byId(a.id) || a;
  return ownPic(shown, 'logo') ? shown.logo : '';
}
// The wide picture with the title in it, '' where a wide tile is made from the background instead. A
// pack's catalog one is one of its games', so it gives way to a background of the pack's own. Every
// place that draws a wide tile asks here.
function gridOf(a) {
  if (!isPackPage(a)) return a.grid || '';
  const shown = byId(a.id) || a;
  return ownPic(shown, 'hero') && !ownPic(shown, 'grid') ? '' : shown.grid || '';
}
// The covers a pack shows as its picture: its games', at most WALL_MAX different ones. [] when it has
// a picture of its own for that spot, when fewer than two of its games have a cover, and for anything
// that isn't a pack: there the usual picture shows. Every place that draws a pack asks here.
// spot: 'cover' (a tall tile), 'grid' (a wide one) or 'hero' (the background), each with the
// pictures of its own that fill it: a wide tile is made from the background when there's no wide
// picture. A cover fills neither, as the background it would bring back is one game's.
const WALL_MAX = 8;
const WALL_SPOTS = { cover: ['cover'], grid: ['grid', 'hero'], hero: ['hero'] };
function packWall(a, spot = 'cover') {
  if (!isPackPage(a)) return [];
  // Big Picture's lists hand over the catalog's own objects: byId puts the pictures that show on them.
  const shown = byId(a.id) || a;
  if (WALL_SPOTS[spot].some((k) => ownPic(shown, k))) return [];
  // A wide tile is made from the player's own logo when they set one (applyCover), so that's a picture too.
  if (spot === 'grid' && playerPic(shown, 'logo')) return [];
  const covers = [];
  for (const g of gamesOf(a.id, a)) {
    const c = byId(a.id + GAME_SEP + g.id);
    if (c && c.cover && !covers.includes(c.cover)) covers.push(c.cover);
    if (covers.length === WALL_MAX) break;
  }
  return covers.length >= 2 ? covers : [];
}
// `n` covers in rows of `cols`, over and over. When a row would start with the same cover as the one
// above, each row starts one further on, so no column is one cover all the way down.
function wallOrder(covers, n, cols) {
  const step = cols % covers.length ? 0 : 1;
  return Array.from({ length: n }, (_, i) => covers[(i + Math.floor(i / cols) * step) % covers.length]);
}
const wallTiles = (covers, n, w, cols) => wallOrder(covers, n, cols).map((c) => `<i style="background-image:url('${cssUrl(media(thumbOf(c, w)))}')"></i>`).join('');
// A pack's collage, for where its picture of a `spot` goes (packWall): four of its games' covers, two
// by two in place of its cover, in one row in place of a wide picture or a background. `w`: how wide
// the picture it stands in for is asked for. '' when there's none. Only a decoration: the tile
// already says the pack's name.
function packFour(a, w, spot = 'cover') {
  const covers = packWall(a, spot);
  if (!covers.length) return '';
  const wide = spot !== 'cover';
  const cols = wide ? 4 : 2;
  const pics = wallOrder(covers, 4, cols).map((c) => pic(thumbOf(c, w / cols), '', 'loading="lazy"')).join('');
  return `<span class="pack-four${wide ? ' in-row' : ''}" aria-hidden="true">${pics}</span>`;
}
const PICK_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';

// The main button for a game, whatever state it's in.
// `want`: the game's own page, where Save (Coming Soon) and Add to Library carry how many want it.
// lone: only the one main thing for the game's state (Play, Add to Library, Install, Easy Setup,
// Update, its progress...), for the Home banner, which shows that and Details. The rest (Locate
// Installed, the "…" menu, the other-version arrow on Play, Close Game, Pause and Cancel) stays on
// the game's page.
function actions(a, size = 'big', { want = false, lone = false } = {}) {
  const st = status(a), id = esc(a.id), sq = size === 'big' ? 'btn sq glass' : 'btn sq sm';
  const extra = (html) => (lone ? '' : html);
  // Asked for only when one of those buttons shows, and never for a game added by its link (the
  // website doesn't list it).
  const wants = () => (want && !a.custom ? wantTag(wantCount(a.id)) : '');
  // Setup Options is in the "…" menu. While the game's project has options the player hasn't
  // answered yet, the "…" button has a dot, and says how many.
  const asks = size === 'big' && !!S.library[a.id] && canSetUpAgain(a.id);
  const fresh = asks ? newPrepOpts(S.setup[a.id]).length : 0;
  const tip = fresh ? `${t('More')} · ${tn(fresh, '1 new option', '{n} new options')}` : t('More');
  const more = extra(`<button type="button" class="${sq}${fresh ? ' has-new' : ''}" data-act="menu" data-id="${id}" aria-label="${esc(tip)}" title="${esc(tip)}">${MORE}</button>`);
  const b = (cls, act, label, icon = '', tail = '') => `<button type="button" class="btn ${size} ${cls}" data-act="${act}" data-id="${id}">${icon}${label}${tail}</button>`;
  // A release that carries several games (a pack): each game sets up and plays from its own page, so
  // on the release's page the main button picks one of them, and says the pack is installed (its
  // games listed below then carry no Installed label). One that isn't installed yet only installs:
  // its games are listed under the button. Its download, an update and uninstalling still show here,
  // since they're the whole release's. Home's banner (lone) has no list, so there it stays Choose a
  // Game, which opens the page.
  const pack = size === 'big' && typeof isPackPage === 'function' && isPackPage(a);
  if (pack && !lone && st === 'get') return b('main', 'install', esc(t('Install')), DOWN) + `<button type="button" class="${sq}" data-act="have-it" data-id="${id}" aria-label="${esc(t('Locate Installed'))}" title="${esc(t('Locate Installed'))}">${FOLDER_OPEN}</button>` + more;
  const has = pack && !lone && !!S.library[a.id];
  const pick = pack ? b('main', 'pick-game', esc(has ? t('Installed · Choose a Game') : t('Choose a Game')), has ? CHECK : PICK_ICON) : '';
  if (pick && !['running', 'uninstalling', 'settingup', 'busy', 'paused'].includes(st)) {
    const update = st === 'update' ? b(lone ? 'main' : '', 'install', esc(t('Update')), DOWN) : '';
    return lone && update ? update : update + pick + more;
  }
  switch (st) {
    case 'running': return b('main', 'resume', esc(t('Back to the game')), PLAY) + extra(b('', 'stop', esc(t('Close game')))) + more;
    // Deleting a big folder takes a while: show it's on its way, with nothing to press meanwhile.
    case 'uninstalling': return `<div class="prog"><div class="track busy"><i></i></div><div class="lbl"><span>${esc(t('Uninstalling…'))}</span><span></span></div></div>`;
    case 'settingup': {
      const sj = S.setupJobs && (S.setupJobs[a.id] || S.setupJobs[parentId(a.id)]);
      if (sj) {
        const sp = setupProg(sj);
        // The whole pack's setup shows on its games' pages too, and is the one Cancel stops.
        const run = esc(S.setupJobs[a.id] ? a.id : parentId(a.id));
        const canCancel = extra(`<button type="button" class="${sq}" data-act="setup-cancel" data-id="${run}" aria-label="${esc(t('Cancel Setup'))}" title="${esc(t('Cancel Setup'))}">${XS}</button>`);
        return `<button type="button" class="prog su-prog" data-act="reopen-setup" data-id="${run}" data-su-prog="${run}" title="${esc(t('Show its setup'))}"><div class="track${sp.pct ? '' : ' busy'}"><i style="width:${sp.pct}%"></i></div><div class="lbl"><span>${esc(sp.label)}</span><span>${sp.pct ? sp.pct + '%' : ''}</span></div></button>` + canCancel + more;
      }
      return `<button type="button" class="btn ${size}" disabled>${esc(t('Its setup is open'))}</button>` + more;
    }
    case 'busy': return progress(a.id) + extra((canPause(a.id) ? `<button type="button" class="${sq}" data-act="dl-pause" data-id="${id}" aria-label="${esc(t('Pause'))}" title="${esc(t('Pause'))}">${PAUSE}</button>` : '') + `<button type="button" class="${sq}" data-act="cancel" data-id="${id}" aria-label="${esc(t('Cancel'))}" title="${esc(t('Cancel'))}">${XS}</button>`);
    case 'paused': return progress(a.id) + extra(`<button type="button" class="${sq}" data-act="dl-resume" data-id="${id}" aria-label="${esc(t('Resume'))}" title="${esc(t('Resume'))}">${PLAY.replace(/18/g, '14')}</button><button type="button" class="${sq}" data-act="cancel" data-id="${id}" aria-label="${esc(t('Cancel'))}" title="${esc(t('Cancel'))}">${XS}</button>`) + (size === 'big' ? more : '');
    case 'update': return b('main', 'install', esc(t('Update')), DOWN) + extra(b('', 'play', esc(t('Play')), PLAY)) + more;
    case 'installed': return easyNotReady(a.id) ? b('main easy', 'setup', esc(t('Easy Setup')), DISC_S.replace(/14/g, '18')) + more : isServer(a) ? b('main', 'play', esc(t('Start Server')), PLAY) + more : size === 'big' && !lone && otherInstalled(a).length ? `<span class="split">${withBuildLine(a, size, b('main', 'play', esc(t('Play')), PLAY))}<button type="button" class="btn ${size} main caret" data-act="play-pick" data-id="${id}" aria-label="${esc(t('Play another version'))}" title="${esc(t('Play another version'))}"><svg width="14" height="14" viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button></span>` + more : withBuildLine(a, size, b('main', 'play', esc(t('Play')), PLAY)) + more;
    case 'soon': return (a.custom ? `<button type="button" class="btn ${size}" disabled>${esc(t('Coming soon'))}</button>` : isSaved(a.id) ? b('save-on', 'unsave', esc(t('Saved')), SAVE_ICON(18, true), wants()) : b('main', 'addlib', esc(t('Save')), SAVE_ICON(18), wants())) + more;
    case 'nobuild': return S.os === 'linux' && hasWindowsBuild(a) ? b('main', 'use-proton', esc(t('Play With Proton')), PLAY) + more : `<button type="button" class="btn ${size}" disabled>${esc(noBuildText(a))}</button>` + more;
    // Easy Setup games say so: one press installs it and asks for the player's copy. The size is
    // on the game page (Size), not on the button. Locate Installed is a square button like "…",
    // its name in the tooltip.
    default: return (isSaved(a.id) ? (turnkey(a) ? b('main easy', 'install', esc(t('Easy Setup')), DISC_S.replace(/14/g, '18')) : b('main', 'install', esc(t('Install')), DOWN)) : b('main', 'addlib', esc(t('Add to Library')), PLUS, wants())) + (size === 'big' && !lone && !a.custom ? `<button type="button" class="${sq}" data-act="have-it" data-id="${id}" aria-label="${esc(t('Locate Installed'))}" title="${esc(t('Locate Installed'))}">${FOLDER_OPEN}</button>` : '') + more;
  }
}

// The part of recomplauncher.json that adds each feature, for the issue a player sends.
const SUP_KEYS = {
  easy_setup: '`game` and `start`',
  opens: '`"opens": "game"` next to `program` in `start`, or on each entry of `games` if you have that list. It says what players see after pressing Play, and `"game"` is only right when the game then starts without another press (a window that only shows progress first is fine)',
  settings: '`config` and `settings`',
  saves: '`saves`',
};
// The issue's text, in English for the developer: the one ask, then the links that do the work.
function supportIssue(ask) {
  const lines = ['Hi! I play this through RecompLauncher.', ''];
  if (ask.kind === 'repo') lines.push('Your repo has a `recomplauncher.json`, but your releases don\'t include it yet, so players don\'t get it. Could you put it at the top of your next release zip, next to the executable?');
  if (ask.kind === 'broken') {
    lines.push(`RecompLauncher can't read the \`recomplauncher.json\` in ${ask.game} ${ask.version}, so it skips the whole file: no Easy Setup, settings or save backups from it. The game still installs and plays as it is.`, '');
    lines.push(`The problem: ${ask.error}`, '');
    lines.push('To check a fix before you release it, turn on Developer tools in RecompLauncher (Settings → Developers) and add your build: its Developer tab reads the file and marks problems in red.');
  }
  if (ask.kind === 'none') lines.push('Could you add a `recomplauncher.json` to your releases? Then RecompLauncher sets the game up from the player\'s copy, shows its settings and backs up its saves.');
  if (ask.kind === 'gaps' || ask.kind === 'ours') {
    lines.push('Your `recomplauncher.json` already does a lot. These would finish it:');
    for (const r of ask.todo) lines.push(`- ${r.name}: ${SUP_KEYS[r.k]}${r.s === 'l' ? ' (RecompLauncher fills this in for now)' : ''}`);
  }
  if (ask.kind === 'verify') lines.push('Your game already gets its setup from your own `recomplauncher.json`. Thank you!');
  lines.push('');
  if (ask.kind !== 'verify' && ask.kind !== 'broken') {
    lines.push('The quickest way: ask your AI coding agent to read this and follow it. It writes the file and adds it to your release:', 'https://recomplauncher.com/sdk-files/recomplauncher-agent.md', '');
    lines.push('The guide, if you\'d rather do it yourself: https://recomplauncher.com/sdk', '');
  }
  if (!ask.verified) lines.push('Also: a free developer account puts the verified tick next to your name on your game\'s page, and lets you manage your listing:', 'https://recomplauncher.com/developers?signup=1');
  return lines.join('\n').trim();
}
// A new issue on the recomp's own page, asking for what Launcher Support says is missing. Opened for
// the player to send themselves; nothing is sent from here.
function askSupportUrl(a, ask) {
  const titles = { verify: 'RecompLauncher: verify as the developer', broken: `RecompLauncher can't read recomplauncher.json in ${ask.version}` };
  const title = titles[ask.kind] || 'RecompLauncher support';
  const body = supportIssue(ask);
  if (isSF(a.repo)) return repoIssues(a.repo);
  if (isLab(a.repo)) return `${repoHome(a.repo)}/-/issues/new?issue[title]=${encodeURIComponent(title)}&issue[description]=${encodeURIComponent(body)}`;
  return `${repoIssues(a.repo)}/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}
// Where a game's setup comes from, for the box's chip and its Ask. 'own': the project's own file
// (the core's answer: the installed folder's, or the catalog's copy of the release's). 'unchecked':
// the store says the release has one, but the catalog carries no copy, so the launcher hasn't read
// it and claims nothing from it until it's installed (the copy can be missing because the file is
// broken, or for another reason). 'repo': only its repo has one, which the launcher never reads.
// 'ours': our profile, turned on by hand for this game, is what sets it up, whatever the store says
// the release has. '' otherwise.
function supportSource(a, core, sup) {
  if (core && (core.from === 'folder' || core.from === 'release')) return 'own';
  if (core && core.from === 'ours') return 'ours';
  const sdk = sup ? sup.sdk : '';
  if (sdk === 'release') return 'unchecked';
  if (sdk === 'repo') return 'repo';
  return '';
}
// Each feature's state, as the core says (game_support): 'p' the project's own
// file, 'l' RecompLauncher (our profile, or a part it fills in), '' nobody yet. Save folders the
// catalog names itself are RecompLauncher's too. `opens` can also be 'launcher': Play opens the
// project's own launcher first, which counts as missing.
function supportStates(a, core) {
  const of = (k) => (core && (core[k] === 'p' || core[k] === 'l') ? core[k] : '');
  const named = (v) => Array.isArray(v) && v.length > 0;
  const or = (k, oursToo) => of(k) || (oursToo ? 'l' : '');
  // One game of a pack goes by its own line, the release's page by the core's answer for them all.
  const games = core && a.parent ? core.opens_games : null;
  const opens = games ? games[a.sub] : core && core.opens;
  return {
    easy_setup: of('easy_setup'),
    opens: ['p', 'l', 'launcher'].includes(opens) ? opens : '',
    settings: of('settings'),
    saves: or('saves', named(a.saves)),
  };
}
// Launcher Support, a box on Overview under Before You Play: what RecompLauncher can do for this
// recomp, and whether the project's own recomplauncher.json or RecompLauncher makes each part work.
// Only the core's answer (supOf): the window never works it out from the files itself.
const SUP_TIP = {
  p: N_('Set up by the developer.'),
  l: N_('Set up by RecompLauncher.'),
  '': N_('This game doesn\'t have it yet.'),
};
const SUP_FULL_TIP = N_('Works fully with RecompLauncher, set up by the developer.');
const SUP_GIT = '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3-10.5 5.6"/>';
// The Ask box, most important first: no file that reaches players, a feature nobody does, features
// we fill in for them, then only the verification. Null when there's nothing to ask.
function supportAsk(a, source, rows) {
  // no_ask: the store turned it off for this recomp (developers who asked not to be contacted about it).
  if (!a.repo || a.no_ask) return null;
  const d = devOf(a);
  const verified = !!(d && d.verified);
  const who = (d && d.name) || a.author || repoOwner(a);
  // Play opening the project's launcher first is as much a gap as no line at all.
  const gaps = rows.filter((r) => r.s === '' || r.s === 'launcher');
  const filled = rows.filter((r) => r.s === 'l');
  const base = { verified, todo: [...gaps, ...filled] };
  if (source === 'repo') return { ...base, kind: 'repo', text: t('The developer has this ready, but not in a release yet.') };
  // Not read yet: nothing is known to be missing, so there's nothing to ask for.
  if (source === 'unchecked') return null;
  if (source !== 'own') return { ...base, kind: 'none', text: t('Want RecompLauncher to set this game up for you?') };
  if (gaps.length) return { ...base, kind: 'gaps', text: t('Want the missing features too?') };
  if (filled.length) return { ...base, kind: 'ours', text: t('RecompLauncher filled in a part. The developer can add it for Full Support.') };
  if (!verified) return { ...base, kind: 'verify', text: tf('{who} isn\'t verified yet. Signing up gives their name the tick.', { who }) };
  return null;
}
// "A, B and C" in the player's language.
const listOf = (w) => { try { return new Intl.ListFormat(curLocale(), { type: 'conjunction' }).format(w); } catch (e) { return w.join(', '); } };
// A game's Launcher Support, the core's answer (game_support), the same one Easy Setup's button goes
// by (S.easy): renewSupport keeps it in step with the installed copy. Null: nothing sets it up.
const supOf = (a) => (S.sup || {})[a.parent || a.id] || null;
// The release's recomplauncher.json is there, but the launcher can't read it, so Play and Easy
// Setup skip it. The box says why instead of showing features, and the player can pass the
// problem on to the developer. The game still installs and plays as a plain install.
function supportProblemCard(a, problem) {
  const d = devOf(a);
  const g = S.library[a.id];
  const version = (g && g.tag) || storeTag(a, g) || a.version || '';
  const ask = { kind: 'broken', verified: !!(d && d.verified), todo: [], game: a.name || a.id, version, error: problem };
  const url = a.repo ? askSupportUrl(a, ask) : '';
  const gone = goneLine(a, url);
  const why = gone ? `<p>${esc(gone)}</p>` : '';
  const tell = a.repo && !a.no_ask ? `<button type="button" class="btn main" data-act="url" data-url="${esc(url)}"${gone ? ' disabled' : ''}>${esc(t('Tell the Developer'))}</button>${why}` : '';
  return `<div class="card sup-card"><div class="card-h sup-h"><h3>${esc(t('Launcher Support'))}</h3><span class="tag paused">${esc(t('File Problem'))}</span></div>
    <div class="sup-src">${byDev(a)}</div>
    <div class="sup-ask sup-problem"><p>${esc(t('This game\'s recomplauncher.json has a problem, so the launcher can\'t use it and sets nothing up from it. It still installs and plays; set it up the way its project explains.'))}</p><p class="sup-err">${esc(problem)}</p>${tell}</div></div>`;
}
function supportCard(a) {
  if (!a || a.soon) return '';
  const id = a.id;
  const core = supOf(a);
  if (core && core.problem) return supportProblemCard(a, String(core.problem));
  const sup = a.support && typeof a.support === 'object' ? a.support : null;
  const source = supportSource(a, core, sup);
  const st = supportStates(a, core);
  // Backups need someone to say where the game saves. Nothing is guessed, so with neither the
  // project's file nor ours naming a folder, the player picks it on the Saves tab.
  const savesLine = st.saves ? t('Your saves follow you to your other PCs and handhelds.') : t('RecompLauncher doesn\'t know where this game saves yet. Pick the folder on its Saves tab to use cloud saves.');
  const rows = [
    { k: 'easy_setup', name: N_('Easy Setup'), line: t('Pick your copy of the game and RecompLauncher sets it up for you.'), s: st.easy_setup, icon: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>' },
    { k: 'opens', name: N_('Straight to Game'), line: st.opens === 'launcher' ? t('Play opens the project\'s own launcher first. You start the game from there.') : t('Press Play and you\'re in the game. No other launcher opens first.'), s: st.opens, icon: '<path d="M13 3 5 13.5h6L10.5 21 19 10.5h-6z"/>' },
    { k: 'settings', name: N_('Game Settings'), line: t('Change resolution, frame rate and more in RecompLauncher, before you press Play.'), s: st.settings, icon: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>' },
    { k: 'saves', name: N_('Cloud Saves'), line: savesLine, s: st.saves, icon: '<path d="M7 18a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 8.5a4 4 0 0 1 0 9.5z"/>' },
  ];
  const n = rows.filter((r) => r.s && r.s !== 'launcher').length;
  // Full Support: all of it comes from the project's own file.
  const full = source === 'own' && rows.every((r) => r.s === 'p');
  const ask = supportAsk(a, source, rows);
  const svg = (d, cls) => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const markOf = (r) => {
    if (r.s === 'p') return '<svg class="sup-m sup-p" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="m7.5 12.3 3 3 6-6.3"/></svg>';
    if (r.s === 'l') return '<img class="sup-m sup-l" src="img/mark.svg" alt="">';
    if (r.s === 'launcher') return '<svg class="sup-m sup-w" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 7v5.5M12 16.9v.01"/></svg>';
    return svg('<path d="M7 12h10"/>', 'sup-no');
  };
  // The tooltip's second line says who set it up; the launcher window's own line says it all.
  const row = (r) => {
    const name = t(r.name), who = SUP_TIP[r.s] ? t(SUP_TIP[r.s]) : '';
    const label = `${name}: ${r.line}${who ? ' ' + who : ''}`;
    const tip = `<span class="sup-tip" aria-hidden="true"><span>${esc(r.line)}</span>${who ? `<span>${esc(who)}</span>` : ''}</span>`;
    return `<div class="sup-row${r.s ? ' on st-' + r.s : ''}" role="listitem" tabindex="0" aria-label="${esc(label)}"><span class="sup-ib">${svg(r.icon, 'sup-i')}</span><b class="sup-k">${esc(name)}</b><span class="sup-st">${markOf(r)}</span>${tip}</div>`;
  };
  // Where the setup comes from, and who made the game (with the tick when they're verified).
  const ourSetup = ['easy_setup', 'settings'].some((k) => st[k] === 'l');
  const chip = source === 'own' ? ['own', svg(SUP_GIT, 'sup-ci'), t('From the project')] : source === 'repo' ? ['repo', svg(SUP_GIT, 'sup-ci'), t('In the repo, not in a release yet')] : source === 'unchecked' ? ['repo', svg(SUP_GIT, 'sup-ci'), t('In the release, read once it\'s installed')] : source === 'ours' || ourSetup ? ['ours', '<img class="sup-ci" src="img/mark.svg" alt="">', t('From RecompLauncher')] : ['none', svg('<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>', 'sup-ci'), t('No support yet')];
  const badge = full ? `<span class="tag sup-full" role="img" tabindex="0" aria-label="${esc(`${t('Full Support')}: ${t(SUP_FULL_TIP)}`)}" data-tip="${esc(t(SUP_FULL_TIP))}">${svg('<path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z" fill="currentColor" stroke="none"/>', 'sup-star')}${esc(t('Full Support'))}</span>` : `<span class="tag ${n >= 3 ? 'complete' : 'paused'}" data-raw>${esc(tf('{n} of {total}', { n, total: rows.length }))}</span>`;
  const askUrl = ask ? askSupportUrl(a, ask) : '';
  const askGone = goneLine(a, askUrl);
  const why = askGone ? `<small>${esc(askGone)}</small>` : '';
  const askBox = ask ? `<div class="sup-ask sup-want"><p>${esc(ask.text)}${why}</p><button type="button" class="btn" data-act="url" data-url="${esc(askUrl)}"${askGone ? ' disabled' : ''}>${esc(ask.kind === 'verify' ? t('Ask to Verify') : t('Ask the Developer'))}</button></div>` : '';
  return `<div class="card sup-card"><div class="card-h sup-h"><h3>${esc(t('Launcher Support'))}</h3>${badge}</div>
    <div class="sup-src"><span class="sup-chip sup-${chip[0]}">${chip[1]}${esc(chip[2])}</span>${byDev(a)}</div>
    <div class="sup-list" role="list">${rows.map(row).join('')}</div>
    ${askBox}</div>`;
}
// A row's tooltip sits above it, or below when the top bar would cover it. Set in its own style,
// which a redraw of the page keeps.
function placeSupTip(row) {
  const tip = $('.sup-tip', row);
  tip.style.top = tip.style.bottom = '';
  const covered = tip.getBoundingClientRect().top < $('.topbar').getBoundingClientRect().bottom;
  if (!covered) return;
  tip.style.top = 'calc(100% + 4px)';
  tip.style.bottom = 'auto';
}
for (const ev of ['mouseover', 'focusin']) {
  document.addEventListener(ev, (e) => {
    const row = e.target.closest && e.target.closest('.sup-row');
    if (row) placeSupTip(row);
  });
}
// Scrolling can take a focused row up to the top bar, tooltip and all.
document.addEventListener('scroll', () => {
  const row = document.activeElement;
  if (row && row.classList.contains('sup-row')) placeSupTip(row);
}, true);
// A shine runs over Full Support once when a game's page opens. The page remembers it did: a redraw
// keeps the page's element, so it doesn't run again, and opening a page makes a new one. Not a CSS
// animation, which would start over whenever a redraw moves or replaces the badge.
function shineSupport() {
  const page = $('.gp'), badge = $('.sup-full');
  if (!page || !badge || page.supShone === S.arg) return;
  page.supShone = S.arg;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  badge.animate({ backgroundPosition: ['100% 0, 0 0', '0 0, 0 0'] }, { duration: 1000, delay: 700, easing: 'ease-in-out' });
}

// The other versions of this game that are installed too.
const otherInstalled = (a) => { const g = a && a.title && index().titles.get(a.title); return g ? g.every.filter((v) => v.id !== a.id && S.library[v.id]) : []; };
// A checkmark, a warning, or (null) a grey "don't know".
const okMark = (v) => (v ? `<span class="mark ok" title="${esc(t('Yes'))}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-label="${esc(t('Yes'))}"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span>`
  : v === null ? `<span class="mark maybe" title="${esc(t('Not sure'))}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-label="${esc(t('Not sure'))}"><path d="M7 12h10"/></svg></span>`
    : `<span class="mark no" title="${esc(t('Missing'))}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-label="${esc(t('Missing'))}"><path d="M12 7v6M12 17h.01"/></svg></span>`);

// Before playing: are the game's own files here? Your copy of the game and its other files. What
// it needs from the PC is in System requirements (sysReqTable).
// Everything found for a game (its discs, update and extra content), loaded once per scan.
async function loadCopies(id) {
  S.copyFiles = S.copyFiles || {};
  if (S.copyFiles[id]) return S.copyFiles[id];
  const own = S.owned[id], drop = (((S.settings.ui || {}).found_drop) || {})[id] || [];
  try { S.copyFiles[id] = await invoke('copy_files', { id, picked: own ? own.path : null, dropped: drop }); } catch (e) { S.copyFiles[id] = { files: own ? [{ path: own.path, name: baseName(own.path), folder: '', size: own.size || 0, region: own.region || '', kind: 'game', disc: null, verified: false, picked: true }] : [], missing_discs: [] }; }
  return S.copyFiles[id];
}
// "Game detected · 3 files found", opening the list of them.
function copyLine(id) {
  const c = (S.copyFiles || {})[id];
  if (!c && !(S.copyBusy || {})[id]) {
    S.copyBusy = Object.assign(S.copyBusy || {}, { [id]: true });
    loadCopies(id).then(() => { delete S.copyBusy[id]; if (S.view === 'game' && S.arg === id) refreshGame(); });
  }
  const n = c ? Math.max(c.files.length, 1) : 1;
  const gap = c && c.missing_discs.length ? ' · ' + tn(c.missing_discs.length, 'Disc {list} is missing', 'Discs {list} are missing').replace('{list}', c.missing_discs.join(', ')) : '';
  return `<button type="button" class="linkish copy-line" data-act="copies" data-id="${esc(id)}">${esc(t('Game detected'))} · ${esc(tn(n, '1 file found', '{n} files found'))}${esc(gap)}</button>`;
}
// Nothing found: "Not found", opening the same list, where Choose Another… points the game at a copy.
const missLine = (id) => `<button type="button" class="linkish copy-line" data-act="copies" data-id="${esc(id)}">${esc(t('Not found'))}</button>`;
// The player's copy as Before you play shows it: the file it's set up with (none yet: '') and the
// formats to ask for. The copy is the game's main input (`copy`); its other files are rows of their
// own (otherFileRows). Set up before and only due a new build (a new release): its copy is set up.
function copyState(id, su) {
  const setUp = su.inputs_ready || ['rebuild', 'build_missing'].includes((su.status || {}).reason);
  const file = setUp ? (su.copy || '') : '';
  return { file, exts: (su.copy_extensions || []).length ? su.copy_extensions : copyFormats(id).exts };
}
// The game's other files on Before you play, each as Easy Setup lists it: its update, more discs,
// keys. Optional ones (DLC) and the ones the launcher fetches itself aren't asked for here. One the
// player's .nup holds (Row::included) is in, said as Easy Setup says it.
// Before you play only says where each stands. Easy Setup (the game's main button) and the Manage
// tab are where they're picked: a second way in here only confused players, and could start a setup
// beside one already running.
function otherFileRows(su) {
  return (su.inputs || []).filter((r) => r.active && !r.optional && !r.runtime).map((r) => ({ k: r.label, v: r.path || r.included ? true : null,
    d: r.path ? tf('Set up with {file}', { file: baseName(r.path) }) : r.included ? ssIncluded(r) : r.help || t('Not set up yet'),
    todo: !r.path && !r.included, fix: '' }));
}
// Its last build was stopped partway: Before you play says so, and the main button sets it up again.
const BUILD_CUT = N_("Its last build didn't finish. Set it up again before you play.");
function cutRow() {
  return { k: t('Game build'), v: false, d: t(BUILD_CUT), fix: '' };
}
function readyRows(a) {
  const id = a.id, g = S.library[id], rows = [];
  const own = S.owned[id], su = S.setup[id];
  // A self-managed install doesn't need the player's copy or its update: Play just starts their
  // executable.
  const selfRun = !!(su && su.own_program);
  // While it builds, its copy and other files are in use: asking for them then only reads as missing.
  const building = status(a) === 'settingup' || buildWaits(id);
  // Only ask for the copy when the launcher can hand it to the game, and not while it builds.
  const askCopy = !selfRun && !building && feedsCopy(a);
  const cs = su && su.needs ? copyState(id, su) : null;
  // Set up without a copy to show: built from the copy (it plays without it).
  const st = setupStatus(id);
  // (or, after an update, built again from what its setup step kept)
  const builtOnly = !!(cs && !cs.file && st && ((st.ready && st.reason === 'built') || copyNotNeeded(id)));
  if (builtOnly && askCopy) rows.push({ k: t('Your copy of the game'), v: true, d: copyGoneText(id), fix: '' });
  // A copy found on this PC is fine as it is, set up or not: Easy Setup (the main button) uses it.
  else if (cs && askCopy) rows.push({ k: t('Your copy of the game'), v: cs.file || own ? true : null,
    d: cs.file ? tf('Set up with {file}', { file: baseName(cs.file) }) : own ? '' : su.copy ? t('Not set up yet') : t('Not found'), html: !cs.file && own ? copyLine(id) : '',
    tags: cs.file || own ? '' : fmtTags(cs.exts), todo: !cs.file && !own, fix: '' });
  else if (!g && S.easy.has(id) && askCopy) rows.push({ k: t('Your copy of the game'), v: own ? true : null,
    d: own ? t('It\'s set up for you after it installs.') : t('You insert it after it installs, and the launcher sets the game up.'), html: own ? copyLine(id) : '', tags: own ? '' : fmtTags(copyFormats(id).exts), fix: '' });
  else if (a.needs && askCopy) {
    const played = !!(g && g.last_played);
    rows.push({ k: t('Your copy of the game'), v: own || played ? true : null,
      d: !own && played ? t('Set up the first time you played') : '', html: own ? copyLine(id) : played ? '' : missLine(id),
      todo: !own && !played, fix: '' });
  }
  if (su && su.needs && askCopy) rows.push(...otherFileRows(su));
  if (st && st.detail === 'cut' && askCopy) rows.push(cutRow());
  return rows;
}
// The graphics APIs `system.*.graphics` names, as players know them.
const GRAPHICS_NAMES = { vulkan: 'Vulkan', opengl: 'OpenGL', d3d12: 'Direct3D 12', d3d11: 'Direct3D 11', d3d9: 'Direct3D 9', metal: 'Metal' };
// Windows 10 and 11 by their build numbers, as players know them ("Windows 10 2004").
const WINDOWS_RELEASES = {
  10240: '1507', 10586: '1511', 14393: '1607', 15063: '1703', 16299: '1709', 17134: '1803', 17763: '1809', 18362: '1903', 18363: '1909',
  19041: '2004', 19042: '20H2', 19043: '21H1', 19044: '21H2', 19045: '22H2', 22000: '21H2', 22621: '22H2', 22631: '23H2', 26100: '24H2', 26200: '25H2',
};
// A Windows version from recomplauncher.json ("10", "11" or "10.0.19041") as players know it:
// "Windows 10 2004", or "Windows 10 (build 19041)" for a build that isn't in the list.
function windowsName(version) {
  const parts = String(version).split('.');
  const build = Number(parts[2]);
  if (!build) return `Windows ${parts[0]}`;
  const name = `Windows ${build >= 22000 ? 11 : parts[0]}`;
  const release = WINDOWS_RELEASES[build];
  return release ? `${name} ${release}` : tf('{name} (build {build})', { name, build });
}
// A graphics API and its version as players know them: "Vulkan 1.3", "Direct3D 11" (a feature
// level that only repeats the API's number, like 11_0, is left out) or "Direct3D 12 (12_1)".
function graphicsName(api, version) {
  const name = GRAPHICS_NAMES[api] || api;
  if (!version) return name;
  const number = (api.match(/^d3d(\d+)$/) || [])[1];
  if (!number) return `${name} ${version}`;
  const repeats = new RegExp(`^${number}([._]0)*$`).test(version);
  return repeats ? name : `${name} (${version})`;
}
// A pill's words (sysneeds::Pill): the system and its version, the graphics API, or the processor
// feature ("AVX2").
function pillName(p) {
  if (p.row === 'cpu') return String(p.what).toUpperCase();
  if (p.row === 'gpu') return graphicsName(p.what, p.version);
  if (p.what === 'windows') return windowsName(p.version);
  return `${p.what === 'macos' ? 'macOS' : p.what} ${p.version}`;
}
// Said when the game starts on a PC older than it says it needs (the game page shows it too).
function systemOldText(name, o) {
  const what = o.what === 'glibc' ? `glibc ${o.want}` : `${o.what === 'macos' ? 'macOS' : 'Windows'} ${o.want}`;
  return tf('{name} needs {what} or newer, and this PC has {have}. It may not start.', { name, what, have: o.have });
}

// System requirements: the minimum and recommended PC the game's project gives (`system` in its
// recomplauncher.json), as the core reads them (system_requirements): from the installed release,
// or before install from the catalog's copy of the release it would get. Shown as written and never
// checked; "Your PC" beside them is only there for the player to compare.
S.sysreq = {};
const SYSREQ_LABELS = { os: N_('Operating System'), cpu: N_('Processor'), gpu: N_('Graphics Card'), ram: N_('Memory'), storage: N_('Storage') };
const SYSREQ_ORDER = Object.keys(SYSREQ_LABELS);
// Read again when what they come from changes: the installed build (install, update, a version
// switch, Change Build between Linux and Windows, uninstall), or before install the catalog's
// releases (a Linux or Mac build can come from one of its own) and the Proton setting, which pick
// the build Install would get.
function sysReqKey(id) {
  const g = S.library[id];
  if (g) return `${id}@${g.tag}@${g.asset || ''}@${g.proton ? 'windows' : ''}`;
  const a = byId(id) || {};
  return `${id}@${a.tag || ''}@${a.linux_tag || ''}@${a.macos_tag || ''}@${S.settings.proton ? 'proton' : ''}`;
}
// Everyone waiting on a read is drawn again when it comes (the desktop page and Big Picture can
// both be). A read that fails isn't kept, so the next draw asks again.
const sysReqWaiting = {};
function sysReqOf(id, redraw) {
  const k = sysReqKey(id);
  if (k in S.sysreq) return S.sysreq[k];
  if (sysReqWaiting[k]) {
    sysReqWaiting[k].add(redraw);
    return null;
  }
  sysReqWaiting[k] = new Set([redraw]);
  const got = (r) => {
    S.sysreq[k] = r || null;
    const waiting = sysReqWaiting[k];
    delete sysReqWaiting[k];
    waiting.forEach((f) => f());
  };
  invoke('system_requirements', { id }).then(got, () => delete sysReqWaiting[k]);
  return null;
}
// The free space beside Storage (install_room): on the game's drive once installed, before install
// on the drive an install would use. Asked for anew each time the card is drawn, so it's never an
// old figure; the card is drawn again only when the text it shows changes.
S.sysroom = {};
// A full drive shows as 0 B free: it's known, not missing.
const sysRoomText = (room) => (room && room.free != null && room.drive ? tf('{size} free on {drive}', { size: fmtB(room.free) || tf(SIZE_UNITS[0], { n: fmtNum(0) }), drive: room.drive }) : '');
// Everyone that asked while a read was out is drawn again when its answer changes the text.
const sysRoomWaiting = {};
function sysRoomOf(id, redraw) {
  if (sysRoomWaiting[id]) {
    sysRoomWaiting[id].add(redraw);
    return S.sysroom[id] || null;
  }
  sysRoomWaiting[id] = new Set([redraw]);
  invoke('install_room', { id }).catch(() => null).then((room) => {
    const waiting = sysRoomWaiting[id];
    delete sysRoomWaiting[id];
    const before = sysRoomText(S.sysroom[id]);
    S.sysroom[id] = room || null;
    if (sysRoomText(room) !== before) waiting.forEach((f) => f());
  });
  return S.sysroom[id] || null;
}
// The player's own system's table, for the desktop and Big Picture alike. The core sends every
// system's lines (for whatever shows them all) and names the one for this player's build in
// `yours`: only that one is shown here, so a player on Windows never sees the lines for a Mac.
// A row for each key either level gives (ours first, in their order, then the project's own under
// their names), and a column for each level it gives, plus the player's system, processor,
// graphics card, memory and free space when the launcher knows them. A cell the developer left
// empty gets a dash (sysReqGrid); a Your PC cell the launcher can't fill stays empty.
// The core's pills (what the build asks for that can be checked: its system's version, graphics
// API, processor features) go in their row under their level, and again under Your PC with the
// core's mark for this PC. A pill gives its row and column even with no text.
function sysReqTable(r, room) {
  const pills = r.pills || [];
  const sys = r.systems.find((s) => s.os === r.yours) || { minimum: [], recommended: [] };
  const lines = sys.minimum.concat(sys.recommended);
  if (!lines.length && !pills.length) return null;
  const rank = (k) => (SYSREQ_ORDER.includes(k) ? SYSREQ_ORDER.indexOf(k) : SYSREQ_ORDER.length);
  const keys = [...new Set(lines.map((l) => l.key).concat(pills.map((p) => p.row)))].sort((x, y) => rank(x) - rank(y));
  const pc = r.pc || {};
  const ram = pc.ram_gb ? tf('{n} GB', { n: pc.ram_gb }) : '';
  const yours = { os: pc.os || '', cpu: pc.cpu || '', gpu: pc.gpu || '', ram, storage: sysRoomText(room) };
  const textOf = (list, k) => (list.find((l) => l.key === k) || {}).text || '';
  const pillsAt = (level) => (k) => pills.filter((p) => p.row === k && p.level === level);
  // Under Your PC, each need once, though both levels may ask for it.
  const yourPills = (k) => pills.filter((p, i) => p.row === k && pills.findIndex((q) => q.what === p.what && q.version === p.version) === i);
  const cols = [
    { label: t('Minimum'), cell: (k) => textOf(sys.minimum, k), pills: pillsAt('minimum'), on: sys.minimum.length > 0 || pills.some((p) => p.level === 'minimum') },
    { label: t('Recommended'), cell: (k) => textOf(sys.recommended, k), pills: pillsAt('recommended'), on: sys.recommended.length > 0 || pills.some((p) => p.level === 'recommended') },
    { label: t('Your PC'), cell: (k) => (Object.prototype.hasOwnProperty.call(yours, k) ? yours[k] : ''), pills: yourPills, on: Object.values(yours).some(Boolean) || pills.length > 0, you: true },
  ].filter((c) => c.on);
  const rows = keys.map((k) => ({
    label: Object.prototype.hasOwnProperty.call(SYSREQ_LABELS, k) ? t(SYSREQ_LABELS[k]) : k,
    cells: cols.map((c) => c.cell(k)),
    pills: cols.map((c) => c.pills(k)),
  }));
  return { sys, cols, rows };
}
// One pill: its words, and under Your PC its mark (a tick when this PC has it, a cross when it
// doesn't, none in grey when the launcher can't tell). The mark carries its words for a screen
// reader.
const PILL_TICK = '<path d="m5 12.5 4.5 4.5L19 7.5"/>';
const PILL_CROSS = '<path d="M7 7l10 10M17 7 7 17"/>';
function pillHtml(p, you) {
  const name = esc(pillName(p));
  if (!you) return `<span class="sr-pill" dir="auto">${name}</span>`;
  if (p.have === null || p.have === undefined) return `<span class="sr-pill unk" dir="auto" title="${esc(t('Not sure'))}">${name}</span>`;
  const word = esc(p.have ? t('Yes') : t('Missing'));
  const mark = `<svg class="sr-pm" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${word}">${p.have ? PILL_TICK : PILL_CROSS}</svg>`;
  return `<span class="sr-pill ${p.have ? 'ok' : 'no'}" dir="auto" title="${word}">${mark}${name}</span>`;
}
// The table as a grid, its columns sized to the levels given. A long value is cut after a few lines
// (the whole text is its tooltip), so one cell can't make its row far taller than the rest. The
// last row's cells are marked so the Your PC column's tint can round off at its foot. Where the
// developer gave nothing for a row, a soft dash says so: no guess, no "same as minimum". Pills go
// under a cell's text.
function sysReqGrid(tb, cls) {
  if (!tb) return '';
  const youCls = (c) => (c.you ? ' you' : '');
  const head = tb.cols.map((c) => `<span class="sr-h${youCls(c)}">${esc(c.label)}</span>`).join('');
  const notStated = (end) => `<span class="sr-v sr-none${end}" title="${esc(t('Not stated by the developer'))}"><span>—</span></span>`;
  const cell = (v, c, end, pills) => {
    if (!v && !pills.length && !c.you) return notStated(end);
    const text = v || !pills.length ? `<span>${esc(v)}</span>` : '';
    const pillRow = pills.length ? `<span class="sr-pills">${pills.map((p) => pillHtml(p, c.you)).join('')}</span>` : '';
    return `<span class="sr-v${youCls(c)}${end}" dir="auto"${v ? ` title="${esc(v)}"` : ''}>${text}${pillRow}</span>`;
  };
  const body = tb.rows.map((row, ri) => {
    const end = ri === tb.rows.length - 1 ? ' end' : '';
    const cells = row.cells.map((v, i) => cell(v, tb.cols[i], end, row.pills[i] || [])).join('');
    return `<span class="sr-k${end}" dir="auto">${esc(row.label)}</span>${cells}`;
  }).join('');
  return `<div class="sr-grid ${cls}" style="--sr-cols:${tb.cols.length}"><span class="sr-c"></span>${head}${body}</div>`;
}
// One row of Ready to Play: its name and state, and its button while it's missing.
const checkRow = (r) => `<div class="set-row"><div class="k"><b>${esc(r.k)}</b>${r.html ? `<span>${r.html}${r.d ? ' ' + esc(r.d) : ''}</span>` : `<span>${esc(r.d)}</span>`}${r.tags ? `<span class="fmts">${r.tags}</span>` : ''}</div><div class="acts">${r.fix}${r.fix && r.v !== true ? '' : okMark(r.v)}</div></div>`;
// The desktop game page's card, above Reviews: the table for this player's system and the
// project's notes. Only what its recomplauncher.json says; nothing when it says nothing for this
// player's system.
function sysReqCard(a) {
  const redraw = () => { if (S.view === 'game' && S.arg === a.id) refreshGame(); };
  const r = sysReqOf(a.id, redraw);
  if (!r) return '';
  const tb = sysReqTable(r, sysRoomOf(a.id, redraw));
  if (!tb && !r.notes) return '';
  const forOs = tb && r.yours ? `<span class="sr-os">${osIcon(r.yours)}${esc(OS_NAME[r.yours] || r.yours)}</span>` : '';
  const notes = r.notes ? `<p class="sr-notes" dir="auto">${esc(r.notes)}</p>` : '';
  return `<div class="card sysreq"><div class="card-h"><h3>${esc(t('System Requirements'))}</h3>${forOs}</div>${sysReqGrid(tb, '')}${notes}</div>`;
}
const parseSize = (sz) => { const m = String(sz || '').match(/([\d.]+)\s*(KB|MB|GB)/i); return m ? parseFloat(m[1]) * { KB: 1024, MB: 1048576, GB: 1073741824 }[m[2].toUpperCase()] : 0; };

function readyCard(a) {
  // Only the game's own files: what it needs from the PC is under System requirements. A game with
  // no files to ask for has no card.
  const rows = readyRows(a);
  if (!rows.length) return '';
  // Rows have no buttons: a file not set up yet still counts as a thing to do (the main button does
  // it), unless it's a copy found on this PC.
  const bad = rows.filter((r) => r.v === false || r.todo).length;
  return `<div class="card ready"><div class="card-h"><h3>${esc(bad || !S.library[a.id] ? t('Before you play') : t('Ready to play'))}</h3><span>${esc(bad ? tn(bad, '1 thing to do', '{n} things to do') : t('Everything it needs is here'))}</span></div>
    ${rows.map(checkRow).join('')}</div>`;
}

// Play time from the sessions the launcher counted, on every PC of the account when signed in:
// this week, this month, and the last two weeks.
function playCard(g, a) {
  if (!g) return '';
  const { recent: ses, count, longest } = playStats(g.id, g.sessions);
  if (!count) return '';
  const now = Date.now() / 1000, sum = (from) => ses.filter((x) => x[0] >= from).reduce((acc, x) => acc + x[1], 0);
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
    const from = d.getTime() / 1000, to = from + 86400;
    days.push({ d, secs: ses.filter((x) => x[0] >= from && x[0] < to).reduce((acc, x) => acc + x[1], 0) });
  }
  const max = Math.max(60, ...days.map((x) => x.secs));
  const recent = days.some((x) => x.secs);
  // (Beta 67) The bars on the left, the numbers as a short list on the right: all the time played
  // first (it was the stats row's), then this week, this month, sessions and the longest one.
  // (Beta 68) Short times here ("2 hrs 8 min") so a long one never runs out of its column.
  const tot = a ? gamePlaytime(a) : null;
  const realSecs = (g) => (g && g.last_played && g.played_secs >= 60 ? g.played_secs : null);
  const ptSecs = !a ? [] : tot && tot.grouped ? [realSecs(tot), realSecs(recompPlaytime(a.id))] : [realSecs(tot)];
  const rows = [...(a ? playtimeRows(a, tot).map(([k, v], i) => [PT_IC.all, k, ptSecs[i] != null ? fmtTimeShort(ptSecs[i]) : v]) : []),
    [PT_IC.week, t('This week'), fmtTimeShort(sum(now - 7 * 86400))], [PT_IC.month, t('This month'), fmtTimeShort(sum(now - 30 * 86400))],
    [PT_IC.ses, t('Sessions'), fmtNum(count)], [PT_IC.long, t('Longest'), fmtTimeShort(longest)]];
  const bars = recent ? `<div class="bars" role="img" aria-label="${esc(t('Play time over the last two weeks'))}">${days.map((x) => `<div class="b" title="${esc(tf('{day}: {time}', { day: x.d.toLocaleDateString(curLocale(), { weekday: 'short', month: 'short', day: 'numeric' }), time: x.secs ? fmtTime(x.secs) : t('not played') }))}"><i class="${x.secs ? '' : 'z'}" style="height:${x.secs ? Math.max(6, Math.round((x.secs / max) * 100)) : 0}%"></i><span>${esc(x.d.toLocaleDateString(curLocale(), { weekday: 'narrow' }))}</span></div>`).join('')}</div>`
    : `<p class="muted pt-none">${esc(t('Not played in the last two weeks.'))}</p>`;
  return `<div class="card pt-card"><div class="card-h"><h3>${esc(t('Your play time'))}</h3><span>${esc(t('The last two weeks'))}</span></div>
    <div class="pt-body">${bars}<ul class="pt-list">${rows.map(([ic, k, v]) => `<li><span class="gs-k">${ic}${esc(k)}</span><b>${esc(v)}</b></li>`).join('')}</ul></div></div>`;
}

// About the original game, from Wikipedia.
async function loadInfo(id) {
  if (S.info[id] !== undefined) return;
  S.info[id] = 'loading';
  try { S.info[id] = await invoke('game_info', { id }); } catch (e) { S.info[id] = null; }
  if (S.view === 'game' && S.arg === id) refreshGame();
  if (window.tvRefresh) window.tvRefresh();
}
// The same for a game whose page is up: what it shows stays until the new answer is in.
async function rereadInfo(id) {
  if (S.info[id] === undefined || S.info[id] === 'loading') return;
  let found;
  try { found = await invoke('game_info', { id }); } catch (e) { return; }
  if (!found) return;
  S.info[id] = found;
  if (S.view === 'game' && S.arg === id) refreshGame();
  if (window.tvRefresh) window.tvRefresh();
}
// Screenshots from the recomp's own page, in an even grid; a click shows one big.
function devShots(a) { return (Array.isArray(a.screenshots) ? a.screenshots : []).filter((u) => /^https:\/\//.test(u)); }
function shotsCard(a) {
  const all = devShots(a);
  if (!all.length) return '';
  const n = all.length >= 6 ? 6 : all.length === 5 ? 4 : all.length;
  const cols = n === 4 ? 2 : Math.min(n, 3);
  return `<div class="card devshots-card"><h3 style="margin-bottom:12px">${esc(t('Screenshots'))}</h3><div class="devshots" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${all.slice(0, n).map((u, i) => `<button type="button" class="devshot" data-act="devshot" data-id="${esc(a.id)}" data-i="${i}" aria-label="${esc(tf('Screenshot {n}', { n: i + 1 }))}">${pic(u, '', 'loading="lazy"')}</button>`).join('')}</div></div>`;
}
function devShotView(id, i) {
  const all = devShots(byId(id) || {});
  if (!all.length) return;
  let at = Math.max(0, Math.min(all.length - 1, i));
  const draw = (box) => { const im = box.querySelector('.devshot-big'); if (im) im.innerHTML = pic(all[at]); const c = box.querySelector('.devshot-n'); if (c) c.textContent = `${at + 1} / ${all.length}`; };
  const m = modal(`<div class="devshot-big"></div><div class="acts devshot-acts"><button type="button" class="btn" data-x="prev"${all.length > 1 ? '' : ' disabled'}>‹</button><span class="devshot-n"></span><button type="button" class="btn" data-x="next"${all.length > 1 ? '' : ' disabled'}>›</button><button type="button" class="btn main" data-x="no">${esc(t('Close'))}</button></div>`, (x) => {
    if (x.dataset.x === 'prev') { at = (at - 1 + all.length) % all.length; draw(m); }
    if (x.dataset.x === 'next') { at = (at + 1) % all.length; draw(m); }
  }, t('Screenshots'));
  m.classList.add('devshot-modal');
  m.addEventListener('keydown', (e) => {
    if (all.length < 2 || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    at = (at + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length; draw(m);
  });
  draw(m);
}
// The player's own words about a game (Customize, Info): on its page, above everything about it.
const ownAbout = (id) => { const ab = (S.settings.ui || {}).abouts || {}; return String(ab[id] || ab[gameKey(byId(id))] || '').trim(); };
function ownAboutCard(id) {
  const txt = ownAbout(id);
  if (!txt) return '';
  return `<div class="card own-about"><div class="card-h" style="margin-bottom:10px"><h3>${esc(t('Your Description'))}</h3><button type="button" class="btn sm" data-act="customize" data-id="${esc(id)}">${esc(t('Edit'))}</button></div>${txt.split(/\n\s*\n/).map((p) => `<p dir="auto">${esc(p.trim())}</p>`).join('')}</div>`;
}
function aboutCard(a) {
  if (a.about && (a.about.summary || aboutFacts(a.about).length)) return igdbCard(a.about);
  // A pack's Wikipedia article would be one of its games' (each game has its own About on its page): a
  // pack shows only the About set for it on the site, left empty when none fits the whole pack.
  if (isPackPage(a)) return '';
  const i = S.info[a.id];
  if (i === undefined) loadInfo(a.id);
  if (!i || i === 'loading') return '';
  return `<div class="card about-game"><div class="card-h" style="margin-bottom:10px"><h3>${esc(tf('About {title}', { title: i.title }))}</h3><span>${esc(i.kind)}</span></div>
    ${i.text.split('\n\n').map((p) => `<p>${esc(p)}</p>`).join('')}
    <p class="src">${esc(t('From Wikipedia, under CC BY-SA.'))} <a href="#" data-url="${esc(i.url)}">${esc(t('Read the whole article'))}</a></p></div>`;
}

// The facts as small tiles, the label over its value, in even rows: three across when they fill
// rows of three, otherwise two, and a last odd one takes the whole row.
function factGrid(facts) {
  const cols = facts.length % 3 === 0 ? 3 : 2;
  const odd = cols === 2 && facts.length % 2 === 1;
  return `<dl class="facts-grid c${cols}">${facts.map(([k, v], i) => `<div${odd && i === facts.length - 1 ? ' class="wide"' : ''}><dt>${esc(k)}</dt><dd dir="auto">${esc(v)}</dd></div>`).join('')}</dl>`;
}
// About the original game, from IGDB or LaunchBox: what it is, then the facts there are.
function igdbCard(ab) {
  const facts = aboutFacts(ab), src = aboutSource(ab), score = Number.isFinite(Number(ab.rating)) && ab.rating !== null && ab.rating !== '' ? Math.round(Number(ab.rating)) : null;
  return `<div class="card about-game igdb"><div class="card-h" style="margin-bottom:10px"><h3>${esc(t('About the game'))}</h3>${score !== null ? `<span class="score-b" title="${esc(t('Critic and player score'))}"><b>${score}</b>${esc(t('Critic and player score'))}</span>` : ''}</div>
    ${ab.summary ? String(ab.summary).split(/\n\s*\n/).map((p) => `<p dir="auto">${esc(p.trim())}</p>`).join('') : ''}
    ${facts.length ? factGrid(facts) : ''}
    ${src ? `<p class="src"><a href="#" data-url="${esc(src.url)}">${esc(src.label)}</a></p>` : ''}</div>`;
}

// What's new for the games you have: their releases from the last two months.
async function loadNews() {
  try { S.news = (await invoke('news')) || []; } catch (e) { S.news = []; }
  if (S.view === 'home') render(true);
}
const notesLine = (txt) => mdText(txt, false).split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/^[#>*\-\s]+/, '').replace(/[*_`]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim()).filter((l) => l.length > 3).slice(0, 2).join(' ');
function newsSection() {
  const n = S.news || [];
  if (!n.length) return '';
  const list = n.length === 1 ? n : n.slice(0, Math.min(4, n.length - (n.length % 2)));
  return `<section class="shelf"><div class="shelf-h"><div><h2>${esc(t('What\'s new for your games'))}</h2></div></div><div class="news-grid${list.length === 1 ? ' one' : ''}">${list.map((x) => { const a = byId(x.id) || {}; return `<button type="button" class="news" data-act="news-open" data-id="${esc(x.id)}">
      ${a.cover ? pic(thumbOf(a.cover, 160), '', 'loading="lazy"') : '<span class="ph"></span>'}
      <span class="in"><span class="kick">${esc(x.name)}</span><b>${esc(x.title)}</b><small>${esc(date(x.date))}${x.have ? ' · ' + esc(t('Installed')) : S.updates[x.id] === x.tag ? ' · ' + esc(t('Ready to update')) : ''}</small><span class="p">${esc(notesLine(x.notes) || t('No notes for this one.'))}</span></span></button>`; }).join('')}</div></section>`;
}

// The "Offline" mark: the list is the copy on disk because the site couldn't be reached, or the
// site is resting after trouble (the launcher waits a while before asking it again).
const offNow = () => !!(S.offline || S.netOff);
// The site resting after trouble: "Offline", or, when it answered that it's busy (5xx, 429), that
// it's busy and the launcher is retrying.
function netPill() { const o = $('#offline'); if (!o) return; o.hidden = !offNow(); o.textContent = S.netBusy && !S.offline ? t('Website Busy, Retrying') : t('Offline'); }
T.event.listen('net', ({ payload }) => { S.netOff = !!(payload && payload.offline); S.netBusy = !!(payload && payload.busy); netPill(); });
invoke('net_state').then((n) => { S.netOff = !!(n && n.offline); S.netBusy = !!(n && n.busy); netPill(); }).catch(() => {});

// ---------- pages ----------
function offlineNote() {
  return S.offline ? `<div class="offline"><span style="width:8px;height:8px;border-radius:50%;background:var(--warn);flex:none"></span>${esc(t('You\'re offline, so this is the list as it was the last time the launcher could reach it.'))}</div>` : '';
}

function pageHome() {
  // What players say about each recomp (at most once an hour), for Top Rated by Players.
  wantCounts();
  const apps = visible();
  if (!apps.length) return S.cat ? `<div class="page">${offlineNote()}<div class="empty"><h2>${esc(t('Nothing in the Catalog right now'))}</h2></div></div>` : `<div class="loading">${esc(t('Loading…'))}</div>`;
  const mine = apps.filter(forOS);
  const pool = (mine.length ? mine : apps).filter((a) => !a.soon);
  const feats = turnkeyFirst(bannerApps() || oneEach(uniq([...pool.filter((a) => a.hero && notPC(a)).sort(byDl), ...pool.filter(notPC).sort(byDl)].map((a) => a.id)).map(byId)).slice(0, 6));
  S.slide = Math.min(S.slide || 0, Math.max(0, feats.length - 1));
  // The banner and the weekly chart stay per recomp (picked and ranked as one); the rows list its games.
  const games = withGames(pool);
  const ready = oneEach(games.filter(easyTag).sort(byNew), true);
  const played = jumpRecs().sort((x, y) => (y.last_played || 0) - (x.last_played || 0) || (y.installed_at || 0) - (x.installed_at || 0)).map((g) => libApp(g));
  const found = foundInFolders();
  const easy = oneEach(games.filter((a) => S.easy.has(a.parent || a.id) && easyTag(a) && !haveAny(a)));
  const fav = favs().map((id) => libApp(S.library[id]));
  // Settings → Appearance can turn the banner off, so Home starts with the player's own games.
  const showBanner = feats.length && !(S.settings.ui || {}).hide_hero;
  return `<div class="page home">${offlineNote()}
    ${showBanner ? slider(feats) : ''}
    ${homeLayout({
      played: () => (played.length ? shelf('played', t('Jump back in'), played, { mine: true, quick: true, see: true, sub: (a) => esc(S.library[a.id] && S.library[a.id].last_played ? tf('Played {when}', { when: ago(S.library[a.id].last_played) }) : t('Not played yet')) }) : ''),
      favs: () => (fav.length ? shelf('favs', t('Favorites'), fav, { mine: true, quick: true, see: true }) : ''),
      ready: () => (ready.length >= 4 ? shelf('ready', t('Ready to Play'), ready, { see: true, note: t('The launcher sets these up for you. No extra steps.') }) : ''),
      updated: () => shelf('updated', t('Recently updated'), recentlyUpdated(games), { see: true, sub: (a) => esc(tf('Updated {when}', { when: ago(Date.parse(a.released) / 1000) })) }),
      follow: () => (follows().length ? shelf('follow', t('From developers you follow'), oneEach(games.filter((a) => a.dev && follows().includes(a.dev)).sort(byNew), true), { see: true, sub: (a) => esc((devOf(a) || {}).name || a.author || '') }) : ''),
      found: () => (found.length ? foundSection(found) : (S.settings.rom_dirs || []).length ? '' : foundCallout()),
      trend: () => trendShelf(pool),
      rated: () => { const top = topRated(pool); return top.length >= 4 ? shelf('rated', t('Top Rated by Players'), top) : ''; },
      new: () => shelf('new', t('Just added'), oneEach([...games].sort(byNew), true), { see: true, turnkey: true }),
      easy: () => (easy.length >= 2 ? shelf('easy', t('Drop in Your Copy'), easy, { see: true, note: t('Pick your copy of the game (a disc image or ROM) and these are set up for you, with their settings right in the launcher.') }) : ''),
      news: () => newsSection(),
    })}
  </div>`;
}

// ---------- Home's order, from the website (admin: Launcher > Home page) ----------
// The rows in their built-in order. '@app_home' is where the App Home Banner sat before the website
// could move it; it's used only when the website's list hasn't come (yet, or ever).
const HOME_ROWS = ['played', 'favs', 'ready', '@app_home', 'updated', 'follow', 'found', 'trend', 'rated', 'new', 'easy', 'news'];
// The website's list ({v: 1, items, hide}): undefined until asked, null when there isn't one, and then
// Home keeps its built-in order. It's asked for at start, every 10 minutes, and when Home opens
// (at most once a minute), so a change in the admin shows the next time a player opens Home.
let homeAt = 0;
async function homeSync() {
  homeAt = Date.now();
  const before = JSON.stringify(S.home || null);
  let v = null;
  try { v = await invoke('home_layout'); } catch (e) { v = S.home || null; }
  S.home = v && Array.isArray(v.items) ? v : null;
  if (JSON.stringify(S.home) === before) return;
  if (S.view === 'home') render(true);
  // Big Picture's Home follows the same list.
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
function homeMaybe() { if (Date.now() - homeAt > 60 * 1000) homeSync(); }
// The order to draw: the website's items, with any row this version has that the list doesn't name
// (a row newer than the list) put back after the row it usually follows. Hidden rows stay out.
function homePlan(home) {
  const rowsOnly = HOME_ROWS.filter((k) => k[0] !== '@');
  // No list, or something that isn't one (Beta 70 kept other data under S.home by mistake): the
  // built-in order, so Home still draws.
  if (!home || !Array.isArray(home.items)) return HOME_ROWS.map((k) => (k[0] === '@' ? { k: 'spot', slot: k.slice(1) } : { k: 'row', id: k }));
  const known = (x) => x && (x.k === 'box' || x.k === 'banner' || (x.k === 'row' && rowsOnly.includes(x.id)));
  const plan = home.items.filter(known);
  const named = new Set([...plan.filter((x) => x.k === 'row').map((x) => x.id), ...(Array.isArray(home.hide) ? home.hide : [])]);
  rowsOnly.forEach((id, i) => {
    if (named.has(id)) return;
    const before = rowsOnly.slice(0, i).reverse().find((r) => plan.some((x) => x.k === 'row' && x.id === r));
    const at = before ? plan.findIndex((x) => x.k === 'row' && x.id === before) + 1 : 0;
    plan.splice(at, 0, { k: 'row', id });
  });
  return plan;
}
// rows: id => a function that draws it (only rows that show are drawn).
function homeLayout(rows) {
  return homePlan(S.home).map((x) => {
    if (x.k === 'row') return rows[x.id] ? rows[x.id]() : '';
    if (x.k === 'spot') return sponsBand(x.slot);
    if (x.k === 'banner') return homeBanner(x);
    return homeBox(x);
  }).join('');
}
const HOME_ICONS = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  gift: '<rect x="3" y="9" width="18" height="12" rx="2"/><path d="M3 13h18M12 9v12M12 9c-2-4-6-4-6-1.5S9 9 12 9c3 0 6-1 6-1.5S14 5 12 9"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  heart: '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>',
  pad: '<rect x="2.5" y="7" width="19" height="11" rx="5"/><path d="M7 11v3M5.5 12.5h3M15.5 12h.01M17.5 14h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  sparkle: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
};
const homeIcon = (k) => (k === 'disc' || !HOME_ICONS[k] ? (k === 'disc' ? DISC_L : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${HOME_ICONS.info}</svg>`) : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${HOME_ICONS[k]}</svg>`);
const HOME_GO = { 'go:discover': 'discover', 'go:soon': 'soon', 'go:library': 'library', 'go:settings': 'settings' };
const homeClosed = () => (S.settings.ui || {}).home_closed || [];
// Whether an info box is for this player right now (the website can't know these, so it asks).
function homeBoxShows(x) {
  if (x.close && homeClosed().includes(Number(x.id))) return false;
  if (x.when === 'no_folders') return !(S.settings.rom_dirs || []).length;
  if (x.when === 'signed_out') return !accountId();
  if (x.when === 'signed_in') return !!accountId();
  return true;
}
// An info box's words in the player's language (or its base one: es for es-419), where the website
// translated them when the admin saved; else as the admin typed them. Only these regional languages
// fall back, so zh-Hant never gets another script's words.
const HOME_TR_BASE = { 'en-GB': 'en', 'es-419': 'es', 'fr-CA': 'fr', 'pt-BR': 'pt' };
function homeWord(x, k) {
  const tr = x.tr && typeof x.tr === 'object' ? x.tr : {};
  const lang = String(curLang() || 'en');
  const m = tr[lang] || (HOME_TR_BASE[lang] && tr[HOME_TR_BASE[lang]]);
  const v = m && typeof m[k] === 'string' && m[k].trim() ? m[k] : x[k];
  return typeof v === 'string' ? v : '';
}
// What an info box's button does, when it has a label and does something the launcher allows: add
// a ROM folder, open one of its screens, a game it has, or an https link. Null leaves the button
// out. Home and Big Picture's Home both ask here, so a box does the same thing in each.
function homeBoxAct(x) {
  if (!x || !homeWord(x, 'btn')) return null;
  if (x.act === 'rom-add') return { act: 'rom-add' };
  if (HOME_GO[x.act]) return { act: 'go', view: HOME_GO[x.act] };
  if (x.act === 'game' && byId(x.arg)) return { act: 'game', id: String(x.arg) };
  const url = x.act === 'link' ? httpsOnly(x.arg) : '';
  return url ? { act: 'link', url } : null;
}
// An info box from the admin, in the same look as "It finds the games you already have", in the
// player's language when it's translated; the button does only what the launcher allows.
function homeBox(x) {
  if (!homeBoxShows(x)) return '';
  const title = homeWord(x, 'title'), text = homeWord(x, 'text'), label = homeWord(x, 'btn');
  const a = homeBoxAct(x);
  const attrs = !a ? ''
    : a.act === 'rom-add' ? 'data-act="rom-add"'
    : a.act === 'go' ? `data-act="home-go" data-v="${esc(a.view)}"`
    : a.act === 'game' ? `data-act="open" data-id="${esc(a.id)}"`
    : `data-act="note-url" data-url="${esc(a.url)}"`;
  const btn = attrs ? `<button type="button" class="btn main" ${attrs}>${esc(label)}</button>` : '';
  const close = x.close ? `<button type="button" class="tn-x" data-act="home-close" data-id="${esc(String(x.id))}" aria-label="${esc(t('Close'))}" title="${esc(t('Close'))}">${XMARK}</button>` : '';
  return `<div class="callout home-box"><span class="ic">${homeIcon(x.icon)}</span><div class="k">${title ? `<b dir="auto">${esc(title)}</b>` : ''}${text ? `<span dir="auto">${esc(text)}</span>` : ''}</div>${btn}${close}</div>`;
}
// A banner spot the website placed: what's booked in it, drawn like the App Home Banner.
function homeBanner(x) {
  const sp = x && x.sp;
  if (!sp || !sp.id || !sp.img || sponsOff()) return '';
  const img = /^https?:/i.test(sp.img) ? sp.img : SITE + sp.img;
  return `<section class="shelf sp-band"><button type="button" class="sp-tile" data-act="sp-go" data-id="${esc(String(sp.id))}" data-sp="${esc(String(sp.id))}" aria-label="${esc(sp.alt || '')}"><img src="${esc(media(img))}" alt="${esc(sp.alt || '')}" loading="lazy" decoding="async"><span class="sp-tag">${esc(sp.house ? t('From us') : t('Sponsored'))}</span></button></section>`;
}

// ---------- Trending This Week (the site's weekly chart of the most played recomps) ----------
// undefined while it's on its way (a placeholder row holds its place), null when it couldn't come.
async function loadTrending() {
  try { const c = await invoke('trending'); S.trend = c && Array.isArray(c.entries) ? c : null; } catch (e) { S.trend = null; }
  if (S.view === 'home') render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
// ---------- Top Rated by Players (the website's row, from what players say) ----------
// The core's top_rated, best first, of the recomps this Home shows: one for each game, the version
// players rate best. Home and Big Picture show it with 4 or more, like the website.
function topRated(pool) {
  const at = new Map((S.topRated || []).map((x, i) => [x.id, i]));
  return oneEach(pool.filter((a) => at.has(a.id)).sort((x, y) => at.get(x.id) - at.get(y.id)), true);
}
// The chart's games this player can see, each version on its own, with the chart's own ranks.
function trendList(pool) {
  const c = S.trend;
  if (!c || !Array.isArray(c.entries)) return [];
  const here = new Set(pool.map((a) => a.id));
  return c.entries.filter((e) => e && typeof e.id === 'string' && Number(e.rank) > 0 && here.has(e.id)).slice(0, 20).map((e) => ({ a: byId(e.id), e })).filter((x) => x.a && !x.a.soon);
}
// How it moved since last week, as a small chip in the cover's bottom-right corner (the website's
// look): up or down by so many places, new, back again, or the same. cls is the chip's own class.
function trendChip(e, cls = 'badge tmove') {
  const arrow = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  if (!e || (S.trend && S.trend.first)) return '';
  const last = Number(e.last) || 0, rank = Number(e.rank) || 0;
  if (e.move === 'up' && last > rank) return `<span class="${cls} up" title="${esc(tf('Up {n} from last week', { n: last - rank }))}">${arrow('M12 6l7 9H5z')}${fmtNum(last - rank)}</span>`;
  if (e.move === 'down' && rank > last && last) return `<span class="${cls} down" title="${esc(tf('Down {n} from last week', { n: rank - last }))}">${arrow('M12 18l7-9H5z')}${fmtNum(rank - last)}</span>`;
  if (e.move === 'new') return `<span class="${cls} new" title="${esc(t('New Entry'))}">${esc(t('New'))}</span>`;
  if (e.move === 're') return `<span class="${cls} re">${esc(t('Re-entry'))}</span>`;
  return `<span class="${cls} same" title="${esc(t('Same as last week'))}">=</span>`;
}
// "By" the developer: their page's name with the tick when they're verified, else the project's owner.
function byDev(a, tick = true) {
  const d = devOf(a), name = (d && d.name) || a.author || repoOwner(a);
  if (!name) return '';
  return `<span class="bydev">${esc(tf('By {who}', { who: name }))}${tick && d && d.verified ? TICK(13) : ''}</span>`;
}
// "By" the developer as plain words, for Big Picture's line under a poster.
function byLine(a) {
  const name = (devOf(a) || {}).name || a.author || '';
  return name ? tf('By {who}', { who: name }) : '';
}
function trendShelf(pool) {
  const fallback = () => shelf('popular', t('Popular right now'), oneEach(pool.filter(notPC).sort(byDl)), { see: true, turnkey: true });
  // On its way: a row of empty posters the same height, so nothing moves when it comes in.
  if (S.trend === undefined) return `<section class="shelf trend-wait" aria-hidden="true"><div class="shelf-h"><div><h2>${esc(t('Trending This Week'))}</h2></div></div><div class="viewport"><div class="track">${'<div class="tile ghost"><div class="poster"><span class="ph"></span></div><span class="t"></span></div>'.repeat(8)}</div></div></section>`;
  const list = trendList(pool);
  if (!list.length) return fallback();
  const ranks = new Map(list.map((x) => [x.a.id, x.e]));
  return shelf('trend', t('Trending This Week'), list.map((x) => x.a), { see: true, seeKey: 'popular', rank: (a) => Number((ranks.get(a.id) || {}).rank) || 0, move: (a) => trendChip(ranks.get(a.id)), sub: (a) => byDev(a) });
}

// Games found in the scan that have no version in the Library, including saved games that
// are not installed yet. Desktop and Big Picture Home use the same selection and count.
function foundInFolders() {
  const have = new Set([...Object.keys(S.library), ...Object.keys(saved())]);
  const titles = new Set([...have].map(byId).filter(Boolean).map((a) => a.title).filter(Boolean));
  return oneEach(Object.keys(S.owned).filter((id) => !have.has(id)).map(byId).filter((a) => a && !a.soon && forOS(a) && !(S.settings.hide_ai && isAI(a)) && !isHidden(a.id) && !(a.title && titles.has(a.title))).sort(byDlConsolesFirst));
}

// Games the player owns (found in their ROM folders) that have a recomp they haven't installed.
function foundCallout() {
  return `<div class="callout"><span class="ic">${DISC_L}</span><div class="k"><b>${esc(t('It finds the games you already have'))}</b><span>${esc(t('Point the launcher at your ROM and disc image folders. It shows which have recomps and sets them up with your copy.'))}</span></div><button type="button" class="btn main" data-act="rom-add">${esc(t('Add a folder'))}</button></div>`;
}
// Games the player already has, found in their folders: one click to install and set up.
function foundSection(found) {
  const list = found.length === 1 ? found : found.slice(0, Math.min(4, found.length - (found.length % 2)));
  const more = found.length - list.length;
  const one = t('You already have this game. Install one and the launcher sets it up with your copy.');
  const many = t('You already have these games. Install one and the launcher sets it up with your copy.');
  // The ones already in the Library aren't here, so the count and the "more in Discover" note
  // would otherwise read as everything the player owns.
  const notYet = t('None of them are in your Library yet.');
  const intro = found.length === 1 ? one : many + ' ' + notYet;
  return `<section class="shelf"><div class="shelf-h"><div><h2>${esc(t('Found in your folders'))}</h2><p>${esc(intro)}${more ? ' ' + esc(tn(more, '1 more in the Catalog.', '{n} more in the Catalog.')) : ''}</p></div><div class="pager">${seeAllBtn('found')}</div></div>
    <div class="news-grid${list.length === 1 ? ' one' : ''}">${list.map((a) => `<div class="news found-card"><button type="button" class="fc-open" data-act="open" data-id="${esc(a.id)}" aria-label="${esc(a.name)}">${a.cover ? pic(thumbOf(a.cover, 160), '', 'loading="lazy"') : '<span class="ph"></span>'}
      <span class="in"><span class="kick">${esc(t('You have it'))}</span><b>${esc(a.name)}</b><small class="based">${DISC_S}${esc(baseName(S.owned[a.id].path))}</small><span class="p">${[esc(a.game || ''), consoleHTML(a)].filter(Boolean).join(' · ')}</span></span></button>
      <div class="acts">${S.jobs[a.id] ? progress(a.id) : `<button type="button" class="btn main" data-act="install" data-id="${esc(a.id)}">${DOWN}${esc(t('Install'))}</button>`}</div></div>`).join('')}</div></section>`;
}
// The games Ruben picks for the top of Home, in his order: this system's own list when the catalog
// has them per system ("banners": {windows, macos, linux}), else the one "banner" for all. Null when
// none of them can be shown here, and Home picks them itself as before. Big Picture's dock uses it too.
function bannerIds(cat, os) {
  const per = cat && cat.banners && typeof cat.banners === 'object' && Array.isArray(cat.banners[os]) ? cat.banners[os] : null;
  return per && per.length ? per : cat && Array.isArray(cat.banner) ? cat.banner : [];
}
window.bannerApps = () => {
  const ids = bannerIds(S.cat, S.os);
  if (!ids.length) return null;
  const vis = new Set(visible().map((a) => a.id));
  // Six at the most (the site picks up to six for each system, and they change every day).
  const list = uniq(ids).map(byId).filter((a) => a && vis.has(a.id) && !a.soon && forOS(a) && (a.hero || a.cover)).slice(0, 6);
  return list.length ? list : null;
};
// Ruben's own tag and line for a game on the banner, if he gave it one.
window.bannerInfo = (id) => (S.cat && S.cat.bannerInfo && typeof S.cat.bannerInfo === 'object' && S.cat.bannerInfo[id]) || {};
// Why a game is on the banner, in the player's language: the kind of pick the site made ("kind": Trending,
// Playing Now...), else the tag typed on the site, plus one fact when there is one (its place on this week's
// chart, when it was updated or first came out). { kind, label, fact }; label is empty when there's nothing to say.
const BANNER_KINDS = { rising: N_('Trending'), playing: N_('Playing Now'), updated: N_('Just Updated'), playtime: N_('Most Played'), new: N_('New Arrival'), gem: N_('Hidden Gem'), popular: N_('Most Popular') };
// When a catalog date was (a banner's, a version's latest release), said like ago(). A date with no time
// ('2026-11-30') is a day on the player's own calendar, so it's today or yesterday by the date, not by the
// hours gone; a full time goes to ago() as it is. '' for a date that can't be read.
const bannerWhen = (at) => {
  if (typeof at !== 'string' || !at) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(at);
  if (!m) { const ms = Date.parse(at); return isNaN(ms) ? '' : ago(ms / 1000); }
  const day = new Date(+m[1], m[2] - 1, +m[3]);
  if (day.getMonth() !== m[2] - 1 || day.getDate() !== +m[3]) return '';
  const now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - day) / 86400000);
  // ago() is given exactly that many days back (not the date's midnight, which a clock change can make an
  // hour short); a month or more back it would show a date, so that's the day itself.
  return days < 31 ? ago(Date.now() / 1000 - Math.max(0, days) * 86400) : date(day);
};
// "Updated this week" for a version in a list of versions, or '' when the catalog has no date for it.
const updatedSay = (v) => {
  const when = bannerWhen(v.released);
  return when ? tf('Updated {when}', { when }) : '';
};
window.bannerKick = (id) => {
  const b = bannerInfo(id);
  const kind = Object.prototype.hasOwnProperty.call(BANNER_KINDS, b.kind) ? b.kind : '';
  const when = kind === 'updated' || kind === 'new' ? bannerWhen(b.at) : '';
  const fact = Number(b.rank) > 0 ? tf('No. {n} This Week', { n: Number(b.rank) }) : when && kind === 'updated' ? tf('Updated {when}', { when }) : when && kind === 'new' ? tf('Released {when}', { when }) : '';
  return { kind, label: kind ? t(BANNER_KINDS[kind]) : String(b.tag || ''), fact };
};
// A logo that didn't load stays a written title, also when the page is drawn again.
const BAD_LOGOS = new Set();
window.logoFail = (img) => {
  const src = img.getAttribute('src');
  BAD_LOGOS.add(src);
  // The page may have been redrawn while it loaded: mark the one on screen too.
  for (const el of [img, ...$$('.sl-logo img')]) if (el.getAttribute('src') === src && el.parentNode) el.parentNode.classList.add('fail');
};
// A banner slide's buttons: the game's main one, then Details, like Big Picture's and the phone's
// banners. Everything else is on the game's page.
function slideActs(a) {
  const own = actions(a, 'big', { lone: true });
  return `${own}<button type="button" class="btn big glass" data-act="open" data-id="${esc(a.id)}">${esc(t('Details'))}</button>`;
}
function slideTitle(a) {
  const logo = logoOf(a), src = logo ? media(logo) : '';
  if (!src || BAD_LOGOS.has(src)) return `<h2>${esc(a.name)}</h2>`;
  return `<div class="sl-logo"><img src="${esc(src)}" alt=""><h2>${esc(a.name)}</h2></div>`;
}
// The line above a slide's name: the kind of pick in its own colour (a live dot for Playing Now), its fact, its console.
function slideKick(a) {
  const k = bannerKick(a.id);
  const label = k.label || t('Popular right now');
  return `<span class="kick sl-kind"${k.kind ? ` data-kind="${esc(k.kind)}"` : ''}>${k.kind === 'playing' ? '<i class="sl-live" aria-hidden="true"></i>' : ''}<b>${esc(label)}</b>${k.fact ? ` · ${esc(k.fact)}` : ''}${shownConsoles(a).length ? ` · ${consoleHTML(a)}` : ''}</span>`;
}
// Which covers the wall behind a pack shows, as one text: another when any of them changes. '' for none.
const wallKey = (a) => packWall(a, 'hero').join('|');
// Resolves once every cover of that wall is in, or can't be had. At most WALL_MAX, the wall's first row.
const WALL_W = 160;
function wallReady(a) {
  const coverIn = (c) => {
    const im = new Image();
    im.src = media(thumbOf(c, WALL_W));
    return im.decode().catch(() => {});
  };
  return Promise.all(packWall(a, 'hero').map(coverIn));
}
// The dim wall of a pack's covers behind its page and its Home banner. '' when it has a background.
function pageWall(a) {
  const wall = packWall(a, 'hero');
  return wall.length ? `<div class="gp-wall" aria-hidden="true">${wallTiles(wall, 32, WALL_W, 8)}</div>` : '';
}
function slider(feats) {
  return `<section class="slider" id="slider" aria-roledescription="carousel" aria-label="${esc(t('Featured'))}">${feats.map((a, i) => `<div class="slide${i === S.slide ? ' on' : ''}" data-i="${i}" aria-hidden="${i !== S.slide}">${pageWall(a) || pic(a.hero || a.cover, 'bg')}
      <div class="sl-in">${slideKick(a)}${slideTitle(a)}${based(a)}${bannerInfo(a.id).text || a.blurb ? `<p>${esc(bannerInfo(a.id).text || a.blurb)}</p>` : ''}
        <div class="acts">${slideActs(a)}</div></div>
      <button type="button" class="sl-cover" data-act="open" data-id="${esc(a.id)}" aria-label="${esc(t('Details'))}" tabindex="-1">${packFour(a, 400) || pic(thumbOf(a.cover))}</button></div>`).join('')}
    ${feats.length > 1 ? `<div class="sl-ui">${feats.map((a, i) => `<button type="button" class="dot${i === S.slide ? ' on' : ''}" data-act="slide" data-i="${i}" aria-label="${esc(tf('Show {name}', { name: a.name }))}"></button>`).join('')}</div>
    <div class="sl-arrows"><button type="button" data-act="slide-step" data-d="-1" aria-label="${esc(t('Previous'))}">${CHEV_L}</button><button type="button" data-act="slide-step" data-d="1" aria-label="${esc(t('Next'))}">${CHEV_R}</button></div>` : ''}</section>`;
}
function showSlide(i) {
  const s = $('#slider');
  if (!s) return;
  const n = $$('.slide', s).length;
  if (!n) return;
  S.slide = ((i % n) + n) % n;
  $$('.slide', s).forEach((x, k) => { x.classList.toggle('on', k === S.slide); x.setAttribute('aria-hidden', String(k !== S.slide)); });
  $$('.sl-ui .dot', s).forEach((x, k) => x.classList.toggle('on', k === S.slide));
}
// The hero only moves while the window is really in front. A merely unfocused or covered window
// (another app on top, the launcher behind a game) leaves it still, so an idle launcher draws no
// frames. Minimized/hidden is already handled by S.away and document.hidden.
// On Android the launcher is the app on the screen whenever it can be seen at all, but its web view
// only gets focus with the first touch: going by focus there kept every animation paused until a
// finger came down, so the start-up wall stood still and pages that slide or fade in just appeared.
const windowInFront = () => !document.hidden && (document.documentElement.classList.contains('droid') || document.hasFocus());
// The classes are all it takes: while one of them is on, app.css stops the loops and holds the big
// backdrops, and the script never touches an animation for it (see "Out of sight" there for why).
const markWindowFocus = () => document.body.classList.toggle('unfocused', !windowInFront());
addEventListener('focus', markWindowFocus);
addEventListener('blur', markWindowFocus);
document.addEventListener('visibilitychange', markWindowFocus);
markWindowFocus();
// Nobody has touched the launcher for a minute (no mouse, keys, touch or controller): looping
// animations rest too, as they do in a window that's behind others. A full-screen Big Picture
// left on its Home otherwise kept drawing every frame for its moving backdrop (about a core of
// the PC, all the time). Not while something is downloading or setting up: its spinner shows
// it's still going. Anything the player does wakes it at once.
const IDLE_AFTER = 60000;
let lastStir = Date.now();
const busyNow = () => Object.keys(S.jobs || {}).length > 0 || Object.keys(S.setupJobs || {}).length > 0;
function stirred() {
  lastStir = Date.now();
  if (document.body.classList.contains('idle')) document.body.classList.remove('idle');
}
window.stirred = stirred;
// When the player last did anything (Big Picture's screensaver goes by it).
window.stirredAt = () => lastStir;
for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, stirred, { capture: true, passive: true });
setInterval(() => {
  const idle = Date.now() - lastStir > IDLE_AFTER && !busyNow();
  document.body.classList.toggle('idle', idle);
}, 5000);
setInterval(() => {
  const s = $('#slider');
  if (!s || !windowInFront() || S.away || s.matches(':hover') || document.body.classList.contains('tv-on') || $('.scrim')) return;
  // Nobody has touched the launcher for a minute (body.idle): the banner rests on its slide too.
  // Each new slide eases its picture in for 8 seconds, so turning on its own it kept a Linux PC at
  // about a fifth of a core on Home with nobody there (the other pages sit near 2%).
  if (document.body.classList.contains('lighter') || document.body.classList.contains('idle') || S.running.size) return;
  showSlide((S.slide || 0) + 1);
}, 8000);
// Where each Home shelf's See all leads: your games to the Library, the rest to Discover, sorted
// and filtered so the list starts with what the shelf showed.
const SEE_ALL = {
  played: { lib: { filter: 'inst', sort: 'played' } },
  favs: { lib: { filter: 'fav', sort: 'played' } },
  ready: { find: { sort: 'new', easy: true } },
  updated: { find: { sort: 'updated' } },
  follow: { find: { sort: 'new', show: 'follow' } },
  found: { find: { sort: 'popular', show: 'owned' } },
  popular: { find: { sort: 'popular' } },
  new: { find: { sort: 'new' } },
  easy: { find: { sort: 'popular', easy: true } },
};
// Discover with nothing narrowing it. Hide Ended, Runs On and Hide AI-assisted are the player's
// own standing choices, so they stay.
const FIND_CLEAR = { genre: '', origin: '', tag: '', show: '', easy: false, mp: false, great: false, deckgreat: false, picked: false };
function seeAll(key) {
  const to = SEE_ALL[key];
  if (!to) return;
  // The Library's sort is the player's saved choice: this sets it for this visit only.
  if (to.lib) {
    S.lib = Object.assign({}, S.lib, { origin: '' }, to.lib);
    S.lq = '';
    return go('library');
  }
  S.find = Object.assign({}, S.find, FIND_CLEAR, to.find);
  S.q = '';
  return go('discover');
}
const seeAllBtn = (key) => `<button type="button" class="see" data-act="see-all" data-see="${key}">${esc(t('See all'))}</button>`;
// The header ends in See all, then ‹ 1 of 3 ›, on every shelf, even one that fits on a page
// (1 of 1): the arrows stay put from shelf to shelf. A shelf with nowhere to see more keeps
// See all's room, empty.
function shelf(key, title, list, o = {}) {
  if (!list.length) return '';
  const see = o.see ? seeAllBtn(o.seeKey || key) : `<span class="see gap" aria-hidden="true">${esc(t('See all'))}</span>`;
  return `<section class="shelf" data-shelf="${key}" data-n="${Math.min(24, list.length)}"><div class="shelf-h"><div><h2>${esc(title)}</h2>${o.note ? `<p>${esc(o.note)}</p>` : ''}</div>
    <div class="pager">${see}<button type="button" class="ar" data-act="shelf" data-d="-1" aria-label="${esc(t('Back'))}">${CHEV_L}</button><small></small><button type="button" class="ar" data-act="shelf" data-d="1" aria-label="${esc(t('More'))}">${CHEV_R}</button></div></div>
    <div class="viewport"><div class="track">${(o.turnkey ? turnkeyFirst(list.slice(0, 24)) : list.slice(0, 24)).map((a) => tile(a, { mine: o.mine, quick: o.quick, sub: o.sub ? o.sub(a) : undefined, rank: o.rank ? o.rank(a) : 0, move: o.move ? o.move(a) : '' })).join('')}</div></div></section>`;
}
// Each shelf shows as many games as fit, and pages through the rest.
function layoutShelves(scope = document) {
  // Measure every shelf before writing any of them: changing --per lays the page out again,
  // and reading the next shelf after that would make it lay out once per shelf.
  const rows = [];
  for (const sh of $$('.shelf[data-shelf]', scope)) {
    const vp = $('.viewport', sh), tr = $('.track', sh);
    if (!vp || !tr) continue;
    const w = tr.clientWidth;
    if (w) rows.push([sh, tr, w, Number(sh.dataset.n) || 0]);
  }
  const gap = 20;
  for (const [sh, tr, w, n] of rows) {
    const per = Math.max(2, Math.min(10, Math.floor((w + gap) / (150 + gap))));
    const pages = Math.max(1, Math.ceil(n / per));
    const key = sh.dataset.shelf;
    const p = Math.min(Math.max(0, S.shelf[key] || 0), pages - 1);
    S.shelf[key] = p;
    sh.style.setProperty('--per', per);
    tr.style.transform = `translateX(${-p * (w + gap)}px)`;
    const [prev, next] = $$('.ar', sh);
    prev.disabled = p === 0; next.disabled = p >= pages - 1;
    $('.pager small', sh).textContent = tf('{page} of {pages}', { page: p + 1, pages });
    $$('.tile', tr).forEach((el, i) => { const vis = i >= p * per && i < (p + 1) * per; el.inert = !vis; });
  }
}

// With `ended`, the ended ones the filters would otherwise show (what "Hide ended" took out).
// With `leftOut`, the recomps those filters match that Linux hides because Proton is off.
// Discover by game: one tile per game, named for the game, with how many versions it has, and the
// search looks at games' names only. By recomp: each game's recomps, by their own names.
// The Show switch alone picks the names here, so Show Game Names doesn't make Recomps look like
// Games; that setting only picks the view Discover opens on. A view the player picks lasts while
// the app is open (S.discBy, never saved), and only under the setting it was picked with:
// changing the setting opens Discover on the setting's view again (saveSettings drops the pick;
// the setting it was picked with covers settings that change any other way, like a reset).
const byGame = () => {
  const gameNames = !!(S.settings.ui || {}).game_names;
  const pick = S.discBy;
  if (pick && pick.gameNames === gameNames) return pick.view === 'games';
  return gameNames;
};
const pickDiscView = (view) => { S.discBy = { view, gameNames: !!(S.settings.ui || {}).game_names }; };
function asGame(a) {
  // A name the player gave it wins here too; else the game's, else (no game known) the recomp's.
  const g = verGroup(a), name = ownName(a, a.id) || (g && g.name) || a.game || recompName(a);
  return Object.assign({}, a, { name, _recomp: recompName(a), _game: true, _versions: g ? g.list.length : 1 });
}
// By recomp, a tile wears the recomp's own name, and the game's goes on the line under it.
const asRecomp = (a) => Object.assign({}, a, { name: recompName(a) });
function discoverList(ended = false, leftOut = false) {
  const f = S.find, q = S.q.trim();
  const games = byGame();
  const onThisPC = leftOut ? hiddenByProton : forOS;
  let list = withGames(visible()).filter((a) => (!f.genre || a.genre === f.genre) && (!f.origin || onConsole(a, f.origin)) && (!f.tag || tagsOf(a).includes(f.tag)) && showOk(a, f.show) && onThisPC(a) && runsFits(a, runsPick()) && (!f.great || playsGreat(a)) && (!f.deckgreat || !onHandheld() || greatOnDeck(a)) && (!f.easy || easyTag(a)) && (!f.mp || isMulti(a)) && (ended ? isEnded(a) : keepEnded(a, f))
    && (!q || sMatch(games ? [ownName(a, a.id), a.game || recompName(a), (verGroup(a) || {}).name, a.parentName].filter(Boolean).join(' ') : searchText(a), q)));
  const soonLast = (x, y) => (x.soon ? 1 : 0) - (y.soon ? 1 : 0);
  if (f.sort === 'new') list.sort(byNew); else if (f.sort === 'updated') list.sort(byUpdated); else if (f.sort === 'az') list.sort((x, y) => recompName(x).localeCompare(recompName(y))); else if (f.sort === 'stars') list.sort((x, y) => (y.stars || 0) - (x.stars || 0)); else list.sort(byDlConsolesFirst);
  if (!ended && !leftOut) S.findCount = recompCount(list);
  let out = q && !games ? sideBySide(list.sort(soonLast)) : oneEach(list.sort(soonLast), f.sort === 'new');
  if (games) {
    out = out.map(asGame);
    if (f.sort === 'az') out.sort((x, y) => x.name.localeCompare(y.name));
    if (!ended && !leftOut) S.findCount = recompCount(out);
  } else out = out.map(asRecomp);
  // Discover's own order (Popular, not picked by the player): turnkey recomps first.
  if (f.sort === 'popular' && !f.picked) out = turnkeyFirst(out);
  return out;
}

const RUNS_ICO = { windows: 'os:windows', linux: 'os:linux', macos: 'os:macos', android: 'os:android', proton: 'os:linux', winonly: 'os:windows' };
const runsSel = () => `<label class="pill-sel">${esc(t('Runs On'))}<select class="sel" data-act="runs-sel">${runsList().map(([k, n]) => `<option value="${k}"${RUNS_ICO[k] ? ` data-ico="${RUNS_ICO[k]}"` : ''}${runsPick() === k ? ' selected' : ''}>${esc(t(n))}</option>`).join('')}</select></label>`;
// Discover's controls: on the page, and again in the bar pinned to the top once those scroll away.
const sortOpts = () => [['popular', t('Popular')], ['new', t('Newest')], ['updated', t('Recently updated')], ['stars', t('Most stars')], ['az', t('A to Z')]];
const pillSel = (label, act, opts, cur, cls = '') => `<label class="pill-sel${cls ? ' ' + cls : ''}">${esc(label)}<select class="sel" data-act="${act}">${opts.map(([k, n, ico]) => `<option value="${esc(k)}"${ico ? ` data-ico="${esc(ico)}"` : ''}${cur === k ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
const originSel = (f, cls) => pillSel(t('Console'), 'origin', [['', t('Any')], ...originsAZ().map((o) => [o.id, o.name, 'c:' + o.id])], f.origin, cls);
const genreSel = (f, genres, cls) => pillSel(t('Genre'), 'genre-sel', [['', t('Any')], ...genres.map((k) => [k, t(GENRES[k])])], f.genre, cls);
const showSel = (f) => pillSel(t('Show'), 'show-sel', showsNow(f.show || '').map(([k, n]) => [k, t(n)]), f.show || '');
const tagSel = (f) => pillSel(t('Tag'), 'tag-sel', [['', t('Any')], ...allTags().map((k) => [k, k])], f.tag || '');
const discToggles = (f) => `<button type="button" class="toggle" role="switch" aria-checked="${!!f.easy}" data-act="easy-f">${DISC_S}${esc(t('Easy Setup'))}<span class="switch" aria-hidden="true"></span></button>
      <button type="button" class="toggle" role="switch" aria-checked="${!!f.mp}" data-act="mp-f">${esc(t('Multiplayer'))}<span class="switch" aria-hidden="true"></span></button>
      <button type="button" class="toggle" role="switch" aria-checked="${!!f.great}" data-act="great"><span class="dot-great" aria-hidden="true"></span>${esc(t('Plays great'))}<span class="switch" aria-hidden="true"></span></button>
      ${onHandheld() ? `<button type="button" class="toggle deck-t" role="switch" aria-checked="${!!f.deckgreat}" data-act="deck-f">${DECK_ICON(15)}${esc(t('Great on Deck'))}<span class="switch" aria-hidden="true"></span></button>` : ''}
      <button type="button" class="toggle" role="switch" aria-checked="${!!f.hideEnded}" data-act="ended-f">${esc(t('Hide Ended'))}<span class="switch" aria-hidden="true"></span></button>
      <button type="button" class="toggle" role="switch" aria-checked="${!!S.settings.hide_ai}" data-act="toggle" data-k="hide_ai">${esc(t('Hide AI-assisted'))}<span class="switch" aria-hidden="true"></span></button>`;
const discGenres = () => { const apps = visible(); return Object.keys(GENRES).filter((k) => apps.some((a) => a.genre === k)); };
function pageDiscover() {
  wantCounts();
  if (!S.cat) return `<div class="loading">${esc(t('Loading…'))}</div>`;
  const f = S.find, apps = visible();
  const genres = Object.keys(GENRES).filter((k) => apps.some((a) => a.genre === k));
  const q = S.q.trim();
  return `<div class="page">${offlineNote()}
    <div class="dhead"><h1>${esc(q ? t('Search') : f.tag ? tf('All recomps with {tag}', { tag: f.tag }) : f.genre ? t(GENRES[f.genre]) : t('Catalog'))}</h1><p>${esc(t('Every recomp comes straight from its developer\'s GitHub. You bring your own copy of the game.'))}</p>
      <label class="bigsearch"><span class="sr">${esc(t('Search recomps'))}</span>${SEARCH}<input id="dq" type="search" placeholder="${esc(byGame() ? t('Search games') : t('Search games, recomps or developers'))}" value="${esc(S.q)}" autocomplete="off" spellcheck="false"><button type="button" class="clear" data-act="clear-q" aria-label="${esc(t('Clear the search'))}"${q ? '' : ' hidden'}>${XMARK}</button></label></div>
    ${notesBars()}
    <div class="dctl rows"><div class="grp">
      <span class="dc-lab" aria-hidden="true">${esc(t('Show'))}</span><div class="seg big by-seg" role="radiogroup" aria-label="${esc(t('Show'))}">${[['', t('Recomps')], ['games', t('Games')]].map(([k, n]) => `<button type="button" role="radio" aria-checked="${(byGame() ? 'games' : '') === k}" data-act="disc-by" data-k="${k}">${esc(n)}</button>`).join('')}</div>
      <span class="dc-lab dc-sort" aria-hidden="true">${esc(t('Sort'))}</span><div class="seg big" role="radiogroup" aria-label="${esc(t('Sort'))}">${sortOpts().map(([k, n]) => `<button type="button" role="radio" aria-checked="${f.sort === k}" data-act="sort" data-k="${k}">${esc(n)}</button>`).join('')}</div>
    </div><div class="grp">
      <span class="dc-lab" aria-hidden="true">${esc(t('Filter'))}</span>${S.os === 'linux' ? runsSel() : ''}${originSel(f)}
      ${genreSel(f, genres)}
      ${showSel(f)}
      ${S.os === 'linux' ? '' : runsSel()}
      ${tagSel(f)}
    </div><div class="grp">
      <span class="dc-lab" aria-hidden="true">${esc(t('Only'))}</span>${discToggles(f)}
    </div></div>
    ${f.tag ? `<div class="chips tagchips"><button type="button" class="chip on" data-act="clear-tag" aria-label="${esc(t('Clear the search'))}">${esc(t('Tag'))}: ${esc(f.tag)} ${XMARK}</button></div>` : ''}
    <div id="dlist">${discoverGrid()}</div>
  </div>`;
}
// Discover's search and main filters, pinned to the top once the page's own scroll out of view, so
// they're always at hand further down. The rest are under Filters. Outside the page (in the window's
// frame), so a redraw of the page doesn't touch it, and only on Discover.
const SLIDERS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>';
function stickExtras(f) { return [f.show, f.tag, f.easy, f.mp, f.great, onHandheld() && f.deckgreat, f.hideEnded, S.settings.hide_ai].filter(Boolean).length; }
function paintStick() {
  let b = document.getElementById('dstick');
  if (S.view !== 'discover' || !S.cat || !$('#dlist')) {
    if (b) { b.remove(); $('.mainwrap').classList.remove('stick-on'); }
    return;
  }
  if (!b) {
    b = document.createElement('div');
    b.id = 'dstick'; b.className = 'dstick'; b.inert = true;
    b.setAttribute('data-tauri-drag-region', '');
    b.innerHTML = `<div class="ds-in" data-tauri-drag-region>
      <label class="ds-q"><span class="sr">${esc(t('Search recomps'))}</span>${SEARCH}<input id="dqs" type="search" placeholder="${esc(t('Search games, recomps or developers'))}" autocomplete="off" spellcheck="false"><button type="button" class="clear" data-act="clear-q" aria-label="${esc(t('Clear the search'))}" hidden>${XMARK}</button></label>
      <div class="ds-ctl"></div>
      <div class="ds-more-w"><button type="button" class="ds-more" data-act="ds-more" aria-expanded="false" aria-haspopup="true">${SLIDERS}<span>${esc(t('Filter'))}</span><b class="ds-n" hidden></b></button><div class="ds-panel" hidden></div></div>
    </div>`;
    $('.mainwrap').append(b);
    b.dataset.lang = curLang();
  }
  const f = S.find, genres = discGenres();
  const key = JSON.stringify([curLang(), f, !!S.settings.hide_ai, runsPick(), (S.cat.origins || []).length, genres, allTags().length, S.os]);
  if (b.dataset.k !== key) {
    b.dataset.k = key;
    $('.ds-ctl', b).innerHTML = pillSel(t('Sort'), 'sort-sel', sortOpts(), f.sort) + originSel(f) + genreSel(f, genres, 'ds-wide');
    $('.ds-panel', b).innerHTML = `<div class="ds-list">${genreSel(f, genres, 'ds-narrow')}${showSel(f)}${runsSel()}${tagSel(f)}</div><div class="ds-list">${discToggles(f)}</div>`;
    const n = stickExtras(f), nb = $('.ds-n', b);
    nb.hidden = !n; nb.textContent = n ? fmtNum(n) : '';
    if (window.syncDrops) window.syncDrops();
  }
  const q = $('#dqs', b);
  if (document.activeElement !== q && q.value !== S.q) q.value = S.q;
  $('.clear', b).hidden = !S.q.trim();
  stickCheck();
}
// On once the page's own controls are above the top of the view.
function stickCheck() {
  const b = document.getElementById('dstick');
  if (!b) return;
  const c = $('#main .dctl');
  const on = !!c && c.getBoundingClientRect().bottom < $('#main').getBoundingClientRect().top + 12;
  if (b.classList.contains('on') === on) return;
  b.classList.toggle('on', on);
  b.inert = !on;
  $('.mainwrap').classList.toggle('stick-on', on);
  if (!on) {
    stickPanel(false);
    // Typing up there and scrolled back: the page's own field takes over.
    if (document.activeElement && document.activeElement.id === 'dqs') { const d = $('#dq'); if (d) { d.focus({ preventScroll: true }); d.setSelectionRange(d.value.length, d.value.length); } }
  }
}
function stickPanel(open) {
  const b = document.getElementById('dstick');
  if (!b) return;
  const p = $('.ds-panel', b), btn = $('.ds-more', b);
  if (open == null) open = p.hidden;
  p.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
}
// Every tag in the list, the most used first.
function allTags() {
  const n = {};
  for (const a of visible()) for (const tg of tagsOf(a)) n[tg] = (n[tg] || 0) + 1;
  return Object.keys(n).sort((x, y) => n[y] - n[x] || x.localeCompare(y));
}
// A page of Discover's grid. A thousand recomps drawn at once takes the window away for more than
// a second (inserting every tile, then laying them out); the next page comes as the bottom of the
// list nears, so the page opens at once and scrolling stays smooth.
const DISCOVER_PAGE = typeof IntersectionObserver === 'function' ? 120 : 1e9;
const MORE_IO = typeof IntersectionObserver === 'function' ? new IntersectionObserver((ents) => {
  if (ents.some((e) => e.isIntersecting)) moreDiscover();
}, { rootMargin: '1200px 0px' }) : null;
let MORE_AT = null;
function watchMore() {
  if (!MORE_IO) return;
  const el = S.view === 'discover' ? $('#dlist .more') : null;
  if (el === MORE_AT) return;
  if (MORE_AT) MORE_IO.unobserve(MORE_AT);
  MORE_AT = el && el.isConnected ? el : null;
  if (MORE_AT) MORE_IO.observe(MORE_AT);
}
function moreDiscover() {
  const box = $('#dlist'), grid = box && $('.grid', box);
  if (!grid) return;
  const list = discoverList();
  const from = Math.min(S.dshow || DISCOVER_PAGE, list.length), to = Math.min(from + DISCOVER_PAGE, list.length);
  if (to <= from) return;
  S.dshow = to;
  grid.insertAdjacentHTML('beforeend', list.slice(from, to).map(discTile).join(''));
  if (to >= list.length) { const more = $('.more', box); if (more) more.remove(); }
  fitTitles(grid);
  watchMore();
}
// Under Discover's count: how many recomps the search and filters match that this Linux PC hides
// until Proton is on. Without it the list looks shorter than on a PC that has Proton on.
function discoverProtonNote() {
  if (S.os !== 'linux' || S.settings.proton) return '';
  const n = recompCount(discoverList(false, true));
  if (!n) return '';
  const say = tn(n, '1 Windows-only recomp is hidden because Proton is off.', '{n} Windows-only recomps are hidden because Proton is off.');
  return `<p class="proton-hidden proton-find">${esc(say)} <button type="button" class="btn sm" data-act="use-proton">${esc(t('Play With Proton'))}</button></p>`;
}
function discoverGrid() {
  const f = S.find, list = discoverList();
  const protonNote = discoverProtonNote();
  // Another search, filter or sort starts again from the first page.
  const key = JSON.stringify([S.q, S.find, S.settings.hide_ai, runsPick(), byGame()]);
  if (S.dkey !== key) { S.dkey = key; S.dshow = DISCOVER_PAGE; }
  const shown = Math.min(S.dshow || DISCOVER_PAGE, list.length);
  const endedBox = f.hideEnded ? endedBoxHtml(discoverList(true)) : '';
  return list.length ? `<div class="count-line">${esc(byGame() ? tn(S.findCount || list.length, '1 game', '{n} games') : tn(S.findCount || list.length, '1 recomp', '{n} recomps'))}</div>${protonNote}<div class="grid${byGame() ? ' by-game' : ''}" data-n="${list.length}" style="margin-top:20px">${list.slice(0, shown).map(discTile).join('')}</div>${shown < list.length ? '<div class="more" aria-hidden="true"></div>' : ''}${endedBox}`
    : `<div class="empty"><h2>${esc(t('Nothing here'))}</h2><p>${esc(f.great ? t('Nothing here has enough player reviews yet. Turn off “Plays great” to see the rest.') : f.deckgreat && onHandheld() ? t('No recomps match. Turn off “Great on Deck” to see the rest.') : f.easy ? t('No Easy Setup recomps match. Turn off “Easy Setup” to see the rest.') : f.mp ? t('No multiplayer recomps match. Turn off “Multiplayer” to see the rest.') : t('Try another search, console or genre.'))}</p>${protonNote}</div>${endedBox}`;
}
// The optional line under a tile's name: the latest release in Discover, the installed one in the Library.
const showVer = () => !!(S.settings.ui || {}).show_versions;
// A Discover tile: by game, the game's name with how many versions it has under it.
const discTile = (a) => {
  const ver = showVer() ? storeVersion(a) : null;
  const sub = a._game ? `${LAYERS}<span>${a._versions > 1 ? esc(tn(a._versions, '1 version', '{n} versions')) : a.name === a.game ? consoleHTML(a) : esc(a._recomp)}</span>` : undefined;
  return tile(a, { quick: true, ver, sub, name: a.name });
};
// Opening "Ended projects" scrolls the page down with it, so the first row is in view. The box is still
// growing, so a single smooth scroll would stop at the page's old end: this follows it frame by frame
// until it has settled, and gives up the moment the player scrolls or presses anything themselves.
function revealEnded(head) {
  const main = $('#main');
  if (!main) return;
  const stick = 66 + 16, instant = calm(), ac = new AbortController();
  let last = performance.now();
  const until = last + 700;
  const stop = () => ac.abort();
  for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown']) main.addEventListener(ev, stop, { passive: true, signal: ac.signal });
  const step = (now) => {
    if (ac.signal.aborted || !head.isConnected) return ac.abort();
    const want = head.getBoundingClientRect().top - main.getBoundingClientRect().top - stick;
    if (want > 1) main.scrollTop += instant ? want : Math.max(1, want * (1 - Math.pow(0.82, (now - last) / 16.7)));
    last = now;
    if (now < until) requestAnimationFrame(step); else ac.abort();
  };
  requestAnimationFrame(step);
}
// "Hide ended" doesn't lose them: they wait in a closed box under the list, with the covers greyed out.
function endedBoxHtml(list) {
  if (!list.length) return '';
  return `<section class="ended-box"><button type="button" class="ended-head" data-act="ended-box" aria-expanded="${!!S.endedOpen}" aria-controls="ended-body"><span>${esc(t('Ended Projects'))}</span><span class="n">${list.length}</span></button>`
    + `<div id="ended-body" class="ended-body${S.endedOpen ? ' open' : ''}"><div class="ended-in"><div class="ended-pad"><div class="grid ended-grid" data-n="${list.length}">${list.map((a) => tile(a, { quick: true, name: a.name })).join('')}</div></div></div></div></section>`;
}

// An installed game with nothing left to do before Play: its copy is set up, its button doesn't say
// Easy Setup, and its folder is there.
function readyToPlay(g) {
  if (needsCopySetup(g) || easyNotReady(g.id)) return false;
  return !(S.missing && S.missing.has(parentId(g.id)));
}
// The Ready to play filter's games. None while every installed game is ready: it would show the same
// games as without it.
function readyGames() {
  const ready = libRecs().filter(readyToPlay);
  return ready.length < libRecs().length ? ready : [];
}

// A Library filter whose games are all gone (the last update installed, the last copy set up,
// the last favorite removed): back to All, since its chip isn't there to switch back with.
function libFilterOk() {
  const f = S.lib.filter;
  const any = f === 'update' ? Object.keys(S.updates).some((id) => S.library[id])
    : f === 'setup' ? libRecs().some(needsCopySetup)
      : f === 'ready' ? readyGames().length > 0
      : f === 'fav' ? favs().length > 0 : f === 'saved' || f === 'inst' ? savedItems().length > 0 : true;
  if (!any) S.lib.filter = 'all';
  if (S.lib.origin && !libConsoles().includes(S.lib.origin)) S.lib.origin = '';
}
// The consoles the Library's filter offers: every one it finds a game under, installed or not.
const libConsoles = () => [...new Set([...libRecs().map(libApp), ...savedItems().map((x) => x.a)].flatMap(filterConsoles))];
// Added but not installed yet: in the Library like the rest, with Install on their page.
function savedItems() {
  return Object.entries(saved()).filter(([id]) => !S.library[id] && byId(id)).map(([id, when]) => ({ g: { id, name: byId(id).name, installed_at: when }, a: byId(id), saved: true }));
}
// The room the installed games take (S.disk, as on a game's page), for the Library sorted by it.
// Measuring looks at every file of every game, so it waits until the player sorts this way, and runs
// again only once the core's list was read again (a game installed, updated, set up, played or moved).
const MEASURE = { of: null, busy: false };
async function measureGames() {
  const of = S.library;
  if (MEASURE.of === of) return;
  Object.assign(MEASURE, { of, busy: true });
  const { sizes } = await invoke('game_sizes').catch(() => ({ sizes: {} }));
  // The list was read again meanwhile: the look that started then has the sizes.
  if (MEASURE.of !== of) return;
  S.disk = sizes;
  MEASURE.busy = false;
  if (S.view === 'library') updateLibrary();
}
// The most room first: a tile's versions together, a folder they share once. Those that can't be
// measured (their drive isn't connected) and the ones not installed go last.
function sortBySize(out, list) {
  measureGames();
  for (const x of out) {
    const mine = list.filter((y) => !y.saved && (y.g === x.g || (x.n && y.a.title === x.a.title)));
    const folders = new Map(mine.map((y) => [y.g.path, (S.disk || {})[parentId(y.g.id)]]));
    const known = [...folders.values()].filter(Boolean);
    x.size = known.reduce((sum, n) => sum + n, 0);
    x.part = known.length < folders.size;
  }
  return out.sort((x, y) => y.size - x.size || x.a.name.localeCompare(y.a.name));
}
function sizeLine(x) {
  if (!x.size) return MEASURE.busy ? t('Loading…') : t('Size not known');
  return x.part ? tf('{size} or more', { size: fmtB(x.size) }) : fmtB(x.size);
}
// By the console each tile names (a game with none known goes last), then by name.
function sortByConsole(list) {
  const cons = new Map(list.map((x) => [x, originName(consolesOf(x.a)[0])]));
  return list.sort((x, y) => !cons.get(x) - !cons.get(y) || cons.get(x).localeCompare(cons.get(y)) || x.a.name.localeCompare(y.a.name));
}
function libList() {
  libFilterOk();
  const q = S.lq.trim();
  let list = libRecs().map((g) => ({ g, a: libApp(g) })).concat(savedItems());
  if (S.lib.filter === 'saved') list = list.filter((x) => x.saved);
  if (S.lib.filter === 'inst') list = list.filter((x) => !x.saved);
  if (S.lib.filter === 'update') list = list.filter((x) => S.updates[parentId(x.g.id)]);
  // Installed games still waiting for the player's copy (as its count says); saved ones are under Not Installed.
  if (S.lib.filter === 'setup') list = list.filter((x) => !x.saved && needsCopySetup(x.g));
  if (S.lib.filter === 'ready') list = list.filter((x) => !x.saved && readyToPlay(x.g));
  if (S.lib.filter === 'fav') list = list.filter((x) => favs().includes(x.g.id));
  if (S.lib.origin) list = list.filter((x) => onConsole(x.a, S.lib.origin));
  if (q) list = list.filter((x) => sMatch(searchText(x.a), q));
  if (S.lib.sort === 'az') list.sort((x, y) => x.a.name.localeCompare(y.a.name));
  // By the game each recomp is of (a recomp with its own name sorts under its game), then by the recomp's own name.
  else if (S.lib.sort === 'game') list.sort((x, y) => (x.a.game || x.a.name).localeCompare(y.a.game || y.a.name) || x.a.name.localeCompare(y.a.name));
  else if (S.lib.sort === 'time') {
    const seconds = new Map(list.map(({ a }) => [a.id, gamePlaytime(a)?.played_secs || 0]));
    list.sort((x, y) => seconds.get(y.a.id) - seconds.get(x.a.id));
  }
  else list.sort((x, y) => (y.g.last_played || 0) - (x.g.last_played || 0) || (y.g.updated_at || y.g.installed_at || 0) - (x.g.updated_at || x.g.installed_at || 0));
  // More than one version of a game installed: one tile, the one played last, with how many.
  const T = index().titles, seen = new Map(), out = [];
  for (const x of list) {
    const k = x.a.title && T.has(x.a.title) ? x.a.title : null;
    if (!k) { out.push(x); continue; }
    if (seen.has(k)) { seen.get(k).n++; continue; }
    const lead = list.filter((y) => y.a.title === k).sort((p, q) => (q.g.last_played || 0) - (p.g.last_played || 0))[0];
    const item = Object.assign({}, lead, { n: 1 });
    seen.set(k, item); out.push(item);
  }
  if (S.lib.sort === 'size') return sortBySize(out, list);
  // Only now: the versions behind one tile can be for different consoles, and the tile names one.
  return S.lib.sort === 'console' ? sortByConsole(out) : out;
}

function pageLibrary() {
  libFilterOk();
  const nsaved = savedItems().length;
  const total = gameCount([...libRecs().map(libApp), ...savedItems().map((x) => x.a)]);
  if (!total) {
    return `<div class="page"><div class="head"><div><h1>${esc(t('Library'))}</h1><p>${esc(t('Your recomps, kept up to date from each developer\'s own GitHub.'))}</p></div></div>
      <div class="empty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>
      <h2>${esc(t('Nothing installed yet'))}</h2><p>${esc(t('Pick a recomp in the Catalog and install it. It shows up here, ready to play.'))}</p><div class="acts"><button type="button" class="btn" data-act="adopt">${esc(t('Bring Your Recomps'))}</button><button type="button" class="btn main" data-go="discover">${esc(t('Browse the Catalog'))}</button>${devOn() ? `<button type="button" class="btn" data-act="dev-add">${esc(t('Add a local build'))}</button>` : ''}</div></div></div>`;
  }
  const n = Object.keys(S.updates).filter((id) => S.library[id]).length;
  const setup = libRecs().filter(needsCopySetup).length;
  // One for each tile the filter shows: the versions of one game share a tile.
  const ready = gameCount(readyGames().map(libApp));
  const nf = favs().length;
  // Consoles the player's games are from: a filter once there's more than one.
  const origins = libConsoles().sort((x, y) => originName(x).localeCompare(originName(y)));
  const consoleSel = origins.length > 1 ? `<label class="pill-sel">${esc(t('Console'))}<select class="sel" data-act="liborigin">${[['', t('Any')], ...origins.map((o) => [o, originName(o)])].map(([k, nm]) => `<option value="${esc(k)}"${k ? ` data-ico="c:${esc(k)}"` : ''}${(S.lib.origin || '') === k ? ' selected' : ''}>${esc(nm)}</option>`).join('')}</select></label>` : '';
  // The chip row is always there, even with only All in it, so the games don't jump up and down
  // as a filter such as Update ready comes and goes.
  return `<div class="page"><div class="head"><div><h1>${esc(t('Library'))}</h1><p>${esc(tn(total, '1 game. Right-click one to pin it, add a shortcut and more.', '{n} games. Right-click one to pin it, add a shortcut and more.'))}</p></div>
      <div class="dctl"><label class="smallsearch"><span class="sr">${esc(t('Search your games'))}</span>${SEARCH.replace('width="20" height="20"', 'width="16" height="16"')}<input id="lq" type="search" placeholder="${esc(t('Search your games'))}" value="${esc(S.lq)}" autocomplete="off" spellcheck="false"></label>
      <button type="button" class="btn" data-act="gh-add">${BRANCH_S}${esc(t('Add a Recomp'))}</button>
      ${devOn() ? `<button type="button" class="btn" data-act="dev-add">${esc(t('Add a local build'))}</button>` : ''}
      ${consoleSel}<label class="pill-sel">${esc(t('Sort'))}<select class="sel" data-act="libsort"><option value="played"${S.lib.sort === 'played' ? ' selected' : ''}>${esc(t('Recently played'))}</option><option value="time"${S.lib.sort === 'time' ? ' selected' : ''}>${esc(t('Most played'))}</option><option value="az"${S.lib.sort === 'az' ? ' selected' : ''}>${esc(t('A to Z'))}</option><option value="game"${S.lib.sort === 'game' ? ' selected' : ''}>${esc(t('Game A to Z'))}</option><option value="console"${S.lib.sort === 'console' ? ' selected' : ''}>${esc(t('Console'))}</option><option value="size"${S.lib.sort === 'size' ? ' selected' : ''}>${esc(t('Size'))}</option></select></label></div></div>
    <div class="chips"><button type="button" class="chip${S.lib.filter === 'all' ? ' on' : ''}" data-act="libf" data-f="all">${esc(t('All'))} <b>${fmtNum(total)}</b></button>${nsaved ? `<button type="button" class="chip${S.lib.filter === 'inst' ? ' on' : ''}" data-act="libf" data-f="inst">${esc(t('Installed'))} <b>${fmtNum(libRecs().length)}</b></button>` : ''}${n ? `<button type="button" class="chip${S.lib.filter === 'update' ? ' on' : ''}" data-act="libf" data-f="update">${esc(t('Update ready'))} <b>${fmtNum(n)}</b></button>` : ''}${ready ? `<button type="button" class="chip${S.lib.filter === 'ready' ? ' on' : ''}" data-act="libf" data-f="ready">${esc(t('Ready to play'))} <b>${fmtNum(ready)}</b></button>` : ''}${setup ? `<button type="button" class="chip${S.lib.filter === 'setup' ? ' on' : ''}" data-act="libf" data-f="setup">${esc(t('Needs your copy'))} <b>${fmtNum(setup)}</b></button>` : ''}${nf ? `<button type="button" class="chip${S.lib.filter === 'fav' ? ' on' : ''}" data-act="libf" data-f="fav">${STAR}${esc(t('Favorites'))} <b>${fmtNum(nf)}</b></button>` : ''}${nsaved ? `<button type="button" class="chip${S.lib.filter === 'saved' ? ' on' : ''}" data-act="libf" data-f="saved">${esc(t('Not Installed'))} <b>${fmtNum(nsaved)}</b></button>` : ''}${n > 1 ? `<button type="button" class="chip main" data-act="update-all">${esc(tf('Update All ({n})', { n }))}</button>` : ''}</div>
    <div id="llist" class="${libWide() ? 'wide' : ''}" style="--tile:${libTile()}">${libraryGrid()}</div>
  </div>`;
}
// How wide the Library's covers are, in pixels (the slider at the bottom right).
const libTile = () => Math.max(120, Math.min(360, Number((S.settings.ui || {}).tile) || 168));
// The Library as covers, or as wide tiles: the game's art, blurred and dark, with its logo on it.
const libWide = () => (S.settings.ui || {}).lib_view === 'wide';
const VIEW_COVERS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="10" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="10" rx="1.5"/><path d="M3.5 18h7M13.5 18h7"/></svg>';
const VIEW_WIDE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="14" width="18" height="7" rx="1.5"/></svg>';
// The Library's tiles glide to their new places and sizes when the size or view changes, instead
// of jumping (only the ones you can see; the rest just move).
function flipGrid(box, change) {
  const H = innerHeight;
  const items = $$('.tile', box).filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > -200 && r.top < H + 200; }).slice(0, 80);
  const before = new Map(items.map((el) => [el, el.getBoundingClientRect()]));
  items.forEach((el) => el.getAnimations().forEach((x) => x.cancel()));
  change();
  if (document.body.classList.contains('still')) return;
  for (const el of items) {
    const a = before.get(el), b = el.getBoundingClientRect();
    if (!a || !b.width) continue;
    const dx = a.left - b.left, dy = a.top - b.top, k = a.width / b.width;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(k - 1) < 0.01) continue;
    el.animate([{ transformOrigin: '0 0', transform: `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) scale(${k.toFixed(4)})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
}
function libraryGrid() {
  const list = libList();
  const wide = libWide();
  // Covers the player made bigger than 200 pixels get the bigger copy, so they stay sharp. The
  // copies are 160, 400 and 640 wide: the one that covers the tile's real size on this screen.
  const px = libTile() * (devicePixelRatio || 1);
  const w = px > 420 ? 640 : px > 190 ? 400 : 0;
  return list.length ? `<div class="grid compact">${list.map((x) => x.saved ? tile(x.a, { wide, w, ver: showVer() ? storeVersion(x.a) : null, sub: esc(t('Not installed')), inLibrary: true }) : tile(x.a, { wide, w, mine: true, quick: true, inst: x.n, ver: showVer() ? x.g.tag || '' : null, sub: replacedBy(x.g.id) && !S.running.has(x.g.id) ? `<span class="tl-setup">${esc(tf('Replaced by {name}', { name: recompName(replacedBy(x.g.id)) }))}</span>` : x.size != null && !S.running.has(x.g.id) ? esc(sizeLine(x)) : x.a.parent && !S.running.has(x.g.id) ? gameTileLine(x.a) : esc(S.running.has(x.g.id) ? t('Playing now') : x.g.last_played ? tf('Played {when}', { when: ago(x.g.last_played) }) : t('Not played yet')) })).join('')}</div>` : `<div class="empty"><p>${esc(t('Nothing matches.'))}</p></div>`;
}




// The lines under the game's name. refreshGame draws them again, so a chip such as the shader's
// follows a change made on the page without opening the game again.
function gameTitle(a, id) {
  const inst = S.library[id], su = S.setup[id];
  // Easy Setup first; the AI-assisted tag last, and only when the player turned it on (the details stay in Overview).
  const sp = statePill(a), quiet = sp.includes('tag quiet');
  const chips = [quiet ? '' : sp, inst && setUpByYou(id) ? setUpByYouPill(id) : easyTag(a) ? `<span class="tag cy">${DISC_S}${esc(t('Easy Setup'))}</span>` : '', greatOnDeck(a) ? `<span class="tag deck" title="${esc(t('Great on Deck: Steam Deck players say it plays great'))}">${DECK_ICON(14)}${esc(t('Great on Deck'))}</span>` : '', greatHandheld(a) ? `<span class="tag deck hh" title="${esc(tf('Handheld players say it runs well: {devices}', { devices: (Array.isArray(a.handheld.devices) ? a.handheld.devices : []).filter((d) => typeof d === 'string').join(', ') }))}">${HH_ICON}${esc(t('Great on Handhelds'))}</span>` : '', su && su.copy ? `<span class="tag">${esc(t('Your copy is set up'))}</span>` : '', inst && inst.local ? `<span class="tag cy">${esc(inst.tag === 'own' ? t('Added by You') : t('Local build'))}</span>` : '', lookChip(inst), quiet ? sp : '', isAI(a) && (S.settings.ui || {}).show_ai_tag ? `<span class="ai-tag">${esc(t('AI-assisted'))}</span>` : ''].join('');
  return `${partOfLine(a)}${based(a)}${devLine(a)}${verPill(a)}${chips ? `<div class="gp-chips">${chips}</div>` : ''}${tagsOf(a).length ? `<div class="gp-tags" aria-label="${esc(t('Tags'))}">${tagsOf(a).map((tg) => `<button type="button" class="tagpill" data-act="tag" data-tag="${esc(tg)}" title="${esc(tf('All recomps with {tag}', { tag: tg }))}">${featIcon(tg, 15)}<span>${esc(tg)}</span></button>`).join('')}</div>` : ''}`;
}
// A game page's kick for a game in several editions or a pack on several consoles: its console line,
// then the genre.
function edKick(a, line) {
  const genre = GENRES[a.genre] ? `<span class="kick-sep">·</span><span>${esc(t(GENRES[a.genre]))}</span>` : '';
  return `<span class="kick ed-kick">${line}${genre}</span>`;
}
function pageGame(id) {
  wantCounts();
  let a = byId(id);
  if (!a && S.library[id]) a = libApp(S.library[id]);
  if (!a) return S.cat ? `<div class="page"><div class="empty"><h2>${esc(t('This recomp isn\'t listed anymore'))}</h2><button type="button" class="btn" data-go="discover">${esc(t('Back to Catalog'))}</button></div></div>` : `<div class="loading">${esc(t('Loading…'))}</div>`;
  const inst = S.library[id];
  if (S.mods[id] === undefined) loadMods(id);
  if (inst && S.setup[id] === undefined) loadSetup(id);
  // Console first, with its colour dot, then the genre: the same line the website and Big Picture show.
  const con = consoleHTML(a, consolesOf(a)), kick = [con, GENRES[a.genre] ? esc(t(GENRES[a.genre])) : ''].filter(Boolean).join(' · ');
  // A game in several editions has its edition line there instead (games.js editionConsoles), and a
  // pack on several consoles its count, with their names as the list (packConsoles). Until an edition
  // is picked, the title is the recomp's own name: the game name it carries is one edition's.
  const edLine = consoleLine(a, 'con-line', '', { page: true });
  const title = noEditionYet(a) ? recompName(a) : a.name;
  const wall = pageWall(a), four = packFour(a, tileThumb());
  return `<div class="gp${a.hero || a.cover || four ? '' : ' noart'}" data-gp="${esc(id)}">
    <div class="gp-amb">${pic(thumbOf(packWall(a)[0] || a.cover, 160))}</div>
    <div class="gp-backbar"><button type="button" class="btn glass gp-back" data-act="back">${CHEV_L}${esc(t('Back'))}</button></div>
    <div class="gp-hero">${wall || pic(a.hero || a.cover)}</div>
    <div class="gp-top"><div class="gp-cover">${four || pic(thumbOf(a.cover))}</div>
      <div class="gp-name">${edLine ? edKick(a, edLine) : kick ? `<span class="kick">${con ? window.dropIcon('c:' + oneConsole(a)) : ''}${kick}</span>` : ''}<h1 class="${title.length > 34 ? 'long' : ''}">${esc(title)}</h1></div>
      <div class="gp-title">${gameTitle(a, id)}</div>
      <div class="gp-side">${window.saveBadge ? window.saveBadge(a) : ''}<div class="gp-acts" data-acts="${esc(id)}">${actions(a, 'big', { want: true })}</div>${soonNote(a)}${replacedNote(a) || betterNote(a) || badNote(a) || stateNote(a)}${S.library[id] && S.library[id].from_backup ? `<p class="bk-note">${esc(t('Downloaded from the RecompLauncher backup'))}</p>` : ''}</div></div>
    ${includesBox(a)}
    <div class="tabs"><div class="tabs-in" role="tablist"><span class="tab-pill" aria-hidden="true"></span>${gameTabs(a).map(([k, n, x]) => `<button type="button" role="tab" class="${S.tab === k ? 'on' : ''}" aria-selected="${S.tab === k}" data-act="tab" data-tab="${k}">${esc(n)}${x || ''}</button>`).join('')}</div></div>
    <div class="g-body" id="g-body">${gameBody(a)}</div></div>`;
}
// ---------- where to buy the original game (the site's partner card) ----------
// Shown only when the site turns it on for the launcher, for games it lists, and the player hasn't
// hidden it. The prices are for the player's country; the store page is picked by the site.
const IG = { data: undefined, seen: new Set(), obs: null };
async function loadIg() {
  try { const d = await invoke('ig_info'); IG.data = d && typeof d === 'object' ? d : null; } catch (e) { IG.data = null; }
  for (const el of $$('.ig-slot')) { const a = byId(el.dataset.ig); if (a) { el.innerHTML = igCard(a, el.dataset.place, el.dataset.alt === '1'); igWatch(); } }
  if (S.view === 'settings') render(true);
}
const igOn = () => !!(IG.data && IG.data.on === true && IG.data.launcher === true);
function igEntry(a) {
  if (!a || !igOn() || sponsOff()) return null;
  const e = (IG.data.l || {})[a.id];
  return e && typeof e === 'object' && !e.off && e.t ? e : null;
}
// Which of the site's layouts this player sees: a weighted pick by share, kept for the round.
function igVariant() {
  const d = IG.data || {}, round = Number(d.round) || 0, list = (Array.isArray(d.v) ? d.v : []).filter((x) => x && /^[A-Za-z0-9_-]{1,20}$/.test(String(x.id || '')));
  if (!list.length) return 'a';
  const kept = (S.settings.ui || {}).ig_pick;
  if (kept && kept.r === round && list.some((x) => x.id === kept.v)) return kept.v;
  const total = list.reduce((n, x) => n + Math.max(0, Number(x.share) || 0), 0);
  let roll = Math.random() * (total || list.length), v = list[0].id;
  for (const x of list) { roll -= total ? Math.max(0, Number(x.share) || 0) : 1; if (roll <= 0) { v = x.id; break; } }
  saveUi({ ig_pick: { r: round, v } }, true).catch(() => {});
  return v;
}
// (Beta 68) Where the card sits on the game's page, picked per game on the site: the right column
// under Before You Play (side), under the stats (strip) or under Your Play Time (play). Never beside
// Play. A game with no play time yet shows a play card under the stats instead.
// (Beta 69) Or the top of the right column, above Ready to Play (top). Launchers older than this
// don't know 'top' and show the card in 'side', so the site can offer it before everyone updates.
const IG_PLACES = ['top', 'side', 'strip', 'play'];
const igPlace = (e) => (IG_PLACES.includes(e && e.at) ? e.at : 'side');
function igSlot(a, where, alt) {
  return `<div class="ig-slot ig-at-${where}" data-ig="${esc(a.id)}" data-place="${where}"${alt ? ' data-alt="1"' : ''}>${igCard(a, where, alt)}</div>`;
}
function igCard(a, where, alt) {
  const e = igEntry(a);
  if (!e) return '';
  const at = igPlace(e);
  if (where && at !== where && !(alt && where === 'strip' && at === 'play')) return '';
  const sale = Number(e.pct) > 0;
  const price = e.price ? `<span class="ig-price">${sale ? `<b class="ig-pct">-${fmtNum(Number(e.pct))}%</b>${e.old ? `<s>${esc(e.old)}</s>` : ''}` : ''}<b>${esc(e.price)}</b></span>` : '';
  // The right column (top and side) is narrow; the other places span the main column.
  const wide = where === 'strip' || where === 'play';
  return `<div class="ig-card${wide ? ' ig-wide' : ''}" data-ig-id="${esc(a.id)}"><div class="ig-top"><img class="ig-logo" src="${esc(media(SITE + '/assets/ig.svg'))}" alt="Instant Gaming" width="22" height="22"><div class="ig-what"><b dir="auto">${esc(e.t)}</b><small>${esc([e.p, 'Instant Gaming'].filter(Boolean).join(' · '))}</small></div></div>
    <div class="ig-row">${price}<button type="button" class="btn sm" data-act="ig-go" data-id="${esc(a.id)}">${esc(e.price ? t('Buy') : t('See Price'))}</button></div></div>`;
}
// One view per game per launch, when the card is actually on screen.
function igWatch() {
  if (!('IntersectionObserver' in window)) return;
  if (!IG.obs) IG.obs = new IntersectionObserver((list) => {
    for (const en of list) {
      if (!en.isIntersecting) continue;
      const id = en.target.dataset.igId;
      IG.obs.unobserve(en.target);
      if (!id || IG.seen.has(id)) continue;
      IG.seen.add(id);
      invoke('ig_view', { id, variant: igVariant(), round: Number((IG.data || {}).round) || 0 }).catch(() => {});
    }
  }, { threshold: 0.6 });
  for (const c of $$('.ig-card')) IG.obs.observe(c);
}
function igGo(id) {
  if (!igEntry(byId(id))) return;
  invoke('open_url', { url: `${SITE}/api/ig.php?go=${encodeURIComponent(id)}&v=${encodeURIComponent(igVariant())}` }).catch(fail);
}

// RecompLauncher itself in Steam, starting in Big Picture mode (Gaming Mode on a Steam Deck).
window.selfToSteam = selfToSteam;
async function selfToSteam(restart) {
  let r;
  try { r = await invoke('launcher_to_steam', { restart }); } catch (e) { return fail(e); }
  if (r === 'steam_running') {
    const v = await (window.ask || ask)(t('Close Steam for a moment?'), `<p>${esc(t('Steam only reads its list of games when it starts. It closes, RecompLauncher is added, and Steam opens again.'))}</p>`,
      [{ label: t('Not now'), v: null }, { label: t('Close and add'), v: 'yes', main: true }]);
    if (v === 'yes') return selfToSteam(true);
    return;
  }
  // Remove from Steam's count changes with it.
  S.steamSyncState = undefined;
  await saveUi({ in_steam: true }, true);
  toast(t('RecompLauncher is in your Steam library. It opens in Big Picture mode from there.'));
  if (S.view === 'settings') render(true);
}

// ---------- versions of the same game ----------
const OS_SHORT = (a) => (a.systems || []).filter((k) => OS_NAME[k]);
// Each version keeps its own store icon in the versions list, even when Show Game Media or the
// player's pictures for every version make them all look alike: it's how they're told apart.
const verIcon = (v) => catalogArt(v, 'icon') || catalogArt(v, 'cover');
// A version that comes inside a multi-game recomp: installing it brings that recomp's other games too.
function packLine(v) {
  if (!v || !v.parent) return '';
  const n = gamesOf(v.parent, byId(v.parent)).length;
  const name = v.parentName || (byId(v.parent) || {}).name || '';
  return [tf('Part of {name}', { name }), n ? tn(n, '1 game', '{n} games') : ''].filter(Boolean).join(' · ');
}
const packTag = (v) => (v && v.parent ? `<span class="vtag pack">${esc(packLine(v))}</span>` : '');
function verRow(v, cur, g) {
  const inst = S.library[v.id], here = v.id === cur;
  const play = recompPlaytime(v.id);
  const rec = v.id === g.pick, dev = devOf(v), why = rec ? pickWhy(g) : '';
  const STAR = '<svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m12 2.8 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg>';
  const tags = [rec ? `<span class="vtag rec">${STAR}${esc(t('Recommended'))}</span>` : '', packTag(v), inst ? `<span class="vtag inst">${esc(S.running.has(v.id) ? t('Playing') : t('Installed'))}</span>` : '', v.soon ? `<span class="vtag">${esc(t('Soon'))}</span>` : ''].join('');
  const who = (dev || {}).name || v.author || '';
  // How recently each one came out is part of picking between them: right behind the maker.
  const line = [who ? `<span class="v-dev${dev && dev.verified ? ' ver' : ''}">${esc(who)}${dev && dev.verified ? TICK(12) : ''}</span>` : '', esc(updatedSay(v))].filter(Boolean).join(' · ');
  const os = OS_SHORT(v);
  const ic = verIcon(v);
  return `<button type="button" class="vm-row${here ? ' on' : ''}${rec ? ' rec' : ''}${inst ? ' inst' : ''}" role="option" aria-selected="${here}" data-act="ver-go" data-id="${esc(v.id)}">
    <span class="v-ic">${ic ? pic(ic, '', 'loading="lazy"') : ''}</span>
    <span class="v-txt"><span class="v-n"><b>${esc(recompName(v))}</b>${runScore(v.id)}${tags}</span>${line ? `<small>${line}</small>` : ''}${v.blurb ? `<small class="v-sum" title="${esc(v.blurb)}">${esc(v.blurb)}</small>` : ''}${why ? `<small class="v-why" title="${esc(why)}">${esc(why)}</small>` : ''}${play?.last_played ? `<small>${esc(tf('{time} played', { time: playedFor(play) }))}</small>` : ''}</span>
    <span class="v-os">${os.map((k) => `<span title="${esc(OS_NAME[k])}">${osIcon(k)}</span>`).join('')}</span>
    <span class="v-dl"><b>${esc(v.downloads ? fmtN(v.downloads) : '—')}</b><small>${esc(t('downloads'))}</small></span></button>`;
}
// Under the title: which version this is, and a menu to switch.
function verPill(a) {
  const g = verGroup(a);
  if (!g) return '';
  const n = g.list.filter((v) => S.library[v.id]).length;
  return `<button type="button" class="ver-pill" data-act="ver-menu" data-id="${esc(a.id)}" aria-haspopup="listbox" aria-expanded="false">${LAYERS}<span>${esc(tn(g.list.length, '1 version', '{n} versions'))}</span>${n > 1 ? `<em>${esc(tn(n, '1 installed', '{n} installed'))}</em>` : ''}<svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
}
// On Overview: Windows-only versions this Linux PC leaves out until Proton is on. The versions
// themselves are in the menu under the title, so Overview doesn't list them a second time.
function protonHiddenNote(a, cls) {
  const n = protonHidden(a).length;
  if (!n) return '';
  const say = tn(n, '1 more version is Windows-only and hidden because Proton is off.', '{n} more versions are Windows-only and hidden because Proton is off.');
  return `<p class="${cls} proton-hidden">${esc(say)} <button type="button" class="btn sm" data-act="use-proton" data-id="${esc(a.id)}">${esc(t('Play With Proton'))}</button></p>`;
}
function verMenu(el) {
  const a = byId(el.dataset.id), g = verGroup(a);
  if (!g) return;
  const wasOpen = el.getAttribute('aria-expanded') === 'true';
  closeMenu();
  if (wasOpen) { el.setAttribute('aria-expanded', 'false'); return; }
  const m = document.createElement('div');
  m.className = 'menu vermenu';
  m.dataset.for = a.id;
  m.setAttribute('role', 'listbox');
  m.setAttribute('aria-label', tf('{n} versions of {game}', { n: g.list.length, game: g.name }));
  m.innerHTML = `<div class="vm-h"><b>${g.list.length}</b>${esc(tf('Versions of {game}', { game: g.name }))}</div>${g.list.map((v) => verRow(v, a.id, g)).join('')}`;
  document.body.append(m);
  const r = el.getBoundingClientRect();
  // As wide as the title column it opens under, so its edges line up with the page's.
  const col = el.closest('.gp-title'), cr = col ? col.getBoundingClientRect() : null;
  const w = Math.min(cr && cr.width >= 360 ? cr.width : 560, innerWidth - 24);
  m.style.width = w + 'px';
  m.style.left = Math.max(12, Math.min(cr && cr.width >= 360 ? cr.left : r.left, innerWidth - w - 12)) + 'px';
  const below = innerHeight - r.bottom - 16, above = r.top - 16;
  if (below < 240 && above > below) { m.style.bottom = (innerHeight - r.top + 8) + 'px'; m.style.maxHeight = above + 'px'; m.classList.add('up'); }
  else { m.style.top = (r.bottom + 8) + 'px'; m.style.maxHeight = below + 'px'; }
  el.setAttribute('aria-expanded', 'true');
  new MutationObserver((x, o) => { if (!m.isConnected) { o.disconnect(); el.setAttribute('aria-expanded', 'false'); } }).observe(document.body, { childList: true });
  const cur = $('.vm-row.on', m) || $('.vm-row', m);
  if (cur) { cur.scrollIntoView({ block: 'nearest' }); cur.focus({ preventScroll: true }); }
  m.addEventListener('keydown', (e) => {
    const rows = $$('.vm-row', m), i = rows.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]; if (n) n.focus(); }
    else if (e.key === 'Tab') { closeMenu(); el.focus(); }
  });
}
// Another version of the game in place: same tab, same spot on the page, no new step back.
function switchVersion(id) {
  closeMenu();
  if (!byId(id) || id === S.arg) return;
  const top = $('#main').scrollTop;
  const swap = () => {
    S.arg = id;
    S.anim = 'enter-soft';
    render();
    $('#main').scrollTop = top;
  };
  if (S.os === 'windows' && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(swap);
  else swap();
}

function lookChip(g) {
  const l = g && g.look && window.Looks && Looks.defs() && Looks.defs().looks.find((x) => x.id === g.look);
  return l && looksHere() ? `<span class="tag">${esc(tf('{name} shader', { name: t(l.name) }))}</span>` : '';
}
// A small "Beta" mark for features still being worked on (the launcher's own game settings).
const BETA_MARK = () => `<b class="tab-beta">${esc(t('Beta'))}</b>`;
function gameTabs(a) {
  const id = a.id, inst = S.library[id];
  const su = S.setup[id];
  const local = inst && inst.local && inst.tag !== 'own';
  const tabs = (local ? [['dev', t('Developer')], ['overview', t('Overview')]] : inst && inst.local ? [['overview', t('Overview')]] : [['overview', t('Overview')]].concat(a.repo ? [['updates', t('Updates')]] : [])).concat(hasSettings(id) || (su === 'loading' && inst && S.easy.has(id)) ? [['settings', t('Game settings'), su && su.beta && su.settings && su.settings.length ? BETA_MARK() : '']] : [], inst && looksHere() ? [['looks', t('Shaders')]] : [], S.mods[id] && S.mods[id] !== 'loading' ? [['mods', t('Mods')]] : [], inst ? [['saves', t('Saves')]] : [], inst ? [['installed', t('Manage')]] : [], window.achTabs ? window.achTabs(id) : [], window.pluginTabs ? window.pluginTabs(id) : []);
  if (!tabs.some(([k]) => k === S.tab)) S.tab = local ? 'dev' : 'overview';
  return tabs;
}
// ---------- how it runs, by the players' word ----------
const RUN_WORD = { runs: N_('Plays great'), issues: N_('Has problems'), broken: N_('Won\'t run') };
// What players say about each recomp: asked for when a page that shows it opens, at most once an
// hour (the core keeps it on disk for an hour too).
const COUNTS = { at: 0 };
function wantCounts() {
  if (Date.now() - COUNTS.at < 3600e3) return;
  COUNTS.at = Date.now();
  setTimeout(() => loadCounts(), 0);
}
async function loadCounts(force) {
  const before = JSON.stringify([S.runCounts || {}, S.deckScores || {}, S.scores || {}, S.topRated || []]);
  const [rc, ds, sc] = await Promise.all([invoke('report_counts', { force: !!force }).catch(() => null), invoke('deck_scores', { force: !!force }).catch(() => null), invoke('shown_scores', { force: !!force }).catch(() => null)]);
  // Asked after the others have brought the site's scores to disk, so it reads them from there.
  const tr = await invoke('top_rated').catch(() => null);
  S.runCounts = rc || S.runCounts || {};
  S.deckScores = ds || S.deckScores || {};
  S.scores = sc || S.scores || {};
  S.topRated = Array.isArray(tr) ? tr : S.topRated || [];
  keepGoneCounts();
  // Nothing new: the page stays as it is (no second draw of a long list).
  if (JSON.stringify([S.runCounts, S.deckScores, S.scores, S.topRated]) === before) return;
  if (S.view === 'game') refreshGame();
  else if (S.view === 'discover' && $('#dlist')) morphList($('#dlist'), discoverGrid());
  else if (S.view === 'home') render(true);
  if (window.tvRefresh) window.tvRefresh();
  if (window.phoneRefresh) window.phoneRefresh();
  // An All Reviews window that's open takes the new score too.
  for (const w of document.querySelectorAll('.scrim')) if (w.rvaRedraw) w.rvaRedraw();
}
// Games whose kept reviews are from before the player's own review changed (reviewChanged): the
// site itself is asked, whoever asks, until it has answered.
const REVIEWS_OLD = new Set();
async function loadReports(id, force) {
  const fresh = !!force || REVIEWS_OLD.has(id);
  S.reports[id] = S.reports[id] && S.reports[id] !== 'loading' ? S.reports[id] : 'loading';
  try {
    const rep = await invoke('play_reports', { id, force: fresh });
    S.reports[id] = keepGoneOut(id, rep);
    if (fresh && !rep.offline) REVIEWS_OLD.delete(id);
  } catch (e) {
    // What the page already had stays: a failed ask doesn't take everyone's reviews off it.
    if (!S.reports[id] || S.reports[id] === 'loading') S.reports[id] = { error: true, counts: {}, items: [] };
  }
  if (S.view === 'game' && S.arg === id && S.tab === 'overview') refreshGame();
  if (window.phoneRefresh) window.phoneRefresh();
}
// A game's page opens: reviews that couldn't be had after the player's own changed are asked for
// again. Ones not here at all are asked for by the page itself.
function retryReviews(id) {
  const kept = S.reports[id];
  if (REVIEWS_OLD.has(id) && kept && kept !== 'loading') loadReports(id);
}
// A review the player deleted stays off the screen. The website's lists can be old: Cloudflare keeps
// reviews and counts for 5 minutes and can send an older copy while it gets a new one. The launcher
// asks past that after a delete, but the ask can fail or a later one can get the old copy, which
// would bring the review back. For 10 minutes, or until a list comes without it, it's left out of
// what's fetched and its answer counts one less than when it was deleted.
const GONE_MS = 10 * 60e3;
function reviewGone(id) {
  const all = S.reviewGone || (S.reviewGone = {}), g = all[id];
  if (g && g.until < Date.now()) delete all[id];
  return all[id] || null;
}
// The player's own review among everyone's (public ones carry no id): the same answer, words,
// version and PC.
const sameReview = (x, r) => x.verdict === r.verdict && String(x.note || '').trim() === String(r.note || '').trim()
  && verNorm(x.version) === verNorm(r.version) && (!x.specs || !r.specs || x.specs === r.specs);
const lessOne = (c, at, v) => (c && at ? Object.assign({}, c, { [v]: Math.max(0, Math.min(c[v] || 0, (at[v] || 0) - 1)) }) : c);
function goneReview(id, mine) {
  if (!mine) return;
  const rep = S.reports[id] && S.reports[id] !== 'loading' ? S.reports[id] : null;
  (S.reviewGone || (S.reviewGone = {}))[id] = {
    until: Date.now() + GONE_MS, r: mine,
    // What the counts were with it in: anything fetched later counts it one less, at most.
    at: { list: rep && rep.counts ? Object.assign({}, rep.counts) : null, all: Object.assign({}, (S.runCounts || {})[id] || {}) },
  };
  if (rep) S.reports[id] = keepGoneOut(id, rep);
  keepGoneCounts();
}
// One game's reviews as fetched, without the deleted one while the website still has it.
function keepGoneOut(id, rep) {
  const g = reviewGone(id);
  if (!g || !rep || !Array.isArray(rep.items)) return rep;
  const items = rep.items.filter((x) => !sameReview(x, g.r));
  // A fresh list without it: the website caught up, nothing left to hide.
  if (items.length === rep.items.length && !rep.offline) { delete S.reviewGone[id]; return rep; }
  return Object.assign({}, rep, { items, counts: lessOne(rep.counts, g.at.list || rep.counts, g.r.verdict) });
}
function keepGoneCounts() {
  for (const id of Object.keys(S.reviewGone || {})) {
    const g = reviewGone(id);
    if (!g) continue;
    if (S.runCounts && S.runCounts[id]) S.runCounts[id] = lessOne(S.runCounts[id], g.at.all, g.r.verdict);
  }
}
Object.assign(window, { goneReview, reviewGone });
// { n, runs, issues, broken, pct(k) } from counts.
function runTally(c) {
  c = c || {};
  const n = (c.runs || 0) + (c.issues || 0) + (c.broken || 0);
  return { n, runs: c.runs || 0, issues: c.issues || 0, broken: c.broken || 0, pct: (k) => (n ? Math.round((100 * (c[k] || 0)) / n) : 0) };
}
// A version as players and the site write it, to tell whether two are the same ("v0.1.1" = "0.1.1").
const verNorm = (v) => String(v || '').trim().toLowerCase().replace(/^version\s*/, '').replace(/^v(?=\d)/, '');
// A version as the score names it: "v1.2.2", and a name that isn't a number ("snes-unify") as it is.
const verShown = (v) => { const n = verNorm(v); return /^\d/.test(n) ? 'v' + n : n; };
// The player score a game shows, as the core has it from the site (catalog::shown_scores): the site
// picks the reports it's from (the release out now's, or every version's) and says which. The window
// works out no score of its own. Null while there's none, which shows as no reviews.
const scoreNow = (id) => { const s = (S.scores || {})[id]; return s && s.n > 0 && Number.isFinite(s.score) ? s : null; };
// What the score is from: how many reviews, and its version when it's that release's own.
const scoreFrom = (s) => [tn(s.n, '1 review', '{n} reviews'), verShown(s.version)].filter(Boolean).join(' · ');
// How the site works the score out, in the score's tooltip (and under it where there's no pointer).
const SCORE_HOW = N_('Newer reviews count more. With only a few reviews, the score leans toward the middle until more come in. Versions with no reviews don\'t count.');
const scoreTip = (s) => `${s.score}/100 · ${scoreFrom(s)}\n${t(SCORE_HOW)}`;
// Where the score is heading, only in the site's own word.
const scoreTrend = (s) => (s.trend === 'better' ? t('Getting better lately') : s.trend === 'worse' ? t('Getting worse lately') : '');
const runBar = (r) => `<div class="rbar" aria-hidden="true">${['runs', 'issues', 'broken'].map((k) => (r[k] ? `<i class="v-${k}" style="flex:${r[k]}"></i>` : '')).join('')}</div>`;
// Plays great, as the core decides it (catalog::plays_great: 80/100 or more from 5 reviews or more).
const playsGreat = (a) => { const s = scoreNow(a.id); return !!s && s.great === true; };
// Great on Deck: three or more Steam Deck players, and a score of 80 or more.
const greatOnDeck = (a) => { const d = a && (S.deckScores || {})[a.id]; return !!d && Number(d.n) >= 3 && Number(d.score) >= 80; };
const onHandheld = () => !!(S.deck || (S.handheld && S.os === 'linux'));
const DECK_ICON = (n = 13) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 11h4M8 9v4M15 12h.01M18 10h.01"/><path d="M17.3 5H6.7a4 4 0 0 0-4 3.6l-.9 7.2a2.6 2.6 0 0 0 2.6 2.9c1 0 1.7-.5 2.3-1.3L8 15.5h8l1.3 1.9c.6.8 1.3 1.3 2.3 1.3a2.6 2.6 0 0 0 2.6-2.9l-.9-7.2a4 4 0 0 0-4-3.6z"/></svg>`;

// ---------- Save on Coming Soon games ----------
// A Coming Soon game has one button, Save (it was Notify Me): it's Add to Library, so the game waits
// under Not Installed, goes with the account when signed in, and the launcher says when it comes out
// (saved_out_now in lib.rs). Signed in, the website emails them too: saving a Coming Soon recomp
// there is its email (the site's rs_acct_saved_set). The heart is filled once it's saved.
const SAVE_ICON = (n = 18, on = false) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.3s-7.8-4.6-7.8-10.2A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 7.8 2.8c0 5.6-7.8 10.2-7.8 10.2z"/></svg>`;
const savedSoon = (a) => !!a && !!a.soon && !a.custom && isSaved(a.id);
// What saving it does, said under the button on its page.
function soonNoteText(a) {
  const mail = !!(S.account && S.account.signedIn);
  if (savedSoon(a)) return mail ? t('Saved. We\'ll let you know here and by email when it comes out.') : t('Saved. We\'ll let you know when it comes out.');
  return mail ? t('Save it and we\'ll let you know here and by email when it comes out.') : t('Save it and we\'ll let you know when it comes out.');
}
const soonNote = (a) => (a && a.soon && !a.custom ? `<p class="gp-soon-note" dir="auto">${esc(soonNoteText(a))}</p>` : '');

// ---------- How many want a recomp, on its page's buttons ----------
// Everyone who saved it (Save or Add to Library) while signed in or is waiting for its email, each
// account once: the number on the Save button of its page on recomplauncher.com. The site counts it
// (api/pc.php?a=interest) and the launcher keeps each answer 10 minutes, so a game's page asks again
// at most that often. Shown from 10, like the website, so a new recomp doesn't say "· 2". Pressing a
// button doesn't change it until the next answer, as on the website.
const WANT = {};
const WANT_MIN = 10;
const WANT_KEEP = 600e3;
async function loadWant(id) {
  WANT[id] = { n: (WANT[id] && WANT[id].n) || 0, at: Date.now() };
  // An older website without the count, or a recomp it doesn't list, answers 0.
  const n = Number(await invoke('want_count', { id }).catch(() => 0)) || 0;
  WANT[id] = { n, at: Date.now() };
  if (S.view === 'game' && S.arg === id) refreshGame();
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
// The number to show for a game, 0 when it's under 10 or not known yet (it's asked for then).
function wantCount(id) {
  const w = WANT[id];
  if (!w || Date.now() - w.at > WANT_KEEP) loadWant(id);
  const n = w ? w.n : 0;
  return n >= WANT_MIN ? n : 0;
}
// After the button's label: "Save · 3,412".
const wantTag = (n) => (n ? `<span class="want" title="${esc(tf('{n} people saved it or are waiting for it', { n: fmtNum(n) }))}">${esc(fmtNum(n))}</span>` : '');

// ---------- notes from the RecompStore team, on top of Discover ----------
const NOTES = { list: [] };
async function loadNotes() {
  try { NOTES.list = (await invoke('team_notes')) || []; } catch (e) { NOTES.list = []; }
  if (S.view === 'discover') render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
setInterval(loadNotes, 6 * 3600e3);
const notesShown = () => { const closed = new Set(((S.settings.ui || {}).notes_closed || []).map(String)); return NOTES.list.filter((n) => !closed.has(String(n.id))); };
const httpsOnly = (u) => (/^https:\/\/\S+$/i.test(String(u || '')) ? String(u) : '');
function notesBars() {
  const list = notesShown();
  return list.length ? `<div class="tnotes">${list.map((n) => `<div class="tnote ${esc(n.tone || 'cyan')}" role="note"><span class="tn-l">RecompLauncher</span><p dir="auto">${esc(n.body)}</p>${httpsOnly(n.link) ? `<button type="button" class="btn sm" data-act="note-url" data-url="${esc(httpsOnly(n.link))}">${esc(n.linkText || t('Learn More'))}</button>` : ''}<button type="button" class="tn-x" data-act="note-x" data-n="${esc(n.id)}" aria-label="${esc(t('Close'))}" title="${esc(t('Close'))}">${XMARK}</button></div>`).join('')}</div>` : '';
}
async function closeNote(id) {
  const closed = ((S.settings.ui || {}).notes_closed || []).map(String).filter((x) => x !== String(id));
  await saveUi({ notes_closed: [...closed, String(id)].slice(-100) }, true);
  render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
window.notesShown = notesShown;
window.closeNote = closeNote;
window.httpsOnly = httpsOnly;
// The small score beside a version's name, with what it's from.
function runScore(id) {
  const s = scoreNow(id);
  if (!s) return '';
  return `<span class="vscore ${scoreTone(s.score)}" title="${esc(scoreTip(s))}"><b>${esc(`${s.score}/100`)}</b> · ${esc(scoreFrom(s))}</span>`;
}
// A developer's answers under a player's report, marked Developer.
function devReplies(x) {
  const list = (x.replies || []).filter((r) => r.dev);
  return list.length ? `<div class="rep-replies">${list.map((r) => `<div class="rep-reply dev"><div class="who"><b>${esc(r.name || t('Developer'))}</b><span class="dev-badge">${esc(t('Developer'))}</span><small>${esc(Date.parse(r.when) ? ago(Date.parse(r.when) / 1000) : '')}</small></div><p dir="auto">${esc(r.text)}</p></div>`).join('')}</div>` : '';
}
// The account's own review of a game, as Your Reviews has it (written on any PC, or the website).
const myReviewOf = (id) => ((S.myReports && S.myReports.list) || []).find((x) => x.app === id) || null;
window.myReviewOf = myReviewOf;
// Where a review was played: the system's own name (not translated) and its icon.
const REP_SYS = { windows: 'Windows', linux: 'Linux', macos: 'Mac', deck: 'Steam Deck' };
function repSys(x) {
  const k = String(x.sys || '');
  if (!REP_SYS[k]) return '';
  const icon = k === 'deck' ? DECK_ICON(13) : osIcon(k);
  return `<span class="rep-sys">${icon}${esc(REP_SYS[k])}</span>`;
}
// A note longer than this folds to a few lines until Show More opens it.
const REP_LONG = 280;
// One player's review: their answer, where and on which version, what they said, their PC in a
// line, and the developer's answers. One from a PC like this one says so (the core puts those first).
function repItem(x) {
  const long = !!x.note && [...x.note].length > REP_LONG;
  const note = x.note ? `<p class="rep-note${long ? ' long' : ''}" dir="auto">${esc(x.note)}</p>` : '';
  const open = long ? `<button type="button" class="linkbtn rep-open" data-act="rep-open">${esc(t('Show more'))}</button>` : '';
  const pc = x.specs || (x.pc ? [x.pc.gpu, x.pc.cpu, x.pc.ram ? tf('{n} GB', { n: x.pc.ram }) : '', x.pc.os].filter(Boolean).join(' · ') : '');
  const when = x.when ? ago(Date.parse(x.when) / 1000 || x.when) : '';
  return `<div class="rep"><div class="rep-top"><span class="rverdict v-${esc(x.verdict)}"><i aria-hidden="true"></i>${esc(t(RUN_WORD[x.verdict] || ''))}</span>${repSys(x)}${x.like_this_pc ? `<span class="rep-pxtag rep-like">${esc(t('PC Like Yours'))}</span>` : ''}${viaPx(x) ? `<span class="rep-pxtag">${esc(t('Through Proton'))}</span>` : ''}${x.version ? `<span class="rep-ver">${esc(x.version)}</span>` : ''}<small>${esc(when)}</small></div>
    ${note}${open}${pc ? `<p class="rep-pc" title="${esc(pc)}">${esc(pc)}</p>` : ''}${devReplies(x)}</div>`;
}
// In All Reviews, how the reviews split: a row for each answer with its share as a bar, which narrows
// the list to that answer (and again, back to all of them). One nobody gave can't be picked.
function runRows(r, on) {
  const row = (k) => `<button type="button" class="rv-row v-${k}${on === k ? ' on' : ''}" data-x="v" data-v="${k}" aria-pressed="${on === k}"${r[k] || on === k ? '' : ' disabled'}><i aria-hidden="true"></i><span>${esc(t(RUN_WORD[k]))}</span><em class="rv-track" aria-hidden="true"><s style="width:${r.pct(k)}%"></s></em><b>${fmtNum(r[k])}</b></button>`;
  return `<div class="rv-dist">${['runs', 'issues', 'broken'].map(row).join('')}</div>`;
}
// The player's own review, set apart on top of everyone else's (Edit Your Review changes it).
function myReviewBlock(id) {
  const m = myReviewOf(id);
  if (!m) return '';
  const when = Date.parse(m.when) ? ago(Date.parse(m.when) / 1000) : '';
  return `<div class="rv-mine"><div class="rv-mine-h"><b>${esc(t('Your Review'))}</b><span class="rverdict v-${esc(m.verdict)}"><i aria-hidden="true"></i>${esc(t(RUN_WORD[m.verdict] || ''))}</span><small>${esc([m.version, when].filter(Boolean).join(' · '))}</small></div>
    ${m.note ? `<p class="rep-note" dir="auto">${esc(m.note)}</p>` : ''}${devReplies(m)}</div>`;
}
const scoreTone = (p) => (p >= 75 ? 'good' : p >= 45 ? 'mid' : 'low');
// The other score beside it: every version's when it's this release's own, else how far the
// release out now has got.
function scoreSub(s) {
  if (s.version) return tf('All versions: {score}', { score: `${s.all.score}/100` });
  const cur = s.cur && verShown(s.cur.version);
  if (!cur || s.cur.n >= s.n) return '';
  return `${cur}: ${tn(s.cur.n, '1 review so far', '{n} reviews so far')}`;
}
// The score's number, in its color, with how it's worked out on hover.
// The number as the site shows it: big, with a smaller "/100" after it (site.js pr-score).
const scoreOf100 = (s) => `${esc(String(s.score))}<span class="of100">/100</span>`;
const scoreBig = (s) => `<b class="runs-pct ${scoreTone(s.score)}" title="${esc(scoreTip(s))}">${scoreOf100(s)}</b>`;
// The lines under it: the other score, and where it's heading.
function scoreNotes(s, tag) {
  const sub = scoreSub(s), trend = scoreTrend(s);
  return `${sub ? `<${tag} class="runs-sub">${esc(sub)}</${tag}>` : ''}${trend ? `<${tag} class="runs-sub rv-trend ${esc(s.trend)}">${esc(trend)}</${tag}>` : ''}`;
}
// On the game page the score takes one line: the number in its color, what it's from, and one bar
// split by answer. The rows for each answer are in All Reviews.
function runsLine(id) {
  const s = scoreNow(id);
  if (!s) return '';
  return `<div class="rv-line">${scoreBig(s)}<div class="rv-what"><span>${esc(scoreFrom(s))}</span>${scoreNotes(s, 'small')}</div>${runBar(runTally(s.verdicts))}</div>`;
}
// The score for All Reviews' chip: the release out now's own, or every version's.
function scoreFor(s, only) {
  if (only && s.cur) return Object.assign({}, s.cur, { all: s.all, cur: s.cur, trend: s.trend });
  if (only) return s;
  return Object.assign({}, s.all, { version: '', all: s.all, cur: s.cur, trend: s.trend });
}
// In All Reviews: the score big, in its color, with the rows beside it, and how many played through Proton.
function runsSummary(rep, s, pickV, only) {
  // Reviews from Linux or a Steam Deck on a Windows build: played through Proton.
  const pxc = rep.proton_counts || (rep.items || []).filter(viaPx).reduce((c, x) => Object.assign(c, { [x.verdict]: (c[x.verdict] || 0) + 1 }), {});
  const px = runTally(pxc);
  const pxLine = px.n ? `<p class="rep-px">${esc(tf('Through Proton: {great} of {all} say it plays great', { great: fmtNum(px.runs), all: fmtNum(px.n) }))}</p>` : '';
  if (!s) return `<div class="rv-sum">${runRows(runTally(rep.counts), pickV)}</div>${pxLine}`;
  const sc = scoreFor(s, only);
  return `<div class="rv-sum"><div class="rv-score">${scoreBig(sc)}<span>${esc(scoreFrom(sc))}</span>${scoreNotes(sc, 'p')}</div>${runRows(runTally(sc.verdicts), pickV)}</div>${pxLine}`;
}
function runsCard(a) {
  if (a.soon || (S.library[a.id] && S.library[a.id].local)) return '';
  const rep = S.reports[a.id];
  if (rep === undefined) loadReports(a.id);
  const inst = S.library[a.id];
  const head = (sub) => `<div class="card-h"><h3>${esc(t('Reviews'))}</h3><span>${esc(sub)}</span></div>`;
  if (!rep || rep === 'loading') return `<div class="card runs">${head('')}<p class="muted" style="margin:6px 0 0">${esc(t('Loading…'))}</p></div>`;
  const all = runTally(rep.counts);
  // Reviewed already: the same button opens the review to change, with what was said before.
  const mine = myReviewOf(a.id);
  const say = inst ? `<button type="button" class="btn main" data-act="run-say" data-id="${esc(a.id)}">${esc(mine ? t('Edit Your Review') : t('Write a Review'))}</button>` : '';
  // More than the card shows: every one in All Reviews, in the launcher. Otherwise the site's page.
  const items = rep.items || [];
  const rest = items.length > 3
    ? `<button type="button" class="btn" data-act="rep-all" data-id="${esc(a.id)}">${esc(tf('All {n} reviews', { n: all.n }))}</button>`
    : `<button type="button" class="btn" data-act="url" data-url="${esc(SITE + '/game/' + encodeURIComponent(a.id))}">${esc(t('On recomplauncher.com'))}</button>`;
  const acts = `<div class="acts${say ? ' grid2' : ''}">${say}${rest}</div>`;
  if (!all.n) return `<div class="card runs">${head(rep.error ? t('Can\'t be reached right now') : t('No reviews yet'))}${myReviewBlock(a.id)}<p class="runs-empty">${esc(inst ? t('Be the first: after you play, say how it ran on your PC.') : t('Nobody has said how it runs yet. Players who try it can say so from the launcher.'))}</p>${say ? `<div class="acts">${say}</div>` : ''}</div>`;
  // The first three: those from PCs like this one, then the newest. The rest, and narrowing them
  // down, are in All Reviews.
  const first = items.slice(0, 3).map(repItem).join('');
  return `<div class="card runs">${head(tn(all.n, '1 review', '{n} reviews'))}
    ${runsLine(a.id)}${myReviewBlock(a.id)}${first ? `<div class="reps">${first}</div>` : ''}${acts}</div>`;
}
// All Reviews: every review the launcher gets for a project (the site sends the newest 60), in a
// window over its page, with the rows and This Version to narrow them (the player's own review
// stays on the card). Those from PCs like this one come first, as on the card.
// When the project has more, the rest are on its page on recomplauncher.com.
function reviewsModal(id, verdict) {
  const rep = S.reports[id];
  if (!rep || rep === 'loading' || !(rep.items || []).length) return;
  const a = byId(id) || {};
  // A review is about the project, so the window has its name, not the game's (Show Game Names).
  const name = (a._name !== undefined ? a._name : a.name) || id;
  const all = runTally(rep.counts), items = rep.items;
  // The score as it is now: the scores can come in after the window opened (redraw below).
  const sc = () => scoreNow(id);
  // The release out now: the score's, else the one the reviews name, so This Version works without a score.
  const cur = () => { const s = sc(); return s && s.cur ? s.cur.version : (rep.latest && rep.latest.version) || ''; };
  // It opens on the reviews the game page's score is from: the release out now's, once it has enough.
  let pickV = verdict || '', only = !!(sc() && sc().version);
  const list = () => {
    const shown = items.filter((x) => (!only || verNorm(x.version) === verNorm(cur())) && (!pickV || x.verdict === pickV));
    if (shown.length) return shown.map(repItem).join('');
    return `<p class="muted rep-none">${esc(only ? t('No reviews for this version yet.') : t('No reviews yet'))}</p>`;
  };
  const chips = () => (cur() ? `<div class="rep-filter" role="group" aria-label="${esc(t('Reviews'))}"><button type="button" class="chip${only ? '' : ' on'}" data-x="only" data-on="">${esc(t('All Versions'))}</button><button type="button" class="chip${only ? ' on' : ''}" data-x="only" data-on="1">${esc(t('This Version'))}</button></div>` : '');
  const site = SITE + '/game/' + encodeURIComponent(id);
  const restNote = all.n > items.length ? `<p class="rva-rest">${esc(tf('The newest {n} are here. The rest are on recomplauncher.com.', { n: fmtNum(items.length) }))}</p>` : '';
  const html = `<div class="rva-h"><div><small>${esc(tn(all.n, '1 review', '{n} reviews'))}</small><h2>${esc(name)}</h2></div><button type="button" class="rva-x" data-x="no" aria-label="${esc(t('Close'))}">${XMARK}</button></div>
    <div class="rva-top">${runsSummary(rep, sc(), pickV, only)}<div class="rva-chips">${chips()}</div></div>
    <div class="rva-list reps">${list()}</div>
    <div class="rva-foot">${restNote}<button type="button" class="btn" data-url="${esc(site)}">${esc(t('On recomplauncher.com'))}</button></div>`;
  const s = modal(html, (x) => {
    if (x.dataset.x === 'v') pickV = pickV === x.dataset.v ? '' : x.dataset.v;
    else if (x.dataset.x === 'only') only = !!x.dataset.on;
    else return;
    redraw();
    $('.rva-list', s).scrollTop = 0;
  }, t('Reviews'));
  const redraw = () => {
    $('.rva-top', s).innerHTML = `${runsSummary(rep, sc(), pickV, only)}<div class="rva-chips">${chips()}</div>`;
    $('.rva-list', s).innerHTML = list();
  };
  // loadCounts redraws it when the scores come in while it's open.
  s.rvaRedraw = redraw;
  // Focus on the window, not the close button, so nothing looks picked.
  const box = $('.modal', s);
  box.classList.add('rvall', 'runs');
  box.tabIndex = -1;
  box.focus();
}
const viaPx = (x) => !!x && (x.proton === true || x.proton === 1 || x.proton === '1' || x.proton === 'true');

// The catalog's "players": PCs that installed or played it from RecompLauncher in the last 90 days.
function playersText(a) {
  const n = Number(a.players);
  return n > 0 ? tn(n, '1 PC, last 90 days', '{n} PCs, last 90 days') : '';
}
// (Beta 69) The top of the game's right column, above Ready to Play: a spot for an affiliate card
// placed there on the site, and for other things later. Empty when nothing is placed in it.
function topSpot(a) {
  return igSlot(a, 'top');
}
function gameRail(a) {
  const facts = [
    [t('Latest version'), verText(storeVersion(a, S.library[a.id]))], [t('Size'), a.size], [t('Latest release'), date(a.released)], [t('First release'), date(a.first)],
    [t('Releases'), a.releases ? fmtNum(a.releases) : ''], [t('Downloads'), a.downloads ? fmtN(a.downloads) : ''], [t('Played on RecompLauncher'), playersText(a)], [starsLabel(a.repo), starsText(a)], [t('License'), a.license],
  ].filter(([, v]) => v);
  const sys = (a.systems || []).filter((k) => OS_NAME[k]);
  // Who made it is under the title; adding it somewhere, its project page and reporting are in the
  // "…" menu. On Overview the column opens on whether its files are here (Ready to Play) and what
  // the launcher can do for it (Launcher Support, with the site's card between them), then the
  // facts and what the recomp adds.
  const lead = S.tab === 'overview' ? topSpot(a) + readyCard(a) + igSlot(a, 'side') + supportCard(a) : '';
  const feats = S.tab === 'overview' ? (a.features && a.features.length ? a.features : a.tags || []).slice(0, 8) : [];
  return `<div class="stack">${lead}<div class="card"><dl class="dl">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
      ${sys.length ? `<div><dt>${esc(t('Runs on'))}</dt><dd style="display:flex;gap:10px;align-items:center;justify-content:flex-end">${sys.map((k) => `<span style="display:inline-flex;gap:6px;align-items:center">${osIcon(k)}${OS_NAME[k]}</span>`).join('')}</dd></div>` : ''}</dl></div>
    ${feats.length ? `<div class="card gp-feats"><h3>${esc(t('What\'s In It'))}</h3><ul>${feats.map((ft) => { const sh = window.FeatIcons ? window.FeatIcons.short(ft) : ft; return `<li${sh !== ft ? ` title="${esc(ft)}"` : ''}>${featIcon(ft, 17)}<span>${esc(sh)}</span></li>`; }).join('')}</ul></div>` : ''}
    </div>`;
}
// The recomp's README from its GitHub or its Forgejo server, folded away under its heading until
// it's opened. Loaded as the page opens (the launcher keeps a copy for a day), so it opens at once.
S.readme = {};
function readmeCard(a) {
  if (!a.repo || a.local) return '';
  const r = S.readme[a.repo];
  if (r === undefined) {
    S.readme[a.repo] = 'loading';
    invoke('repo_readme', { repo: a.repo }).then((t2) => { S.readme[a.repo] = t2 || null; if (S.view === 'game' && (byId(S.arg) || {}).repo === a.repo && S.tab === 'overview') refreshGame(); }).catch(() => { S.readme[a.repo] = null; });
    return '';
  }
  if (!r || r === 'loading') return '';
  const open = !!S.readmeOpen;
  return `<div class="card rdm${open ? ' open' : ''}"><button type="button" class="rdm-h" data-act="readme" aria-expanded="${open}"><h3>${esc(t('README'))}</h3><span>${esc(isLab(a.repo) ? t('From its GitLab') : isFJ(a.repo) ? tf('From {host}', { host: fjServer(a.repo) }) : t('From its GitHub'))}</span>${CHEV_R}</button><div class="rdm-b md">${md(r)}</div></div>`;
}
// (Beta 67) The stats strip at the top of a game's Overview: one card, thin lines between its boxes.
// Version (with the release's scan pill right after it), players and achievements stay in the same
// places installed or not; an installed game adds the room it takes on the drive. Achievements only
// shows for accounts that have them.
const GS_SVG = (d) => `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const GS_IC = {
  ver: GS_SVG('<path d="M20 12l-8 8-9-9V3h8z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
  ply: GS_SVG('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.8a3.5 3.5 0 010 6.4M18 14.8c1.9.7 3.1 2.4 3.5 5.2"/>'),
  ach: GS_SVG('<path d="M8.2 10.2 5.5 3h4l2.5 5 2.5-5h4l-2.7 7.2"/><circle cx="12" cy="15" r="5.5"/>'),
  size: GS_SVG('<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>'),
  cal: GS_SVG('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  disk: GS_SVG('<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'),
};
const PT_IC = {
  all: GS_SVG('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  week: GS_SVG('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  month: GS_SVG('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2"/>'),
  ses: GS_SVG('<path d="M7 4l12 8-12 8z"/>'),
  long: GS_SVG('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5M10 2h4"/>'),
};
const GS_MEDAL = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path fill="currentColor" d="m12 7.6 1.4 2.8 3.1.4-2.2 2.2.5 3.1L12 14.6l-2.8 1.5.5-3.1-2.2-2.2 3.1-.4z"/></svg>';
const GS_COLORS = ['#FFC861', '#34F2E8', '#B38CFF', '#5FE3A1'];
const gsBox = (ic, k, v, cls = '') => `<div class="${cls}"><span class="gs-k">${ic}${esc(k)}</span><span class="gs-v">${v}</span></div>`;
// A number inside a translated line, made bold: "212 PCs, last 90 days".
const gsNum = (txt, n) => { const e = esc(txt), num = esc(fmtNum(n)); return e.includes(num) ? e.replace(num, `<b>${num}</b>`) : e; };
// The room an installed game takes: asked for when its page opens, again after a minute.
const diskAsk = new Map();
function gameDisk(id) {
  S.disk = S.disk || {};
  const last = diskAsk.get(id) || 0;
  if (Date.now() - last > 60e3) {
    diskAsk.set(id, Date.now());
    invoke('game_size', { id }).then((n) => {
      const was = S.disk[id];
      S.disk[id] = Number(n) || 0;
      if (was !== S.disk[id] && S.view === 'game' && S.arg === id && S.tab === 'overview') refreshGame();
    }).catch(() => { S.disk[id] = 0; });
  }
  return S.disk[id];
}
// A feature's line icon (feature-icons.js picks it from the feature's own words).
const featIcon = (name, size) => (window.FeatIcons ? window.FeatIcons.svg(window.FeatIcons.feat(name), size) : '');
function gameStatBoxes(a, inst) {
  const id = a.id, boxes = [];
  // Version, and how the store checked its file (a player's own game has none). Before installing
  // it's the file Install gets; with an update ready, the update's file, next to where it goes.
  // Scans are filed under the release's tag ("v1.0.1"), which the list gives apart from its version ("1.0.1").
  const up = inst && !inst.local ? S.updates[id] : '';
  let ver;
  if (inst) {
    const have = inst.tag || t('Not known');
    ver = up ? `${esc(have)}<span class="gs-to" aria-label="${esc(t('Update ready'))}">→</span><span class="gs-new">${esc(up)}</span>${scanPill(nextFile(id, up, { update: true }))}`
      : esc(have) + (inst.local ? '' : scanPill(haveFile(inst))) + ((S.held || {})[id] ? `<small>${esc(t('updates paused'))}</small>` : '');
  } else {
    ver = esc(storeVersion(a) || '—') + scanPill(relFile(a));
  }
  boxes.push([GS_IC.ver, t('Version'), ver, 'gs-ver']);
  const n = Number(a.players) || 0;
  boxes.push([GS_IC.ply, t('Players'), n ? `<small>${gsNum(playersText(a), n)}</small>` : '—']);
  const ach = window.achStrip ? window.achStrip(id) : null;
  if (ach) {
    let v;
    if (!ach.of) v = `<small>${esc(t('Not added yet'))}</small>`;
    else if (inst) {
      const r = 7, L = 2 * Math.PI * r, k = Math.min(ach.got, 4);
      const stack = k ? `<span class="gs-stack">${GS_COLORS.slice(0, k).map((c, i) => `<i style="--c:${c};z-index:${4 - i}">${GS_MEDAL}</i>`).join('')}</span>` : '';
      v = `${stack}<small>${gsNum(tf('{n} of {total}', { n: ach.got, total: ach.of }), ach.got)}</small><svg class="gs-ring" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="${r}"/><circle cx="9" cy="9" r="${r}" stroke-dasharray="${(L * ach.pct / 100).toFixed(1)} ${L.toFixed(1)}" transform="rotate(-90 9 9)"/></svg><small>${ach.pct}%</small>`;
    } else v = `<b>${esc(fmtNum(ach.of))}</b>${ach.points ? `<small>· ${esc(tf('{n} points', { n: fmtNum(ach.points) }))}</small>` : ''}`;
    boxes.push([GS_IC.ach, t('Achievements'), v]);
  }
  if (inst) {
    const size = gameDisk(id);
    boxes.push([GS_IC.disk, t('On Disk'), size ? esc(fmtB(size)) : '—']);
  }
  return boxes;
}
// The strip of numbers at the top of Overview.
function gameStrip(a, inst) {
  const boxes = gameStatBoxes(a, inst);
  return `<div class="gstrip" style="--gs-n:${boxes.length}">${boxes.map((b) => gsBox(...b)).join('')}</div>`;
}
function gameBody(a) {
  const id = a.id, inst = S.library[id];
  gameTabs(a);
  let body = '';
  if (String(S.tab).startsWith('plug-') && window.pluginTabBody) return window.pluginTabBody(S.tab, id) + gameRail(a);
  if (S.tab === 'ach' && window.achBody) return window.achBody(a) + gameRail(a);
  if (S.tab === 'overview') {
    const pcard = inst ? playCard(inst, a) : '';
    body = `<div class="stack">${gameStrip(a, inst)}
      ${igSlot(a, 'strip', !pcard)}
      ${pcard}
      ${pcard ? igSlot(a, 'play') : ''}
      ${window.betaCard ? window.betaCard(a) : ''}
      ${a.blurb ? `<p class="blurb">${esc(a.blurb)}</p>` : ''}
      ${ownAboutCard(id)}
      ${protonHiddenNote(a, 'vc-solo')}
      ${aboutCard(a)}
      ${shotsCard(a)}
      ${sysReqCard(a)}
      ${runsCard(a)}
      ${a.description ? `<div class="card"><h3 style="margin-bottom:12px">${esc(t('From the developer'))}</h3><div class="md">${md(a.description)}</div></div>` : ''}
      ${readmeCard(a)}
      ${isAI(a) ? `<div class="card"><span class="ai-tag">${esc(t('AI-assisted'))}</span><p style="margin:10px 0 0">${esc(a.ai.by === 'developer' ? tf('Its developer says AI tools helped with its {uses}.', { uses: aiUses(a) }) : tf('Its project on GitHub shows AI tools helped with its {uses}.', { uses: aiUses(a) }))}</p>${a.ai.note ? `<p class="muted" style="margin:8px 0 0">“${esc(a.ai.note)}”</p>` : ''}<p class="muted" style="margin:8px 0 0;font-size:14px">${esc(S.settings.hide_ai ? t('You\'ve hidden AI-assisted recomps, so this one doesn\'t show anywhere else.') : t('Rather not see AI-assisted recomps?'))} <a href="#" data-go="settings">${esc(t('Settings'))}</a></p></div>` : ''}
      ${a.credits ? `<div class="card"><h3 style="margin-bottom:8px">${esc(t('Credits'))}</h3><div class="md">${md(a.credits)}</div></div>` : ''}
      ${shelf('like', t('More like this'), moreLike(a), { quick: true })}
    </div>`;
  } else if (S.tab === 'updates') {
    body = updatesTab(a, inst);
  } else if (S.tab === 'saves') {
    body = savesTab(a);
  } else if (S.tab === 'dev') {
    body = devTab(a);
  } else if (S.tab === 'mods') {
    body = modsTab(a);
  } else if (S.tab === 'settings') {
    body = settingsTab(a);
  } else if (S.tab === 'looks') {
    body = looksTab(a);
  } else {
    body = manageTab(a);
  }
  return body + gameRail(a);
}
// The Updates tab: the game's releases, newest first, each with its notes. While a newer list is
// read, the one it had stays; one that couldn't be read says so above what it had.
function updatesTab(a, inst) {
  const id = a.id, r = relsFor(a.repo);
  const card = (text, cls) => `<div class="card"><p class="${cls}" style="margin:0">${esc(text)}</p></div>`;
  if (!r.list.length) {
    if (r.loading) return `<div class="stack">${card(t('Loading the releases…'), 'muted')}</div>`;
    return `<div class="stack">${card(r.error ? t(r.error) : t('No releases yet.'), '')}</div>`;
  }
  const latest = latestRel(a, r.list, inst);
  const on = relPickOn(id, r.list);
  const drawers = shownRels(r.list, 10, inst && inst.tag, on).map((x, n) => relDrawer(id, inst, r.list, x, n, latest)).join('');
  return `<div class="stack">${r.error ? card(t(r.error), '') : ''}${inst && inst.pinned ? pinnedCard(id, inst, r.list, latest) : ''}
      <div class="card rels">${relChips(id, r.list, on)}${drawers}</div></div>`;
}
// The Manage tab: every setting of an installed game, in one place. The game's "…" menu leaves out
// whatever is here, so each setting has a single home. Shortcuts aren't repeated here: the buttons
// beside every tab already add them.
function manageTab(a) {
  const id = a.id, inst = S.library[id];
  loadBuilds(id);
  const shots = S.shots[id];
  if (!shots) loadShots(id);
  const card = (title, rows) => `<div class="card"><div class="card-h"><h3>${esc(title)}</h3></div>${rows.join('')}</div>`;
  const shotsCard = `<div class="card"><div class="card-h" style="margin-bottom:14px"><h3>${esc(t('Screenshots'))}</h3><button type="button" class="btn sm" data-act="shots-folder" data-id="${esc(id)}">${esc(t('Open folder'))}</button></div>
      ${shots && shots.length ? `<div class="shots">${shots.slice(0, 8).map((f, i) => `<button type="button" class="shot" data-act="shot-g" data-id="${esc(id)}" data-i="${i}" data-path="${esc(f)}"><img src="${esc(fileSrc(f))}" alt="${esc(t('Screenshot'))}" loading="lazy"${LOADED.has(fileSrc(f)) ? ' class="ld"' : ''}></button>`).join('')}</div>` : `<p class="muted" style="margin:0">${esc(S.os === 'macos' ? t('In-game screenshot capture is not available on Mac yet.') : t('None yet. While you play, press F12, or View + RB on a controller.'))}</p>`}</div>`;
  const leave = inst.local ? `<div class="set-row"><div class="k"><b>${esc(t('Remove from Library'))}</b><span>${esc(t('Your folder stays exactly as it is.'))}</span></div><button type="button" class="btn danger" data-act="dev-remove" data-id="${esc(id)}">${esc(t('Remove'))}</button></div>`
    : `<div class="set-row"><div class="k"><b>${esc(t('Uninstall'))}</b><span>${esc(staysInLibrary(id) ? t('It stays in your Library under Not Installed. You choose whether its folder goes too.') : t('Takes it out of your Library. You choose whether its folder goes too.'))}</span></div>${S.uninstalling.has(id) ? `<button type="button" class="btn danger" disabled>${esc(t('Uninstalling…'))}</button>` : `<button type="button" class="btn danger" data-act="uninstall" data-id="${esc(id)}">${esc(t('Uninstall'))}</button>`}</div>`;
  return `<div class="stack">${card(t('Updates'), manageUpdateRows(id, inst))}${card(t('Starting the Game'), manageStartRows(id, inst))}${card(t('Files and Saves'), manageFileRows(id, inst))}${shotsCard}<div class="card">${leave}</div></div>`;
}
// Which version it has, and how it gets the next one.
function manageUpdateRows(id, inst) {
  const project = `<div class="set-row"><div class="k"><b>${esc(t('Project association'))}</b><span>${esc(inst.local ? t('Untracked · no updates') : inst.repo)}</span></div><button type="button" class="btn" data-act="project-association" data-id="${esc(id)}">${esc(t('Change…'))}</button></div>`;
  if (inst.local) return [project];
  const other = isLab(inst.repo) || isSF(inst.repo);
  const checked = inst.verified ? (other ? t('matched its release\'s checksum') : t('matched GitHub\'s checksum')) : (other ? t('Its release had no checksum for it') : t('GitHub had no checksum for it'));
  const what = inst.asset ? `${esc(inst.tag)} · ${esc(inst.asset)}${inst.size ? ' · ' + fmtB(inst.size) : ''} · ${esc(checked)}` : esc(inst.tag || t('Not known. Updating puts the newest one in its folder.'));
  const held = heldIds().has(id);
  const autoSub = autoUpdateAll() ? t('Settings → Updates turns this on for every game. Off here: this game waits for you.') : t('Installs new releases as soon as the launcher finds them. Your saves are backed up first.');
  const rebuildSub = rebuildAll() ? t('On for every game in Settings. Off here: this game builds when you press Play.') : t('A new release has to be built again before it plays. On: it builds in the background right after the update downloads, when its files are still there. Off: it builds when you press Play.');
  const change = twoBuilds(id) ? `<button type="button" class="btn" data-act="build" data-id="${esc(id)}">${esc(t('Change Build…'))}</button>` : '';
  return [
    `<div class="set-row"><div class="k"><b>${esc(t('Installed version'))}</b><span>${what}</span></div>${change}</div>`,
    `<div class="set-row"><div class="k"><b>${esc(t('Update automatically'))}</b><span>${esc(autoSub)}</span></div><button type="button" class="switch" role="switch" aria-checked="${autoUpdates(id)}" aria-label="${esc(t('Update automatically'))}" data-act="auto-up" data-id="${esc(id)}"></button></div>`,
    ...(S.easy.has(id) && (S.setup[id] || {}).rebuilds ? [`<div class="set-row"><div class="k"><b>${esc(t('Build Again After Updates'))}</b><span>${esc(rebuildSub)}</span></div><button type="button" class="switch" role="switch" aria-checked="${buildsAfterUpdate(id)}" aria-label="${esc(t('Build Again After Updates'))}" data-act="rebuild-up" data-id="${esc(id)}"></button></div>`] : []),
    `<div class="set-row"><div class="k"><b>${esc(t('Pause Updates'))}</b><span>${esc(t('It stays on the version it has until you turn this off.'))}</span></div><button type="button" class="switch" role="switch" aria-checked="${held}" aria-label="${esc(t('Pause Updates'))}" data-act="hold-up" data-id="${esc(id)}"></button></div>`,
    project,
  ];
}
// What Play starts, and how the game gets set up for it.
function manageStartRows(id, inst) {
  const su = S.setup[id] && S.setup[id] !== 'loading' ? S.setup[id] : null;
  const rows = [easyRow(id), programRow(id, inst)];
  rows.push(`<div class="set-row"><div class="k"><b>${esc(t('Launch options'))}</b><span>${inst.args ? esc(inst.args) : esc(t('Extra options passed to the game when it starts.'))}</span></div><button type="button" class="btn" data-act="launch-opts" data-id="${esc(id)}">${esc(inst.args ? t('Change') : t('Add'))}</button></div>`);
  if (S.easy.has(id)) {
    const picked = (inst.setup_inputs || {}).game;
    const copy = typeof picked === 'string' ? picked : t('Easy Setup builds the game from it.');
    rows.push(`<div class="set-row"><div class="k"><b>${esc(t('Your Copy'))}</b><span>${esc(copy)}</span></div><div class="acts"><button type="button" class="btn" data-act="setup" data-id="${esc(id)}">${esc(picked ? t('Change') : t('Add'))}</button></div></div>`);
  }
  if (S.os === 'linux' && inst.proton) rows.push(`<div class="set-row"><div class="k"><b>${esc(t('Wine Tools'))}</b><span>${esc(t('Winetricks and installers for the Wine prefix every Windows game here shares, for when a game says something is missing.'))}</span></div><button type="button" class="btn" data-act="wine-tools">${esc(t('Open'))}</button></div>`);
  return rows;
}
// Where it is on disk, and what keeps its saves safe.
function manageFileRows(id, inst) {
  const rows = [`<div class="set-row"><div class="k"><b>${esc(t('Folder'))}</b><span>${esc(inst.path)}</span></div><div class="acts"><button type="button" class="btn" data-act="folder" data-id="${esc(id)}">${esc(t('Open'))}</button>${inst.local ? '' : `<button type="button" class="btn" data-act="move" data-id="${esc(id)}">${esc(t('Move'))}</button>`}</div></div>`];
  if (!inst.local) rows.push(`<div class="set-row"><div class="k"><b>${esc(t('Backups of your saves'))}</b><span>${esc(t('Taken before every update: the saves in its folder.'))}</span></div><button type="button" class="btn" data-act="backups" data-id="${esc(id)}">${esc(t('Backups'))}</button></div>`);
  // Cloud saves is switched here only; the Saves tab just offers to turn it on.
  if (S.account && S.account.signedIn) {
    const on = cloudOn(inst);
    rows.push(`<div class="set-row"><div class="k"><b>${esc(t('Cloud saves'))}</b><span>${esc(on ? t('On. Saves for this game are synced to the cloud.') : t('Off. Saves for this game are not synced to the cloud.'))}</span></div><button type="button" class="switch" role="switch" aria-checked="${on}" aria-label="${esc(t('Cloud saves'))}" data-act="saves-cloud" data-id="${esc(id)}"></button></div>`);
  }
  return rows;
}
// Asks once what the Updates tab shows for a game. update_info works it out from the release list
// on disk, so an answer that comes back after a newer list came in (S.updInfo is a new object by
// then) is from the old list and is dropped; the tab asks again.
function askUpdInfo(id) {
  S.updInfo = S.updInfo || {};
  const asked = S.updInfo;
  asked[id] = null;
  invoke('update_info', { id }).then((v) => {
    if (asked !== S.updInfo) return;
    asked[id] = v;
    if (S.view === 'game' && S.arg === id && S.tab === 'updates') showTab('updates');
  }).catch(() => { asked[id] = false; });
}
// What each release in the Updates tab offers, by the same rule as the Library's badge and
// Settings > Check (update_info): the update on offer, releases the store is still checking,
// and releases with no build for this system. Any other release says which way it goes from the
// installed one: the list is newest first, so a release above it is an update, below a downgrade.
function relState(id, inst, list, x) {
  if (!inst) return '';
  if (inst.tag === x.tag_name) return (inst.local ? '' : scanPill(haveFile(inst))) + `<span class="ai-tag inst">${esc(t('Installed'))}</span>`;
  const info = (S.updInfo || {})[id];
  if (info === undefined) askUpdInfo(id);
  if (info && Array.isArray(info.builds) && !info.builds.includes(x.tag_name)) return `<span class="pre">${esc(t('No build for your system'))}</span>`;
  const pill = scanPill(nextFile(id, x.tag_name));
  if (S.jobs[id] || S.running.has(id)) return pill;
  const btn = (label, main) => `${pill}<button type="button" class="btn sm${main ? ' main' : ''}" data-act="version" data-id="${esc(id)}" data-tag="${esc(x.tag_name)}">${esc(label)}</button>`;
  // The update the page's own Update button installs: the tab takes the player to that button, so
  // an update always starts one way (asked about a crashing release, waiting for another build).
  const pageUpdate = info && info.offered === x.tag_name && (S.updates || {})[id] === x.tag_name;
  if (pageUpdate) return `${pill}<button type="button" class="btn sm main" data-act="to-update" data-id="${esc(id)}">${esc(t('Update'))}</button>`;
  if (info && info.offered === x.tag_name) return btn(t('Update'), true);
  const ci = info && info.checked ? list.findIndex((y) => y.tag_name.replace(/^v/i, '').toLowerCase() === info.checked.replace(/^v/i, '').toLowerCase()) : -1;
  const li = list.indexOf(x);
  if (ci > 0 && li < ci) return `<span class="pre">${esc(t('Still being checked'))}</span>${btn(t('Install Anyway'))}`;
  const ii = list.findIndex((y) => relKey(y.tag_name) === relKey(inst.tag));
  // The installed version isn't in the list (a local build, or a release since taken down).
  if (ii < 0) return btn(t('Install this one'));
  return btn(li < ii ? t('Update') : t('Downgrade'));
}
// The release the game page's Latest version names (the store's version), so the pill and that
// line agree; when no tag matches it, the newest release that isn't a pre-release, as GitHub does.
// A version the player picked: updates wait. Its button goes to the version the store let out
// (`store`, by name), or the newest with a build for what's installed (newestForBuild), so when
// that's older than theirs (a nightly past the last release) it says it goes back, not to the
// newest (#393).
function pinnedCard(id, inst, list, store) {
  const latest = newestForBuild(id, inst, list, store);
  // Already on the newest release with a build for what's installed: nowhere newer to go.
  if (latest && relKey(latest) === relKey(inst.tag)) return '';
  const at = (tag) => list.findIndex((x) => relKey(x.tag_name) === relKey(tag));
  const back = !!latest && at(inst.tag) >= 0 && at(inst.tag) < at(latest);
  const label = back ? tf('Go Back to {version}', { version: latest }) : t('Go to the newest');
  const go = latest ? `data-act="version" data-tag="${esc(latest)}"` : 'data-act="install"';
  const head = `<div class="k"><b>${esc(tf('You\'re on {tag}, picked by you', { tag: inst.tag }))}</b><span>${esc(t('Updates wait until you go back to the newest version.'))}</span></div>`;
  return `<div class="card pinned"><div class="set-row">${head}<button type="button" class="btn main" ${go} data-id="${esc(id)}">${esc(label)}</button></div></div>`;
}
// Where Go to the newest goes for the build that's installed: the version the store let out. When
// update_info says that one has no build for it (`no_build`: a Linux build, when the store's
// version is Windows only), nowhere: the version installed. For a game the store names no release
// for, the newest release that has a build, pre-releases only for a game on one, as an install with
// no version named picks. Until update_info answers, the store's version as before.
function newestForBuild(id, inst, list, store) {
  const info = (S.updInfo || {})[id];
  if (info && info.checked) return info.no_build ? inst.tag : store;
  const builds = info && Array.isArray(info.builds) ? info.builds : null;
  if (!store || !builds || builds.includes(store)) return store;
  const onPre = list.some((x) => x.prerelease && relKey(x.tag_name) === relKey(inst.tag));
  const fits = list.find((x) => !x.draft && (!x.prerelease || onPre) && builds.includes(x.tag_name));
  return fits ? fits.tag_name : store;
}
// The release the store checked for this system's build, as the backend reads it (catalog_tag_for,
// offered_update in lib.rs): a Linux or Mac build can come from a release of its own (linux_tag,
// macos_tag), else the list's tag. A game installed as a Windows build through Proton (`lib`, its
// library entry) takes the Windows one.
function storeTag(a, lib) {
  if (!a) return '';
  const os = lib && viaPx(lib) ? 'windows' : S.os;
  const own = os === 'linux' ? a.linux_tag : os === 'macos' ? a.macos_tag : '';
  return String(own || '').trim() || String(a.tag || '').trim();
}
// How the store's release reads: the list's version ("1.0.2") for the list's own release; a Linux or
// Mac release of its own by its tag ("v0.5.0-ports-preview.3"), which the list gives no version for.
function storeVersion(a, lib) {
  if (!a) return '';
  const tag = storeTag(a, lib);
  return tag && relKey(tag) !== relKey(a.tag) ? tag : String(a.version || tag || '');
}
function latestRel(a, list, inst) {
  const want = relKey(storeTag(a, inst) || a.version);
  const named = want ? list.find((x) => relKey(x.tag_name) === want) : null;
  if (named) return named.tag_name;
  // The store let one out and it's gone: no other release is the latest in its place.
  if (storeTag(a, inst)) return '';
  const stable = list.find((x) => !x.draft && !x.prerelease);
  return stable ? stable.tag_name : '';
}
// A game's pick of what its Versions list shows: Stable Only, or both channels. A window-only
// pref, so it lives in the ui bag with the others, kept per game.
function stableOnly(id) {
  return !!((S.settings.ui || {}).stable_only || {})[id];
}
// Turning the chips writes the pick: absent means both channels, so unticking takes the key out.
async function setStableOnly(id, on) {
  const next = Object.assign({}, (S.settings.ui || {}).stable_only || {});
  on ? next[id] = true : delete next[id];
  return saveUi({ stable_only: next }, true);
}
// The chips are worth showing only when there is a pick to make: the list needs both nightlies to
// hide and a real release to keep. A list without nightlies — most recomps — never sees them.
function relChipsNeeded(list) {
  const rels = (list || []).filter((x) => !x.draft);
  return rels.some((x) => x.prerelease) && rels.some((x) => !x.prerelease);
}
// The pick the list uses: a saved Stable Only counts only while the chips show, or a list that
// came in with nothing to hide (all nightlies) would draw empty, with no chip to undo it.
function relPickOn(id, list) {
  return stableOnly(id) && relChipsNeeded(list);
}
// The two chips on top of the release drawers, the same pair as the reviews filter, so a player
// who has used one knows the other at once.
function relChips(id, list, on) {
  if (!relChipsNeeded(list)) return '';
  const chip = (v, label) => `<button type="button" class="chip${on === v ? ' on' : ''}" data-act="rel-channel" data-id="${esc(id)}" data-on="${v ? '1' : ''}">${esc(t(label))}</button>`;
  return `<div class="rep-filter" role="group" aria-label="${esc(t('Releases'))}">${chip(false, 'All Versions')}${chip(true, 'Stable Only')}</div>`;
}
// The releases a Versions list shows: the newest `max` (never drafts), and after them, where their
// dates put them, the newest stable release and the one installed (`have`, its tag) when those are
// older. A project with many nightlies (Longshot puts out several a day) pushed its last stable
// release out of the newest few, and players had no way back to it. Stable Only keeps the list to
// real releases; the one installed shows even then, or a player on a nightly loses the row that
// says which one they have.
function shownRels(list, max, have, onlyStable) {
  const all = (list || []).filter((x) => !x.draft);
  const rels = onlyStable ? all.filter((x) => !x.prerelease) : all;
  const out = rels.slice(0, max);
  const add = (x) => { if (x && !out.includes(x)) out.push(x); };
  add(rels.find((x) => !x.prerelease));
  if (have) add(all.find((x) => relKey(x.tag_name) === relKey(have)));
  return out.sort((x, y) => all.indexOf(x) - all.indexOf(y));
}
// One release in the Updates tab as a drawer. Only the newest starts open, so its notes are right
// there and older ones don't push them down; what the player opens or closes stays that way
// through redraws (S.relOpen). The release tagged `latest` (latestRel) gets the Latest version pill.
function relDrawer(id, inst, list, x, n, latest) {
  S.relOpen = S.relOpen || {};
  const key = `${id}@${x.tag_name}`;
  const open = key in S.relOpen ? S.relOpen[key] : n === 0;
  const pre = x.prerelease ? `<span class="pre">${esc(t('Pre-release'))}</span>` : '';
  const newest = x.tag_name === latest ? `<span class="ai-tag latest">${esc(t('Latest version'))}</span>` : '';
  const notes = x.body ? md(x.body) : `<p class="muted">${esc(t('No notes for this one.'))}</p>`;
  const title = x.name || x.tag_name;
  const name = `<span class="rel-name">${newest}<span class="rel-line"><h3 title="${esc(title)}">${esc(title)}</h3>${pre}</span></span>`;
  const head = `<button type="button" class="rel-t" data-act="rel" aria-expanded="${open}">${name}<span class="when">${esc(date(x.published_at))}</span></button>`;
  const chev = `<button type="button" class="rel-chev" data-act="rel" tabindex="-1" aria-hidden="true">${CHEV_D}</button>`;
  return `<div class="rel${open ? ' open' : ''}" data-key="${esc(key)}"><div class="rel-h">${head}<span class="rel-act">${relState(id, inst, list, x)}</span>${chev}</div>
    <div class="rel-body"${open ? '' : ' inert'}><div class="rel-in"><div class="md">${notes}</div></div></div></div>`;
}
// The Updates tab's Update: the page's own Update button, scrolled to, lit for a moment and focused,
// so Enter or a click there starts it. While that button is away, the one in its place says why: Resume
// for a paused download, or the setup that's running.
function toPageUpdate() {
  const button = $('.gp-acts [data-act="install"]') || $('.gp-acts button');
  if (!button) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  button.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
  button.classList.remove('upd-flash'); void button.offsetWidth; button.classList.add('upd-flash');
  // With a controller, its selection moves there too, so the next A press starts the update.
  if (document.body.classList.contains('pad-nav')) padFocus(button);
  else button.focus({ preventScroll: true });
}
// Opening or closing a drawer only flips its class, so the slide plays and the page stays put.
function toggleRel(el) {
  const row = el.closest('.rel');
  if (!row) return;
  const open = !row.classList.contains('open');
  S.relOpen = S.relOpen || {};
  S.relOpen[row.dataset.key] = open;
  row.classList.toggle('open', open);
  row.querySelector('.rel-t').setAttribute('aria-expanded', String(open));
  row.querySelector('.rel-body').inert = !open;
}
// The player picked a tab of the game's page. Mods asks again a store that didn't answer the last time.
function openTab(k) {
  if (k === 'mods') modsOpened(S.arg);
  return showTab(k);
}
// Switching tabs redraws only the part below them: the banner and cover stay where they are.
function showTab(k) {
  const id = S.arg, a = byId(id) || (S.library[id] && libApp(S.library[id]));
  S.tab = k;
  const body = $('#g-body');
  if (!a || !body) return render(true);
  $$('.tabs-in button').forEach((b) => { const on = b.dataset.tab === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  moveTabPill();
  body.classList.remove('still');
  const next = document.createElement('template');
  next.innerHTML = gameBody(a);
  const rail = body.lastElementChild, to = next.content.lastElementChild;
  // The column beside the tabs stays where it is and changes in place: only the tab's own part
  // comes in fresh. Drawn again, the whole column slid in on every tab.
  if (rail && to && body.children.length > 1 && next.content.children.length > 1 && rail.classList.contains('stack') && to.classList.contains('stack')) {
    to.remove();
    morphNode(rail, to);
    while (body.firstChild !== rail) body.removeChild(body.firstChild);
    body.insertBefore(next.content, rail);
  } else {
    body.replaceChildren(next.content);
  }
  fitTitles(body);
  paintLooks();
}
function moveTabPill() {
  const pill = $('.tab-pill'), on = $('.tabs-in button.on');
  if (!pill || !on) return;
  pill.style.width = on.offsetWidth + 'px';
  pill.style.transform = `translateX(${on.offsetLeft - 4}px)`;
}

// ---------- setting a recomp up: the player's copy and the game's own settings ----------
// The only place the window reads Easy Setup's status (game_setup). One read at a time for each
// game: a second caller waits for the read under way, so whoever waits finds the answer in. A read
// that fails leaves null, and its error in SETUP_ERRORS for a caller that shows it.
const SETUP_READS = {}, SETUP_READ_NO = {}, SETUP_ERRORS = {};
function loadSetup(id) {
  if (S.setup[id] !== 'loading' || !SETUP_READS[id]) SETUP_READS[id] = readSetup(id);
  return SETUP_READS[id];
}
// The status of a game whose page is up, read again: the page keeps what it shows until it's in.
function rereadSetup(id) {
  if (!S.setup[id] || S.setup[id] === 'loading') return loadSetup(id);
  SETUP_READS[id] = readSetup(id, true);
  return SETUP_READS[id];
}
// A setup open on the desktop or in Big Picture, which nothing opened by itself should replace.
const setupOpen = () => !!(SU.el || (window.tvSetupBusy && window.tvSetupBusy()));
// Its status is out of date (its copy changed, or the player changed it): a read still under way
// doesn't count anymore, and the next look reads it again.
function forgetSetup(id) {
  delete S.setup[id];
  delete SETUP_READS[id];
  SETUP_READ_NO[id] = (SETUP_READ_NO[id] || 0) + 1;
}
async function readSetup(id, quiet) {
  const n = (SETUP_READ_NO[id] || 0) + 1;
  SETUP_READ_NO[id] = n;
  if (!quiet) S.setup[id] = 'loading';
  let found = null, error = null;
  try { found = await invoke('game_setup', { id }); } catch (e) { error = e; }
  // A newer read started, or the copy changed meanwhile: whoever waits gets the newer answer.
  if (SETUP_READ_NO[id] !== n) return SETUP_READS[id] || loadSetup(id);
  S.setup[id] = found;
  if (error) SETUP_ERRORS[id] = error;
  else delete SETUP_ERRORS[id];
  if (S.view === 'game' && S.arg === id) refreshGame();
  if (window.tvRefresh) window.tvRefresh();
}
// A game page's data changed: redraw its tabs and body, not its banner.
function refreshGame() {
  if (S.view !== 'game' || !$('#g-body') || ($('.gp') && $('.gp').dataset.gp !== S.arg)) return render(true);
  const id = S.arg, a = byId(id) || (S.library[id] && libApp(S.library[id]));
  if (!a) { $('.gp').dataset.gp = ''; return render(true); }
  // Just installed (or its setup forgotten after an update): its Easy Setup state is read again,
  // or the page shows Play and "Not found" for a game that isn't set up yet.
  if (S.library[id] && S.setup[id] === undefined) loadSetup(id);
  // Its answer was let go (a new games list came in): asked again, or its Mods tab stays hidden.
  if (S.mods[id] === undefined) loadMods(id);
  const tabs = gameTabs(a);
  const have = $$('.tabs-in button').map((b) => b.dataset.tab + (b.querySelector('.tab-beta') ? '+' : '')).join();
  if (have !== tabs.map(([k, , x]) => k + (x ? '+' : '')).join()) {
    $('.tabs-in').innerHTML = `<span class="tab-pill" aria-hidden="true"></span>${tabs.map(([k, n, x]) => `<button type="button" role="tab" class="${S.tab === k ? 'on' : ''}" aria-selected="${S.tab === k}" data-act="tab" data-tab="${k}">${esc(n)}${x || ''}</button>`).join('')}`;
  }
  $$('.tabs-in button').forEach((b) => { const on = b.dataset.tab === S.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  const acts = $(`.gp-acts`);
  if (acts) morph(acts, actions(a, 'big', { want: true }));
  // A Coming Soon game, saved or not: the line under Save says what it does.
  const sn = a.soon ? $('.gp-soon-note') : null;
  if (sn) sn.textContent = soonNoteText(a);
  const title = $('.gp-title');
  if (title) morph(title, gameTitle(a, id));
  // The cloud save badge: the game started or closed, or its saves changed.
  if (window.paintSaveBadges) window.paintSaveBadges();
  const main = $('#main'), top = main.scrollTop;
  const body = $('#g-body');
  body.classList.add('still');
  morph(body, gameBody(a));
  main.scrollTop = top;
  reviveSoon($('.gp') || main);
  moveTabPill();
  paintLooks();
  fitTitles(body);
  layoutShelves(body);
  shineSupport();
}
// Ask for the player's copy: a disc image, or a folder.
// What the file picker shows for a game's copy: every format its console's games come in, so
// nothing the player has is hidden behind a filter (N64 ROMs in any byte order, every disc format).
const ROM_EXTS = { n64: ['z64', 'n64', 'v64', 'zip', '7z'], disc: ['iso', 'xiso', 'img', 'bin', 'cue', 'chd', 'cso', 'ciso', 'rvz', 'wbfs', 'gcm', 'nkit', 'pbp', '7z', 'zip'] };
// Each console's files, for the picker (the catalog's console ids, a few spellings each).
const SYSTEM_EXTS = [
  [/^(nes|famicom)$/, ['nes', 'fds', 'unf', 'unif', 'zip', '7z', 'rar']],
  [/^(snes|sfc|superfamicom)$/, ['sfc', 'smc', 'zip', '7z', 'rar']],
  [/^(gb|gbc|gameboy|gameboycolor)$/, ['gbc', 'gb', 'zip', '7z', 'rar']],
  [/^(gba|gameboyadvance)$/, ['gba', 'zip', '7z', 'rar']],
  [/^(ds|nds)$/, ['nds', 'zip', '7z', 'rar']],
  [/^(3ds|n3ds)$/, ['3ds', 'cci', 'cia', 'cxi', 'app', 'zip', '7z', 'rar']],
  [/^(vb|virtualboy)$/, ['vb', 'vboy', 'zip', '7z', 'rar']],
  [/^(switch|switch2|nx|nx2)$/, ['xci', 'nsp', 'xcz', 'nsz', 'nup', 'nca']],
  [/^(genesis|md|megadrive|gen)$/, ['md', 'gen', 'smd', 'bin', 'zip', '7z', 'rar']],
  [/^(32x|sega32x)$/, ['32x', 'bin', 'zip', '7z', 'rar']],
  [/^(gg|gamegear)$/, ['gg', 'zip', '7z', 'rar']],
  [/^(sms|mastersystem)$/, ['sms', 'zip', '7z', 'rar']],
  [/^(arcade|mame|fbneo)$/, ['zip', '7z', 'chd']],
  [/^(cdi|cd-i|philipscdi)$/, ['chd', 'cue', 'bin', 'iso']],
  [/^(amiga|amigacd32|cd32)$/, ['adf', 'hdf', 'ipf', 'lha', 'dms', 'zip', '7z', 'rar']],
];
const extsFor = (origin) => { const o = String(origin || '').toLowerCase().replace(/[\s_.]/g, ''); const m = SYSTEM_EXTS.find(([re]) => re.test(o)); return m ? m[1] : null; };
// What the player's copy of a game can be, to show before they pick it: the file types the
// project's own file names for it (an Android game's .apk), else a cartridge console's own files
// (.nes, .sfc…), an N64 ROM in any byte order, or a disc image (.iso, plus the kinds its setup
// names, like .rvz), and a copied folder where it takes one.
const DISC_SHOWN = ['iso', 'xiso', 'gcm', 'rvz', 'wbfs', 'wia', 'gcz', 'nkit', 'chd', 'cso', 'ciso', 'img', 'bin', 'cue', 'pbp'];
function copyFormats(id) {
  const a = byId(id) || { id };
  const su = S.setup[id] && S.setup[id] !== 'loading' ? S.setup[id] : {};
  const folder = su.kind === 'folder' || su.kind === 'iso_or_folder';
  // Named by the project: those and only those. Its picker offers them too, with the archives and
  // compressed images setup makes one of them out of (copyPickOpts).
  const declared = inputCopyExts(id);
  if (declared.length) return { type: declared.every((e) => DISC_SHOWN.includes(e)) ? 'disc' : 'file', exts: declared, folder };
  const own = extsFor(a.origin);
  if (own) return { type: 'file', exts: own, folder: false, console: originName(a.origin) };
  const what = String(su.needs || '');
  if (/\bN64\b|\.z64|\.n64|\.v64|\bROM\b/i.test(what) && !/\bdisc\b|\.iso/i.test(what)) return { type: 'rom', exts: ['z64', 'n64', 'v64', 'zip', '7z'], folder: false };
  if (su.kind === 'folder') return { type: 'folder', exts: [], folder: true };
  if (/\bdisc\b|\.iso\b|\biso\b|\bxex\b/i.test(what) || su.kind === 'iso' || folder) {
    const named = [...what.matchAll(/\.([a-z0-9]{2,5})\b/gi)].map((m) => m[1].toLowerCase()).filter((e) => DISC_SHOWN.includes(e));
    return { type: 'disc', exts: [...new Set(['iso', ...named])], folder };
  }
  return { type: 'any', exts: [], folder };
}
// Those, as small tags (".z64 .n64 .v64"), the same in every language.
const fmtTags = (exts) => exts.map((e) => `<span class="fmt">.${esc(e)}</span>`).join('');
// The line under the drop area, for that kind of copy.
const copyDrop = (f) => (f.type === 'rom' ? t('Drop your ROM here') : f.type === 'disc' ? t('Drop your disc image here') : t('Drop your game file here'));
// The file types the game's own named inputs give for its copy: a required input of role game or
// disc that isn't a shared key nor a file the launcher fetches, the same rule as Launcher Support
// and the site. From its setup once installed, else from the catalog's copy of its
// recomplauncher.json. [] when none says, or when one of them takes any file.
function inputCopyExts(id) {
  const su = S.setup[id] && S.setup[id] !== 'loading' ? S.setup[id] : null;
  const a = byId(id) || {};
  const clean = (list) => [...new Set(list.map((e) => String(e).toLowerCase().replace(/^\./, '')).filter(Boolean))];
  // Installed, the copy is the setup's main input (kind, copy_extensions): a `game` block, which
  // names no types, or the project's first named input of role game, with the types it names. A
  // manifest can have both: then a named input of role game is a second file, with types of its own.
  if (su && su.kind) return clean(su.copy_extensions || []);
  // A `game` block asks for the copy itself, and its types are worked out as before.
  const file = setupFileOf(a) || {};
  if (!su && file.game) return [];
  const isCopy = (r) => ['game', 'disc'].includes(r.role || 'game') && !r.optional && !r.shared && !r.runtime;
  // Installed: only this game's inputs (a recomp of several games leaves the others inactive).
  if (su) {
    const rows = (su.inputs || []).filter((r) => r.active !== false && isCopy(r));
    if (rows.some((r) => r.file && !(r.extensions || []).length)) return [];
    return clean(rows.flatMap((r) => r.extensions || []));
  }
  const formats = (file.inputs || []).filter(isCopy).flatMap((r) => r.formats || []);
  if (formats.some((f) => f.type === 'file' && !(f.extensions || []).length)) return [];
  return clean(formats.flatMap((f) => f.extensions || []));
}
function copyPickOpts(id) {
  const a = byId(id) || { id };
  // The file types the project's own file names for the copy, and what setup makes one of them out
  // of (take_pick in lib.rs): it unpacks an archive, and offers a plain copy of a compressed disc
  // image. It takes no other file, so All files would only lead to a refusal later.
  const declared = inputCopyExts(id);
  if (declared.length) {
    const archives = ['zip', '7z', 'rar'];
    // A game that only takes archives reads them itself: another kind has nothing for it inside.
    const unpacked = declared.every((e) => archives.includes(e)) ? [] : archives;
    // A CD's plain copy is a .cue, any other disc's an .iso (convert.rs).
    const cd = declared.includes('cue') ? ['chd'] : [];
    const madePlain = declared.includes('iso') ? ['rvz', 'wia', 'gcz', 'wbfs', 'chd', 'cso', 'zso'] : cd;
    const extensions = [...new Set([...declared, ...unpacked, ...madePlain])];
    return { title: t('Your copy of the game'), directory: false, multiple: false, filters: [{ name: t('Your copy of the game'), extensions }] };
  }
  // A console with files of its own (cartridge ROMs, Switch games, Amiga disks): those.
  const own = extsFor(a.origin);
  if (own) return { title: t('Your copy of the game'), directory: false, multiple: false, filters: [{ name: tf('{console} files', { console: originName(a.origin) }), extensions: own }, { name: t('All files'), extensions: ['*'] }] };
  const su = S.setup[id] && S.setup[id] !== 'loading' ? S.setup[id] : {};
  const what = String(su.needs || '');
  const n64 = /\bN64\b|\.z64|\.n64|\.v64|\bROM\b/i.test(what) && !/\bdisc\b|\.iso/i.test(what);
  const exts = n64 ? ROM_EXTS.n64 : ROM_EXTS.disc;
  // A file that's neither a ROM nor a disc (a download package with no extension): any file.
  if (!n64 && !/\bdisc\b|\.iso\b|\biso\b/i.test(what)) return { title: t('Your copy of the game'), directory: false, multiple: false, filters: [{ name: t('All files'), extensions: ['*'] }] };
  return { title: n64 ? t('Your ROM of the game') : t('Your disc image of the game'), directory: false, multiple: false,
    filters: [{ name: n64 ? t('N64 ROMs') : t('Disc images'), extensions: exts }, { name: t('All files'), extensions: ['*'] }] };
}
async function pickCopy(id, folder) {
  const su = S.setup[id] || {};
  const p = await pickFile(folder ? { title: t('The game\'s folder'), directory: true } : copyPickOpts(id)).catch(fail);
  if (!p) return false;
  const path = typeof p === 'string' ? p : p.path;
  if (/\.(7z|zip|rar)$/i.test(path)) toast(t('Unpacking your copy…'));
  try { await invoke('set_game_copy', { id, path }); } catch (e) { fail(stepsSaid(String(e && e.message ? e.message : e))); return false; }
  forgetSetup(id);
  await loadSetup(id);
  toast(t('Got it. Press Play.'));
  return true;
}
// The game's update, when it needs one beside the copy and it isn't in yet.
function needsCopySetup(g) {
  // One game of several whose own inputs aren't set up yet (the others still play).
  if (g._sub && g.ready === false) return true;
  // Brought in from a folder where it already plays, or played a while already: its files are there.
  if (playsAlready(g)) return false;
  // Its setup read: not set up yet. Not read yet: nothing picked for it.
  const su = S.setup[g.id];
  if (su && su !== 'loading' && su.status) return S.easy.has(g.id) && !su.status.ready;
  return S.easy.has(g.id) && !Object.keys(g.setup_inputs || {}).length;
}
// ---------- setting a game up with the player's copy ----------
const SU = { id: null, el: null, stage: 'steps', step: '', ev: {}, steps: {}, q: [], at: 0, path: '', extras: false, result: null, err: '' };
const suDrive = createSetupDriveLight();
// Easy Setup's window opened or closed: while it's open the core keeps how the game was set up, and
// puts that back when it closes without a setup that worked (picks made in it, a run that failed).
// (In order: a window that replaces another for the same game opens after that one has closed.)
let setupClosing = Promise.resolve();
const setupOpened = (id) => { if (id) setupClosing = setupClosing.then(() => invoke('setup_begin', { id })).catch(() => {}); };
const setupClosed = (id) => { if (id) setupClosing = setupClosing.then(() => invoke('setup_end', { id })).catch(() => {}); };
// ---------- a game in several editions (games.js): which one the player has ----------
// The game's editions when `id` is a game in several: the recomp that is one, or one of a release's
// games that is. { rid, lead, list }, else null.
function editionsFor(id) {
  const s = subOf(id);
  if (s) return Array.isArray(s.game.editions) ? { rid: s.rid, lead: s.game.lead, list: s.game.editions } : null;
  const list = editionsOf(id, byId(id));
  return list.length ? { rid: id, lead: list[0].id, list } : null;
}
// Easy Setup's first page for a game in several editions, in Easy Setup's window: which one the
// player has, each with its own art, console and name. From Change Edition: which one they play from
// now on, with what switching drops said under them. Picking one keeps it and goes on to its setup.
let ED_WIN = null;
const closeEditionPage = () => { if (ED_WIN) { ED_WIN.remove(); ED_WIN = null; } };
function editionPage(id, ed, changing) {
  closeEditionPage();
  closeSetup(true);
  const a = byId(id) || { id, name: id };
  const cur = changing ? shownEditionId(ed.rid, ed.lead) : '';
  // Each edition's art: the catalog's for it (matched by id), else the game's.
  const artOf = (g) => Object.assign({}, g, ((byId(ed.rid) || {}).games || []).find((x) => x && x.id === g.id) || {});
  const card = (g) => {
    const cover = artOf(g).cover || a.cover, mine = g.id === cur;
    return `<button type="button" class="ed-card${mine ? ' cur' : ''}" data-ed="${esc(g.id)}"${mine ? ' aria-current="true"' : ''}>${cover ? `<img src="${esc(media(thumbOf(cover, 240)))}" alt="">` : ''}<span><b>${esc(originName(g.console || g.origin) || g.name)}</b><small>${esc(g.name)}</small>${mine ? `<em>${esc(t('Your edition'))}</em>` : ''}</span></button>`;
  };
  const warn = changing ? editionWarn(id, ed) : '';
  const note = warn
    ? `<p class="ed-warn">${esc(warn)}</p>`
    : `<p class="muted ed-note">${esc(t('Have more than one? Pick one. You can change it later from the game\'s "…" menu.'))}</p>`;
  const cov = a.cover ? media(thumbOf(a.cover, 160)) : '';
  const s = document.createElement('div');
  s.className = 'scrim';
  s.innerHTML = `<div class="modal su ed-modal" role="dialog" aria-modal="true" aria-label="${esc(t('Set up a game'))}">${cov ? `<div class="su-glow" style="background-image:url('${cssUrl(cov)}')"></div>` : ''}<button type="button" class="su-x" data-ed-x aria-label="${esc(t('Close'))}">${XMARK}</button>
    <div class="su-in"><div class="su-stage"><div class="su-media">${gameMediaHtml(a, '')}</div></div><div class="su-r"><span class="kick">${esc(t('Easy Setup'))} · ${esc(a.name)}</span><h2>${esc(changing ? t('Change Your Edition') : t('Which Edition Do You Have?'))}</h2>
    <p>${esc(t('Pick the edition you own: Easy Setup asks for its file next.'))}</p><div class="ed-cards">${ed.list.map(card).join('')}</div>${note}</div></div></div>`;
  s.addEventListener('click', (e) => {
    if (e.target === s || e.target.closest('[data-ed-x]')) return closeEditionPage();
    const b = e.target.closest('[data-ed]');
    if (!b) return;
    if (b.dataset.ed === cur) return closeEditionPage();
    pickEdition(id, ed, b.dataset.ed);
  });
  s.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeEditionPage(); } });
  document.body.append(s);
  ED_WIN = s;
  const f = $('.ed-card:not(.cur)', s);
  if (f) f.focus({ preventScroll: true });
}
// The edition picked: the core keeps it (and drops the other's setup), the game wears it, and its
// Easy Setup goes on. A game of several's page is that edition's from now on.
// Big Picture's sheet does the same with keepEdition: it gives the id to set up next, or '' when the
// core said no (and the player was told why).
async function keepEdition(id, ed, gid) {
  const full = ed.rid + GAME_SEP + gid;
  try { await invoke('edition_pick', { id: full }); } catch (e) { toast(t(String((e && e.message) || e))); return ''; }
  forgetSetup(id);
  forgetSetup(full);
  await loadGameSets();
  S.gameSetsV = (S.gameSetsV || 0) + 1;
  if (subOf(id)) return full;
  // A recomp that is only this game keeps its id, so what was read for the edition before goes:
  // its saves were still listed, beside buttons that act on this one's.
  savesChanged(id);
  delete S.saveNext[id];
  loadSaveStatus(id);
  if (window.achAgain) window.achAgain(id);
  return id;
}
// What switching away from the edition played drops (once the new one is set up), said before the player picks.
function editionWarn(id, ed) {
  const cur = shownEditionId(ed.rid, ed.lead), was = ed.list.find((g) => g.id === cur), a = byId(id) || { name: id };
  return was ? tf('Once the new edition is set up, your {console} edition of {name} is removed, and going back means setting the {console} one up again. Your saves and play time stay.', { console: originName(was.console || was.origin) || was.name, name: a.name }) : '';
}
async function pickEdition(id, ed, gid) {
  const next = await keepEdition(id, ed, gid);
  if (!next) return;
  closeEditionPage();
  if (next !== id && S.view === 'game' && S.arg === id) S.arg = next;
  render();
  setupModal(next);
}
async function setupModal(id) {
  id = setupRunOf(id);
  if (document.body.classList.contains('tv-on') && window.tvSetup) { S.setupNote = null; return window.tvSetup(id); }
  if (SU.el && SU.id === id) {
    const f = $('.pick, .found .btn, .su-x', SU.el);
    if (f) f.focus();
    return;
  }
  if (SU.el && SU.stage === 'run' && SU.id !== id) return toast(t('Finish the setup that\'s running first.'));
  const activeJob = S.setupJobs && (S.setupJobs[id] || S.setupJobs[parentId(id)]);
  if (activeJob) {
    closeSetup(true);
    Object.assign(SU, {
      id,
      upd: false,
      stage: 'run',
      // The copy it runs with, for Try Again: not what the last window had, maybe another game's.
      named: { at: 0, copy: activeJob.copy || '' },
      step: activeJob.step || 'read',
      steps: jobSteps(activeJob),
      ev: activeJob,
      q: [],
      at: Date.now(),
      path: activeJob.copy || '',
      kept: stepsFromKept(id, activeJob.copy),
      extras: !!activeJob.extras,
      result: null,
      err: '',
      note: '',
    });
    const s = document.createElement('div');
    s.className = 'scrim';
    s.innerHTML = `<div class="modal su" role="dialog" aria-modal="true" aria-label="${esc(t('Set up a game'))}"></div>`;
    document.body.append(s);
    SU.el = s;
    setupOpened(id);
    s.addEventListener('click', (e) => {
      if (e.target === s) return suDismiss();
      const b = e.target.closest('[data-su]');
      if (b) suAct(b);
    });
    s.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); suDismiss(); }
    });
    suDraw();
    return;
  }
  // A game in several editions: which one the player has comes first.
  const ed = editionsFor(id);
  if (ed && !shownEditionId(ed.rid, ed.lead)) return editionPage(id, ed, false);
  closeEditionPage();
  if (S.setup[id] === undefined || S.setup[id] === 'loading') await loadSetup(id);
  const su = S.setup[id];
  if (!su || !su.needs) return toast(t('This game asks for your copy itself the first time it starts.'));
  closeSetup(true);
  // Every game's files, whatever its profile asks for, are chosen in the same steps (setup-steps.js).
  // A note (a build that went missing) shows as the window's error line.
  const note = S.setupNote && S.setupNote.id === id ? S.setupNote.text : '';
  Object.assign(SU, { id, stage: 'steps', named: { at: 0, error: note }, step: '', ev: {}, steps: {}, q: [], at: 0, path: '', extras: false, result: null, err: '', uerr: '', note: '', upd: false });
  S.setupNote = null;
  const s = document.createElement('div');
  s.className = 'scrim';
  s.innerHTML = `<div class="modal su" role="dialog" aria-modal="true" aria-label="${esc(t('Set up a game'))}"></div>`;
  document.body.append(s);
  SU.el = s;
  setupOpened(id);
  s.addEventListener('click', (e) => {
    if (e.target === s) return suDismiss();
    const b = e.target.closest('[data-su]');
    if (b) return suAct(b);
    const step = e.target.closest('[data-ss]');
    if (step) ssAct(step);
  });
  s.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); suDismiss(); }
  });
  suDraw();
}
// Easy Setup's steps (setup-steps.js) in the setup window. Redrawn whole on each change; the
// focused control and the list's scroll are put back, so keys and the mouse carry on where they were.
function ssDraw() {
  if (!SU.el || SU.stage !== 'steps') return;
  const id = SU.id, box = $('.modal', SU.el);
  const a = byId(id) || { name: (S.library[id] || {}).name || id };
  const su = S.setup[id] || {};
  const was = document.activeElement && SU.el.contains(document.activeElement) ? ssFocusKey(document.activeElement) : '';
  const scroll = $('.ss-scroll', box)?.scrollTop || 0;
  // The glow is the cover blurred 80 px: its smallest copy looks the same, and it's the copy the game
  // page's own glow already shows.
  const cov = a.cover ? media(thumbOf(a.cover, 160)) : '';
  box.dataset.stage = 'steps';
  box.dataset.step = '';
  box.classList.add('ss-modal');
  box.innerHTML = `${cov ? `<div class="su-glow" style="background-image:url('${cssUrl(cov)}')"></div>` : ''}<button type="button" class="su-x" data-su="close" aria-label="${esc(t('Close'))}">${XMARK}</button>${stepsShell(id, su, SU.named, a, false)}`;
  const list = $('.ss-scroll', box);
  if (list) list.scrollTop = scroll;
  const f = (was && $(was, box)) || $('.ss-foot .btn.main:not([disabled])', box) || $('.su-r button:not([disabled])', box) || $('.su-x', box);
  if (f) f.focus({ preventScroll: true });
  runtimeFetch(id, SU.named, () => { if (SU.stage === 'steps' && SU.id === id) ssDraw(); });
  stepsCopySync(id, SU.named, () => { if (SU.stage === 'steps' && SU.id === id) ssDraw(); });
}
// A control's selector, to find it again after a redraw.
function ssFocusKey(el) {
  if (el.dataset.ss) return `[data-ss="${el.dataset.ss}"]${el.dataset.input ? `[data-input="${CSS.escape(el.dataset.input)}"]` : ''}`;
  if (el.dataset.popt) return `[data-popt="${CSS.escape(el.dataset.popt)}"]`;
  return '';
}
async function ssAct(b) {
  if (b.disabled) return;
  const id = SU.id, ns = SU.named;
  const pending = stepsAction(id, b.dataset.ss, b.dataset.input, ns);
  ssDraw();
  const r = await pending;
  if (!SU.el || SU.id !== id || SU.stage !== 'steps') return;
  if (r === 'ready') { SU.stage = 'ready'; SU.result = { text: t('Your previous setup') }; return suDraw(); }
  if (r === 'skip') { await closeSetup(true); return skipEasyHere(id); }
  if (r !== 'run') return ssDraw();
  const go = await stepsRun(id, ns, SU.optsSaving);
  // Closed meanwhile, also when it's open again for the same game: that press isn't this window's.
  if (!SU.el || SU.named !== ns || SU.stage !== 'steps') return;
  if (!go) return ssDraw();
  if (go.ready) { SU.stage = 'ready'; SU.result = { text: go.ready }; return suDraw(); }
  if (go.kept) return suBegin('', true);
  if (go.copy) return suBegin(go.copy);
  Object.assign(SU, { stage: 'run', step: 'read', steps: {}, q: [], at: Date.now(), path: '', kept: false });
  suDraw();
  try { await invoke('setup_inputs_run', { id }); } catch (e) { if (SU.el && SU.id === id) { setupFailed(SU, e); suDraw(); } }
}
async function closeSetup(quiet) {
  if (!SU.el) { suDrive.stop(); suTickStop(); return; }
  // The X while it runs (Easy Setup's or the update window's): only a question, cancel it or not.
  // Keeping it going out of sight is the minimize button's job (suBackground).
  if (SU.stage === 'run' && SU.id && !quiet) {
    const id = SU.id;
    const a = byId(id) || { name: (S.library[id] || {}).name || id };
    const pick = await ask(
      tf('Cancel setup for {name}?', { name: a.name }),
      `<p>${esc(t('Everything done so far is lost. To keep it going while you use the launcher, minimize it instead.'))}</p>`,
      [
        { label: t('No'), v: 'no', focus: true },
        { label: t('Yes'), v: 'yes', bad: true }
      ]
    );
    // The run may have ended, or the window gone, while the question was up: nothing left to cancel.
    if (pick !== 'yes' || !SU.el || SU.id !== id || SU.stage !== 'run') return;
    suDrive.stop(); suTickStop();
    cancelSetup(id);
    setupClosed(id);
    SU.el.remove(); SU.el = null; SU.upd = false;
    forgetSetup(id);
    loadSetup(id);
    render(true);
    if (S.view === 'game') refreshGame();
    toast(tf('Setup for {name} was cancelled.', { name: a.name }));
    return;
  }
  suDrive.stop(); suTickStop();
  // A plain copy ends with its window, also while it's still working out where it goes (setupConvert).
  if (SU.stage === 'convert') invoke('convert_cancel').catch(() => {});
  SU.job = null;
  const closingId = SU.id;
  const closingStage = SU.stage;
  SU.el.remove();
  SU.el = null;
  setupClosed(closingId);
  const upd = SU.upd;
  SU.upd = false;
  // The update window closed while another file was chosen: that pick is dropped (setup_end), so the
  // setup is read again after it, and the next Play has the window as it was.
  if (!quiet && upd && closingStage === 'steps') setupClosing.then(() => { forgetSetup(closingId); loadSetup(closingId); });
  if (!quiet && closingStage !== 'steps' && closingId) { forgetSetup(closingId); loadSetup(closingId); }
}
// A click beside the window or Escape: while it runs it's minimized (the setup goes on), else closed.
function suDismiss() {
  if (!SU.el) return;
  if (SU.stage === 'run') return suBackground();
  return closeSetup();
}
// Minimized (its button beside the X, a click beside it, Escape): the window
// goes, the setup goes on. The update window's build says it keeps building; Easy Setup's, that it
// continues.
function suBackground() {
  suDrive.stop(); suTickStop();
  if (!SU.el) return;
  const id = SU.id, a = byId(id) || { name: (S.library[id] || {}).name || id };
  const upd = SU.upd;
  setupClosed(id);
  suFly(SU.el);
  SU.el = null; SU.upd = false;
  render(true);
  if (S.view === 'game') refreshGame();
  if (upd) return toast(tf('{name} keeps building in the background.', { name: a.name }));
  toast(tf('Setup for {name} will continue in the background.', { name: a.name }));
}
// The minimized window shrinks into Downloads, where the build goes on: the island when it shows,
// else the sidebar's Downloads. SU.el is already let go of, so the window behind takes clicks at once.
function suFly(scrim) {
  const box = scrim.querySelector ? scrim.querySelector('.modal') : null;
  if (!box || !box.animate) return scrim.remove();
  const calm = document.body.classList.contains('still') || document.body.classList.contains('lighter');
  if (calm) return scrim.remove();
  // From now on it's no open dialog: nothing that looks for the top .scrim (keys, the pad) finds it,
  // and neither clicks nor focus land in it.
  scrim.classList.replace('scrim', 'su-flying');
  scrim.inert = true;
  const spots = [document.getElementById('isl'), document.querySelector('.nav[data-go="downloads"]')];
  const to = spots.find((el) => el && !el.hidden && el.offsetParent !== null);
  const from = box.getBoundingClientRect();
  // Nowhere to go (Downloads hidden): it drops out of sight below.
  const end = to ? to.getBoundingClientRect() : { left: from.left + from.width / 2, top: innerHeight, width: 0, height: 0 };
  const dx = end.left + end.width / 2 - (from.left + from.width / 2);
  const dy = end.top + end.height / 2 - (from.top + from.height / 2);
  const shrink = [{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(.05)`, opacity: 0 }];
  box.animate(shrink, { duration: 420, easing: 'cubic-bezier(.55,0,.8,.2)', fill: 'forwards' });
  const fade = scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'ease-out', fill: 'forwards' });
  fade.finished.then(() => scrim.remove(), () => scrim.remove());
  // Downloads gives a small bump as the window lands in it.
  if (to) to.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 300, delay: 360, easing: 'ease-out' });
}
async function suAct(b) {
  const id = SU.id, su = S.setup[id] || {};
  switch (b.dataset.su) {
    case 'close': return closeSetup();
    case 'min': return suBackground();
    // A failed setup step's Copy and Open Full Log.
    case 'fail-copy': return setupFailAct('copy', SU.id, SU.err);
    case 'fail-open': return setupFailAct('open', SU.id, SU.err);
    // Back to the steps, with the copy that didn't work taken out of its box.
    case 'again': SU.stage = 'steps'; SU.err = ''; SU.named = Object.assign({}, SU.named, { copy: '', busy: false }); return suDraw();
    // Back to the steps with everything as picked: what stopped it wasn't the copy.
    case 'retry': SU.stage = 'steps'; SU.err = ''; SU.named = Object.assign({}, SU.named, { busy: false }); return suDraw();
    case 'anyway': return suBegin(SU.path, true);
    case 'convert': return setupConvert(SU, suDraw, suBegin);
    case 'convert-stop': invoke('convert_cancel').catch(() => {}); return;
    case 'play': closeSetup(); return playGame(id);
    case 'settings': closeSetup(); if (S.view === 'game' && S.arg === id) return showTab('settings'); S.nextTab = 'settings'; return go('game', id);
  }
  void su;
}
// A required option (prepare.options "required") this PC is offered that isn't on: Set Up waits for
// it (the steps, setup-steps.js). The list only has the options this PC is offered, so one hidden by
// os or gpu never counts. The backend refuses to start too; this keeps the button honest. "Turn
// on", as the options are switches; "marked Required", as the option shows that tag.
const prepReq = () => t('Turn on the option marked Required to continue');
function prepBlocked(su) {
  if (!su || su === 'loading') return false;
  return (su.prepare_options || []).some((o) => o.required && !o.on);
}
// The ways to give the game's copy (a file, a folder): side by side with "or" between them, so
// they read as one choice and not as two things to fill in.
function pickChoices(picks) {
  if (picks.length === 1) return `<div class="picks one">${picks[0]}</div>`;
  return `<div class="picks either">${picks.join(`<span class="picks-or">${esc(t('or'))}</span>`)}</div>`;
}
// Options its project added since the game was set up: ones the player hasn't answered yet.
function newPrepOpts(su) {
  // (kept: its copy was deleted after the build, and it builds again from what it kept)
  if (!su || su === 'loading' || !(su.copy || su.inputs_ready || su.kept)) return [];
  return (su.prepare_options || []).filter((o) => o.new && !o.seen);
}
// The player reached the Extras step of Setup Options, where the new options are: they've seen
// them. Each is kept as it is (off unless they turn it on), so the dots go and Play doesn't ask
// about them. They're marked seen rather than not new, so the open window keeps its New tags;
// the next time the setup info loads, they aren't new anymore.
async function seenNewOpts(id, list) {
  const opts = Object.fromEntries(list.map((o) => [o.id, !!o.on]));
  try { await invoke('set_prepare_opts', { id, opts }); } catch (e) { return; }
  const su = S.setup[id];
  for (const o of (su && su !== 'loading' && su.prepare_options) || []) if (o.id in opts) o.seen = true;
  render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
// An Easy Setup game that's set up: Setup Options is in its "…" menu.
function canSetUpAgain(id) {
  const su = S.setup[id];
  return S.easy.has(id) && !!su && su !== 'loading' && !!su.needs && !!(su.copy || su.inputs_ready);
}
// Before it plays: each new option is asked about once. Turn on keeps the tick and opens Set Up
// Again; Not now keeps it off and the game starts as it is. True when it shouldn't start now.
async function askNewOpts(id) {
  if (!S.easy.has(id)) return false;
  let su = S.setup[id];
  if (su === undefined || su === 'loading') {
    await loadSetup(id);
    su = S.setup[id];
    if (SETUP_ERRORS[id]) return false;
  }
  // A new build is due anyway: the update window asks about them with it.
  if (updateBuildDue(id)) return false;
  const list = newPrepOpts(su);
  if (!list.length) return false;
  const name = (S.library[id] || {}).name || id;
  const answers = {};
  for (const o of list) {
    const link = o.license && o.license.url ? `<a href="#" data-url="${esc(o.license.url)}">${esc(o.license.name || o.license.url)}</a>` : '';
    const text = `${o.note ? `<p>${esc(o.note)}</p>` : ''}${link ? `<p>${htmlFill(t('Turning it on accepts the {license}.'), { license: link })}</p>` : ''}<p class="muted">${esc(t('Turning it on sets the game up again from your copy.'))}</p>`;
    const sub = o.license && o.license.name ? tf('Accepts the {license}', { license: o.license.name }) : t('Sets the game up again from your copy');
    // The option's name is in the title: Big Picture shows the title and the buttons only.
    const v = await ask(tf('New in {name}: {option}', { name, option: o.label }), text, [{ label: t('Not now'), sub: t('Play as it is'), icon: 'play', v: 'off', focus: true }, { label: t('Turn on'), sub, icon: 'check', v: 'on', main: true }]);
    if (v === null) return true;
    answers[o.id] = v === 'on';
  }
  try { await invoke('set_prepare_opts', { id, opts: answers }); } catch (e) { fail(e); return true; }
  for (const o of su.prepare_options) {
    if (!(o.id in answers)) continue;
    o.on = answers[o.id];
    o.new = false;
  }
  render(true);
  if (window.tvRefresh) window.tvRefresh();
  if (!Object.values(answers).some(Boolean)) return false;
  setupModal(id);
  return true;
}
document.addEventListener('change', (e) => {
  const box = e.target.closest && e.target.closest('input[data-popt]');
  if (!box || !SU.id) return;
  const id = SU.id, su = S.setup[id];
  const opts = {};
  for (const x of $$('input[data-popt]:not([disabled])', box.closest('.su-opts') || document)) opts[x.dataset.popt] = x.checked;
  if (su && su.prepare_options) for (const o of su.prepare_options) if (o.id in opts) o.on = opts[o.id];
  // Kept before setup starts: the backend checks the required ticks against what it has.
  SU.optsSaving = invoke('set_prepare_opts', { id, opts }).catch(fail);
  // The steps say what Set Up waits for (the Required dot, the line by the button): drawn again.
  if (SU.stage === 'steps') ssDraw();
});
// How far the plain copy is (setupConvert), for its bar and the line under it.
T.event.listen('convert', ({ payload: p }) => {
  if (!SU.el || SU.stage !== 'convert' || !SU.conv) return;
  SU.conv.done = p.done; SU.conv.total = p.total || SU.conv.total;
  const bar = $('.su-bar i', SU.el), txt = $('.su-conv-n', SU.el);
  const pc = SU.conv.total ? Math.min(100, Math.round((SU.conv.done / SU.conv.total) * 100)) : 0;
  if (bar) bar.style.width = pc + '%';
  if (txt) txt.textContent = tf('{done} of {total}', { done: fmtB(SU.conv.done), total: fmtB(SU.conv.total) });
});
// The "Checking your copy" line: its result once there is one; while several files are read whole
// (a game on discs), the one it's on ("Disc 2 · 2.1 GB of 7.1 GB"); else how far it got, or `idle`.
function verifyLine(v, idle) {
  if (v && v.text) return v.text;
  if (!v || !v.total) return idle;
  const far = tf('{done} of {total}', { done: fmtB(v.done), total: fmtB(v.total) });
  return v.part ? tf('{part} · {progress}', { part: v.part, progress: far }) : far;
}
// A setup that's running, its window opened again: the steps it finished with the last line each
// said, and the one it's on as it is now. The copy it reads comes with every event (`copy`).
function jobSteps(job) {
  const steps = {};
  for (const [k, text] of Object.entries(job.said || {})) steps[k] = { text, over: true };
  steps[job.step || 'read'] = Object.assign({}, job);
  return steps;
}
async function suBegin(path, anyway) {
  // A copy dropped or found while a required option is unticked waits on the pick screen.
  // Its hint above the buttons already says why.
  if (prepBlocked(S.setup[SU.id])) { SU.stage = 'steps'; return suDraw(); }
  // Pressed twice: the first press is still looking at the copy, and starts it.
  const ns = SU.named;
  if (ns.busy) return;
  ns.busy = true;
  await SU.optsSaving;
  // The catalog lists the discs or cartridges it's made for, and this one reads as another.
  let w = null;
  if (!anyway) {
    try { w = await invoke('copy_check', { id: SU.id, path }); } catch (e) { /* can't tell: go ahead */ }
  }
  ns.busy = false;
  // Closed meanwhile, or another game's window opened: nothing starts.
  if (!SU.el || SU.named !== ns) return;
  if (w) { Object.assign(SU, { stage: 'wrong', path, wrong: w }); return suDraw(); }
  // setup_copy turns away a game with named inputs too: those set up with the copy instead.
  const named = ((S.setup[SU.id] || {}).inputs || []).length > 0;
  Object.assign(SU, { stage: 'run', path, kept: stepsFromKept(SU.id, path), step: 'read', steps: {}, ev: {}, q: [], at: Date.now(), result: null, err: '' });
  suDraw();
  const run = named ? invoke('setup_inputs_run', { id: SU.id, copy: path || null }) : invoke('setup_copy', { id: SU.id, path });
  try { await run; } catch (e) { setupFailed(SU, e); suDraw(); }
}
// Builds after an update: a game whose new release builds again. Each one waits in a queue and
// builds in the background, one at a time (two builds at once would fight over the drive and the
// processor), when nothing has to be asked: its files are still there (or it builds from what it
// kept), and the update added no option to answer. Any other game builds on the next Play, in its
// Finish the Update window.
S.buildQ = [];
S.building = null;
// Their downloads take turns the same way: the next such update starts downloading only once the
// one before it has built (or turned out to need the player). Games that build on Play download
// as before.
S.updQ = [];
S.updStarting = new Set();
S.afterUpd = new Set();
// Settings → Build All Games Again After Updates, or the game's own switch: the same rules as
// autoUpdates, with a skip list of its own (ui.rebuild_after_update_skip). Only a game Easy Setup
// sets up is ever built, so Settings leaves the others' downloads as they were.
const rebuildAll = () => !!S.settings.rebuild_after_update_all;
// Both on for every game: an update nobody started can bring a long build with it. The line that says
// so at the switch in Settings, the desktop's and Big Picture's, or nothing. It names the other of the
// two: `atUpdates` is the line for the updates switch.
function buildsAloneNote(atUpdates) {
  if (!autoUpdateAll() || !rebuildAll()) return '';
  if (atUpdates) return t('Build All Games Again After Updates is on too, so a big build can start by itself while you\'re doing something else.');
  return t('Update All Games Automatically is on too, so a big build can start by itself while you\'re doing something else.');
}
// How that line is drawn, with the warning sign in front of it.
const aloneLine = (text) => `<p class="set-note sign-line"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TS_ICON.warn}</svg>${esc(text)}</p>`;
const rebuildSkipped = () => new Set(((S.settings.ui || {}).rebuild_after_update_skip || []).filter((x) => typeof x === 'string'));
function buildsAfterUpdate(id) {
  const pid = parentId(id), g = S.library[pid];
  if (!g) return false;
  if (g.rebuild_after_update) return true;
  return rebuildAll() && S.easy.has(pid) && !rebuildSkipped().has(pid);
}
// It's being set up, or one of its games is: the core turns its update down until that ends.
function settingUp(id) {
  return Object.keys(S.setupJobs || {}).some((x) => parentId(x) === id);
}
// An update that builds after it downloads is on its way: starting, downloading, just in, or building.
function updateChainBusy() {
  const downloading = Object.values(S.jobs).some((j) => !j.held && buildsAfterUpdate(j.id));
  const building = !!S.building || !!S.pumping || S.buildQ.length > 0;
  return downloading || building || S.updStarting.size > 0 || S.afterUpd.size > 0;
}
// Waiting its turn: shown with the downloads waiting on Downloads, and the core isn't asked yet.
function holdUpdate(id) {
  if (S.updQ.includes(id)) return;
  S.updQ.push(id);
  S.jobs[id] = { id, phase: 'queued', held: true, done: 0, total: 0, at: Date.now() };
  render(true);
}
function pumpUpdates() {
  if (updateChainBusy()) return;
  // One whose game the player is setting up meanwhile waits for that too (nextInLine).
  const id = S.updQ.find((x) => !settingUp(x));
  if (!id) return;
  S.updQ = S.updQ.filter((x) => x !== id);
  delete S.jobs[id];
  updateGame(id);
}
// Pause all on Downloads: the waiting ones first, so none of them starts when the moving one stops.
async function pauseAll() {
  const ids = Object.keys(S.jobs).filter(canPause);
  const waiting = ids.filter((id) => S.jobs[id].phase === 'queued');
  const moving = ids.filter((id) => S.jobs[id].phase !== 'queued');
  for (const id of waiting.concat(moving)) await invoke('pause', { id }).catch(() => {});
}
// Cancel on a download: one waiting its turn here leaves the line; the rest the core stops.
function cancelDownload(id) {
  if ((S.jobs[id] || {}).held) {
    S.updQ = S.updQ.filter((x) => x !== id);
    delete S.jobs[id];
    render(true);
    if (window.tvRedraw) window.tvRedraw();
    return Promise.resolve();
  }
  if ((S.paused || {})[id]) { delete S.paused[id]; render(true); }
  return invoke('cancel', { id });
}
// Built in the background as it is: nothing to ask the player first.
function buildsQuietly(id) {
  const su = S.setup[id];
  if (!su || su === 'loading' || !updateBuildDue(id) || prepBlocked(su) || newPrepOpts(su).length) return false;
  const missing = (su.inputs || []).some((r) => r.active && !r.optional && !r.runtime && !r.path && !r.included);
  return !missing && !!(su.kept || su.copy);
}
// A build after an update finished: remembered per game with the version it built, so its row
// in Recent says Built.
function noteBuilt(id) {
  const pid = parentId(id), tag = (S.library[pid] || {}).tag;
  if (!tag) return;
  const built = Object.assign({}, (S.settings.ui || {}).built_after, { [pid]: tag });
  saveUi({ built_after: built }, true);
}
// A build started or ended: Downloads (the desktop's and Big Picture's) and the sidebar's count.
function buildsChanged() {
  renderSide();
  if (S.view === 'downloads') render(true);
  if (window.tvRedraw) window.tvRedraw();
}
// A build ended (or failed): it leaves the Downloads list and the sidebar's count.
function buildLeft(id) {
  if (S.building === id) S.building = null;
  buildsChanged();
}
// Waiting in the queue, or building now.
const buildWaits = (id) => S.building === id || S.buildQ.includes(id);
function queueBuild(id) {
  if (buildWaits(id)) return;
  // Its build already started another way (Finish the Update, Build Now on its page): that one is
  // the build after the update, shown building on Downloads, not queued behind itself.
  if ((S.setupJobs || {})[id]) {
    if (!S.building) S.building = id;
    if (S.view === 'downloads') render(true);
    return;
  }
  S.buildQ.push(id);
  pumpBuilds();
}
// The next one in the queue, when nothing else is setting up. A game whose build isn't due any
// more (built from Play meanwhile), or that now needs the player, leaves the queue.
async function pumpBuilds() {
  // The setup window counts only while it's open: one hidden mid-build keeps its 'run' stage after
  // that build ends, and the builds queued behind it would wait for good.
  const windowRuns = !!SU.el && SU.stage === 'run';
  if (S.building || S.pumping || Object.keys(S.setupJobs || {}).length || windowRuns) return;
  // One pass at a time: while it reads the next game's setup, a second update landing (Update
  // All) would otherwise find nothing building yet and start its own build beside it.
  S.pumping = true;
  try { await startNextBuild(); } finally { S.pumping = false; pumpUpdates(); }
}
async function startNextBuild() {
  while (S.buildQ.length) {
    const id = S.buildQ.shift();
    await loadSetup(id);
    if (S.running.has(id) || !buildsQuietly(id)) continue;
    S.building = id;
    if (S.view === 'downloads') render(true);
    const su = S.setup[id];
    const named = (su.inputs || []).length > 0;
    const run = named ? invoke('setup_inputs_run', { id, copy: null }) : invoke('setup_copy', { id, path: su.kept ? '' : su.copy });
    try { await run; } catch (e) {
      S.building = null;
      toast(tf('{name}: {msg}', { name: (byId(id) || { name: id }).name, msg: cleanMsg(String(e && e.message ? e.message : e)) }), true);
      continue;
    }
    render(true);
    return;
  }
}
// Right after an update: a game whose Build Again After Updates is on starts its new build straight
// away, in the background, when nothing has to be asked. Any other game builds
// when the player next presses Play.
async function afterUpdate(id, name) {
  toast(tf('{name} is updated.', { name }));
  if (!buildsAfterUpdate(id)) return;
  // Still its turn while it's read: the next update's download waits for its build.
  S.afterUpd.add(id);
  try {
    await loadSetup(id);
    if (buildsQuietly(id)) queueBuild(id);
  } finally {
    S.afterUpd.delete(id);
    pumpUpdates();
  }
}
// A setup ended: the next build, and then the next update's download.
function nextInLine() {
  pumpBuilds();
  pumpUpdates();
}
// The player cancelled a setup. The core sends nothing about it any more, so its last progress goes
// here, and what waited for it goes on.
async function cancelSetup(id) {
  if (S.setupJobs) delete S.setupJobs[id];
  if (S.building === id) S.building = null;
  await invoke('setup_cancel', { id }).catch(() => {});
  // A line on its way when it was pressed put the setup back, and no other would take it away.
  if (S.setupJobs && S.setupJobs[id]) {
    delete S.setupJobs[id];
    buildsChanged();
    render(true);
    if (S.view === 'game') refreshGame();
  }
  nextInLine();
}
// The way toggleAutoUpdate works for updates.
async function toggleRebuildAfterUpdate(id) {
  const g = S.library[id];
  if (!g) return;
  const on = !buildsAfterUpdate(id);
  const all = rebuildAll();
  const setOwn = on ? !all : !!g.rebuild_after_update;
  try {
    if (setOwn) S.library[id] = await invoke('set_game_options', { id, args: null, autoUpdate: null, rebuildAfterUpdate: on });
    // The list is read only now: another game's switch may have changed it while this one saved.
    const skip = rebuildSkipped();
    if (on) skip.delete(id); else skip.add(id);
    if (all) await saveUi({ rebuild_after_update_skip: [...skip] }, true);
  } catch (err) { return fail(err); }
  render(true);
}
const SU_ORDER = ['read', 'verify', 'extras', 'setup', 'done'];
async function onSetupFinished(id, watching) {
  forgetSetup(id);
  // A pack's whole setup was its games' too.
  Object.keys(S.setup).filter((x) => parentId(x) === id).forEach(forgetSetup);
  await loadSetup(id);
  const a = byId(id) || { name: (S.library[id] || {}).name || id };
  const curSaved = saved();
  if (!curSaved[id]) {
    libSend(id, true);
    await saveUi({ saved: Object.assign({}, curSaved, { [id]: Math.floor(Date.now() / 1000) }) }, true);
  }
  await refreshState();
  render(true);
  if (S.view === 'game') refreshGame();
  if (window.tvRefresh) window.tvRefresh();
  // The setup window says so itself when it's open.
  if (!watching) toast(tf('{name} is ready to play!', { name: a.name }));
}
// The copy's in: the game's update next, when it needs one, then ready.
async function suAfterCopy() {
  const id = SU.id;
  forgetSetup(id);
  await loadSetup(id);
  if (!SU.el || SU.id !== id) return;
  SU.stage = 'ready';
  suDraw();
}
// A setup that stopped, as the core says it: the launcher's line first, then what the recomp's
// setup step printed last, on lines of their own. The launcher's line is translated (with the
// step's code in it); the step's own words stay as it printed them.
// blocked: Windows stopped the setup program itself, so another copy of the game won't help.
function setupFail(text) {
  // A file its step said is wrong, where no Easy Setup window shows that row: its reason first.
  const wrong = stepsWrong(text);
  if (wrong) return Object.assign(setupFail(wrong.rest), wrong.reason ? { head: wrong.reason } : {});
  const [head, ...printed] = String(text || '').split('\n');
  const blocked = setupBlocked(head);
  if (blocked) return { head: blocked, printed, blocked: true };
  const coded = /^Its setup step stopped with code (.+?)\.(?: (.+))?$/.exec(head);
  if (!coded) return { head: stepsSaid(head), printed };
  const said = tf('Its setup step stopped with code {code}.', { code: coded[1] });
  return { head: coded[2] ? `${said} ${t(coded[2])}` : said, printed };
}
// Windows stopped the recomp's setup program from starting: the core sends a code
// (SETUP_BLOCKED, or SETUP_UNSIGNED|<program>; setup_spawn_error in lib.rs) and this says it.
const SETUP_BLOCKED = N_('Windows Security stopped its setup program.');
// The code's sentence in the player's language, or with say = setupEnglish in English (for
// Copy). '' for any other failure.
function setupBlocked(head, say = tf) {
  return head === 'SETUP_BLOCKED' ? say(SETUP_BLOCKED) : unsignedSaid(head, say);
}
const setupEnglish = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);
// The error screen's text, desktop and Big Picture alike: the reason, then (when the step printed
// anything) the last lines the core sent in a box, with Copy and Open Full Log under it.
// `o`: the reason's class (p), the box's (tail), the buttons' row (row), and how the screen draws
// a button (button(act, label)): each screen has its own buttons and focus.
function setupFailHtml(text, o) {
  const f = setupFail(text);
  const reason = `<p class="${o.p}">${esc(f.head)}</p>`;
  if (!f.printed.length) return reason;
  const box = `<pre class="${o.tail}">${esc(f.printed.join('\n'))}</pre>`;
  const buttons = `<div class="${o.row}">${o.button('copy', t('Copy'))}${o.button('open', t('Open Full Log'))}</div>`;
  return `${reason}${box}${buttons}`;
}
// The desktop's Easy Setup error: its buttons go through suAct as fail-copy and fail-open.
const SU_FAIL = { p: 'su-err', row: 'su-logb', tail: 'su-tail', button: (act, label) => `<button type="button" class="btn sm" data-su="fail-${act}">${esc(label)}</button>` };
// What Copy puts on the clipboard, for a player who pastes it to the recomp's developer: the game,
// its version, the PC, then the error as the core said it (in English, which they read). A code
// for a block by Windows goes as its English sentence.
function setupFailDetails(id, text) {
  const g = S.library[id] || S.library[parentId(id)] || {};
  const name = (byId(id) || {}).name || g.name || id;
  const about = [name, g.tag, OS_NAME[S.os], `RecompLauncher ${S.version}`].filter(Boolean).join(' · ');
  const [head, ...printed] = String(text || '').split('\n');
  const said = setupBlocked(head, setupEnglish);
  const error = said ? [said, ...printed].join('\n') : text;
  return `${about}\n${error}`;
}
// Copy and Open Full Log, the same on both screens.
async function setupFailAct(act, id, text) {
  if (act === 'copy') {
    try { await navigator.clipboard.writeText(setupFailDetails(id, text)); toast(t('Copied.')); } catch (e) { toast(t('Couldn\'t copy.'), true); }
    return;
  }
  if (act === 'open') {
    try { await invoke('open_setup_log', { id }); } catch (e) { toast(t(String(e && e.message ? e.message : e)), true); }
  }
}
// The error screen's heading: the copy is blamed only when the core says it's the reason.
function setupFailTitle(text, badCopy) {
  if (setupFail(text).blocked) return t('Windows Blocked Its Setup Program');
  return badCopy ? t('That copy didn\'t work') : t('Setup Didn\'t Finish');
}
// Whether the error screen offers another go (Try Another Copy, or Try Again with the same one):
// not when Windows blocked the setup program, as it would fail the same. Close instead.
function setupFailRetry(text) {
  return !setupFail(text).blocked;
}
// For a toast: the reason and the last line the step printed.
function setupFailShort(text) {
  const f = setupFail(text);
  const last = f.printed[f.printed.length - 1];
  return last ? `${f.head} ${last}` : f.head;
}
// A setup that didn't work, on its window (`w`: SU here, TS in Big Picture). `e` is what the core
// said, as its `error` event or as the command's refusal. The core also says whether the player's
// copy is why (SetupFail in lib.rs): the words alone don't tell.
function setupFailed(w, e) {
  const said = e && typeof e === 'object' ? e.text || e.message : e;
  w.stage = 'error';
  w.err = String(said || '');
  w.badCopy = !!(e && e.bad_copy);
}
// A compressed image (RVZ, CHD, CSO…) for a recomp that reads plain files: the launcher makes the
// plain copy beside it, then sets the game up with that. The player's own file stays as it is.
// `w` as above; `draw` and `begin`: that window's own.
async function setupConvert(w, draw, begin) {
  // Pressed twice: the first press is still working out where the copy goes.
  if (w.stage !== 'error') return;
  const id = w.id, src = w.path, job = {};
  w.job = job;
  // False once the player left the window, chose something else in it or started another meanwhile.
  const at = (stage) => w.job === job && w.id === id && w.stage === stage;
  w.stage = 'plan';
  const plan = await invoke('convert_plan', { path: src }).catch((e) => ({ failed: e }));
  if (!at('plan')) return;
  if (plan.failed) { setupFailed(w, plan.failed); return draw(); }
  // Made before: used as it is.
  if (plan.exists) return begin(plan.dest);
  Object.assign(w, { stage: 'convert', conv: { done: 0, total: plan.size || 0, dest: plan.dest } });
  draw();
  try {
    const out = await invoke('convert_copy', { path: src });
    if (!at('convert')) return;
    toast(t('The plain copy is ready. Setting the game up with it.'));
    return begin(out);
  } catch (e) {
    if (!at('convert')) return;
    setupFailed(w, e);
    if (/^Stopped\.?$/.test(w.err)) Object.assign(w, { stage: 'steps', err: '' });
    draw();
  }
}
// Steps that finish quickly still show for a moment, so each one can be seen.
function suPump() {
  clearTimeout(SU.timer);
  while (SU.q.length) {
    const ev = SU.q[0];
    if (ev.step === 'error') {
      SU.q = [];
      // Its step said one of the files is wrong: back to that row, to choose another.
      if (SU.named && stepsMarkWrong(SU.id, SU.named, ev.text)) { SU.stage = 'steps'; SU.err = ''; return suDraw(); }
      setupFailed(SU, ev);
      return suDraw();
    }
    const cur = SU_ORDER.indexOf(SU.step), next = SU_ORDER.indexOf(ev.step);
    if (next > cur) {
      const wait = 700 - (Date.now() - SU.at);
      if (wait > 0) { SU.timer = setTimeout(suPump, wait); return; }
      // `over`, not `done`: a read's events carry `done`, the bytes read so far, which isn't "finished".
      SU.steps[SU.step] = Object.assign({}, SU.steps[SU.step], { over: true });
      SU.step = ev.step; SU.at = Date.now();
    }
    SU.q.shift();
    SU.extras = ev.extras;
    SU.steps[ev.step] = stepEvent(SU.steps[ev.step], ev);
    if (ev.step === 'done') { SU.result = ev; return suAfterCopy(); }
  }
  suDraw();
}
T.event.listen('setup', ({ payload }) => {
  const p = Object.assign({}, payload, { id: idOnPage(payload.id) });
  if (!S.setupJobs) S.setupJobs = {};
  if (p.step === 'done') {
    // A build after an update: building in the background, or one that was due (its setup isn't
    // read again yet, so it still says so).
    if (p.id === S.building || updateBuildDue(p.id)) noteBuilt(p.id);
    delete S.setupJobs[p.id];
    buildLeft(p.id);
    setTimeout(nextInLine, 0);
    modsFreeAgain(p.id);
    onSetupFinished(p.id, !!(SU.el && SU.id === p.id) || !!document.querySelector('.tv-setup:not(.out)'));
  } else if (p.step === 'error') {
    delete S.setupJobs[p.id];
    buildLeft(p.id);
    setTimeout(nextInLine, 0);
    modsFreeAgain(p.id);
    if (!SU.el || SU.id !== p.id) {
      toast(p.text ? setupFailShort(p.text) : t("Setup didn't finish."), true);
      render(true);
      if (S.view === 'game') refreshGame();
    }
  } else {
    const started = !S.setupJobs[p.id];
    S.setupJobs[p.id] = p;
    paintSetupProgress(p.id);
    paintBuildRow(p.id);
    // A new build: a row on Downloads and one more in the sidebar's count.
    if (started) buildsChanged();
  }
  if (SU.el && p.id === SU.id && SU.stage === 'run') {
    SU.q.push(p);
    suPump();
  }
});
// Console Labels on Covers: the console's label strip across the top of a cover, from the site. A
// pack on several consoles has none, as no one label is true of it.
function coverLabel(a) {
  if (!(S.settings.ui || {}).cover_labels || !a) return '';
  const l = ((S.cat || {}).labels || {})[oneConsole(a)];
  if (!l || !l.src) return '';
  return `<img class="cvl" src="${esc(media(l.src))}" alt="" decoding="async" style="--cvl-s:${Math.min(1.2, Math.max(.3, +l.s || 1))};--cvl-y:${Math.min(.3, Math.max(-.2, +l.y || 0))}">`;
}
// A poster's extra class and style with a label on it: the label's height, so the corner badges
// sit under it, and whether it pushes the cover down instead of lying over it.
function coverLabelPush(a) {
  if (!(S.settings.ui || {}).cover_labels || !a) return '';
  const l = ((S.cat || {}).labels || {})[oneConsole(a)];
  if (!l || !l.src) return '';
  const h = Math.min(.4, Math.max(0, +l.h || .11)), y = Math.min(.3, Math.max(-.2, +l.y || 0));
  return ` cvl-on${l.push ? ' cvl-push' : ''}" style="--cvl-h:${h};--cvl-top:${Math.max(0, h + y)}`;
}
function suDraw() {
  if (!SU.el) return;
  // The update window's own stages: drawn small (update-build.js). Any other is drawn here.
  if (SU.upd && updDraws()) return updDraw();
  if (SU.upd) $('.modal', SU.el).classList.replace('upd', 'su');
  if (SU.stage !== 'run') { suDrive.stop(); suTickStop(); }
  if (SU.stage === 'steps') return ssDraw();
  const id = SU.id, a = byId(id) || { name: (S.library[id] || {}).name || id }, su = S.setup[id] || {};
  const box = $('.modal', SU.el);
  box.classList.remove('ss-modal');
  // The glow's small copy, as on the steps page.
  const cov = a.cover ? media(thumbOf(a.cover, 160)) : '';
  const mdState = SU.stage === 'convert' ? 'is-busy' : SU.stage === 'run' ? (SU.step === 'read' && Date.now() - SU.at < 900 ? 'is-in' : 'is-busy') : SU.stage === 'ready' || SU.stage === 'update' ? 'is-done' : '';
  let right = '';
  if (SU.stage === 'run') {
    const { order, sub } = suLines();
    const st = SU.steps;
    // Under the title: the file it's reading now (Disc 3's, while it checks the discs), else the copy.
    const reading = SU.step === 'verify' && st.verify && st.verify.file && !st.verify.text ? st.verify.file : SU.path;
    const names = { read: t('Reading your copy'), verify: t('Checking your copy'), extras: t('Getting the extras'), setup: t('Setting it up') };
    const weight = { read: 5, verify: SU.extras ? 70 : 80, extras: 15, setup: 10 };
    let total = 0, have = 0;
    for (const k of order) { total += weight[k]; const s = st[k]; const i = order.indexOf(k), cur = order.indexOf(SU.step); have += i < cur || (s && s.over) ? weight[k] : i === cur ? weight[k] * Math.min(1, (s && s.pct) || 0) : 0; }
    const barW = Math.round((have / total) * 100);
    // Only the numbers move while a step runs; the list itself is redrawn when a step changes.
    if (box.dataset.stage === 'run' && box.dataset.step === SU.step + order.length && $('.steps', box)) {
      $$('.step', box).forEach((el, i) => { const s = $('.k span', el); if (s) s.textContent = sub[order[i]]; });
      $('.su-bar i', box).style.width = barW + '%';
      const now = $('.su-now', box);
      if (now) now.textContent = reading;
      return;
    }
    box.dataset.step = SU.step + order.length;
    right = `<span class="kick">${esc(t('Setting up'))}</span><h2>${esc(a.name)}</h2><p class="su-now" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(reading)}</p>
      <div class="steps">${order.map((k) => { const i = order.indexOf(k), cur = order.indexOf(SU.step); const done = i < cur, now = i === cur || (cur < 0 && i === 0); return `<div class="step${!done && !now ? ' wait' : ''}">${done ? `<span class="ok">${CHECK}</span>` : now ? '<span class="spinr"></span>' : '<span class="todo"></span>'}<div class="k"><b>${esc(names[k])}</b><span>${esc(sub[k])}</span></div></div>`; }).join('')}</div>
      <div class="su-bar"><i style="width:${barW}%"></i></div>`;
  } else if (SU.stage === 'ready') {
    const r = SU.result || {};
    right = `<span class="su-ok${r.verified ? '' : ' plain'}">${CHECK}${esc(r.text || t('Checked'))}</span><h2 style="font-size:32px">${esc(t('Ready to play'))}</h2>
      <p>${esc(tf('{name} is set up with your copy. Change how it looks and runs any time in its settings.', { name: a.name }))}</p>
      <div class="picks" style="margin-top:auto"><button type="button" class="btn main big" data-su="play">${PLAY}${esc(t('Play'))}</button><button type="button" class="btn big" data-su="settings">${esc(t('Settings'))}</button></div>`;
  } else if (SU.stage === 'wrong') {
    const w = SU.wrong || {};
    right = `<span class="kick">${esc(t('Easy Setup'))} · ${esc(a.name)}</span><h2>${esc(t('This Looks Like Another Copy'))}</h2><p class="su-err">${esc(tf('Your copy reads as {found}. This recomp is made for {want}.', { found: w.found || '', want: (w.want || []).join(', ') }))}</p>
      <p>${esc(t('Another region or version of the game may not work with it.'))}</p>
      <div class="picks" style="margin-top:auto"><button type="button" class="btn main big" data-su="again">${esc(t('Try another copy'))}</button><button type="button" class="btn big" data-su="anyway">${esc(t('Use It Anyway'))}</button></div>`;
  } else if (SU.stage === 'convert') {
    const c = SU.conv || {}, pc = c.total ? Math.min(100, Math.round((c.done / c.total) * 100)) : 0;
    right = `<span class="kick">${esc(t('Easy Setup'))} · ${esc(a.name)}</span><h2>${esc(t('Making a Plain Copy'))}</h2><p style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.dest || '')}</p>
      <p class="muted su-conv-n">${esc(tf('{done} of {total}', { done: fmtB(c.done || 0), total: fmtB(c.total || 0) }))}</p>
      <div class="su-bar"><i style="width:${pc}%"></i></div>
      <p class="muted">${esc(t('Your own file stays as it is. Setup goes on with the plain copy when it\'s done.'))}</p>
      <div class="picks" style="margin-top:auto"><button type="button" class="btn big" data-su="convert-stop">${esc(t('Stop'))}</button></div>`;
  } else if (/^CONVERT\|/.test(SU.err || '')) {
    right = `<span class="kick">${esc(t('Easy Setup'))} · ${esc(a.name)}</span><h2>${esc(t('Make a Plain Copy?'))}</h2><p>${esc(t(SU.err.replace(/^CONVERT\|/, '')))}</p>
      <p class="muted">${esc(t('The launcher can make a plain copy beside it and set the game up with that. Your own file stays as it is.'))}</p>
      <div class="picks" style="margin-top:auto"><button type="button" class="btn main big" data-su="convert">${esc(t('Make a Plain Copy'))}</button><button type="button" class="btn big" data-su="again">${esc(t('Try another copy'))}</button></div>`;
  } else {
    const main = (act, label) => `<button type="button" class="btn main big" data-su="${act}">${esc(label)}</button>`;
    const retry = SU.badCopy ? main('again', t('Try another copy')) : main('retry', t('Try Again'));
    const again = `${retry}<button type="button" class="btn big" data-su="close">${esc(t('Close'))}</button>`;
    // Windows blocked its setup program: Close is the only way on, so it's the main button.
    const close = main('close', t('Close'));
    right = `<span class="kick">${esc(t('Easy Setup'))} · ${esc(a.name)}</span><h2>${esc(setupFailTitle(SU.err, SU.badCopy))}</h2>${setupFailHtml(SU.err, SU_FAIL)}
      <div class="picks" style="margin-top:auto">${setupFailRetry(SU.err) ? again : close}</div>`;
  }
  const keepDisc = $('.su-media .mdisc', box);
  const stageHtml = `<div class="su-media">${gameMediaHtml(a, mdState)}</div>`;
  if (!box.firstChild || box.dataset.stage !== SU.stage) {
    if (SU.stage !== 'run') box.dataset.step = '';
    box.dataset.stage = SU.stage;
    // While it runs: Minimize beside the X, and the X asks to cancel.
    const run = SU.stage === 'run';
    const min = run ? `<button type="button" class="su-x su-min" data-su="min" aria-label="${esc(t('Minimize'))}" title="${esc(t('Minimize'))}">${MINMARK}</button>` : '';
    const xLabel = run ? t('Cancel Setup') : t('Close');
    box.innerHTML = `${cov ? `<div class="su-glow" style="background-image:url('${cssUrl(cov)}')"></div>` : ''}${min}<button type="button" class="su-x" data-su="close" aria-label="${esc(xLabel)}" title="${esc(xLabel)}">${XMARK}</button>
      <div class="su-in"><div class="su-stage">${stageHtml}<div class="drive" aria-hidden="true"><i></i></div></div><div class="su-r">${right}</div></div>`;
    // A failed setup: its main button, not the log's Copy above it.
    const retry = SU.stage === 'error' ? $('.su-r .btn.main', box) : null;
    const f = retry || $('.su-r .btn.main, .su-r .pick, .su-r .btn', box) || $('.su-x', box);
    if (f) f.focus({ preventScroll: true });
  } else {
    const had = document.activeElement?.dataset?.su;
    $('.su-r', box).innerHTML = right;
    // A redraw of this pane: a button in it that had the focus keeps it.
    if (had) $(`.su-r [data-su="${had}"]`, box)?.focus({ preventScroll: true });
    const d = $('.su-media .mdisc', box);
    if (d && keepDisc && SU.stage === 'run' && SU.step !== 'read' && !d.classList.contains('is-busy')) mediaState(d, 'is-busy');
  }
  if (SU.stage === 'run') suDrive.start($('.drive i', box));
  if (SU.stage === 'run' && !SU.tick) SU.tick = setInterval(suTick, SU_TICK);
}
// The running setup's steps, and the line under each: the running one with its time left.
function suLines() {
  const order = (SU.kept ? [] : ['read', 'verify']).concat(SU.extras ? ['extras'] : [], ['setup']);
  const st = SU.steps;
  const sub = {
    read: st.read && st.read.text ? st.read.text : baseName(SU.path),
    verify: verifyLine(st.verify, t('Reading all of it, to make sure it\'s complete')),
    extras: (st.extras && t(st.extras.text)) || t('What the game needs from your copy'),
    setup: t('Its settings, your controller and where your copy is'),
  };
  const left = stepLeft(st[SU.step]);
  if (left) sub[SU.step] += ` · ${left}`;
  if (setupWaits(SU.id)) sub[order[0]] = t('Waiting for the build before it');
  return { order, sub };
}
// A step that goes quiet sends no events, so nothing would redraw it: while setup runs, its line is
// looked at again every SU_TICK, for "Taking longer than expected". Stops with the run or the window.
const SU_TICK = 10000;
function suTickStop() { clearInterval(SU.tick); SU.tick = 0; }
function suTick() {
  if (!SU.el || SU.stage !== 'run' || SU.upd) return suTickStop();
  const { order, sub } = suLines();
  const line = $$('.su-r .step .k span', SU.el)[order.indexOf(SU.step)];
  if (line) line.textContent = sub[SU.step];
}
T.event.listen('tauri://drag-drop', ({ payload: p }) => {
  const paths = (p && p.paths) || [];
  if (!SU.el) return;
  $('.su-stage', SU.el)?.classList.remove('hot');
  // A file dropped on the window goes into its next empty box; Set Up still starts it.
  if (SU.stage !== 'steps' || !paths[0]) return;
  const id = SU.id;
  stepsDrop(id, paths[0], SU.named).then(() => { if (SU.id === id) ssDraw(); });
});
T.event.listen('tauri://drag-enter', () => { if (SU.el && SU.stage === 'steps') $('.su-stage', SU.el)?.classList.add('hot'); });
T.event.listen('tauri://drag-leave', () => { if (SU.el) $('.su-stage', SU.el)?.classList.remove('hot'); });
function settingsTab(a) {
  const id = a.id, su = S.setup[id];
  if (!su || su === 'loading') return `<div class="stack"><div class="card"><p class="muted" style="margin:0">${esc(t('Loading…'))}</p></div></div>`;
  // A value the game set itself that isn't one of the choices: none is on, and the value shows.
  const seg = (o) => o.choices.length <= 4 && o.choices.join('').length <= 34
    ? `<div class="seg" role="radiogroup" aria-label="${esc(o.label)}">${o.choices.map((c, i) => `<button type="button" role="radio" aria-checked="${o.own == null && o.current === i}" data-act="gset" data-id="${esc(id)}" data-k="${esc(o.id)}" data-i="${i}"${o.applies ? '' : ' disabled'}>${esc(c)}</button>`).join('')}</div>`
    : `<select class="sel" data-act="gsel" data-id="${esc(id)}" data-k="${esc(o.id)}"${o.applies ? '' : ' disabled'}>${o.own != null ? `<option value="" selected disabled>${esc(o.own)}</option>` : ''}${o.choices.map((c, i) => `<option value="${i}"${o.own == null && o.current === i ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
  return `<div class="stack">
    ${su.needs ? (() => {
      // A game built from a copy that's gone since plays without it: said, and picking a copy is
      // only for building it again (not the main button).
      const gone = copyNotNeeded(id), have = su.copy || gone;
      const sub = su.copy ? su.copy : gone ? copyGoneText(id) : su.needs;
      const label = su.copy ? ((su.prepare_options || []).length ? t('Setup Options') : t('Change')) : gone ? t('Change') : t('Insert it');
      return `<div class="card"><div class="set-row"><div class="k"><b>${esc(t('Your copy of the game'))}</b><span>${esc(sub)}</span></div><button type="button" class="btn${have ? '' : ' main'}" data-act="setup" data-id="${esc(id)}">${esc(label)}</button></div>${spareRow(id, su)}</div>`;
    })() : ''}
    ${su.settings.length ? `<div class="card"><div class="card-h"><h3>${esc(t('How it runs'))}</h3><span>${esc(t('Saved in the game\'s own settings'))}</span></div>
      ${gameSettingRows(id, su, seg)}</div>` : ''}
    ${su.actions.length ? `<div class="card">${su.actions.map((x) => `<div class="set-row"><div class="k"><b>${esc(x.label)}</b><span>${esc(x.help)}</span></div><button type="button" class="btn${x.kind === 'clear' ? ' danger' : ''}" data-act="gaction" data-id="${esc(id)}" data-k="${esc(x.id)}">${esc(x.kind === 'clear' ? t('Clear') : t('Open'))}</button></div>`).join('')}</div>` : ''}
  </div>`;
}
// Settings > General > Portable: whether this launcher keeps its data beside itself, or a button
// to make a copy that does (on a portable drive, to use on other PCs).
function portableRow(row) {
  if (S.portableInfo === undefined) {
    S.portableInfo = null;
    invoke('portable_info').then((v) => { S.portableInfo = v; if (S.view === 'settings') render(true); }).catch(() => {});
  }
  const p = S.portableInfo;
  // Marked Beta, like the other features still settling in.
  const brow = (b, s2, ctl) => `<div class="set-row"><div class="k"><b>${esc(b)}${BETA_MARK()}</b><span>${esc(s2)}</span></div>${ctl}</div>`;
  if (p && p.portable) return brow(t('Portable Mode'), tf('On. Your library, settings, play time and save backups are in {folder}, next to the launcher, so they go wherever it goes.', { folder: p.data }), `<button type="button" class="btn" data-act="portable-open">${esc(t('Open'))}</button>`);
  return brow(t('Make a Portable Copy'), t('A copy of RecompLauncher on a portable drive that keeps its library, settings, play time and save backups next to it, to use on any PC. Put your Recomp Library on that drive too.'), `<button type="button" class="btn" data-act="portable-make">${esc(t('Make a Portable Copy'))}</button>`);
}
// A game's settings in their order: a heading where the group changes, advanced ones only after
// Show Advanced Options (remembered per game), and sliders with their value beside them.
const advOpen = (id) => !!(((S.settings.ui || {}).adv_open || {})[id]);
function gameSettingRows(id, su, seg) {
  const open = advOpen(id), hasAdv = su.settings.some((o) => o.advanced);
  let last = '';
  const rows = su.settings.filter((o) => open || !o.advanced).map((o) => {
    const g = o.group || '', head = g && g !== last ? `<div class="set-sub">${esc(g)}</div>` : '';
    last = g;
    if (o.bindings) return head + bindRows(id, o);
    const ctl = o.slider ? `<div class="gslider"><input type="range" min="${o.slider.min}" max="${o.slider.max}" step="${o.slider.step}" value="${esc(parseFloat(o.slider.value) || o.slider.min)}" data-gslide data-id="${esc(id)}" data-k="${esc(o.id)}" aria-label="${esc(o.label)}"${o.applies ? '' : ' disabled'}><output>${esc(o.slider.value)}</output></div>` : seg(o);
    const help = o.own != null ? [o.help, tf('Set in the game to {value}.', { value: o.own })].filter(Boolean).join(' ') : o.help;
    return `${head}<div class="set-row${o.applies ? '' : ' off'}"><div class="k"><b>${esc(o.label)}</b><span>${esc(help)}</span></div>${ctl}</div>`;
  }).join('');
  return rows + (hasAdv ? `<div class="set-adv"><button type="button" class="btn" data-act="gadv" data-id="${esc(id)}">${esc(open ? t('Hide Advanced Options') : t('Show Advanced Options'))}</button></div>` : '');
}
// ---------- key bindings: each action's keys as chips; pressing one waits for the next key ----------
const KEY_CODES = { Space: 'Space', Enter: 'Return', NumpadEnter: 'Return', Tab: 'Tab', Backspace: 'Backspace', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'Page Up', PageDown: 'Page Down', CapsLock: 'Caps Lock' };
// A key by where it is on the keyboard (Z is Z whatever the layout types), in the launcher's names.
function keyName(e) {
  const c = e.code || '';
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit\d$/.test(c)) return c.slice(5);
  if (/^F(?:[1-9]|1[0-2])$/.test(c)) return c;
  if (KEY_CODES[c]) return KEY_CODES[c];
  if (/^Numpad\d$/.test(c)) return 'Numpad ' + c.slice(6);
  if (c && !/^(?:Meta|OS|Unidentified)/.test(c)) return c;
  return e.key && e.key.length === 1 && e.key.trim() ? e.key.toUpperCase() : '';
}
const MOUSE_NAMES = ['Mouse Left', 'Mouse Middle', 'Mouse Right', 'Mouse 4', 'Mouse 5'];
// Controller buttons, Xbox and PlayStation names.
const PAD_NAMES = { a: ['A', 'Cross'], b: ['B', 'Circle'], x: ['X', 'Square'], y: ['Y', 'Triangle'], lb: ['LB', 'L1'], rb: ['RB', 'R1'], lt: ['LT', 'L2'], rt: ['RT', 'R2'], ls: ['LS', 'L3'], rs: ['RS', 'R3'], view: ['Back', 'Share'], menu: ['Start', 'Options'], up: ['D-Pad Up', 'D-Pad Up'], down: ['D-Pad Down', 'D-Pad Down'], left: ['D-Pad Left', 'D-Pad Left'], right: ['D-Pad Right', 'D-Pad Right'] };
let BIND = null;
// Waits for the next key, mouse button or wheel turn (and controller button, for an action that
// takes one). Escape cancels, and so does waiting ten seconds. done(name), or done(null).
function bindCapture(pad, done) {
  if (BIND) BIND.stop(null);
  let over = false, until = 0, timer = 0;
  const onKey = (e) => { e.preventDefault(); e.stopImmediatePropagation(); if (e.repeat) return; if (e.key === 'Escape') return stop(null); const n = keyName(e); if (n) stop(n); };
  const onDown = (e) => { e.preventDefault(); e.stopImmediatePropagation(); const n = MOUSE_NAMES[e.button]; if (n) stop(n); };
  const onWheel = (e) => { e.preventDefault(); e.stopImmediatePropagation(); if (e.deltaY) stop(e.deltaY < 0 ? 'Wheel Up' : 'Wheel Down'); };
  // The mouse button that was the answer doesn't also press what's under it.
  const eat = (e) => { if (!over || performance.now() < until) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const EATS = ['mouseup', 'click', 'auxclick', 'contextmenu', 'dblclick'];
  function stop(name) {
    if (over) return;
    over = true;
    until = performance.now() + 400;
    clearTimeout(timer);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('wheel', onWheel, { capture: true });
    setTimeout(() => { for (const ev of EATS) window.removeEventListener(ev, eat, true); }, 450);
    BIND = null;
    window.bindPad = null;
    done(name);
  }
  for (const ev of EATS) window.addEventListener(ev, eat, true);
  // The press that started it is over before this listens.
  setTimeout(() => { if (over) return; window.addEventListener('keydown', onKey, true); window.addEventListener('mousedown', onDown, true); window.addEventListener('wheel', onWheel, { capture: true, passive: false }); }, 0);
  timer = setTimeout(() => stop(null), 10000);
  window.bindPad = (b, kind) => {
    if (!pad) { if (b === 'b') stop(null); return true; }
    const n = PAD_NAMES[b];
    if (n) stop(n[kind === 'ps' ? 1 : 0]);
    return true;
  };
  BIND = { stop };
}
// Which other actions a key is on too: said, not changed.
function bindDupes(o) {
  const by = {};
  for (const a of o.bindings.actions) for (const k of a.keys) (by[k.toLowerCase()] = by[k.toLowerCase()] || []).push(a.label);
  return (a) => [...new Set(a.keys.flatMap((k) => (by[k.toLowerCase()] || []).filter((l) => l !== a.label)))];
}
function bindRows(id, o) {
  const b = o.bindings, cap = S.bindCap && S.bindCap.id === id && S.bindCap.k === o.id ? S.bindCap : null;
  const dupes = bindDupes(o), off = o.applies ? '' : ' disabled';
  const waiting = (a) => esc(a.pad ? t('Press a key or button…') : t('Press a key…'));
  const rows = b.actions.map((a, ai) => {
    const at = (i) => cap && cap.ai === ai && cap.i === i;
    const chips = a.keys.map((k, i) => `<span class="kchip${at(i) ? ' cap' : ''}"><button type="button" class="kc" data-act="bindcap" data-id="${esc(id)}" data-k="${esc(o.id)}" data-a="${ai}" data-i="${i}"${off}>${at(i) ? waiting(a) : esc(k)}</button><button type="button" class="kx" data-act="bindclear" data-id="${esc(id)}" data-k="${esc(o.id)}" data-a="${ai}" data-i="${i}" aria-label="${esc(tf('Clear {key}', { key: k }))}"${off}>${XMARK}</button></span>`);
    if (a.keys.length < b.max) chips.push(`<button type="button" class="kc kadd${at(a.keys.length) ? ' cap' : ''}" data-act="bindcap" data-id="${esc(id)}" data-k="${esc(o.id)}" data-a="${ai}" data-i="${a.keys.length}" aria-label="${esc(tf('Add a key for {action}', { action: a.label }))}"${off}>${at(a.keys.length) ? waiting(a) : '+'}</button>`);
    const d = dupes(a);
    return `<div class="set-row kb-row"><div class="k"><b>${esc(a.label)}</b>${d.length ? `<span class="kdup">${esc(tf('Also used by {action}', { action: d.join(', ') }))}</span>` : ''}</div><div class="kchips">${chips.join('')}</div></div>`;
  }).join('');
  return `<div class="kb${o.applies ? '' : ' off'}"><div class="set-row kb-head"><div class="k"><b>${esc(o.label)}</b><span>${esc(o.help)}</span></div><button type="button" class="btn" data-act="bindreset" data-id="${esc(id)}" data-k="${esc(o.id)}"${b.changed && o.applies ? '' : ' disabled'}>${esc(t('Reset to Default'))}</button></div>${rows}</div>`;
}
function bindingOf(id, k) {
  const su = S.setup[id];
  return su && su !== 'loading' ? (su.settings || []).find((o) => o.id === k && o.bindings) : null;
}
function redrawSetup(id) {
  if (S.view === 'game' && S.arg === id && $('#g-body')) showTab(S.tab); else render(true);
  if (window.tvRefresh) window.tvRefresh();
}
async function bindSet(id, k, ai, keys) {
  const o = bindingOf(id, k), a = o && o.bindings.actions[ai];
  if (!a) return;
  try { a.keys = await invoke('set_game_binding', { id, setting: k, action: a.key, keys }); } catch (e) { fail(e); }
  forgetSetup(id);
  await loadSetup(id);
}
// One action's key i (a new one when i is past the last): the next key pressed.
function bindAsk(id, k, ai, i, onWait) {
  const o = bindingOf(id, k), a = o && o.bindings.actions[ai];
  if (!a || !o.applies) return;
  S.bindCap = { id, k, ai, i };
  if (onWait) onWait(a); else redrawSetup(id);
  bindCapture(a.pad, (name) => {
    S.bindCap = null;
    if (onWait) onWait(null);
    if (!name) return redrawSetup(id);
    const keys = [...a.keys];
    keys[Math.min(i, keys.length)] = name;
    bindSet(id, k, ai, keys);
  });
}
window.bindAsk = bindAsk;
window.bindSet = bindSet;
window.bindDupes = bindDupes;
// A slider moved: written at once (by drag, on release; by keys, a moment after the last press).
const stepPlaces = (st) => { const d = String(st).split('.')[1]; return d ? Math.min(10, d.length) : 0; };
function sliderOf(el) {
  const su = S.setup[el.dataset.id];
  return su && su !== 'loading' ? (su.settings || []).find((o) => o.id === el.dataset.k && o.slider) : null;
}
const slideWrites = {};
function slideTo(el, v, later) {
  const o = sliderOf(el);
  if (!o) return;
  const sl = o.slider, out = el.parentNode.querySelector('output');
  v = Math.min(sl.max, Math.max(sl.min, v));
  const shown = v.toFixed(Math.max(stepPlaces(sl.step), stepPlaces(sl.min)));
  el.value = v;
  if (out) out.textContent = shown;
  const key = el.dataset.id + '|' + el.dataset.k;
  clearTimeout(slideWrites[key]);
  const write = async () => {
    try { const txt = await invoke('set_game_slider', { id: el.dataset.id, setting: el.dataset.k, value: v }); sl.value = txt; if (out) out.textContent = txt; } catch (e) { fail(e); }
  };
  if (later) slideWrites[key] = setTimeout(write, 300); else write();
}
document.addEventListener('input', (e) => {
  const el = e.target.closest && e.target.closest('input[data-gslide]');
  if (!el) return;
  const o = sliderOf(el), out = el.parentNode.querySelector('output');
  if (o && out) out.textContent = Number(el.value).toFixed(Math.max(stepPlaces(o.slider.step), stepPlaces(o.slider.min)));
});
document.addEventListener('change', (e) => {
  const el = e.target.closest && e.target.closest('input[data-gslide]');
  if (el) slideTo(el, Number(el.value));
});
// Left and right: one step from the value it really has (one set in the game, off the step,
// goes to the next step up or down).
document.addEventListener('keydown', (e) => {
  const el = e.target.closest && e.target.closest('input[data-gslide]');
  if (!el || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  const o = sliderOf(el);
  if (!o || el.disabled) return;
  e.preventDefault();
  e.stopPropagation();
  const sl = o.slider, cur = parseFloat((el.parentNode.querySelector('output') || {}).textContent) || parseFloat(sl.value) || sl.min;
  const up = e.key === 'ArrowRight' || e.key === 'ArrowUp', k = (cur - sl.min) / sl.step;
  const n = up ? Math.floor(k + 1e-9) + 1 : Math.ceil(k - 1e-9) - 1;
  const m = 10 ** Math.max(stepPlaces(sl.step), stepPlaces(sl.min));
  slideTo(el, Math.round((sl.min + n * sl.step) * m) / m, true);
}, true);
async function setGameSetting(id, k, i) {
  try { await invoke('set_game_setting', { id, setting: k, choice: Number(i) }); } catch (e) { return fail(e); }
  forgetSetup(id);
  await loadSetup(id);
  if (S.view === 'game' && S.arg === id && $('#g-body')) showTab(S.tab); else render(true);
  if (window.tvRefresh) window.tvRefresh();
}

// ---------- looks: ReShade filters, previewed on the game's own picture ----------
async function loadLooks(id) {
  if (S.looks[id] === 'loading') return;
  S.looks[id] = 'loading';
  try { S.looks[id] = await invoke('looks_info', { id }); } catch (e) { S.looks[id] = { ok: false, why: String(e && e.message ? e.message : e) }; }
  await Looks.ready;
  if (S.view === 'game' && S.arg === id && S.tab === 'looks') refreshGame();
  if (window.tvRefresh) window.tvRefresh();
}
// The same for a game whose page is up: its Looks tab stays as it is until the new answer is in,
// and the shader picked in the window stays picked (setLook may still be saving it).
async function rereadLooks(id) {
  if (!S.looks[id] || S.looks[id] === 'loading') return;
  let found;
  try { found = await invoke('looks_info', { id }); } catch (e) { return; }
  const li = S.looks[id];
  if (!li || li === 'loading') return;
  const picked = 'look' in li ? { look: li.look, amount: li.amount } : {};
  Object.assign(li, found, picked);
}
function forgetLooks(id) {
  if (S.looks[id] !== 'loading') delete S.looks[id];
  delete LOOK_PIC[id];
}
const LOOK_NONE = { id: '', name: N_('Original'), blurb: N_('The game as it comes, with nothing on top.') };
// Every wording stacked in one spot, only one visible: the line is always as tall as its longest
// wording, so picking a shader never pushes the Amount slider up or down.
function steadyText(texts, shown) {
  const parts = texts.map((s, i) => `<span${i === shown ? '' : ' aria-hidden="true"'}>${esc(s)}</span>`);
  return `<span class="steady">${parts.join('')}</span>`;
}
function looksTab(a) {
  const id = a.id, li = S.looks[id];
  if (li === undefined) loadLooks(id);
  if (Looks.failed()) return `<div class="stack"><div class="card"><h3>${esc(t('Shaders didn\'t load'))}</h3><p class="muted" style="margin:8px 0 0">${esc(t('Restart the launcher to try again.'))}</p></div></div>`;
  if (!li || li === 'loading' || !Looks.defs()) return `<div class="stack"><div class="card"><p class="muted" style="margin:0">${esc(t('Loading…'))}</p></div></div>`;
  if (!li.ok) return `<div class="stack"><div class="card"><h3>${esc(t('Shaders aren\'t available for this game'))}</h3><p class="muted" style="margin:8px 0 0">${esc(t(li.why))}</p></div></div>`;
  const D = Looks.defs(), cur = li.look || '', look = D.looks.find((l) => l.id === cur);
  const all = [LOOK_NONE].concat(D.looks);
  const crt = look && look.lines;
  const origin = originName(a.origin);
  const pic = li.shot ? t('Your latest screenshot.') : t('The game\'s banner. Take a screenshot while you play (F12) to see shaders on the game itself.');
  const src = steadyText([pic, pic + ' ' + t('Drag across the picture to compare.')], look ? 1 : 0);
  const amountHint = steadyText([t('Pick a shader first.'), t('How strong the shader is.')], look ? 1 : 0);
  const amountRow = `<div class="lk-amtrow${look ? '' : ' off'}"><div class="k"><b>${esc(t('Amount'))}</b>${amountHint}</div>
        <div class="lk-amt"><span>${esc(t('Light'))}</span><input type="range" min="0" max="100" step="5" value="${li.amount}" data-lk-amount="${esc(id)}"${look ? '' : ' disabled'} aria-label="${esc(t('Amount'))}"><span>${esc(t('Strong'))}</span></div></div>`;
  // The picture and its strength on one side, every shader in a short list beside it: one look
  // at the tab shows them all, and picking one never scrolls the picture away.
  return `<div class="stack lk" data-lk="${esc(id)}">
    <div class="lk-studio">
    <div class="lk-main">
    <div class="lk-view${look ? '' : ' none'}" style="--x:50%">
      <canvas class="lk-after" aria-hidden="true"></canvas>
      <canvas class="lk-before" aria-hidden="true"></canvas>
      <div class="lk-split" aria-hidden="true"><i></i></div>
      <span class="lk-tag b">${esc(t('Original'))}</span><span class="lk-tag a">${esc(look ? t(look.name) : t('Original'))}</span>
      <input class="lk-range" type="range" min="0" max="100" value="50" aria-label="${esc(t('Compare with the original'))}" data-lk-split>
      <p class="lk-nopic">${esc(t('No picture to show it on yet. Take a screenshot while you play (F12).'))}</p>
    </div>
    <p class="lk-src">${src}</p>
    ${amountRow}
    </div>
    <div class="lk-list" role="radiogroup" aria-label="${esc(t('Shader'))}">${all.map((l) => `<button type="button" role="radio" class="lk-item" aria-checked="${l.id === cur}" data-act="look" data-id="${esc(id)}" data-look="${esc(l.id)}"><span class="lk-th"><canvas data-look-th="${esc(l.id)}"></canvas></span><span class="lk-txt"><b>${esc(t(l.name))}</b><span>${esc(t(l.blurb))}</span></span></button>`).join('')}</div>
    </div>
    <div class="card">
      ${crt ? `<div class="set-row"><div class="k"><b>${esc(t('Scanlines'))}</b><span>${esc(origin ? tf('{n} lines, like the {console} sent to a TV.', { n: li.lines, console: origin }) : tf('{n} lines, like the console sent to a TV.', { n: li.lines }))}</span></div></div>` : ''}
      ${S.os === 'linux' ? `<div class="set-row"><div class="k"><b>${esc(t('In the game'))}</b><span>${esc(t('Press Home while you play to turn the shader off and on again.'))}</span></div></div>
      <div class="set-row"><div class="k"><b>vkBasalt</b><span>${esc(t('On Linux, shaders run on vkBasalt, from your distro\'s packages. The launcher turns it on only for the game you start.'))}</span></div><button type="button" class="btn sm" data-url="https://github.com/DadSchoorse/vkBasalt">GitHub</button></div>` : `<div class="set-row"><div class="k"><b>${esc(t('In the game'))}</b><span>${esc(t('Press Home while you play to fine-tune it in ReShade\'s menu. Changes made there stay until you pick another shader here.'))}</span></div></div>
      <div class="set-row"><div class="k"><b>ReShade${li.reshade ? ' ' + esc(li.reshade) : ''}</b><span>${esc(t('Shaders run on ReShade by crosire.'))} ${esc(li.reshade ? t('The launcher keeps it up to date.') : t('It downloads the first time you play with a shader, about 5 MB.'))} ${esc(t('Nothing is installed into Windows.'))}</span></div><button type="button" class="btn sm" data-url="https://reshade.me">reshade.me</button></div>`}
    </div></div>`;
}
// The picture looks are shown on: the player's screenshot, or the game's banner.
// A decoded one is about 3 MB, so only the few most recently shown are kept. The encoded picture
// stays in the disk/HTTP cache, so one that was let go decodes again quickly.
const LOOK_PIC_MAX = 3;
const LOOK_PIC = {};
function lookPicture(id) {
  if (LOOK_PIC[id]) {
    // Using one makes it the most recent, so the ones not used lately go first.
    const pic = LOOK_PIC[id];
    delete LOOK_PIC[id];
    LOOK_PIC[id] = pic;
    return pic;
  }
  const li = S.looks[id] || {}, a = byId(id) || {};
  const pic = LOOK_PIC[id] = (async () => {
    let src = '';
    if (li.shot) { try { src = await invoke('look_picture', { path: li.shot }); } catch (e) { src = ''; } }
    if (!src) src = media(a.hero || a.cover || '');
    if (!src) return null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = src;
    try { await img.decode(); } catch (e) { return null; }
    return img;
  })();
  // A picture that didn't load is tried again next time.
  pic.then((img) => { if (!img && LOOK_PIC[id] === pic) delete LOOK_PIC[id]; });
  const keys = Object.keys(LOOK_PIC);
  for (let i = 0; i < keys.length - LOOK_PIC_MAX; i++) if (keys[i] !== id) delete LOOK_PIC[keys[i]];
  return pic;
}
function sizeCanvas(c, ratio) {
  const w = Math.max(1, Math.round(c.clientWidth * devicePixelRatio));
  c.width = w;
  c.height = Math.max(1, Math.round(w / ratio));
}
let lookFrame = 0;
async function paintLooks(only) {
  const box = $('.lk[data-lk]');
  if (!box || !window.Looks) return;
  const id = box.dataset.lk, li = S.looks[id];
  if (!li || li === 'loading') return;
  const img = await lookPicture(id);
  if (!box.isConnected) return;
  const view = $('.lk-view', box), after = $('.lk-after', box), before = $('.lk-before', box);
  view.classList.toggle('nopic', !img);
  if (!img) return;
  const amount = Number(($('[data-lk-amount]', box) || {}).value || li.amount);
  if (!only || only === 'view') {
    sizeCanvas(after, 16 / 9); sizeCanvas(before, 16 / 9);
    if (!Looks.draw(after, img, li.look || '', amount, li.lines)) { view.classList.add('nogl'); }
    Looks.draw(before, img, '', 0, li.lines);
  }
  if (!only) {
    // Thumbnails show the middle of the picture, closer, so the looks can be told apart.
    for (const c of $$('[data-look-th]', box)) { sizeCanvas(c, 16 / 9); Looks.draw(c, img, c.dataset.lookTh, c.dataset.lookTh === (li.look || '') ? amount : 70, li.lines, 1.7); }
  }
}
async function setLook(id, look, amount) {
  const li = S.looks[id];
  if (!li || li === 'loading') return;
  const was = { look: li.look, amount: li.amount };
  li.look = look;
  if (amount != null) li.amount = amount;
  try { await invoke('set_look', { id, look, amount: amount != null ? amount : null }); } catch (e) { Object.assign(li, was); fail(e); }
  if (S.library[id]) { S.library[id].look = li.look; S.library[id].look_amount = li.amount; }
  if (amount == null) refreshGame();
  if (window.tvRefresh) window.tvRefresh();
}
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.matches('[data-lk-split]')) { el.closest('.lk-view').style.setProperty('--x', el.value + '%'); return; }
  if (el.matches('[data-lk-amount]')) {
    cancelAnimationFrame(lookFrame);
    lookFrame = requestAnimationFrame(() => paintLooks('view'));
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.matches('[data-act="dl-limit"]')) { saveUi({ dl_limit: Number(el.value) || 0 }).then(sendLimits); return; }
  if (el.matches('[data-act="proxy-mode"]')) { if (el.value === 'custom') { S.proxyMode = 'custom'; setSection('network', false); } else saveProxy(el.value); return; }
  if (el.matches('[data-lk-amount]')) {
    const id = el.dataset.lkAmount, v = Number(el.value);
    setLook(id, (S.looks[id] || {}).look || '', v).then(() => paintLooks());
  }
});
addEventListener('resize', () => { if (S.view === 'game' && S.tab === 'looks') { cancelAnimationFrame(lookFrame); lookFrame = requestAnimationFrame(() => paintLooks()); } });

// ---------- mods ----------
async function loadMods(id, force) {
  if (S.mods[id] === 'loading') return;
  if (!force && S.mods[id] !== undefined) return;
  S.mods[id] = S.mods[id] && force ? S.mods[id] : 'loading';
  try { S.mods[id] = await invoke('mods_state', { id }); } catch (e) { S.mods[id] = null; }
  if (S.view === 'game' && S.arg === id) refreshGame();
  if (window.tvRefresh) window.tvRefresh();
  if (S.mods[id] && (S.mods[id].installed || []).length) loadModUpdates(id);
}
// Which of a game's installed mods have a newer version, by `full` ({ version, file }). Asked once
// per game and kept, so drawing the page never asks again; `force` after an update or the game
// update check. Each store's plugin answers (stores.js keeps an answer six hours for the same mods).
// A store that didn't answer isn't "no update": what was known stays, and the next look asks again.
const modUpdAsk = {};
const modUpdRetry = {};
async function loadModUpdates(id, force) {
  // Android has no store plugins yet: its Mods page shows the mods installed, and no updates.
  if (S.os === 'android') return;
  // The game's mods are read first; that read asks for their updates itself.
  // One under way asks once it's in; a forced check then asks even with an answer kept.
  if (S.mods[id] === 'loading' && force) modUpdRetry[id] = true;
  if (S.mods[id] === 'loading') return;
  if (S.mods[id] === undefined) return loadMods(id);
  if (!force && S.modUpd[id] !== undefined && !modUpdRetry[id]) return;
  if (!S.modUpd[id]) S.modUpd[id] = {};
  // Only the newest answer counts: one that asked before an update and answers after it would
  // bring that mod's Update button back.
  const ask = (modUpdAsk[id] || 0) + 1;
  modUpdAsk[id] = ask;
  let got;
  try { got = await storeUpdates(id); } catch (e) { modUpdRetry[id] = true; return; }
  if (modUpdAsk[id] !== ask) return;
  const failed = got.failed || [];
  S.modUpd[id] = { ...stillNewer(id, failed), ...(got.found || {}) };
  modUpdRetry[id] = failed.length > 0;
  if (S.view === 'game' && S.arg === id) refreshGame();
  if (window.tvRefresh) window.tvRefresh();
  autoUpdateMods(id);
}
// The player opened a game's Mods (the tab, or Big Picture's page): a store that didn't answer the
// last time is asked again. Only on opening it, not on each redraw, so a store that stays down
// isn't asked over and over.
function modsOpened(id) {
  if (modUpdRetry[id]) loadModUpdates(id);
}
// The store plugins that are on changed (one was turned on or off, or updated, stores.js): a list
// that failed is read again when it next shows, and each game's mods are checked for updates again
// when its Mods opens.
function storesChanged() {
  for (const id of Object.keys(S.modList)) {
    if (S.modList[id].error) delete S.modList[id];
  }
  for (const st of Object.values(S.allSt)) {
    if (st.error) Object.assign(st, { error: '', rows: null });
  }
  for (const g of Object.values(S.gb)) {
    if (g.error) Object.assign(g, { error: '', tried: false });
  }
  for (const id of Object.keys(S.modUpd)) markModsUnchecked(id);
}
// A game's mods are checked again when its Mods opens. A check under way is out of date: it asked
// only the stores that were on, so its answer mustn't clear this.
function markModsUnchecked(id) {
  modUpdRetry[id] = true;
  modUpdAsk[id] = (modUpdAsk[id] || 0) + 1;
}
window.storesChanged = storesChanged;
// What was known about the mods whose store didn't answer, while it still says something newer
// than the version installed (not when that version is the one just installed).
function stillNewer(id, fulls) {
  const known = S.modUpd[id] || {};
  const installed = (S.mods[id] || {}).installed || [];
  const newer = (full) => { const rec = installed.find((x) => x.full === full); return known[full] && rec && rec.version !== known[full].version; };
  return Object.fromEntries(fulls.filter(newer).map((full) => [full, known[full]]));
}
// After the game update check: the mods of each installed game, one game at a time. A game the
// launcher put no mods in answers at once, without asking a store.
async function checkModUpdates() {
  // A mod whose automatic update failed gets one more go at each check.
  modAutoTried.clear();
  for (const id of Object.keys(S.library)) await loadModUpdates(id, true);
}
// Why a game's mods can't change right now, or '': the core turns it down in the same cases.
function modsBlocked(id) {
  const rid = parentId(id), setup = S.setupJobs || {};
  if (S.running.has(id)) return t('Close the game first.');
  if (S.jobs[rid] || setup[id] || setup[rid]) return t('Wait until the game finishes installing or setting up, then try again.');
  if (S.uninstalling.has(rid)) return t('It\'s being uninstalled right now.');
  return '';
}
// How many mod changes (installs, updates, removals) each game has under way, by game id.
const modWork = {};
const modWorkStart = (id) => { modWork[id] = (modWork[id] || 0) + 1; };
const modWorkEnd = (id) => { modWork[id] = Math.max(0, (modWork[id] || 0) - 1); };
// A mod of the game is going in, being updated or coming out (also one from Browse, not listed as
// installed yet). Update waits: removing one mod can take out another, and that one's update would
// put it back as one the player picked.
function modsBusyHere(id) {
  return (modWork[id] || 0) > 0;
}
async function loadModList(id) {
  if (S.modList[id]) return;
  S.modList[id] = { loading: true, list: [] };
  try { S.modList[id] = { list: await tsMods(id) }; } catch (e) { S.modList[id] = { list: [], error: storeWords('thunderstore', e) }; }
  if (S.view === 'game' && S.arg === id) refreshGame();
  if (window.tvRefresh) window.tvRefresh();
}
// Try Again under a Thunderstore list that couldn't be read.
function tsRetry(id) {
  delete S.modList[id];
  return loadModList(id);
}
const modBusy = {};
async function installMod(id, full) {
  modBusy[full] = 'in';
  modWorkStart(id);
  render(true); if (window.tvRefresh) window.tvRefresh();
  try { const got = await tsInstall(id, full, false, true); toast(got.length > 1 ? tf('Installed {name} and {n} it needs.', { name: got[0].name, n: got.length - 1 }) : got[0] ? tf('Installed {name}. Turn it on in the game\'s Mods menu if it isn\'t.', { name: got[0].name }) : t('Installed it. Turn it on in the game\'s Mods menu if it isn\'t.')); }
  catch (e) { storeFail('thunderstore', e); }
  delete modBusy[full];
  modWorkEnd(id);
  await loadMods(id, true);
  // A mod installed again from Browse is the newest: an answer from before it went in is out of date.
  loadModUpdates(id, true);
}
async function removeMod(id, full) {
  modBusy[full] = 'out';
  modWorkStart(id);
  render(true); if (window.tvRefresh) window.tvRefresh();
  const rec = ((S.mods[id] || {}).installed || []).find((x) => x.full === full);
  // One click can take out more than the mod clicked: say which.
  try {
    const also = await invoke('mod_remove', { id, full });
    if (rec && also && also.length) toast(tf('{name} is out, and so is what only it needed: {mods}.', { name: rec.name, mods: listOf(also) }));
  } catch (e) { fail(e); }
  delete modBusy[full];
  modWorkEnd(id);
  await loadMods(id, true);
  loadModUpdates(id, true);
}
// Update an installed mod. One another mod needs asks first. A GameBanana mod with one newer file
// installs it; with more, its files show (its window, or a list in Big Picture) so the player picks.
// A failed update keeps the older copy, and its Update button stays.
async function updateMod(id, full) {
  const rec = ((S.mods[id] || {}).installed || []).find((x) => x.full === full);
  const up = (S.modUpd[id] || {})[full];
  if (!rec || !up || modsBusyHere(id)) return;
  // Big Picture's Update can be picked while the game runs: say why nothing happens.
  const why = modsBlocked(id);
  if (why) return toast(why, true);
  if (rec.needed && !(await okToUpdateNeeded(rec))) return;
  const said = (r) => tf('Updated {name} to {v}.', { name: r.name, v: r.version });
  const modId = full.slice(3);
  if (full.startsWith('gb:') && !up.file) return inTV() && window.tvGbFiles ? window.tvGbFiles(id, modId, said) : gbOpen(id, modId, said);
  if (full.startsWith('gb:')) return gbInstallFile(id, { id: Number(modId), name: rec.name }, up.file, gbChoose(), said);
  modBusy[full] = 'up';
  modWorkStart(id);
  render(true); if (window.tvRefresh) window.tvRefresh();
  try {
    const got = await tsInstall(id, full, true, true);
    const mine = got.find((r) => r.full === full);
    if (mine) toast(said(mine));
  } catch (e) { storeFail('thunderstore', e); }
  delete modBusy[full];
  modWorkEnd(id);
  await loadMods(id, true);
  await loadModUpdates(id, true);
}
// Mods that update by themselves (modsAuto): after each fresh answer about a game's mods, the newer
// versions go in one at a time, the way their Update buttons put them in. The switch is the
// player's yes, so a mod another mod needs isn't asked about. A GameBanana mod with several newer
// files waits for the player to pick one. Nothing while the game runs, installs or sets up, or
// another mod of it is busy: the next answer tries again. A failed update keeps the older copy and
// its Update button, and that version isn't tried again until the next update check.
const modAutoRuns = {};
const modAutoTried = new Set();
const autoModKey = (id, full) => `${id} ${full} ${((S.modUpd[id] || {})[full] || {}).version}`;
// Automatic updates that can't go in without the player (the archive comes in versions to choose
// from, or its files aren't laid out the way the game reads them): not tried by themselves again for
// that version. Each try downloads the whole archive again and holds Play while it does.
const modNeedsPlayer = new Set();
async function autoUpdateMods(id) {
  if (!modsAuto(id) || modAutoRuns[id]) return;
  modAutoRuns[id] = true;
  let done = [];
  try { done = await autoModRun(id); } finally { delete modAutoRuns[id]; }
  if (!done.length) return;
  toast(autoModLine(id, done));
  await loadMods(id, true);
  await loadModUpdates(id, true);
}
// Turned on in Settings: every game's updates already found go in now.
function autoUpdateAllMods() {
  for (const id of Object.keys(S.modUpd)) autoUpdateMods(id);
}
// Games that can take mod changes again (one closed, or its install or setup ended): the updates
// found while they couldn't go in now.
function modsFreeAgain(...ids) {
  for (const id of ids.filter(Boolean)) autoUpdateMods(id);
}
// The mods updated, one after another. Stops when the game can't take mod changes anymore, or
// the player turned the switch off (the mod going in then finishes).
async function autoModRun(id) {
  if (S.mods[id] === undefined) await loadMods(id);
  const done = [];
  for (const full of autoModPicks(id)) {
    if (!modsAuto(id) || modsBlocked(id) || modsBusyHere(id)) break;
    const key = autoModKey(id, full);
    modAutoTried.add(key);
    const got = await autoModOne(id, full);
    if (got.rec) { done.push(got.rec); continue; }
    // Turned down because the game started or got busy meanwhile: not a failure, so it goes in
    // once the game can take it (modsFreeAgain).
    if (modsBlocked(id) || MOD_REFUSALS.includes(got.error)) { modAutoTried.delete(key); break; }
    if (/^(?:variants:|MOD_LAYOUT\|)/.test(got.error || '')) modNeedsPlayer.add(key);
  }
  return done;
}
// What the core answers when a game's mods can't change right now (mods_blocked, MODS_BUSY in lib.rs).
const MOD_REFUSALS = [
  'Close the game first.',
  'Wait until the game finishes installing or setting up, then try again.',
  'It\'s being uninstalled right now.',
  'It\'s busy being moved or updated. Try again once that\'s done.',
  'Wait until the mod finishes going in or coming out, then try again.',
];
// The installed mods with a newer version that can go in without the player.
function autoModPicks(id) {
  const ups = S.modUpd[id] || {};
  const installed = new Set(((S.mods[id] || {}).installed || []).map((x) => x.full));
  const oneFile = (full) => !full.startsWith('gb:') || !!ups[full].file;
  return Object.keys(ups).filter((full) => installed.has(full) && oneFile(full) && !modAutoTried.has(autoModKey(id, full)) && !modNeedsPlayer.has(autoModKey(id, full)));
}
// One mod's automatic update: { rec } with its new record, or { error } when it didn't go in (the
// older copy stays). A GameBanana mod that comes in versions would have to ask which, so it waits.
async function autoModOne(id, full) {
  const up = (S.modUpd[id] || {})[full];
  modBusy[full] = 'up';
  modWorkStart(id);
  if (S.view === 'game' && S.arg === id) refreshGame();
  if (window.tvRefresh) window.tvRefresh();
  try {
    if (full.startsWith('gb:')) {
      const { d, file } = await gbFileOf(id, full.slice(3), up.file, false);
      return { rec: await gbInstall(id, d, file, null, false) };
    }
    const got = await tsInstall(id, full, true, false);
    return { rec: got.find((r) => r.full === full) || null };
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  } finally {
    delete modBusy[full];
    delete modProg[full];
    modWorkEnd(id);
    // Its row stops saying Updating…, also when nothing went in and no reload follows.
    if (S.view === 'game' && S.arg === id) refreshGame();
    if (window.tvRefresh) window.tvRefresh();
  }
}
// One note for a game's automatic updates.
function autoModLine(id, done) {
  if (done.length === 1) return tf('Updated {name} to {v}.', { name: done[0].name, v: done[0].version });
  return tf('Updated {n} mods of {game}.', { n: done.length, game: (S.library[id] || {}).name || id });
}
// A mod another mod needs: a newer version can break that one, so the player says.
async function okToUpdateNeeded(rec) {
  const title = tf('Update {name}?', { name: rec.name });
  const line = tf('{name} is there because another mod needs it. A newer version can break that mod if it needs this one. Update anyway?', { name: rec.name });
  if (inTV() && window.tvAsk) return (await window.tvAsk(title, [{ label: t('Update'), icon: 'down' }, { label: t('Cancel'), icon: 'chevL' }], `<h3>${esc(title)}</h3><p class="tv-sreq-p">${esc(line)}</p>`)) === 0;
  const v = await ask(title, `<p>${esc(line)}</p>`, [{ label: t('Cancel'), icon: 'chevL', v: null }, { label: t('Update'), icon: 'down', v: 'go', main: true, focus: true }]);
  return v === 'go';
}
// Which version of a GameBanana mod that comes in several: a window on the desktop, a list in Big Picture.
function gbChoose() {
  if (!(inTV() && window.tvAsk)) return gbChooseDesk;
  return async (list) => {
    const i = await window.tvAsk(t('Which version?'), list.map((v) => ({ label: v, raw: true })));
    return list[i] || null;
  };
}
// The mod store the Mods page lists: Thunderstore ('ts'), GameBanana ('gb'), or, when the game has
// both, the one the player picked, else both in one list ('all'). '' when the game no longer names
// one, and on Android, which has no store plugins yet: only its installed mods are left.
function modStore(id, m) {
  if (S.os === 'android') return '';
  if (!(m.community && m.gamebanana)) return m.community ? 'ts' : m.gamebanana ? 'gb' : '';
  const choices = modStoreChoices(id, m);
  const picked = S.modSrc[id] || 'all';
  if (choices.includes(picked)) return picked;
  // All Stores isn't offered (GameBanana has too many, or a store's plugin is off): the first store
  // whose plugin is on.
  return storePlugin('thunderstore') || !storePlugin('gamebanana') ? 'ts' : 'gb';
}
// What the store switch offers, in its order: All Stores first, when both stores' plugins are on
// and GameBanana doesn't have too many.
function modStoreChoices(id, m) {
  if (!(m.community && m.gamebanana)) return [];
  const both = storePlugin('thunderstore') && storePlugin('gamebanana');
  return both && !allState(id).tooMany ? ['all', 'ts', 'gb'] : ['ts', 'gb'];
}
// The plugin each of the Mods page's stores comes from.
const MOD_STORE_PLUGIN = { ts: 'thunderstore', gb: 'gamebanana' };
// The store after the one shown, for Big Picture's X.
function modStoreNext(id, m) {
  const list = modStoreChoices(id, m);
  return list[(list.indexOf(modStore(id, m)) + 1) % list.length];
}
const modStoreName = (src) => (src === 'all' ? t('All Stores') : src === 'ts' ? 'Thunderstore' : 'GameBanana');
// The installed mods in the order both Mods pages show them: each mod right after the one that
// needs it, then needed mods whose mod isn't installed or isn't known (records from before the
// launcher kept who needs what). `by`: the name of the mod it's in for.
function modsInOrder(m) {
  const all = m.installed || [];
  const out = [], placed = new Set();
  const parentOf = (x) => (x.for || []).map((f) => all.find((y) => y.full === f)).find(Boolean);
  const place = (x, by) => {
    if (placed.has(x.full)) return;
    placed.add(x.full);
    out.push({ x, by });
    for (const y of all.filter((z) => z.needed && parentOf(z) === x)) place(y, x.name);
  };
  for (const x of all.filter((y) => !y.needed)) place(x, '');
  for (const x of all.filter((y) => !placed.has(y.full))) place(x, '');
  return out;
}
// The line under an installed mod's name, on both Mods pages. `r`: one of modsInOrder.
function modLine({ x, by }) {
  const source = String(x.full).startsWith('gb:') ? 'GameBanana' : 'Thunderstore';
  if (!x.needed) return tf('Version {v} · from {source}', { v: x.version, source });
  if (by) return tf('Version {v} · {name} needs it', { v: x.version, name: by });
  return tf('Version {v} · another mod needs it', { v: x.version });
}
// The newer version of an installed mod when one is out (see loadModUpdates), else ''.
const modNewer = (id, full) => ((S.modUpd[id] || {})[full] || {}).version || '';
// What a mod's button says while it goes in, is updated or comes out.
function modBusyWord(full) {
  if (modBusy[full] === 'out') return t('Removing…');
  if (modBusy[full] === 'up') return t('Updating…');
  return modProg[full] ? tf('Installing… {pct}%', { pct: modProg[full] }) : t('Installing…');
}
// Which of the two the Mods tab shows: what was picked, else the installed mods when there are any.
function modTab(id, m) {
  if (!modStore(id, m)) return 'installed';
  if (S.modTab[id]) return S.modTab[id];
  return (m.installed || []).length || (m.others || []).length ? 'installed' : 'browse';
}
const modIcon = (path) => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
// A mod's small picture. The file icon sits under it, so it shows when the picture can't load.
const modPic = (src) => `<span class="mod-pic">${modIcon(MI.file)}${src ? `<img src="${esc(modMedia(src))}" alt="" loading="lazy">` : ''}</span>`;
function modsTab(a) {
  const id = a.id, m = S.mods[id], inst = S.library[id];
  if (!m || m === 'loading') return `<div class="loading" style="padding:40px">${esc(t('Loading…'))}</div>`;
  const src = modStore(id, m);
  const tab = modTab(id, m);
  const have = new Set((m.installed || []).map((x) => x.full));
  // Removing is a red bin, as in Settings > Plugins.
  const bin = (full, name) => `<button type="button" class="icon-btn red-bin" data-act="mod-remove" data-id="${esc(id)}" data-full="${esc(full)}" title="${esc(t('Remove'))}" aria-label="${esc(tf('Remove {name}', { name }))}">${modIcon(MI.bin)}</button>`;
  const btn = (p) => modBusy[p.full] ? `<button type="button" class="btn sm" disabled>${esc(modBusyWord(p.full))}</button>`
    : have.has(p.full) ? bin(p.full, p.name)
      : `<button type="button" class="btn sm main" data-act="mod-install" data-id="${esc(id)}" data-full="${esc(p.full)}"${inst ? '' : ` disabled title="${esc(t('Install the game first'))}"`}>${esc(t('Install'))}</button>`;
  const count = (m.installed || []).filter((x) => !x.needed).length;
  const tabs = src ? `<div class="seg" role="radiogroup" aria-label="${esc(t('Mods'))}"><button type="button" role="radio" aria-checked="${tab === 'installed'}" data-act="mod-tab" data-id="${esc(id)}" data-v="installed">${esc(tf('Installed ({n})', { n: count }))}</button><button type="button" role="radio" aria-checked="${tab === 'browse'}" data-act="mod-tab" data-id="${esc(id)}" data-v="browse">${esc(t('Browse'))}</button></div>` : `<h3>${esc(t('Your mods'))}</h3>`;
  const folder = tab === 'installed' && inst ? `<button type="button" class="btn sm" data-act="mods-folder" data-id="${esc(id)}">${esc(t('Open the mods folder'))}</button>` : '';
  const body = tab === 'installed' ? modsYours(id, m, inst, src, btn) : modsBrowse(a, m, btn);
  return `<div class="stack"><div class="card"><div class="mods-tabs">${tabs}${folder}</div>${body}</div></div>`;
}
// The Installed tab: the player's mods, each with the ones it needs under it, then files added by hand.
function modsYours(id, m, inst, src, btn) {
  if (!inst) return `<p class="muted" style="margin:0">${esc(t('Install the game first, then add mods here.'))}</p>`;
  // A newer version says so on the version line, with Update beside the bin. While the game runs,
  // installs or sets up, Update can't be pressed and its tip says why.
  const why = modsBlocked(id);
  const newNote = (x) => (modNewer(id, x.full) ? ` · <em class="mod-new">${esc(tf('{v} is out', { v: modNewer(id, x.full) }))}</em>` : '');
  const upBtn = (x) => (modNewer(id, x.full) && !modsBusyHere(id) ? `<button type="button" class="btn sm main" data-act="mod-update" data-id="${esc(id)}" data-full="${esc(x.full)}"${why ? ` disabled title="${esc(why)}"` : ''}>${esc(t('Update'))}</button>` : '');
  const row = (r) => `<div class="set-row mod-row${r.by ? ' mod-sub' : ''}"><div class="mod-left">${modPic(r.x.needed ? '' : r.x.icon)}<div class="k"><b data-raw>${esc(r.x.name)}</b><span>${esc(modLine(r))}${newNote(r.x)}</span></div></div><div class="mod-acts">${upBtn(r.x)}${btn({ full: r.x.full, name: r.x.name })}</div></div>`;
  const hand = (f) => `<div class="set-row mod-row"><div class="mod-left">${modPic('')}<div class="k"><b data-raw>${esc(f)}</b><span>${esc(t('Added by hand'))}</span></div></div></div>`;
  const rows = modsInOrder(m).map(row).join('') + (m.others || []).map(hand).join('');
  const none = `<p class="muted" style="margin:0">${esc(src ? t('No mods yet. Pick some in Browse.') : t('No mods yet.'))}</p>`;
  const note = src ? `<p class="muted" style="margin:12px 0 0;font-size:13px">${esc(m.gamebanana && !m.community ? t('Mods from GameBanana are turned on when they install. Take one out here to turn it off.') : t('Turn mods on and off, and change their options, in the game\'s own Mods menu.'))}</p>` : '';
  return (rows || none) + note + (src ? modsUnchecked(m) + modsAutoRow(id) : '');
}
// Under the installed mods: a line for each store whose plugin isn't on, as their updates aren't checked.
function modsUnchecked(m) {
  const line = (store) => `<div class="set-row mod-noplug"><div class="k"><span>${esc(tf('Get the {store} plugin to check these mods for updates.', { store: storeName(store) }))}</span></div><button type="button" class="btn sm" data-act="open-plugins" data-tab="${storePlugTab(store)}">${esc(t('Open Plugins'))}</button></div>`;
  return storesUnchecked(m).map(line).join('');
}
// Browse, for a store whose plugin isn't on: where its mods come from, and the way there.
function modsNoPlugin(store) {
  return `<div class="set-row mod-noplug"><div class="k"><span>${esc(tf('{store} mods come from the {store} plugin.', { store: storeName(store) }))}</span></div><button type="button" class="btn sm main" data-act="open-plugins" data-tab="${storePlugTab(store)}">${esc(t('Open Plugins'))}</button></div>`;
}
// The game's own Update This Game's Mods Automatically, under its mods.
function modsAutoRow(id) {
  const label = t('Update This Game\'s Mods Automatically');
  return `<div class="set-row mods-auto"><div class="k"><b>${esc(label)}</b><span>${esc(modsAutoSub())}</span></div><button type="button" class="switch" role="switch" aria-checked="${modsAuto(id)}" aria-label="${esc(label)}" data-act="mods-auto" data-id="${esc(id)}"></button></div>`;
}
// The Browse tab: the store's mods, every store as the same rows with a small picture.
function modsBrowse(a, m, btn) {
  const id = a.id, src = modStore(id, m);
  const choice = (v) => `<button type="button" role="radio" aria-checked="${src === v}" data-act="mod-src" data-id="${esc(id)}" data-v="${v}">${esc(modStoreName(v))}</button>`;
  const choices = modStoreChoices(id, m);
  const pick = choices.length ? `<div class="seg mod-src" role="radiogroup" aria-label="${esc(t('Where mods come from'))}">${choices.map(choice).join('')}</div>` : '';
  const plug = MOD_STORE_PLUGIN[src];
  if (plug && !storePlugin(plug)) return pick + modsNoPlugin(plug);
  if (src === 'all') return pick + allList(a, m, btn);
  return pick + (src === 'ts' ? tsList(a, m, btn) : gbList(a, m, btn));
}
// A Thunderstore mod's row. `on`: the store's name, when the list has more than one store.
function tsRow(p, btn, on) {
  const page = `<button type="button" class="btn sm icon" data-act="url" data-url="${esc(p.page)}" title="${esc(t('Its page'))}" aria-label="${esc(t('Its page'))}">${modIcon(MI.web)}</button>`;
  const line = tf('By {who} · {n} downloads · v{v}', { who: p.owner, n: fmtN(p.downloads), v: p.version }) + (on ? ' · ' + tf('on {store}', { store: on }) : '');
  return `<div class="set-row mod-row"><div class="mod-left">${modPic(p.icon)}<div class="k"><b data-raw>${esc(p.name)}</b><span>${esc(line)}</span><span class="mod-desc">${esc(p.desc)}</span></div></div><div class="mod-acts">${page}${btn(p)}</div></div>`;
}
// A GameBanana mod's row: it installs from its own window, where the player picks the file.
function gbRow(id, x, have, btn, on) {
  const heart = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21s-7-4.4-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.6-9.5 9-9.5 9z"/></svg>';
  const full = 'gb:' + x.id;
  const act = modBusy[full] || have.has(full) ? btn({ full, name: x.name }) : `<button type="button" class="btn sm main" data-act="gb-open" data-id="${esc(id)}" data-mod="${x.id}">${esc(t('Install'))}</button>`;
  const store = on ? ' · ' + esc(tf('on {store}', { store: on })) : '';
  return `<div class="set-row mod-row"><button type="button" class="mod-left mod-open" data-act="gb-open" data-id="${esc(id)}" data-mod="${x.id}">${modPic(x.image)}<span class="k"><b data-raw>${esc(x.name)}</b><span>${esc(tf('By {who}', { who: x.author }))}${x.category ? ' · ' + esc(x.category) : ''}${store}<i class="mod-likes">${heart}${esc(fmtN(x.likes))}</i></span></span></button><div class="mod-acts">${act}</div></div>`;
}
// ---------- both stores in one list ----------
function allState(id) {
  if (!S.allSt[id]) S.allSt[id] = { sort: 'popular', rows: null, loading: false, error: '', tooMany: false };
  return S.allSt[id];
}
// Both stores' mods in the order picked, from their plugins (storesAll). Nothing (null) when
// GameBanana has more than All stores takes, and the switch then goes without it.
async function allLoad(id) {
  const st = allState(id);
  const busy = st.loading;
  st.loading = true; st.error = '';
  // The sort picked and the loading line show at once, also while an answer is on its way (that
  // answer then asks again for the sort picked since).
  modsRedraw(id);
  if (window.tvRefresh) window.tvRefresh();
  if (busy) return;
  const sort = st.sort;
  try {
    const rows = await storesAll(id, sort);
    st.rows = rows || [];
    st.tooMany = rows === null;
  } catch (e) { st.error = storeWords(e.store || 'gamebanana', e); }
  st.loading = false;
  // A sort picked while this one was on its way.
  if (sort !== st.sort && !st.error) return allLoad(id);
  modsRedraw(id);
  if (window.tvRefresh) window.tvRefresh();
}
// What a search looks in, as each store's own search does.
const allWords = (r) => (r.ts ? [r.ts.name, r.ts.owner, r.ts.desc, ...(r.ts.categories || [])] : [r.gb.name, r.gb.author, r.gb.category]).join(' ');
function allList(a, m, btn) {
  const id = a.id, st = allState(id);
  if (!st.rows && !st.loading && !st.error) allLoad(id);
  const have = new Set((m.installed || []).map((x) => x.full));
  const q = S.modQ.trim();
  const rows = (st.rows || []).filter((r) => !q || sMatch(allWords(r), q)).slice(0, 60);
  const row = (r) => (r.ts ? tsRow(r.ts, btn, 'Thunderstore') : gbRow(id, r.gb, have, btn, 'GameBanana'));
  const sorts = [['popular', t('Popular')], ['new', t('Newest')]];
  const sortBtn = ([k, n]) => `<button type="button" role="radio" aria-checked="${st.sort === k}" data-act="all-sort" data-id="${esc(id)}" data-v="${k}">${esc(n)}</button>`;
  const body = st.error ? `<p class="err" style="margin:0">${esc(t(st.error))} <button type="button" class="btn sm" data-act="all-retry" data-id="${esc(id)}">${esc(t('Try again'))}</button></p>`
    : !st.rows || st.loading ? `<p class="muted" style="margin:0">${esc(t('Loading the mods…'))}</p>`
      : rows.length ? rows.map(row).join('') : `<p class="muted" style="margin:0">${esc(t('Nothing matches.'))}</p>`;
  return `<div class="sec-h mod-subh"><h3>${esc(t('From GameBanana and Thunderstore'))}</h3>
      <div class="gb-ctl"><div class="seg" role="radiogroup" aria-label="${esc(t('Sort'))}">${sorts.map(sortBtn).join('')}</div>
      <input class="field" type="search" placeholder="${esc(t('Search mods'))}" value="${esc(S.modQ)}" data-modq aria-label="${esc(t('Search mods'))}"></div></div>
    ${body}
    <p class="muted" style="margin:14px 0 0;font-size:13px">${esc(t('Mods come from GameBanana and Thunderstore, made by the community. Files from GameBanana can be installed only if they passed its virus scan.'))}</p>`;
}
function tsList(a, m, btn) {
  const id = a.id, ml = S.modList[id];
  if (!ml) loadModList(id);
  const q = S.modQ.trim();
  const list = ml && ml.list ? ml.list.filter((p) => !q || sMatch([p.name, p.owner, p.desc, ...(p.categories || [])].join(' '), q)).slice(0, 60) : [];
  const row = (p) => tsRow(p, btn, '');
  return `<div class="sec-h mod-subh"><h3>${esc(t('From Thunderstore'))}</h3><input class="field" type="search" placeholder="${esc(t('Search mods'))}" value="${esc(S.modQ)}" data-modq aria-label="${esc(t('Search mods'))}"></div>
      ${!ml || ml.loading ? `<p class="muted" style="margin:0">${esc(t('Loading the mods…'))}</p>` : ml.error ? `<p class="err" style="margin:0">${esc(t(ml.error))} <button type="button" class="btn sm" data-act="ts-retry" data-id="${esc(id)}">${esc(t('Try again'))}</button></p>`
        : list.length ? list.map(row).join('') : `<p class="muted" style="margin:0">${esc(t('Nothing matches.'))}</p>`}
      <p class="muted" style="margin:12px 0 0;font-size:13px">${esc(t('Mods come from Thunderstore, made by the community. Most popular first.'))} <a href="#" data-url="https://thunderstore.io/c/${esc(m.community)}/">thunderstore.io</a></p>`;
}
// ---------- mods from GameBanana ----------
function gbState(id) {
  if (!S.gb[id]) S.gb[id] = { sort: 'popular', q: '', page: 0, mods: [], total: 0, loading: false, error: '' };
  return S.gb[id];
}
async function gbLoad(id, more) {
  const g = gbState(id);
  if (g.loading) return;
  g.loading = true; g.error = '';
  if (!more) { g.page = 0; g.mods = []; }
  modsRedraw(id);
  const ask = { sort: g.sort, q: g.q };
  try {
    const r = await gbModsPage(id, g.sort, g.page + 1, g.q);
    if (ask.sort !== g.sort || ask.q !== g.q) { g.loading = false; return gbLoad(id); }
    g.page += 1;
    const seen = new Set(g.mods.map((x) => x.id));
    g.mods = g.mods.concat(r.mods.filter((x) => !seen.has(x.id)));
    g.total = r.total;
    g.done = !r.mods.length || g.mods.length >= r.total;
  } catch (e) { g.error = storeWords('gamebanana', e); }
  g.loading = false;
  modsRedraw(id);
  if (window.tvRefresh) window.tvRefresh();
}
// Redraw the Mods tab without losing a search that's being typed, in either store's box.
function modsRedraw(id) {
  if (!(S.view === 'game' && S.arg === id && S.tab === 'mods')) return;
  const f = document.activeElement;
  const box = f && f.matches ? ['[data-gbq]', '[data-modq]'].find((q) => f.matches(q)) : null;
  const typing = box ? [f.selectionStart, f.selectionEnd] : null;
  refreshGame();
  if (!typing) return;
  const n = $(box);
  if (!n) return;
  n.focus({ preventScroll: true });
  try { n.setSelectionRange(typing[0], typing[1]); } catch (e) { /* fine */ }
}
function gbList(a, m, btn) {
  const id = a.id, g = gbState(id);
  if (!g.mods.length && !g.loading && !g.error && !g.tried) { g.tried = true; gbLoad(id); }
  const have = new Set((m.installed || []).map((x) => x.full));
  const sorts = [['popular', t('Popular')], ['new', t('Newest')], ['liked', t('Most liked')]];
  const row = (x) => gbRow(id, x, have, btn, '');
  return `<div class="sec-h mod-subh"><h3>${esc(t('From GameBanana'))}</h3>
      <div class="gb-ctl"><div class="seg" role="radiogroup" aria-label="${esc(t('Sort'))}">${sorts.map(([k, n]) => `<button type="button" role="radio" aria-checked="${g.sort === k && !g.q}" data-act="gb-sort" data-id="${esc(id)}" data-v="${k}">${esc(n)}</button>`).join('')}</div>
      <input class="field" type="search" placeholder="${esc(t('Search GameBanana'))}" value="${esc(g.q)}" data-gbq="${esc(id)}" aria-label="${esc(t('Search GameBanana'))}"></div></div>
    ${g.error ? `<p class="err" style="margin:0">${esc(t(g.error))} <button type="button" class="btn sm" data-act="gb-retry" data-id="${esc(id)}">${esc(t('Try again'))}</button></p>` : !g.mods.length ? `<p class="muted" style="margin:0">${esc(g.loading ? t('Loading the mods…') : t('Nothing matches.'))}</p>`
      : `${g.mods.map(row).join('')}
        ${!g.done ? `<div class="gb-more"><button type="button" class="btn" data-act="gb-more" data-id="${esc(id)}"${g.loading ? ' disabled' : ''}>${esc(g.loading ? t('Loading…') : t('Show more'))}</button></div>` : ''}`}
    <p class="muted" style="margin:14px 0 0;font-size:13px">${esc(t('Mods come from GameBanana, made by the community. Only files that passed GameBanana\'s virus scan can be installed.'))} <a href="#" data-url="https://gamebanana.com/games/${m.gamebanana}">gamebanana.com</a></p>`;
}
// Install one of a GameBanana mod's files. A mod that comes in versions asks which, through
// `choose(list)` (a promise of one of them, or null); the download is kept for the second go.
// `said(rec)`: what the note says when it's an update.
// The core says MOD_LAYOUT when a mod's files don't start with a name the game's mods.starts_with
// gives (gamebanana.rs): the name the player sees for the game is the window's.
const MOD_LAYOUT = N_('This mod\'s files aren\'t laid out the way {game} reads them. Tell the mod\'s author or the game\'s developer.');
async function gbInstallFile(id, d, fileId, choose, said) {
  const full = 'gb:' + d.id;
  if (modBusy[full]) return;
  modBusy[full] = said ? 'up' : 'in'; gbFile[d.id] = fileId;
  modWorkStart(id);
  // An update starts from the mod's row, which shows it's busy.
  if (said) render(true);
  if (window.tvRefresh) window.tvRefresh();
  let variant = null;
  try {
    for (;;) {
      // The mod's page is read again before each go: GameBanana may have taken the file down, or
      // its scan may say otherwise, while the mod's window or "Which version?" was open. The core
      // refuses a file that's no longer ok.
      const now = await gbFileOf(id, d.id, fileId, true);
      try { const rec = await gbInstall(id, now.d, now.file, variant, true); toast(said ? said(rec) : tf('Installed {name}.', { name: rec.name })); break; }
      catch (err) {
        const msg = String(err && err.message ? err.message : err);
        if (msg.startsWith('MOD_LAYOUT|')) { toast(tf(MOD_LAYOUT, { game: (byId(id) || {}).name || (S.library[id] || {}).name || id }), true); break; }
        if (!msg.startsWith('variants:') || variant) { storeFail('gamebanana', err); break; }
        let list = [];
        try { list = JSON.parse(msg.slice(9)); } catch (e) { /* none */ }
        variant = list.length ? await choose(list, now.d) : null;
        if (!variant) break;
      }
    }
  } catch (err) {
    // The mod's page couldn't be read again: said, and the row is drawn again below.
    storeFail('gamebanana', err);
  } finally { delete modBusy[full]; delete modProg[full]; modWorkEnd(id); }
  await loadMods(id, true);
  // A newer file put in from the mod's window is an update too: its Update button goes.
  if (said || (S.modUpd[id] || {})[full]) await loadModUpdates(id, true);
  if (window.tvRefresh) window.tvRefresh();
}
window.gbInstallFile = gbInstallFile;
// Which version of a mod, at a desk.
function gbChooseDesk(list, d) {
  return new Promise((resolve) => {
    let picked = null;
    const m = modal(`<h2>${esc(t('Which version?'))}</h2><p class="muted">${esc(tf('{name} comes in versions. Pick the one you want; you can install another later.', { name: d.name }))}</p>
      <div class="gb-variants">${list.map((v, i) => `<button type="button" class="btn" data-x="v" data-i="${i}" data-raw>${esc(v)}</button>`).join('')}</div>
      <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button></div>`, (x, close) => { if (x.dataset.x === 'v') { picked = list[Number(x.dataset.i)]; close(); } }, t('Which version?'));
    new MutationObserver((_, o) => { if (!m.isConnected) { o.disconnect(); resolve(picked); } }).observe(document.body, { childList: true });
  });
}
// A mod's page: pictures, what it does, and its files to install. `said(rec)`: the note when it
// opened for an update (see gbInstallFile).
async function gbOpen(id, modId, said) {
  const m = modal(`<div class="gb-detail"><p class="muted">${esc(t('Loading…'))}</p></div><button type="button" class="sr" data-x="no">${esc(t('Close'))}</button>`, null, t('Mod'));
  m.querySelector('.modal').classList.add('gb-modal');
  let d, img = 0;
  try { d = await gbDetail(id, modId); } catch (e) { m.remove(); return storeFail('gamebanana', e); }
  if (!m.isConnected) return;
  const prog = () => (modProg['gb:' + d.id] ? tf('Installing… {pct}%', { pct: modProg['gb:' + d.id] }) : t('Installing…'));
  const draw = () => {
    const have = (S.mods[id] && S.mods[id] !== 'loading' ? S.mods[id].installed || [] : []).find((x) => x.full === 'gb:' + d.id);
    const busyNow = modBusy['gb:' + d.id];
    const box = m.querySelector('.gb-detail');
    if (!box) return;
    const sr = m.querySelector('.modal > .sr');
    if (sr) sr.remove();
    const had = box.contains(document.activeElement) ? document.activeElement.dataset.x + ':' + (document.activeElement.dataset.file || '') : '';
    box.innerHTML = `<div class="gb-hero">${d.images[img] ? `<img src="${esc(modMedia(d.images[img]))}" alt="">` : ''}</div>
      ${d.images.length > 1 ? `<div class="gb-thumbs">${d.images.slice(0, 6).map((u, i) => `<button type="button" data-gbimg="${i}"${i === img ? ' class="on"' : ''}><img src="${esc(modMedia(u))}" alt=""></button>`).join('')}</div>` : ''}
      <div class="gb-title"><h2 data-raw>${esc(d.name)}</h2><span>${esc(tf('By {who}', { who: d.author }))} · ${esc(tf('{n} downloads', { n: fmtN(d.downloads) }))}</span></div>
      ${d.text ? `<p class="gb-text">${esc(d.text)}</p>` : ''}
      <h3 class="gb-files-h">${esc(t('Files'))}</h3>
      <div class="gb-files">${d.files.map((f) => `<div class="set-row"><div class="k"><b data-raw>${esc(f.name)}</b><span>${esc([f.version ? 'v' + f.version : '', fmtB(f.size), f.desc].filter(Boolean).join(' · '))}${f.ok ? '' : ' · ' + esc(t(f.why))}</span></div>
        ${busyNow && (busyNow !== 'in' || gbFile[d.id] === f.id) ? `<button type="button" class="btn sm${busyNow === 'in' ? ' gb-prog' : ''}" disabled>${esc(busyNow === 'in' ? prog() : modBusyWord('gb:' + d.id))}</button>`
          : busyNow ? `<button type="button" class="btn sm" disabled>${esc(t('Install'))}</button>`
          : f.ok ? `<button type="button" class="btn sm${have ? '' : ' main'}" data-x="gb-file" data-file="${f.id}"${S.library[id] ? '' : ' disabled'}>${esc(have ? t('Install this one') : t('Install'))}</button>` : `<button type="button" class="btn sm" data-x="gb-page">${esc(t('Get it on GameBanana'))}</button>`}</div>`).join('')}</div>
      <div class="acts" style="margin-top:6px">${have ? `<button type="button" class="btn danger" data-x="gb-remove"${busyNow ? ' disabled' : ''}>${esc(t('Remove'))}</button>` : ''}<button type="button" class="btn" data-x="gb-page">${esc(t('Open on GameBanana'))}</button><button type="button" class="btn" data-x="no">${esc(t('Close'))}</button></div>`;
    // Focus stays where it was, or goes to the first thing to press.
    const back = had && [...box.querySelectorAll('[data-x]')].find((b) => b.dataset.x + ':' + (b.dataset.file || '') === had && !b.disabled);
    if (back) back.focus({ preventScroll: true });
    else if (!m.contains(document.activeElement) || document.activeElement === document.body) { const f = box.querySelector('[data-x="gb-file"]:not([disabled]), [data-x="gb-page"], [data-x="no"]'); if (f) f.focus({ preventScroll: true }); }
  };
  draw();
  // While it installs, only the progress changes.
  const watch = setInterval(() => { if (!m.isConnected) return clearInterval(watch); const b = m.querySelector('.gb-prog'); if (b) b.textContent = prog(); }, 250);
  m.addEventListener('click', async (e) => {
    const im = e.target.closest('[data-gbimg]');
    if (im) { img = Number(im.dataset.gbimg); m.querySelector('.gb-hero').innerHTML = `<img src="${esc(modMedia(d.images[img]))}" alt="">`; m.querySelectorAll('[data-gbimg]').forEach((b) => b.classList.toggle('on', b === im)); return; }
    const x = e.target.closest('[data-x]');
    if (!x) return;
    if (x.dataset.x === 'gb-page') return invoke('open_url', { url: d.page }).catch(fail);
    if (x.dataset.x === 'gb-remove') { if (modBusy['gb:' + d.id]) return; await removeMod(id, 'gb:' + d.id); return draw(); }
    if (x.dataset.x === 'gb-file') {
      const p = gbInstallFile(id, d, Number(x.dataset.file), gbChooseDesk, said);
      draw();
      await p;
      if (m.isConnected) draw();
    }
  });
}
const modProg = {};
const gbFile = {};
T.event.listen('mod-progress', ({ payload: p }) => { modProg[p.id] = p.total ? Math.min(100, Math.floor((p.done / p.total) * 100)) : 0; });
let gbqTimer;
document.addEventListener('input', (e) => {
  if (!e.target.matches('[data-gbq]')) return;
  const id = e.target.dataset.gbq, g = gbState(id), v = e.target.value;
  clearTimeout(gbqTimer);
  gbqTimer = setTimeout(() => { g.q = v; gbLoad(id); }, 350);
});

async function loadDlHist() {
  try { S.dlHist = (await invoke('download_history')) || []; } catch { S.dlHist = S.dlHist || []; }
  if (S.view === 'downloads') render(true);
  if (window.tvRedraw) window.tvRedraw();
}
const took = (s) => (s < 60 ? tf('{n} sec', { n: Math.max(1, s) }) : tf('{n} min', { n: Math.round(s / 60) }));
// A setup step's time left, from how fast its pct has moved since `from` (stepEvent): said only after
// a few seconds and a bit of progress, so the first jumps don't promise too much. A step that sends
// no pct (Setting it up, a build that prints no progress) says nothing. A step whose pct hasn't
// moved for STEP_QUIET says it's taking longer than expected instead, until it moves again.
const STEP_QUIET = 120000;
function stepLeft(s, now = Date.now()) {
  const f = s && s.from;
  if (!f || !(s.pct < 1)) return '';
  if (s.pct > 0 && now - (s.moved || f.at) >= STEP_QUIET) return t('Taking longer than expected');
  const moved = s.pct - f.pct, secs = (now - f.at) / 1000;
  if (moved < 0.02 || secs < 5) return '';
  return tf('{time} left', { time: took(Math.max(1, Math.round((secs * (1 - s.pct)) / moved))) });
}
// A setup event merged into its step, desktop and Big Picture alike. `from`: where and when the
// time left counts from, started again when the pct goes back (Getting the extras can run several
// phases, each from 0). Not on a new text: a build prints one with every progress line, and the time
// left would never show. `moved`: when it last showed anything new, pct or text, for STEP_QUIET.
function stepEvent(prev, ev, now = Date.now()) {
  const pct = ev.pct || 0;
  const again = !prev || !prev.from || pct < (prev.pct || 0);
  const from = again ? { at: now, pct } : prev.from;
  const said = ev.text != null && ev.text !== prev?.text;
  const moved = again || said || pct !== prev.pct ? now : prev.moved || from.at;
  return Object.assign({}, prev, ev, { from, moved });
}
// (0.91) Each download's speed over its last minute and a half; its newest point gives the time left on Downloads.
// A short download barely drew a line with one point a second, so the speed is worked out here from
// the bytes each progress update brings (several a second), smoothed a little, and kept five times a
// second: a 3-second download draws a real curve.
const DLSPD = {};
const DL_STEP = 200, DL_KEEP = 450; // a point every 200 ms, a minute and a half of them
function noteSpeed(id, p) {
  const l = DLSPD[id] = DLSPD[id] || [], now = Date.now(), done = p.done || 0;
  const m = l.m || (l.m = { at: now, done, v: p.speed || 0 });
  const dt = now - m.at;
  if (done < m.done) { m.at = now; m.done = done; } // started over (a retry): measure from here
  else if (dt >= 120) {
    const got = (done - m.done) / (dt / 1000);
    m.v = m.v ? m.v * 0.55 + got * 0.45 : got;
    m.at = now;
    m.done = done;
  }
  const v = Math.round(m.v || p.speed || 0), slot = Math.floor(now / DL_STEP);
  if (l.length && slot === l.slot) l[l.length - 1] = v; else { l.push(v); l.slot = slot; }
  if (l.length > DL_KEEP) l.splice(0, l.length - DL_KEEP);
}
window.dlSpeedSeed = (id, list) => { DLSPD[id] = list.slice(-DL_KEEP); DLSPD[id].slot = Math.floor(Date.now() / DL_STEP); };
// A translated text as HTML, with the version an update goes to in the game page's update blue
// (.gs-new, as in its stats strip). Everything else in it is escaped.
function withNewVer(text, values, blue) {
  return esc(t(text)).replace(/\{(\w+)\}/g, (m, k) => {
    if (!(k in values)) return m;
    const v = esc(values[k]);
    return k === blue ? `<span class="gs-new">${v}</span>` : v;
  });
}
// What a download on Downloads will be, as HTML: the version an update goes to, else Install or
// Update, or the plugin's name.
function dlTarget(id) {
  const j = S.jobs[id] || {};
  if (j.plug) return esc((plugMan(j.plugin) || {}).name || t('Plugin'));
  if (S.library[id] && S.updates[id]) return withNewVer('Update to {tag}', { tag: S.updates[id] }, 'tag');
  return esc(S.library[id] ? t('Update') : t('Install'));
}
// A moving download's one line, as HTML, as in the mockup: "Update to v1.2.0 · 72 MB of 148 MB ·
// 48 MB/s · 2 sec left". Before and after the bytes come, what it's doing instead (Unpacking,
// Paused...). The speed is the measured one above, which moves less than the download's own.
function dlLine(id) {
  const j = S.jobs[id] || (S.paused || {})[id] || {};
  const what = dlTarget(id);
  if (!S.jobs[id]) return `${what} · ${esc(t('Paused'))}`;
  if (j.phase !== 'download' || !j.total) return `${what} · ${esc(progLabel(j)[0] || t('Getting ready'))}`;
  const l = DLSPD[id] || [];
  const speed = l[l.length - 1] || j.speed || 0;
  const parts = [tf('{done} of {total}', { done: fmtB(j.done), total: fmtB(j.total) })];
  if (speed) parts.push(tf('{speed}/s', { speed: fmtB(speed) }));
  const left = speed ? Math.max(0, j.total - j.done) / speed : 0;
  if (left) parts.push(tf('{time} left', { time: took(Math.max(1, Math.round(left))) }));
  return [what].concat(parts.map(esc)).join(' · ');
}
// Only that line changes while a download runs; the bar is paintProgress's.
function paintDlLine(id) {
  const el = document.querySelector(`[data-dl-phase="${CSS.escape(id)}"]`);
  if (el) el.innerHTML = dlLine(id);
}
// A build right after an update (#429's Build Again After Updates) on Downloads: how far its
// setup step is, from the builder's own progress (0 while it's still reading the copy).
function buildPct(id) {
  const ev = (S.setupJobs || {})[id] || {};
  return ev.step === 'extras' ? Math.round((ev.pct || 0) * 100) : 0;
}
// Every build running now: the one after an update, and any started from a game's page (Easy
// Setup's Set Up, Finish the Update's Build Now), watched in its window or hidden. Downloads lists
// them and the sidebar counts them. A game still downloading shows as its download.
function buildsNow() {
  const jobs = S.setupJobs || {};
  // Downloads shows downloads and builds only: a setup with no build step of its own (it reads and
  // checks the copy, and sets the game up) stays off it. A build after an update that hasn't sent
  // its first step yet counts.
  const isBuild = (id) => !jobs[id] || !!jobs[id].extras;
  const ids = [S.building, ...Object.keys(jobs)];
  return [...new Set(ids)].filter((id) => id && !S.jobs[id] && isBuild(id));
}
// The Downloading list's title says what's moving now: Downloading, Building, or both. A row waiting
// its turn doesn't change it; with nothing moving (all waiting or paused), what waits says it.
function dlTitle(builds, buildsWaiting) {
  const jobs = Object.values(S.jobs);
  const downloading = jobs.some((j) => j.phase !== 'queued');
  const active = downloading || builds.length > 0;
  const downloads = active ? downloading : jobs.length > 0 || Object.keys(S.paused || {}).length > 0;
  const building = active ? builds.length > 0 : buildsWaiting.length > 0;
  if (downloads && building) return t('Downloading and building');
  return building ? t('Building') : t('Downloading');
}
// A running setup on the game's page and Big Picture's button, said as Downloads says it: a build is
// Building the game, with its % once the build step runs; a setup with no build step of its own is
// Setting up. Before the build step the bar only moves (pct 0).
function setupProg(ev) {
  if (ev.step === 'queued') return { label: t('Waiting for the build before it'), pct: 0 };
  const pct = ev.step === 'extras' ? Math.min(100, Math.max(0, Math.round((ev.pct || 0) * 100))) : 0;
  return { label: ev.extras ? t('Building the game') : t('Setting up'), pct };
}
// The same in one line: "Building the game · 42%".
function setupLine(ev) {
  const sp = setupProg(ev);
  return sp.pct ? tf('Building the game · {pct}%', { pct: sp.pct }) : sp.label;
}
function buildLine(id) {
  if (setupWaits(id)) return t('Waiting for the build before it');
  const p = buildPct(id);
  return p ? tf('Building the game · {pct}%', { pct: p }) : t('Building the game');
}
// Its setup waits for the one before it to end: the core sets up one game at a time, in the order
// they were started (BuildLine in lib.rs), and says "queued" until its turn.
// A game of several finds its recomp's setup too, as its window and tile do.
function setupWaits(id) {
  const jobs = S.setupJobs || {};
  const job = jobs[id] || jobs[parentId(id)] || {};
  return job.step === 'queued';
}
// The id the setup that's on for a game goes by: its own, or its recomp's while the whole pack is set
// up. Its window, its progress and its Cancel go by that one, also from the page of one of its games.
function setupRunOf(id) {
  const jobs = S.setupJobs || {}, rid = parentId(id);
  return !jobs[id] && jobs[rid] ? rid : id;
}
// The build's row on Downloads, the desktop's and Big Picture's both (one may be drawn but hidden).
function paintBuildRow(id) {
  const key = CSS.escape(id);
  const p = buildPct(id);
  for (const line of $$(`[data-build-line="${key}"]`)) line.textContent = buildLine(id);
  for (const tr of $$(`[data-build-prog="${key}"] .track`)) {
    tr.classList.toggle('busy', !p);
    tr.querySelector('i').style.width = p + '%';
  }
}
// A build's bar in Big Picture's Downloads, its line under it like a download's.
function buildBar(id) {
  const p = buildPct(id);
  return `<div class="prog" data-build-prog="${esc(id)}"><div class="track${p ? '' : ' busy'}"><i style="width:${p}%"></i></div><div class="lbl"><span data-build-line="${esc(id)}">${esc(buildLine(id))}</span><span></span></div></div>`;
}
function dlPhase(id) {
  const j = S.jobs[id] || (S.paused || {})[id] || {};
  if (!S.jobs[id]) return t('Paused');
  return j.phase === 'download' && j.total ? tf('Downloading · {pct}%', { pct: pct(j) }) : progLabel(j)[0] || t('Getting ready');
}
// How the store checked one exact file, as one plain label: Safe (or Safe Update), Checking,
// Not verified, or Not Scanned for a file it never scanned. The store scans one file per system of a
// release, so the label is about the file the player has or is about to get, never the release: the
// core compares them (scans.rs). Safe carries VirusTotal's mark, the scanner the store uses; how many
// engines looked stays out of what players see.
// What's asked about (h): `id` and `tag`, the release; `file` and `sha256`, the file as its record
// has it (haveFile, wasFile), or `next: true` for the file an install would get (nextFile).
S.scans = S.scans || {};
const VT_MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10.87 12 0 22.68h24V1.32H0zm10.73 8.52H5.28l8.637-8.448L5.28 3.48H21.6z"/></svg>';
const scanAsk = new Map();
const SCAN_TIP = N_('Scanned before release and checked by the RecompStore team.');
const NOT_SCANNED_TIP = N_('The store hasn\'t scanned this file. That doesn\'t mean anything is wrong with it.');
const SCAN_AGAIN = 600e3;
// The file an installed game has.
const haveFile = (g) => ({ id: g.id, tag: g.tag, file: g.asset || '', sha256: g.sha256 || '' });
// The file a finished download got (a line of the history). One from before the history kept the
// file: the game's own when this was its newest download, else none, which reads Not Scanned (an
// older one may have been another build of the same release).
function wasFile(h) {
  const g = S.library[h.id];
  if (h.file || !g || g.tag !== h.tag) return h;
  const newest = (S.dlHist || []).find((x) => x.id === h.id);
  if (newest !== h) return h;
  return Object.assign({}, h, { file: g.asset || '', sha256: g.sha256 || '' });
}
// The file an install of the release `tag` gets. It's for the system of the build the player has
// (`had`), so what they have is part of the question.
const nextFile = (id, tag, more) => Object.assign({ id, tag, next: true, had: (S.library[id] || {}).asset || '' }, more);
// The file Install gets for a game that isn't installed: from the release the store let out.
const relFile = (a, more) => nextFile(a.id, storeTag(a) || a.version || '', more);
const scanKey = (h) => [h.id + '@' + h.tag, h.next ? 'next' : 'have', h.file || '', h.sha256 || h.had || ''].join('|');
// The label: { cls, ic, text, tip }, or null while it isn't known. Asked once; again at most every
// 10 minutes while the store is still checking (so an okay shows up), when it couldn't be asked, and
// for a file still to come (its developer may replace it).
function scanInfo(h) {
  const key = scanKey(h), got = S.scans[key], last = scanAsk.get(key) || 0;
  const waiting = !!got && got.check === 'wait';
  const again = (!got || waiting || h.next) && Date.now() - last > SCAN_AGAIN;
  if (again) {
    scanAsk.set(key, Date.now());
    askScan(h, key, waiting);
  }
  if (!got) return null;
  switch (got.check) {
    case 'ok': return { cls: 'ok', ic: VT_MARK, text: h.update ? t('Safe Update') : t('Safe'), tip: t(SCAN_TIP) };
    case 'wait': return { cls: 'wait', ic: '…', text: t('Checking'), tip: t(SCAN_TIP) };
    case 'bad': return { cls: 'bad', ic: '✕', text: t('Not verified'), tip: t(SCAN_TIP) };
    default: return { cls: 'none', ic: '–', text: t('Not Scanned'), tip: t(NOT_SCANNED_TIP) };
  }
}
async function askScan(h, key, force) {
  const ask = { id: h.id, tag: h.tag, file: h.file || null, sha256: h.sha256 || null, next: !!h.next, force };
  const got = await invoke('scan_info', ask).catch(() => null);
  if (!got || !got.check) return;
  const was = S.scans[key];
  S.scans[key] = got;
  if (was && was.check === got.check && was.link === got.link) return;
  for (const el of document.querySelectorAll(`[data-scan="${CSS.escape(key)}"]`)) el.outerHTML = scanPill(Object.assign({}, h, { plain: 'plain' in el.dataset, update: 'update' in el.dataset }));
  if (document.body.classList.contains('tv-on') && window.tvRefresh) window.tvRefresh();
}
// `plain`: never a button of its own, for a label inside something that's pressed as a whole.
function scanPill(h) {
  if (!h.tag) return '';
  const key = scanKey(h), info = scanInfo(h);
  const at = `data-scan="${esc(key)}"${h.plain ? ' data-plain' : ''}${h.update ? ' data-update' : ''}`;
  if (!info) return `<span ${at}></span>`;
  const link = info.cls === 'ok' && !h.plain ? String(S.scans[key].link || '') : '';
  const inner = `<i>${info.ic}</i>${esc(info.text)}`;
  if (/^https:\/\//.test(link)) return `<button type="button" class="scan-pill ok" ${at} data-act="scan-report" data-url="${esc(link)}" title="${esc(t('Open the VirusTotal report'))}">${inner}</button>`;
  const tip = info.cls === 'ok' ? t('Checked by the RecompStore team') : info.tip;
  return `<span class="scan-pill ${info.cls}" ${at} title="${esc(tip)}">${inner}</span>`;
}
// A Completed row's way to its patch notes: a quiet "i", so the list stays calm.
const INFO_I = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.6" r=".6" fill="currentColor"/></svg>';
// Recent's Built pill: the build after that update finished (Build Again After Updates, or Finish
// the Update). Its own colour, apart from the store's Safe pill.
const BUILT_I = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';
const BUILT_TIP = N_("Built again after this update, so it's ready to play.");
// A building row's Open: its game's page, with the build's window on top.
const OPEN_I = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-8.5 8.5M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/></svg>';
// Each game's newest download only (the history is newest first), like Steam: installing the same
// game three times is one row. Its older downloads fold under it on Downloads.
function latestPerGame(hist) {
  const seen = new Set();
  return hist.filter((h) => {
    if (seen.has(h.id)) return false;
    seen.add(h.id);
    return true;
  });
}
// The day a download finished, for Recent's day headers: today, yesterday, else the date.
// Calendar days, so last night at 23:50 is yesterday, not today.
function dayOf(ts) {
  const d = new Date(ts * 1000), now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return t('today');
  if (d.toDateString() === yesterday.toDateString()) return t('yesterday');
  const year = d.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return d.toLocaleDateString(curLocale(), { year, month: 'short', day: 'numeric' });
}
const clockOf = (ts) => new Date(ts * 1000).toLocaleTimeString(curLocale(), timeOpts({ hour: 'numeric', minute: '2-digit' }));
// What a finished download did, in a few words, as HTML: an update's new version in its blue.
function didWhat(h) {
  if (!h.update) return esc(tf('Installed {tag}', { tag: h.tag }));
  if (h.from) return withNewVer('Updated {from} → {to}', { from: h.from, to: h.tag }, 'to');
  return withNewVer('Updated to {tag}', { tag: h.tag }, 'tag');
}
// What Downloads' Check for Updates (checkAll) says now, the same on the desktop and in Big Picture:
// its look and its words. For a few seconds after a check, that nothing was found or that it failed.
// Updates it found show in the list with Update All, so then it's plain Check for Updates again.
function checkAllState() {
  const st = S.updBtn || {};
  if (st.busy) return { look: 'busy', label: t('Checking…') };
  if (st.bad) return { look: 'bad', label: t('Couldn\'t Check') };
  if (st.found === 0) return { look: 'ok', label: t('Up to Date') };
  return { look: '', label: t('Check for Updates') };
}
// Its icon for each look: refresh, a warning, a tick. While it checks, a spinner instead.
const CHECK_ALL_P = {
  '': '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  bad: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/>',
  ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
};
const checkAllIcon = (look, size = 16) => look === 'busy' ? '<span class="spinr" aria-hidden="true"></span>' : `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CHECK_ALL_P[look]}</svg>`;
// The desktop's button, in the Downloads header.
function checkAllBtn() {
  const { look, label } = checkAllState();
  const cls = look ? ' ' + look : '';
  // Kept while it checks, and the line kept even when empty: the button stays put.
  const when = checkedAgo();
  // Every label it can show, stacked in one spot with only the current one visible: the button is as
  // wide as the longest, so it doesn't change size between states, in any language. The icon sits
  // with the visible words, so the two can be centred together.
  const all = [t('Check for Updates'), t('Checking…'), t('Couldn\'t Check'), t('Up to Date')];
  const now = `<span class="now">${checkAllIcon(look)}<span class="w">${esc(label)}</span></span>`;
  const labels = all.map((l) => (l === label ? now : `<span class="ghost" aria-hidden="true">${esc(l)}</span>`)).join('');
  const btn = `<button type="button" class="btn sm${cls}" data-act="check-all"${look === 'busy' ? ' disabled' : ''}><span class="dl-checkall-l">${labels}</span></button>`;
  return `<div class="dl-checkall">${btn}<small>${esc(when)}</small></div>`;
}
// Downloads, one page: what's downloading or building (what's moving on top,
// then every one waiting), the game updates that are ready, what didn't finish, and Recent. The
// launcher's own update isn't here: it has its pill in the title bar.
function pageDownloads() {
  if (!S.dlHist) loadDlHist();
  const hist = S.dlHist || [];
  const act = Object.keys(S.jobs).concat(Object.keys(S.paused || {}).filter((id) => !S.jobs[id])), fails = S.recent.filter((r) => !S.jobs[r.id] && r.phase === 'error');
  const ups = Object.keys(S.updates).filter((id) => S.library[id] && !S.jobs[id] && !(S.paused || {})[id]);
  const appOf = (id) => { const pj = S.jobs[id] && S.jobs[id].plug ? S.jobs[id] : null; return pj ? { id, name: pj.name, plug: pj } : byId(id) || { id, name: S.library[id]?.name || id }; };
  // A row's picture: the game's wide art when it has some (like Steam's), else its cover.
  const wide = (id, w = 320) => { const a = appOf(id); if (a.plug) { const pm = plugMan(a.plug.plugin); return `<span class="cap ph plug-ph">${pm ? plugIcon(pm, pm.icon) : PUZZLE}</span>`; }
    return a.hero ? pic(thumbOf(a.hero, w), 'cap') : a.cover ? `<span class="cap cov">${pic(thumbOf(a.cover, 160))}</span>` : '<span class="cap ph"></span>'; };
  // Downloading: one list. What's moving comes first (downloads, then a build right after an
  // update), then everything waiting its turn as a quiet row. Cancel is the ✕ on each row.
  const xBtn = (id, act = 'cancel') => { const j = S.jobs[id] || {};
    return `<button type="button" class="btn sm sq" data-act="${act}" data-id="${esc(id)}" aria-label="${esc(t('Cancel'))}" title="${esc(t('Cancel'))}"${j.phase === 'unpack' ? ' disabled' : ''}>${XS}</button>`; };
  // The store's check of the version a row is getting (an update's new one; a build's, the one it
  // just downloaded), as on Updates ready. A first install doesn't know its version here yet.
  const pillOf = (id, tag) => scanPill(nextFile(id, tag, { update: true }));
  const nameLine = (id, tag, pill = pillOf(id, tag)) => `<div class="dl-name"><b>${esc(appOf(id).name)}</b>${pill}</div>`;
  const nextTag = (id) => (S.library[id] ? S.updates[id] : '');
  const movingRow = (id) => { const held = !S.jobs[id];
    const two = held ? `<button type="button" class="btn main sm" data-act="dl-resume" data-id="${esc(id)}">${esc(t('Resume'))}</button>` : canPause(id) ? `<button type="button" class="btn sm" data-act="dl-pause" data-id="${esc(id)}">${esc(t('Pause'))}</button>` : '';
    return `<div class="dl-row dl-moving">${wide(id)}<div class="mid">${nameLine(id, nextTag(id))}<span class="dl-phase" data-dl-phase="${esc(id)}">${dlLine(id)}</span>${progress(id)}</div>${two}${xBtn(id)}</div>`; };
  // A build for an update has the pill of the file it builds from; a first Easy Setup has none.
  const builtFile = (id) => (S.library[id] && (id === S.building || updateBuildDue(id)) ? scanPill(Object.assign(haveFile(S.library[id]), { update: true })) : '');
  // Only a build that has sent its first step has Open: before that (waiting its turn, or a build
  // after an update just starting) it has no window to show. That first step redraws the row.
  const openBtn = (id) => (!(S.setupJobs || {})[id] ? '' : `<button type="button" class="btn sm sq" data-act="build-open" data-id="${esc(id)}" aria-label="${esc(t('Open'))}" title="${esc(t('Open'))}">${OPEN_I}</button>`);
  const buildRow = (id) => { const p = buildPct(id);
    return `<div class="dl-row dl-moving">${wide(id)}<div class="mid">${nameLine(id, '', builtFile(id))}<span class="dl-phase" data-build-line="${esc(id)}">${esc(buildLine(id))}</span><div class="prog" data-build-prog="${esc(id)}"><div class="track${p ? '' : ' busy'}"><i style="width:${p}%"></i></div></div></div>${openBtn(id)}${xBtn(id, 'build-cancel')}</div>`; };
  const quietRow = (id, sub, act) => { const a = appOf(id);
    return `<div class="dl-row dl-q">${wide(id)}<div class="mid"><b>${esc(a.name)}</b><span class="dl-sub"><span>${sub}</span>${pillOf(id, nextTag(id))}</span></div><span class="dl-state">${esc(t('Queued'))}</span>${xBtn(id, act)}</div>`; };
  // An update held back for the build before it says so; any other waiting download says what
  // it'll be.
  const waitingRow = (id) => { const sub = S.jobs[id].held ? `${dlTarget(id)} · ${esc(t('Waiting for the build before it'))}` : dlTarget(id);
    return quietRow(id, sub, 'cancel'); };
  const waits = (id) => !!S.jobs[id] && S.jobs[id].phase === 'queued';
  // A queued game whose build is already running (started from its page) shows as building.
  const building = buildsNow();
  const buildWaiting = S.buildQ.filter((id) => !S.jobs[id] && !building.includes(id));
  const dlRows = act.filter((id) => !waits(id)).map(movingRow).concat(building.map(buildRow), act.filter(waits).map(waitingRow), buildWaiting.map((id) => quietRow(id, esc(t('Waiting to build')), 'build-cancel'))).join('');
  const dlCount = act.length + building.length + buildWaiting.length;
  const pauseBtn = Object.keys(S.jobs).some(canPause) ? `<button type="button" class="btn sm" data-act="dl-pause-all">${esc(t('Pause all'))}</button>` : '';
  const upRows = ups.map((id) => { const a = appOf(id);
    // The pill is the new version's check, so the player sees it before they download it.
    return `<div class="dl-row link" data-act="open" data-id="${esc(id)}">${wide(id)}<div class="mid"><b>${esc(a.name)}</b><span class="dl-sub"><span>${withNewVer('{from} → {to}', { from: S.library[id].tag || '?', to: S.updates[id] }, 'to')}</span>${pillOf(id, S.updates[id])}</span></div><button type="button" class="btn main sm" data-act="install" data-id="${esc(id)}">${DOWN}${esc(t('Update'))}</button></div>`; }).join('');
  // Try again starts the same download again: the folder, the version and the build the player
  // picked. An update is asked for as usual: a newer one may be on offer by now.
  const againAct = (r) => ((S.dlArgs || {})[r.id] && !r.update ? 'dl-again' : 'install');
  const failRows = fails.map((r) => { const a = appOf(r.id);
    return `<div class="dl-row bad">${wide(r.id)}<div class="mid"><b>${esc(a.name)}</b><span class="err">${esc(t(r.msg))}</span></div>${S.updates[r.id] && S.library[r.id] ? `<button type="button" class="btn sm" data-act="skip-ver" data-id="${esc(r.id)}">${esc(t('Skip This Version'))}</button>` : ''}<button type="button" class="btn sm" data-act="${againAct(r)}" data-id="${esc(r.id)}">${esc(t('Try again'))}</button></div>`; }).join('');
  // Recent: each game once, with its newest install or update, under the day it happened. Its
  // older downloads aren't listed (its Updates tab has every release). Clearing only hides
  // what's listed.
  const ui = S.settings.ui || {};
  const kept = hist.filter((h) => (h.when || 0) > (ui.dl_cleared || 0));
  const shown = latestPerGame(kept).slice(0, 40);
  const builtAfter = ui.built_after || {};
  const builtPill = (h) => (h.update && builtAfter[h.id] === h.tag ? `<span class="scan-pill built" title="${esc(t(BUILT_TIP))}">${BUILT_I}${esc(t('Built'))}</span>` : '');
  const recentRow = (h) => {
    const a = appOf(h.id), inst = S.library[h.id];
    // Patch Notes opens the game's Updates tab, where the newest release's notes start open. A
    // local build has no releases, so no button (its space keeps rows lined up).
    const hasNotes = !!(byId(h.id) || {}).repo && !(inst && inst.local);
    const notes = hasNotes ? `<button type="button" class="dl-notes" data-act="upd-game" data-id="${esc(h.id)}" aria-label="${esc(t('Patch Notes'))}" title="${esc(t('Patch Notes'))}">${INFO_I}</button>` : '<span class="dl-notes" aria-hidden="true"></span>';
    const link = byId(h.id) || inst ? ` link" data-act="open" data-id="${esc(h.id)}` : '';
    // Only the store's check of the file: every download is checked against its checksum, so saying
    // so on each row is noise.
    return `<div class="dl-row${link}">${wide(h.id)}<div class="mid"><b>${esc(a.name || h.name)}</b><span class="dl-sub"><span>${didWhat(h)}</span>${scanPill(wasFile(h))}${builtPill(h)}</span></div><span class="dl-time">${esc(clockOf(h.when))}</span>${notes}</div>`;
  };
  let day = '';
  const recentRows = shown.map((h) => {
    const label = dayOf(h.when);
    const head = label === day ? '' : `<div class="dl-day">${esc(label)}</div>`;
    day = label;
    return head + recentRow(h);
  }).join('');
  const nothing = !dlCount && !ups.length && !fails.length && !shown.length;
  const n = (k) => `<span class="dl-n">${k}</span>`;
  const shelf = (title, count, extra, rows) => `<section class="shelf"><div class="shelf-h"><h2>${esc(title)}${n(count)}</h2>${extra}</div><div class="dl-list">${rows}</div></section>`;
  const updateAll = ups.length > 1 ? `<button type="button" class="btn sm" data-act="update-all">${DOWN}${esc(t('Update all'))}</button>` : '';
  const clear = shown.length ? `<button type="button" class="btn sm" data-act="dl-clear" data-k="dl_cleared">${esc(t('Clear history'))}</button>` : '';
  return `<div class="page dl-page" style="max-width:1100px"><div class="head"><div><h1>${esc(t('Downloads'))}</h1><p>${esc(t('Each download is matched against GitHub\'s checksum. The label says how the store checked that file.'))}</p></div>${checkAllBtn()}</div>
    ${dlRows ? shelf(dlTitle(building, buildWaiting), dlCount, pauseBtn, dlRows) : ''}
    ${upRows ? shelf(t('Updates ready'), ups.length, updateAll, upRows) : ''}
    ${failRows ? shelf(t('Didn\'t finish'), fails.length, '', failRows) : ''}
    ${shown.length ? shelf(t('Recent'), shown.length, clear, recentRows) : ''}
    ${nothing ? `<div class="empty"><h2>${esc(t('No downloads'))}</h2><p>${esc(t('Games you install or update show their progress here.'))}</p></div>` : ''}</div>`;
}

const relKey = (tag) => String(tag || '').replace(/^v/i, '').toLowerCase();
// The drawer arrow shared by a game's Updates tab, Settings → Changelog and Downloads' Recent.
const CHEV_D = '<svg class="upd-chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// Settings → Changelog: the launcher's own releases from its GitHub, as the same drawers as a
// game's Updates tab. Ten at first, Show More adds ten older ones at a time (GitHub gives the
// newest 30).
const SELF_REPO = 'elripalda/RecompLauncher';
const CHANGELOG_STEP = 10;
function changelogPage() {
  const r = S.rels[SELF_REPO];
  if (!r) loadRels(SELF_REPO);
  const list = r && !r.loading ? r.list.filter((x) => !x.draft) : [];
  const shown = list.slice(0, S.clShown || CHANGELOG_STEP);
  let inner = '';
  if (!r || r.loading) inner = `<p class="muted cl-msg">${esc(t('Loading the notes…'))}</p>`;
  else if (r.error) inner = `<p class="muted cl-msg">${esc(t(r.error))}</p>`;
  else if (!list.length) inner = `<p class="muted cl-msg">${esc(t('No notes for this one.'))}</p>`;
  else inner = shown.map((x, n) => selfRelDrawer(x, n)).join('');
  const more = list.length > shown.length ? `<div class="cl-more"><button type="button" class="btn sm" data-act="cl-more">${esc(t('Show more'))}</button></div>` : '';
  const check = `<button type="button" class="btn sm" data-act="about-update">${esc(t('Check for Updates'))}</button>`;
  return `<section class="set-group"><div class="set-gh"><h3>${esc(t('Changelog'))}</h3>${check}</div>
    <p class="set-note cl-note">${esc(t('Every version of RecompLauncher and what changed in it.'))}</p>
    <div class="card rels">${inner}</div>${more}</section>`;
}
// One launcher version as a drawer. The newest says Latest version and starts open; the one this
// PC runs says Installed. What the player opens or closes stays that way (S.relOpen, as in a game's
// Updates tab, with toggleRel).
function selfRelDrawer(x, n) {
  S.relOpen = S.relOpen || {};
  const key = `self@${x.tag_name}`;
  const open = key in S.relOpen ? S.relOpen[key] : n === 0;
  const latest = n === 0 ? `<span class="ai-tag latest">${esc(t('Latest version'))}</span>` : '';
  const mine = relKey(x.tag_name) === relKey(S.version) ? `<span class="ai-tag inst">${esc(t('Installed'))}</span>` : '';
  const tags = latest || mine ? `<span class="rel-tags">${latest}${mine}</span>` : '';
  const title = x.name || `RecompLauncher ${verName(x.tag_name)}`;
  const notes = x.body ? md(x.body, true, { foldTables: true }) : `<p class="muted">${esc(t('No notes for this one.'))}</p>`;
  const head = `<button type="button" class="rel-t" data-act="rel" aria-expanded="${open}"><span class="rel-name">${tags}<span class="rel-line"><h3 title="${esc(title)}">${esc(title)}</h3></span></span><span class="when">${esc(date(x.published_at))}</span></button>`;
  const chev = `<button type="button" class="rel-chev" data-act="rel" tabindex="-1" aria-hidden="true">${CHEV_D}</button>`;
  return `<div class="rel${open ? ' open' : ''}" data-key="${esc(key)}"><div class="rel-h">${head}${chev}</div>
    <div class="rel-body"${open ? '' : ' inert'}><div class="rel-in"><div class="md">${notes}</div></div></div></div>`;
}

// ---------- developer tools: a local build and what the launcher makes of its recomplauncher.json ----------
async function devAdd() {
  const p = await pickFile({ title: t('Your recomp\'s folder'), directory: true }).catch(fail);
  if (!p) return;
  try {
    const g = await invoke('dev_add', { path: typeof p === 'string' ? p : p.path });
    // A new list, so the Library measures this one's folder too (measureGames).
    S.library = { ...S.library, [g.id]: g };
    await renewSupport();
    toast(tf('Added {name} as a local build.', { name: g.name }));
    S.nextTab = 'dev';
    go('game', g.id);
  } catch (e) { fail(e); }
}
async function devCheck(id, loud) {
  S.dev[id] = 'loading';
  if (S.view === 'game' && S.arg === id && S.tab === 'dev') showTab('dev');
  try { S.dev[id] = await invoke('dev_check', { id }); } catch (e) { S.dev[id] = { error: String(e && e.message ? e.message : e), items: [], level: 0, source: 'none' }; }
  // Its files can change with nothing in its record to show it.
  if (S.supAt) delete S.supAt[id];
  await renewSupport();
  forgetSetup(id);
  loadSetup(id);
  if (loud) toast(t('Checked it again.'));
  if (S.view === 'game' && S.arg === id && S.tab === 'dev') showTab('dev');
}
// What Developer Tools calls the setup's flow and what it can do.
const FLOW_NAME = { launch: [N_('Launches With the Player\'s Copy'), N_('The game gets the player\'s disc or files when it starts. Nothing runs before Play.')], prepare: [N_('Needs a One-Time Step'), N_('A step runs once before Play (importing or recompiling from the player\'s copy).')], '': [N_('Plays as It Is'), N_('It doesn\'t ask the player for anything.')] };
const CAP_NAME = { settings: N_('Launcher Settings'), verify: N_('Known-Dump Check'), inputs: N_('More Than One File'), saves: N_('Says Where It Saves') };
const DEV_MARK = { ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', warn: '<path d="M12 8v5M12 16.5v.01"/>', err: '<path d="m7 7 10 10M17 7 7 17"/>' };
function devTab(a) {
  const id = a.id, g = S.library[id], r = S.dev[id];
  if (r === undefined) { devCheck(id); return `<div class="stack"><div class="card"><p class="muted" style="margin:0">${esc(t('Checking…'))}</p></div></div>`; }
  if (r === 'loading') return `<div class="stack"><div class="card"><p class="muted" style="margin:0">${esc(t('Checking…'))}</p></div></div>`;
  const flow = FLOW_NAME[r.flow || ''] || FLOW_NAME[''];
  const src = { appimage: t('The manifest inside the AppImage'), folder: t('Your recomplauncher.json'), release: t('Your release\'s file, as recomplauncher.com read it'), ours: t('RecompLauncher\'s profile for this game'), none: t('No file yet') }[r.source] || '';
  const errs = r.items.filter((x) => x.level === 'err').length, warns = r.items.filter((x) => x.level === 'warn').length;
  return `<div class="stack">
    <div class="card dev-head"><div class="dev-sum"><span class="kick">${esc(t('Local build'))}</span><h3>${esc(src)}</h3>
      <p class="muted">${esc(r.error ? t('The file has a problem. Players would get none of it.') : errs ? tn(errs, '1 problem to fix.', '{n} problems to fix.') : warns ? tn(warns, 'Works, with 1 thing worth a look.', 'Works, with {n} things worth a look.') : t('Everything checks out.'))}</p></div>
      <div class="acts"><button type="button" class="btn main" data-act="dev-check" data-id="${esc(id)}">${esc(t('Check again'))}</button>${r.has_file ? `<button type="button" class="btn" data-act="dev-file" data-id="${esc(id)}">${esc(t('Open the folder'))}</button>` : `<button type="button" class="btn" data-act="dev-starter" data-id="${esc(id)}">${esc(t('Make a starter file'))}</button>`}</div></div>
    <div class="dev-sum2"><div class="card"><span class="kick">${esc(t('Setup'))}</span><b>${esc(t(flow[0]))}</b><p class="muted">${esc(t(flow[1]))}</p></div>
      <div class="card"><span class="kick">${esc(t('What It Can Do'))}</span>${(r.caps || []).length ? `<div class="dev-caps">${r.caps.map((c) => `<span class="dev-cap">${esc(t(CAP_NAME[c] || c))}</span>`).join('')}</div>` : `<p class="muted">${esc(t('Nothing more yet.'))}</p>`}</div></div>
    ${r.error ? `<div class="card dev-err"><h3>${esc(t('It can\'t be read'))}</h3><p class="mono">${esc(r.error)}</p></div>` : ''}
    ${r.items.length ? `<div class="card dev-list">${r.items.map((x) => `<div class="dev-item ${x.level}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DEV_MARK[x.level]}</svg><div><b>${esc(x.text)}</b>${x.detail ? `<span>${esc(x.detail)}</span>` : ''}</div></div>`).join('')}</div>` : ''}
    ${r.converted ? `<div class="card"><h3 style="margin-bottom:8px">${esc(t('In Today\'s Format'))}</h3><p class="muted" style="margin:0 0 12px">${esc(t('Your file with game moved into inputs, and what the launcher ignores now left out. Use it in your next release.'))}</p><pre class="dev-json">${esc(r.converted)}</pre><div class="acts"><button type="button" class="btn" data-act="dev-copy-json" data-id="${esc(id)}">${esc(t('Copy'))}</button></div></div>` : ''}
    <div class="card"><h3 style="margin-bottom:8px">${esc(t('Try it like a player'))}</h3>
      <p class="muted" style="margin:0 0 14px">${esc(t('Set it up with your own disc, change its settings, then press Play. Change the file and press Check again: the launcher reads it fresh each time.'))}</p>
      <div class="acts"><button type="button" class="btn" data-act="setup" data-id="${esc(id)}">${esc(t('Easy Setup'))}</button><button type="button" class="btn" data-act="tab" data-tab="settings"${hasSettings(id) ? '' : ' disabled'}>${esc(t('Settings'))}</button><button type="button" class="btn" data-act="url" data-url="https://recompstore.com/hub?tab=docs">${esc(t('The developer guide'))}</button></div></div>
    <p class="muted dev-path">${esc(g ? g.path : '')}</p>
  </div>`;
}

// Settings: a list of sections down the side, one section at a time beside it.
const SET_ICONS = {
  playing: '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z"/>',
  report: '<path d="M5 21V4.5"/><path d="M5 4.5h11l-2 4 2 4H5"/>',
  account: '<circle cx="12" cy="8.5" r="3.6"/><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/>',
  reviews: '<path d="M5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-5 4v-4h.5A1.5 1.5 0 0 1 4 14.5v-9A1.5 1.5 0 0 1 5.5 4z"/><path d="m12 6.8 1.1 2.2 2.4.4-1.7 1.7.4 2.4-2.2-1.2-2.2 1.2.4-2.4-1.7-1.7 2.4-.4z"/>',
  general: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  library: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H10l2 2.5h7.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  updates: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5"/>',
  bring: '<path d="M12 3v11M7.5 9.5 12 14l4.5-4.5"/><path d="M4 14v4.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V14"/>',
  look: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17M12 3.5a8.5 8.5 0 0 1 0 17" fill="currentColor"/>',
  bigpicture: '<rect x="2.5" y="4.5" width="19" height="13" rx="2.5"/><path d="M8 21h8"/><path d="m10.5 8.5 4 2.5-4 2.5z" fill="currentColor"/>',
  pads: '<path d="M7 9h10a4 4 0 0 1 3.9 4.9l-.8 3.4a2 2 0 0 1-3.5.8L15 16H9l-1.6 2.1a2 2 0 0 1-3.5-.8l-.8-3.4A4 4 0 0 1 7 9z"/><path d="M8.5 11.5v3M7 13h3"/>',
  pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  dev: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  support: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
  changelog: '<path d="M6 3h8.5L19 7.5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M8.5 12.5h7M8.5 16.5h7"/>',
  plugins: '<path d="M10 4.5a2 2 0 0 1 4 0V6h4a1 1 0 0 1 1 1v4h-1.5a2 2 0 0 0 0 4H19v4a1 1 0 0 1-1 1h-4v-1.5a2 2 0 0 0-4 0V20H6a1 1 0 0 1-1-1v-4h1.5a2 2 0 0 0 0-4H5V7a1 1 0 0 1 1-1h4z"/>',
  beta: '<path d="M9.5 3h5M10 3v6.2L4.8 18.1A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-2.9L14 9.2V3"/><path d="M7.2 14h9.6"/>',
  network: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5z"/>',
};
// Hide the Site's Name (ech.rs): how the launcher's own sites are asked on a network that blocks
// them by name. The same three choices as Big Picture's Networking.
const HIDE_NAME = [['', N_('Automatic')], ['always', N_('Always')], ['never', N_('Never')]];
const HIDE_NAME_NOTE = N_('For networks that block the launcher\'s sites by name. To hide the name, the launcher can ask Cloudflare and Google for the site\'s key. Automatic does that only when the usual way is blocked.');
function hideNameRow() {
  const now = HIDE_NAME.some(([k]) => k === S.settings.hide_name) ? S.settings.hide_name : '';
  const pick = HIDE_NAME.map(([k, n]) => `<button type="button" role="radio" aria-checked="${now === k}" data-act="hide-name" data-k="${k}">${esc(t(n))}</button>`).join('');
  return `<div class="set-row"><div class="k"><b>${esc(t('Hide the Site\'s Name'))}</b><span>${esc(t(HIDE_NAME_NOTE))}</span></div><div class="seg" role="radiogroup" aria-label="${esc(t('Hide the Site\'s Name'))}">${pick}</div></div>`;
}
// Settings → Networking: how the site is reached on a network that blocks it by name, and the proxy
// every request goes through (the list, GitHub, downloads, the website). Off, the system's
// (HTTPS_PROXY / ALL_PROXY), or the player's own address. The password is sealed by the core and
// never comes back here.
function networkGroup(group, row, st) {
  const mode = S.proxyMode || st.proxy || 'system';
  const custom = mode === 'custom';
  const pick = `<select class="sel" data-act="proxy-mode" aria-label="${esc(t('Proxy'))}">${[['off', t('Off')], ['system', t('Use the System Proxy')], ['custom', t('Custom')]].map(([k, n]) => `<option value="${k}"${mode === k ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  const fields = custom ? `<div class="set-row proxy-row"><div class="k"><b>${esc(t('Proxy Address'))}</b><span>${esc(t('http, https or socks5, like http://127.0.0.1:7890 or socks5://host:1080. User and password are optional.'))}</span></div>
    <span class="acts proxy-fields"><input class="field sm" id="proxy-url" type="text" autocomplete="off" spellcheck="false" placeholder="http://127.0.0.1:7890" value="${esc(st.proxy_url || '')}" aria-label="${esc(t('Proxy Address'))}"><input class="field sm" id="proxy-user" type="text" autocomplete="off" spellcheck="false" placeholder="${esc(t('User'))}" value="${esc(st.proxy_user || '')}" aria-label="${esc(t('User'))}"><input class="field sm" id="proxy-pass" type="password" autocomplete="off" placeholder="${esc(st.proxy_pass ? '••••••' : t('Password'))}" aria-label="${esc(t('Password'))}"><button type="button" class="btn sm main" data-act="proxy-save">${esc(t('Save'))}</button></span></div>` : '';
  return group(t('Networking'), hideNameRow() + row(t('Proxy'), t('Where the launcher\'s requests go: the list, GitHub, downloads and the website. Use one if GitHub can\'t be reached from your network.'), pick) + fields);
}
// Settings → Updates and Downloads starts with the launcher's own updates, apart from the games':
// the version you're on (or the one that's ready), and its two switches. An install that can't put a
// new version in its own place (a Flatpak, a .deb) has no switch to update itself.
function selfUpdatesGroup(group, row, sw, ui) {
  const ready = S.launcherUpd && S.launcherUpd.version;
  const check = ready
    ? row(tf('RecompLauncher {version} is ready', { version: verName(S.launcherUpd.version) }), tf('You\'re on {version}.', { version: verName(S.version) }), `<button type="button" class="btn sm main" data-act="self-upd-open">${esc(t('Update Now'))}</button>`)
    : row(t('Check for Updates'), tf('You\'re on {version}.', { version: verName(S.version) }), `<button type="button" class="btn sm main" data-act="about-update">${esc(t('Check now'))}</button>`);
  const auto = !S.updatesItself ? '' : row(t('Update RecompLauncher Automatically'), t('A new version installs when the launcher opens, without asking first. Off: the launcher asks you with its update window.'), sw('self_auto_update', ui.self_auto_update, t('Update RecompLauncher Automatically'), 'ui-toggle'));
  const news = row(t('Show What\'s New After an Update'), t('A small card the first time a new version opens. Off: the notes stay in Settings → Changelog.'), sw('whats_new_off', !ui.whats_new_off, t('Show What\'s New After an Update'), 'ui-toggle'));
  return group(t('RecompLauncher Updates'), check + auto + news);
}
// The shared NVIDIA DLSS file, when the launcher keeps one: removing it affects every game that uses it.
function dlssGroup(group, row) {
  if (S.dlssState === undefined) { S.dlssState = null; invoke('dlss_state').then((v) => { S.dlssState = v; if (S.view === 'settings' && S.setTab === 'library') setSection('library', false); }).catch(() => {}); }
  if (!S.dlssState || !S.dlssState.have) return '';
  return group(t('NVIDIA DLSS'), row(t('Remove NVIDIA DLSS File'), t('Every game that uses it plays without DLSS until it\'s downloaded again, which happens when one next needs it. A DLSS file a game ships itself is never touched.'), `<button type="button" class="btn sm danger" data-act="dlss-remove">${esc(t('Remove'))}</button>`));
}
async function saveProxy(mode) {
  const url = ($('#proxy-url') || {}).value || '', user = ($('#proxy-user') || {}).value || '', passEl = $('#proxy-pass');
  const pass = passEl && passEl.value ? passEl.value : (user ? null : '');
  try {
    const r = await invoke('set_proxy', { mode, url, user, pass });
    Object.assign(S.settings, { proxy: mode, proxy_url: url.trim(), proxy_user: user, proxy_pass: r.has_pass ? 'sealed' : '' });
    S.proxyMode = null;
    toast(mode === 'off' ? t('Proxy off.') : mode === 'system' ? (r.shown ? tf('Using the system proxy, {proxy}.', { proxy: r.shown }) : t('Using the system proxy. None is set right now.')) : tf('Using the proxy {proxy}.', { proxy: r.shown || url }));
    if (S.view === 'settings') setSection('network', false);
  } catch (e) { fail(e); }
}
const SET_SECTIONS = [['general', N_('General')], ['report', N_('Report a Problem')], ['beta', N_('Beta')], ['account', N_('Account')], ['reviews', N_('Reviews')], ['library', N_('Games and folders')], ['bring', N_('Bring Your Games')], ['updates', N_('Updates and downloads')], ['network', N_('Networking')], ['playing', N_('While Playing')], ['look', N_('Appearance')], ['bigpicture', N_('Big Picture mode')], ['plugins', N_('Plugins')], ['pads', N_('Controllers')], ['pc', N_('Your PC')], ['dev', N_('Developers')], ['changelog', N_('Changelog')], ['support', N_('Support Us')], ['about', N_('About')]];
// Microsoft's Visual C++ runtime, installed by the launcher (its installer's own small window
// shows the progress, and Windows may ask for permission).
let vcBusy = false;
async function installVcredist() {
  if (vcBusy) return;
  vcBusy = true;
  toast(t('Getting the Visual C++ runtime from Microsoft…'));
  try {
    const r = await invoke('install_vcredist');
    toast(r === 'restart' ? t('The Visual C++ runtime is installed. Restart your PC to finish, then play again.') : r === 'already' ? t('The Visual C++ runtime is already on this PC, so it\'s missing something else. Troubleshoot on its page says what.') : t('The Visual C++ runtime is installed. Play again.'));
  } catch (e) { fail(e); }
  vcBusy = false;
}
// GE-Proton on Linux: what Windows recomps start through now, and the newest GE-Proton in one press.
function geRow(row) {
  if (S.os !== 'linux') return '';
  if (!S.protonNow && !S.protonAsked) { S.protonAsked = true; invoke('proton_now').then((r) => { S.protonNow = r; if (S.view === 'settings') setSection(S.setTab); }).catch(() => {}); }
  const now = S.protonNow || {}, busy = S.geBusy;
  const say = !S.protonNow ? t('Checking what this PC has…')
    : now.ge ? tf('Windows recomps play through {name}. Check for a newer one now and then.', { name: now.runner })
    : now.runner ? tf('Windows recomps play through {name} now. GE-Proton runs more of them, and it\'s free.', { name: now.runner })
    : t('Nothing on this PC can run Windows recomps yet. GE-Proton is free and takes a minute.');
  const label = busy ? (busy.phase === 'download' && busy.total ? tf('Downloading {pct}%', { pct: Math.floor(busy.done / busy.total * 100) }) : t('Unpacking…')) : now.ge ? t('Check for a Newer One') : t('Install GE-Proton');
  return row(t('GE-Proton'), say, `<button type="button" class="btn sm" data-act="ge-proton"${busy ? ' disabled' : ''}>${esc(label)}</button>`)
    // umu-run's Steam runtime half downloaded (a checksum failure, parts missing): Windows recomps
    // won't start through it until it's downloaded again.
    + (now.umu_broken ? row(t('Steam Runtime for umu-run'), t('It didn\'t finish downloading, so Windows recomps can\'t start through umu-run. Repair it and it downloads again when a game next starts.'), `<button type="button" class="btn sm main" data-act="umu-repair">${esc(t('Repair Runtime'))}</button>`) : '');
}
async function geInstall() {
  if (S.geBusy) return;
  S.geBusy = { phase: 'download', done: 0, total: 0 };
  if (S.view === 'settings') setSection(S.setTab);
  const was = (S.protonNow || {}).runner;
  try {
    const tag = await invoke('ge_proton_install');
    S.protonNow = await invoke('proton_now').catch(() => S.protonNow);
    toast(tag === was ? tf('{name} is the newest. You\'re all set.', { name: tag }) : tf('{name} is installed. Windows recomps play through it now.', { name: tag }));
  } catch (e) { fail(e); }
  S.geBusy = null;
  if (S.view === 'settings') setSection(S.setTab);
}
T.event.listen('ge_progress', ({ payload: p }) => {
  if (!S.geBusy) return;
  const pct = (x) => (x.total ? Math.floor(x.done / x.total * 100) : -1);
  const moved = pct(p) !== pct(S.geBusy) || p.phase !== S.geBusy.phase;
  S.geBusy = p;
  if (moved && S.view === 'settings') { const b = document.querySelector('[data-act="ge-proton"]'); if (b) b.textContent = p.phase === 'download' && p.total ? tf('Downloading {pct}%', { pct: pct(p) }) : t('Unpacking…'); }
});
// 3:30 in the afternoon, the way each clock shows it, so the choices explain themselves.
const clockSample = (c) => new Date(2000, 0, 1, 15, 30).toLocaleTimeString(curLocale(), c ? { hour: 'numeric', minute: '2-digit', hourCycle: c === '24' ? 'h23' : 'h12' } : { hour: 'numeric', minute: '2-digit' });
const CLOCKS = [['', N_('Same as the language ({time})')], ['12', N_('12-hour ({time})')], ['24', N_('24-hour ({time})')]];
function clockSelect(cur) {
  const opts = CLOCKS.map(([c, label]) => `<option value="${c}"${(cur || '') === c ? ' selected' : ''}>${esc(tf(label, { time: clockSample(c) }))}</option>`).join('');
  return `<select class="sel" data-act="clock" aria-label="${esc(t('Clock'))}">${opts}</select>`;
}
// Settings' lists of folders (the Recomp Library's and the ROMs'), drawn the same way: what the list
// is for under its heading, then each folder as a row with its actions as icon buttons (shown while
// the row is pointed at or has focus, always on touch screens and in Big Picture), and the way to
// add one as the list's last row.
// g: { title, note, items: [{ path, meta, def, acts: [{ act, label, icon, path?, n?, danger? }] }],
// add: { act, label, also? }, extra (header buttons), tail (under the card), foot (a line under
// it), more (rows for a card under it) }.
const plSvg = (k, s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MI[k] || ''}</svg>`;
const plIconBtn = (a, path) => `<button type="button" class="btn sm icon${a.danger ? ' danger' : ''}" data-act="${a.act}" data-path="${esc(a.path || path)}"${a.n != null ? ` data-n="${a.n}"` : ''} aria-label="${esc(a.label)}" title="${esc(a.label)}">${plSvg(a.icon)}</button>`;
const plRow = (it) => `<div class="pl-row"><div class="pl-k"><div class="pl-p"><b class="path" title="${esc(it.path)}">${esc(it.path)}</b>${it.def ? `<span class="tag pl-def">${esc(t('Default'))}</span>` : ''}</div><span class="pl-m">${esc(it.meta)}</span></div>`
  + `<div class="acts">${it.acts.map((a) => plIconBtn(a, it.path)).join('')}</div></div>`;
function pathGroup(g) {
  const rows = g.items.length ? g.items.map(plRow).join('') : `<p class="pl-empty">${esc(t('No folders yet.'))}</p>`;
  const add = `<button type="button" class="btn sm pl-dash" data-act="${g.add.act}">${plSvg('plus')}${esc(g.add.label)}</button>`
    + (g.add.also || []).map((a) => `<button type="button" class="btn sm" data-act="${a.act}">${a.icon ? plSvg(a.icon) : ''}${esc(a.label)}</button>`).join('');
  return `<section class="set-group pl"><div class="set-gh"><h3>${esc(g.title)}</h3>${g.extra ? `<span class="acts">${g.extra}</span>` : ''}</div>`
    + `<p class="pl-note">${esc(g.note)}</p><div class="card">${rows}<div class="pl-addrow">${add}</div></div>${g.tail || ''}`
    + (g.foot ? `<p class="pl-foot">${g.foot}</p>` : '')
    + (g.more ? `<div class="card">${g.more}</div>` : '') + '</section>';
}
function pageSettings() {
  const st = S.settings, ui = st.ui || {}, sw = (k, on, label, act = 'toggle', off = false) => `<button type="button" class="switch" role="switch" aria-checked="${!!on && !off}" aria-label="${esc(label)}" data-act="${act}" data-k="${k}"${off ? ' disabled' : ''}></button>`;
  const libs = S.libs.length ? S.libs : [{ path: st.library_dir, default: true, games: Object.keys(S.library).length }];
  const pc = S.pc, ok = (v) => okMark(!!v);
  const nOwned = ownedGames().length;
  const row = (b, s, ctl, note = '') => `<div class="set-row"><div class="k"><b>${esc(b)}</b><span>${esc(s)}</span>${note ? aloneLine(note) : ''}</div>${ctl}</div>`;
  const group = (title, inner, extra = '') => `<section class="set-group"><div class="set-gh"><h3>${esc(title)}</h3>${extra}</div><div class="card">${inner}</div></section>`;
  // Keep downloaded files: with it on, Open goes to the kept zips, which sit in a hidden folder
  // players wouldn't find on their own. Each library keeps its own games' zips, so every library
  // in Libraries gets a Kept Downloads button too.
  const keepToggle = sw('keep_downloads', st.keep_downloads, t('Keep downloaded files'));
  const keptIn = (dir) => String(dir).replace(/[\\/]+$/, '') + (String(dir).includes('\\') ? '\\' : '/') + '.downloads';
  const libDir = String(st.library_dir || '');
  const keptFolder = keptIn(libDir);
  const keptOpen = `<button type="button" class="btn sm" data-act="folder" data-path="${esc(keptFolder)}">${esc(t('Open'))}</button>`;
  const keepCtl = st.keep_downloads && libDir ? `<span class="set-ctl2">${keptOpen}${keepToggle}</span>` : keepToggle;
  const shown = (k) => (k !== 'pc' || S.pc) && (k !== 'dev' || devAllowed());
  const sec = SET_SECTIONS.some(([k]) => k === S.setTab && shown(k)) ? S.setTab : 'general';
  let body = '';
  switch (sec) {
    case 'general':
      if (!S.ids && !S.idsAsked) { S.idsAsked = true; invoke('data_ids').then((ids) => { S.ids = ids; if (S.view === 'settings') render(true); }).catch(() => {}); }
      body = group(t('Language'), row(t('Language'), t('The launcher and its quick menu over your games.'), `<select class="sel" data-act="lang" aria-label="${esc(t('Language'))}">${[['auto', tf('Same as your computer ({lang})', { lang: (LANGS.find((x) => x[0] === systemLang()) || ['', 'English (US)'])[1] })]].concat(LANGS).map(([c, n]) => `<option value="${c}"${(ui.lang || 'auto') === c ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`)
          + row(t('Clock'), t('How times show in the launcher, Big Picture mode and the quick menu.'), clockSelect(ui.clock)))
        + group(t('Catalog'), row(t('Refresh Catalog'), t('Get the newest list of recomps, their releases and their art now, instead of waiting for the next check.'), `<button type="button" class="btn" data-act="refresh">${esc(t('Refresh now'))}</button>`)
          + row(t('Hide AI-assisted recomps'), t('Recomps whose developers used AI tools for code, art, writing or voice won\'t show in the Catalog.'), sw('hide_ai', st.hide_ai, t('Hide AI-assisted recomps')))
          + row(t('Show the AI-assisted tag'), t('The tag on game pages. What the developer used AI for is always in the game\'s Overview.'), sw('show_ai_tag', ui.show_ai_tag, t('Show the AI-assisted tag'), 'ui-toggle'))
          + row(t('Hidden games'), (ui.hidden || []).length ? t('Games you hid from the Catalog and Home. Right-click a game to hide it.') : t('Right-click a game in the Catalog and pick Hide from Catalog to keep it out of the way.'), `<button type="button" class="btn" data-act="hidden-list"${(ui.hidden || []).length ? '' : ' disabled'}>${esc(t('Show Hidden Games'))}</button>`))
        + (S.os === 'windows' ? group(t('Portable'), portableRow(row)) : S.os === 'linux' ? group(t('Windows recomps'), row(t('Play Windows recomps with Proton'), t('Recomps that only have a Windows version install that one and play through Proton. Steam\'s Proton, GE-Proton, umu-launcher and Wine are found on their own.') + ' ' + t('With this off, those recomps are left out of the Catalog, search and game pages.'), sw('proton', st.proton, t('Play Windows recomps with Proton'))) + geRow(row)) : '')
        + group(t('Notifications and sharing'), row(t('Notifications'), t('RecompLauncher updates, new versions from developers you follow, and games you saved from Coming Soon.'), sw('notify', st.notify, t('Notifications')))
          + row(t('New Recomps for Your Games'), S.os === 'windows' ? t('A Windows notification when a new recomp comes out for a game you own.') : t('A notification when a new recomp comes out for a game you own.'), sw('notify_owned', st.notify_owned, t('New Recomps for Your Games'), 'toggle', !st.notify))
          + row(t('Discord status'), t('Shows the game you\'re playing on your Discord profile, with its cover and play time.'), sw('discord', st.discord !== false, t('Discord status')))
          + row(t('Share usage and diagnostics'), t('Your PC\'s parts, which games you play and for how long, and what went wrong when one crashes or won\'t install. It helps fix problems faster. No names, no files.'), `<span class="set-ctl2"><a href="#" data-act="url" data-url="https://recompstore.com/privacy#launcher">${esc(t('What\'s sent'))}</a>${sw('share_usage', st.data_asked && st.share_usage, t('Share usage and diagnostics'))}</span>`)
          + row(t('Share anonymous usage stats'), t('When the launcher is open and which recomps are being played, under a random ID that isn\'t linked to you or your account.'), sw('share_stats', st.data_asked && st.share_stats, t('Share anonymous usage stats')))
          + row(t('Your IDs'), S.ids ? tf('Diagnostics {a} · Stats {b}. Quote them to have what was sent removed. A reset starts new ones.', { a: S.ids.usage.slice(0, 8), b: S.ids.stats.slice(0, 8) }) : t('Quote them to have what was sent removed. A reset starts new ones.'), `<span class="set-ctl2"><button type="button" class="btn" data-act="copy-ids">${esc(t('Copy'))}</button><button type="button" class="btn" data-act="reset-ids">${esc(t('Reset'))}</button></span>`))
        + (S.canStartAtLogin ? group(t('Starting up'), row(t('Start with your PC'), startAtLoginNote(), sw('start_at_login', st.start_at_login, t('Start with your PC')))) : '')
        + group(t('When you close the window'), row(t('Close to tray'), t('Keep RecompLauncher running when you close the window. Turn off to exit on close. Quit always exits.'), sw('close_to_tray', st.close_to_tray, t('Close to tray'))))
        + (sponsAccountOff() ? '' : group(t('Sponsored'), row(t('Show sponsored content'), t('The sponsored spot on Home, and a card on some game pages with the price of the original game at a partner store. Using them supports the launcher.'), sw('hide_buy', !ui.hide_buy, t('Show sponsored content'), 'ui-toggle'))));
      break;
    case 'report':
      body = window.reportSection ? window.reportSection(group) : '';
      break;
    case 'beta':
      body = window.betaSection ? window.betaSection(group, row) : '';
      break;
    case 'account':
      body = accountSection(group, row);
      break;
    case 'reviews':
      body = reviewsSection(group, row);
      break;
    case 'library': {
      // Each folder a row with its own actions, the way to add one as the list's last row, and what
      // the list is for in a note under its heading: the same for both lists.
      const romDirs = st.rom_dirs || [];
      const libItems = libs.map((l) => ({
        path: l.path,
        def: !!l.default,
        meta: (l.free != null ? tf('{free} free', { free: fmtB(l.free) }) + ' · ' : '') + tn(l.games, '1 recomp', '{n} recomps'),
        acts: [
          { act: 'folder', label: t('Open'), icon: 'folder' },
          st.keep_downloads && { act: 'folder', path: keptIn(l.path), label: t('Kept Downloads'), icon: 'down' },
          !l.default && { act: 'lib-default', label: t('Make default'), icon: 'star' },
          !l.default && { act: 'lib-remove', label: t('Remove'), icon: 'bin', danger: true, n: l.games || 0 },
        ].filter(Boolean),
      }));
      const romItems = romDirs.map((d) => ({ path: d, meta: folderCounts(d), acts: [{ act: 'folder', label: t('Open'), icon: 'folder' }, { act: 'rom-remove', label: t('Remove'), icon: 'bin', danger: true }] }));
      body = pathGroup({
        title: t('Recomp Library'),
        note: t('Each game gets its own folder in a library. Add folders on other drives to spread games out; new games go to the default one unless you pick another when you install.'),
        items: libItems,
        add: { act: 'lib-add', label: t('Add a folder') },
        tail: sharedLibraryNote(libs.map((l) => l.path)),
      })
        + group(t('Installing'), row(t('Ask Where to Install'), t('Pick the folder for each new game when you install it, Easy Setup too. Off: new games go to the default library.'), sw('ask_where', ui.ask_where, t('Ask Where to Install'), 'ui-toggle'))
          + row(t('Easy Setup'), t('The launcher sets up new games with your copy. Off: they install as they come and you set them up yourself. Games you have keep how they are; change one in its Manage tab.'), sw('easy_skip_all', !ui.easy_skip_all, t('Easy Setup'), 'easy-all')))
        + pathGroup({
          title: t('Where do you keep your ROMs?'),
          note: t('Point the launcher at your ROMs, disc images and game backups. It shows which have recomps, sets them up with your copy, and lets you know when a new recomp comes out for one. Files are only read on this PC.'),
          items: romItems,
          add: { act: 'rom-add', label: t('Add a folder'), also: [{ act: 'rom-emus', label: t('From My Emulators'), icon: 'apps' }] },
          extra: `<button type="button" class="btn sm icon" data-act="rom-scan" aria-label="${esc(t('Look again'))}" title="${esc(t('Look again'))}">${fbIcon('refresh', 16)}</button><button type="button" class="btn sm icon" data-act="rom-names" aria-label="${esc(t('Console Folder Names'))}" title="${esc(t('Console Folder Names'))}">${INFO_I}</button>`,
          foot: nOwned ? `${esc(tn(nOwned, '1 of your games has a recomp.', '{n} of your games have recomps.'))} <a href="#" data-go="home">${esc(t('See them on Home'))}</a>` : '',
          // Under the list: a folder for each console, made in an empty ROM folder, and what a look does with what it finds.
          more: row(t('Create Console Folders'), t('A folder for each console, made in an empty ROM folder, to sort your ROMs and disc images into.'), `<button type="button" class="btn sm" data-act="rom-make">${esc(tc(N_('Create|folders')))}</button>`)
            + row(t('Add Found Games to the Library'), t('On: recomps for the games it finds go into your Library, ready to set up. Off: they show on Home, and you add the ones you want.'), sw('found_lib_off', !ui.found_lib_off, t('Add Found Games to the Library'), 'found-lib')),
        })
        + group(t('Desktop shortcuts'), row(t('Shortcuts Start the Game Directly'), t('Off: a game\'s shortcut starts it through RecompLauncher, which checks it\'s set up and brings your cloud saves, play time and shader along. On: the shortcut starts the game\'s own program without any of that, for front ends like RetroBat. Shortcuts you already have stay as they are. Some games still start through the launcher, like Windows games on Linux.'), sw('shortcut_direct', ui.shortcut_direct, t('Shortcuts Start the Game Directly'), 'ui-toggle')))
        + (S.steam ? steamSyncGroup(group, row, sw) : '')
        + (S.os === 'windows' ? group(t('Picking files'), row(t('Use the Launcher\'s Own File Browser'), t('Off: Windows\' own window for picking files and folders. On: the launcher\'s, which marks the games it knows and can unzip.'), sw('own_picker', ui.own_picker, t('Use the Launcher\'s Own File Browser'), 'ui-toggle'))) : '')
        + group(t('Recomps you already have'), row(t('Bring them into the Library'), t('Games from another launcher, Steam or a folder. They update from here after that, in the same folder.'), `<button type="button" class="btn sm" data-act="mig-open">${esc(t('Bring Your Games'))}</button>`))
        + dlssGroup(group, row)
        + group(t('Game Art'), `<div class="set-row"><div class="k"><b>${esc(t('SteamGridDB API Key'))}</b><span>${esc(t('Optional. With your own free key from steamgriddb.com (Preferences → API), games you add from GitHub get covers, backgrounds and logos.'))}</span></div>
          <span class="acts"><input class="field sm" id="sgdb-key" type="password" autocomplete="off" spellcheck="false" value="${esc(ui.sgdb_key || '')}" aria-label="${esc(t('SteamGridDB API Key'))}"><button type="button" class="btn sm" data-act="sgdb-save">${esc(t('Save'))}</button></span></div>`
          + launchboxRow(ui));
      break;
    }
    case 'bring':
      body = window.migratePage ? window.migratePage(group) : '';
      break;
    case 'updates':
      body = selfUpdatesGroup(group, row, sw, ui)
        + group(t('Game Updates'), row(t('Check for Game Updates'), t('Asks each installed game\'s GitHub for a newer release now.'), `<button type="button" class="btn sm" data-act="check-upd">${esc(t('Check now'))}</button>`)
          + row(t('Look for updates when the launcher opens'), t('Asks each installed game\'s GitHub for a newer release. Turn on Update automatically for a game in its Manage tab.'), sw('check_updates', st.check_updates, t('Look for updates')))
          + row(t('Update All Games Automatically'), t('Every installed game takes a new release as soon as the launcher finds one, with your saves backed up first. To keep one game waiting for you, turn off Update automatically in its Manage tab.'), sw('auto_update_all', autoUpdateAll(), t('Update All Games Automatically')))
          + row(t('Build All Games Again After Updates'), t('When a new release has to be built again before it plays, it builds in the background right after the update downloads. To keep one game waiting for Play, turn off Build Again After Updates in its Manage tab.'), sw('rebuild_after_update_all', rebuildAll(), t('Build All Games Again After Updates')), buildsAloneNote())
          + row(t('Update Every Game\'s Mods Automatically'), t('New mod versions install on their own while the game is closed. A game\'s Mods tab can keep its mods waiting.'), sw('mods_auto_all', modsAutoAll(), t('Update Every Game\'s Mods Automatically')))
          + row(t('Back up saves before updates'), t('Keeps the newest five copies of the saves in each game\'s folder.'), sw('backup_before_update', st.backup_before_update, t('Back up before updates')))
          + row(t('Auto-Install'), t('When an Easy Setup game finishes downloading, its setup opens right away. Off: it waits until you press Easy Setup on its page.'), sw('auto_install', autoInstall(), t('Auto-Install'))))
        + group(t('Downloads'), row(t('Keep downloaded files'), t('Off: the zip is deleted once it\'s unpacked. On: every zip stays as it came, an update\'s too, in its library\'s .downloads folder with the date it was released.'), keepCtl)
          + row(t('Speed Limit'), t('Keeps downloads under this speed, so the rest of your home\'s internet stays quick.'), `<select class="sel" data-act="dl-limit" aria-label="${esc(t('Speed Limit'))}">${DL_LIMITS.map((n) => `<option value="${n}"${Number(ui.dl_limit || 0) === n ? ' selected' : ''}>${esc(n ? tf('{n} MB/s', { n }) : t('No Limit'))}</option>`).join('')}</select>`)
          + row(t('Slow Down While Playing'), t('While a game is running, downloads keep to 4 MB/s so the game gets your internet and drive first.'), sw('dl_slow_play', ui.dl_slow_play !== false, t('Slow Down While Playing'), 'dl-slow')));
      break;
    case 'network':
      body = networkGroup(group, row, st);
      break;
    case 'playing': {
      const hh = !!S.handheld, eff = (k) => (st[k] == null ? hh : !!st[k]);
      body = group(t('While Playing'), (hh ? `<p class="set-note">${esc(t('This PC is a handheld, so the launcher keeps out of the way while you play. Change it here.'))}</p>` : '')
          + (S.os === 'macos' ? `<p class="set-note">${esc(t('The in-game quick menu and screenshot capture are not available on Mac yet.'))}</p>` : row(t('Quick Menu Over Games'), t('Hold View on your controller (or press Ctrl+F12) for screenshots, settings and closing the game. Off: the launcher leaves your controller and keyboard alone while you play.'), sw('quick_menu', st.quick_menu !== false, t('Quick Menu Over Games'))))
          + (S.os === 'windows' ? shotsFolderRow() : '')
          + row(t('Minimize the Launcher While Playing'), t('The launcher goes away while a game runs and comes back when it closes.'), sw('minimize_playing', eff('minimize_playing'), t('Minimize the Launcher While Playing')))
          + row(t('Lighter Launcher'), t('Still pictures and no animations, and nothing moves on Home while a game runs. Good for handhelds and older PCs.'), sw('lighter', eff('lighter'), t('Lighter Launcher'))));
      break;
    }
    case 'look':
      body = group(t('Appearance'), `<div class="set-row"><div class="k"><b>${esc(t('Theme'))}</b><span>${esc(t('Dark, black for OLED screens, or light.'))}</span></div><div class="seg" role="radiogroup" aria-label="${esc(t('Theme'))}">${[['dark', t('Dark')], ['oled', t('OLED')], ['light', tc('Light|theme')]].map(([k, n]) => `<button type="button" role="radio" aria-checked="${(ui.theme === 'light' ? 'light' : ui.oled ? 'oled' : 'dark') === k}" data-act="theme" data-k="${k}">${esc(n)}</button>`).join('')}</div></div>`
        + `<div class="set-row"><div class="k"><b>${esc(t('Text Size'))}</b><span>${esc(t('Bigger or smaller text, buttons and covers. Ctrl with + or - works too.'))}</span></div><div class="seg" role="radiogroup" aria-label="${esc(t('Text Size'))}">${UI_SCALES.map((k) => `<button type="button" role="radio" aria-checked="${uiScale() === k}" data-act="ui-scale" data-k="${k}">${Math.round(k * 100)}%</button>`).join('')}</div></div>`
        + `<div class="set-row"><div class="k"><b>${esc(t('Opens On'))}</b><span>${esc(t('The page you see when the launcher opens.'))}</span></div><div class="seg" role="radiogroup" aria-label="${esc(t('Opens On'))}">${[['', t('Home')], ['discover', t('Catalog')], ['library', t('Library')]].map(([k, n]) => `<button type="button" role="radio" aria-checked="${(ui.start_page || '') === k}" data-act="start-page" data-k="${k}">${esc(n)}</button>`).join('')}</div></div>`
        + row(t('Featured Banner on Home'), t('The slideshow of recomps at the top of Home. Turn it off and Home starts with Jump back in.'), sw('hide_hero', !ui.hide_hero, t('Featured Banner on Home'), 'ui-toggle'))
        + row(t('Compact sidebar'), t('Only the icons and your pinned games\' covers. The button at the bottom of the sidebar does the same.'), sw('mini', ui.mini, t('Compact sidebar'), 'ui-toggle'))
        + row(t('Cover Size Slider'), t('The slider at the bottom right of the Library, for the size of its covers and to switch to wide tiles.'), sw('hide_tile_ctl', !ui.hide_tile_ctl, t('Cover Size Slider'), 'ui-toggle'))
        + row(t('Covers Only'), t('Hide the names under game covers in the Library and on Home.'), sw('hide_names', ui.hide_names, t('Covers Only'), 'ui-toggle'))
        + row(t('Show Versions Under Names'), t('The newest version of each recomp in the Catalog, and the version you have installed in the Library.'), sw('show_versions', ui.show_versions, t('Show Versions Under Names'), 'ui-toggle'))
        + row(t('Console Labels on Covers'), t('A strip across the top of each cover with its console, like the band on a real game box.'), sw('cover_labels', ui.cover_labels, t('Console Labels on Covers'), 'ui-toggle'))
        + row(t('Consoles Under Names'), t('A line under each game\'s name with its console. Point at it, or move to the game, for every edition, version or game in a pack. Off while Console Labels on Covers is on.'), sw('hide_tile_consoles', !ui.hide_tile_consoles, t('Consoles Under Names'), 'ui-toggle'))
        + row(t('Show Game Names'), t('Name every recomp after its game, like Tears of the Kingdom instead of TotK Recomp. Names you gave games yourself stay. The Catalog opens on Games, and its Show switch picks the names there.'), sw('game_names', ui.game_names, t('Show Game Names'), 'game-names'))
        + row(t('Show Game Media'), t('Every version of a game shows the same cover, background, logo and icon: the recommended version\'s. The versions list keeps each one\'s own icon, and pictures you picked yourself stay.'), sw('game_media', ui.game_media, t('Show Game Media'), 'ui-toggle'))
        // Linux: how the window is drawn, read when the launcher starts.
        + (S.os === 'linux' ? `<div class="set-row"><div class="k"><b>${esc(t('Graphics Mode'))}</b><span>${esc(t('How the launcher draws its window. Faster is smoother; Safer fixes a blank or flickering window. Takes effect the next time the launcher opens.'))}</span></div><div class="seg" role="radiogroup" aria-label="${esc(t('Graphics Mode'))}">${[['', t('Auto')], ['fast', t('Faster')], ['safe', t('Safer')]].map(([k, n]) => `<button type="button" role="radio" aria-checked="${(st.linux_graphics || '') === k}" data-act="gfx-mode" data-k="${k}">${esc(n)}</button>`).join('')}</div></div>` : ''))
        + group(t('Sidebar'), `<p class="set-note">${esc(t('Pick which sections the sidebar shows, and their order.'))}</p>` + sideRows(),
          `<button type="button" class="btn sm" data-act="side-reset">${esc(t('Reset'))}</button>`);
      break;
    case 'plugins':
      body = window.pluginSettings ? window.pluginSettings(group, row, sw) : '';
      break;
    case 'bigpicture': {
      // The monitors, asked once: Big Picture's own list asks again when it opens.
      if (!S.monitors) { S.monitors = []; invoke('list_monitors').then((m) => { S.monitors = m || []; if (S.view === 'settings') render(true); }).catch(() => {}); }
      const picked = monitorPicked(S.monitors, st.tv_monitor);
      const screens = `<select class="sel" data-act="tvmonitor" aria-label="${esc(t('Monitor'))}"><option value=""${picked ? '' : ' selected'}>${esc(t('Main Display'))}</option>${S.monitors.map((m) => `<option value="${esc(m.id)}"${picked === m ? ' selected' : ''}>${esc(monitorName(m))}</option>`).join('')}</select>`;
      body = group(t('Big Picture mode'), row(t('Start in Big Picture mode'), t('Opens full screen, ready for a controller. Good for a TV or a handheld.'), sw('start_in_tv', st.start_in_tv, t('Start in Big Picture mode')))
          + row(t('Monitor'), t('The screen Big Picture mode opens on.'), screens)
          + `<div class="set-row"><div class="k"><b>${esc(t('Size'))}</b><span>${esc(t('Smaller fits more on a big screen; larger is easier to read from the couch or on a handheld.'))}</span></div>
            <div class="seg" role="radiogroup" aria-label="${esc(t('Big Picture mode size'))}">${[['', t('Auto')], ['small', t('Smaller')], ['medium', t('Medium')], ['large', t('Larger')]].map(([k, n]) => `<button type="button" role="radio" aria-checked="${(st.tv_size || '') === k}" data-act="tvsize" data-k="${k}">${esc(n)}</button>`).join('')}</div></div>`
          + row(t('Show the Button in the Sidebar'), t('The Big Picture mode button at the bottom of the sidebar. Off: it\'s hidden and only the button below here opens it (or hold Menu on your controller).'), sw('hide_tv_btn', !ui.hide_tv_btn, t('Show the Button in the Sidebar'), 'ui-toggle'))
          + row(t('Sounds'), t('The start-up sound and a soft click as you move around.'), sw('sounds', st.sounds, t('Sounds in Big Picture mode')))
          + (S.steam ? row(t('RecompLauncher in Steam'), S.deck ? t('Puts it in your Steam library, so it\'s there in Gaming Mode and opens in Big Picture mode.') : t('Puts it in your Steam library, opening in Big Picture mode. Handy from Steam\'s own Big Picture.'), `<button type="button" class="btn sm" data-act="self-steam">${esc((st.ui || {}).in_steam ? t('Add it again') : t('Add to Steam'))}</button>`) : ''),
        `<button type="button" class="btn sm main" data-act="tv">${esc(t('Open Big Picture mode'))}</button>`)
        + `<p class="set-tip">${esc(t('Hold Menu on your controller to switch to Big Picture mode.'))}</p>`;
      break;
    }
    case 'pads':
      body = group(t('Controllers'), (S.pads || []).length ? S.pads.map((p) => `<div class="set-row"><div class="k"><b>${esc(p.name)}</b><span>${esc(p.kind === 'ps' ? t('PlayStation controller') : p.kind === 'nintendo' ? t('Nintendo controller') : p.kind === 'steam' ? t('Steam controller. With Steam open, Steam Input passes its buttons to the launcher and your games.') : t('Xbox controller'))}</span></div>${ok(true)}</div>`).join('') : `<p class="set-empty">${esc(t('None connected. Xbox, PlayStation (DualSense and DualShock 4) and Switch Pro controllers work, plugged in or over Bluetooth, and so do 8BitDo pads. A Steam Controller works with Steam open.'))}</p>`)
        + ((S.pads || []).some((p) => p.kind === 'steam') ? `<p class="set-tip">${esc(t('If a button does two things at once in a game, Steam\'s Desktop Layout is pressing keys too. Hold Menu in the game to switch it off, or start the game from Steam.'))}</p>` : '')
        + group(t('Moving Around'), row(t('Move with the left stick'), t('The left stick moves around the launcher like the d-pad. Turn it off if your stick drifts or you use it as a mouse; the d-pad still works.'), sw('pad_stick', st.pad_stick !== false, t('Move with the left stick')))
          + row(t('Controller as a Mouse'), t('On: the launcher ignores your controller\'s buttons on its desktop screens, so a mouse mapping (Steam Input, DS4Windows) doesn\'t press things twice. Holding Menu still opens Big Picture, which always uses the controller.'), sw('pad_desktop', st.pad_desktop === false, t('Controller as a Mouse'))))
        + group(t('Buttons'), `<div class="pad-guide">${buttonGuide().map(([k, n, d]) => `<div><span class="pg-k">${k}</span><span class="pg-t"><b>${esc(n)}</b><small>${esc(d)}</small></span></div>`).join('')}</div>`);
      break;
    case 'pc':
      body = pc ? group(t('Your PC'), `${pc.vcredist != null ? `<div class="set-row"><div class="k"><b>${esc(t('Microsoft Visual C++ runtime'))}</b><span>${esc(pc.vcredist && pc.vcredist_old ? tf('Out of date ({version}). Newer recomps need a newer one.', { version: pc.vcredist_old }) : t('Almost every Windows recomp needs it.'))}</span></div><div class="acts">${pc.vcredist && !pc.vcredist_old ? '' : `<button type="button" class="btn sm main" data-act="vcredist">${esc(pc.vcredist ? t('Update It') : t('Get it'))}</button>`}${ok(pc.vcredist && !pc.vcredist_old)}</div></div>` : ''}
        ${pc.vulkan != null ? `<div class="set-row"><div class="k"><b>Vulkan</b><span>${esc(t('Comes with your graphics driver. N64 recomps draw with it.'))}</span></div>${ok(pc.vulkan)}</div>` : ''}
        ${pc.vkbasalt != null ? `<div class="set-row"><div class="k"><b>vkBasalt</b><span>${esc(t('Draws shaders over games on Linux. It comes from your distro\'s packages, usually as vkbasalt.'))}</span></div>${ok(pc.vkbasalt)}</div>` : ''}
        ${pc.proton != null ? `<div class="set-row"><div class="k"><b>Proton${pc.proton ? ' · ' + esc(pc.proton) : ''}</b><span>${esc(t('Plays recomps that only have a Windows version. Steam\'s Proton, GE-Proton, umu-launcher or Wine.'))}</span></div>${ok(!!pc.proton)}</div>` : ''}
        ${pc.proton ? `<div class="set-row"><div class="k"><b>${esc(t('Wine Tools'))}</b><span>${esc(t('Winetricks and installers for the Wine prefix every Windows game here shares, for when a game says something is missing.'))}</span></div><button type="button" class="btn sm" data-act="wine-tools">${esc(t('Open'))}</button></div>` : ''}
        ${S.os === 'macos' ? '' : `<div class="set-row"><div class="k"><b>AVX2</b><span>${esc(t('Some recomps need a processor from 2013 or later.'))}</span></div>${ok(pc.avx2)}</div>`}`) : group(t('Your PC'), `<p class="set-empty">${esc(t('Loading…'))}</p>`);
      break;
    case 'changelog':
      body = changelogPage();
      break;
    case 'dev': {
      const locals = Object.values(S.library).filter((g) => g.local && g.tag !== 'own');
      const me = devAccount();
      body = (me ? `<div class="dev-me">${me.avatar ? `<img src="${esc(me.avatar)}" alt="" loading="lazy">` : ''}<span><b>${esc(me.name || me.slug)} ${TICK(15)}</b><small>${esc(t('Signed in as a verified developer'))}</small></span></div>` : '')
        + group(t('Developer tools'), row(t('Developer tools'), t('For recomp developers: add a build from a folder on this PC and check its recomplauncher.json before you ship it.'), sw('dev', ui.dev, t('Developer tools'), 'ui-toggle'))
          + (ui.dev ? row(t('Add a build from a folder'), t('Your recomp\'s folder, with its program and recomplauncher.json. It shows in your Library as a local build; the launcher never updates, moves or deletes it.'), `<button type="button" class="btn main" data-act="dev-add">${esc(t('Add a build'))}</button>`) : ''))
        + (ui.dev ? group(t('Your local builds'), locals.length ? locals.map((g) => `<div class="set-row"><div class="k"><b>${esc(g.name)}</b><span class="path">${esc(g.path)}</span></div><div class="acts"><button type="button" class="btn sm" data-act="dev-open" data-id="${esc(g.id)}">${esc(t('Check it'))}</button></div></div>`).join('') : `<p class="set-empty">${esc(t('None yet.'))}</p>`) : '')
        + group(t('The developer guide'), row(t('Works with RecompLauncher'), t('How to write recomplauncher.json: Easy Setup from the player\'s disc, your settings in the launcher, and your own setup step.'), `<button type="button" class="btn" data-act="url" data-url="https://recompstore.com/hub?tab=docs">${esc(t('Open the guide'))}</button>`));
      break;
    }
    case 'support':
      body = supportSettings(group, row, sw);
      break;
    default:
      body = group(t('About'), `<p style="margin:0 0 8px">RecompLauncher ${esc(verName(S.version))} · ${OS_NAME[S.os]} ${esc(S.arch)}</p>
        <p class="muted" style="margin:0">${esc(t('RecompLauncher has no game files and never downloads any. Every recomp comes from its developer\'s own GitHub, and you set it up with your own copy of the game.'))}</p>`, `<button type="button" class="btn sm" data-act="about">${esc(t('More about it'))}</button>`)
        + starBanner()
        // Making achievements is on the website; the launcher only has the way there.
        + group(t('Community'), (discordUrl() ? row(t('Discord'), t('News, help with a game, and a place to send your logs.'), `<button type="button" class="btn" data-act="url" data-url="${esc(discordUrl())}">${DISCORD}${esc(t('Join the Discord'))}</button>`) : '')
          + row(t('Make Achievements'), t('Pick a game, team up with other makers and build its achievements together.'), `<button type="button" class="btn" data-act="url" data-url="${SITE}/achievements/make">${esc(t('On recomplauncher.com'))}</button>`))
        + group(t('Troubleshoot'), row(t('Export Logs'), t('Saves the launcher\'s and your games\' logs in one zip on your desktop, to attach wherever you ask for help.'), `<button type="button" class="btn" data-act="export-logs">${esc(t('Export Logs'))}</button>`))
        + group(t('Start over'), row(t('Reset settings'), t('Every setting goes back to how it started. Your games, saves, library folders and pinned games stay.'), `<button type="button" class="btn" data-act="reset" data-k="settings">${esc(t('Reset settings'))}</button>`)
          + row(t('First-time setup'), t('Go through first-time setup again. Nothing is deleted.'), `<button type="button" class="btn" data-act="reset" data-k="setup">${esc(t('Run it again'))}</button>`));
  }
  return `<div class="page set-page"><div class="head"><div><h1>${esc(t('Settings'))}</h1></div></div>
    <div class="set-wrap"><nav class="set-nav" aria-label="${esc(t('Settings'))}">${SET_SECTIONS.filter(([k]) => shown(k)).map(([k, n]) => `<button type="button" class="set-tab${k === sec ? ' on' : ''}" data-act="set-tab" data-k="${k}"${k === sec ? ' aria-current="page"' : ''}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SET_ICONS[k]}</svg><span>${esc(t(n))}</span>${k === 'plugins' && window.plugUpdateCount && plugUpdateCount() ? window.plugDot() : ''}</button>`).join('')}</nav>
    <div class="set-body" data-sec="${sec}">${body}</div></div></div>`;
}

// ---------- drawing ----------
// ---------- redrawing without flicker ----------
// A page redraw (an update finishing, a setting toggled, a download ticking) patches what's on
// screen into the new markup instead of replacing it: what didn't change stays as it is, so
// covers don't reload, entrance animations don't play again and the scroll stays put.
function morph(el, html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  morphKids(el, tpl.content);
}
// A child's identity among its siblings: its own key, id, or what it opens.
function nodeKey(n) {
  if (n.nodeType !== 1) return '';
  const k = n.getAttribute('data-key') || n.id;
  if (k) return k;
  const id = n.getAttribute('data-id');
  return id ? (n.getAttribute('data-act') || n.getAttribute('data-tvact') || n.tagName) + ':' + id : '';
}
function sameKind(a, b) {
  return a.nodeType === b.nodeType && (a.nodeType !== 1 || a.tagName === b.tagName);
}
function morphKids(parent, next) {
  const news = Array.from(next.childNodes);
  // Keys that are unique on both sides match children even when they've moved.
  const count = (list) => { const m = new Map(); for (const c of list) { const k = nodeKey(c); if (k) m.set(k, (m.get(k) || 0) + 1); } return m; };
  const nc = count(news), oc = count(parent.childNodes);
  const uniq = (k) => k && nc.get(k) === 1 && oc.get(k) === 1;
  const byKey = new Map();
  for (const c of parent.childNodes) { const k = nodeKey(c); if (uniq(k)) byKey.set(k, c); }
  for (let i = 0; i < news.length; i++) {
    const n = news[i], cur = parent.childNodes[i] || null, k = nodeKey(n);
    let m = null;
    if (uniq(k)) { m = byKey.get(k); byKey.delete(k); if (m && !sameKind(m, n)) m = null; }
    else if (cur && !uniq(nodeKey(cur)) && sameKind(cur, n)) m = cur;
    if (m) {
      if (m !== cur) parent.insertBefore(m, cur);
      morphNode(m, n);
    } else {
      parent.insertBefore(n, cur);
    }
  }
  while (parent.childNodes.length > news.length) parent.removeChild(parent.lastChild);
}
function morphNode(o, n) {
  if (o.nodeType !== 1) {
    if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue;
    return;
  }
  // A picture that's already showing stays shown when its markup comes back without the mark
  // (its load event won't fire again for the same file): the blank covers after a redraw.
  const shown = o.tagName === 'IMG' && o.classList.contains('ld') && o.getAttribute('src') === n.getAttribute('src');
  // The same picture softened as a backdrop (heroSoft) stays softened.
  const soft = shown && o.classList.contains('soft');
  for (const a of Array.from(o.attributes)) {
    // Inline styles the layout code sets after a draw (grid columns, title sizes) stay until it sets them again.
    if (!n.hasAttribute(a.name) && a.name !== 'style') o.removeAttribute(a.name);
  }
  // The controller's highlight stays on through a redraw.
  const lit = o.classList.contains('pad-focus');
  for (const a of Array.from(n.attributes)) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
  if (lit && !o.classList.contains('pad-focus')) o.classList.add('pad-focus');
  if (shown && !o.classList.contains('ld')) o.classList.add('ld');
  if (soft && !o.classList.contains('soft')) o.classList.add('soft');
  const tag = o.tagName;
  if (tag === 'INPUT') {
    if (o.type === 'checkbox' || o.type === 'radio') o.checked = n.hasAttribute('checked');
    else if (document.activeElement !== o) o.value = n.getAttribute('value') || '';
    return;
  }
  if (tag === 'TEXTAREA') {
    if (document.activeElement !== o) o.value = n.textContent;
    return;
  }
  if (tag === 'VIDEO' || tag === 'CANVAS' || tag === 'IFRAME') return;
  morphKids(o, n);
  if (tag === 'SELECT') {
    const i = Array.from(n.options).findIndex((x) => x.hasAttribute('selected'));
    o.selectedIndex = i < 0 ? 0 : i;
  }
}
// The tile (or download row) the page keeps in place across a redraw: counted among tiles and rows
// only, since a download adds and takes away buttons that carry the game's id too, and a game shown
// once on the page first (one in two rows can't be told apart after a row changes).
const ANCHORS = '.tile[data-id], .dl-row[data-id]';
const anchorsOf = (main, id) => $$(ANCHORS, main).filter((e) => e.dataset.id === id);
function scrollAnchor(main) {
  const mr = main.getBoundingClientRect();
  let first = null;
  for (const el of $$(ANCHORS, main)) {
    const r = el.getBoundingClientRect();
    if (r.bottom > mr.top + 60 && r.top < mr.bottom && r.width) {
      const id = el.dataset.id, all = anchorsOf(main, id);
      const a = { id, n: all.indexOf(el), y: r.top, one: all.length === 1 };
      if (a.one) return a;
      first = first || a;
    }
  }
  return first;
}
// Going to a page plays its entrance (`anim`, one of the enter classes in app.css), but not while
// the window is minimized or hidden: WebKit holds an animation until the window can be seen again
// and plays it then, so the page came in late, as the window came back. It's simply there instead.
// Nor where the web view draws on the processor (cpu-draw): each block and tile that comes in moves
// on a layer of its own, which the processor paints and puts together: opening a Library of 100
// games held the window for 0.3 to 0.9 s, and even the whole page rising as one piece still held
// frames for 70 to 100 ms.
function playEntrance(main, anim) {
  main.classList.remove('enter', 'enter-game', 'enter-soft', 'enter-back');
  if (S.away || document.hidden) return enterStill(main);
  if (document.body.classList.contains('cpu-draw')) return enterStill(main);
  // Flush styles (not layout) so the entrance animation restarts.
  getComputedStyle(main).animationName;
  main.classList.add(anim);
  let i = 0;
  for (const el of $$('.grid > .tile, .shotgrid > .shot', main)) el.style.setProperty('--i', Math.min(i++, 18));
}
// A page that comes in without its entrance. A game page's columns and play time bars also come in
// by themselves (app.css paneIn and growUp), so they're held still in their own style, which a
// redraw of the page keeps. A tab opened after that comes in as usual.
function enterStill(main) {
  for (const el of $$('.g-body > .stack, .g-body .bars i', main)) el.style.animation = 'none';
}
function render(keepScroll) {
  // Records set from an answer about one of a recomp's games go back on the recomp, and its games' records follow.
  expandLib();
  // Android never shows the desktop view (it's Big Picture mode or the phone layout, see phone.css):
  // its pages aren't built, measured or their pictures fetched. The theme is kept, and the phone
  // layout follows whatever changed, as the desktop view would have.
  if (S.os === 'android') { paintTheme(); paintIsland(); if (window.phoneRefresh) window.phoneRefresh(); return; }
  // The same behind Big Picture, which covers the window with its own pages, and while the launcher
  // starts into it. The page is drawn on the way out (leave in tv.js).
  if (S.startingTV || (window.tvIsOn && window.tvIsOn())) { paintTheme(); paintIsland(); return; }
  const main = $('#main'), top = main.scrollTop;
  const v = S.view;
  // Typing in a search: it keeps its text, caret and focus across a redraw.
  const ae = document.activeElement, typing = ae && (ae.id === 'dq' || ae.id === 'lq') ? { id: ae.id, v: ae.value, a: ae.selectionStart, b: ae.selectionEnd } : null;
  if (ae && ae.id === 'dqs') S.q = ae.value;
  if (typing) { if (typing.id === 'dq') S.q = typing.v; else S.lq = typing.v; }
  const gp = $('.gp', main);
  // A plugin's page keeps running while the rest of the window is redrawn.
  if (v.startsWith('plug:') && !S.anim && main.dataset.v === v) { renderSide(); paintIsland(); $('#offline').hidden = !offNow(); return; }
  if (keepScroll && v === 'game' && !S.anim && gp && gp.dataset.gp === S.arg) { refreshGame(); renderSide(); paintIsland(); $('#offline').hidden = !offNow(); fitTitles(main); return; }
  const html = v === 'discover' ? pageDiscover() : v === 'library' ? pageLibrary() : v === 'achievements' ? pageAchievements() : v === 'player' && window.playerPage ? window.playerPage(S.arg) : v === 'game' ? pageGame(S.arg) : v === 'downloads' ? pageDownloads() : v === 'settings' ? pageSettings() : v === 'shots' ? pageShots() : v === 'soon' ? pageSoon() : v === 'saves' && window.pageSaves ? window.pageSaves() : v === 'support' ? pageSupport() : v.startsWith('plug:') && window.pagePlugin ? window.pagePlugin(v.slice(5)) : pageHome();
  // Going to a page draws it fresh, with its entrance. Anything else (the same page with new
  // data) is patched in place, so nothing on screen flickers.
  // Redrawing the same page: whatever was at the top of the view stays there, even when something
  // above it came or went (a row, a badge, a banner).
  const anchor = keepScroll && !S.anim && main.dataset.v === v ? scrollAnchor(main) : null;
  if (S.anim || main.dataset.v !== v) main.innerHTML = html;
  else morph(main, html);
  main.dataset.v = v;
  if (S.anim) {
    playEntrance(main, S.anim);
    S.anim = null;
  }
  renderSide();
  paintIsland();
  paintTileCtl();
  paintStick();
  $('#offline').hidden = !offNow();
  evenGrids(main);
  layoutShelves(main);
  fitTitles(main);
  // Back to where it was once the page has its final shape (the grids' columns are set just above:
  // measured before that, a tile is somewhere it won't stay).
  if (keepScroll) main.scrollTop = top;
  if (anchor) { const all = anchorsOf(main, anchor.id); const el = anchor.one ? (all.length === 1 ? all[0] : null) : all[anchor.n]; if (el) main.scrollTop += el.getBoundingClientRect().top - anchor.y; }
  moveTabPill();
  stickCheck();
  watchMore();
  reviveSoon(main);
  if (v === 'game') { paintLooks(); igWatch(); shineSupport(); }
  if (v === 'home') sponsWatch();
  if (typing) { const f = $('#' + typing.id); if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(typing.a, typing.b); } catch (e) { /* fine */ } } }
}
// The Library's tile size and view: pinned to the window's bottom-right corner, outside the page,
// so a page's entrance, a redraw or a resized window never moves it. Only on the Library.
function paintTileCtl() {
  let c = document.getElementById('tilectl');
  const want = S.view === 'library' && !!$('#llist') && !(S.settings.ui || {}).hide_tile_ctl;
  if (!want) { if (c) c.remove(); return; }
  const key = [curLang(), libWide()].join('|');
  if (!c) { c = document.createElement('div'); c.id = 'tilectl'; c.className = 'tile-size'; $('#app').append(c); }
  if (c.dataset.k !== key) { c.dataset.k = key; c.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="5" width="6" height="6" rx="1"/><rect x="13" y="13" width="6" height="6" rx="1"/></svg><input type="range" min="120" max="360" step="10" value="${libTile()}" data-act="tile-size" aria-label="${esc(t('Tile size'))}" title="${esc(t('Tile size'))}"><button type="button" class="ts-view" data-act="libview" aria-label="${esc(libWide() ? t('Show covers') : t('Show wide tiles'))}" title="${esc(libWide() ? t('Show covers') : t('Show wide tiles'))}">${libWide() ? VIEW_WIDE : VIEW_COVERS}</button>`; }
  // Its value follows the size, except while it's being dragged.
  const r = $('input', c);
  if (r && document.activeElement !== r && Number(r.value) !== libTile()) r.value = libTile();
}
// The sidebar's sections in the player's order, with the ones they hid. Home and Library always show.
const SIDE_KEEP = ['home', 'library'];
function sideSections() {
  const ui = S.settings.ui || {}, order = ui.side_order || [];
  const all = $$('#side .navs .nav[data-go]');
  all.forEach((b, i) => { if (b.dataset.i == null) b.dataset.i = i; });
  const rank = (b) => { const i = order.indexOf(b.dataset.go); return i >= 0 ? i : 100 + Number(b.dataset.i); };
  return all.sort((a, b) => rank(a) - rank(b));
}
function applySide() {
  const ui = S.settings.ui || {}, hide = new Set(ui.side_hide || []);
  const nav = $('#side .navs'), list = sideSections();
  if (list.some((b, i) => nav.children[i] !== b)) list.forEach((b) => nav.appendChild(b));
  for (const b of list) b.hidden = hide.has(b.dataset.go) && !SIDE_KEEP.includes(b.dataset.go);
}
function sideRows() {
  const hide = new Set((S.settings.ui || {}).side_hide || []), list = sideSections();
  return list.map((b, i) => {
    const k = b.dataset.go, name = $('.lbl', b).textContent, keep = SIDE_KEEP.includes(k);
    const icon = ($('svg, img', b) || {}).outerHTML || '';
    return `<div class="set-row side-row"><div class="k"><b><span class="side-ic">${icon}</span>${esc(name)}</b></div><span class="acts">
      <button type="button" class="icon-btn" data-act="side-move" data-k="${esc(k)}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="${esc(tf('Move {name} up', { name }))}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg></button>
      <button type="button" class="icon-btn" data-act="side-move" data-k="${esc(k)}" data-d="1" ${i === list.length - 1 ? 'disabled' : ''} aria-label="${esc(tf('Move {name} down', { name }))}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>
      <button type="button" class="switch" role="switch" aria-checked="${keep || !hide.has(k)}" ${keep ? 'disabled title="' + esc(t('Always shown')) + '"' : ''} aria-label="${esc(tf('Show {name}', { name }))}" data-act="side-show" data-k="${esc(k)}"></button></span></div>`;
  }).join('');
}

// The sidebar: which page is on, counts, and the pinned games.
// The theme (dark, OLED black or light), as every layout reads it.
function paintTheme() {
  const ui = S.settings.ui || {};
  document.body.classList.toggle('oled', !!ui.oled && ui.theme !== 'light');
  document.body.classList.toggle('light', ui.theme === 'light');
}
function renderSide() {
  const v = S.view, ui = S.settings.ui || {};
  applySide();
  paintStarCta();
  for (const b of $$('.side .nav[data-go]')) b.classList.toggle('on', b.dataset.go === (v === 'game' ? (pins().includes(S.arg) ? '' : S.from) : v === 'player' ? 'achievements' : v));
  // Downloading or building now, or else how many game updates are ready, as a badge. The
  // launcher's own update isn't counted: it has its own pill in the title bar.
  const builds = buildsNow();
  const buildsWaiting = S.buildQ.filter((id) => !S.jobs[id] && !builds.includes(id));
  const nd = Object.keys(S.jobs).length + builds.length + buildsWaiting.length;
  const nu = Object.keys(S.updates || {}).filter((id) => S.library[id] && !S.jobs[id]).length;
  const nb = $('#n-dl');
  nb.textContent = nd || nu || '';
  nb.classList.toggle('badge-n', !nd && nu > 0);
  nb.title = !nd && nu ? tn(nu, '1 update ready', '{n} updates ready') : '';
  // A new launcher: the Update pill in the title bar, on every page.
  { const pill = $('#upd-pill'); if (pill) pill.hidden = !S.launcherUpd; }
  if (window.achSide) window.achSide();
  paintTheme();
  paintMacZoom();
  document.body.classList.toggle('nonames', !!ui.hide_names);
  document.body.classList.toggle('no-tv-btn', !!ui.hide_tv_btn);
  document.body.classList.toggle('no-support-btn', !!ui.hide_support);
  { const wm = $('#brand .wm'); const want = ui.theme === 'light' ? 'img/wordmark-dark.svg' : 'img/wordmark.svg'; if (wm && wm.getAttribute('src') !== want) wm.setAttribute('src', want); }
  const auto = innerWidth < 1180;
  $('#side').classList.toggle('auto', auto);
  document.body.classList.toggle('mini-side', !!ui.mini || auto);
  $('#side').classList.toggle('mini', !!ui.mini);
  // Names show as tooltips only when the sidebar shows icons alone.
  const iconsOnly = !!ui.mini || auto;
  for (const b of $$('.side .nav, .side .pin')) { const l = $('.lbl', b); if (l) { if (iconsOnly) b.title = l.textContent; else b.removeAttribute('title'); } }
  $('#collapse').title = ui.mini ? t('Expand') : t('Collapse');
  $('#collapse .lbl').textContent = ui.mini ? t('Expand') : t('Collapse');
  const list = pins().map((id) => byId(id) || (S.library[id] && { id, name: S.library[id].name })).filter(Boolean);
  $('#pins-h').hidden = !list.length;
  const html = list.map((a) => `<button type="button" class="pin${v === 'game' && S.arg === a.id ? ' on' : ''}" data-act="open" data-id="${esc(a.id)}" title="${esc(a.name)}"><span class="th">${a.cover ? pic(thumbOf(a.cover, 160)) : ''}${S.running.has(a.id) ? '<i class="run"></i>' : ''}</span><span class="lbl">${esc(a.name)}</span>${favMark(a.id, 'lbl pin-fav')}</button>`).join('');
  const box = $('#pins');
  if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
  for (const b of $$('.pin', box)) if (!iconsOnly) b.removeAttribute('title');
}
// The pinned games in a new order. Pins the launcher can't show right now (a catalog that hasn't
// loaded yet) keep their place at the end instead of being dropped.
function savePinOrder(shown) {
  const all = (S.settings.ui || {}).pins || [];
  const rest = all.filter((id) => !shown.includes(id));
  saveUi({ pins: [...shown, ...rest] }, true);
  renderSide();
}
// Moving a pinned game: dragged with the mouse (a press that moves a few pixels; a plain click still
// opens the game), or Alt+Up/Down on the focused one. Pointer events rather than HTML drag and drop,
// which the web view hands to the system's file drop on some PCs.
function pinDrag() {
  const box = $('#pins');
  let drag = null, eatClick = false;
  const rows = () => $$('.pin', box);
  box.addEventListener('pointerdown', (e) => {
    const pin = e.target.closest('.pin');
    if (!pin || e.button !== 0 || rows().length < 2) return;
    drag = { pin, id: pin.dataset.id, y: e.clientY, on: false, pointer: e.pointerId, to: 0 };
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dy = e.clientY - drag.y;
    if (!drag.on && Math.abs(dy) < 6) return;
    if (!drag.on) {
      drag.on = true;
      drag.list = rows();
      drag.from = drag.list.indexOf(drag.pin);
      drag.step = drag.pin.offsetHeight + (parseFloat(getComputedStyle(box).rowGap) || 0);
      drag.pin.setPointerCapture(e.pointerId);
      box.classList.add('sorting');
      drag.pin.classList.add('moving');
    }
    // The dragged game follows the pointer; the others slide aside to show where it lands.
    const lowest = -drag.from * drag.step, highest = (drag.list.length - 1 - drag.from) * drag.step;
    const shift = Math.max(lowest, Math.min(highest, dy));
    drag.to = drag.from + Math.round(shift / drag.step);
    drag.pin.style.transform = `translateY(${shift}px)`;
    drag.list.forEach((b, i) => {
      if (b === drag.pin) return;
      const down = drag.to < drag.from && i >= drag.to && i < drag.from;
      const up = drag.to > drag.from && i <= drag.to && i > drag.from;
      b.style.transform = down ? `translateY(${drag.step}px)` : up ? `translateY(${-drag.step}px)` : '';
    });
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const d = drag;
    drag = null;
    if (!d.on) return;
    // The click that ends a drag isn't a click on the game.
    eatClick = true;
    setTimeout(() => { eatClick = false; }, 0);
    box.classList.remove('sorting');
    d.pin.classList.remove('moving');
    d.list.forEach((b) => { b.style.transform = ''; });
    if (e.type === 'pointercancel' || d.to === d.from) return;
    const ids = d.list.map((b) => b.dataset.id);
    ids.splice(d.to, 0, ids.splice(d.from, 1)[0]);
    savePinOrder(ids);
  };
  box.addEventListener('pointerup', drop);
  box.addEventListener('pointercancel', drop);
  box.addEventListener('click', (e) => {
    if (!eatClick) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  box.addEventListener('keydown', (e) => {
    const pin = e.target.closest('.pin');
    if (!pin || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const ids = rows().map((b) => b.dataset.id);
    const from = ids.indexOf(pin.dataset.id), to = from + (e.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= ids.length) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    savePinOrder(ids);
    const moved = $(`.pin[data-id="${CSS.escape(pin.dataset.id)}"]`, box);
    if (moved) moved.focus();
  });
}
pinDrag();
// The island at the bottom: what's downloading, always in view.
function paintIsland() {
  const el = $('#isl');
  if (!el) return;
  const ids = Object.keys(S.jobs);
  const off = !ids.length || S.view === 'downloads' || document.body.classList.contains('tv-on') || document.body.classList.contains('phone-on');
  document.body.classList.toggle('isl-on', !off);
  if (off) { el.hidden = true; el.dataset.id = ''; return; }
  const id = ids[0], j = S.jobs[id], a = (j && j.plug && { name: j.name }) || byId(id) || { name: (S.library[id] || {}).name || id };
  const [l, r] = progLabel(j);
  const busy = !j || j.phase !== 'download' || !j.total;
  if (el.hidden || el.dataset.id !== id) {
    el.hidden = false; el.dataset.id = id;
    el.innerHTML = `<span class="th">${a.cover ? pic(thumbOf(a.cover, 160)) : ''}</span><span class="k"><b></b><small></small></span><span class="pc"></span><i class="ln"></i>`;
  }
  $('b', el).textContent = S.library[id] && !(j && j.plug) ? tf('Updating {name}', { name: a.name }) : tf('Installing {name}', { name: a.name });
  $('small', el).textContent = (ids.length > 1 ? tf('{n} more after it', { n: ids.length - 1 }) + ' · ' : '') + [l, r].filter(Boolean).join(' · ');
  $('.pc', el).textContent = busy ? '' : pct(j) + '%';
  const ln = $('.ln', el);
  ln.classList.toggle('busy', busy);
  ln.style.width = pct(j) + '%';
  el.setAttribute('aria-label', tf('{what}. Open Downloads.', { what: $('b', el).textContent }));
}

// Grids never end on a lone tile: pick a column count (one more or one fewer than fits) that
// leaves at least two on the last row.
function evenGrids(scope) {
  for (const g of $$('.grid, .shotgrid', scope)) {
    const n = Number(g.dataset.n) || g.children.length, min = g.closest('#llist') ? (Number(getComputedStyle(g.closest('#llist')).getPropertyValue('--tile')) || libTile()) * (g.closest('#llist.wide') ? 1.7 : 1) : g.classList.contains('shotgrid') ? 260 : g.classList.contains('compact') ? 140 : 160;
    const gap = parseFloat(getComputedStyle(g).columnGap) || 20, w = g.clientWidth;
    if (!w) continue;
    const fits = Math.max(1, Math.floor((w + gap) / (min + gap)));
    let cols = fits;
    if (n > fits) cols = [fits, fits - 1, fits + 1, fits - 2].find((c) => c >= 2 && n % c !== 1) || fits;
    else if (n > 1) cols = fits;
    g.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  }
}

function movePill() { moveTabPill(); }

// ---------- smooth changes ----------
// Only transform and opacity move, so it stays smooth on any screen, 60 Hz or 240 Hz.
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const calm = () => document.body.classList.contains('still');
const onScreen = (r) => r.bottom > -60 && r.top < innerHeight + 60 && r.width > 0;
// Where each element is now, so glideFrom can move it from there to where it ends up.
const spots = (els, rel) => { const o = rel ? rel.getBoundingClientRect() : { left: 0, top: 0 }; const m = new Map(); for (const el of els) { const r = el.getBoundingClientRect(); if (onScreen(r)) m.set(el, { x: r.left - o.left, y: r.top - o.top, w: r.width }); } return m; };
function glideFrom(before, rel, ms = 300) {
  if (calm()) return;
  const o = rel ? rel.getBoundingClientRect() : { left: 0, top: 0 };
  for (const [el, a] of before) {
    if (!el.isConnected) continue;
    const r = el.getBoundingClientRect();
    const dx = a.x - (r.left - o.left), dy = a.y - (r.top - o.top), k = r.width ? a.w / r.width : 1;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(k - 1) < 0.005) continue;
    el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${k})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: ms, easing: EASE });
  }
}
// A list of tiles drawn again (a filter, a sort, a search): the tiles that stay are the same
// elements, so their pictures never reload, and they glide to their new places; new ones fade in.
// With `opts.exit`, the tiles a filter takes out fade away where they stood while the rest glides over.
// A tile's markup, for telling whether it changed since the last draw: without its console line's
// id (newConId), which is new on every draw, so a tile an earlier morph brought in isn't taken for
// a changed one, thrown away and brought in again (its cover blinking) at every search or filter.
const tileSig = (html) => html.replace(/\bcon-\d+\b/g, 'con');
function morphList(box, html, opts = {}) {
  const oldGrid = $('.grid', box);
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const newGrid = tpl.content.querySelector('.grid');
  const fresh = [];
  if (oldGrid && newGrid && oldGrid.className === newGrid.className) {
    const old = new Map($$(':scope > .tile[data-id]', oldGrid).map((el) => [el.dataset.id, el]));
    const before = spots(old.values());
    const kids = [...newGrid.children].map((n) => {
      const o = old.get(n.dataset.id);
      if (o && (o.__sig === undefined || o.__sig === tileSig(n.innerHTML))) return o;
      n.__sig = tileSig(n.innerHTML);
      fresh.push(n);
      return n;
    });
    // The rest of the box (the count) comes from the new markup; the grid keeps its elements.
    // The grid that stays never leaves this page: a picture moved into the template and back
    // can be left blank (the covers and logos that went missing in the Library).
    const keep = oldGrid, stay = new Set(kids);
    // The tiles on their way out, measured while they still stand in place (the ones on screen only).
    const gridBox = keep.getBoundingClientRect();
    const leaving = opts.exit && !calm() ? [...old.values()].filter((el) => !stay.has(el) && before.has(el)).slice(0, 24).map((el) => ({ el, r: el.getBoundingClientRect() })) : [];
    for (const { el } of leaving) before.delete(el);
    // Only what has to move moves: a tile that is already in its place is never taken out of the page
    // (taking it out and back in makes its cover blink), so only the ones that change place glide.
    for (const c of [...keep.childNodes]) if (!stay.has(c)) c.remove();
    let slot = keep.firstChild;
    for (const k of kids) { if (k === slot) slot = slot.nextSibling; else keep.insertBefore(k, slot); }
    if (leaving.length) {
      keep.style.position = 'relative';
      const done = leaving.map(({ el, r }) => {
        Object.assign(el.style, { position: 'absolute', left: `${r.left - gridBox.left}px`, top: `${r.top - gridBox.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', pointerEvents: 'none' });
        keep.append(el);
        return el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.94)' }], { duration: 200, easing: EASE, fill: 'forwards' }).finished.catch(() => {}).then(() => el.remove());
      });
      Promise.all(done).then(() => { keep.style.position = ''; });
    }
    if (keep.parentNode === box && newGrid.parentNode === tpl.content) {
      const nodes = [...tpl.content.childNodes], at = nodes.indexOf(newGrid);
      for (const c of [...box.childNodes]) if (c !== keep) c.remove();
      keep.before(...nodes.slice(0, at));
      keep.after(...nodes.slice(at + 1));
    } else {
      const mark = document.createComment('');
      newGrid.replaceWith(mark);
      box.replaceChildren(...tpl.content.childNodes);
      mark.replaceWith(keep);
    }
    evenGrids(box);
    fitTitles(box);
    glideFrom(before);
    reviveSoon(box);
    watchMore();
  } else {
    box.replaceChildren(...tpl.content.childNodes);
    fresh.push(...$$('.grid > .tile', box));
    evenGrids(box);
    fitTitles(box);
    reviveSoon(box);
    watchMore();
  }
  if (calm()) return;
  let i = 0;
  for (const el of fresh) {
    if (!onScreen(el.getBoundingClientRect())) continue;
    el.animate([{ opacity: 0, transform: 'translateY(8px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 280, easing: EASE, delay: Math.min(i++, 10) * 14, fill: 'backwards' });
  }
}
// Discover's sort, filters and toggles: the controls change in place, the list morphs.
function updateDiscover() {
  if (S.view !== 'discover' || !$('#dlist')) return render(true);
  const f = S.find;
  for (const b of $$('.dctl [data-act="sort"]')) b.setAttribute('aria-checked', String(b.dataset.k === f.sort));
  const gr = $('.dctl [data-act="great"]');
  if (gr) gr.setAttribute('aria-checked', String(!!f.great));
  const ez = $('.dctl [data-act="easy-f"]');
  if (ez) ez.setAttribute('aria-checked', String(!!f.easy));
  const mp = $('.dctl [data-act="mp-f"]');
  if (mp) mp.setAttribute('aria-checked', String(!!f.mp));
  const dk = $('.dctl [data-act="deck-f"]');
  if (dk) dk.setAttribute('aria-checked', String(!!f.deckgreat));
  const en = $('.dctl [data-act="ended-f"]');
  if (en) en.setAttribute('aria-checked', String(!!f.hideEnded));
  const ai = $('.dctl [data-k="hide_ai"]');
  if (ai) ai.setAttribute('aria-checked', String(!!S.settings.hide_ai));
  const h = $('.dhead h1');
  if (h) h.textContent = S.q.trim() ? t('Search') : f.genre ? t(GENRES[f.genre]) : t('Catalog');
  const vals = { origin: f.origin || '', 'genre-sel': f.genre || '', 'show-sel': f.show || '' };
  for (const sl of $$('#main .dctl select[data-act]')) if (sl.dataset.act in vals && sl.value !== vals[sl.dataset.act]) sl.value = vals[sl.dataset.act];
  if (window.syncDrops) window.syncDrops();
  const hadEnded = !!$('#dlist .ended-box');
  morphList($('#dlist'), discoverGrid(), { exit: true });
  // The "Ended projects" box that has just appeared eases in after the list has settled, instead of popping.
  const box = $('#dlist .ended-box');
  if (box && !hadEnded && !calm()) box.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: EASE, delay: 160, fill: 'backwards' });
  paintStick();
}
function updateLibrary() {
  if (S.view !== 'library' || !$('#llist')) return render(true);
  const was = S.lib.filter;
  libFilterOk();
  if (was !== S.lib.filter) return render(true);
  for (const c of $$('.chips [data-act="libf"]')) c.classList.toggle('on', c.dataset.f === S.lib.filter);
  if (window.syncDrops) window.syncDrops();
  morphList($('#llist'), libraryGrid());
}
// The sidebar folds and opens with the page sliding along, instead of the page being drawn again.
function toggleSide() {
  const mini = !(S.settings.ui || {}).mini;
  const main = $('#main'), side = $('#side');
  S.settings.ui = Object.assign({}, S.settings.ui || {}, { mini });
  saveUi({ mini }, true);
  // The page settles once, after the sidebar is done: games glide to their new spots.
  const settle = () => {
    side.classList.remove('sliding');
    document.body.classList.remove('sliding');
    // Only the games in view glide; the rest just take their new places.
    const box = main.getBoundingClientRect();
    const inView = $$('.grid > .tile, .shelf .track > *', main).filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > box.top - 200 && r.top < box.bottom + 200; });
    const before = spots(inView, main);
    evenGrids(main);
    layoutShelves(main);
    fitTitles(main);
    moveTabPill();
    if (!calm()) glideFrom(before, main, 260);
  };
  if (calm()) { renderSide(); return settle(); }
  // The sidebar itself slides to its new width, and the page follows its edge.
  clearTimeout(toggleSide.t);
  // While it slides, the grids keep their columns at the size they are, so a frame only moves
  // the page instead of laying out every game again; they settle into their new size at the end.
  for (const g of $$('.grid', main)) {
    const c = g.firstElementChild;
    const n = (getComputedStyle(g).gridTemplateColumns || '').split(' ').filter(Boolean).length;
    if (c && n) g.style.gridTemplateColumns = `repeat(${n}, ${c.getBoundingClientRect().width}px)`;
  }
  document.body.classList.add('sliding');
  side.classList.add('sliding');
  void side.offsetWidth;
  renderSide();
  const gen = (toggleSide.gen = (toggleSide.gen || 0) + 1);
  const done = (e) => { if (e && (e.target !== side || e.propertyName !== 'width')) return; side.removeEventListener('transitionend', done); if (gen !== toggleSide.gen) return; clearTimeout(toggleSide.t); settle(); };
  side.addEventListener('transitionend', done);
  toggleSide.t = setTimeout(done, 420);
}

function go(view, arg, fromEl) {
  if (view === 'settings') { loadLibs(); loadPads(); if (S.view !== 'settings') S.myRepNew = S.myRepAll = S.myRepQ = S.myRepV = null; }
  if (view === 'shots') loadAllShots();
  if (view === 'support' || (view === 'settings' && S.setTab === 'support')) supportOpen();
  if (view === 'home') homeMaybe();
  if (view === 'game') retryReviews(arg);
  if (view === 'saves' && window.loadSavesAll) window.loadSavesAll();
  if (view === S.view && arg === S.arg) { if (view === 'game' && S.nextTab) { S.tab = S.nextTab; S.nextTab = null; } return render(true); }
  // Another page: a menu of the one being left goes with it. Ctrl+F and "/" (Discover) and an
  // opened link change the page without the click that closes menus.
  closeMenu();
  S.back.push({ view: S.view, arg: S.arg, tab: S.tab, scroll: $('#main').scrollTop });
  if (S.back.length > 40) S.back.shift();
  if (view === 'game') { S.from = S.view === 'game' ? S.from : S.view; S.tab = S.nextTab || 'overview'; S.nextTab = null; }
  const toTabs = view === 'game' && S.toTabs;
  S.toTabs = false;
  const swap = () => {
    S.view = view; S.arg = arg;
    // Discover opens at the top, so it starts again from the first page of its list.
    if (view === 'discover') S.dshow = DISCOVER_PAGE;
    // Reset before drawing: after it, the browser would have to lay the new page out again
    // just to clamp the old scroll position.
    $('#main').scrollTop = 0;
    S.anim = view === 'game' ? 'enter-game' : 'enter';
    render();
    if (toTabs) tabsToTop();
  };
  // A soft cross-fade between pages, where the window can do it (WebKitGTK on Linux can crash on it).
  if (S.os === 'windows' && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) { document.startViewTransition(swap); return; }
  swap();
  void fromEl;
}

// Patch Notes and Open in Updates: the game's page opens with its tab bar at the top of the window,
// just under the window's own bar (which lies over the page), so the release notes are in view
// instead of under the banner.
function tabsToTop() {
  const main = $('#main'), gp = $('#main .gp'), tabs = $('#main .gp .tabs');
  if (!main || !tabs) return;
  // The releases are often still loading, and a page that short can't scroll that far.
  gp.classList.add('to-tabs');
  const bar = ($('.topbar') || {}).offsetHeight || 0;
  const below = tabs.getBoundingClientRect().top - main.getBoundingClientRect().top;
  main.scrollTop += below - bar - 12;
}

function back() {
  if (back.busy) return;
  // A menu belongs to the page being left. The mouse's back button and Alt+Left come without the
  // click that closes menus, so a versions menu would otherwise stay over the page you go back to.
  closeMenu();
  const b = S.back.pop();
  if (!b) return go('home');
  if (b.view === 'game') retryReviews(b.arg);
  const main = $('#main'), cur = main.firstElementChild;
  const swap = () => {
    back.busy = false;
    S.view = b.view; S.arg = b.arg; S.tab = b.tab || 'overview';
    S.anim = 'enter-back';
    render();
    if (b.scroll) main.scrollTop = b.scroll;
  };
  if (calm() || !cur) return swap();
  // The page you're leaving sinks and fades, then the one you came from settles back in.
  back.busy = true;
  const out = cur.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(16px) scale(.985)' }], { duration: 160, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
  out.onfinish = swap;
  out.oncancel = swap;
}

// Only the progress bars move during a download; the rest of the page stays put.
function paintProgress(id) {
  const j = S.jobs[id];
  for (const el of $$(`[data-prog="${CSS.escape(id)}"]`)) {
    const [l, r] = progLabel(j), tr = $('.track', el);
    tr.classList.toggle('busy', !j || j.phase !== 'download' || !j.total);
    $('i', tr).style.width = pct(j) + '%';
    const s = $$('.lbl span', el); s[0].textContent = l; s[1].textContent = r;
  }
  for (const el of $$(`[data-prog-bar="${CSS.escape(id)}"]`)) el.style.width = pct(j) + '%';
}
function paintSetupProgress(id) {
  const ev = S.setupJobs && (S.setupJobs[id] || S.setupJobs[parentId(id)]);
  if (!ev) return;
  const sp = setupProg(ev);
  for (const el of $$(`[data-su-prog="${CSS.escape(id)}"]`)) {
    const tr = $('.track', el);
    if (tr) { tr.classList.toggle('busy', !sp.pct); $('i', tr).style.width = sp.pct + '%'; }
    const s = $$('.lbl span', el);
    if (s.length < 2) continue;
    s[0].textContent = sp.label;
    s[1].textContent = sp.pct ? sp.pct + '%' : '';
  }
}

// ---------- talking to the core ----------
async function refreshState() {
  const before = S.settings;
  const st = await invoke('get_state');
  // A setting the player changed while the core answered is newer than the answer. Settings another
  // read brought in meanwhile aren't the player's change. A change must replace S.settings to be
  // seen here, not write into it.
  const edited = !S.settingsMissing && S.settings !== before && S.settings !== S.settingsRead;
  const settings = edited ? S.settings : st.settings || S.settings;
  if (!edited) S.settingsRead = settings;
  S.removedPlayHistory = st.removedPlayHistory || {};
  if (st.settings) S.settingsMissing = false;
  Object.assign(S, { os: st.os, arch: st.arch, flatpak: !!st.flatpak, updatesItself: !!st.updatesItself, version: st.version, site: st.site, thumbs: st.thumbs || '', pictures: st.pictures || '', library: st.library || {}, arts: st.arts || {}, settings, roms: st.roms || [], steam: !!st.steam, deck: !!st.deck, bigArg: !!st.bigArg, desktopArg: !!st.desktopArg, noWindow: !!st.noWindow, canStartAtLogin: !!st.canStartAtLogin, noSound: !!st.noSound });
  setClock((S.settings.ui || {}).clock);
  // Each game's mode came with it (a setup that worked hands it back to Easy Setup).
  applyEasySkip();
  document.body.classList.toggle('linux', S.os === 'linux');
  document.body.classList.toggle('mac', S.os === 'macos');
  document.body.classList.toggle('cpu-draw', !!st.cpuDraw);
  S.running = new Set(st.running || []);
  // This PC's home folders, for taking them out of crash reports. Not S.home: that's Home's layout.
  S.homeDirs = st.home || {};
  document.body.classList.toggle('playing', S.running.size > 0);
  if (st.updateFailed && !S.updateFailedShown) { S.updateFailedShown = true; setTimeout(() => updateFailedModal(st.updateFailed), 1500); }
  if (st.libraryUnread && !S.libraryUnreadShown) { S.libraryUnreadShown = true; setTimeout(() => libraryUnreadNotice(st.libraryUnread), 1500); }
  libraryUnsaved(st.librarySave);
  S.missing = new Set(st.missing || []);
  const gk = gameSetKey();
  if (S.gameKey !== gk) { S.gameKey = gk; await loadGameSets(); S.gameSetsV = (S.gameSetsV || 0) + 1; } else expandLib();
  for (const id of Object.keys(S.library)) byId(id);
  // The core's list of jobs is the truth: one it no longer has is over (unless it was only just
  // started here), and one that just ended here isn't brought back by an answer sent a moment before.
  const live = new Set(st.jobs || []), now = Date.now();
  for (const id of Object.keys(S.jobs)) if (!live.has(id) && !S.jobs[id].held && now - (S.jobs[id].at || 0) > 5000) delete S.jobs[id];
  for (const id of live) if (!S.jobs[id] && !(now - (ENDED[id] || 0) < 5000)) S.jobs[id] = { id, phase: 'prepare', done: 0, total: 0, at: now };
  // Setups running in the background come with the state, so this is one call, not two.
  S.setupJobs = Object.fromEntries(Object.entries(st.setupJobs || {}).map(([id, ev]) => [idOnPage(id), ev]));
  await renewSupport();
}
const ENDED = {};

async function loadCatalog(force, asked) {
  try {
    const r = await (asked || invoke('get_catalog', { force: !!force }));
    const was = S.cat;
    S.cat = Object.assign({ apps: [], origins: [] }, r.data);
    if (anotherList(was, S.cat)) forgetNoMods();
    S.offline = !!r.offline;
    S.listGate = '';
    S.owned = ownedHere(S.owned);
    // The art of the games in the Library is kept on disk, so it shows offline too. The rest comes
    // as it's shown (and is kept from then on).
    // Kept for offline use, but not while the window is opening: a while later, at the sizes shown.
    const urls = uniq(S.cat.apps.filter((a) => S.library[a.id]).flatMap((a) => [thumbOf(catalogArt(a, 'cover'), tileThumb()), catalogArt(a, 'hero') || '', catalogArt(a, 'logo')]).filter(Boolean).map(webUrl)).filter((u) => /^https?:/.test(u));
    if (urls.length) setTimeout(() => invoke('prefetch_images', { urls }).catch(() => {}), 15000);
    // The list says there's no version for this system: check the releases themselves.
    // Only for entries that don't say which systems they're for: the list's own answer is trusted.
    const ask = S.cat.apps.filter((a) => a.repo && !a.soon && !(a.systems || []).length && !(a.assets && Object.keys(a.assets).length)).map((a) => a.id);
    if (ask.length) invoke('build_check', { ids: ask }).then((b) => { S.builds = Object.assign({}, S.builds, b); if (Object.values(b).some(Boolean)) { render(true); if (window.tvRefresh) window.tvRefresh(); } }).catch(() => {});
  } catch (e) {
    // No list on disk and the site can't be reached: the Library still works, and the "Offline"
    // mark says why Discover is empty. No popup.
    if (!S.cat) S.cat = { apps: [], origins: [] };
    // Android while it's for testers only: the website said why (signed out, or not a tester).
    const why = String((e && e.message) || e || '').replace(/^[A-Z_]+\|/, '');
    S.listGate = /only open to testers/.test(why) ? why : '';
    S.offline = !S.listGate;
  }
}
// Android: the Library follows the games installed on the device, checked at start and whenever the
// launcher comes back to the front (after Android's installer, its Uninstall question, or a game).
async function androidSync() {
  if (S.os !== 'android') return false;
  let changed = false;
  try { changed = await invoke('android_sync'); } catch (e) { return false; }
  if (changed) { try { await refreshState(); } catch (e) { /* shown on the next look */ } render(true); androidRedraw(); }
  // Android doesn't say when a game closes: coming back to the launcher is when the saves of the
  // games it opened are copied (and sent with cloud saves on). Each one says so with a 'saves' event.
  invoke('android_back').catch(() => {});
  return changed;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) androidSync(); });
// Whichever Android layout is on screen, drawn again with what changed.
function androidRedraw() {
  if (window.tvRefresh) window.tvRefresh();
  if (window.phoneRefresh) window.phoneRefresh();
}
// The list was asked for again in the background: the copy on disk was over an hour old as the window
// opened, the half-hourly look, a push from the site, or the site answering again after Offline. It
// comes each time the site answers, changed or not.
const approvedReleases = () => JSON.stringify(Object.keys(S.library).sort().map((id) => {
  const a = byId(id) || {};
  return [id, a.tag, a.linux_tag, a.macos_tag, a.version, a.repo];
}));
// Whether a list is another one than the list before it. The website stamps each list it builds
// (`updated`), so the same list asked for again keeps its stamp. A list without one counts as another.
const anotherList = (was, now) => !was || !now || !was.updated || was.updated !== now.updated;
// "No mods" was the answer of the list before this one: every game that had it is asked about again.
// A game with mods keeps its answer, so an open Mods tab doesn't blink.
function forgetNoMods() {
  for (const id of Object.keys(S.mods)) if (S.mods[id] === null) delete S.mods[id];
}
T.event.listen('catalog-fresh', async () => {
  const before = approvedReleases(), was = S.cat;
  try { await loadCatalog(false); } catch (e) { return; }
  // Another list can set up games the one before didn't.
  if (anotherList(was, S.cat)) await loadEasy(true);
  render(true);
  // render() draws the desktop's pages (and the phone layout on Android); Big Picture draws its own.
  // It builds its whole page again, so it's asked only for a list that changed, and it does nothing
  // while Big Picture is off.
  if (window.tvRefresh && anotherList(was, S.cat)) window.tvRefresh();
  if (approvedReleases() === before) return;
  await afterCatalog();
});
// A Forgejo project's own setup file came in: Easy Setup can show for it now.
T.event.listen('profiles-fresh', () => loadCatalog(false).then(() => loadEasy(true)).then(() => render(true)).catch(() => {}));
// A game the player added by its link is on the list now: their copy moved over to the list's one.
T.event.listen('mine-merged', async (e) => {
  const list = (e && e.payload) || [];
  try { await refreshState(); } catch (err) { /* it shows on the next look */ }
  for (const m of list) {
    toast(tf('{name} is in the Catalog now. Your copy moved over to it.', { name: m.name || m.to }));
    if (S.arg === m.from) S.arg = m.to;
    if (window.tvRemap) window.tvRemap(m.from, m.to);
  }
  render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
});
// A recomp's releases came in fresh in the background: the list on disk changed, so a copy read
// before it is out of date (relsKey), even one still on its way.
T.event.listen('releases-fresh', ({ payload }) => {
  const repo = payload && payload.repo;
  if (!repo) return;
  S.relsFresh = S.relsFresh || {};
  S.relsFresh[repo] = (S.relsFresh[repo] || 0) + 1;
  if (S.rels[repo]) relsFor(repo);
});
// What a project's releases were read for: the releases the store lists for its games, the update
// the launcher found for each, and how often the list on disk changed since (releases-fresh). Any
// of them moving means the core has a newer list, so a copy read for another key is read again, on
// every path that learns of a newer release, not only the Catalog's Refresh.
function relsKey(repo) {
  const games = ((S.cat || {}).apps || []).filter((a) => a.repo === repo);
  const listed = games.map((a) => [a.id, a.tag, a.linux_tag, a.macos_tag, a.version]);
  const found = Object.entries(S.updates || {}).filter(([id]) => ((S.library || {})[id] || {}).repo === repo || games.some((a) => a.id === id));
  return JSON.stringify([(S.relsFresh || {})[repo] || 0, listed, found.sort()]);
}
// A project's releases as the window has them, read again when they were read for another key.
// Until the newer copy is in, the one it had stays.
function relsFor(repo) {
  const r = S.rels[repo];
  if (!r || r.key !== relsKey(repo)) loadRels(repo);
  return S.rels[repo] || { list: [] };
}

// `wait`: the read on its way, for a caller that asks while it is.
async function loadRels(repo, force) {
  if (!repo) return;
  if (S.rels[repo] && S.rels[repo].loading) return S.rels[repo].wait;
  const had = S.rels[repo] || {}, previous = had.archived;
  const key = relsKey(repo);
  let done;
  const wait = new Promise((ok) => { done = ok; });
  S.rels[repo] = { loading: true, list: had.list || [], archived: previous, key: had.key, wait };
  let statusChanged = false;
  try {
    const r = await invoke('get_releases', { repo, force: !!force });
    const archived = typeof r.archived === 'boolean' ? r.archived : previous;
    S.rels[repo] = { list: Array.isArray(r.data) ? r.data : [], archived, key };
    // What the Updates tab knows of each release came from the list on disk when it asked. This
    // list can be newer (fetched in the background after the tab opened, or after Refresh), and a
    // release only it has would read "No build for your system": the tab asks again.
    S.updInfo = {};
    statusChanged = archived !== previous;
  } catch (e) {
    // Offline, or GitHub's limit: what it had stays, and the tab says this one couldn't be read.
    S.rels[repo] = { list: had.list || [], error: String(e), archived: previous, key };
  }
  done();
  if (S.view === 'game') refreshGame();
  else if (S.view === 'settings' && S.setTab === 'changelog' && repo === SELF_REPO) setSection('changelog', false);
  else if (statusChanged && ['home', 'discover', 'library'].includes(S.view)) render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}

// Like the website: when the pointer rests on a game (or it gets focus), what its page shows from
// the site starts loading, so the page has it when it opens. Once per game per session.
let warmT = 0;
function warmGame(el) {
  const id = el.dataset.id, a = id && byId(id);
  if (!a || S.view === 'game') return;
  if (S.reports[id] === undefined && !a.soon && !(S.library[id] && S.library[id].local)) loadReports(id);
  if (a.repo) relsFor(a.repo);
}
for (const ev of ['pointerover', 'focusin']) {
  document.addEventListener(ev, (e) => {
    const el = e.target.closest && e.target.closest('[data-act="open"][data-id]');
    clearTimeout(warmT);
    if (el && !document.body.classList.contains('tv-on')) warmT = setTimeout(() => warmGame(el), 300);
  });
}

// Free Up Space, on the Your Copy card: the copy the game doesn't read anymore goes to the bin.
const binName = () => S.os === 'windows' ? t('Recycle Bin') : t('Trash');
function spareRow(id, su) {
  const sp = su && su.spare;
  if (!sp || !sp.path) return '';
  const why = sp.why === 'built' ? t('The game was built from your copy and plays without it.') : t('The launcher unpacked your copy into the game\'s folder, so the game plays without it.');
  const gain = sp.size ? tf('Moving it to the {bin} frees {size}.', { bin: binName(), size: fmtB(sp.size) }) : tf('Moving it to the {bin} frees the space it takes.', { bin: binName() });
  return `<div class="set-row"><div class="k"><b>${esc(t('Free Up Space'))}</b><span>${esc(why)} ${esc(gain)}</span></div><button type="button" class="btn" data-act="free-space" data-id="${esc(id)}">${esc(t('Free Up Space'))}</button></div>`;
}
async function freeUpSpace(id) {
  const su = S.setup[id], sp = su && su.spare;
  if (!sp) return;
  // A setup step that kept what it needs (prepare.keeps_copy) builds updates from that, not the copy.
  const again = su.kept ? t('Updates build it again from what the game kept. Setting it up again from the start asks for your copy again.') : t('Setting the game up again, or an update that builds it again, asks for your copy again.');
  const v = await ask(t('Free Up Space?'), `<p>${esc(tf('{file} goes to the {bin}. You can put it back from there.', { file: sp.path, bin: binName() }))}</p><p class="muted">${esc(again)}</p>`,
    [{ label: tf('Move to the {bin}', { bin: binName() }), icon: 'bin', v: 'yes', main: true }, { label: t('Cancel'), icon: 'chevL', v: null }]);
  if (v !== 'yes') return;
  try {
    const freed = await invoke('free_up_space', { id });
    toast(freed ? tf('{size} freed. Your copy is in the {bin}.', { size: fmtB(freed), bin: binName() }) : tf('Your copy is in the {bin}.', { bin: binName() }));
  } catch (e) { fail(e); }
  forgetSetup(id);
  await loadSetup(id);
  render(true);
}
// Pause Updates (a game's ⋯ menu): the game stays on the version it has. Its update is kept apart,
// out of Update, Update All and automatic updates, and the game page says one is out.
function heldIds() { return new Set(((S.settings.ui || {}).hold_updates || []).filter((x) => typeof x === 'string')); }
function holdUpdates() {
  const hold = heldIds();
  S.held = {};
  for (const id of Object.keys(S.updates || {})) if (hold.has(id)) { S.held[id] = S.updates[id]; delete S.updates[id]; }
}
function holdItem(id) {
  const g = S.library[id];
  if (!g || g.local) return [];
  return [{ act: 'hold-up', id, label: t('Pause Updates'), icon: 'pause', check: heldIds().has(id) }];
}
async function toggleHold(id) {
  const hold = heldIds(), on = !hold.has(id);
  if (on) hold.add(id); else hold.delete(id);
  await saveUi({ hold_updates: [...hold] }, true);
  if (on && S.updates[id]) { (S.held = S.held || {})[id] = S.updates[id]; delete S.updates[id]; }
  // A paused update was found for the install the game had then. One installed, picked or rolled
  // back since makes it stale; the next check finds the right one.
  if (!on && (S.held || {})[id]) { if (stillChecked(id, (S.updBasis || {})[id])) S.updates[id] = S.held[id]; delete S.held[id]; }
  const name = (S.library[id] || {}).name || id;
  toast(on ? tf('{name} stays on the version it has.', { name }) : tf('{name} gets updates again.', { name }));
  renderSide();
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
  render(true);
}
window.holdItem = holdItem;
window.toggleHold = toggleHold;
window.autoUpdates = autoUpdates;
window.toggleAutoUpdate = toggleAutoUpdate;
// A game's own Update automatically (its Manage tab). While Settings updates every game,
// off puts just this game on the skip list and on takes it off again; its own setting only changes
// when Settings doesn't already cover it.
async function toggleAutoUpdate(id) {
  const g = S.library[id];
  if (!g) return;
  const on = !autoUpdates(id);
  const all = autoUpdateAll();
  const setOwn = on ? !all : !!g.auto_update;
  const skip = autoUpSkipped();
  if (on) skip.delete(id); else skip.add(id);
  try {
    if (setOwn) S.library[id] = await invoke('set_game_options', { id, args: null, autoUpdate: on });
    if (all) await saveUi({ auto_update_skip: [...skip] }, true);
  } catch (err) { return fail(err); }
  toast(on ? tf('{name} updates by itself now.', { name: g.name }) : t('Updates wait for you again.'));
  render(true);
}
// A game's own Update This Game's Mods Automatically, the way toggleAutoUpdate works for the game.
// Turned on, the updates already found go in now.
async function toggleModsAuto(id) {
  const g = S.library[id];
  if (!g) return;
  const on = !modsAuto(id);
  const all = modsAutoAll();
  const setOwn = on ? !all : !!g.mods_auto;
  const skip = modsAutoSkipped();
  if (on) skip.delete(id); else skip.add(id);
  try {
    if (setOwn) S.library[id] = await invoke('set_game_options', { id, args: null, modsAuto: on });
    if (all) await saveUi({ mods_auto_skip: [...skip] }, true);
  } catch (err) { return fail(err); }
  render(true);
  if (window.tvRefresh) window.tvRefresh();
  if (on) autoUpdateMods(id);
}
// Update toasts count games, like the rest of the launcher. Several recomps of one game are named
// by the game; a single recomp keeps its own name.
function updateName(ids) {
  if (ids.length === 1) return (S.library[ids[0]] || {}).name || '';
  const a = libApp(S.library[ids[0]] || { id: ids[0] });
  return a.game || a.name || '';
}
const updateGames = (ids) => gameCount(ids.map((id) => libApp(S.library[id] || { id })));
function updatingLine(ids) {
  const n = updateGames(ids);
  if (n > 1) return tf('Updating {n} games.', { n });
  return tf('Updating {name}.', { name: updateName(ids) });
}
function readyLine(ids) {
  const n = updateGames(ids);
  if (n > 1) return tf('Updates are ready for {n} games.', { n });
  const name = updateName(ids);
  return name ? tf('An update is ready for {name}.', { name }) : t('An update is ready for a game.');
}
let updateCheckRevision = 0;
// The newest catalog update check, so an install link at start-up can wait for its answer. Pending
// until the first one starts.
let updFirst;
let updLatest = new Promise((ok) => { updFirst = ok; });
// The update check for the catalog that just came in: the saved one at startup, a fresh one later.
// A fresh one can land while the startup check still waits on its answer. Moving the revision on
// retires that older check, so its late answer (from the old list) can't undo this one.
function afterCatalog() {
  if (S.settings?.check_updates === false) { updFirst(); return Promise.resolve(); }
  updateCheckRevision++;
  updLatest = checkUpdates();
  updFirst(updLatest);
  return updLatest;
}
// Resolves once the newest catalog update check has answered: one that a newer check took over
// waits for that newer one too. Never longer than half a minute.
async function updatesIn() {
  const end = Date.now() + 30000;
  let p;
  while (p !== updLatest && Date.now() < end) {
    p = updLatest;
    await Promise.race([p.catch(() => {}), new Promise((ok) => setTimeout(ok, end - Date.now()))]);
  }
}
// Whether a game is still the install an update check looked at (was: the game then, with the
// download it had started), so that check's answer still applies to it.
function stillChecked(id, was) {
  const g = S.library[id];
  if (!g || !was || g.local || g.pinned) return false;
  // A download started since shows here at once. One that's done shows in the keys below: every
  // download writes a new install record, with a new updated_at.
  if (was.download !== (S.dlArgs || {})[id]) return false;
  return ['repo', 'path', 'tag', 'installed_at', 'updated_at'].every((key) => g[key] === was[key]);
}
// byButton: Downloads' Check for Updates, whose button says what it found, so no toasts here.
// Answers true when it checked, 'stale' when a newer check took over, false when it failed.
async function checkUpdates(loud, byButton) {
  const revision = updateCheckRevision;
  // A release chosen while this check waits takes priority, even before its library refresh arrives.
  const checked = Object.fromEntries(Object.entries(S.library).map(([id, g]) => [id, { ...g, download: (S.dlArgs || {})[id] }]));
  try {
    const updates = await invoke('check_updates', { force: !!loud });
    // Overtaken by a newer check (a release picked while it waited): not a failure, the newer one answers.
    if (revision !== updateCheckRevision) return 'stale';
    // A version the player chose to skip (its download kept failing) stays out until a newer one.
    const skip = (S.settings.ui || {}).skip_ver || {};
    S.updates = Object.fromEntries(Object.entries(updates).filter(([id, tag]) => skip[id] !== tag && stillChecked(id, checked[id])));
    // Kept for Resume Updates, which checks a paused update still fits the game.
    S.updBasis = checked;
    holdUpdates();
    S.updInfo = {};
    S.updLookedAt = Date.now();
  } catch (e) { if (loud && !byButton) fail(e); return false; }
  // A check the player asked for fetched the games list again in the core: the window reads it, so
  // the game's page names the release it found (Latest version) without a restart.
  if (loud) {
    const was = S.cat;
    await loadCatalog(false);
    if (anotherList(was, S.cat)) await loadEasy(true);
  }
  renderSide();
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
  if (S.view === 'downloads') render(true);
  // Never on its own to a version the site found crashing for a lot of players, nor into a game
  // that's being uninstalled or set up (the core turns that down: the next check updates it).
  const auto = Object.keys(S.updates).filter((id) => autoUpdates(id) && !S.running.has(id) && !S.jobs[id] && !settingUp(id) && !S.uninstalling.has(parentId(id)) && !(S.paused || {})[id] && !badVersion(byId(id), S.updates[id]));
  for (const id of auto) updateGame(id);
  if (auto.length) toast(updatingLine(auto));
  const waiting = Object.keys(S.updates).filter((k) => !auto.includes(k));
  if (waiting.length && !byButton) toast(readyLine(waiting));
  if (['home', 'library', 'game'].includes(S.view)) render(true);
  // Mod updates are looked for only after the games', so the stores aren't asked more often.
  checkModUpdates();
  return true;
}
// Downloads drawn again where it's showing: the desktop page, or Big Picture's.
function redrawCheckAll() {
  if (S.view === 'downloads') render(true);
  if (window.tvRedraw) window.tvRedraw();
}
// Downloads' Check for Updates: every game and RecompLauncher in one press. Game updates it finds
// show in the list; a new RecompLauncher only as the title bar's Update pill, as it always does.
// GitHub and the site are asked again once a minute at most.
async function checkAll() {
  if (S.updBtn && S.updBtn.busy) return;
  clearTimeout(S.updBtnTimer);
  S.updBtn = { busy: true };
  redrawCheckAll();
  const now = Date.now();
  const fresh = now - (S.updCheckedAt || 0) >= 60e3;
  if (fresh) S.updCheckedAt = now;
  const selfFresh = now - (S.selfCheckedAt || 0) >= 60e3;
  if (selfFresh) S.selfCheckedAt = now;
  // At least a moment of "Checking…", so a quick answer doesn't look like nothing happened.
  const pause = new Promise((r) => setTimeout(r, 900));
  const [games, self] = await Promise.all([checkUpdates(fresh, true), lookForLauncher(false, selfFresh), pause]);
  const found = Object.keys(S.updates).filter((id) => S.library[id]).length;
  S.updBtn = { bad: games === false || !self || offNow(), found };
  S.updBtnTimer = setTimeout(() => { S.updBtn = null; redrawCheckAll(); }, 4000);
  redrawCheckAll();
}
// When the games were last looked at, for under the button.
function checkedAgo() {
  if (!S.updLookedAt) return '';
  const mins = Math.floor((Date.now() - S.updLookedAt) / 60e3);
  if (mins < 1) return t('Checked just now');
  if (mins < 60) return tn(mins, 'Checked 1 min ago', 'Checked {n} min ago');
  return tn(Math.floor(mins / 60), 'Checked 1 hour ago', 'Checked {n} hours ago');
}

// A new language: saved, then everything drawn again in it.
async function setLanguage(code) {
  const ui = Object.assign({}, S.settings.ui || {}, { lang: code });
  const next = Object.assign({}, S.settings, { ui });
  try { if (!S.settingsMissing) await invoke('save_settings', { settings: next }); S.settings = next; } catch (e) { return fail(e); }
  await loadLang(code === 'auto' ? systemLang() : code);
  tDom();
  render(true);
  trayWords();
  if (window.tvRefresh) window.tvRefresh();
}
window.setLanguage = setLanguage;
// Another section of Settings: only the right side changes, with a short fade. The list on the
// left and the page around it stay as they are.
function setSection(k, fade = true) {
  if (S.view !== 'settings') { S.setTab = k; return go('settings'); }
  // Your Reviews opened again: what's new is worked out afresh, and it shows the first ones only.
  if (k !== S.setTab) S.myRepNew = S.myRepAll = S.myRepQ = S.myRepV = null;
  S.setTab = k;
  if (k === 'support') supportOpen();
  const ob = $('#main .set-body');
  if (!ob) return render(true);
  const tmp = document.createElement('div');
  tmp.innerHTML = pageSettings();
  const nb = tmp.querySelector('.set-body');
  if (!nb) return render(true);
  // The same section with new values (a pad plugged in): patched in place, without a flicker.
  if (k === ob.dataset.sec) morphNode(ob, nb);
  else {
    if (fade) nb.classList.add('swap');
    ob.replaceWith(nb);
  }
  for (const b of $$('#main .set-tab')) { const on = b.dataset.k === k; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  if (k === 'pads' && fade) loadPads();
  const main = $('#main'), wrap = $('.set-wrap', main);
  if (fade && wrap && main.scrollTop > wrap.offsetTop - 20) main.scrollTop = Math.max(0, wrap.offsetTop - 20);
}
// One save at a time, each with everything changed so far: two quick toggles both stick.
let settingsSaving = Promise.resolve();
// `quiet`: the caller has already shown the change itself, so the page isn't drawn again.
// Skip Easy Setup (a game's setup window or Manage tab, or Easy Setup off in Settings for new
// games): those games install as they come and set themselves up. S.easyAll is every game Easy
// Setup can do; S.easy the ones it does. An installed game says it in its own mode ('own': the
// player sets it up), whatever Settings say; one not installed yet by the Settings switch or
// ui.easy_skip (set by older versions, from the game's menu).
function applyEasySkip() {
  const ui = S.settings.ui || {}, skip = new Set(ui.easy_skip || []), lib = S.library || {};
  const record = (id) => lib[id] || (typeof parentId === 'function' ? lib[parentId(id)] : undefined);
  const own = (id) => { const g = record(id); return g ? g.mode === 'own' : !!ui.easy_skip_all || skip.has(id); };
  S.easy = new Set([...(S.easyAll || [])].filter((id) => !own(id)));
}
// Settings → Start with your PC (desktop and Big Picture). The system's own startup list changes
// first, and the switch shows what the system took: a Flatpak's desktop can ask the player first.
async function startAtLogin(on) {
  let now = !!S.settings.start_at_login;
  try { now = await invoke('set_start_at_login', { on }); } catch (e) { fail(e); return now; }
  S.settings = Object.assign({}, S.settings, { start_at_login: now });
  if (on && !now) toast(t('Your desktop didn\'t allow RecompLauncher to start when you sign in.'), true);
  return now;
}

// A Mac opens the window at login; elsewhere it waits by the clock.
function startAtLoginNote() {
  if (S.os === 'macos') return t('RecompLauncher opens when you log in. It also shows in System Settings under Login Items.');
  return t('RecompLauncher starts when you sign in and waits by the clock. It also shows in your system\'s startup apps.');
}

function saveSettings(patch, quiet) {
  const gameNamesWas = !!(S.settings.ui || {}).game_names;
  S.settings = Object.assign({}, S.settings, patch);
  applyEasySkip();
  // Show Game Names picks the view Discover opens on: changing it, even back again, drops the
  // view the player picked by hand (byGame).
  if (!!(S.settings.ui || {}).game_names !== gameNamesWas) S.discBy = null;
  setClock((S.settings.ui || {}).clock);
  settingsSaving = settingsSaving.then(() => (S.settingsMissing ? null : invoke('save_settings', { settings: S.settings }))).catch((e) => fail(e)).then(renewSupport).then(() => { if (!quiet) render(true); });
  return settingsSaving;
}

// ---------- picking a file or folder: the launcher's own browser ----------
// pickFile({title, directory, filters, defaultPath}) resolves to a path, or null when cancelled.
// TV mode draws its own (tv.js); the system's picker is still one click away.
function systemPicker(opts) {
  const { program, keys, ...options } = opts;
  if (T.dialog && T.dialog.open) return T.dialog.open(options);
  return invoke('plugin:dialog|open', { options });
}
const FB_ICONS = {
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H10l2 2.5h7.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  game: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H10l2 2.5h7.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/><circle cx="12" cy="14" r="2.6"/>',
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  rom: '<path d="M6 3h12v14l-3 4H6z"/><path d="M9 7h6M9 11h6"/>',
  program: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  drive: '<rect x="3" y="7" width="18" height="10" rx="2"/><circle cx="17" cy="12" r="1"/>',
  desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  documents: '<path d="M6 3h8l4 4v14H6z"/><path d="M9 12h6M9 16h6"/>',
  downloads: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-6h4v6"/>',
  games: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  library: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
};
Object.assign(FB_ICONS, {
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  pin: '<path d="M9 3.5h6l-1 5.5 4 3v2H6v-2l4-3z"/><path d="M12 14v6.5"/>',
  zip: '<path d="M6 3h9l4 4v14H6z"/><path d="M11 5h2M11 8h2M11 11h2M10.5 14h3v4h-3z"/>',
});
const fbIcon = (k, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FB_ICONS[k] || FB_ICONS.file}</svg>`;
// The files a picker wants: by extension, or anything when it says '*'.
// Archives show in every picker, to be extracted on the spot.
const FB_ARCHIVE = /\.(zip|7z|rar)$/i;
function fbAccepts(opts, e) {
  if (!e.dir && FB_ARCHIVE.test(e.name)) return true;
  return fbTakes(opts, e);
}
// What can be picked (an archive only when the picker asks for one).
function fbTakes(opts, e) {
  if (e.dir) return true;
  if (opts.directory) return false;
  const exts = (opts.filters || []).flatMap((f) => f.extensions || []);
  if (!exts.length || exts.includes('*')) return true;
  const x = (e.name.split('.').pop() || '').toLowerCase();
  return exts.includes(x);
}
// A bundle is selectable only when choosing a program, never as a ROM or ordinary file.
function fbProgramBundle(opts, e) {
  return S.os === 'macos' && !!opts.program && !opts.directory && e.dir && /\.app$/i.test(e.name);
}
// Where a picker starts: what it was given, else where this kind of picker was last, else the
// first game folder, else Downloads.
const FB_LAST = {};
// Keys files have a last folder of their own: a game's copy and its keys are picked one after the
// other, and mostly from two folders. Only the folder is remembered, the file is picked for each game.
const fbKind = (opts) => (opts.keys ? 'keys' : opts.directory ? 'dir' : 'file');
function fbLast(opts) {
  const kind = fbKind(opts);
  let last = FB_LAST[kind];
  try { last = last || localStorage.getItem('fb-' + kind); } catch (e) { /* fine */ }
  // The first keys file: where the last file was, often the copy it goes with.
  return last || (opts.keys ? fbLast({}) : '');
}
function fbStart(opts, places) {
  return opts.defaultPath || fbLast(opts) || (places.games[0] || {}).path || (places.quick.find((q) => q.kind === 'downloads') || places.quick[0] || places.drives[0] || {}).path || '';
}
function fbRemember(opts, dir) {
  const key = fbKind(opts);
  FB_LAST[key] = dir;
  try { localStorage.setItem('fb-' + key, dir); } catch (e) { /* fine */ }
}
// The pieces of a path, for the clickable trail: C:\Games\PS2 -> C:\, Games, PS2.
function fbCrumbs(path) {
  // A network share, \\server\share\folder: the share is the first piece.
  const unc = /^\\\\([^\\]+)\\([^\\]+)\\?(.*)$/.exec(path);
  if (unc) {
    let acc = `\\\\${unc[1]}\\${unc[2]}\\`;
    const out = [{ name: `\\\\${unc[1]}\\${unc[2]}`, path: acc }];
    unc[3].split(/\\+/).filter(Boolean).forEach((p) => { acc += (acc.endsWith('\\') ? '' : '\\') + p; out.push({ name: p, path: acc }); });
    return out;
  }
  const win = /^[a-zA-Z]:/.test(path) || path.includes('\\');
  const sep = win ? '\\' : '/';
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const out = [];
  let acc = win ? '' : '/';
  if (!win) out.push({ name: '/', path: '/' });
  parts.forEach((p, i) => {
    acc = win ? (i === 0 ? p + sep : acc + (acc.endsWith(sep) ? '' : sep) + p) : acc + (acc.endsWith('/') ? '' : '/') + p;
    out.push({ name: i === 0 && win ? p : p, path: acc });
  });
  return out;
}
// Lighter Launcher: no animations or moving pictures (CSS does the rest).
function applyLighter() {
  const st = S.settings || {};
  // A phone or TV box draws lighter by default too, as a handheld PC does: their graphics chips are
  // small next to a PC's, and the moving backdrop and blurs are what cost the most.
  document.body.classList.toggle('lighter', st.lighter == null ? !!S.handheld || S.os === 'android' : !!st.lighter);
  // Nothing animates: Lighter Launcher turned on by the player, or the system asking for less
  // motion. Not on Linux, where game-mode sessions on handhelds ask for that by default and the
  // menus would stop moving; Lighter Launcher still turns it off there. A handheld that's lighter
  // only by default keeps its animations (the blur and moving pictures stay off).
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches && S.os !== 'linux';
  document.body.classList.toggle('still', st.lighter === true || reduce);
  // Animated avatar rings on screen follow at once (player-card.js).
  if (typeof window !== 'undefined' && window.pfRingsRefresh) window.pfRingsRefresh();
}
// Linux: some PCs draw the window slowly (the web view's safer way of drawing, mostly). Frames
// are timed only while something moves (a scroll, a key, a click, the controller), and once
// they're slow more often than not, the player hears about the two settings that help, once.
function watchSlow() {
  if ((S.os !== 'linux' && S.os !== 'macos') || (S.settings.ui || {}).slow_told) return;
  let busyUntil = 0, last = 0, running = false, frames = 0, slow = 0, sampled = 0, done = false;
  const tick = (now) => {
    if (done) return;
    if (now > busyUntil) { running = false; last = 0; return; }
    if (last) { const d = now - last; if (d < 1000) { frames++; sampled += d; if (d > 45) slow++; } }
    last = now;
    // Measure active rendering time: waiting for 300 frames takes longest when rendering is slow.
    if (sampled >= 2000 && frames >= 30) {
      if (slow / frames > 0.4 && !document.body.classList.contains('lighter') && !document.querySelector('.scrim')) { done = true; return tellSlow(); }
      frames = 0; slow = 0; sampled = 0;
    }
    requestAnimationFrame(tick);
  };
  window.pokeSlow = () => {
    if (done || document.hidden || S.running.size || document.body.classList.contains('tv-on')) return;
    busyUntil = performance.now() + 500;
    if (!running) { running = true; last = 0; requestAnimationFrame(tick); }
  };
  for (const e of ['wheel', 'scroll', 'keydown', 'pointerdown']) addEventListener(e, window.pokeSlow, { passive: true, capture: true });
}
function tellSlow() {
  saveUi({ slow_told: true }, true).catch(() => {});
  modal(`<h2>${esc(t('The Launcher Is Drawing Slowly Here'))}</h2>
    <p>${esc(S.os === 'macos' ? t('Scrolling and animations are choppy on this Mac. Lighter Launcher turns off the animations and moving pictures, which makes it smoother.') : t('Scrolling and animations are choppy on this PC. Lighter Launcher turns off the animations and moving pictures, which makes it smoother. If it\'s still choppy, try Graphics Mode: Faster in Settings → Appearance.'))}</p>
    <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Not Now'))}</button><button type="button" class="btn main" data-x="lighter">${esc(t('Turn On Lighter Launcher'))}</button></div>`, async (x, close) => {
    if (x.dataset.x !== 'lighter') return;
    close();
    await saveSettings({ lighter: true }, true);
    applyLighter();
    toast(t('Lighter Launcher is on. It\'s in Settings → While Playing.'));
  }, t('The Launcher Is Drawing Slowly Here'));
}
async function pickFile(opts) {
  // As a Flatpak, the launcher's own picker sees only the folders it's allowed: the system's
  // picker (the portal) reaches every folder, in TV mode too.
  if (S.flatpak && !opts.launcherPicker) return systemPicker(opts);
  if (document.body.classList.contains('tv-on') && window.tvBrowse) return window.tvBrowse(opts);
  // On the desktop, Windows' own picker unless the player chose the launcher's in Settings: it
  // opens at once, reaches every folder and takes a pasted path.
  if (!(S.settings.ui || {}).own_picker && S.os === 'windows' && !opts.launcherPicker) {
    try {
      // Windows itself remembers one folder for every file picked, so a file starts in the launcher's.
      const last = opts.directory ? FB_LAST.dir : fbLast(opts);
      const p = await systemPicker(Object.assign({}, opts, { defaultPath: opts.defaultPath || last || undefined }));
      if (p) fbRemember(opts, opts.directory ? (typeof p === 'string' ? p : p.path) : String(typeof p === 'string' ? p : p.path).replace(/[\\/][^\\/]*$/, ''));
      return p;
    } catch (e) { /* the launcher's own picker instead */ }
  }
  return fbOpen(opts);
}
const FB = { el: null };
// The places the core names (Desktop, Documents, Downloads, Home) are shown through t().
const FB_PLACES = [N_('Desktop'), N_('Documents'), N_('Downloads'), N_('Home')];
void FB_PLACES;
async function fbOpen(opts) {
  // A second click while it's opening does nothing; one that's open already is closed first.
  if (FB.opening) return null;
  if (FB.el && FB.done) FB.done(null);
  FB.opening = true;
  let places;
  // Asking every drive takes a moment: what was found stays for a minute.
  try {
    if (FB.placesAt && Date.now() - FB.placesAt < 60000) places = FB.placesCache;
    else { places = await invoke('fs_places'); FB.placesCache = places; FB.placesAt = Date.now(); }
  } catch (e) { FB.opening = false; return systemPicker(opts); }
  FB.opening = false;
  return new Promise((resolve) => {
    const s = document.createElement('div');
    s.className = 'scrim';
    s.innerHTML = `<div class="modal fb" role="dialog" aria-modal="true" aria-label="${esc(opts.title || t('Choose'))}"></div>`;
    document.body.append(s);
    Object.assign(FB, { el: s, opts, places, path: '', list: null, games: {}, sel: -1, q: '', resolve, busy: 0 });
    const done = (v) => { if (!FB.el) return; FB.el.remove(); FB.el = null; resolve(v); };
    FB.done = done;
    // Closed by a click outside it only when the press started outside too: a drag that ends
    // past its edge (selecting a path, scrolling) doesn't close it.
    let downOut = false;
    s.addEventListener('mousedown', (e) => { downOut = e.target === s; });
    s.addEventListener('click', (e) => {
      if (e.target === s) { if (downOut) done(null); return; }
      const b = e.target.closest('[data-fb]');
      if (!b) return;
      const k = b.dataset.fb;
      if (k === 'go') return fbGo(b.dataset.path);
      if (k === 'refresh') return fbRefresh();
      if (k === 'pin') return fbTogglePin(FB.path);
      if (k === 'unpin') { e.stopPropagation(); return fbTogglePin(b.dataset.path); }
      if (k === 'extract') return fbExtract();
      if (k === 'up') return FB.list && FB.list.parent && fbGo(FB.list.parent);
      if (k === 'row') { fbSelect(Number(b.dataset.i)); if (e.detail >= 2) fbActivate(); return; }
      if (k === 'pick') return fbPick();
      if (k === 'cancel') return done(null);
      if (k === 'system') {
        FB.el.remove(); FB.el = null;
        systemPicker(opts).then((p) => resolve(typeof p === 'string' ? p : p && p.path ? p.path : null)).catch((err) => { fail(err); resolve(null); });
      }
    });
    s.addEventListener('keydown', fbKeys);
    fbDraw(true);
    fbGo(fbStart(opts, places));
  });
}
function fbRows() {
  const L = FB.list;
  if (!L) return [];
  const q = FB.q.trim().toLowerCase();
  return L.entries.filter((e) => fbAccepts(FB.opts, e) && (!q || e.name.toLowerCase().includes(q)));
}
async function fbGo(path) {
  if (!path || !FB.el) return;
  const n = ++FB.busy;
  FB.loading = true;
  fbDraw();
  let v;
  try { v = await invoke('fs_list', { path }); } catch (e) { v = { path, parent: null, entries: [], denied: true, games: {} }; }
  if (n !== FB.busy || !FB.el) return;
  if (!v) v = { path, parent: null, entries: [], denied: true, games: {} };
  FB.list = v; FB.games = v.games || {}; FB.path = v.path; FB.sel = -1; FB.q = ''; FB.loading = false;
  fbDraw();
  const list = $('.fb-list', FB.el);
  if (list) list.scrollTop = 0;
  const f = $('.fb-row', FB.el) || $('.fb-pick', FB.el);
  if (f) f.focus({ preventScroll: true });
}
function fbSelect(i) {
  FB.sel = i;
  $$('.fb-row', FB.el).forEach((r) => r.classList.toggle('on', Number(r.dataset.i) === i));
  const r = $(`.fb-row[data-i="${i}"]`, FB.el);
  if (r) { r.focus({ preventScroll: true }); r.scrollIntoView({ block: 'nearest' }); }
  fbFoot();
}
function fbActivate() {
  const e = fbRows()[FB.sel];
  if (!e) return;
  if (e.dir && !fbProgramBundle(FB.opts, e)) return fbGo(e.path);
  if (!fbTakes(FB.opts, e) && FB_ARCHIVE.test(e.name)) return fbExtract();
  fbPick();
}
// The file that's selected, or for a folder picker the selected folder (or the one that's open).
function fbChoice() {
  const e = fbRows()[FB.sel];
  if (FB.opts.directory) return e && e.dir ? e.path : FB.path;
  return e && (!e.dir || fbProgramBundle(FB.opts, e)) && fbTakes(FB.opts, e) ? e.path : '';
}
function fbPick() {
  const p = fbChoice();
  if (!p) return;
  fbRemember(FB.opts, FB.opts.directory ? p : FB.path);
  FB.done(p);
}
function fbFoot() {
  const foot = $('.fb-foot', FB.el);
  if (!foot) return;
  const p = fbChoice(), g = p && FB.games[p];
  $('.fb-chosen', foot).innerHTML = p ? `${g ? `<span class="fb-game">${DISC_S}${esc(g.name)}</span>` : ''}<span class="fb-path">${esc(p)}</span>` : `<span class="fb-path muted">${esc(FB.opts.directory ? t('Open a folder, or select one') : t('Select a file'))}</span>`;
  $('.fb-pick', foot).disabled = !p;
  const sel = fbRows()[FB.sel];
  const x = $('.fb-x', foot);
  if (x) { x.hidden = !(sel && !sel.dir && /\.(zip|7z|rar)$/i.test(sel.name)); x.disabled = !!FB.extracting; }
}
// Pinned folders, at the top of the side: kept with the launcher's settings.
const fbPins = () => ((S.settings.ui || {}).fb_pins || []).filter((p) => typeof p === 'string');
function fbPinsHtml() {
  const pins = fbPins();
  if (!pins.length) return '';
  const nameOf = (p) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
  return `<div class="fb-sec"><h4>${esc(t('Pinned'))}</h4>${pins.map((p) => `<div class="fb-pinrow"><button type="button" class="fb-place${FB.path === p ? ' on' : ''}" data-fb="go" data-path="${esc(p)}" title="${esc(p)}">${fbIcon('pin')}<span class="n">${esc(nameOf(p))}</span></button><button type="button" class="fb-unpin" data-fb="unpin" data-path="${esc(p)}" aria-label="${esc(t('Unpin this folder'))}" title="${esc(t('Unpin this folder'))}">${XMARK}</button></div>`).join('')}</div>`;
}
function fbTogglePin(path) {
  if (!path) return;
  const pins = fbPins();
  const next = pins.includes(path) ? pins.filter((p) => p !== path) : [path].concat(pins).slice(0, 12);
  saveUi({ fb_pins: next }, true);
  const box = $('.fb-pins', FB.el);
  if (box) box.innerHTML = fbPinsHtml();
  fbDraw();
  toast(next.includes(path) ? t('Pinned. It\'s at the top of the side now.') : t('Unpinned.'));
}
// The folder again, as it is now (a file just copied in shows up), keeping what was selected.
async function fbRefresh() {
  // A folder that's opening is read as it is now anyway: asking for this one would call it off.
  if (FB.loading) return;
  const keep = (fbRows()[FB.sel] || {}).path;
  await fbGo(FB.path);
  if (keep) { const i = fbRows().findIndex((r) => r.path === keep); if (i >= 0) fbSelect(i); }
}
// A zip, 7z or rar unpacked next to itself, into a folder named after it; then that folder opens.
async function fbExtract() {
  const sel = fbRows()[FB.sel];
  if (!sel || FB.extracting) return;
  FB.extracting = true; fbFoot();
  const x = $('.fb-x', FB.el);
  if (x) x.innerHTML = `<span class="spinr" style="width:14px;height:14px"></span>${esc(t('Extracting…'))}`;
  try {
    const dest = await invoke('fs_extract', { path: sel.path });
    FB.extracting = false;
    toast(t('Extracted.'));
    if (FB.el) await fbGo(dest);
  } catch (e) {
    FB.extracting = false;
    fail(e);
    if (FB.el) { if (x) x.innerHTML = `${fbIcon('zip', 15)}${esc(t('Extract here'))}`; fbFoot(); }
  }
}
function fbDraw(first) {
  const box = $('.modal', FB.el);
  if (!box) return;
  const P = FB.places, here = FB.path;
  const side = (title, list) => (list.length ? `<div class="fb-sec"><h4>${esc(title)}</h4>${list.map((p) => `<button type="button" class="fb-place${here === p.path ? ' on' : ''}" data-fb="go" data-path="${esc(p.path)}" title="${esc(p.path)}">${fbIcon(p.kind)}<span class="n">${esc(p.kind === 'drive' ? tf('Drive {name}', { name: p.name }) : ['desktop', 'documents', 'downloads', 'home'].includes(p.kind) ? t(p.name) : p.name)}</span>${p.kind === 'drive' && p.total ? `<i class="fb-space" title="${esc(tf('{free} free of {total}', { free: fmtB(p.free), total: fmtB(p.total) }))}"><u style="width:${Math.round(100 - (p.free / p.total) * 100)}%"></u></i>` : ''}</button>`).join('')}</div>` : '');
  if (first) {
    box.innerHTML = `<div class="fb-head"><h2>${esc(FB.opts.title || t('Choose'))}</h2><button type="button" class="su-x" data-fb="cancel" aria-label="${esc(t('Close'))}">${XMARK}</button></div>
      <div class="fb-in"><aside class="fb-side"><div class="fb-pins">${fbPinsHtml()}</div>${side(t('Your game folders'), P.games)}${side(t('Quick access'), P.quick)}${side(t('Drives'), P.drives)}${side(t('Game library'), P.library)}</aside>
      <div class="fb-main"><div class="fb-bar"><button type="button" class="btn sm icon" data-fb="up" aria-label="${esc(t('Up a folder'))}" title="${esc(t('Up a folder'))}">${fbIcon('up', 16)}</button><button type="button" class="btn sm icon" data-fb="refresh" aria-label="${esc(t('Refresh'))}" title="${esc(t('Refresh'))} (F5)">${fbIcon('refresh', 16)}</button><div class="fb-trail"></div><button type="button" class="btn sm icon fb-pinbtn" data-fb="pin" aria-pressed="false" aria-label="${esc(t('Pin this folder'))}" title="${esc(t('Pin this folder'))}">${fbIcon('pin', 16)}</button>
      <label class="fb-q"><span class="sr">${esc(t('Filter'))}</span>${SEARCH.replace('width="20" height="20"', 'width="15" height="15"')}<input type="search" placeholder="${esc(t('Filter, or paste a path'))}" autocomplete="off" spellcheck="false"></label></div>
      <div class="fb-list" role="listbox"></div>
      <div class="fb-foot"><div class="fb-chosen"></div><button type="button" class="btn sm fb-x" data-fb="extract" hidden>${fbIcon('zip', 15)}${esc(t('Extract here'))}</button><button type="button" class="btn sm" data-fb="system">${esc(t('System picker'))}</button><button type="button" class="btn" data-fb="cancel">${esc(t('Cancel'))}</button><button type="button" class="btn main fb-pick" data-fb="pick" disabled>${esc(FB.opts.directory ? t('Use this folder') : t('Choose'))}</button></div></div></div>`;
    $('.fb-q input', box).addEventListener('input', (e) => { FB.q = /^([a-z]:[\\/]|\\\\|\/)/i.test(e.target.value) ? '' : e.target.value; FB.sel = -1; fbDrawList(); fbFoot(); });
    // A path typed or pasted there (C:\Games, \\server\share) opens with Enter.
    $('.fb-q input', box).addEventListener('keydown', (e) => {
      const v = e.target.value.trim().replace(/^"|"$/g, '');
      if (e.key === 'Enter' && /^([a-z]:[\\/]?|\\\\|\/)/i.test(v)) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; FB.q = ''; fbGo(/^[a-z]:$/i.test(v) ? v + '\\' : v); }
    });
  }
  for (const b of $$('.fb-place', box)) b.classList.toggle('on', b.dataset.path === here);
  const pinned = fbPins().includes(here);
  const pb = $('.fb-pinbtn', box);
  if (pb) { pb.setAttribute('aria-pressed', String(pinned)); pb.disabled = !here; pb.title = pinned ? t('Unpin this folder') : t('Pin this folder'); pb.setAttribute('aria-label', pb.title); }
  const trail = $('.fb-trail', box);
  trail.innerHTML = here ? fbCrumbs(here).map((c, i, a) => `<button type="button" class="fb-crumb${i === a.length - 1 ? ' on' : ''}" data-fb="go" data-path="${esc(c.path)}">${esc(c.name)}</button>`).join('<span class="fb-sep">›</span>') : '';
  trail.scrollLeft = trail.scrollWidth;
  $('[data-fb="up"]', box).disabled = !(FB.list && FB.list.parent);
  fbDrawList();
  fbFoot();
}
function fbDrawList() {
  const list = $('.fb-list', FB.el);
  if (!list) return;
  if (FB.loading && !FB.list) { list.innerHTML = `<p class="fb-empty">${esc(t('Loading…'))}</p>`; return; }
  const L = FB.list;
  if (L && L.denied) { list.innerHTML = `<p class="fb-empty">${esc(t('This folder can\'t be opened.'))}</p>`; return; }
  const rows = fbRows();
  if (!rows.length) { list.innerHTML = `<p class="fb-empty">${esc(FB.q ? t('Nothing matches.') : FB.opts.directory ? t('No folders in here. Use this one, or go up.') : t('Nothing you can pick in here.'))}</p>`; return; }
  list.innerHTML = rows.map((e, i) => {
    const g = FB.games[e.path];
    const kind = g && !e.dir ? 'disc' : e.kind;
    return `<button type="button" class="fb-row${g ? ' has' : ''}${i === FB.sel ? ' on' : ''}" role="option" data-fb="row" data-i="${i}">${fbIcon(kind === 'game' ? 'game' : kind)}<span class="n">${esc(e.name)}</span>${g ? `<span class="fb-game">${DISC_S}${esc(g.name)}</span>` : '<span></span>'}<span class="fb-meta">${e.dir ? '' : esc(fmtB(e.size))}</span></button>`;
  }).join('') + (L && L.more ? `<p class="fb-empty">${esc(t('Only the first 2,000 items are shown. Type to filter.'))}</p>` : '');
}
// A controller in the file browser: up and down move, A opens or picks, B goes up a folder (and
// closes at the top), X picks the folder that's open, Y switches to the places on the side.
window.fbPad = (b) => {
  if (!FB.el) return false;
  const rows = fbRows();
  const inSide = document.activeElement && document.activeElement.closest('.fb-side');
  if (inSide && ['up', 'down'].includes(b)) {
    const ps = $$('.fb-place', FB.el), i = ps.indexOf(document.activeElement);
    const n = ps[Math.max(0, Math.min(ps.length - 1, i + (b === 'down' ? 1 : -1)))];
    if (n) n.focus();
    return true;
  }
  if (b === 'up' || b === 'down') { if (rows.length) fbSelect(Math.max(0, Math.min(rows.length - 1, FB.sel + (b === 'down' ? 1 : -1)))); }
  else if (b === 'left' || b === 'y') { const p = $('.fb-place.on', FB.el) || $('.fb-place', FB.el); if (p) p.focus(); }
  else if (b === 'right') { if (rows.length) fbSelect(Math.max(0, FB.sel)); }
  else if (b === 'a') {
    const r = document.activeElement && document.activeElement.closest('.fb-row');
    if (inSide) document.activeElement.click(); else if (r) { fbSelect(Number(r.dataset.i)); fbActivate(); } else if (FB.sel >= 0) fbActivate(); else fbPick();
  }
  else if (b === 'x') fbPick();
  else if (b === 'b') { if (FB.list && FB.list.parent && !inSide) fbGo(FB.list.parent); else FB.done(null); }
  return true;
};
function fbKeys(e) {
  if (!FB.el) return;
  const typing = e.target.matches('input');
  const rows = fbRows();
  if (e.key === 'Escape') { e.preventDefault(); return FB.done(null); }
  if (e.key === 'F5' || isRefreshKey(e)) { e.preventDefault(); return fbRefresh(); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!rows.length) return;
    fbSelect(Math.max(0, Math.min(rows.length - 1, FB.sel + (e.key === 'ArrowDown' ? 1 : -1))));
  } else if (e.key === 'Enter' && !e.target.closest('[data-fb]:not(.fb-row)')) {
    e.preventDefault();
    const r = e.target.closest('.fb-row');
    if (r) { fbSelect(Number(r.dataset.i)); fbActivate(); } else if (FB.sel >= 0) fbActivate(); else fbPick();
  } else if (e.key === 'Backspace' && !typing) {
    e.preventDefault();
    if (FB.list && FB.list.parent) fbGo(FB.list.parent);
  } else if (!typing && e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
    // Typing jumps to the first name that starts that way.
    const i = rows.findIndex((r) => r.name.toLowerCase().startsWith(e.key.toLowerCase()));
    if (i >= 0) fbSelect(i);
  }
}

// ---------- menus and confirmations ----------
function closeMenu() { $$('.menu').forEach((m) => m.remove()); }
const MI = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.5-7.2a.8.8 0 0 0 0-1.4L8.2 4.1A.8.8 0 0 0 7 4.8z" fill="currentColor" stroke="none"/>',
  down: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/>',
  page: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  desk: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  steam: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  shot: '<rect x="3" y="6" width="18" height="14" rx="2.5"/><path d="M8.5 6l1.5-2h4l1.5 2"/><circle cx="12" cy="13" r="3.5"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  move: '<path d="M4 12h14m0 0-5-5m5 5-5 5"/>',
  exe: '<path d="m8 9-4 3 4 3M16 9l4 3-4 3M13.5 6l-3 12"/>',
  web: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>',
  bin: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  hide: '<path d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0 1 12 6c5.5 0 9 6 9 6a16.5 16.5 0 0 1-3 3.7M6.5 7.6C4.3 9.2 3 12 3 12s3.5 6 9 6c1.4 0 2.8-.4 4-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v6M12 7.5h.01"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  stop: '<path d="m6 6 12 12M18 6 6 18"/>',
  share: '<path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  puzzle: '<path d="M9 4h4v2.5a1.5 1.5 0 0 0 3 0V4h4v6h-2.5a1.5 1.5 0 0 0 0 3H20v7h-6v-2.5a1.5 1.5 0 0 0-3 0V20H4v-6h2.5a1.5 1.5 0 0 0 0-3H4V4z"/>',
  look: '<path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4.5h4.5"/><path d="M12 8v4.5l3 2"/>',
  pause: '<rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/>',
  pin: '<path d="M9 3.5h6l-1 5.5 4 3v2H6v-2l4-3z"/><path d="M12 14v6.5"/>',
  star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  layers: '<path d="M12 3 3 8l9 5 9-5-9-5Z"/><path d="m3 13 9 5 9-5"/>',
  apps: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 8-8-1.3-1.3a4 4 0 0 1-5-5L9 2l3 3-2 2-3-3L5.3 5.7"/>',
  // Change Edition: one edition for another.
  swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
  // The sites' own logos (Simple Icons, CC0), filled rather than drawn in lines.
  github: '<path fill="currentColor" stroke="none" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/>',
  gitlab: '<path fill="currentColor" stroke="none" d="m23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z"/>',
  sourceforge: '<path fill="currentColor" stroke="none" d="M9.998 1.4648c-.088 0-.1761.0395-.2402.1036L.1016 11.2148c-.1361.1281-.1361.3444 0 .4805l9.1523 9.1348c.064.072.1522.1054.2402.1054.0881 0 .1743-.0414.2383-.1054l1.3692-1.3848c.136-.128.136-.3444 0-.4805l-7.172-7.1738a.4682.4682 0 010-.664l9.0782-9.0782c.1201-.12.1123-.2728.0723-.377-.04-.096-.1444-.207-.3125-.207H9.998zm4.5313 1.5918c-.088 0-.1762.0415-.2402.1055l-1.3926 1.3926c-.1361.128-.1361.3444 0 .4805l7.1719 7.1816c.088.088.1367.208.1367.3281 0 .1201-.0487.24-.1367.3281l-9.0782 9.0782c-.12.12-.1123.2728-.0722.377.04.096.1443.207.3125.207v-.0079H14c.088 0 .1762-.0316.2402-.0957l9.6563-9.6543c.072-.064.1035-.1521.1035-.2402 0-.088-.0395-.1762-.1035-.2402l-9.127-9.1348c-.064-.072-.1521-.1055-.2402-.1055zM11.4336 6.213c-.1125.005-.2164.1007-.211.2383.1442 2.2176-2.6425 2.7635-2.6425 6.246v.0235c0 2.1216 1.6026 3.8418 3.58 3.8418 1.9775 0 3.5782-1.7202 3.5782-3.8418v-.0234c0-.9848-.3679-1.9225-.7442-2.627-.072-.136-.2896-.087-.2656.041.6725 2.9943-1.0156 4.8507-1.0156 2.545 0-3.931-1.3943-5.7162-2.1309-6.3887a.2072.2072 0 00-.1484-.0547Z"/>',
  forgejo: '<path fill="currentColor" stroke="none" d="M16.7773 0c1.6018 0 2.9004 1.2986 2.9004 2.9005s-1.2986 2.9004-2.9004 2.9004c-1.0854 0-2.0315-.596-2.5288-1.4787H12.91c-2.3322 0-4.2272 1.8718-4.2649 4.195l-.0007 2.1175a7.0759 7.0759 0 0 1 4.148-1.4205l.1176-.001 1.3385.0002c.4973-.8827 1.4434-1.4788 2.5288-1.4788 1.6018 0 2.9004 1.2986 2.9004 2.9005s-1.2986 2.9004-2.9004 2.9004c-1.0854 0-2.0315-.596-2.5288-1.4787H12.91c-2.3322 0-4.2272 1.8718-4.2649 4.195l-.0007 2.319c.8827.4973 1.4788 1.4434 1.4788 2.5287 0 1.602-1.2986 2.9005-2.9005 2.9005-1.6018 0-2.9004-1.2986-2.9004-2.9005 0-1.0853.596-2.0314 1.4788-2.5287l-.0002-9.9831c0-3.887 3.1195-7.0453 6.9915-7.108l.1176-.001h1.3385C14.7458.5962 15.692 0 16.7773 0ZM7.2227 19.9052c-.6596 0-1.1943.5347-1.1943 1.1943s.5347 1.1943 1.1943 1.1943 1.1944-.5347 1.1944-1.1943-.5348-1.1943-1.1944-1.1943Zm9.5546-10.4644c-.6596 0-1.1944.5347-1.1944 1.1943s.5348 1.1943 1.1944 1.1943c.6596 0 1.1943-.5347 1.1943-1.1943s-.5347-1.1943-1.1943-1.1943Zm0-7.7346c-.6596 0-1.1944.5347-1.1944 1.1943s.5348 1.1943 1.1944 1.1943c.6596 0 1.1943-.5347 1.1943-1.1943s-.5347-1.1943-1.1943-1.1943Z"/>',
  x: '<path fill="currentColor" stroke="none" d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"/>',
};
// A menu at a button or the pointer. An item with `sub` opens its group in the same spot, with a
// Back row at the top, so the menu stays short.
const M_CHEV = '<svg class="chev" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
function menuRows(items) {
  return items.map((i, n) => {
    if (i === '-') return '<hr>';
    const icon = i.icon ? `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MI[i.icon] || ''}</svg>` : '';
    // `gone`: why the row can't be picked, shown under its name.
    if (i.gone) return `<button type="button" role="menuitem" class="m-gone" disabled>${icon}<span>${esc(i.label)}<small>${esc(i.gone)}</small></span></button>`;
    if (i.sub) return `<button type="button" role="menuitem" aria-haspopup="menu" class="has-sub" data-sub="${n}">${icon}${esc(i.label)}${M_CHEV}</button>`;
    // A row with something new behind it (`dot`, said in words for screen readers) has a dot on its right.
    const dot = i.dot ? `<span class="m-dot" aria-hidden="true"></span>` : '';
    const named = i.dot ? ` aria-label="${esc(i.label + ' · ' + i.dot)}"` : '';
    // `raw`: a file name or path, shown as it is (Title Case leaves it alone).
    const raw = i.raw ? ' data-raw' : '';
    return `<button type="button" role="menuitem" class="${i.cls || ''}" data-act="${i.act}" data-id="${esc(i.id || '')}"${i.k ? ` data-k="${esc(i.k)}"` : ''}${i.url ? ` data-url="${esc(i.url)}"` : ''}${named}${raw}>${icon}${esc(i.label)}${i.check ? `<span class="ck">${CHECK}</span>` : ''}${dot}</button>`;
  }).join('');
}
function menu(at, items) {
  // The page's click handler has already closed the menu by the time its button's click gets here,
  // so the button's aria-expanded is what says this click was meant to close it, not reopen it.
  const opener = at instanceof Element ? at : null;
  const wasOpen = !!opener && opener.getAttribute('aria-expanded') === 'true';
  closeMenu();
  if (wasOpen) { opener.setAttribute('aria-expanded', 'false'); return; }
  const m = document.createElement('div');
  m.className = 'menu';
  m.setAttribute('role', 'menu');
  const stack = [];
  const show = (list, title) => {
    m.innerHTML = (title ? `<button type="button" class="m-back" data-back="1"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>${esc(title)}</button><hr>` : '') + menuRows(list);
    m.dataset.depth = String(stack.length);
    place();
    $('button', m).focus({ preventScroll: true });
  };
  // With a mouse, a group opens beside its row as the pointer rests on it, and the pointer slides
  // over to pick; a short wait lets it cross other rows on the way. Keys and touch open the group
  // in place, with a Back row.
  let fly = null, flyFor = null, flyT = 0;
  const mouse = matchMedia('(hover: hover)').matches;
  const closeFly = () => { clearTimeout(flyT); if (fly) fly.remove(); if (flyFor) flyFor.classList.remove('open'); fly = null; flyFor = null; };
  const openFly = (btn) => {
    clearTimeout(flyT);
    if (flyFor === btn || !btn.isConnected) return;
    closeFly();
    const cur = stack.length ? stack[stack.length - 1].list : items;
    const it = cur[Number(btn.dataset.sub)];
    if (!it || !it.sub) return;
    fly = document.createElement('div');
    fly.className = 'menu fly';
    fly.setAttribute('role', 'menu');
    fly.innerHTML = menuRows(it.sub.filter((x) => x === '-' || !x.sub));
    document.body.append(fly);
    flyFor = btn;
    btn.classList.add('open');
    const r = btn.getBoundingClientRect(), mr = m.getBoundingClientRect();
    let left = mr.right + 4;
    if (left + fly.offsetWidth > innerWidth - 10) left = mr.left - fly.offsetWidth - 4;
    fly.style.left = Math.max(10, left) + 'px';
    fly.style.top = Math.max(10, Math.min(innerHeight - fly.offsetHeight - 10, r.top - 6)) + 'px';
    fly.addEventListener('pointerenter', () => clearTimeout(flyT));
    fly.addEventListener('pointerleave', (e) => { if (!m.contains(e.relatedTarget)) flyT = setTimeout(closeFly, 350); });
  };
  m.addEventListener('pointerover', (e) => {
    if (!mouse || (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen')) return;
    const b = e.target.closest('button');
    if (!b) return;
    clearTimeout(flyT);
    if (b.classList.contains('has-sub')) flyT = setTimeout(() => openFly(b), fly ? 140 : 70);
    else if (fly) flyT = setTimeout(closeFly, 280);
  });
  m.addEventListener('pointerleave', (e) => { if (fly && !fly.contains(e.relatedTarget)) { clearTimeout(flyT); flyT = setTimeout(closeFly, 400); } });
  m.addEventListener('click', (e) => {
    const sub = e.target.closest('[data-sub]');
    const back = e.target.closest('[data-back]');
    if (!sub && !back) return;
    e.stopPropagation();
    // A mouse click on a group: its menu beside it, the same as resting on it.
    if (sub && mouse && e.detail > 0) return openFly(sub);
    closeFly();
    if (sub) { const cur = stack.length ? stack[stack.length - 1].list : items; const it = cur[Number(sub.dataset.sub)]; stack.push({ list: it.sub, title: it.label }); show(it.sub, it.label); }
    else { stack.pop(); const top = stack[stack.length - 1]; show(top ? top.list : items, top ? top.title : ''); }
  });
  document.body.append(m);
  if (opener) {
    opener.setAttribute('aria-expanded', 'true');
    new MutationObserver((x, o) => { if (!m.isConnected) { o.disconnect(); opener.setAttribute('aria-expanded', 'false'); } }).observe(document.body, { childList: true });
  }
  let x, y, right = false;
  if (at instanceof Element) { const r = at.getBoundingClientRect(); x = r.right; y = r.bottom + 6; right = true; m.style.transformOrigin = 'top right'; }
  else { x = at.x; y = at.y; m.style.transformOrigin = 'top left'; }
  function place() {
    const left = right ? x - m.offsetWidth : x;
    m.style.top = Math.max(10, Math.min(innerHeight - m.offsetHeight - 10, y)) + 'px';
    m.style.left = Math.max(10, Math.min(innerWidth - m.offsetWidth - 10, left)) + 'px';
  }
  show(items, '');
}

// The game's setup info when it's loaded (game_setup), else null.
function setupOf(id) {
  const su = S.setup[id];
  return su && su !== 'loading' ? su : null;
}
// The player picked the game's own executable and Play starts it as it is (game_setup's
// own_program): they manage this install, not the launcher.
function selfManaged(id) {
  const su = setupOf(id);
  return !!(su && su.own_program);
}
// The player sets this game up, not the launcher: they picked its executable, or Easy Setup is
// skipped on a game it could do (that game only, or every game in Settings). Only an installed
// game's page asks.
function setUpByYou(id) {
  if (selfManaged(id)) return true;
  return !!(S.easyAll && S.easy) && S.easyAll.has(id) && !S.easy.has(id);
}
// The pill that says so, on the game's page (under its name, and by Game Executable in Manage), so
// a player who skipped Easy Setup knows why the launcher doesn't ask for their copy.
function setUpByYouPill(id) {
  if (!setUpByYou(id)) return '';
  const ownTip = t('You set up this game yourself, not RecompLauncher. Play starts the executable you picked, as it is. The launcher only installs its updates and backs up and syncs its saves.');
  const skipTip = t('You set up this game yourself, not RecompLauncher: Easy Setup is skipped for it. The launcher only starts it, installs its updates and backs up and syncs its saves.');
  const tip = selfManaged(id) ? ownTip : skipTip;
  return `<span class="own-pill" title="${esc(tip)}">${esc(t('Set Up by You'))}</span>`;
}
// The program's full path (it's kept relative to the game's folder when it's inside it).
function exePath(inst) {
  const e = String(inst.exe || '');
  if (!e || /^([a-zA-Z]:[\\/]|[\\/])/.test(e)) return e;
  const sep = S.os === 'windows' ? '\\' : '/';
  return String(inst.path || '').replace(/[\\/]+$/, '') + sep + e;
}
// Easy Setup on the game's Manage tab: the one switch for who sets the game up, the same as Skip
// Easy Setup. Turning it back on keeps an executable the player picked, for switching back. Only on
// games Easy Setup can do. The Settings switch is for new games, so it never hides this one.
function easyRow(id) {
  if (!S.easyAll || !S.easyAll.has(id)) return '';
  const sub = t('The launcher sets this game up with your copy. Off: you set it up yourself.');
  return `<div class="set-row" id="easy-row"><div class="k"><b>${esc(t('Easy Setup'))}</b><span>${esc(sub)}</span></div><button type="button" class="switch" role="switch" aria-checked="${S.easy.has(id)}" aria-label="${esc(t('Easy Setup'))}" data-act="easy-skip" data-id="${esc(id)}"></button></div>`;
}
// Game Executable on the game's page: what Play starts, in a path box, with Change. On a game Easy
// Setup does it says what picking the game's own executable does there, and once Play starts the
// pick as it is, that the player manages the install (the pill). The way back is the Easy Setup
// switch above it; Use Default only where that switch isn't (a game Easy Setup can't do).
function programRow(id, inst) {
  const mine = selfManaged(id), easy = S.easyAll && S.easyAll.has(id);
  const path = exePath(inst);
  const sub = mine ? t('Play starts this file as it is. You manage this install, and Easy Setup is skipped.')
    : easy ? t('The file Play starts. Pick the game\'s own executable to manage it yourself: Play then starts just that file, without Easy Setup.')
      : t('The file Play starts.');
  const box = path ? `<div class="path-box" title="${esc(path)}"><bdi>${esc(path)}</bdi></div>` : `<div class="path-box empty">${esc(t('Not found. Pick it so Play knows what to start.'))}</div>`;
  const hasSwitch = easy;
  const back = mine && !hasSwitch ? `<button type="button" class="btn" data-act="forget-program" data-id="${esc(id)}">${esc(t('Use Default'))}</button>` : '';
  return `<div class="set-row exe-row"><div class="k"><b>${esc(t('Game Executable'))}${setUpByYouPill(id)}</b><span>${esc(sub)}</span>
    <div class="path-line">${box}<button type="button" class="btn" data-act="setexe" data-id="${esc(id)}">${esc(t('Change'))}</button>${back}</div></div></div>`;
}
// Skip Easy Setup for one game, or Easy Setup on for it again. Installed, it's the game's mode:
// only that changes, and an executable or build the player picked stays for switching back. Not
// installed yet, it's a tick in Settings that the game takes as its mode when it's installed.
async function setEasySkip(id, on) {
  const rid = parentId(id);
  if (S.library[rid]) {
    S.library[rid] = await invoke('set_setup_mode', { id, mode: on ? 'own' : 'easy' });
    applyEasySkip();
    await packRoadChanged(rid);
  } else {
    const skip = new Set((S.settings.ui || {}).easy_skip || []);
    if (on) skip.add(id);
    else skip.delete(id);
    await saveUi({ easy_skip: [...skip] }, true);
  }
  if (S.setup[id] !== undefined) { forgetSetup(id); await loadSetup(id); }
}
// A recomp that carries several games: who sets it up decides what Play sends and what its games
// say (the core's `own`), so their list is asked again.
async function packRoadChanged(id) {
  const rid = parentId(id);
  if (!(S.gameSets || {})[rid]) return;
  await loadGameSets();
  S.gameSetsV = (S.gameSetsV || 0) + 1;
}
// The program the player picked for Play (the chooser when the launcher can't tell), or back to
// the one the launcher picks (Use Default): the record, and a pack's games asked again.
async function keepProgram(id, path) {
  S.library[id] = await invoke('set_exe', { id, path });
  await packRoadChanged(id);
}
async function forgetProgram(id) {
  S.library[id] = await invoke('forget_program', { id });
  await packRoadChanged(id);
}
// Skip Easy Setup, pressed on its setup window (desktop or Big Picture, which closes it first):
// the game plays as it comes from now on. The Easy Setup switch in its Manage tab turns it back on.
async function skipEasyHere(id) {
  // Closing the setup window puts the game back as it was before it opened, its Easy Setup switch
  // included: the skip waits for that, or the put-back would undo it.
  await setupClosing;
  try { await setEasySkip(id, true); } catch (e) { return fail(e); }
  const name = (byId(id) || S.library[id] || { name: id }).name;
  toast(tf('Easy Setup is off for {name}. You set it up yourself.', { name }));
  render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
// Asked before Easy Setup goes off for new games in Settings.
async function askEasyAllOff() {
  const text = t('New games then install as they come, and you set each one up yourself: the launcher won\'t ask for your copy or set it up. Games you already have keep how they\'re set up.');
  const v = await ask(t('Turn Off Easy Setup?'), `<p>${esc(text)}</p>`, [{ label: t('Turn Off'), v: 'yes', main: true }, { label: t('Not Now'), v: null }]);
  return v === 'yes';
}
// Asked before Set Game Executable on a game Easy Setup does: the pick turns Easy Setup off.
async function askEasyOff(id) {
  const name = (byId(id) || S.library[id] || { name: id }).name;
  const text = tf('Set Game Executable turns off Easy Setup for {name}. Play then starts just the file you pick, as it is, and you manage this install.', { name });
  const v = await ask(t('Turn Off Easy Setup?'), `<p>${esc(text)}</p>`, [{ label: t('Turn Off'), v: 'yes', main: true }, { label: t('Not Now'), v: null }]);
  return v === 'yes';
}
// Set Game Executable: the program Play starts, picked by the player. True when it's set.
// What Set Game Executable offers on Windows: programs, and the scripts a release can start its
// game with (PLAY.bat, Start.cmd), which Play runs the same way.
function programFilters() {
  return S.os === 'windows' ? [{ name: t('Programs'), extensions: ['exe', 'bat', 'cmd'] }] : [];
}
async function chooseProgram(id) {
  const g = S.library[id];
  const easyOn = S.easy.has(id);
  if (easyOn && !(await askEasyOff(id))) return false;
  const p = await pickFile({ title: t('The program that starts the game'), program: true, defaultPath: g.path, directory: false, multiple: false, filters: programFilters() });
  if (!p) return false;
  S.library[id] = await invoke('set_exe', { id, path: typeof p === 'string' ? p : p.path });
  if (easyOn) await setEasySkip(id, true);
  else await packRoadChanged(id);
  // The setup info says whether Play starts the pick as it is.
  if (S.setup[id] !== undefined) { forgetSetup(id); await loadSetup(id); }
  return true;
}
// The same menu wherever a game is: its "…" button, or a right-click on its tile. It holds what no
// tab of the game's page has: settings live in its Manage tab, saves in Saves, releases in Updates.
// Uninstall is the one exception: players expect it on a right-click in their Library. Play isn't
// here: it's the big button on the page and on the tile.
// Change Edition: a game in several editions, once one is played.
const changeEditionOk = (id) => { const ed = editionsFor(id); return !!ed && !!shownEditionId(ed.rid, ed.lead); };
function gameMenu(id) {
  const g = S.library[id], x = byId(id), st = x ? status(x) : g ? 'installed' : 'get';
  const first = st === 'running' ? { act: 'stop', id, label: t('Close game'), icon: 'stop' }
    : st === 'settingup' ? { act: 'setup-cancel', id: setupRunOf(id), label: t('Cancel Setup'), icon: 'stop' }
    : g ? null
      : st === 'get' ? (isSaved(id) ? { act: 'install', id, label: x && turnkey(x) ? t('Easy Setup') : t('Install'), icon: x && turnkey(x) ? 'disc' : 'down' } : { act: 'addlib', id, label: t('Add to Library'), icon: 'plus' }) : null;
  const pinned = pins().includes(id);
  // Before it's installed: its project page, under the rest. Reporting a problem waits until it's
  // installed (Troubleshoot): there's nothing to report about a game the player hasn't run.
  const links = projectItem(x);
  // New options its project added since: a dot on Setup Options (and on the "…" button).
  const fresh = newPrepOpts(S.setup[id]).length;
  const newOpts = fresh ? tn(fresh, '1 new option', '{n} new options') : '';
  return [
    ...startWithItem(id),
    ...(first ? [first] : []),
    ...(!g && st === 'get' && !isSaved(id) ? [{ act: 'install', id, label: t('Add and Install'), icon: 'down' }] : []),
    ...(g && S.updates[id] ? [{ act: 'install', id, label: t('Update'), icon: 'down' }] : []),
    ...(S.view !== 'game' || S.arg !== id ? [{ act: 'open', id, label: t('Game page'), icon: 'page' }] : []),
    { act: 'pin', id, label: pinned ? t('Unpin from the sidebar') : t('Pin to the sidebar'), icon: 'pin' },
    ...(!g && isSaved(id) ? [{ act: 'unsave', id, label: t('Remove from Library'), icon: 'bin' }] : []),
    ...(x && !x.custom ? [isHidden(id) ? { act: 'unhide', id, label: t('Show in Catalog'), icon: 'hide' } : { act: 'hide', id, label: t('Hide from Catalog'), icon: 'hide' }] : []),
    // Its own pictures and words before it's installed too (they stay when it is).
    ...(!g && x ? [{ act: 'customize', id, label: t('Edit Name and Artwork…'), icon: 'shot' }] : []),
    ...(g ? ['-',
      { act: 'customize', id, label: t('Edit Name and Artwork…'), icon: 'shot' },
      ...(x && x.custom ? [{ act: 'edit-info', id, label: t('Edit Game Info…'), icon: 'page' }] : []),
      ...(canSetUpAgain(id) ? [{ act: 'setup', id, label: t('Setup Options…'), icon: 'disc', dot: newOpts }] : []),
      ...(changeEditionOk(id) ? [{ act: 'edition', id, label: t('Change Edition…'), icon: 'swap' }] : []),
      { label: t('Add To'), icon: 'plus', sub: [
        // Not on a Mac: the shortcut the launcher makes is Linux's .desktop file, which a Mac ignores.
        ...(S.os !== 'macos' ? [{ act: 'desktop', id, label: t('Add to desktop'), icon: 'desk' }] : []),
        ...(S.os === 'windows' || S.os === 'linux' ? [{ act: 'app-menu', id, label: S.os === 'windows' ? t('Add to Start Menu') : t('Add to App Menu'), icon: 'apps' }] : []),
        ...(S.steam ? [{ act: 'steam', id, label: t('Add to Steam'), icon: 'steam' }] : []),
        { act: 'fav', id, label: favs().includes(id) ? t('Remove from Favorites') : t('Add to Favorites'), icon: 'star' },
      ] },
      ...projectItem(x),
      ...(window.pluginMenu ? window.pluginMenu(id) : []),
      '-',
      { label: t('Troubleshoot'), icon: 'wrench', sub: [
        { act: 'troubleshoot', id, label: t('Check What\'s Wrong…'), icon: 'info' },
        { act: 'report', id, label: t('Report to RecompLauncher…'), icon: 'page' },
        // About its listing (console, art, About, name): it goes to us, so a game whose developer takes
        // no reports (no_reports) has it too.
        { act: 'report-info', id, label: t('Report Wrong Game Info…'), icon: 'page' },
        ...devReportItem(x),
      ] },
      ...(hasOwnPlaytime(id) ? [{ act: 'play-reset', id, label: t('Reset Play Time…'), icon: 'history' }] : []),
    ] : links.length ? ['-', ...links] : []),
    ...(g && st !== 'uninstalling' ? ['-', { act: 'uninstall', id, label: t('Uninstall…'), cls: 'danger', icon: 'bin' }] : []),
  ];
}
// Its project page, one row with the site's logo: its README is on Overview, its releases on
// Updates. A Coming Soon entry with no project yet links where to follow it instead.
function projectItem(x) {
  if (!x) return [];
  if (!x.repo) {
    const f = followLink(x);
    return f ? [{ act: 'url', url: f, label: followLabel(f), icon: onX(f) ? 'x' : 'web' }] : [];
  }
  const url = repoHome(x.repo), gone = goneLine(x, url);
  const why = gone ? { gone } : {};
  if (isSF(x.repo)) return [{ act: 'url', url, ...why, label: t('On SourceForge'), icon: 'sourceforge' }];
  if (isFJ(x.repo)) return [{ act: 'url', url, ...why, label: tf('On {host}', { host: fjServer(x.repo) }), icon: 'forgejo' }];
  if (isLab(x.repo)) return [{ act: 'url', url, ...why, label: t('On GitLab'), icon: 'gitlab' }];
  return [{ act: 'url', url, ...why, label: t('On GitHub'), icon: 'github' }];
}
// A new issue on its project's own page, for the recomp's developer (the catalog can name another
// page). Report to RecompLauncher is the launcher's own form.
function devReportItem(x) {
  if (!x || !x.repo || noReports(x)) return [];
  const url = reportUrl(x);
  const gone = goneLine(x, url);
  return [{ act: 'url', url, ...(gone ? { gone } : {}), label: t('Report to the Game\'s Developer'), icon: 'page' }];
}

// The game's folder is its own, right inside one of the libraries (so the launcher may delete it).
// A game brought over from elsewhere, or a local build, keeps its folder.
function ownFolder(g) {
  if (!g || !g.path) return false;
  // The folder the launcher unpacked the player's AppImage into is the launcher's own.
  if (g.unpacked) return true;
  if (g.local) return false;
  const norm = (p) => String(p || '').replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
  const parent = norm(g.path).replace(/\/[^/]*$/, '');
  if ([S.settings.library_dir, ...(S.settings.library_dirs || [])].some((l) => l && norm(l) === parent)) return true;
  // A folder the launcher made for it (named after it), in a library folder since removed.
  const made = String(g.id || '').replace(/[^A-Za-z0-9_-]/g, '-').toLowerCase();
  return !!g.asset && norm(g.path).split('/').pop() === made;
}
// Play time this PC counted for it (a setup that starts the game counts too, issue #487).
function hasOwnPlaytime(id) {
  const play = localPlaytime(id);
  return !!(play && play.played_secs);
}
// Its play time back to zero on this PC, and this PC's share on the account when signed in. The
// same in Big Picture: ask() shows a controller sheet there.
async function resetPlaytime(id) {
  const g = S.library[id];
  if (!g || !hasOwnPlaytime(id)) return;
  if (S.running.has(id)) return toast(t('Close the game first.'), true);
  const signedIn = !!(S.account && S.account.signedIn);
  const text = signedIn ? t('Its play time and sessions on this PC go back to zero, on your account too. Time played on your other PCs stays.')
    : t('Its play time and sessions on this PC go back to zero.');
  const buttons = [{ label: t('Keep it'), sub: t('Nothing changes'), v: 'no', focus: true }, { label: t('Reset Play Time'), v: 'yes', main: true, last: true }];
  const v = await ask(tf('Reset play time for {name}?', { name: g.name }), `<p>${esc(text)}</p>`, buttons);
  if (v !== 'yes') return;
  let r = {};
  try { r = (await invoke('playtime_reset', { id })) || {}; } catch (err) { return fail(err); }
  await refreshState();
  if (r.account) await playSync([]);
  render(true);
  if (window.tvRefresh) window.tvRefresh();
  if (r.account === false) return toast(tf('{name}\'s play time is reset on this PC. Your account couldn\'t be reached, so it still counts the old time: clear it on recomplauncher.com, under Account.', { name: g.name }), true);
  toast(tf('{name}\'s play time is reset.', { name: g.name }));
}
window.resetPlaytime = resetPlaytime;
window.hasOwnPlaytime = hasOwnPlaytime;
// What's said instead of offering a copy of the saves: what happens to them, then the way out.
const savesNotKept = () => [t('No copy of its saves can be kept, so any saves in its folder are deleted with it.'), t('The launcher doesn\'t know where this game saves. Open its Saves tab and press Pick a Folder.')];
// Whether a copy of a game's saves can be made before its folder goes. When the core can't say,
// it's asked for: the core keeps the folder if the copy can't be made.
async function keepsSaves(id) {
  try { return (await invoke('uninstall_keeps_saves', { id })) !== false; } catch (e) { return true; }
}
function confirmUninstall(id) {
  id = parentId(id);
  const g = S.library[id];
  // Already on its way out: a second press would only fail once the first one is done.
  if (!g || S.uninstalling.has(id)) return;
  // A recomp with several games: they all go with it.
  const many = hasGames(id) ? gamesOf(id, null) : null;
  const stays = staysInLibrary(id);
  const s = document.createElement('div');
  s.className = 'scrim';
  s.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="u-h"><h2 id="u-h">${esc(tf('Uninstall {name}?', { name: g.name }))}</h2>
    <p>${esc(stays ? t('It stays in your Library under Not Installed, so you can install it again any time.') : t('It comes out of your Library. You can install it again from the Catalog any time.'))}</p>
    ${many ? `<p>${esc(tf('Its {n} games are uninstalled with it: {games}.', { n: many.length, games: many.map((x) => x.name).join(', ') }))}</p>` : ''}
    ${ownFolder(g) ? `<label class="sw-row"><span>${esc(tf('Also delete its folder ({path}), saves and settings inside it too', { path: g.path }))}</span><input type="checkbox" class="sw" role="switch" id="u-del" checked></label><div id="u-saves"><label class="sw-row"><span>${esc(t('Keep a copy of its saves first, to put back if you install it again'))}</span><input type="checkbox" class="sw" role="switch" id="u-keep" checked></label></div>` : `<p class="muted">${esc(tf('Its folder stays where it is: {path}', { path: g.path }))}</p>`}
    <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Keep it'))}</button><button type="button" class="btn danger" data-x="yes">${esc(t('Uninstall'))}</button></div></div>`;
  document.body.append(s);
  $('[data-x="no"]', s).focus();
  // A copy of the saves is made only when the folder goes: with it kept, the tick means nothing.
  const delBox = $('#u-del', s), keepBox = $('#u-keep', s);
  if (delBox && keepBox) delBox.addEventListener('change', () => { keepBox.disabled = !delBox.checked; });
  // No copy can be made when nobody has said where it saves: the tick makes way for a warning,
  // before Uninstall can be pressed.
  if (delBox) {
    const yes = $('[data-x="yes"]', s), saves = $('#u-saves', s);
    yes.disabled = true;
    keepsSaves(id).then((can) => {
      yes.disabled = false;
      if (can) return;
      const [lost, how] = savesNotKept();
      saves.innerHTML = `<p class="u-lost" role="status"><b>${esc(lost)}</b> ${esc(how)}</p>`;
      const show = () => { saves.hidden = !delBox.checked; };
      delBox.addEventListener('change', show);
      show();
    });
  }
  s.addEventListener('click', async (e) => {
    const x = e.target.closest('[data-x]');
    if (e.target === s || (x && x.dataset.x === 'no')) return s.remove();
    if (!x) return;
    const del = !!($('#u-del', s) || {}).checked, keep = !!($('#u-keep', s) || {}).checked;
    s.remove();
    await uninstallNow(id, del, keep);
  });
  s.addEventListener('keydown', (e) => { if (e.key === 'Escape') s.remove(); });
  // A link that opened it stays its only question while it's up (linkBusy).
  return s;
}
// Uninstalls a game and says how it went: the desktop's Uninstall, and switching completely to
// another version (finishSwitch). del: its folder goes; keep: a copy of its saves is made first.
// -> the core's answer, or null when nothing was uninstalled (the error is said already).
async function uninstallNow(id, del, keep) {
  const g = S.library[id];
  if (!g || S.uninstalling.has(id)) return null;
  S.uninstalling.add(id);
  render(true);
  let r = {};
  try { r = (await invoke('uninstall', { id, deleteFiles: del, keepSaves: keep })) || {}; } catch (err) { S.uninstalling.delete(id); await refreshState(); render(true); fail(err); return null; }
  S.uninstalling.delete(id);
  if (window.usageUninstall) window.usageUninstall(id);
  await keepOut(id);
  delete S.updates[id]; await refreshState(); render(true);
  // Some files couldn't go (still in use by something): say where they are.
  if (r.left) toast(tf('{name} is uninstalled, but a few of its files are still in use and stayed in {path}. Close whatever is using them (or restart), then delete that folder.', { name: g.name, path: r.path }), true);
  else if (del && r.kept && r.saves_stuck) toast(tf('{name} is uninstalled, but its folder stayed: a copy of its saves couldn\'t be made first. It\'s in {path}.', { name: g.name, path: r.path }), true);
  else if (del && r.kept && r.copy_stuck) toast(tf('{name} is uninstalled, but its folder stayed: your copy of the game is inside it and couldn\'t be moved out. It\'s in {path}.', { name: g.name, path: r.path }), true);
  else toast(tf('{name} is uninstalled.', { name: g.name }));
  // The player's own files that were inside its folder: said apart, whatever else happened.
  if (r.kept_copy) toast(tf('Your copy of the game was inside its folder, so it\'s kept in {path}.', { path: r.kept_copy }));
  if (r.saves_kept) toast(t('A copy of its saves is kept. Install it again and put them back from its Saves tab.'));
  return r;
}


// ---------- modals ----------
const uniq = (a) => [...new Set(a.filter(Boolean))];
const fileSrc = (p) => (T.core.convertFileSrc ? T.core.convertFileSrc(p) : p);

function modal(html, onClick, label) {
  const s = document.createElement('div');
  s.className = 'scrim';
  s.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(label || '')}">${html}</div>`;
  document.body.append(s);
  const close = () => s.remove();
  // While it's busy (a move under way), clicking outside or Escape doesn't close it.
  s.addEventListener('click', (e) => {
    if (e.target === s || e.target.closest('[data-x="no"]')) return s.dataset.busy ? null : close();
    const x = e.target.closest('[data-x]');
    if (x && onClick) onClick(x, close, e);
  });
  s.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !s.dataset.busy) close(); });
  const f = $('[data-x="yes"], [data-x]', s);
  if (f) f.focus();
  return s;
}

async function loadPc() {
  try { S.pc = await invoke('pc_check'); } catch (e) { return; /* the one read before stays */ }
  if (S.view === 'settings') render(true);
}

async function loadLibs() {
  try { S.libs = await invoke('libraries'); } catch (e) { S.libs = []; }
  if (S.view === 'settings') render(true);
}

// As a Flatpak, a folder outside ~/Games and the drives comes through the system's picker as a
// shared path (/run/user/…/doc/…), which is slower: a note under the install folders says so.
function sharedLibraryNote(paths) {
  if (!S.flatpak || !paths.some((p) => /^\/run\/user\/\d+\/doc\//.test(p || ''))) return '';
  return `<div class="callout lib-note"><span class="ic"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MI.info}</svg></span><div class="k"><span>${esc(t('For the best performance, install recomps in your Games folder or on another drive.'))}</span></div></div>`;
}
async function addLibrary() {
  const p = await pickFile({ title: t('A folder for games, on any drive'), directory: true }).catch(fail);
  if (!p) return null;
  const path = typeof p === 'string' ? p : p.path;
  await saveSettings({ library_dirs: uniq([...(S.settings.library_dirs || []), path]).filter((d) => d !== S.settings.library_dir) });
  return path;
}

// The first install asks where games go; after that, only when there's more than one library.
// "Locate Installed" on a game's page: the player's own copy of the recomp, from a folder they
// pick, checked and added like Bring Your Recomps does (where it is, or moved into the Recomp
// Library). Its version isn't known, so the next update offers itself.
async function haveIt(id) {
  // One game of a recomp with several: the folder holds the whole recomp, so that's what is added.
  id = parentId(id);
  const a = byId(id);
  if (!a || S.library[id]) return;
  const p = await pickFile({ title: tf('The folder {name} is in', { name: a.name }), directory: true }).catch(fail);
  if (!p) return;
  let r;
  try { r = await invoke('adopt_check', { id, path: typeof p === 'string' ? p : p.path }); } catch (e) { return fail(e); }
  if (r.taken) return toast(tf('{name} is already in your Library.', { name: r.taken }), true);
  if (!r.fits) {
    const v = await ask(t('This Doesn\'t Look Like It'), `<p>${esc(tf('There\'s no {name} program in that folder.', { name: a.name }))}</p>`,
      [{ label: t('Cancel'), icon: 'chevL', v: null }, { label: t('Use It Anyway'), icon: 'check', v: 'yes', main: true }]);
    if (v !== 'yes') return;
  }
  // On Linux an AppImage is always unpacked into the Recomp Library (it never plays as it is):
  // nothing to ask.
  const image = S.os === 'linux' && /\.appimage$/i.test(String(r.exe || ''));
  const where = image ? 'unpack' : await ask(tf('Add {name}', { name: a.name }), `<p class="path">${esc(r.path)}</p>`,
    [{ label: t('Move It Into the Recomp Library'), sub: S.settings.library_dir || '', icon: 'move', v: 'move' }, { label: t('Play It From Where It Is'), sub: t('It stays in its folder'), icon: 'play', v: 'here', main: true }]);
  if (!where) return;
  let added = [];
  try { added = await invoke('adopt_add', { items: [{ id, path: r.path, exe: r.exe || null, tag: r.tag || '', proton: !!r.proton }] }); } catch (e) { return fail(e); }
  if (!added.length) return toast(t('It couldn\'t be added from that folder.'), true);
  await refreshState();
  if (where === 'move') {
    toast(tf('Moving {name} into your Recomp Library…', { name: a.name }));
    try { await moveGame(id, S.settings.library_dir); } catch (e) { fail(e); }
    await refreshState();
  }
  invoke('usage_event', { kind: 'setup', game: id, version: null, detail: 'added existing' }).catch(() => {});
  checkUpdates().then(() => render(true));
  toast(tf('{name} is in your Library. Press Play.', { name: a.name }));
  render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
window.haveIt = haveIt;
// Linux: Winetricks, an installer run in the shared Wine prefix, or its folder.
function wineTools() {
  const btn = (x, label, sub, main) => `<button type="button" class="btn bld${main ? ' main' : ''}" data-x="${x}"><b>${esc(label)}</b><small>${esc(sub)}</small></button>`;
  const btns = [btn('winetricks', t('Winetricks'), t('Add runtimes and libraries'), true), btn('run', t('Run a Program'), t('An installer, in the prefix')), btn('folder', t('Open Its Folder'), t('Where its drive_c folder is'))];
  btns[0] = btns[0].replace('class="btn', 'class="span2 btn');
  modal(`<h2>${esc(t('Wine Tools'))}</h2><p>${esc(t('Every Windows game here plays in one shared Wine prefix, so what you add is there for all of them. When a game says something is missing (Python, a runtime), add it here, then tell us what worked from Settings → Beta.'))}</p>
    <div class="acts grid2 builds">${btns.join('')}</div>`, async (x, close) => {
    const what = x.dataset.x;
    if (!what) return;
    let path = null;
    if (what === 'run') {
      const p = await pickFile({ title: t('A Windows program or installer'), filters: [{ name: t('Programs'), extensions: ['exe', 'msi'] }] }).catch(fail);
      if (!p) return;
      path = typeof p === 'string' ? p : p.path;
    }
    try {
      await invoke('wine_tools', { what, path });
      close();
      if (what === 'winetricks') toast(t('Winetricks is open. What you add goes in the shared prefix.'));
      else if (what === 'run') toast(t('It\'s running in the shared prefix.'));
    } catch (e) { fail(e); }
  }, t('Wine Tools'));
}
// A list that scrolls by itself, one press of up (-1) or down (1). false when there's no more that way.
function listScroll(list, dir) {
  const left = dir > 0 ? list.scrollHeight - list.clientHeight - list.scrollTop : list.scrollTop;
  if (left < 2) return false;
  list.scrollBy({ top: dir * Math.round(list.clientHeight * 0.6), behavior: 'smooth' });
  return true;
}
// Before a recomp of several games installs: the games it adds to the Library. Big Picture shows
// the same in its wide sheet, Install first.
async function confirmPack(id, pack) {
  const name = (byId(id) || {}).name || id;
  const title = tf('Install {name}?', { name });
  const line = tf('One download installs all {n} of its games. Each one gets its own place in your Library.', { n: pack.length });
  if (inTV() && window.tvAsk) {
    const head = `<h3>${esc(title)}</h3><p class="tv-sreq-p">${esc(line)}</p><div class="tv-packs"><ul class="tv-sreq-steps tv-pack">${pack.map((g) => `<li dir="auto">${esc(g.name)}</li>`).join('')}</ul></div>`;
    return (await window.tvAsk(title, [{ label: t('Install'), icon: 'down' }, { label: t('Cancel'), icon: 'chevL' }], head)) === 0;
  }
  // Only a game's own cover: the recomp's, repeated beside every name, would read as a mistake.
  const items = pack.map((g) => { const c = catalogArt(g, 'cover'); return `<li>${c ? pic(thumbOf(c, 160), '', 'loading="lazy"') : '<span class="ph"></span>'}<span>${esc(g.name)}</span></li>`; }).join('');
  const text = `<p>${esc(line)}</p><ul class="pack-list">${items}</ul>`;
  const answer = ask(title, text, [{ label: t('Cancel'), icon: 'chevL', v: null }, { label: t('Install'), icon: 'down', v: 'go', main: true, focus: true }]);
  // A list that goes on past its edge is a stop of its own, so a keyboard and a controller scroll it.
  const list = [...document.querySelectorAll('.modal .pack-list')].pop();
  if (list && list.scrollHeight > list.clientHeight + 4) list.tabIndex = 0;
  return (await answer) === 'go';
}
// A recomp of several games is in: where its games went, then the setup of the one it was
// installed from, when that game needs the player's copy (the recomp's own would ask for all of them).
async function packInstalled(id, name, games, open) {
  const from = (S.packFrom || {})[id] || '';
  if (S.packFrom) delete S.packFrom[id];
  toast(tf('{name} is installed. Its {n} games are in your Library.', { name, n: games.length }));
  if (from) await saveUi({ pack_from: Object.assign({}, (S.settings.ui || {}).pack_from, { [id]: from }) }, true);
  if (!from || !open || !S.easy.has(id)) return;
  await refreshState();
  // Read fresh for the copy just in: a read the game's open page started before doesn't count.
  forgetSetup(from);
  await loadSetup(from);
  const su = S.setup[from];
  // Its own named inputs say whether it's set up; the install's one copy may be another game's.
  const ready = su && (su.inputs?.length ? su.inputs_ready : su.copy);
  if (!su || !su.needs || ready) return;
  // The player may have opened another setup while this read: that one stays open.
  if (setupOpen()) toast(tf('{name} is installed. Set it up from its page.', { name: byId(from)?.name || name }));
  else setupModal(from);
}
// asked: A Better Version Is Out asked whether to switch already.
async function startInstall(id, dir, tag, anyway, asked) {
  // A game of a recomp that carries several: the recomp installs (once), whichever game it's from.
  const from = subOf(id) ? id : '';
  id = parentId(id);
  // Its first install puts every one of its games in the Library: the player sees which first.
  // Asked once, before where it goes (that question comes back here with dir set).
  const pack = gamesOf(id, byId(id));
  if (dir === undefined && !S.library[id] && !tag && !anyway && pack.length) {
    if (!(await confirmPack(id, pack))) return;
    (S.packFrom = S.packFrom || {})[id] = from;
  }
  // Another version of this game is installed: switch to this one completely, or keep both. Asked
  // once, before where it goes, for a chosen release too. An update (it's installed) never asks.
  if (dir === undefined && !S.library[id] && !anyway && !asked && !(await askSwitch(id, null, tag))) return;
  // The update on offer (no version given, or that one): asked and said about as an update.
  const updating = !!(S.library[id] && S.updates[id] && (!tag || tag === S.updates[id]));
  // An update of a recomp with several games: all of them get it.
  if (updating && hasGames(id)) toast(tf('Updating {name} updates all {n} of its games.', { name: S.library[id].name, n: gamesOf(id, null).length }));
  // Asked where it goes: the first time, with more than one library, or always when the player
  // turned on Ask Where to Install (Easy Setup games too).
  if (dir === undefined && !S.library[id] && (!S.settings.asked_location || (S.settings.library_dirs || []).length || (S.settings.ui || {}).ask_where)) {
    await loadLibs();
    // Big Picture asks too, as a sheet the controller can answer.
    if (document.body.classList.contains('tv-on') && window.tvLocation) return window.tvLocation(id, tag);
    return locationModal(id, tag);
  }
  if (S.running.has(id)) return toast(t('Close the game first.'), true);
  // Easy Setup's install asks for nothing here: the player's copy is asked for on the Easy Setup screen,
  // which opens once the download is done (a bare file picker over the page said nothing of why).
  // An update the site found crashing for a lot of players: asked once, the player decides.
  const badNext = updating && !anyway && badVersion(byId(id), S.updates[id]);
  if (badNext) {
    const title = t('This Update Is Crashing a Lot');
    // Which game it's about: Update All can ask for several, one after the other.
    const name = esc(libApp(S.library[id]).name);
    const why = esc(badNext.note || tf('{version} is crashing for a lot of players. The version you have keeps working.', { version: S.updates[id] }));
    const tvHead = `<h3>${esc(title)}</h3><p class="tv-sreq-p"><b>${name}</b></p><p class="tv-sreq-p">${why}</p>`;
    const v = await ask(title, `<p><b>${name}</b></p><p>${why}</p>`,
      [{ label: t('Keep My Version'), icon: 'chevL', v: null, main: true }, { label: t('Update Anyway'), icon: 'down', v: 'go' }], false, tvHead);
    if (v !== 'go') return;
  }
  // Android: the launcher must be allowed to install apps before anything downloads. Android's page
  // for it is offered, and the install carries on by itself once the player comes back allowed.
  if (S.os === 'android' && window.droidInstallGate && !(await window.droidInstallGate(() => startInstall(id, dir, tag, true)))) return;
  S.jobs[id] = { id, phase: 'prepare', done: 0, total: 0, at: Date.now() };
  render(true);
  dlArgs(id, { id, dir: dir || null, tag: tag || null }, updating);
  try { await invoke('install', { id, dir: dir || null, tag: tag || null }); } catch (err) { delete S.jobs[id]; fail(err); render(true); }
}
// An update to the version the update check found (S.updates), by name: an install with no
// version goes to the one the store let out, which isn't always it (#393). One that builds right
// after it downloads waits while another such update downloads or builds (pumpUpdates).
function updateGame(id) {
  // Its folder is being deleted: an update waiting its turn (pumpUpdates) mustn't download into it.
  if (S.uninstalling.has(parentId(id))) return Promise.resolve();
  const go = () => startInstall(id, undefined, S.updates[parentId(id)] || undefined);
  if (!buildsAfterUpdate(id) || S.jobs[id]) return go();
  if (updateChainBusy()) {
    holdUpdate(id);
    return Promise.resolve();
  }
  // Its turn from now: asked about first (a crashing release), then its download shows as a job.
  S.updStarting.add(id);
  return go().finally(() => {
    S.updStarting.delete(id);
    pumpUpdates();
  });
}
// What Update All starts, the desktop's and Big Picture's: every update that's ready, except for a
// game that's running, being set up or being uninstalled.
function updatesForAll() {
  const busy = (id) => S.jobs[id] || S.running.has(id) || settingUp(id) || S.uninstalling.has(parentId(id)) || (S.paused || {})[id];
  return Object.keys(S.updates).filter((id) => S.library[id] && !busy(id));
}
// Starts them (downloads wait their turn). Returns the games it started.
function updateAllGames() {
  const ids = updatesForAll();
  for (const id of ids) updateGame(id);
  return ids;
}
// What each download was started with, so Resume and Try again go on with the same version and folder.
// update: it's the update on offer, not a version or a build the player picked.
function dlArgs(id, args, update = false) { (S.dlArgs = S.dlArgs || {})[id] = args; (S.dlUpdate = S.dlUpdate || {})[id] = update; }
// Carries on a paused download from where it stopped (the part file is still there).
function resumeDl(id) {
  const args = (S.dlArgs || {})[id] || { id, dir: null, tag: null };
  if (S.paused) delete S.paused[id];
  S.jobs[id] = { id, phase: 'prepare', done: 0, total: 0, at: Date.now() };
  render(true);
  invoke('install', args).catch((e) => { delete S.jobs[id]; fail(e); render(true); });
}

// Play, closing another game first if one is running (after asking).
const STARTING = new Set();
// Change Build, on Linux with Proton: the Linux and the Windows file of the release a game is on,
// { linux, windows }, or null when that release hasn't both. The Manage tab and Big Picture's
// Options sheet are drawn at once, so it's asked before: once per version, and again after the
// lists were read again (S.updInfo is a new object then) or Proton came in.
const TWO_BUILDS = {};
const buildsOf = (id) => [(S.library[id] || {}).tag, (S.protonNow || {}).runner].join('|');
const canSwitchSystem = (id) => S.os === 'linux' && !!S.settings.proton && !!S.library[id] && !S.library[id].local;
async function loadBuilds(id) {
  if (!canSwitchSystem(id)) return;
  const had = TWO_BUILDS[id], of = buildsOf(id);
  if (had && had.of === of && had.lists === S.updInfo) return had.asked;
  const now = { of, lists: S.updInfo, builds: had && had.of === of ? had.builds : null };
  TWO_BUILDS[id] = now;
  now.asked = invoke('release_builds', { id }).then((builds) => {
    const changed = !!builds !== !!now.builds;
    now.builds = builds;
    if (changed && S.view === 'game' && S.arg === id && S.tab === 'installed') showTab('installed');
  }).catch(() => { now.of = ''; }); // Couldn't be asked (no connection): asked again the next time.
  return now.asked;
}
const twoBuilds = (id) => {
  const had = canSwitchSystem(id) && TWO_BUILDS[id];
  return had && had.of === buildsOf(id) ? had.builds : null;
};
// The question an install on Linux asks: "PICK_BUILD|<release>|<the Linux file>|<the Windows file>".
const askedBuilds = (msg) => { const [, tag, linux, windows] = String(msg).split('|'); return { tag, linux, windows }; };
// How the store checked one of the two builds, beside its name. With no release named yet (a first
// install), it's the one the store let out.
function buildPill(id, tag, file) {
  const more = { file, plain: true };
  return scanPill(tag ? nextFile(id, tag, more) : relFile(byId(id) || { id }, more));
}
// The Linux build or the Windows one through Proton, for a release with both. Never a list of its
// files: each system has one, and the core picks it.
function pickBuild(id, builds) {
  const a = byId(id) || { name: id }, g = S.library[id];
  // The same version in the other build (Change Build), or the first install's own version and
  // folder: with no version, the install would go to the one the store let out (#393).
  const was = (S.dlArgs || {})[id] || {};
  const tag = g ? g.tag || null : was.tag || null;
  const dir = g ? null : was.dir || null;
  // The release the files are from, which can be an older one than the newest.
  const from = builds.tag || tag;
  const go = (system) => {
    const args = { id, dir, tag, system };
    S.jobs[id] = { id, phase: 'prepare', done: 0, total: 0, at: Date.now() };
    render(true);
    dlArgs(id, args);
    invoke('install', args).catch((e) => { delete S.jobs[id]; fail(e); render(true); });
  };
  // The one it has now is lit, else the Linux one, the usual pick.
  const onWindows = !!(g && g.proton);
  const choices = [
    { system: 'linux', label: t('Linux Build'), tag: t('Usual'), sub: '', lit: !onWindows, pill: buildPill(id, from, builds.linux) },
    { system: 'windows', label: t('Windows Build'), tag: '', sub: t('Through Proton'), lit: onWindows, pill: buildPill(id, from, builds.windows) },
  ];
  const title = tf('Which Version of {name}?', { name: a.name });
  const about = t('This release has a Linux build and a Windows one. The Linux build works best for most players, and the Windows one plays through Proton. You can switch later with Change Build.');
  // A game can keep its saves in the player's own folders, and Proton has its own.
  const saves = g ? t('Your saves may not come along when you switch.') : '';
  const say = [about, saves].filter(Boolean).join(' ');
  if (window.tvPickBuild && window.tvPickBuild(title, say, choices, go)) return;
  const btn = (c) => {
    const usual = c.tag ? ` <span class="bld-tag">${esc(c.tag)}</span>` : '';
    const sub = c.sub ? `<small>${esc(c.sub)}</small>` : '';
    return `<button type="button" class="btn bld${c.lit ? ' main' : ''}" data-x="b" data-system="${c.system}"><b>${esc(c.label)}${usual}</b>${sub}${c.pill}</button>`;
  };
  modal(`<h2>${esc(title)}</h2><p>${esc(say)}</p>
    <div class="acts grid2 builds">${choices.map(btn).join('')}</div>`, (x, close) => { if (x.dataset.x === 'b') { close(); go(x.dataset.system); } }, t('Pick a build'));
}
function changeBuild(id) {
  const builds = twoBuilds(id);
  if (builds) pickBuild(id, builds);
}

// A game whose folder can't be found: on a drive that isn't connected, moved, or deleted. It stays
// in the Library until the player finds it or takes it out.
function missingModal(id) {
  const g = S.library[id];
  if (!g) return;
  const a = libApp(g);
  if (window.tvMissing && window.tvMissing(id)) return;
  modal(`<h2>${esc(tf('Can\'t Find {name}', { name: a.name }))}</h2>
    <p>${esc(t('Its folder isn\'t where it was:'))}</p><p class="mono" dir="ltr">${esc(g.path)}</p>
    <p>${esc(t('If it\'s on a drive that isn\'t connected, connect it and press Try Again. If you moved it, show the launcher where it is now.'))}</p>
    <div class="acts grid2"><button type="button" class="btn" data-x="forget">${esc(t('Remove from Library'))}</button><button type="button" class="btn" data-x="again">${esc(t('Try Again'))}</button><button type="button" class="btn span2 main" data-x="locate">${esc(t('Find Its Folder…'))}</button></div>`, async (x, close) => {
    if (x.dataset.x === 'again') { await refreshState(); close(); render(true); if (S.missing.has(id)) { toast(t('Still not there.'), true); missingModal(id); } return; }
    if (x.dataset.x === 'forget') { close(); try { await invoke('forget_game', { id }); await keepOut(id); await refreshState(); render(true); } catch (e) { fail(e); } return; }
    if (x.dataset.x === 'locate') {
      const p = await pickFile({ title: tf('Where {name} is now', { name: a.name }), directory: true }).catch(fail);
      if (!p) return;
      try { S.library[id] = await invoke('locate_game', { id, path: typeof p === 'string' ? p : p.path }); close(); await refreshState(); render(true); toast(tf('Found {name}.', { name: a.name })); } catch (e) { fail(e); }
    }
  }, t('Missing'));
}
window.missingModal = missingModal;

// Players who had RecompLauncher before sharing was asked about: asked once, both off unless they
// say yes. Big Picture mode asks with a sheet of its own (tv.js).
function askData() {
  if (S.settings.data_asked || !S.settings.setup_done) return;
  if (document.body.classList.contains('tv-on') && window.tvAskData) return window.tvAskData();
  const pick = { share_usage: false, share_stats: false };
  const swr = (k, b, s) => `<div class="set-row"><div class="k"><b>${esc(b)}</b><span>${esc(s)}</span></div><button type="button" class="switch" role="switch" aria-checked="false" aria-label="${esc(b)}" data-x="sw" data-k="${k}"></button></div>`;
  modal(`<h2>${esc(t('Help Improve RecompLauncher?'))}</h2>
    <p>${esc(t('RecompLauncher can send a little information to help fix problems and see what players use. Both are off unless you turn them on, and you can change this any time in Settings.'))}</p>
    <div class="set-rows">${swr('share_usage', t('Share usage and diagnostics'), t('Your PC\'s parts, which games you play and for how long, and what went wrong when one crashes or won\'t install. No names, no files.'))}
    ${swr('share_stats', t('Share anonymous usage stats'), t('When the launcher is open and which recomps are being played, under a random ID that isn\'t linked to you or your account.'))}</div>
    <div class="acts grid2"><button type="button" class="btn" data-x="what">${esc(t('What\'s sent'))}</button><button type="button" class="btn main" data-x="save">${esc(t('Save'))}</button></div>`, async (x, close) => {
    if (x.dataset.x === 'sw') { const k = x.dataset.k; pick[k] = !pick[k]; x.setAttribute('aria-checked', String(pick[k])); }
    if (x.dataset.x === 'what') invoke('open_url', { url: 'https://recompstore.com/privacy#launcher' }).catch(fail);
    if (x.dataset.x === 'save') { close(); await saveSettings(Object.assign({ data_asked: true }, pick), true); if (S.view === 'settings') render(true); }
  }, t('Help Improve RecompLauncher?'));
}
window.askData = askData;

async function playGame(id, program) {
  // Its files are being deleted: starting it now would fail halfway.
  if (S.uninstalling.has(parentId(id))) return;
  if (S.missing && S.missing.has(parentId(id))) return missingModal(parentId(id));
  // Another game of the same recomp is running: one at a time, since they share one install.
  if (subOf(id) && S.running.has(parentId(id)) && !S.running.has(id)) return toast(tf('{name} is running. Close it first to play another of its games.', { name: (S.library[parentId(id)] || {}).name || '' }), true);
  // Its update needs a new build first: the update window builds it, then starts the game.
  if (updateBuildDue(id)) return updateBuildModal(id);
  // A second press while this one is still on its way (saving a look, the cloud check, ReShade)
  // does nothing.
  if (STARTING.has(id) || S.running.has(id)) return;
  STARTING.add(id);
  try {
    // New setup options its project added: asked first, so Not now can still play right away.
    if (await askNewOpts(id)) return;
    await playGame2(id, program);
  } finally { STARTING.delete(id); }
}
window.playGame = playGame;
async function playGame2(id, program) {
  // A look just picked in TV mode is saved before the game starts with it.
  if (window.tvFlushLooks) await window.tvFlushLooks();
  // Cloud saves: asked once per game, and a newer save from another PC put in place first.
  if (window.beforePlay && !(await beforePlay(id))) return;
  const other = [...S.running].find((x) => x !== id && parentId(x) !== parentId(id) && !subOf(x));
  const go2 = async (replace) => {
    try {
      await invoke('play', { id, replace, bigPicture: document.body.classList.contains('tv-on'), program: program || null });
      // Android doesn't say when the game closes: the launcher coming back is the end (more.js).
      if (S.os === 'android' && window.droidPlayed) window.droidPlayed(id);
    } catch (err) {
      const m = String(err && err.message ? err.message : err).match(/^NEED_COPY\|([^|]*)(?:\|(.*))?$/);
      // The copy picked before didn't have what the game reads: the setup says which files.
      if (m && m[2]) S.setupNote = { id, text: tf(COPY_LACKS, { files: m[2] }) };
      // Built from the copy into a folder that's gone now: picked again, and built again.
      const gone = String(err && err.message ? err.message : err).match(/^NEED_BUILD\|(.*)$/);
      if (gone) S.setupNote = { id, text: tf(BUILD_GONE, { folder: gone[1] }) };
      // Its developer changed how it's built (prepare.version) since it was set up: built again.
      const rebuild = /^NEED_REBUILD\|/.test(String(err && err.message ? err.message : err));
      // An update did that: the update window, not Easy Setup (its status may not have been read yet).
      if (rebuild) {
        forgetSetup(id);
        await loadSetup(id);
        if (updateBuildDue(id)) return updateBuildModal(id);
      }
      if (rebuild) S.setupNote = { id, text: t(SETUP_CHANGED) };
      // Its last build was stopped partway (Cancel, the launcher closing, a crash): said as that.
      if (/^NEED_REBUILD\|cut$/.test(String(err && err.message ? err.message : err))) S.setupNote = { id, text: t(BUILD_CUT) };
      // Its setup step kept what it needs from the copy (prepare.keeps_copy): no copy to pick, and
      // Easy Setup's own heading says so.
      if (/^NEED_REBUILD\|kept$/.test(String(err && err.message ? err.message : err))) S.setupNote = null;
      if (m || gone || rebuild || /^NEED_UPDATE\|/.test(String(err && err.message ? err.message : err))) { forgetSetup(id); return setupModal(id); }
      // A Python game on a PC without Python: what to install, and where.
      const py = String(err && err.message ? err.message : err).match(/^NEED_PYTHON\|(.*)$/);
      if (py) {
        const v = await ask(t('This Game Needs Python'), `<p>${esc(tf(NO_PYTHON, { name: (S.library[id] || {}).name || py[1] }))}</p>${S.os === 'windows' ? `<p class="muted">${esc(t('In its installer, tick "Add python.exe to PATH".'))}</p>` : ''}`,
          [{ label: t('Get Python'), icon: 'down', v: 'get', main: true }, { label: t('Close'), icon: 'chevL', v: null }]);
        if (v === 'get') invoke('open_url', { url: 'https://www.python.org/downloads/' }).catch(fail);
        return;
      }
      // It couldn't tell which program is the game (every one looks like a tool): the player says.
      if (/^PICK_EXE\|/.test(String(err && err.message ? err.message : err))) return askProgram(id);
      if (!blocked(id, err)) fail(err);
      if (/program/i.test(String(err))) { S.nextTab = 'installed'; go('game', id); }
    }
  };
  if (!other) return go2(false);
  const on = S.library[other] || { name: other }, me = S.library[id] || { name: id };
  modal(`<h2>${esc(tf('Close {name}?', { name: on.name }))}</h2><p>${esc(tf('{name} is still running. The launcher closes it and starts {other}. Anything you haven\'t saved in it is lost.', { name: on.name, other: me.name }))}</p>
    <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Keep playing it'))}</button><button type="button" class="btn" data-x="both">${esc(t('Play Both'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Close it and play'))}</button></div>`, (x, close) => { if (x.dataset.x === 'yes') { close(); go2(true); } if (x.dataset.x === 'both') { close(); go2(false); } }, t('Switch games'));
}

async function askProgram(id) {
  const g = S.library[id] || {};
  let list = [];
  try { list = ((await invoke('game_programs', { id })) || []).filter((p) => !/unins/i.test(p)).slice(0, 8); } catch (e) { /* none */ }
  const sep = String(g.path || '').includes('\\') ? '\\' : '/';
  const full = list.map((p) => `${String(g.path).replace(/[\\/]$/, '')}${sep}${p}`);
  if (!full.length) { S.nextTab = 'installed'; go('game', id); return toast(t('The launcher couldn\'t tell which program starts the game. Pick it in the game\'s settings.'), true); }
  return confirmProgram(id, (libApp(g) || g).name || id, full);
}
// Start With is for a game the launcher doesn't set up, or one the player sets up their own way
// (Skip Easy Setup). A game Easy Setup runs is made to start through the launcher as it is: there's
// no other program for the player to pick, on the desktop or in Big Picture.
const startWithOffered = (id) => !!S.library[id] && !S.easy.has(id);
// Start With's programs for each installed game: the program Play starts, and the one the player
// picked (or every program, for a game whose recomplauncher.json doesn't name one). The "…" menu
// and Big Picture's Options sheet are drawn at once, so the list is loaded just before they open.
const START_WITH = {};
async function loadStartWith(id) {
  if (!startWithOffered(id)) return [];
  let list = [];
  try { list = (await invoke('start_with_programs', { id })) || []; } catch (e) { /* none */ }
  START_WITH[id] = list.filter((p) => !/unins/i.test(p)).slice(0, 12);
  return START_WITH[id];
}
// With one program there's nothing to pick: Play already starts it.
const startWithList = (id) => (startWithOffered(id) && !S.running.has(id) && (START_WITH[id] || []).length > 1 ? START_WITH[id] : []);
const isUsualProgram = (id, p) => p.replace(/\\/g, '/') === String((S.library[id] || {}).exe || '').replace(/\\/g, '/');
// The "…" menu's Start With, at its top: a group with one row per program, the usual one ticked.
function startWithItem(id) {
  const list = startWithList(id);
  if (!list.length) return [];
  const rows = list.map((p, i) => ({ act: 'start-with', id, k: String(i), label: p.replace(/\\/g, '/'), raw: true, icon: 'play', check: isUsualProgram(id, p) }));
  return [{ label: t('Start With'), icon: 'play', sub: rows }, '-'];
}
async function openGameMenu(at, id) {
  await loadStartWith(id);
  return menu(at, gameMenu(id));
}
// Big Picture's Start With (from the game's Options sheet): the same programs, as a list to pick.
window.startWith = async function startWith(id) {
  const list = startWithList(id);
  if (!list.length) return playGame(id);
  const i = await tvAsk(t('Start With'), list.map((p) => ({ label: p.split(/[\\/]/).pop(), sub: isUsualProgram(id, p) ? t('Its usual program') : p, icon: 'play' })));
  if (i >= 0) playGame(id, list[i]);
};

// Windows Security stopped a file: say what happened and what can be done, instead of a raw error.
function blocked(id, err) {
  const m = String(err && err.message ? err.message : err).match(/^BLOCKED\|([^|]*)\|/);
  if (!m) return false;
  const a = byId(id) || { name: (S.library[id] || {}).name || id || t('the update') };
  const devGone = a.repo && !noReports(a) ? goneLine(a, reportUrl(a)) : '';
  modal(`<h2>${esc(tf('Windows Security blocked {name}', { name: a.name }))}</h2>
    <p>${htmlFill(t('It stopped {file}, saying it could be harmful. New recomps get flagged by mistake a lot: they aren\'t signed yet, and the way they run old console code looks unusual to it.'), { file: `<b>${esc(m[1])}</b>` })}</p>
    <p>${esc(t('Still, check before you let it through: an online scan checks the file with about 70 antivirus programs. If only one or two flag it, it\'s almost certainly a mistake. You decide in Windows Security whether to allow it.'))}</p>
    <div class="acts grid2"><button type="button" class="btn" data-x="vt">${esc(t('Scan It Online'))}</button><button type="button" class="btn" data-x="ms">${esc(t('Report it to Microsoft'))}</button>
      ${devGone ? goneButton('btn', t('Tell its developer'), devGone) : a.repo && !noReports(a) ? `<button type="button" class="btn" data-x="gh">${esc(t('Tell its developer'))}</button>` : `<button type="button" class="btn" data-x="folder">${esc(t('Open its folder'))}</button>`}<button type="button" class="btn main" data-x="no">${esc(t('Close'))}</button></div>`, (x) => {
    if (x.dataset.x === 'vt') invoke('open_url', { url: 'https://www.virustotal.com/gui/home/upload' }).catch(fail);
    if (x.dataset.x === 'ms') invoke('open_url', { url: 'https://www.microsoft.com/en-us/wdsi/filesubmission' }).catch(fail);
    if (x.dataset.x === 'gh') invoke('open_url', { url: reportUrl(a) }).catch(fail);
    if (x.dataset.x === 'folder') invoke('open_folder', { id }).catch(fail);
  }, t('Blocked by Windows Security'));
  return true;
}
// Windows' own words for a file it wouldn't let go of (in the PC's language): said plainly.
const cleanMsg = (m) => {
  const s = String(m || '').replace(/^BLOCKED\|[^|]*\|/, '');
  if (S.os !== 'windows') return t(s);
  if (/\(os error 32\)/.test(s)) return t('A file in its folder is in use. Close the game and anything that has its folder open, then try again.');
  if (/\(os error 5\)/.test(s)) return t('Windows didn\'t let the launcher change a file in its folder. Close the game, check that Windows Security isn\'t blocking it (Ransomware protection), then try again.');
  return t(s);
};

// The last update from inside the launcher didn't go in: its installer, run the usual way, shows
// what stopped it (an antivirus, a folder Windows protects), or it's downloaded again.
// library.json couldn't be read as the launcher started (library.rs load), so the Library is
// empty though the games are still in their folders. Said once, on the desktop and in Big Picture
// (ask shows Big Picture's own sheet), with where the list is on a line of its own.
function libraryUnreadNotice(f) {
  const title = t('Your Game List Couldn\'t Be Read');
  const said = f.kept
    ? t('RecompLauncher couldn\'t read its list of your games, so your Library is empty for now. Your games are still in their folders. Close any program that may be using the list, like a cloud sync or an antivirus, then restart RecompLauncher: your games come back by themselves once it reads.')
    : t('RecompLauncher couldn\'t read its list of your games, so your Library is empty for now. Your games are still in their folders, and the list is left as it is. Close any program that may be using it, like a cloud sync or an antivirus, then restart RecompLauncher. Until then, changes you make aren\'t kept.');
  const where = f.kept ? t('The list was set aside here:') : t('The list is here:');
  const body = `<p>${esc(said)}</p><p>${esc(where)}<br><code>${esc(f.file)}</code></p>`;
  ask(title, body, [{ label: t('OK'), icon: 'check', v: 'ok', main: true }], null, `<h2>${esc(title)}</h2>${body}`);
}

// library.json couldn't be saved (App::try_save in lib.rs). Each failure is said once: at once by the
// library-unsaved event, or from the state for a window opened since. `n` counts failures up, so a
// state read from before the event, or one older than it, doesn't say it again. The first look at
// the state comes before the player's language is in: what it brings waits for it (langIsIn).
function libraryUnsaved(f) {
  if (!f || f.n <= (S.libraryUnsavedSeen || 0)) return;
  if (!S.langLoaded) { S.libraryUnsavedLater = f; return; }
  S.libraryUnsavedSeen = f.n;
  libraryUnsavedNotice(f);
}
// The player's language is in (start): a notice that came before it is said now, in it.
function langIsIn() {
  S.langLoaded = true;
  libraryUnsaved(S.libraryUnsavedLater);
}
// The same on the desktop and in Big Picture (ask shows Big Picture's own sheet), with where the list
// is on a line of its own. A question already open in Big Picture is answered first: its sheet is
// the only one, and the notice would take its place.
function libraryUnsavedNotice(f) {
  if (inTV() && window.tvSheetOpen && window.tvSheetOpen()) { setTimeout(() => libraryUnsavedNotice(f), 1000); return; }
  const title = t('Your Game List Couldn\'t Be Saved');
  const said = tf('RecompLauncher couldn\'t save its list of your games: {error}. Check that the drive has free space and that RecompLauncher may write to its folder. Until it can save, what you change now is lost when RecompLauncher closes. It keeps trying.', { error: f.error });
  const body = `<p>${esc(said)}</p><p>${esc(t('The list is here:'))}<br><code>${esc(f.file)}</code></p>`;
  ask(title, body, [{ label: t('OK'), icon: 'check', v: 'ok', main: true }], null, `<h2>${esc(title)}</h2>${body}`);
}

// What a start that didn't happen answers with a tag and its details (play in lib.rs), in the words
// Play says it: its note over Easy Setup (playGame2), and a window that can only say why, like a
// shortcut's Game Not Started, where the details alone ("Game disc|a.iso") meant nothing. '' for
// an answer without one of these tags.
const COPY_LACKS = N_('The copy you picked doesn\'t have {files}. Pick the folder that holds them.');
const BUILD_GONE = N_('The game built from your copy isn\'t in {folder} anymore. Pick your copy and it\'s built again.');
const SETUP_CHANGED = N_('This game\'s setup changed since you built it. Pick your copy and it\'s built again.');
const NO_PYTHON = N_('{name} starts with a Python program, and Python 3 isn\'t on this PC. Install it from python.org, then press Play again.');
function startSaid(e) {
  const msg = String(e && e.message ? e.message : e);
  const lacks = msg.match(/^NEED_COPY\|[^|]*\|(.+)$/);
  if (lacks) return tf(COPY_LACKS, { files: lacks[1] });
  if (/^NEED_COPY\|/.test(msg)) return t('Finish choosing this game\'s files in Easy Setup.');
  const gone = msg.match(/^NEED_BUILD\|(.*)$/);
  if (gone) return tf(BUILD_GONE, { folder: gone[1] });
  if (msg === 'NEED_REBUILD|cut') return t(BUILD_CUT);
  if (msg === 'NEED_REBUILD|kept') return t('Your copy isn\'t needed: it\'s built again from what it kept last time.');
  if (/^NEED_REBUILD\|/.test(msg)) return t(SETUP_CHANGED);
  const python = msg.match(/^NEED_PYTHON\|(.*)$/);
  if (python) return tf(NO_PYTHON, { name: python[1] });
  if (/^BLOCKED\|/.test(msg)) return cleanMsg(msg);
  return '';
}

// A shortcut couldn't start its game (a save conflict, a program that's gone): said in
// a window the player closes with OK, not a toast that may be gone before they look. The same
// window as a restore that failed (failedWindow in account.js).
function shortcutFailed(msg) {
  return failedWindow(t('Game Not Started'), unsignedSaid(msg) || wrapperSaid(msg) || startSaid(msg) || msg);
}

function updateFailedModal(f) {
  if (document.body.classList.contains('tv-on') || $('.scrim')) { setTimeout(() => updateFailedModal(f), 4000); return; }
  // Twice from the same file: it's the file, not the PC. It isn't offered again; a fixed one is.
  if (f.bad) {
    S.launcherUpd = null; renderSide();
    modal(`<h2>${esc(t('This Update Looks Wrong'))}</h2><p>${esc(tf('RecompLauncher {to} didn\'t install twice, so its update file looks wrong. It won\'t be offered again, and a fixed one shows up on its own once it\'s out. Nothing on your PC needs changing.', { to: verName(f.to) }))}</p>
    <div class="acts"><button type="button" class="btn main" data-x="no">${esc(t('OK'))}</button></div>`, () => {}, t('This Update Looks Wrong'));
    return;
  }
  // On a Mac there's no installer: the new app was put in place, didn't start, and this one was
  // put back. Downloading it again is the only thing to offer.
  if (S.os === 'macos') {
    modal(`<h2>${esc(t('The Update Didn\'t Start'))}</h2><p>${esc(tf('RecompLauncher {to} was put in place but didn\'t start, so {now} was put back. You can try the update again, or download it from recomplauncher.com.', { to: verName(f.to), now: verName(S.version) }))}</p>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Not Now'))}</button><button type="button" class="btn main" data-x="go">${esc(t('Try Again'))}</button></div>`, (x, close) => {
      if (x.dataset.x !== 'go') return;
      close();
      selfUpdate();
    }, t('The Update Didn\'t Start'));
    return;
  }
  // On Linux there's no installer: a helper swaps the AppImage once the launcher closes. This is
  // still the old version, so the swap didn't happen or the new one didn't start and was put back.
  if (S.os === 'linux') {
    modal(`<h2>${esc(t('The Update Didn\'t Start'))}</h2><p>${esc(tf('RecompLauncher {to} didn\'t go in or didn\'t start, so this is still {now}. You can try the update again, or download it from recomplauncher.com.', { to: verName(f.to), now: verName(S.version) }))}</p>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Not Now'))}</button><button type="button" class="btn main" data-x="go">${esc(t('Try Again'))}</button></div>`, (x, close) => {
      if (x.dataset.x !== 'go') return;
      close();
      selfUpdate();
    }, t('The Update Didn\'t Start'));
    return;
  }
  modal(`<h2>${esc(t('The Update Didn\'t Install'))}</h2><p>${esc(tf('RecompLauncher {to} was downloaded, but it didn\'t install, so this is still {now}. Run its installer the usual way to see what\'s stopping it, like an antivirus or a folder Windows protects.', { to: verName(f.to), now: verName(S.version) }))}</p>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Not Now'))}</button><button type="button" class="btn main" data-x="go">${esc(f.there ? t('Run the Installer') : t('Download It Again'))}</button></div>`, async (x, close) => {
    if (x.dataset.x !== 'go') return;
    close();
    if (!f.there) return selfUpdate();
    try { await updateAsking('update_retry', undefined, () => {}); } catch (e) { fail(e); }
  }, t('The Update Didn\'t Install'));
}
// `win`: the update window it was started from, which shows the download in its own button;
// without one, a toast says it started. True when the download went to the browser instead
// ("opened": a Mac run from the disk image, a Linux package, an AppImage in a folder this account
// can't change, a link the launcher doesn't trust), so the window can close. Any other success means
// the launcher is quitting to install it: the window stays busy until it's gone, so Update Now can't
// start a second one meanwhile. It's busy while the question before it closes the launcher is open
// too (updateAsking), so Escape is the question's.
async function selfUpdate(win) {
  if (S.selfUpdating) return false;
  S.selfUpdating = true;
  const busyMsg = t('Downloading the new RecompLauncher…');
  if (!win) toast(busyMsg);
  // "Downloading…" was already up and isn't true while the update waits, or once the browser took it.
  const untoast = () => { for (const el of document.querySelectorAll('#toasts .toast')) if (el.dataset.msg === busyMsg) el.remove(); };
  const asking = (on) => { if (on) untoast(); else if (!win) toast(busyMsg); };
  const args = S.os === 'linux' ? { bigPicture: document.body.classList.contains('tv-on') } : undefined;
  let r;
  try {
    r = await updateAsking('update_launcher', args, asking);
  } catch (e) {
    S.selfUpdating = false;
    if (win) updWinReset(win);
    if (!blocked('', e) && !cantReplace(e)) fail(e);
    lookForLauncher();
    return false;
  }
  if (r === 'cancelled') {
    S.selfUpdating = false;
    if (win) updWinReset(win);
    return false;
  }
  if (r !== 'opened') return false;
  S.selfUpdating = false;
  untoast();
  toast(t('The download page opened in your browser.'));
  return true;
}
// The AppImage's folder stopped taking changes after the launcher started (S.updatesItself said it
// could), so it can't update itself in place after all. Say where and why, and offer the new
// AppImage to download instead of a bare error.
function cantReplace(err) {
  const m = String(err && err.message ? err.message : err).match(/^CANT_REPLACE\|([^]*)$/);
  if (!m) return false;
  const url = (S.launcherUpd && S.launcherUpd.url) || `${S.site}/download`;
  const title = t('RecompLauncher Can\'t Update Itself Here');
  modal(`<h2>${esc(title)}</h2><p>${esc(tf('It can\'t replace itself in {folder}, because this account can\'t change that folder. Move RecompLauncher to a folder you own, like Applications in your home folder, or download the new version and use that one.', { folder: m[1] }))}</p>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Not Now'))}</button><button type="button" class="btn main" data-x="go">${esc(t('Download It'))}</button></div>`, (x, close) => {
    if (x.dataset.x !== 'go') return;
    close();
    invoke('open_url', { url }).catch(fail);
  }, title);
  return true;
}

function libChoices(libs, sel) {
  return `<div class="choices">${libs.map((l, i) => `<label class="choice"><input type="radio" name="lib" value="${esc(l.path)}"${(sel ? l.path === sel : l.default) ? ' checked' : ''}><span><b>${esc(l.path)}</b><small>${l.free != null ? esc(tf('{free} free', { free: fmtB(l.free) })) : ''}${l.games ? ' · ' + esc(tn(l.games, '1 recomp', '{n} recomps')) : ''}${l.default ? ' · ' + esc(t('default')) : ''}</small></span></label>`).join('')}</div>`;
}

// tag: the version the install was asked for, none for the store's. The question starts the install
// again with the folder, so it has to hand the version on.
function locationModal(id, tag) {
  const a = byId(id) || { name: id };
  const draw = () => `<h2>${esc(tf('Where should {name} go?', { name: a.name }))}</h2>
    <p>${esc(t('Each game gets its own folder in your Recomp Library. Updates always go to the same place, and you can move a game to another drive later.'))}</p>
    ${libChoices(S.libs)}
    <label class="loc-ask sw-row"><span>${esc(t('Ask Every Time'))}</span><input type="checkbox" class="sw" role="switch" data-ask-where${(S.settings.ui || {}).ask_where ? ' checked' : ''}></label>
    <div class="acts" style="justify-content:space-between"><button type="button" class="btn" data-x="add">${esc(t('Add a folder on another drive…'))}</button>
      <span style="display:flex;gap:10px"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Install here'))}</button></span></div>`;
  const m = modal(draw(), async (x, close) => {
    if (x.dataset.x === 'add') { const p = await addLibrary(); if (p) { await loadLibs(); $('.modal', m).innerHTML = draw(); const r = $(`input[value="${CSS.escape(p)}"]`, m); if (r) r.checked = true; } return; }
    if (x.dataset.x === 'yes') {
      const dir = ($('input[name=lib]:checked', m) || {}).value, every = !!($('[data-ask-where]', m) || {}).checked;
      close(); await saveSettings({ asked_location: true });
      if (every !== !!(S.settings.ui || {}).ask_where) await saveUi({ ask_where: every }, true);
      startInstall(id, dir || S.settings.library_dir, tag);
    }
  }, t('Choose where to install'));
}

// Moves a game to another library. When the place it would go already has its files (the player
// copied it there), the launcher offers to use those instead. Gives back whether it moved.
async function moveGame(id, to) {
  try { await invoke('move_game', { id, to }); modsFreeAgain(id); return true; } catch (e) {
    const m = /^SAME_THERE\|(.*)$/s.exec(String(e && e.message ? e.message : e));
    if (!m) throw e;
    const g = S.library[id] || { name: id, path: '' };
    const v = await ask(t('The Game Is Already There'), `<p>${esc(tf('{path} already has the files of {name}. The launcher can use them from there.', { path: m[1], name: g.name }))}</p><p class="muted">${esc(tf('Its old folder stays where it is: {path}. Delete it yourself once the game starts from its new place.', { path: g.path }))}</p>`,
      [{ label: t('Use the Files Already There'), icon: 'folder', v: 'use', main: true }, { label: t('Cancel'), icon: 'chevL', v: null }]);
    if (v !== 'use') return false;
    await invoke('move_game', { id, to, useThere: true });
    // Mod updates that waited for the move go now.
    modsFreeAgain(id);
    toast(tf('{name} plays from {path} now.', { name: g.name, path: m[1] }));
    return true;
  }
}
window.moveGame = moveGame;

async function moveModal(id) {
  const g = S.library[id];
  await loadLibs();
  const parent = g.path.replace(/[\\/][^\\/]+$/, '');
  const others = S.libs.filter((l) => l.path !== parent);
  const draw = () => `<h2>${esc(tf('Move {name}', { name: g.name }))}</h2>
    <p>${esc(tf('Its saves, settings and play time go with it. It\'s at {path}.', { path: g.path }))}</p>
    ${others.length ? libChoices(others, others[0].path) : `<p class="muted">${esc(t('You only have one library. Add a folder on another drive to move it there.'))}</p>`}
    <div class="prog" id="mv-prog" hidden><div class="track"><i style="width:0%"></i></div><div class="lbl"><span>${esc(t('Moving…'))}</span><span></span></div></div>
    <div class="acts" style="justify-content:space-between"><button type="button" class="btn" data-x="add">${esc(t('Add a folder…'))}</button>
      <span style="display:flex;gap:10px"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes"${others.length ? '' : ' disabled'}>${esc(t('Move'))}</button></span></div>`;
  const m = modal(draw(), async (x, close) => {
    if (x.dataset.x === 'add') { const p = await addLibrary(); if (p) close(), moveModal(id); return; }
    if (x.dataset.x !== 'yes') return;
    const to = ($('input[name=lib]:checked', m) || {}).value;
    if (!to) return;
    $$('button', m).forEach((b) => (b.disabled = true));
    m.dataset.busy = '1';
    $('#mv-prog', m).hidden = false;
    S.moveWatch = (p) => { if (p.id === id && p.total) { $('#mv-prog i', m).style.width = Math.round((p.done / p.total) * 100) + '%'; $$('#mv-prog .lbl span', m)[1].textContent = tf('{done} of {total}', { done: fmtB(p.done), total: fmtB(p.total) }); } };
    try { const moved = await moveGame(id, to); close(); if (moved) toast(tf('{name} is now in {path}.', { name: g.name, path: to })); await refreshState(); render(true); }
    catch (err) { close(); fail(err); }
    S.moveWatch = null;
  }, t('Move a game'));
}

async function backupsModal(id) {
  const g = S.library[id];
  let list = [];
  try { list = (await invoke('backups', { id })) || []; } catch (e) { return fail(e); }
  modal(`<h2>${esc(tf('Backups of {name}', { name: g.name }))}</h2>
    <p>${esc(t('Before every update the launcher keeps a copy of the saves in the game\'s folder. Saves elsewhere stay as they are through an update. The newest five are kept.'))}</p>
    ${list.length ? `<div class="choices">${list.map((b) => `<div class="choice"><span><b>${esc(when(b.when))}</b><small>${esc(tn(b.files, '1 file', '{n} files'))} · ${esc(fmtB(b.size) || tf('{n} B', { n: 0 }))}</small></span><button type="button" class="btn" data-x="restore" data-name="${esc(b.name)}">${esc(t('Restore'))}</button></div>`).join('')}</div>` : `<p class="muted">${esc(t('No backups yet.'))}</p>`}
    <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Close'))}</button><button type="button" class="btn main" data-x="now">${esc(t('Back up now'))}</button></div>`, async (x, close) => {
    if (x.dataset.x === 'now') { try { const b = await invoke('backup_now', { id }); close(); toast(b ? t('Backed up.') : t('Nothing to back up yet: none of its saves are in the game\'s folder.')); } catch (e) { fail(e); } }
    if (x.dataset.x === 'restore') { try { const n = await invoke('restore_backup', { id, name: x.dataset.name }); close(); toast(tn(n, 'Put back 1 file.', 'Put back {n} files.')); } catch (e) { fail(e); } }
  }, t('Backups'));
}

async function addToSteam(id, restart) {
  try {
    const r = await invoke('add_to_steam', { id, restart });
    if (r === 'steam_running') {
      const v = await (window.ask || ask)(t('Restart Steam?'), `<p>${esc(tf('Steam only picks up new games when it starts, so the launcher closes Steam, adds {name} with its art, and opens Steam again.', { name: S.library[id].name }))}</p>`,
        [{ label: t('Not now'), v: null }, { label: t('Restart Steam'), v: 'yes', main: true }]);
      if (v === 'yes') { toast(t('Adding it to Steam…')); return addToSteam(id, true); }
      return;
    }
    S.steamSyncState = undefined;
    toast(tf('{name} is in your Steam library.', { name: S.library[id].name }));
  } catch (e) { fail(e); }
}

// Settings → Keep Steam in Sync. Steam only reads its games when it starts, so the launcher writes
// while Steam is closed (it checks every couple of minutes); Sync Now restarts Steam to do it now.
window.steamSync = steamSync;
async function steamSync(restart) {
  let r;
  try { r = await invoke('steam_sync_now', { restart }); } catch (e) { return fail(e); }
  S.steamSyncState = undefined;
  if (r === 'steam_running') {
    const v = await (window.ask || ask)(t('Restart Steam?'), `<p>${esc(t('Steam only picks up games when it starts. The launcher closes Steam, brings it in line with your Library, and opens Steam again. Or leave it open: the changes go in the next time Steam is closed.'))}</p>`,
      [{ label: t('Later'), v: null }, { label: t('Restart Steam'), v: 'yes', main: true }]);
    if (v === 'yes') { toast(t('Bringing Steam in line…')); return steamSync(true); }
  } else if (r === 'busy') {
    toast(t('Steam is being synced right now. Try again in a moment.'));
  } else if (r === 'in_sync') {
    toast(t('Steam already has all your installed games.'));
  } else if (String(r).startsWith('synced:')) {
    const [, a, d] = String(r).split(':');
    toast(tf('Steam is in sync: {a} added, {d} removed.', { a: Number(a) || 0, d: Number(d) || 0 }));
  }
  if (S.view === 'settings') render(true);
}

// What's waiting to go in or out of Steam, for the setting's line. Looked up again after a sync
// or turning the setting on (false: being looked up).
function steamSyncLine() {
  const st = S.steamSyncState;
  if (st === undefined) { S.steamSyncState = false; invoke('steam_sync_state').then((v) => { S.steamSyncState = v; if (S.view === 'settings' && S.setTab === 'library') setSection('library', false); }).catch(() => {}); }
  if (!st) return t('Every game that\'s installed and set up, with its art.');
  const n = (st.add || 0) + (st.remove || 0);
  if (n) return tn(n, '1 change waits for Steam to close. Sync Now restarts Steam to put it in.', '{n} changes wait for Steam to close. Sync Now restarts Steam to put them in.');
  if (st.collection) return t('The RecompLauncher collection goes in the next time Steam is closed.');
  return tn(st.games || 0, 'Steam has your 1 installed game.', 'Steam has all {n} of your installed games.');
}

function steamSyncGroup(group, row, sw) {
  const on = !!S.settings.steam_sync;
  const main = row(t('Keep Steam in Sync'), t('Every game that\'s installed and set up goes in your Steam library with its art, in a RecompLauncher collection, and leaves it when you uninstall it. Games you added to Steam yourself stay. Turning it off leaves Steam as it is.'), sw('steam_sync', on, t('Keep Steam in Sync')));
  const now = on ? row(t('Sync Now'), steamSyncLine(), `<button type="button" class="btn sm" data-act="steam-sync">${esc(t('Sync Now'))}</button>`) : '';
  return group(t('Steam'), main + now + steamRemoveRow(row));
}

// Settings → Steam → Remove All: shown whenever Steam is found, sync on or off, since turning
// sync off is when a player most wants them gone. Its count comes from steam_sync_state.
function steamRemoveRow(row) {
  if (S.steamSyncState === undefined) steamSyncLine();
  const st = S.steamSyncState || {};
  const n = st.ours || 0;
  const none = S.steamSyncState && !n && !st.launcher;
  const line = none ? t('Steam has no games from RecompLauncher.')
    : n ? tn(n, 'Takes out the 1 game RecompLauncher put in Steam, and its collection. Games you added to Steam yourself stay.', 'Takes out the {n} games RecompLauncher put in Steam, and its collection. Games you added to Steam yourself stay.')
      : t('Takes out the games RecompLauncher put in Steam, and its collection. Games you added to Steam yourself stay.');
  const off = S.settings.steam_sync ? ' ' + t('Keep Steam in Sync turns off too, or they\'d come back.') : '';
  return row(t('Remove from Steam'), line + off, `<button type="button" class="btn sm danger" data-act="steam-remove"${none ? ' disabled' : ''}>${esc(t('Remove All'))}</button>`);
}

// Asks first: on the desktop with a box for the launcher's own entry; in Big Picture, which has no
// boxes in its dialogs, as a third button. null: cancelled, else whether the launcher goes too.
async function askSteamRemove(n, launcherIn) {
  const title = n ? tn(n, 'Remove 1 game from Steam?', 'Remove {n} games from Steam?') : t('Remove RecompLauncher from Steam?');
  const what = t('The games RecompLauncher added leave your Steam library, with their art and the RecompLauncher collection. Your games, saves and play time here aren\'t touched.');
  const notes = [S.settings.steam_sync ? t('Keep Steam in Sync turns off too, or they\'d come back.') : '', t('Games you added to Steam yourself stay.')].filter(Boolean);
  const body = `<p>${esc(what)}</p><ul class="muted">${notes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const go = n ? tn(n, 'Remove 1 Game', 'Remove {n} Games') : t('Remove It');
  const tv = document.body.classList.contains('tv-on');
  if (tv || !n || !launcherIn) {
    // Big Picture's dialog shows only its buttons, so the notes go under them.
    const sub = notes.join(' ');
    const both = n && launcherIn ? [{ label: t('Remove Them and RecompLauncher'), sub, v: 'both', last: true }] : [];
    const v = await (window.ask || ask)(title, body, [{ label: t('Cancel'), v: null, focus: true }, { label: go, sub, v: n ? 'games' : 'both', main: true }, ...both]);
    return v == null ? null : v === 'both';
  }
  return new Promise((res) => {
    let picked = null;
    const box = modal(`<h2>${esc(title)}</h2>${body}<label class="sw-row"><span>${esc(t('Also remove RecompLauncher itself from Steam'))}</span><input type="checkbox" class="sw" role="switch" id="sr-self"></label>
      <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn danger" data-x="yes">${esc(go)}</button></div>`, (x, close) => {
      if (x.dataset.x !== 'yes') return;
      picked = !!($('#sr-self', box) || {}).checked;
      close();
    }, title);
    $('[data-x="no"]', box).focus();
    new MutationObserver((m, o) => { if (!box.isConnected) { o.disconnect(); res(picked); } }).observe(document.body, { childList: true });
  });
}

window.steamRemoveAll = steamRemoveAll;
async function steamRemoveAll(launcher, restart) {
  if (launcher == null) {
    // Big Picture never shows the desktop line, so the count may not be looked up yet.
    const st = S.steamSyncState || (await invoke('steam_sync_state').catch(() => null)) || {};
    if (!st.ours && !st.launcher) return toast(t('Steam has no games from RecompLauncher.'));
    launcher = await askSteamRemove(st.ours || 0, !!st.launcher);
    if (launcher == null) return;
  }
  let r;
  try { r = await invoke('steam_remove_all', { restart: !!restart, launcher }); } catch (e) { return fail(e); }
  if (r === 'steam_running') {
    const v = await (window.ask || ask)(t('Restart Steam?'), `<p>${esc(t('Steam only reads its games when it starts, so the launcher closes Steam, takes them out, and opens Steam again.'))}</p>`,
      [{ label: t('Not now'), v: null }, { label: t('Restart Steam'), v: 'yes', main: true }]);
    if (v === 'yes') { toast(t('Taking them out of Steam…')); return steamRemoveAll(launcher, true); }
    return;
  }
  S.steamSyncState = undefined;
  if (r === 'none') toast(t('Steam has no games from RecompLauncher.'));
  else if (r === 'busy') toast(t('Steam is being synced right now. Try again in a moment.'));
  else if (String(r).startsWith('removed:')) {
    const [, n, self] = String(r).split(':');
    const games = Number(n) || 0;
    // The launcher turned sync off itself, so it doesn't put them back.
    S.settings = Object.assign({}, S.settings, { steam_sync: false });
    if (self === '1') await saveUi({ in_steam: false }, true);
    if (games) toast(tn(games, '1 game removed from Steam.', '{n} games removed from Steam.'));
    else toast(t('RecompLauncher is out of your Steam library.'));
  }
  if (S.view === 'settings') render(true);
}

// ---------- screenshots ----------
async function loadAllShots() {
  try { S.allShots = (await invoke('all_screenshots')) || []; } catch (e) { S.allShots = []; }
  if (S.view === 'shots') render(true);
}
async function setShotsFolder(path, el) {
  if (el) el.disabled = true;
  let r;
  try { r = await invoke('screenshots_set_root', { path }); } catch (e) { if (el) el.disabled = false; return fail(e); }
  if (el) el.disabled = false;
  S.settings.screenshots_dir = r.custom ? r.path : null;
  S.pictures = r.path;
  S.shots = {};
  S.allShots = null;
  // Each game's shader preview is its latest screenshot, read from the old folder.
  Object.keys(S.looks).forEach(forgetLooks);
  // Some files wouldn't move: the new folder is in use anyway, so say where the rest still are.
  if (r.left) toast(r.left === 1 ? tf('1 screenshot couldn\'t be moved. It\'s still in {folder}.', { folder: r.old }) : tf('{n} screenshots couldn\'t be moved. They\'re still in {folder}.', { n: r.left, folder: r.old }), true);
  else toast(!r.custom ? t('Screenshots are saved in the usual folder again.') : r.moved ? tn(r.moved, '1 screenshot moved there. New ones go there too.', '{n} screenshots moved there. New ones go there too.') : t('New screenshots go there from now on.'));
  // Read again wherever the player is: Back from Settings shows the Screenshots page as it was.
  await loadAllShots();
  if (S.view === 'game' && S.arg) await loadShots(S.arg);
  render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
}
async function pickShotsFolder(el) {
  const p = await pickFile({ title: t('Screenshots Folder'), directory: true, defaultPath: S.settings.screenshots_dir || S.pictures || undefined }).catch(fail);
  if (!p) return;
  return setShotsFolder(typeof p === 'string' ? p : p.path, el);
}
window.setShotsFolder = setShotsFolder;
window.pickShotsFolder = pickShotsFolder;
// Settings → While Playing: where in-game screenshots go. S.pictures is the folder the core uses.
function shotsFolderRow() {
  const custom = S.settings.screenshots_dir;
  const where = S.pictures || custom || '';
  const path = where ? `<span class="path">${esc(where)}</span><br>` : '';
  const line = custom ? t('Screenshots you take while playing go here.') : t('Where screenshots you take while playing (F12 or View + RB) are saved.');
  const reset = custom ? `<button type="button" class="btn sm" data-act="shots-root-reset">${esc(t('Use Default'))}</button>` : '';
  return `<div class="set-row"><div class="k"><b>${esc(t('Screenshots Folder'))}</b><span>${path}${esc(line)}</span></div><span class="acts"><button type="button" class="btn sm" data-act="shots-root">${esc(t('Open'))}</button><button type="button" class="btn sm" data-act="shots-root-pick">${esc(t('Change'))}</button>${reset}</span></div>`;
}
const shotList = () => (S.allShots || []).filter((x) => !S.shotsGame || x.id === S.shotsGame);
const when = (ts) => new Date(ts * 1000).toLocaleString(curLocale(), timeOpts({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));

// Achievements: the page itself is in achievements.js (players, and the intro page for everyone signed out).
function pageAchievements() { return window.achPage ? window.achPage() : ''; }

// Coming Soon: every recomp the catalog announces before its first release, newest first. Not only
// this PC's: a game that's coming tells the player what to look forward to, whatever it runs on.
const soonList = () => oneEach(visible().filter((a) => a.soon).sort(byNew));
window.soonList = soonList;
const CAL_CLOCK = '<path d="M11.8 21H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M15 3v4M7 3v4M3 11h16"/><circle cx="18" cy="18" r="4"/><path d="M18 16.5V18l1 1"/>';
function pageSoon() {
  if (!S.cat) return `<div class="loading">${esc(t('Loading…'))}</div>`;
  const list = soonList();
  const req = `<button type="button" class="btn main" data-act="recomp-req">${PLUS}${esc(t('Request a Recomp'))}</button>`;
  // The count sits beside the title, small, where Discover puts its own above the grid.
  const count = list.length ? `<span class="count-line soon-n">${esc(tn(list.length, '1 recomp on the way', '{n} recomps on the way'))}</span>` : '';
  return `<div class="page">${offlineNote()}<div class="head"><div><div class="soon-title"><h1>${esc(t('Coming Soon'))}</h1>${count}</div><p>${esc(t('Recomps on the way. Save one and we\'ll let you know the day it comes out.'))}</p></div>${req}</div>
    ${list.length ? `<div class="grid" data-n="${list.length}">${list.map((a) => tile(a)).join('')}</div>`
      : `<div class="empty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CAL_CLOCK}</svg><h2>${esc(t('Nothing announced right now'))}</h2><p>${esc(t('Know of a recomp the launcher should have? Press Request a Recomp to ask for it.'))}</p></div>`}
  </div>`;
}

// Request a recomp: the player pastes its project's link (GitHub, GitLab, SourceForge, or a
// Forgejo or Gitea server), with a note, and it goes to recomplauncher.com for a look. One the
// catalog already lists just opens.
// The link as typed, with https:// in front when it was left out.
const reqUrl = (typed) => { const s = String(typed || '').replace(/\s+/g, ''); return !s || /^https?:\/\//i.test(s) ? s : 'https://' + s; };
window.reqUrl = reqUrl;
const sameLink = (x, y) => String(x || '').replace(/\/+$/, '').toLowerCase() === String(y || '').replace(/\/+$/, '').toLowerCase();
function listedFor(link) {
  const full = /^[a-z]+:\/\//i.test(link) ? link : 'https://' + link;
  return all().find((a) => a.repo && sameLink(repoHome(a.repo), full)) || null;
}
window.listedFor = listedFor;
function requestModal() {
  const m = modal(`<h2>${esc(t('Request a Recomp'))}</h2><p>${esc(t('Know of a recomp the launcher doesn\'t have? Paste the link to its project page, and it goes to RecompLauncher for a look.'))}</p>
    <input class="field" id="rq-url" type="url" placeholder="https://..." spellcheck="false" autocomplete="off" maxlength="300" aria-label="${esc(t('Request a Recomp'))}">
    <textarea class="field" id="rq-note" rows="3" maxlength="500" placeholder="${esc(t('Anything to add? Which game it is, or why you\'d like it (optional)'))}" aria-label="${esc(t('Note'))}"></textarea>
    <p class="err" id="rq-err" hidden></p>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Send Request'))}</button></div>`, async (x, close) => {
    if (x.dataset.x !== 'yes') return;
    const url = reqUrl($('#rq-url', m).value), note = $('#rq-note', m).value.trim(), err = $('#rq-err', m);
    if (!url) return $('#rq-url', m).focus();
    const known = listedFor(url);
    if (known) { close(); toast(tf('{name} is already in the launcher. Here it is.', { name: known.name })); return go('game', known.id); }
    x.disabled = true; err.hidden = true;
    const was = x.textContent; x.textContent = t('Sending…');
    try {
      await invoke('recomp_request', { url, note: note || null });
      close();
      toast(t('Request sent. Thanks! It\'ll be looked at soon.'));
    } catch (e) {
      err.textContent = t(String(e && e.message ? e.message : e)); err.hidden = false;
      x.disabled = false; x.textContent = was;
    }
  }, t('Request a Recomp'));
  const f = $('#rq-url', m); f.focus();
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('[data-x="yes"]', m).click(); });
}
window.requestModal = requestModal;

// The Screenshots line names the folder the Windows way in every language. Linux and macOS write
// their paths with a forward slash, so the folder reads as it does in their file manager.
const shotsWhere = (line) => (S.os === 'windows' ? line : line.replace('Pictures\\RecompLauncher', 'Pictures/RecompLauncher'));
function pageShots() {
  if (!S.allShots) return `<div class="loading">${esc(t('Loading your screenshots…'))}</div>`;
  const all = S.allShots, list = shotList();
  const games = uniq(all.map((x) => x.id)).map((id) => ({ id, name: (all.find((x) => x.id === id) || {}).game, n: all.filter((x) => x.id === id).length }));
  if (S.shotsGame && !games.some((g) => g.id === S.shotsGame) && S.library[S.shotsGame]) games.push({ id: S.shotsGame, name: S.library[S.shotsGame].name, n: 0 });
  // The folder the core saves to (S.pictures), the player's or the usual one.
  const where = S.pictures ? tf('F12, or View + RB on a controller, while you play. They\'re kept in {folder}.', { folder: S.pictures })
    : shotsWhere(t('F12, or View + RB on a controller, while you play. They\'re kept in Pictures\\RecompLauncher.'));
  return `<div class="page"><div class="head"><div><h1>${esc(t('Screenshots'))}</h1><p>${esc(where)}</p></div>
      <div class="acts"><button type="button" class="btn" data-act="shots-root">${esc(t('Open the folder'))}</button></div></div>
    ${games.length ? `<div class="chips"><button type="button" class="chip${!S.shotsGame ? ' on' : ''}" data-act="shots-game" data-g="">${esc(t('All'))} ${fmtNum(all.length)}</button>${games.map((g) => `<button type="button" class="chip${S.shotsGame === g.id ? ' on' : ''}" data-act="shots-game" data-g="${esc(g.id)}">${esc(g.name)} ${fmtNum(g.n)}</button>`).join('')}</div>` : ''}
    ${list.length ? `<div class="shotgrid">${list.map((x, i) => `<button type="button" class="shot" data-act="shot-open" data-i="${i}" data-path="${esc(x.path)}"><img src="${esc(fileSrc(x.path))}" alt="" loading="lazy"><span><b>${esc(x.game)}</b><small>${esc(when(x.time))}</small></span></button>`).join('')}</div>`
      : `<div class="empty"><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MI.shot}</svg><h2>${esc(t('No screenshots yet'))}</h2><p>${esc(S.os === 'macos' ? t('In-game screenshot capture is not available on Mac yet.') : t('While a game is running, press F12 or View + RB. They show up here, ready to share.'))}</p></div>`}
  </div>`;
}

// A big view of one screenshot, with arrows to the others and Share, Show in folder and Delete.
let viewerClose = null;
function viewShot(i, list = shotList()) {
  if (!list.length) return;
  if (viewerClose) viewerClose();
  document.querySelector('.viewer')?.remove();
  const v = document.createElement('div');
  v.className = 'viewer';
  v.setAttribute('role', 'dialog');
  v.setAttribute('aria-label', t('Screenshot'));
  document.body.append(v);
  const draw = () => {
    const x = list[i];
    v.innerHTML = `<div class="v-top"><span><b>${esc(x.game || '')}</b>${x.time ? ` · ${esc(when(x.time))}` : ''}</span><span class="v-count">${esc(tf('{page} of {pages}', { page: i + 1, pages: list.length }))}</span><button type="button" class="icon-btn" data-v="close" aria-label="${esc(t('Close'))}"><svg width="16" height="16" viewBox="0 0 12 12" aria-hidden="true"><path d="m1.5 1.5 9 9m0-9-9 9" stroke="currentColor" stroke-width="1.6"/></svg></button></div>
      <div class="v-img"><button type="button" class="v-nav" data-v="prev" aria-label="${esc(t('Previous'))}"${i ? '' : ' disabled'}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg></button>
        <img src="${esc(fileSrc(x.path))}" alt="${esc(t('Screenshot'))}">
        <button type="button" class="v-nav" data-v="next" aria-label="${esc(t('Next'))}"${i < list.length - 1 ? '' : ' disabled'}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button></div>
      <div class="v-bar"><button type="button" class="btn main" data-v="share"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m0 0L7.5 7.5M12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>${esc(t('Share'))}</button>
        <button type="button" class="btn" data-v="show">${'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + MI.folder + '</svg>'}${esc(t('Show in folder'))}</button>
        <button type="button" class="btn danger" data-v="delete">${'<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + MI.bin + '</svg>'}${esc(t('Delete'))}</button></div>`;
  };
  const close = () => { v.classList.add('out'); setTimeout(() => v.remove(), 180); document.removeEventListener('keydown', keys, true); if (viewerClose === close) viewerClose = null; };
  viewerClose = close;
  const step = (d) => { const n = i + d; if (n >= 0 && n < list.length) { i = n; draw(); } };
  const keys = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  };
  document.addEventListener('keydown', keys, true);
  v.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) { if (e.target === v || e.target.classList.contains('v-img')) close(); return; }
    const x = list[i];
    switch (b.dataset.v) {
      case 'close': return close();
      case 'prev': return step(-1);
      case 'next': return step(1);
      case 'share': try { await invoke('copy_screenshot', { path: x.path }); toast(t('Copied. Paste it into Discord, X, a message or anywhere.')); } catch (err) { fail(err); } return;
      case 'show': return invoke('show_screenshot', { path: x.path }).catch(fail);
      case 'delete':
        try { await invoke('delete_screenshot', { path: x.path }); } catch (err) { return fail(err); }
        list.splice(i, 1);
        if (S.allShots) S.allShots = S.allShots.filter((s) => s.path !== x.path);
        for (const k of Object.keys(S.shots)) S.shots[k] = (S.shots[k] || []).filter((p) => p !== x.path);
        if (!list.length) { close(); } else { i = Math.min(i, list.length - 1); draw(); }
        render(true);
    }
  });
  window.__closeViewer = close;
  draw();
}

// A newer RecompLauncher: one click downloads it, checks it and runs its installer.
// A new RecompLauncher, announced while the launcher is open: looked for when it opens (an answer
// from the last hour is reused); after that the core looks every six hours or so, and sooner when
// the website pushes a new build ('launcher-update' in more.js). Each new version is announced once.
const LL = { told: '' };
// force: ask the site now (Downloads' Check for Updates). False when the site couldn't be asked.
async function lookForLauncher(atStart, force = false) {
  let v = null;
  try { v = await invoke('launcher_update', { force }); } catch { return false; }
  // A file that turned out wrong isn't offered any more, so the Update pill goes too.
  S.launcherUpd = v && v.version ? v : null;
  if (v && v.version && v.version !== LL.told) {
    LL.told = v.version;
    // When the launcher opens: the update window (unless it was opened for something else). With
    // Update RecompLauncher Automatically on, the window opens already downloading. Only here, at
    // start: a version found later waits for the next start, so the launcher never restarts itself
    // in the middle of something.
    if (atStart && startUpdateDue(v)) setTimeout(() => { if (startUpdateDue(v)) updateStart(v, { auto: selfAuto() }); else updateToast(v); }, 1200);
    else updateToast(v);
  }
  renderSide();
  return true;
}
const selfAuto = () => S.updatesItself && !!(S.settings.ui || {}).self_auto_update;
// What the update window's button does and what happens then: an install that can't put the new
// version in its own place (updates_itself in lib.rs) gets it from the browser.
const updGoLabel = () => (S.updatesItself ? t('Update Now') : t('Download It'));
const updAfter = () => (S.updatesItself ? t('RecompLauncher opens again by itself') : '');
const ARROW_R = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>';

// An update restart returns to the mode that was on screen.
// Android has no desktop view: Big Picture mode with a controller or on a TV (no touch screen),
// else the phone layout (phone.js).
function startsInTV() { return S.os === 'android' ? padHere() || !touchHere() || droidHandheld() || !!S.settings.start_in_tv : !S.desktopArg && !!(S.settings.start_in_tv || S.bigArg); }
// Android: what the launcher runs on (MainActivity tells it, android_device). A phone gets the phone
// layout's own Big Picture mode; a tablet (600 or more across its smaller side) and a handheld with a
// controller built in get the big-screen one, as on a PC, and a handheld starts in it.
const droidHandheld = () => !!(S.droidDev && S.droidDev.pad);
function droidPhone() {
  const style = ((S.settings || {}).ui || {}).bp_style;
  // The player's pick (Settings, Big Picture style): Phone or Full, on any touch screen.
  if (style === 'phone' || style === 'full') return style === 'phone';
  return droidPhoneSized();
}
// The device's own answer, whatever the player picked: a phone-sized screen with no controller built in.
function droidPhoneSized() {
  const d = S.droidDev || {};
  if (d.pad) return false;
  return (Number(d.sw) || Math.min(screen.width, screen.height)) < 600;
}
// A controller the page already knows about (Android tells it once a button is pressed).
function padHere() { return typeof navigator !== 'undefined' && !!navigator.getGamepads && [...navigator.getGamepads()].some(Boolean); }
// A touch screen: a phone or a tablet, not a TV box.
function touchHere() { return typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0; }

// The update window at start: not during first-time setup, in Big Picture, with a game running or a
// window already open (a game link, a Set Up), nor when a shortcut started the launcher with no
// window (an update would close it before the game starts). And not for a version the player put off
// with Later, unless that version is required or updates go in by themselves.
function startUpdateDue(v) {
  if (!v || !v.version || !S.settings.setup_done) return false;
  if (S.noWindow) return false;
  if (document.body.classList.contains('tv-on') || startsInTV()) return false;
  if ((S.running && S.running.size) || $('.scrim') || $('.upd-start')) return false;
  return !!v.required || selfAuto() || (S.settings.ui || {}).upd_later !== v.version;
}
// The lines of release notes: each bullet's bold part, and whether its credit says Added, Improved
// or Fixed. The update window counts them and the card after an update shows the first few; the
// notes stay as they're written, nothing extra is needed for either.
function noteItems(src) {
  const out = [];
  for (const line of String(src || '').split(/\r?\n/)) {
    const m = /^\s*[-*]\s+(.*)$/.exec(line);
    if (!m) continue;
    const bold = /^\*\*(.+?)\*\*/.exec(m[1]);
    const verb = (/—\s*(Added|Improved|Fixed)\b/.exec(m[1]) || [])[1] || '';
    out.push({ title: bold ? bold[1].trim().replace(/[.,:;]$/, '') : '', verb });
  }
  return out;
}
// A newer RecompLauncher: a window over the app with its notes, the version it goes from and to,
// and one bar at the bottom with Update Now. Update Now stays where it is and fills up as the
// download goes (self-update events, in more.js), so it's clear something started. Clicking
// outside does nothing; Escape is Later. A required version has no Later. `auto`: it opens
// already downloading (Update RecompLauncher Automatically).
function updateStart(v, opts = {}) {
  if ($('.upd-start')) return;
  const el = document.createElement('div');
  el.className = 'upd-start';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'upd-start-h');
  const items = noteItems(v.notes);
  const fixes = items.filter((x) => x.verb === 'Fixed').length;
  const counts = items.length ? [tn(items.length, '1 change', '{n} changes')].concat(fixes ? [tn(fixes, '1 fix', '{n} fixes')] : []).join(' · ') : '';
  const jump = `<span class="uw-jump"><span class="from">${esc(verName(S.version))}</span>${ARROW_R}<span class="to">${esc(verName(v.version))}</span>${counts ? `<span class="uw-counts">${esc(counts)}</span>` : ''}</span>`;
  const lead = v.required ? `<p class="uw-lead">${esc(tf('You have {version}, which is too old to keep up with the recomps. Update to keep playing. It only takes a moment.', { version: verName(S.version) }))}</p>` : '';
  const notes = v.notes ? `<div class="md">${md(v.notes, true)}</div>` : `<p class="muted">${esc(t('The notes for this version are on recomplauncher.com.'))}</p>`;
  const sub = [fmtB(v.size), updAfter()].filter(Boolean).join(' · ');
  const auto = !S.updatesItself ? '' : `<button type="button" class="uw-auto" role="switch" data-x="auto" aria-checked="${selfAuto()}"><span class="switch"></span>${esc(t('Update automatically from now on'))}</button>`;
  const later = v.required ? '' : `<button type="button" class="btn link" data-x="later">${esc(t('Later'))}</button>`;
  el.innerHTML = `<div class="upd-win"><div class="uw-ban"><img class="uw-art" src="img/mark.svg" alt=""><div class="uw-t">${jump}<h2 id="upd-start-h">${esc(tf('RecompLauncher {version} is ready', { version: verName(v.version) }))}</h2></div></div>
    <div class="uw-body">${lead}${notes}</div>
    <div class="uw-bar"><div class="k"><b data-t>${esc(tf('Update to {version}', { version: verName(v.version) }))}</b><span data-s>${esc(sub)}</span>${auto}</div>
      ${later}<button type="button" class="btn main uw-go" data-x="now">${DOWN}<span data-l>${esc(updGoLabel())}</span></button></div></div>`;
  document.body.appendChild(el);
  const close = () => { el.remove(); document.removeEventListener('keydown', key, true); };
  const putOff = () => { close(); saveUi({ upd_later: v.version }); };
  const busy = () => el.classList.contains('busy');
  const key = (e) => { if (e.key === 'Escape' && !v.required && !busy()) { e.preventDefault(); e.stopPropagation(); putOff(); } };
  document.addEventListener('keydown', key, true);
  const go = () => updWinGo(el, v, close);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-x]');
    if (!b || busy()) return;
    if (b.dataset.x === 'later') return putOff();
    if (b.dataset.x === 'now') return go();
    if (b.dataset.x === 'auto') {
      const on = !selfAuto();
      b.setAttribute('aria-checked', String(on));
      saveUi({ self_auto_update: on }, true);
    }
  });
  if (opts.auto) return go();
  setTimeout(() => { const b = $('[data-x="now"]', el); if (b) b.focus(); }, 50);
}
// Update Now: the window shows the download, and closes when the browser took it instead.
async function updWinGo(el, v, close) {
  updWinStart(el, v);
  if (await selfUpdate(el)) close();
}
// Update Now pressed: the bar says it's downloading and the button becomes the progress bar.
function updWinStart(el, v) {
  el.classList.add('busy');
  el.dataset.version = v.version;
  const ttl = $('[data-t]', el), lbl = $('[data-l]', el);
  if (ttl) ttl.textContent = tf('Downloading {version}', { version: verName(v.version) });
  if (lbl) lbl.textContent = '0%';
}
// The download's progress (self-update events). The amount sits in a spot as wide as it is when
// done, with digits of one width, so the words after it don't move while it counts.
function updWinProgress(el, p) {
  const btn = $('.uw-go', el), lbl = $('[data-l]', el), sub = $('[data-s]', el), ttl = $('[data-t]', el);
  if (!btn || !lbl || !sub) return;
  if (p.installing) {
    btn.style.setProperty('--f', 1);
    lbl.textContent = t('Installing…');
    if (ttl) ttl.textContent = tf('Installing {version}', { version: verName(el.dataset.version) });
    sub.textContent = t('Installing. RecompLauncher opens again in a moment.');
    return;
  }
  const pct = p.total ? Math.floor((p.done / p.total) * 100) : 0;
  btn.style.setProperty('--f', pct / 100);
  lbl.textContent = `${pct}%`;
  if (!p.total) return;
  if (!el.dataset.amountW) {
    sub.innerHTML = `<span class="uw-num">${esc(tf('{done} of {total}', { done: fmtB(p.total), total: fmtB(p.total) }))}</span>`;
    el.dataset.amountW = String(Math.ceil(sub.firstChild.getBoundingClientRect().width));
  }
  const amount = tf('{done} of {total}', { done: fmtB(p.done), total: fmtB(p.total) });
  sub.innerHTML = `<span class="uw-num" style="min-width:${el.dataset.amountW}px">${esc(amount)}</span> · ${esc(t('RecompLauncher opens again by itself'))}`;
}
// The download didn't go (the error says why): Update Now is a button again, and Later is back.
function updWinReset(el) {
  el.classList.remove('busy');
  delete el.dataset.amountW;
  const btn = $('.uw-go', el), lbl = $('[data-l]', el), ttl = $('[data-t]', el), sub = $('[data-s]', el);
  if (btn) btn.style.removeProperty('--f');
  if (lbl) lbl.textContent = updGoLabel();
  if (ttl) ttl.textContent = tf('Update to {version}', { version: verName(el.dataset.version) });
  if (sub) sub.textContent = updAfter();
}

// A version too old to keep up (older than the list's "min"): a window, once each time the
// launcher opens, instead of a toast that goes away.
let requiredShown = false;
// Several betas behind (or a whole version): worth a window, not just a toast. Fixes from the
// betas in between are what most crash reports from old versions turn out to need.
function farBehind(cur, next) {
  const p = (x) => { const m = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?/.exec(String(x || '')); return m ? [+m[1], +m[2], +m[3], m[4] == null ? Infinity : +m[4]] : null; };
  const a = p(cur), b = p(next);
  if (!a || !b) return false;
  if (a[0] !== b[0] || a[1] !== b[1]) return true;
  return a[3] !== Infinity && b[3] !== Infinity && b[3] - a[3] >= 2;
}
function updateToast(v) {
  if (v && (v.required || farBehind(S.version, v.version)) && !requiredShown) {
    requiredShown = true;
    // On the desktop it's the update window; Big Picture keeps its own small window.
    if (!document.body.classList.contains('tv-on')) return updateStart(v);
    modal(`<h2>${esc(t('Time to Update'))}</h2><p>${esc(v.required ? tf('This version of RecompLauncher is too old to keep up with the recomps. Update to {version} to keep playing. It only takes a moment.', { version: verName(v.version) }) : tf('You\'re a few updates behind. {version} has fixes for crashes and setup problems people ran into on this one. It only takes a moment.', { version: verName(v.version) }))}</p>
      <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Not now'))}</button><button type="button" class="btn main" data-x="yes">${esc(S.updatesItself ? t('Update now') : t('Download It'))}</button></div>`, (x, close) => { close(); if (x.dataset.x === 'yes') selfUpdate(); }, t('Time to Update'));
  }
  // Otherwise no toast: the start window and the Update pill in the title bar already announce it.
}

function resetModal(what) {
  const setup = what === 'setup';
  modal(`<h2>${esc(setup ? t('Run first-time setup again?') : t('Reset settings?'))}</h2>
    <p>${esc(setup ? t('The launcher restarts in first-time setup. Your games, saves and settings stay as they are.') : t('Every setting goes back to how it started. Your games, saves, library folders and pinned games stay.'))}</p>
    <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(setup ? t('Run it again') : t('Reset settings'))}</button></div>`, async (x, close) => {
    if (x.dataset.x !== 'yes') return;
    close();
    try {
      S.settings = await invoke('reset_settings', { what });
      if (setup) return location.reload();
      await renewSupport();
      toast(t('Settings are back to how they started.'));
      render(true);
    } catch (e) { fail(e); }
  }, setup ? t('First-time setup') : t('Reset settings'));
}

function aboutModal() {
  modal(`<div class="about"><img src="img/mark.svg" alt="" width="72" height="72"><h2 class="sr">RecompLauncher</h2><img class="about-wm" src="img/wordmark.svg" alt="" height="26">
    <p class="muted">${esc(tf('Version {v}', { v: verName(S.version) }))} · ${OS_NAME[S.os]} ${esc(S.arch)}</p>
    <p>${esc(t('Recompiled and decompiled PC games: find, install, update and play them, straight from each developer\'s own GitHub.'))}</p>
    <p class="muted" style="font-size:14px">${esc(t('RecompLauncher has no game files and never downloads any. Every recomp runs with your own copy of the game. RecompLauncher is free software under the GPL-3.0; each recomp has its own license, set by its developer.'))}</p>
    <div class="about-thanks" hidden></div>
    ${discordUrl() ? `<div class="acts grid2"><button type="button" class="btn" data-x="site">recomplauncher.com</button><button type="button" class="btn dc-btn" data-x="discord" aria-label="Discord" title="Discord">${DISCORD}</button>
      <button type="button" class="btn" data-x="me">${esc(t('Made by Ripalda'))}</button><button type="button" class="btn" data-x="update">${esc(t('Check for updates'))}</button>
      <button type="button" class="btn span2" data-x="support">${HEART}${esc(t('Support Us'))}</button><button type="button" class="btn main span2" data-x="no">${esc(t('Close'))}</button></div>` : `<div class="acts grid2"><button type="button" class="btn" data-x="site">recomplauncher.com</button><button type="button" class="btn" data-x="me">${esc(t('Made by Ripalda'))}</button>
      <button type="button" class="btn span2" data-x="support">${HEART}${esc(t('Support Us'))}</button><button type="button" class="btn" data-x="update">${esc(t('Check for updates'))}</button><button type="button" class="btn main" data-x="no">${esc(t('Close'))}</button></div>`}</div>`, async (x, close) => {
    if (x.dataset.x === 'discord') invoke('open_url', { url: discordUrl() }).catch(fail);
    if (x.dataset.x === 'site') invoke('open_url', { url: 'https://recomplauncher.com' }).catch(fail);
    if (x.dataset.x === 'me') invoke('open_url', { url: 'https://www.elripalda.com' }).catch(fail);
    if (x.dataset.x === 'support') { close(); go('support'); }
    if (x.dataset.x === 'update') checkLauncher(x);
  }, t('About RecompLauncher'));
  // Ultra supporters from the website's Thank You wall; the box stays hidden while there are none.
  invoke('supporters').then((wall) => {
    const box = document.querySelector('.about-thanks'), ultra = wall.tiers.ultra || [];
    if (!box || !ultra.length) return;
    box.innerHTML = `<h3>${esc(t('Thank You, Ultra Supporters'))}</h3><p>${ultra.map((p) => `<span>${esc(p.name)}</span>`).join('')}</p>`;
    box.hidden = false;
  }).catch(() => {});
}

async function loadPads() {
  let p;
  try { p = await invoke('controllers'); } catch (e) { p = []; }
  const same = JSON.stringify(p) === JSON.stringify(S.pads || []);
  S.pads = p;
  // Only Controllers shows them, and only when one comes or goes.
  if (!same && S.view === 'settings' && S.setTab === 'pads' && !document.querySelector('.scrim, .menu')) setSection('pads', false);
}
setInterval(() => { if (S.view === 'settings' && S.setTab === 'pads' && !document.hidden && !S.away) loadPads(); }, 4000);

async function loadShots(id) {
  try { S.shots[id] = await invoke('screenshots', { id }); } catch (e) { S.shots[id] = []; }
  if (S.view === 'game' && S.arg === id) refreshGame();
}

async function scanRoms() {
  if (!(S.settings.rom_dirs || []).length) { S.roms = []; S.owned = {}; await addOwned(); render(true); return; }
  toast(t('Looking through your folders…'));
  try { S.roms = await invoke('scan_roms'); await loadOwned(); const added = await addOwned(); toast(tn(S.roms.length, 'Found 1 game file.', 'Found {n} game files.') + ' ' + (added ? tn(added, '1 recomp went into your Library.', '{n} recomps went into your Library.') : tf('{n} have recomps.', { n: ownedGames().length }))); } catch (e) { fail(e); }
  render(true);
}
// Recomps for games the scan found go into the Library (not installed yet), ready for Easy Setup.
// The ones it put there leave again once their game isn't found any more (its folder was taken
// out of the list, or the files are gone), unless they've been installed since.
// The game folders Dolphin, RPCS3, PCSX2, RetroArch, Cemu and Ryujinx already list: added in one
// go (the player sees which), and looked through like any other game folder.
async function emuFolders(quiet) {
  let found = [];
  try { found = (await invoke('emulator_folders')) || []; } catch (e) { found = []; }
  if (!found.length) {
    // The Flatpak can't read the emulators' settings: their folders are added by hand.
    if (!quiet) toast(S.flatpak ? t('The Flatpak can\'t read your emulators\' settings. Add their game folders with Add a folder.') : t('No emulator game folders found on this PC beyond the ones already added.'));
    return false;
  }
  const v = await ask(t('Add Your Emulators\' Game Folders?'), `<p>${esc(t('These folders are where your emulators keep games. The launcher only reads them.'))}</p><ul class="lacks">${found.map((f) => `<li><b>${esc(f.emu)}</b> · <span class="path">${esc(f.path)}</span></li>`).join('')}</ul>`,
    [{ label: t('Not Now'), icon: 'chevL', v: null }, { label: tn(found.length, 'Add 1 Folder', 'Add {n} Folders'), icon: 'plus', v: 'add', main: true }]);
  if (v !== 'add') return false;
  await saveSettings({ rom_dirs: uniq([...(S.settings.rom_dirs || []), ...found.map((f) => f.path)]) });
  await scanRoms();
  return true;
}
async function addOwned() {
  const s = Object.assign({}, saved()), now = Math.floor(Date.now() / 1000);
  const ui = S.settings.ui || {};
  const mine = new Set(ui.found_saved || []);
  // Ones the player took out of the Library (or uninstalled) stay out.
  const skip = new Set(ui.found_skip || []);
  const titleOf = (id) => (byId(id) || {}).title || '';
  // A game with one of its versions installed: the others a look put in go again.
  const installedTitles = new Set(Object.keys(S.library).map(titleOf).filter(Boolean));
  // Only from a look that worked (offline, nothing is known either way).
  const known = S.ownedOk !== false || !(S.settings.rom_dirs || []).length;
  // Add Found Games to the Library off: what a look finds only shows on Home, and the ones it put
  // in before go again (installed ones stay).
  const off = !!ui.found_lib_off;
  const gone = [...mine].filter((id) => off || (known && !(S.owned || {})[id]) || S.library[id] || skip.has(id) || (installedTitles.has(titleOf(id)) && !S.library[id]));
  for (const id of gone) { mine.delete(id); if (!S.library[id]) delete s[id]; }
  // One version of each game, and none of a game the player already has a version of (installed
  // or in the Library): the recommended version when it's among those found.
  const have = new Set([...Object.keys(S.library), ...Object.keys(s)].map(titleOf).filter(Boolean));
  const rank = (id) => { const g = index().titles.get(titleOf(id)); return g ? (g.pick === id ? -1 : g.every.findIndex((a) => a.id === id)) : 0; };
  const found = off ? [] : Object.keys(S.owned || {}).filter((id) => !S.library[id] && !s[id] && !skip.has(id) && byId(id) && !byId(id).soon && forOS(byId(id))).sort((x, y) => rank(x) - rank(y));
  const add = [];
  for (const id of found) {
    const ti = titleOf(id);
    if (ti && have.has(ti)) continue;
    if (ti) have.add(ti);
    add.push(id);
  }
  for (const id of add) { s[id] = now; mine.add(id); }
  if (add.length || gone.length) await saveUi({ saved: s, found_saved: [...mine] }, true);
  return add.length;
}
window.addOwned = addOwned;
// Taken out of the Library by the player (removed, or uninstalled): a look at their games doesn't
// put it back.
async function keepOut(id) {
  // The core just took the game off its own lists in these settings (its skip mark for automatic
  // mod updates among them): the copy held here is older, and saving it would put those back.
  await refreshState();
  const ui = S.settings.ui || {};
  const skip = new Set(ui.found_skip || []);
  // One only a scan put in goes now, not at the next scan, as the Uninstall window said.
  const found = foundOnly(id);
  if (skip.has(id) && !found) return;
  skip.add(id);
  const patch = { found_skip: [...skip] };
  if (found) {
    const s = Object.assign({}, saved());
    delete s[id];
    patch.saved = s;
    patch.found_saved = (ui.found_saved || []).filter((x) => x !== id);
  }
  await saveUi(patch, true);
}
window.keepOut = keepOut;

// The installed copy each answer is read from: an update, another version or build, a move, its
// drive gone or back and an uninstall all change it, whichever way the change arrived. The build is
// in it by its system too (the Windows one through Proton): a setup file can be for that one alone.
function copyKeys() {
  const missing = S.missing || new Set();
  const own = Object.values(S.library || {}).filter((g) => g && !g._sub);
  return Object.fromEntries(own.map((g) => [g.id, `${g.path}@${g.tag}@${g.updated_at || 0}@${missing.has(g.id)}@${g.proton ? 'windows' : ''}`]));
}
// The games of recomps that carry several are asked again when this changes: what's installed, and
// which build of it (the file that lists them can be one build's alone).
function gameSetKey() {
  return Object.values(S.library).map((g) => `${g.id}@${g.tag}@${g.asset || ''}@${g.proton ? 'windows' : ''}`).sort().join('|');
}
// Launcher Support for every game (game_support), the core's one answer the window shows: whose
// setup it is, what it sets up, and whether Install sets the copy up (S.easyAll). Every read after
// the first comes with a newer list or the Proton switch: the player's copies are matched again
// then, as they're matched by the same files, which can change without changing this answer (the
// disc IDs a file takes).
async function loadEasy(quiet) {
  const n = askSupport();
  S.supAskedAll = n;
  const at = copyKeys();
  S.supProton = !!S.settings.proton;
  let found = null;
  try { found = (await invoke('game_support')) || {}; } catch (e) { /* nothing known */ }
  // A newer read of every game is under way: its answer is the one that counts.
  if (S.supAskedAll !== n) return;
  const again = !!S.supAt;
  if (found) {
    const ids = Object.keys(Object.assign({}, S.sup, S.supAt, found, at));
    keepSupport(ids.filter((id) => (S.supAsked[id] || 0) < n), found, at);
  } else {
    // Not known isn't "nothing sets it up": with no copy marked as read, the next look asks for
    // each installed game on its own.
    S.supAt = {};
    keepSupport([], {}, at);
  }
  if (again) renewOwned();
  // A copy that changed while this was read.
  await renewSupport();
  if (!quiet) render(true);
}
// The same answers again, only for the games whose installed copy isn't the one theirs was read
// from (one uninstalled goes back to the catalog's). Every refreshState comes through here, and
// with nothing changed the core isn't asked. Before the first loadEasy there's nothing to renew.
// The Proton switch changes the build the games not installed would get, so it asks for every game.
async function renewSupport() {
  if (!S.supAt) return;
  if (S.supProton !== !!S.settings.proton) {
    // The build a game not installed would get changed, and with it the file its copy is matched by.
    await loadEasy(true);
    return;
  }
  const at = copyKeys();
  const changed = Object.keys(Object.assign({}, S.supAt, at)).filter((id) => S.supAt[id] !== at[id]);
  if (!changed.length) return;
  const n = askSupport(changed);
  let found;
  try { found = (await invoke('game_support', { ids: changed })) || {}; } catch (e) { return; /* asked again on the next look */ }
  // One that changed again meanwhile is left for the read that change asks for, and one a newer
  // read asked for is that read's to answer (Check Again reads the same copy again).
  const now = copyKeys();
  const newest = (id) => S.supAsked[id] === n && (S.supAskedAll || 0) < n;
  const was = S.easyAll;
  keepSupport(changed.filter((id) => now[id] === at[id] && newest(id)), found, at);
  // The player's copies are matched by the setup file, which can change with the build even when
  // both builds have Easy Setup.
  if (changed.some((id) => was.has(id) || S.easyAll.has(id))) renewOwned();
}
// Numbers each support read, and marks it as the newest for these games: an older answer that
// comes back later doesn't undo a newer one.
let SUPPORT_READS = 0;
function askSupport(ids) {
  SUPPORT_READS += 1;
  S.supAsked = S.supAsked || {};
  for (const id of ids || []) S.supAsked[id] = SUPPORT_READS;
  return SUPPORT_READS;
}
// Keeps the answers for these games and the copy each came from. Easy Setup's status (S.setup) was
// read from that copy too, so it goes with the old answer.
function keepSupport(ids, found, at) {
  const sup = S.sup || {}, was = S.supAt || {};
  const easy = (x) => !!(x && x.easy);
  const stale = new Set(ids.filter((id) => was[id] !== at[id] || easy(sup[id]) !== easy(found[id])));
  for (const id of Object.keys(S.setup)) if (stale.has(parentId(id))) forgetSetup(id);
  S.supV = (S.supV || 0) + 1;
  S.sup = Object.assign({}, sup);
  S.supAt = Object.assign({}, was);
  for (const id of ids) {
    if (found[id]) S.sup[id] = found[id]; else delete S.sup[id];
    if (at[id]) S.supAt[id] = at[id]; else delete S.supAt[id];
  }
  S.easyAll = new Set(Object.keys(S.sup).filter((id) => S.sup[id] && S.sup[id].easy));
  applyEasySkip();
}
// The player's copies looked through again: they're matched by the same setup files. It can take a
// while, so nothing waits for it.
function renewOwned() {
  loadOwned().then(() => { render(true); if (window.tvRefresh) window.tvRefresh(); });
}
async function loadOwned() {
  try { S.owned = await invoke('rom_matches'); S.ownedOk = true; } catch (e) { S.owned = {}; S.ownedOk = false; }
  S.copyFiles = {};
  S.owned = ownedHere(S.owned);
}
// When the launcher says "games" it means games, not recomps: the versions of one game (one
// catalog title) count once, however many recomps there are of it.
function gameCount(apps) {
  return new Set(apps.filter(Boolean).map((a) => (a.title ? 't:' + a.title : a.id))).size;
}
// The player's games that have recomps, one recomp standing for each. Every recomp of a game
// matches the same file, and usually shares its title, so either one joins it to a game already
// listed.
function ownedGames() {
  const seen = new Set();
  const out = [];
  for (const id of Object.keys(S.owned || {})) {
    const a = byId(id) || { id, name: id };
    const keys = [S.owned[id].path, a.title && 't:' + a.title].filter(Boolean);
    const dup = keys.some((k) => seen.has(k));
    // Kept even for a duplicate, so a third recomp linked only through this one still joins.
    keys.forEach((k) => seen.add(k));
    if (!dup) out.push(a);
  }
  return out;
}
// Whether a file sits inside a folder. A bare prefix match would count D:\Dumps2\a.iso under D:\Dumps.
function inFolder(file, dir) {
  const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const folder = norm(dir);
  return norm(file).startsWith(folder + '/');
}
// Files are not games: a folder holds updates, DLC and extra discs too, and the Library keeps one
// entry per game. Both numbers are shown so the folder count doesn't read as a game count.
function folderCounts(dir) {
  const files = S.roms.filter((r) => inFolder(r.path, dir)).length;
  // Files, not recomps: one file with six recomps is still one file with recomps.
  const matched = Object.values(S.owned || {}).filter((o) => inFolder(o.path, dir)).map((o) => o.path);
  const recomps = new Set(matched).size;
  return tf('Files found: {files} · With recomps: {recomps}', { files, recomps });
}
// Only recomps this PC can play count as found (a Windows-only one on Linux without Proton doesn't).
function ownedHere(o) {
  o = Object.assign({}, o || {});
  const ui = (S.settings || {}).ui || {}, drop = ui.found_drop || {};
  // Files the player said aren't theirs don't count as found.
  for (const [id, list] of Object.entries(drop)) if (o[id] && (list || []).includes(o[id].path)) delete o[id];
  // The copy the player chose instead, when the one found wasn't right (another console's, say),
  // or when none was found.
  for (const [id, path] of Object.entries(ui.found_fix || {})) {
    if (!path || (drop[id] || []).includes(path)) continue;
    o[id] = Object.assign({ system: '', title: '', size: 0 }, o[id] || {}, { path, region: o[id] && o[id].path === path ? o[id].region : '' });
  }
  if (!S.cat || !S.cat.apps.length) return o;
  return Object.fromEntries(Object.entries(o).filter(([id]) => { const a = byId(id); return !a || forOS(a); }));
}
// A long folder, shortened in the middle: C:\Games\…\Switch\Zelda.
const midShort = (p, n = 46) => { p = String(p || ''); if (p.length <= n) return p; const h = Math.floor((n - 1) / 2); return p.slice(0, h) + '…' + p.slice(p.length - (n - 1 - h)); };
// Everything found for a game, grouped: the game (each disc), its update, extra content. Each one
// can be dropped on its own, or another picked by hand.
async function copiesModal(id) {
  const a = byId(id) || { id, name: id };
  const draw = () => {
    const c = (S.copyFiles || {})[id] || { files: [], missing_discs: [] };
    const groups = [['game', t('Game')], ['update', t('Update')], ['dlc', t('DLC')]];
    const row = (f) => `<div class="mh-row copy-row"><div class="mh-k"><b>${f.disc ? `<span class="tag">${esc(tf('Disc {n}', { n: f.disc }))}</span> ` : ''}${esc(f.name)}</b>
      <span class="path" title="${esc(f.path)}">${esc([midShort(f.folder), f.size ? fmtB(f.size) : '', f.region].filter(Boolean).join(' · '))}</span></div>
      <span class="copy-tags">${f.verified ? `<span class="tag ok">${esc(t('Verified'))}</span>` : ''}${f.picked ? `<span class="tag">${esc(t('In Use'))}</span>` : ''}</span>
      <button type="button" class="btn sm" data-x="drop" data-path="${esc(f.path)}">${esc(t('Not This One'))}</button></div>`;
    const body = groups.map(([k, name]) => { const list = c.files.filter((f) => f.kind === k); return list.length ? `<h4 class="copy-h">${esc(name)}</h4>${list.map(row).join('')}` : ''; }).join('');
    const gap = c.missing_discs.length ? `<p class="warn-line">${esc(tn(c.missing_discs.length, 'Disc {list} is missing.', 'Discs {list} are missing.').replace('{list}', c.missing_discs.join(', ')))}</p>` : '';
    return `<h2>${esc(t('Your Copy of the Game'))}</h2><p class="muted">${esc(tf('What the launcher found for {name} in your game folders.', { name: a.name }))}</p>
      ${gap}<div class="mh copy-list">${body || `<p class="muted">${esc(t('Not found'))}</p>`}</div>
      <div class="acts grid2"><button type="button" class="btn" data-x="another">${esc(t('Choose Another…'))}</button><button type="button" class="btn main" data-x="no">${esc(t('Close'))}</button></div>`;
  };
  await loadCopies(id);
  const scrim = modal(draw(), async (x, close) => {
    const box = $('.modal', scrim);
    if (x.dataset.x === 'drop') {
      const path = x.dataset.path;
      const ui = S.settings.ui || {};
      const drop = Object.assign({}, ui.found_drop || {});
      drop[id] = uniq([...(drop[id] || []), path]);
      const fix = Object.assign({}, ui.found_fix || {});
      // The one in use goes: the next disc or game file found takes its place.
      const own = S.owned[id];
      if (own && own.path === path) {
        const next = (((S.copyFiles || {})[id] || {}).files || []).find((f) => f.kind === 'game' && f.path !== path && !drop[id].includes(f.path));
        if (next) fix[id] = next.path; else delete fix[id];
      }
      await saveUi({ found_drop: drop, found_fix: fix }, true);
      await loadOwned();
      await loadCopies(id);
      box.innerHTML = draw();
      render(true);
      return toast(tf('{file} isn\'t used for this game anymore.', { file: baseName(path) }));
    }
    if (x.dataset.x === 'another') {
      const p = await pickFile(copyPickOpts(id)).catch(fail);
      const path = p && (typeof p === 'string' ? p : p.path);
      if (!path) return;
      const ui = S.settings.ui || {};
      const drop = Object.assign({}, ui.found_drop || {});
      if (drop[id]) drop[id] = drop[id].filter((d) => d !== path);
      await saveUi({ found_fix: Object.assign({}, ui.found_fix || {}, { [id]: path }), found_drop: drop }, true);
      await loadOwned();
      await loadCopies(id);
      box.innerHTML = draw();
      render(true);
      toast(tf('It uses {file} from now on.', { file: baseName(path) }));
    }
  }, t('Your Copy of the Game'));
}

// What a program's exit code means, when it's one of the usual Windows ones. On Linux and the Mac a
// crash ends the game with a signal, told as 128 and its number: 139 for memory it shouldn't touch
// (and a bus error), 134 when it aborts. Those get the words of Windows' codes for the same. Others
// stay a number: 137 can be low memory or the player's own Force Quit, and .NET ends with some too.
function codeMeaning(code, secs, english = false) {
  const c = Number(code);
  if (!Number.isFinite(c) || c === 0) return '';
  const signals = { 134: 0xC0000409, 139: 0xC0000005, [S.os === 'macos' ? 138 : 135]: 0xC0000005 };
  const u = (S.os !== 'windows' && signals[c]) || (c < 0 ? c + 4294967296 : c);
  // A processor missing an instruction fails as the game starts. Later, the code is the game
  // stopping itself on purpose (Azahar after losing its Vulkan device, say), so it says nothing.
  if (u === 0xC000001D && secs >= 10) return '';
  const M = {
    0xC0000005: N_('it read or wrote memory it shouldn\'t (access violation)'),
    0xC0000409: N_('it stopped itself after a serious error'),
    0xC000041D: N_('it stopped itself after a serious error'),
    0xE06D7363: N_('it stopped itself after a serious error'),
    0xC0000374: N_('its memory got corrupted (heap corruption)'),
    0xC00000FD: N_('it ran out of stack space'),
    0xC000001D: N_('your processor doesn\'t have an instruction it needs'),
    0xC0000135: N_('a DLL it needs is missing'),
    0xC0000006: N_('Windows couldn\'t read it from its drive'),
    0xC0000139: N_('a DLL it needs is too old'),
    0xC000007B: N_('a DLL it needs is the wrong kind (32-bit vs 64-bit)'),
    0xC0000142: N_('a DLL it needs failed to start'),
    0xC0000022: N_('Windows denied it access'),
    0xC0E90002: N_('Windows blocked it (Smart App Control)'),
    0xE0434352: N_('a .NET error it didn\'t handle'),
    0x80000003: N_('it hit a debug breakpoint'),
    0x8007000E: N_('it ran out of memory'),
    0xC0000017: N_('it ran out of memory'),
    0x80131506: N_('.NET itself failed'),
    0x80008083: N_('the .NET version it needs isn\'t installed'),
    0x80008096: N_('the .NET version it needs isn\'t installed'),
    0xCFFFFFFF: N_('it stopped responding and Windows closed it'),
    0x40000015: N_('it shut itself down after a fatal error'),
    9009: N_('a command it runs isn\'t installed'),
  };
  return M[u] ? (english ? M[u] : t(M[u])) : '';
}
// Buttons in two even columns: an odd one out (the main one) goes on top across both.
function evenActs(btns) {
  btns = btns.filter(Boolean);
  if (btns.length % 2) { let i = btns.findIndex((x) => /class="btn main"/.test(x)); if (i < 0) i = 0; const [m] = btns.splice(i, 1); btns.unshift(m.replace('class="btn', 'class="span2 btn')); }
  return btns.join('');
}
// A new issue on RecompLauncher's GitHub for a crash, filled in: the versions, the PC, the game and
// the end of its log. Home folders become "~" and the excerpt loses lines from the top until the
// address fits in 8 KB, which is about what GitHub and browsers take. This PC's home folder comes
// from Rust in every form a log shows it (c.home: /var/home/me on Bazzite and Silverblue, Z:\home\me
// in Wine, \\?\C:\Users\Me on Windows) and goes wherever it is, file:// and -I included, and so does
// the user name. A path from another PC, guessed from its shape, has its whole start up to its home
// folder become "~". Web addresses stay as they are.
const ghCrashUrl = (c) => {
  const me = c.home || {};
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Either slash, and a Windows path in any case.
  const forms = (me.forms || []).filter((f) => f && f.length > 1).map((f) => new RegExp(`${f.split(/[\\/]/).map(esc).join('[\\\\/]')}(?![\\w.-])`, /^([A-Za-z]:|\\)/.test(f) ? 'gi' : 'g'));
  // A short name or a common word would change ordinary words in the log.
  const common = ['user', 'users', 'admin', 'administrator', 'deck', 'steam', 'steamuser', 'home', 'root', 'guest', 'public', 'default'];
  const names = (me.names || []).filter((n) => n && n.length >= 3 && !common.includes(n.toLowerCase())).map((n) => new RegExp(`(?<![\\p{L}\\p{N}_])${esc(n)}(?![\\p{L}\\p{N}_])`, 'giu'));
  const media = /([\\/]run[\\/]media[\\/])[^\\/\s"'~]+(?=[\\/])/gi;
  const other = /(^|[^\w.\/\\-]|file:\/\/|\\\\\?\\|-I)(?:[A-Za-z]:)?(?:[\\/][^\\/\s"']+)*?[\\/](?:home|users)[\\/][^\\/\s"']+/gmi;
  const hide = (s) => names.reduce((t, r) => t.replace(r, '~'), forms.reduce((t, r) => t.replace(r, '~'), s).replace(media, '$1~').replace(other, '$1~'));
  const url = /((?<![\w+.-])(?!file:)[A-Za-z][\w+.-]*:\/\/[^\/\s"'<>]+[^\s"'<>]*)/i;
  const home = (s) => String(s || '').split(url).map((p, i) => (i % 2 ? p : hide(p))).join('');
  const reason = String(c.reason || '').replace(/\s+/g, ' ').trim();
  const title = `Crash: ${reason.length > 80 ? `${reason.slice(0, 79)}…` : reason}`;
  const head = [c.note ? `**What happened:** ${c.note}` : '**What happened:** ', '',
    `- RecompLauncher: ${c.version}`, `- System: ${c.os}`, `- Graphics card: ${c.gpu || 'unknown'}`,
    ...(c.game ? [`- Game: ${c.game}`] : []), ...(c.exit ? [`- ${c.exit}`] : [])];
  const ask = 'Please attach the full log too: drag the file into this box. Open its folder in the crash window shows where it is.';
  const base = 'https://github.com/elripalda/RecompLauncher/issues/new';
  let lines = c.file ? home(c.text).split('\n').slice(-60) : [];
  for (;;) {
    const ex = lines.join('\n'), fence = ex.includes('```') ? '````' : '```';
    const body = [...head, ...(c.file ? ['', `Last ${lines.length} lines of ${home(c.file)}:`, `${fence}text`, ex, fence] : []), '', ask].join('\n');
    const url = `${base}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
    if (url.length <= 8000 || !lines.length) return url;
    // One very long line can't go whole: keep its end.
    if (lines.length === 1) lines = lines[0].length > 400 ? [lines[0].slice(-Math.floor(lines[0].length / 2))] : [];
    else lines = lines.slice(1);
  }
};
// What players found for a crash, from the catalog: a game's "fixes", each with the text that shows
// the problem ("when", * for any text, case doesn't matter) and what to do ("say"), optionally only
// for some versions. The first that matches the game's output wins.
const verKey = (v) => String(v || '').trim().toLowerCase().replace(/^v(?=\d)/, '');
function knownFix(a, text, tag) {
  const list = (a && Array.isArray(a.fixes)) ? a.fixes : [];
  const hay = String(text || '').toLowerCase();
  for (const f of list) {
    if (!f || typeof f.when !== 'string' || typeof f.say !== 'string' || !f.when.trim() || !f.say.trim()) continue;
    if (Array.isArray(f.versions) && f.versions.length && !f.versions.some((v) => verKey(v) === verKey(tag))) continue;
    const parts = f.when.toLowerCase().split('*').map((x) => x.trim()).filter(Boolean);
    let at = 0, ok = parts.length > 0;
    for (const part of parts) { const i = hay.indexOf(part, at); if (i < 0) { ok = false; break; } at = i + part.length; }
    if (ok) return f.say.trim();
  }
  return '';
}
// A version the site found crashing for many players ("bad_versions": { version, use, note }).
function badVersion(a, tag) {
  const list = (a && Array.isArray(a.bad_versions)) ? a.bad_versions : [];
  return tag ? list.find((b) => b && verKey(b.version) && verKey(b.version) === verKey(tag)) || null : null;
}
// Updated in the last two weeks and played fine before it (a session of a minute or more): a crash
// now may be the update's, and the version before is one press away.
function updateBroke(g) {
  if (!g || !g.prev_tag || !g.updated_at || verKey(g.prev_tag) === verKey(g.tag)) return false;
  // Never back to a version the site says is crashing.
  if (badVersion(byId(g.id), g.prev_tag)) return false;
  const upd = Number(g.updated_at);
  if (Date.now() / 1000 - upd > 14 * 86400) return false;
  return (g.sessions || []).some((x) => x[0] < upd && x[1] >= 60);
}
async function crashModal(p) {
  (S.lastExit = S.lastExit || {})[p.id] = p.code;
  const g = S.library[p.id] || { name: p.id };
  // A community server that stopped at once: on its first start it writes its settings file and
  // waits for them to be filled in. Not a crash.
  if (isServer(byId(p.id) || { id: p.id }) && p.secs < 10) {
    return toast(t('The server made its settings file (server.toml) in its folder. Fill it in, then start it again.'), false, `${esc(t('The server made its settings file (server.toml) in its folder. Fill it in, then start it again.'))} <a href="#" data-act="folder" data-id="${esc(p.id)}">${esc(t('Open its folder'))}</a>`, 15000);
  }
  // The player said this exit was them closing it (a game that always closes with code 1, say):
  // no crash window for it again.
  if (p.secs >= 5 && (((S.settings.ui || {}).quiet_exits || {})[p.id] || []).includes(Number(p.code))) return;
  const a = byId(p.id);
  let log = null;
  try { log = await invoke('recent_log', { id: p.id, since: p.started || 0 }); } catch (e) { /* none */ }
  // It had already shut down cleanly and fell over on the way out: a bug in the game, not
  // something the player can fix, so no crash window.
  const tail = String((log && log[1]) || '').split('\n').slice(-8).join('\n');
  if (p.secs > 20 && /destruct ResourceManager|shutting down|shutdown complete|clean exit|exiting\.\.\./i.test(tail)) return;
  const meaning = codeMeaning(p.code, p.secs);
  const codeShown = meaning ? `${p.code}: ${meaning}` : String(p.code);
  // What's sent on (the details, the reports, Send) is in English, which the developers read.
  const meaningSent = codeMeaning(p.code, p.secs, true);
  let codeSent = meaningSent ? `${p.code}: ${meaningSent}` : String(p.code);
  // The game said it couldn't open one of its own files (the player's copy isn't where it looks).
  const EXT = '(?:xex|rpx|rpl|elf|dol|iso|wbfs|rvz|gcm|xci|nsp|xcz|nsz|nca|z64|n64|v64|bin|cue|chd|cso|pbp|xbe|self|sprx|szs|arc|pak|rarc|cpk|afs)';
  // ReXGlue recomps ask for the game's files with --game_data_root: the player picks the folder once.
  const needRoot = /--game_data_root was not provided/i.test(String((log && log[1]) || '') + ' ' + String(p.said || ''));
  // Or the folder it was told about isn't there anymore (moved, renamed or deleted).
  const gone = String((log && log[1]) || '').match(/game_data_root does not exist:\s*([^\r\n]+)/i);
  const said = String((log && log[1]) || '') + '\n' + String(p.said || '');
  // A folder it asks for on its command line ("--game <folder with code/ content/ meta/>"), or the
  // one already given there that doesn't have the file it looked for (default.xex one folder
  // down): the player picks it, and the launcher finds the right folder inside.
  let rootFlag = needRoot || gone ? '--game_data_root' : '', need = needRoot || gone ? ['default.xex'] : [];
  // The game asking for a folder through one of its own options: "specify --game-dir <directory>",
  // or its usage line. Not an option of another program the line names ("run tools/x.py --firmware
  // <dir>", "builder build --profile … --game <…>"), or one that wants a file ("--disc
  // <path-to-iso>"): either would go into this game's launch options as a folder.
  // Only the file name, without what each system or package adds to it: a game prints itself as
  // "D:\Games\game.exe", "./game" or, inside Game-x86_64.AppImage, "game".
  const fileName = (text) => text.trim().split(/[\\/]/).pop().replace(/\.(?:exe|appimage|sh|bin|cmd)$/i, '').replace(/[-_.]x86_64$/i, '').toLowerCase();
  const exeFile = fileName(String(g.exe || ''));
  // Without quotes, brackets, short options and <…> or […] placeholders, but "[game.exe]" stays.
  const clean = (text) => text.replace(/<[^<>]*>|\[([^[\]]*)\]|[`'"()[\]|]|(?:^|\s)-\w,?(?=\s|$)/g, (m, inner) => (inner && fileName(inner) === exeFile ? inner : '')).replace(/:\s*$/, '').trim();
  const exeName = fileName(clean(String(g.exe || '')));
  const namesGame = (text) => !!exeName && ` ${fileName(text)}`.endsWith(` ${exeName}`);
  // Whether an option is the game's, from the words between it and the option before it (`prev`:
  // whose that one was, null for the line's first).
  const ownOption = (before, prev) => {
    if (/(?:^|\s)(?:specify|pass|use|set|give|provide|add)$/i.test(before)) return true;
    if (namesGame(before.replace(/\s(?:with|via|using)$/i, ''))) return true;
    if (!before) return prev !== false;
    // "or --game-dir <dir>", "start it with --game-dir <dir>", not "run builder with --data <dir>".
    if (prev === null) return /(?:^|\s)(?:or|and)$|(?:^|\s)(?:it|game|start|run|launch)\s(?:with|via|using)$/i.test(before);
    // "--in <dir> and --out <dir>", or one word, the value of the option before: the same program's.
    return prev && (/(?:^|\s)(?:with|or|and|via|using)$/i.test(before) || !/\s/.test(before));
  };
  const ownOptions = (line) => {
    const options = [...line.matchAll(/(--[a-z][\w-]*)(?:[ =]<([^<>]*)>)?/gi)];
    // A usage line is always the running program's, whatever name it prints.
    if (/^\s*usage:/i.test(line)) return options;
    let prev = null, end = 0;
    return options.filter((m) => {
      // A quoted value of the option before ('--profile "My Profile"') says nothing about whose this is.
      const between = line.slice(end, m.index).replace(/^[ =](?:"[^"]*"|'[^']*')/, '');
      prev = ownOption(clean(between), prev);
      end = m.index + m[0].length;
      return prev;
    });
  };
  // <GAME_DIR> is how Rust programs (clap) print a folder. <file in GAME_DIR> is a file.
  const folderWanted = ([, , what = '']) => {
    if (/\b(?:iso|file|rom|image|disc)\b.*\b(?:in|inside|from)\b/i.test(what)) return false;
    return /(?:\b|game_|data_)(?:folder|dir|directory)\b/i.test(what) || (/\bpath\b/i.test(what) && !/\b(?:iso|file|rom|image|disc)\b/i.test(what));
  };
  const ask = !rootFlag && said.split('\n').flatMap(ownOptions).find(folderWanted);
  if (ask) { rootFlag = ask[1]; need = (ask[2].match(/[\w.-]+(?=\/)/g) || []); }
  const gotFlag = !rootFlag && String(g.args || '').match(/(--[\w-]*(?:root|dir|path|game|data)[\w-]*)[ =]("[^"]*"|\S+)/i);
  // No graphics card it can use, in the words of several runtimes. Not a line that goes on with
  // something else ("no Vulkan device extension …"), or a game that carried on with another
  // renderer, said there or on the next line ("falling back to D3D12", "Using D3D12", but not "no
  // suitable GPU found using Vulkan"): what ended it came later, and may be a driver reset.
  const NO_CARD = /\bno Vulkan (?:[\d.]+ )?devices?\b(?! (?:extensions?|memory|lost|layers?|selected)\b)|\bno suitable (?:GPUs?|graphics (?:card|device))\b|\bfailed to find a suitable GPU\b|\bno Vulkan-capable (?:devices?|GPUs?)\b|\bno compatible Vulkan devices?\b/i;
  const CARRIED_ON = /\bfall(?:ing|s)? ?back\b|(?:^\s*|[;:,.(\]-] ?|\b(?:now|instead) )using (?:the )?(?:fallback|d3d|direct3d|directx|dx\d|opengl|gles|metal|software|warp|cpu)/i;
  const saidLines = said.split('\n');
  const noCard = saidLines.some((l, i) => NO_CARD.test(l) && !/\bskipp(?:ed|ing)\b/i.test(l) && !CARRIED_ON.test(l) && !CARRIED_ON.test(saidLines[i + 1] || ''));
  // The graphics card or its driver can't run it.
  const gpu = /vkCreateDevice\b[^\n]{0,80}failed|renderer init failed|doesn't implement the VK_KHR_surface|unable to create a d3d12 device|volkInitialize failed|vkCreateInstance failed|VK_ERROR_INCOMPATIBLE_DRIVER|vulkan (?:is )?not (?:supported|available)|does not support vulkan|failed to (?:create|initiali[sz]e) (?:the )?(?:vulkan|d3d12|directx 12)|unable to initiali[sz]e direct3d 12|unable to find (?:any )?devices? that supports? vulkan|\bvk[A-Z]\w+(?: could)? not (?:be )?located|Vulkan [\d.]+ is required,? but only|Required (?:Vulkan )?extensions are missing|unable to create (?:a )?vulkan instance|FeatureNotPresent|ErrorFeatureNotPresent|VK_ERROR_FEATURE_NOT_PRESENT|no supported SDL_GPU backend/i.test(said) || noCard;
  // OpenGL in particular: often a game that can draw another way, in its Game settings.
  // GLXBadFBConfig: X refused the OpenGL context the game asked for (on Linux).
  // Not for a game that drew another way after all, like with a card above.
  const NO_GL = /failed to initiali[sz]e (?:the |an? )?(?:opengl|gl context)|opengl loader|(?:couldn't|could not|unable to|failed to) create (?:an? )?(?:opengl|gl) context|wglCreateContext failed|GLXBadFBConfig/i;
  const gl = saidLines.some((l, i) => NO_GL.test(l) && !CARRIED_ON.test(l) && !CARRIED_ON.test(saidLines[i + 1] || ''));
  let su = S.setup[p.id] && S.setup[p.id] !== 'loading' ? S.setup[p.id] : null;
  if (gl && !su) { await loadSetup(p.id); su = S.setup[p.id] || null; }
  const glSetting = gl && su && (su.settings || []).find((o) => /renderer|graphics api|output|backend/i.test(o.label) && o.choices.length > 1);
  // The graphics driver stopped answering while it drew (a driver reset): DXGI device removed/hung
  // (its code also as a decimal HRESULT), or Vulkan's device lost, by its own name, the C++
  // wrapper's (ErrorDeviceLost), in a Vulkan line, as its number (-4) after a Vulkan call that
  // failed, as a lost "graphics device", in the Vulkan spec's own words for it ("the logical or
  // physical device has been lost"), or as a GPU hang it reports (not a setting named after one,
  // like "GPU hang timeout: 5000 ms"). When it printed how it's used, the lines of its list of
  // commands and options ("  nv-profile  … to prevent 0x887A0005 Device Lost crashes") say what it
  // can do, not what happened, so they're left out, however long it ran. Only the log counts, not
  // DXGI's exit codes (0x887A0005-7): the games that close with those caused the removal
  // themselves (a bad command, VRAM over budget, out of memory), so a driver update isn't the fix;
  // a runtime that knows can say so in its exit_codes.
  const printedUsage = /^\s*usage:/im.test(said);
  const helpLine = /^[ \t]{2,}\S(?:\S| (?! ))*[ \t]{2,}\S/;
  // A limit it sets for one at the start ("GPU hang limit 15.0 s … ends the run as a GPU hang") isn't one.
  const hangLimit = /\bGPU hang (?:limit|timeout|watch)/i;
  const saidNoHelp = said.split('\n').filter((l) => !hangLimit.test(l) && !(printedUsage && helpLine.test(l))).join('\n');
  const gpuReset = !gpu && /887A0005|887A0006|\bvk: [^\n]{0,80}\bfailed \(-4\b|\bhr(?:esult)?\b[^\n\d-]{0,20}(?:2289696773|2289696774|-2005270523|-2005270522)\b|DXGI_ERROR_DEVICE_(?:REMOVED|HUNG|RESET)|device (?:was )?removed|VK_ERROR_DEVICE_LOST|ErrorDeviceLost|\b(?:vk|vulkan)\b[^\n]{0,60}\bdevice lost\b|\bvk[A-Z]\w*\b(?:(?!\bfailed\b)[^\n]){0,80}\bfailed\b[^\n\d-]{0,20}-4\b|\bgraphics device (?:was |is )?lost\b|\bthe logical or physical device has been lost\b|\bGPU hang\b(?: detected)?\s*(?:[(:,!.\n]|$)|\bthe GPU hung\b|\bdevice lost during submit\b/i.test(saidNoHelp);
  // It crashed in the driver's own file ("access violation … at host … (nvoglv64.dll+0x121b5df)"). In a
  // list of what called what it says nothing: every game calls the driver.
  const inDriver = /\b(?:access violation|exception|crashed)\b[^\n]{0,120}\b(?:nvoglv64|amdvlk64|atio6axx)\.dll/i.test(said);
  // .NET it needs isn't on this PC (the .NET host says which, with a link).
  const net = /(?:To install missing framework, download|Download the \.NET runtime):\s*(https:\/\/\S+)/i.exec(said);
  const dotnet = !!net || [-2147450730, -2147450749].includes(Number(p.code)) || /You must install(?: or update)? \.NET|Failed to resolve hostfxr|hostfxr\.dll \[not found\]|\.NET location: Not found|app-launch-failed/i.test(said);
  const dotnetUrl = net && /^https:\/\/(?:aka\.ms|dotnet\.microsoft\.com)\//i.test(net[1]) ? net[1] : 'https://dotnet.microsoft.com/download';
  // It can't write to its own folder (installed somewhere protected, like Program Files). A
  // graphics device it couldn't open ("libGL error: failed to open drm device: Permission
  // denied") is the driver, not its folder.
  const noWrite = /can't write to its folder|cannot write to (?:its|the game) folder|access (?:is|was) denied|permission denied|read-only file system/i.test(said.split('\n').filter((l) => !/failed to open (?:drm device|\/dev\/dri)/i.test(l)).join('\n'));
  // It couldn't make a folder inside its own folder, which isn't somewhere protected: Windows
  // Security's Controlled folder access (ransomware protection) blocks programs it doesn't know.
  const blocked = !noWrite && S.os === 'windows' && /(?:cannot|can't|could not|couldn't|failed to|unable to) create (?:the )?(?:directory|folder)/i.test(said);
  // A PS3 port that needs the update's decrypted EBOOT (an encrypted one renamed doesn't count).
  const eboot = /No decrypted EBOOT\.elf|isn't a decrypted EBOOT|EBOOT\.elf (?:file )?(?:is not|isn't) valid|E1\s+FAIL/i.test(said);
  // An Xbox 360 recomp built for a title update the player's copy doesn't have.
  const needTU = /title update it was generated with|needs the title update|title update (?:is )?(?:missing|not found)/i.test(said);
  // It wanted the player to pick a ROM in its own window and none was picked.
  const noRom = /No ROM selected/i.test(said);
  // A look (ReShade) was on and it closed soon after starting: offer to play without it.
  const lookOn = !!(g.look && p.secs < 60);
  // Windows couldn't load a file it needs (a DLL that's missing, or too old for it).
  const dll = [-1073741511, -1073741515, 3221225785, 3221225781].includes(Number(p.code));
  // Which files those are: the Visual C++ runtime's, the old DirectX runtime's, or the game's own
  // (then Visual C++ isn't what's missing, however often it's installed).
  let lacking = [];
  if (dll) { try { lacking = (await invoke('missing_files', { id: p.id })) || []; } catch (e) { lacking = []; } }
  // "Entry point not found": nothing's missing, a DLL is too old (almost always the Visual C++ runtime).
  const entryGone = [-1073741511, 3221225785].includes(Number(p.code));
  // Its developer can't do anything with "a DLL is missing" alone: the names go with it.
  if (lacking.length && !entryGone) codeSent += ` (${lacking.join(', ')})`;
  const details = `${g.name} ${g.tag || ''} closed with code ${codeSent} after ${p.secs} s on ${OS_NAME[S.os]} (RecompLauncher ${S.version}).` + (log ? `\n\n${log[0]}:\n${log[1]}` : '');
  const low = lacking.map((d) => String(d).toLowerCase());
  const dllVC = dll && (entryGone || !low.length || low.some((d) => /^(msvcp|vcruntime|concrt|vcomp|mfc1|vccorlib)/.test(d)));
  const dllDX = dll && !dllVC && low.some((d) => /^(d3dx9_|d3dx10_|d3dx11_|xinput1_3|x3daudio|xaudio2_7|d3dcompiler_4)/.test(d));
  let dllOwn = dll && !dllVC && !dllDX;
  // "Too old": an old copy the game came with, an old Visual C++, or an old graphics driver.
  let dllf = null;
  if (entryGone && S.os === 'windows') { try { dllf = await invoke('dll_check', { id: p.id }); } catch (e) { /* none */ } }
  const oldCopies = dllf && dllf.old_copies && dllf.old_copies.length ? dllf.old_copies : null;
  const oldVulkan = !oldCopies && dllf && !dllf.vc_old && dllf.vulkan_old;
  // Missing files the game makes itself from the player's copy: setting the copy up brings them.
  let made = [];
  if (dllOwn) { try { made = (await invoke('missing_made', { id: p.id })) || []; } catch (e) { made = []; } }
  const madeOnly = dllOwn && made.length > 0;
  if (madeOnly) dllOwn = false;
  // It didn't understand the player's Launch options.
  const badOpts = !!String(g.args || '').trim() && /unknown (?:option|argument|flag|parameter)|unrecognized (?:option|argument|command.line)|invalid (?:option|argument)|unexpected argument/i.test(said);
  // It printed how it wants to be started (it needs the player's files passed to it).
  const usage = !rootFlag && !badOpts && printedUsage;
  // It printed how it's used and stopped at once: most often one of the game's tools (a converter,
  // a patcher) started instead of the game. Not when the driver reset: then the game was drawing.
  const toolRan = usage && p.secs < 5 && !gpuReset;
  // The player's copy isn't the version it's made for.
  // Windows couldn't read the game's program from its drive while it ran (a network folder or a
  // USB drive that dropped out for a moment).
  const inPage = [-1073741818, 3221225478].includes(Number(p.code));
  const vram = /OUT_OF_DEVICE_MEMORY|vmaCreate\w+\(.*failed: -2\b|out of (?:video|device|gpu) memory/i.test(said);
  // Windows ran out of memory for it (RAM and the page file together). Not a runtime's "memory
  // commit: this process N MB" status line: some print it after every fatal error, whatever it was.
  // That runtime's own failure lines are: a heap commit that still failed after its 30 s wait (not
  // the first try, which waits and may recover), then "FATAL: memory: commit heap … failed".
  // A commit limit with its number is only the PC's memory, printed at the start.
  const oom = !vram && ([-2147024882, 2147942414, -1073741801, 3221225495].includes(Number(p.code)) || /still failed after \d+ s \(memory commit|FATAL: memory: commit\b|commit limit(?! \d)|out of memory|std::bad_alloc|failed to allocate \d+ bytes/i.test(said));
  // Linux: the Proton it ran through lacks a part of Windows this game calls.
  const protonGap = /wine: Call from [0-9A-Fa-f]+ to unimplemented function/i.test(said);
  // It crashed inside a mod (its crash report names a file in a mods folder), not the game.
  // Each match starts at that folder and takes the rest of the path, so no part of a long odd line is
  // read again and again: the window doesn't answer until this is done.
  const inMods = [...said.matchAll(/[\\/]mods[\\/]+(?:\.cache[\\/]+)?([^"'\\/\r\n]+)[\\/]([^"'\r\n]*)/gi)];
  const modHit = inMods.find(([, , rest]) => /\.(?:dll|so|dylib)/i.test(rest));
  const modId = modHit ? modHit[1].replace(/\.(?:zip|dll|so)$/i, '') : '';
  const modName = /^(?:com|dev|io|org|net|me|xyz|gg|app)\.[^.]+\./i.test(modId) ? modId.split('.').pop() : modId;
  // Linux: the Proton it ran through is built for another processor (an ARM64 one on a normal PC).
  // umu-launcher's Steam Linux Runtime didn't download properly (a checksum that didn't match, or
  // parts missing), so nothing it starts can run.
  const umuRt = S.os === 'linux' && /Digest mismatch|Runtime Platform missing or download incomplete|_v2-entry-point \(umu\) cannot be found|umu-shim (?:not found|cannot be found|is missing)/i.test(said);
  // A Proton build without its starting Windows setup (some distribution packages): it can't make
  // the game's prefix at all. GE-Proton comes complete.
  const pfxGone = S.os === 'linux' && /Default prefix is missing/i.test(said);
  const armProton = pfxGone || S.os === 'linux' && (/steamrt[\w.-]*arm[\w-]* validation failed/i.test(said) || (/Exec format error/i.test(said) && /\.(exe|bat|cmd)$/i.test(String(g.exe || ''))));
  // Linux: a native build made for a newer Linux than this one (glibc).
  const glibc = S.os === 'linux' && /version [`'"]?GLIBC_[\w.]+[`'"]? not found/i.test(said);
  // Linux: a library the game needs isn't on this PC.
  const noLib = /error while loading shared libraries: ([^\s:]+)/i.exec(said);
  // It needs Python (its setup or a build step runs it), and there isn't one.
  const python = /could not find python|python was not found|python3? is not recognized|python3?: (?:command )?not found|command not found: python3?(?![\w.-])|no python (?:interpreter|installation)|requires python ?3|install python ?3/i.test(said);
  // A script it runs called a program that isn't installed: cmd's code 9009, or on Linux and Macs
  // the shell's code 127 with its "command not found" (bash, zsh) or "N: name: not found" (sh).
  // Only the last lines: a script can carry on after a command it lacks. Not a name with a slash:
  // sh says "not found" for a missing file too ("run.sh: 1: ./game: not found").
  const shellNoCmd = Number(p.code) === 127 && /(?:^|[\s:])[^\s:\/]+: command not found\b(?!:)|\bcommand not found: [^\s\/]+(?:\s|$)|: \d+: (?:exec: )?[^:\n\/]+: not found\b/i.test(tail);
  const noCmd = !python && (Number(p.code) === 9009 || shellNoCmd || /is not recognized as an internal or external command/i.test(said));
  // Vulkan's loader couldn't use the graphics card: an old driver, or an overlay's Vulkan add-on
  // getting in the way.
  const vkLoader = !gpu && /\[vulkan loader\] error|vkGetPhysicalDevice\w*: invalid physicalDevice|vkEnumeratePhysicalDevices\w*: invalid|Invalid physicalDevice/i.test(said);
  // "This is not a GameCube disc image", but not "game.bin is not a disc image, trying it as a folder".
  const NOT_A_DISC = /\b(?:is not|isn't) an? (?:[\w-]+ ){0,3}disc image\b(?!, (?:trying|loading|opening|treating))/i;
  const wrongDisc = /no game archives|not the right disc|wrong disc/i.test(said) || NOT_A_DISC.test(said);
  // Windows itself stopped the program: Smart App Control, or an app control policy. Windows words
  // its message in the player's language, so its error number (4551, 4556) counts on its own.
  const sac = [-1058471934, 3236495362].includes(Number(p.code)) || /blocked by (?:smart app control|your organization|app control)|application control policy has blocked|0x800711C7|os error (?:4551|4556)\b/i.test(said);
  // The release has a program for each version of the game, and this one isn't for the player's.
  const otherBuild = /use the build that matches|recompiled from a different version of the game executable/i.test(said);
  // A file name of the player's copy. The lengths here are capped, and no two parts can take the
  // same spaces, so a long padded line can't hold up the window.
  const COPY_FILE = `[^\\s'"\\\\/:]{1,200}\\.${EXT}\\b`;
  // "Validation failed" only right beside the copy ("ROM validation failed", "game.z64 failed
  // validation", "validation failed: default.xex"): games also validate shaders, saves, settings
  // and mods.
  const INVALID = '(?:validation failed|failed validation)';
  const COPY = '\\b(?:rom|iso|dump|copy|disc|game files?|xex|xbe|eboot)\\b';
  const COPY_IMAGE = '(?:^|[:.\\]-] ?|\\b(?:the|your|disc|rom|game) )image\\b';
  const NOT_COPY = '(?![^\\s\'"\\\\/:]{0,200}(?:save|config|settings|shader|texture|cache))';
  const CHECKED = '(?:[ \\t]+(?:file|image|header|checksum|hash|crc|signature|integrity|is|was|has)){0,2}';
  const copyValidation = [
    `(?:${COPY}|${COPY_IMAGE}|(?:^|[\\s'"\\\\/:(\\[])${NOT_COPY}${COPY_FILE})['")\\]]{0,3}${CHECKED}[ \\t:]+${INVALID}`,
    `${INVALID}(?::| for| of| on| in)[ \\t]+(?:the |your )?${COPY}`,
    `${INVALID}(?::| for| of| on| in)[ \\t]+['"]?(?:[^\\n]{0,400}[\\\\/])?${NOT_COPY}${COPY_FILE}`,
  ].some((r) => new RegExp(r, 'im').test(said));
  // "This disc is not the version this port is built for", "The game files next to game.exe are not
  // version 1.4.0": a dot counts only inside a name, so both halves are in one sentence.
  const OTHER_VERSION = /\b(?:disc|rom|iso|dump|copy|game files?)\b(?:[^\n.:,;]|\.(?=\w)){0,80} (?:is not|isn't|are not|aren't) (?:the )?version\b/i;
  const wrongCopy = !armProton && (OTHER_VERSION.test(said) || /wrong rom|rom is not supported|rom (?:file )?is truncated|truncated or invalid|invalid rom|cartridge id at|bad n64 magic|isn't the (?:pal|ntsc|usa|us|european|japanese|japan|europe)\b|re-dump|verify your file matches|(?:hash|sha-?256) mismatch|doesn't match any known|not a supported (?:dump|rom|version)|unsupported (?:rom|dump|version|revision)|wrong (?:region|revision)|bad dump|country byte|rejected: .{0,40}expected|region mismatch|sha1 [0-9a-f]{6,}.{0,30}(?:another release|rejected)|another release of (?:the|this) game/i.test(said) || copyValidation);
  // A file of the player's copy it couldn't open or find: named right after the words (a path or
  // "the disc image" before it is fine), or right before "missing"/"not found". Not a name elsewhere
  // on a line that's about something else ("the patch was not found in this eboot.bin").
  // Spaces are fine in a path in quotes, or one that starts at a drive or a slash.
  const COPY_PATH = '(?:[\'"](?:[^\\n\'"]{0,400}[\\\\/ ])?|(?:[a-z]:|~|\\.{1,2})?[\\\\/](?:[^\\n\'"]{0,400}[\\\\/])?|(?:[^\\s\'":]{0,400}[\\\\/])?)';
  const lostBefore = new RegExp(`(?:(?:cannot|can't|couldn't|failed to) (?:open|read)|not found|no such file(?: or directory)?|missing)[ \\t:]+(?:(?:the|your)[ \\t]+)?(?:(?:(?:disc[ \\t]+)?image|file|rom|game[ \\t]+file)[ \\t:]+)?${COPY_PATH}(${COPY_FILE})`, 'i');
  const lostAfter = new RegExp(`(${COPY_FILE})['")]{0,3}:?[ \\t]+(?:file[ \\t]+)?(?:(?:is|was)[ \\t]+)?(?:not found|missing|cannot be opened)`, 'i');
  // "No eboot.bin in ../game".
  const lostIn = new RegExp(`^No (${COPY_FILE}) in `, 'im');
  // Lines a game carries on after ("mods: game folder not found, skipping", "cannot open
  // shader_cache.bin, starting fresh") don't say why it stopped.
  const CARRIES_ON = /\b(?:skipp(?:ed|ing)|ignor(?:ed|ing)|starting fresh|carrying on|continuing)\b/i;
  const stopLines = (text) => String(text || '').split('\n').filter((l) => !CARRIES_ON.test(l)).join('\n');
  const logLines = stopLines(log && log[1]);
  const miss = logLines.match(lostBefore) || logLines.match(lostAfter) || logLines.match(lostIn);
  if (miss && gotFlag) { rootFlag = gotFlag[1]; need = [miss[1]]; }
  // It started without the player's game files (they aren't where it reads them): the launcher's
  // own setup puts them there, when it knows this game.
  // A game that isn't set up yet says so in other words too: not built yet, no built game, its
  // files, folder or a disc not found, no ROM given. About the game itself, not its gamepad or a
  // pipeline.
  const NOT_SET_UP = /\bgame(?:\/\S{1,80}| code| data| files?)? (?:is not|isn't|are not|aren't) (?:set up|built) yet|no built game|(?:game files (?:were|are)|\brom) not found|game (?:folder|directory) not found|not found in the game data|\bdiscs?(?:\(s\))? \d[\d, ]{0,40} ?(?:is|are) missing|no rom (?:was )?(?:given|provided)|missing rom file/i;
  // Or it asks for the copy: "Put your decrypted game dump in the games folder". Not "Put your music
  // next to the ROM", a crash dump or a ROM hack.
  const ASKS_COPY = /\b(?:put|place|copy) your (?:(?!(?:next|to|in|into|crash|memory|core)\b)[\w'-]+ ){0,6}(?:dump|rom|iso|disc image|game files)\b(?! hack)/i;
  // Or it says to run its setup. A setup can be for anything, so the line has to name the copy too.
  const RUN_SETUP = /\brun (?:the |its |your )?[\w-]*set-?up\b/i;
  const NAMES_COPY = /\b(?:disc|iso|rom|dump|game(?:'s)? (?:files?|data)|(?:your|pc|game) copy)\b/i;
  const SET_UP_AGAIN = /\bset the game up again\b/i;
  const NO_NEED = /(?:n't|\bnot|\bno) (?:need|have) to\b/i;
  const asksSetup = (l) => !NO_NEED.test(l) && (SET_UP_AGAIN.test(l) || (RUN_SETUP.test(l) && NAMES_COPY.test(l)));
  // "Longshot isn't set up yet": the game by its name.
  const notReady = [...stopLines(said).matchAll(/([^\n:]{1,80}) (?:is not|isn't) (?:set up|built) yet/gi)];
  const named = notReady.some((m) => [g.name, p.id].some((n) => n && m[1].trim().toLowerCase() === String(n).toLowerCase()));
  // A crash told by its signal's number: one of those codeMeaning knows.
  const bySignal = S.os !== 'windows' && Number(p.code) > 128 && Number(p.code) < 160 && !!meaning;
  // A memory crash, by its exit code or in the game's own words (some end with a plain code).
  const memoryCrash = [-1073741819, 3221225477, -1073740940, 3221226356, -1073740791, 3221226505, -1073741571, 3221225725, -1073740771, 3221226525, -529697949, 3765269347].includes(Number(p.code)) || bySignal || /access violation|exception (?:0x)?c0000005|segmentation fault|\(signal 11\)|stack overflow/i.test(said);
  // The log counts only for a game that stopped early, with nothing else found that ended it: some
  // print a setup status and then crash, or run for an hour. What its developer says its exit code
  // means always counts.
  const otherCause = memoryCrash || gpu || gpuReset || gl || vkLoader || vram || oom || dotnet || noWrite || python || noLib;
  const logCounts = p.secs < 60 && !otherCause;
  // What's wrong with the copy it has says more than asking for another one, so that comes first.
  const copyIsWrong = wrongDisc || wrongCopy || otherBuild || eboot || needTU || noRom;
  const askedForCopy = !copyIsWrong && logLines.split('\n').some((l) => ASKS_COPY.test(l) || asksSetup(l));
  const notSetUp = NOT_SET_UP.test(String(p.said || '')) || (logCounts && (named || NOT_SET_UP.test(logLines) || askedForCopy));
  const noFiles = !rootFlag && (notSetUp || /entrypoint xex not found|game files (?:are )?not (?:found|installed)|game data was not found|no game in .{0,160}asking for it|no executable found \(probed|game files not found at|cannot load [^\n]{0,200}default\.xbe|the \.dat file is missing|the game is not set up yet|the game is not built yet/i.test(said));
  // A laptop with two graphics cards, the game not set to the faster one yet.
  let gpuc = null;
  if ((gpu || vkLoader) && S.os === 'windows') { try { gpuc = await invoke('gpu_choice', { id: p.id }); } catch (e) { /* none */ } }
  // Only when nothing the message says first applies, so the message and the main button agree.
  const twoGpu = !!(gpuc && gpuc.cards >= 2 && !gpuc.fast) && !(modName || sac || badOpts || rootFlag || noFiles || eboot || needTU || dotnet || noWrite || blocked || noRom || gpuReset || (lookOn && p.secs < 30) || inPage || gl || vram || armProton || umuRt || glibc || protonGap || noLib || oom || python || noCmd);
  const easy = !!(S.easy && S.easy.has(p.id));
  const missText = miss ? esc(tf('It couldn\'t find {file}, part of your copy of the game. Put your game files where its developer\'s instructions say, then play again.', { file: miss[1] })) : '';
  // The line a recomp's runtime writes when it stops itself ("FATAL: …"): the cause, in its words.
  // A bare "FATAL:" says nothing, so the line before it counts.
  // Not the memory figures some runtimes print after every fatal error ("FATAL: memory: process N MiB
  // resident"): the error is the line before them. A memory commit that failed is a cause and stays.
  const memoryFigures = /\bFATAL: memory: (?:this )?process \d+ (?:MiB|MB)\b/;
  const fatalLines = (String((log && log[1]) || '').match(/^.*\bFATAL:[ \t]*\S.*$/gm) || []).filter((l) => !memoryFigures.test(l));
  // The game's own last error: the last line in the end of its log that's marked as one, or else its
  // very last line, when that says something went wrong ("Cannot open disc: …"). Not one that says
  // nothing about why it stopped: what Proton and Wine print on every start, "The game crashed", a
  // warning, a count of none, or an error the game carried on after (in that line or the next).
  const MARKED = /(?:^|[\s[<|(])(?:ERROR|CRITICAL|STOP)(?=[\]>|):\s])|\[(?:error|critical)\]|<(?:Error|Critical)>|(?:^|[\s:])[Ee]rror: |\[crash\] [A-Z]|\bpanicked at\b|\.\w*Exception: /;
  const WENT_WRONG = /\b(?:cannot|can't|couldn't|could not|failed|unable to|not found|missing|unsupported|not supported|invalid|refused|required|overflowed)\b|\bno [\w' -]{1,40} (?:given|provided|specified|selected)\b/i;
  // Runtimes write a line's level in many ways: "[warning]", "[WARN ]", "<Warning>", "WARN game: ",
  // "game: warning: ". Words in a sentence ("more info: …") aren't one.
  const WARNING = [/[[<]warn(?:ing)? *[\]>]|(?:^|[\]>):\d] ?)warn(?:ing)?: /i, /(?:^|\s)WARN(?:ING)?(?=[:\s])/];
  const JUST_INFO = [/[[<](?:info|debug|trace|log) *[\]>]|(?:^|[\]>):\d] ?)(?:info|debug|trace): /i, /(?:^|\s)(?:INFO|DEBUG|TRACE)(?=[:\s])/];
  const hasLevel = (level, l) => level.some((r) => r.test(l));
  // "0 failed to build", "0.0 refused", "failed 0": nothing went wrong.
  const COUNT_OF_NONE = /\b0(?:\.0+)? (?:\w+ ){0,3}(?:failed|missing|invalid|refused)\b|\b(?:failed|missing|invalid|refused)[:=]? ?0(?:\.0+)?(?![\w.])/i;
  const PROTON_LINE = /^(?:Proton(?:Fixes)?\b|[0-9a-f]{4}:(?:err|warn|fixme):|\([\w.-]+:\d+\): [\w-]+-WARNING)/i;
  // Nothing but a time, a level or a name with a colon goes before it: "Audio device lost; game
  // crashed" says why.
  const ONLY_CRASHED = /\[crash\] [^,;]{0,60}\b(?:crashed|because of an error)$|(?:^|[\]>)] ?|\d |\b(?:error|critical|fatal|warn|info) )(?:\S{1,100}: +){0,3}(?:(?:the|your|this) )?(?:game|program|app|application|process) (?:has )?(?:crashed|stopped|closed|quit|exited)(?: unexpectedly| because of an error)?[.!]?$/i;
  // The calls a .NET exception came through ("at Game.Main.Run()") are part of it, not lines after it.
  const lastLines = String((log && log[1]) || '').split('\n').map((l) => l.trim().slice(0, 2000)).filter((l) => /[a-z]/i.test(l) && !l.startsWith('at ') && !PROTON_LINE.test(l) && !ONLY_CRASHED.test(l)).slice(-8);
  const wentOn = (l) => CARRIES_ON.test(l) || CARRIED_ON.test(l);
  const isError = (l, i) => !hasLevel(WARNING, l) && !COUNT_OF_NONE.test(l) && !wentOn(l) && !wentOn(lastLines[i + 1] || '');
  const markedLine = lastLines.filter((l, i) => MARKED.test(l) && isError(l, i)).pop();
  const lastLine = lastLines[lastLines.length - 1] || '';
  const saysWrong = WENT_WRONG.test(lastLine) && !hasLevel(JUST_INFO, lastLine) && isError(lastLine, lastLines.length - 1);
  const ownError = markedLine || (saysWrong ? lastLine : '');
  // A memory crash, or another one in the game's own words. "Non-fatal error" isn't one.
  const crashWords = memoryCrash || /unhandled exception|panicked at|(?:^|[^-\w])fatal error|assertion failed/im.test(said);
  // Or in a runtime's, which are written like this ("[recomp FATAL] …", "[crash] The game stopped").
  const crashLine = /(?:^|[^-\w])FATAL:|\[(?:\w+ )?FATAL\]|\bCRASH:|\[crash\][^\n]{0,200}\b(?:crashed|stopped)\b/m.test(said);
  // The log shows a crash: the graphics card or its driver gave out, memory ran out, or it says so.
  const crashShown = gpuReset || gpu || vkLoader || gl || vram || oom || crashWords || crashLine;
  // Nothing found that explains it. The guess about missing files is only for a game that stopped at
  // once, when neither its code nor its log says more.
  const saidNothing = !meaning && !crashShown && !ownError && !fatalLines.length;
  const stoppedText = esc(p.secs < 5 && saidNothing ? tf('It stopped with code {code} right after it started. That usually means it couldn\'t find your game files or something it needs on this PC.', { code: codeShown }) : tf('It stopped with code {code}.', { code: codeShown }));
  // The one thing the window says about it: the first of these that applies.
  const message = modName ? esc(tf('It crashed inside a mod ({mod}), not the game itself. Turn that mod off or update it, then play again.', { mod: modName })) : sac ? esc(unsignedText('CRASH')) : badOpts ? esc(tf('It didn\'t understand its Launch options ({options}). Clear them and play again.', { options: String(g.args).trim() })) : rootFlag && gone ? esc(tf('It\'s looking for your game files in {folder}, which isn\'t there anymore. Pick the folder with your copy of the game and it starts from there next time.', { folder: gone[1].trim() })) : rootFlag && miss ? esc(tf('It couldn\'t find {file} in the folder it was given. Pick the folder with your copy of the game and the launcher finds it inside.', { file: miss[1] })) : rootFlag ? esc(t('It needs to know where your game files are. Pick the folder with your copy of the game and it starts from there next time.')) : noFiles ? esc(easy ? t('It started without your game files. Set up your copy of the game once, and it finds them from then on.') : t('It started without your game files: they aren\'t where it reads them. Its developer\'s instructions say where they go.')) : eboot ? esc(t('It needs the decrypted EBOOT.elf from the game\'s update, in the update\'s USRDIR folder. A decrypted one starts with the letters ELF; the normal EBOOT.BIN renamed won\'t work. It\'s made from your own update, for example with RPCS3.')) : needTU ? esc(t('It needs the game\'s title update (the last patch for the game) along with your disc. Its developer\'s instructions say which one and where it goes.')) : dotnet ? esc(t('It needs Microsoft .NET, and the version it needs isn\'t on this PC. Install it, then play again.')) : noWrite ? esc(t('It can\'t write to its own folder, which is somewhere Windows protects (like Program Files). Move it to your Recomp Library in its Manage tab, then play again.')) : blocked ? esc(t('It couldn\'t make a folder inside its own folder. Windows Security may be blocking it: in Virus & threat protection, Ransomware protection, turn off Controlled folder access or allow this game through it, then play again.')) : noRom ? esc(t('It asks for your ROM in its own window the first time it starts, and none was picked. Play again and choose your ROM when it asks.')) : gpuReset ? esc(t('Your graphics driver stopped responding while the game was drawing. Update your graphics driver from NVIDIA, AMD or Intel; if it keeps happening, try another graphics option in its Game settings.')) : lookOn && p.secs < 30 ? esc(t('It closed soon after starting with a shader on. Some games don\'t get along with ReShade: try it without the shader.')) : inPage ? esc(t('Windows couldn\'t read part of the game from its drive while it ran. That happens when a network folder or a USB drive drops out for a moment. Move it to a drive inside this PC (Move to another drive, in its menu), then play again.')) : gl ? esc(glSetting ? tf('Your graphics driver couldn\'t start OpenGL for it. Switch {setting} in its Game settings, or update your graphics driver, then play again.', { setting: glSetting.label }) : t('Your graphics driver couldn\'t start OpenGL for it. Update your graphics driver from NVIDIA, AMD or Intel, then play again.')) : vram ? esc(t('Your graphics card ran out of memory for it. Close other games and apps using it, lower its resolution in Game settings, then play again.')) : armProton ? esc(pfxGone ? t('The Proton it ran through is missing the files it sets up a game with, so it can\'t start anything. Press Install GE-Proton to get a complete one, then play again.') : t('The Proton it ran through is built for a different kind of processor, so it can\'t run here. Press Install GE-Proton in Settings → General to get the right one, then play again.')) : umuRt ? esc(t('umu-launcher\'s Steam Linux Runtime didn\'t finish downloading, so it can\'t start games. Delete the steamrt folders in ~/.local/share/umu and play again, or update umu-launcher.')) : glibc ? esc(t('This Linux build was made for a newer Linux than yours (it needs a newer glibc). Its Windows version usually runs fine through Proton: switch to it on the game\'s page, or update your system.')) : protonGap ? esc(t('The Proton it ran through is missing a part of Windows this game needs. Press Install GE-Proton in Settings → General and play again: the launcher uses the newest Proton it finds.')) : noLib ? esc(tf('It needs {file}, which isn\'t on this PC. Install it with your system\'s package manager, then play again.', { file: noLib[1] })) : oom ? esc(t('Your PC ran out of memory for it. Close other games and apps, check that Windows\' page file is on (it\'s under Advanced system settings → Performance → Virtual memory), then play again.')) : python ? esc(t('It needs Python 3, which isn\'t on this PC. Install it from python.org (tick Add python.exe to PATH in its installer), then play again.')) : noCmd ? esc(t('It runs a command that isn\'t installed on this PC. Its developer\'s instructions say what to install first.')) : vkLoader && !twoGpu ? esc(t('Vulkan couldn\'t use your graphics card. Update your graphics driver from NVIDIA, AMD or Intel, and close overlays and recorders (like RivaTuner, OBS or Overwolf), then play again.')) : (gpu || vkLoader) && twoGpu ? esc(t('This PC has two graphics cards, and it may have started on the slower one. Use the Faster Graphics Card and Windows starts it on the faster one; if it still won\'t start, update your graphics drivers.')) : gpu ? esc(t('Your graphics card or its driver can\'t run it: it needs DirectX 12 or Vulkan. Update your graphics driver from NVIDIA, AMD or Intel, then play again.')) : inDriver ? esc(t('It crashed inside your graphics driver. Update your graphics driver from NVIDIA, AMD or Intel; if it keeps happening, the game itself may be the cause, and its developer needs to know.')) : oldCopies ? esc(tf('It came with older copies of {files} than Windows has, and uses those instead. Move them aside and it uses Windows\' newer ones.', { files: oldCopies.join(', ') })) : oldVulkan ? esc(tf('Your graphics driver is out of date (its Vulkan is {version}; recomps need 1.3 or newer). Update it from NVIDIA, AMD or Intel, then play again.', { version: dllf.vulkan_old })) : madeOnly ? esc(tf('It needs {files}, which it makes itself from your copy of the game. Set up your game copy (or run its setup), then play again.', { files: made.join(', ') })) : dllVC ? esc(t('Windows couldn\'t load a file it needs: a DLL that\'s missing or too old. Install the latest Microsoft Visual C++ Redistributable (x64), keep Windows up to date, then play again.')) : dllDX ? esc(tf('It needs the older DirectX runtime (June 2010), which Windows doesn\'t come with. Missing: {files}', { files: lacking.join(', ') })) : dllOwn ? esc(tf('It needs files that aren\'t on this PC: {files}. They should come with the game. Reinstall it; if they\'re still missing, its developer needs to know.', { files: lacking.join(', ') })) : toolRan ? esc(t('It printed how it\'s used and stopped. That\'s usually one of the game\'s tools, not the game. Choose the program that starts the game.')) : usage ? esc(t('It needs to be started with your game files. Its developer\'s instructions say what to add; put that in its Launch options.')) : wrongDisc ? esc(t('The disc image it was given isn\'t this game\'s, or it\'s missing the game\'s files. Pick your own disc image of the game this recomp is made for.')) : otherBuild ? esc(t('This recomp comes with a program for each version of the game, and the one it started isn\'t for your copy. Choose the program that matches your copy and play again.')) : wrongCopy ? esc(t('Your copy of the game isn\'t the version this recomp is made for. Its developer\'s instructions say which one to use (region and revision).')) : p.said ? esc(p.said) : miss ? missText : stoppedText;
  // Easy Setup sets the game up: it's the fix for files not set up, and for a file of the copy it
  // couldn't find, when that's what the message says.
  const copySetup = easy && (noFiles || (logCounts && !!miss && message === missText));
  // A fix it can offer: that's the main button, and sending the report comes second.
  const fix = armProton || sac || otherBuild || badOpts || rootFlag || dotnet || noWrite || lookOn || glSetting || (dllVC && !oldVulkan) || dllDX || python || usage || copySetup || twoGpu || oldCopies || (madeOnly && easy);
  // A plain exit code after a real run (30 seconds or more), on Windows (on Linux every code looks
  // plain, crashes too), with nothing found wrong: it may be how this game always closes.
  const plainExit = S.os === 'windows' && p.secs >= 30 && Math.abs(Number(p.code)) < 256 && !fix && !crashShown && message === stoppedText;
  // Send It to Ripalda is for crashes the launcher had a hand in: something it can fix, a game it set
  // up (Easy Setup) or a shader it puts in. A crash in the game itself is its developer's, not ours.
  const ours = !!(fix || easy || g.look);
  // A crash inside the game itself (memory errors, an unhandled exception), with nothing the launcher
  // can change: its developer is who can fix it, so reporting to them comes first.
  const devGone = a && !noReports(a) ? goneLine(a, reportUrl(a)) : '';
  const gameOwn = !fix && !modName && !!(a && a.repo) && !noReports(a) && crashWords && !devGone;
  // What players found for this crash, and whether the update before it is the likely cause.
  const fixSaid = knownFix(a, said + '\n' + String(p.said || ''), g.tag);
  // A runtime's own FATAL line first.
  // Without one, the game's own last error, when the window has nothing else to say about it.
  const fatalLine = (fatalLines.pop() || (message === stoppedText ? ownError : '')).trim().slice(0, 300);
  const bad = badVersion(a, g.tag);
  const goBack = !fix && !modName && (bad ? (bad.use || g.prev_tag) : updateBroke(g) ? g.prev_tag : '');
  const m = modal(`<h2>${esc(tf('{name} closed unexpectedly', { name: g.name }))}</h2>
    ${fixSaid ? `<div class="known-fix" role="note"><b>${esc(t('Players Fixed This'))}</b><span dir="auto">${esc(fixSaid)}</span></div>` : ''}
    ${p.said && p.said !== fixSaid ? `<div class="known-fix" role="note"><b>${esc(t('What This Code Means'))}</b><span dir="auto">${esc(p.said)}</span></div>` : ''}
    ${fatalLine ? `<p class="fatal-line"><b>${esc(t('The game\'s last error'))}</b><code>${esc(fatalLine)}</code></p>` : ''}
    ${goBack ? `<p class="go-back-note">${esc(bad ? tf('{version} is crashing for a lot of players. {old} works for most.', { version: g.tag, old: goBack }) : tf('It worked before its last update. {old}, the version you had, is one press away.', { old: goBack }))}</p>` : ''}
    <p>${message}</p>
    ${log ? `<div class="sec-h" style="margin:4px 0 6px"><span class="muted" style="font-size:13px">${esc(tf('From {file}', { file: log[0] }))}</span><button type="button" class="linkbtn" data-x="copy">${esc(t('Copy details'))}</button></div><pre class="logbox">${esc(log[1])}</pre>` : ''}
    ${noReports(a) ? `<div class="known-fix no-reports" role="note"><b>${esc(t('No Reports for This Game'))}</b><span dir="auto">${esc(t('Its developer doesn\'t take reports for games run from a launcher.'))}</span></div>` : `<textarea class="field" id="c-note" rows="2" placeholder="${esc(t('What were you doing when it closed? A sentence helps the developer find it.'))}" aria-label="${esc(t('What happened'))}"></textarea>`}
    <div class="acts grid2">${evenActs([`<button type="button" class="btn" data-x="folder">${esc(t('Open its folder'))}</button>`, `<button type="button" class="btn${!fix && p.secs < 5 && !goBack && !gameOwn ? ' main' : ''}" data-x="trouble">${esc(t('Troubleshoot'))}</button>`, noReports(a) || !ours ? '' : `<button type="button" class="btn${fix || p.secs < 5 || gameOwn || goBack ? '' : ' main'}" data-x="send">${esc(t('Send it to Ripalda'))}</button>`, noReports(a) ? '' : `<button type="button" class="btn" data-x="ghreport">${esc(t('Report on GitHub'))}</button>`,
      modName ? `<button type="button" class="btn" data-x="copy">${esc(t('Copy details'))}</button>` : armProton ? `<button type="button" class="btn main" data-x="geproton">${esc(t('Install GE-Proton'))}</button>` : sac ? `<button type="button" class="btn main" data-x="sac">${esc(t('Open Windows Security'))}</button>` : otherBuild ? `<button type="button" class="btn main" data-x="pickexe">${esc(t('Set Game Executable'))}</button>` : badOpts ? `<button type="button" class="btn main" data-x="clearopts">${esc(t('Clear launch options'))}</button>` : rootFlag ? `<button type="button" class="btn main" data-x="gdr">${esc(t('Pick your game files'))}</button>` : copySetup ? `<button type="button" class="btn main" data-x="copysetup">${esc(t('Set Up Your Game Copy'))}</button>` : twoGpu ? `<button type="button" class="btn main" data-x="fastgpu">${esc(t('Use the Faster Graphics Card'))}</button>` : dotnet ? `<button type="button" class="btn main" data-x="dotnet">${esc(t('Get .NET'))}</button>` : noWrite ? `<button type="button" class="btn main" data-x="manage">${esc(t('Manage'))}</button>` : lookOn ? `<button type="button" class="btn main" data-x="nolook">${esc(t('Play Without the Shader'))}</button>` : glSetting ? `<button type="button" class="btn main" data-x="gset">${esc(t('Game settings'))}</button>` : oldCopies ? `<button type="button" class="btn main" data-x="dllaside">${esc(t('Move Them Aside'))}</button>` : madeOnly && easy ? `<button type="button" class="btn main" data-x="copysetup">${esc(t('Set Up Your Game Copy'))}</button>` : dllVC && !oldVulkan ? `<button type="button" class="btn main" data-x="vcredist">${esc(t('Get Visual C++'))}</button>` : dllDX ? `<button type="button" class="btn main" data-x="dxruntime">${esc(t('Get DirectX'))}</button>` : python ? `<button type="button" class="btn main" data-x="python">${esc(t('Get Python'))}</button>` : toolRan ? `<button type="button" class="btn main" data-x="pickexe">${esc(t('Set Game Executable'))}</button>` : usage ? `<button type="button" class="btn main" data-x="opts">${esc(t('Launch options'))}</button>` : goBack ? `<button type="button" class="btn main" data-x="goback">${esc(tf('Go Back to {version}', { version: goBack }))}</button>` : devGone ? goneButton('btn', t('Report to the Developer'), devGone) : noReports(a) ? '' : a ? `<button type="button" class="btn${gameOwn ? ' main' : ''}" data-x="report">${esc(t('Report to the Developer'))}</button>` : `<button type="button" class="btn" data-x="copy">${esc(t('Copy details'))}</button>`, plainExit ? `<button type="button" class="btn" data-x="mine">${esc(t('I Closed It Myself'))}</button>` : '', `<button type="button" class="btn" data-x="no">${esc(t('Close'))}</button>`])}</div>`, async (x, close) => {
    // In a pack, the game that ran, not the pack.
    if (x.dataset.x === 'copysetup') {
      const played = p.game || p.id;
      close();
      forgetSetup(played);
      if (played === p.id) return setupModal(played);
      // A game of a pack can have no files of its own to ask for: the pack's setup has them.
      await loadSetup(played);
      const own = S.setup[played] && S.setup[played].needs;
      if (!own) forgetSetup(p.id);
      return setupModal(own ? played : p.id);
    }
    if (x.dataset.x === 'dllaside') { try { const moved = await invoke('dll_aside', { id: p.id }); close(); toast(moved.length ? tf('Moved aside: {files}. Press Play to try it.', { files: moved.join(', ') }) : t('Nothing needed moving.')); } catch (e) { fail(e); } }
    if (x.dataset.x === 'fastgpu') { try { await invoke('prefer_fast_gpu', { id: p.id }); close(); toast(t('It starts on the faster graphics card from now on. Press Play to try it.')); } catch (e) { fail(e); } }
    if (x.dataset.x === 'mine') {
      const q = Object.assign({}, (S.settings.ui || {}).quiet_exits || {});
      q[p.id] = [...new Set([...(q[p.id] || []), Number(p.code)])];
      await saveUi({ quiet_exits: q }, true);
      close();
      toast(t('Got it. When it closes this way again, there\'s no crash window.'));
    }
    if (x.dataset.x === 'copy') { try { await navigator.clipboard.writeText(details); toast(t('Copied.')); } catch (e) { toast(t('Couldn\'t copy.'), true); } }
    if (x.dataset.x === 'folder') invoke('open_folder', { id: p.id }).catch(fail);
    if (x.dataset.x === 'trouble') { close(); return troubleshootModal(p.id, codeShown); }
    if (x.dataset.x === 'sac') invoke('open_app_control').catch(fail);
    if (x.dataset.x === 'pickexe') { close(); const el = document.createElement('i'); el.dataset.id = p.id; el.dataset.act = 'setexe'; return act(el, new Event('click')); }
    if (x.dataset.x === 'opts') { close(); launchOptions(p.id); }
    if (x.dataset.x === 'gset') { close(); S.nextTab = 'settings'; go('game', p.id); }
    if (x.dataset.x === 'dotnet') invoke('open_url', { url: dotnetUrl }).catch(fail);
    if (x.dataset.x === 'python') invoke('open_url', { url: S.os === 'linux' ? 'https://www.python.org/downloads/source/' : 'https://www.python.org/downloads/windows/' }).catch(fail);
    if (x.dataset.x === 'manage') { close(); S.nextTab = 'installed'; go('game', p.id); }
    if (x.dataset.x === 'nolook') { close(); if (!S.looks[p.id] || S.looks[p.id] === 'loading') S.looks[p.id] = { look: g.look, amount: g.look_amount }; await setLook(p.id, ''); playGame(p.id); }
    if (x.dataset.x === 'vcredist') { close(); installVcredist(); }
    if (x.dataset.x === 'dxruntime') invoke('open_url', { url: 'https://www.microsoft.com/en-us/download/details.aspx?id=35' }).catch(fail);
    if (x.dataset.x === 'geproton') { close(); geInstall(); }
    if (x.dataset.x === 'clearopts') { try { S.library[p.id] = await invoke('set_game_options', { id: p.id, args: '', autoUpdate: null }); close(); toast(t('Cleared. Press Play to start it.')); } catch (e) { fail(e); } }
    if (x.dataset.x === 'gdr') {
      const dir = await pickFile({ title: t('Pick your game files'), directory: true }).catch(fail);
      const path = dir && (typeof dir === 'string' ? dir : dir.path);
      if (!path) return;
      let root = path;
      try { root = await invoke('game_root', { dir: path, need }); } catch (e) { /* use what was picked */ }
      if (!root) return toast(tf('{file} isn\'t in that folder or the ones inside it. Pick the folder with your copy of the game.', { file: need.join(', ') }), true);
      const cur = String((S.library[p.id] || {}).args || '').replace(new RegExp(`${rootFlag}[ =]("[^"]*"|\\S+)`, 'g'), '').trim();
      try { S.library[p.id] = await invoke('set_game_options', { id: p.id, args: `${cur} ${rootFlag} "${root}"`.trim(), autoUpdate: null }); close(); toast(t('Saved. Press Play to start it.')); } catch (e) { fail(e); }
    }
    if (x.dataset.x === 'goback' && goBack) { close(); startInstall(p.id, undefined, goBack).catch(fail); return; }
    if (x.dataset.x === 'ghreport') {
      const note = String(($('#c-note', m) || {}).value || '').trim();
      // The graphics card, if the PC answers quickly; the report goes without it otherwise.
      const pc = await Promise.race([invoke('pc_specs').catch(() => null), new Promise((r) => setTimeout(() => r(null), 3000))]);
      const url = ghCrashUrl({ reason: `${g.name} closed with code ${codeSent}`, note, version: S.version,
        os: `${OS_NAME[S.os] || S.os}${pc && pc.osver ? ` ${pc.osver}` : ''}${S.arch ? ` (${S.arch})` : ''}`, gpu: pc && pc.gpu,
        game: `${g.name} ${g.tag || ''} (${p.id})`.replace(/\s+/g, ' '), exit: `Closed with code ${codeSent} after ${p.secs} s`,
        file: log && log[0], text: log && log[1], home: S.homeDirs });
      invoke('open_url', { url }).then(() => toast(t('The report is filled in. Attach the full log, then submit it on the page.'))).catch(fail);
    }
    if (x.dataset.x === 'report' && a) {
      // A new issue on the game's own page, filled in: what happened, the versions and the end of its log.
      const note = String(($('#c-note', m) || {}).value || '').trim();
      const tail = log ? String(log[1]).split('\n').slice(-40).join('\n').slice(-1800) : '';
      const title = `Crash: closed with code ${codeSent} after ${p.secs} s`;
      const body = [note ? `**What happened:** ${note}` : '**What happened:** ', '', `- Game: ${g.name} ${g.tag || ''}`, `- System: ${OS_NAME[S.os]} (${S.arch || ''})`, `- Started from RecompLauncher ${S.version}`, `- Closed with code ${codeSent} after ${p.secs} s`, ...(tail ? ['', `From ${log[0]}:`, '```', tail, '```'] : [])].join('\n');
      // SourceForge, or a report link from the catalog: its page, with the details on the clipboard.
      if (isSF(a.repo) || /^https:\/\//i.test(String(a.report_url || ''))) {
        try { await navigator.clipboard.writeText(`${title}\n\n${body}`); } catch (e) { /* the window has the details anyway */ }
        invoke('open_url', { url: reportUrl(a) }).then(() => toast(t('The details are copied. Paste them on the page that opened.'))).catch(fail);
        return;
      }
      const q = isLab(a.repo) ? `?issue[title]=${encodeURIComponent(title)}&issue[description]=${encodeURIComponent(body)}` : `/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
      const url = (isLab(a.repo) ? repoIssues(a.repo) : repoIssues(a.repo)) + q;
      try { await navigator.clipboard.writeText(details); } catch (e) { /* the page has the details anyway */ }
      invoke('open_url', { url: url.length > 7500 ? repoIssues(a.repo) + (isLab(a.repo) ? '' : '/new') : url }).then(() => toast(t('The details are filled in, and copied too. Add anything you remember, then submit it on the page.'))).catch(fail);
    }
    if (x.dataset.x === 'send') {
      const box = $('#c-note', m);
      const note = ((box || {}).value || '').trim();
      if (note.replace(/\s/g, '').length < 12) { toast(t('Write a sentence about what happened first. It\'s how the developer finds it.'), true); if (box) { box.classList.add('need'); box.focus(); } return; }
      x.disabled = true; x.textContent = t('Sending…');
      try { const r = await invoke('send_report', { id: p.id, message: `Closed with code ${codeSent} after ${p.secs} s.\n\n${note}`, log: log ? log[0] : null, kind: null }); close(); toast(r ? t(r) : t('Sent. Thanks for helping.')); }
      catch (e) { x.disabled = false; x.textContent = t('Send it to Ripalda'); fail(e); }
    }
  }, t('The game closed'));
}

// The player's own name for a game: shown everywhere in the launcher instead of its own.
// Add a recomp by its project's link (GitHub, GitLab, SourceForge, or a Forgejo or Gitea server):
// one the catalog lists opens its page; another is read first (its game, console and art), shown
// to the player to check, then added to the Library.
function githubModal() {
  const m = modal(`<h2>${esc(t('Add a Recomp'))}</h2><p>${esc(t('Paste the link to the recomp\'s project page. GitHub, GitLab, SourceForge and Forgejo or Gitea servers all work.'))}</p>
    <input class="field" id="ghl" type="url" placeholder="https://..." spellcheck="false" autocomplete="off" aria-label="${esc(t('Add a Recomp'))}">
    <p class="err" id="ghe" hidden></p>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Next'))}</button></div>`, async (x, close) => {
    if (x.dataset.x !== 'yes') return;
    const link = $('#ghl', m).value.trim(), err = $('#ghe', m);
    if (!link) return $('#ghl', m).focus();
    x.disabled = true; err.hidden = true;
    const was = x.textContent; x.textContent = t('Reading it…');
    try {
      const r = await invoke('github_lookup', { link, sgdbKey: (S.settings.ui || {}).sgdb_key || null });
      close();
      if (r.known) { toast(tf('{name} is already in the Catalog. Here it is.', { name: r.known.name })); return go('game', r.known.id); }
      gameInfoModal({ link, info: r });
    } catch (e) {
      err.textContent = t(String(e && e.message ? e.message : e)); err.hidden = false;
      x.disabled = false; x.textContent = was;
    }
  }, t('Add a Recomp'));
  const f = $('#ghl', m); f.focus();
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('[data-x="yes"]', m).click(); });
}

// Consoles to pick from: the catalog's, then the usual ones.
const MORE_CONSOLES = [['n64', 'Nintendo 64'], ['x360', 'Xbox 360'], ['xbox', 'Xbox'], ['xseries', 'Xbox Series X|S'], ['xone', 'Xbox One'], ['ps1', 'PlayStation'], ['ps2', 'PlayStation 2'], ['ps3', 'PlayStation 3'], ['ps4', 'PlayStation 4'], ['ps5', 'PlayStation 5'], ['psp', 'PSP'], ['vita', 'PS Vita'], ['gc', 'GameCube'], ['wii', 'Wii'], ['wiiu', 'Wii U'], ['switch2', 'Nintendo Switch 2'], ['switch', 'Nintendo Switch'], ['3ds', 'Nintendo 3DS'], ['ds', 'Nintendo DS'], ['gba', 'Game Boy Advance'], ['gb', 'Game Boy'], ['snes', 'Super Nintendo'], ['nes', 'NES'], ['genesis', 'Sega Genesis'], ['saturn', 'Sega Saturn'], ['dc', 'Dreamcast'], ['pce', 'TurboGrafx-16'], ['mobile', 'Mobile'], ['pc', 'PC']];
function consoleList() {
  const seen = new Set(), out = [];
  for (const o of (S.cat && S.cat.origins) || []) if (!seen.has(o.name.toLowerCase())) { seen.add(o.name.toLowerCase()); seen.add(o.id); out.push([o.id, o.name]); }
  for (const [id, n] of MORE_CONSOLES) if (!seen.has(id) && !seen.has(n.toLowerCase())) { seen.add(id); out.push([id, n]); }
  return out.sort((a, b) => a[1].localeCompare(b[1]));
}
function consoleOptions(cur) {
  return `<option value="">${esc(t('Not sure'))}</option>` + consoleList().map(([id, n]) => `<option value="${esc(id)}"${id === cur ? ' selected' : ''}>${esc(n)}</option>`).join('');
}

// A list under a text field as you type, to pick from instead of guessing the exact name: Up and
// Down then Enter, or a click. `find(q, later)` gives the first list and can send a longer one later.
function suggestBox(input, find, pick) {
  const box = document.createElement('div');
  box.className = 'sugg'; box.hidden = true; box.setAttribute('role', 'listbox');
  input.setAttribute('autocomplete', 'off'); input.setAttribute('aria-autocomplete', 'list');
  input.parentElement.classList.add('sugg-host');
  input.after(box);
  let items = [], at = -1, seq = 0, tmr;
  const draw = () => {
    box.hidden = !items.length;
    box.innerHTML = items.map((x, i) => `<button type="button" role="option" class="sg-it${i === at ? ' on' : ''}" data-i="${i}" aria-selected="${i === at}" tabindex="-1"><b>${esc(x.label)}</b>${x.sub ? `<span>${esc(x.sub)}</span>` : ''}${x.kind ? `<small>${esc(x.kind)}</small>` : ''}</button>`).join('');
  };
  const run = async () => {
    const q = input.value.trim(), my = ++seq;
    if (q.length < 2) { items = []; return draw(); }
    // The longer list can come before the first one is shown (an answer kept from before).
    let late = null, shown = false;
    const got = await find(q, (more) => { if (my !== seq) return; late = more; if (shown && document.activeElement === input) { items = more; draw(); } });
    if (my !== seq || document.activeElement !== input) return;
    shown = true;
    items = late || got || []; at = -1; draw();
  };
  input.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(run, 160); });
  input.addEventListener('keydown', (e) => {
    if (box.hidden || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); at = (at + 1) % items.length; draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); at = at <= 0 ? items.length - 1 : at - 1; draw(); }
    else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); e.stopPropagation(); choose(at); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); items = []; draw(); }
  });
  box.addEventListener('mousedown', (e) => e.preventDefault());
  box.addEventListener('click', (e) => { e.stopPropagation(); const b = e.target.closest('[data-i]'); if (b) choose(+b.dataset.i); });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) { clearTimeout(tmr); seq++; items = []; draw(); } }, 150));
  function choose(i) { const x = items[i]; clearTimeout(tmr); items = []; draw(); seq++; if (x) pick(x); }
}

// Games to pick by a bit of their name: the ones in Discover first (with their console), consoles
// that fit, then SteamGridDB's (with the player's own key).
function gameFinder(key, { consoles = true, sgdbOnly = false } = {}) {
  return async (q, later) => {
    const ql = q.toLowerCase(), words = ql.split(/\s+/).filter(Boolean);
    const fits = (n) => { const l = n.toLowerCase(), ws = l.split(/[^\p{L}\p{N}]+/u).filter(Boolean); return l.includes(ql) || words.every((w) => ws.some((x) => x.startsWith(w))); };
    const seen = new Set(), local = [];
    if (!sgdbOnly) {
      for (const a of (S.cat && S.cat.apps) || []) {
        const n = String(a.game || '').trim();
        if (!n || seen.has(n.toLowerCase()) || !fits(n)) continue;
        seen.add(n.toLowerCase());
        local.push({ label: n, sub: a.origin ? originName(a.origin) : '', game: n, origin: a.origin || '' });
      }
      local.sort((x, y) => (y.label.toLowerCase().startsWith(ql) - x.label.toLowerCase().startsWith(ql)) || x.label.localeCompare(y.label));
    }
    const cons = consoles && !sgdbOnly ? consoleList().filter(([, n]) => fits(n)).slice(0, 2).map(([id, n]) => ({ kind: t('Console'), label: n, origin: id })) : [];
    const first = [...local.slice(0, 6), ...cons];
    if (key) {
      invoke('art_search', { term: q, key }).then((r) => {
        const more = (r || []).filter((x) => x && x.name && !seen.has(String(x.name).toLowerCase())).slice(0, 6)
          .map((x) => ({ kind: 'SteamGridDB', label: String(x.name), sub: x.year ? String(x.year) : '', game: String(x.name), sgdb: x.id }));
        if (more.length) later([...first, ...more]);
      }).catch(() => {});
    }
    return first;
  };
}

// The game's details to check before it's added (`link`) or to change after (`id`): name, which
// game it is (picked from a list as you type), its console and its art (SteamGridDB's, or the
// player's own pictures).
function gameInfoModal({ link, info, id }) {
  const key = (S.settings.ui || {}).sgdb_key || '';
  const cur = { name: info.name || '', game: info.game || '', origin: info.origin || '', cover: info.cover || '', hero: info.hero || '', logo: info.logo || '' };
  // Pictures from this PC picked here, by kind: { src, data }. They're kept with the game.
  const own = {};
  const art = { covers: [], heroes: [], logos: [] };
  const take = (a, fresh) => {
    art.covers = (a && a.covers) || []; art.heroes = (a && a.heroes) || []; art.logos = (a && a.logos) || [];
    for (const [k, list] of [['cover', art.covers], ['hero', art.heroes], ['logo', art.logos]]) {
      if (own[k] && cur[k] === own[k].data) continue;
      if (list.length && (!cur[k] || link || fresh)) cur[k] = artUrl(list[0]);
    }
  };
  take(info.art);
  if (link && !cur.hero) cur.hero = info.hero_default || '';
  const sim = info.similar ? `<div class="gi-sim"><span>${esc(tf('This looks like {name}, which is already in the Catalog.', { name: info.similar.name }))}</span><button type="button" class="btn sm" data-x="similar">${esc(t('See It'))}</button></div>` : '';
  const hint = key ? t('Type a bit of the game\'s name and pick it from the list. Click the cover or background to see all the art, or use your own pictures.')
    : t('Type a bit of the game\'s name and pick it from the list. Click the cover or background to use your own pictures. With your own SteamGridDB key (Settings → Games and folders), art comes by itself.');
  const m = modal(`<h2>${esc(link ? t('Check the Details') : t('Edit Game Info'))}</h2>${sim}
    <div class="gi"><div class="gi-cover" id="gi-cover" data-x="choose" title="${esc(t('Choose Art…'))}"></div>
      <div class="gi-fields">
        <label><span>${esc(t('Name'))}</span><input class="field" id="gi-name" value="${esc(cur.name)}" maxlength="120" spellcheck="false"></label>
        <label><span>${esc(t('Game'))}</span><input class="field" id="gi-game" value="${esc(cur.game)}" maxlength="120" spellcheck="false" placeholder="${esc(t('Type a bit of the game\'s name'))}"></label>
        <label><span>${esc(t('Console'))}</span><select class="field sel" id="gi-origin" aria-label="${esc(t('Console'))}">${consoleOptions(cur.origin)}</select></label>
      </div></div>
    <div class="gi-hero" id="gi-hero" aria-label="${esc(t('Background'))}" data-x="choose" title="${esc(t('Choose Art…'))}"><div class="gi-heroimg" id="gi-heroimg"></div><div class="gi-logo" id="gi-logo"></div></div>
    <p class="muted gi-hint" id="gi-status">${esc(hint)}</p>
    <p class="err" id="gi-err" hidden>${esc(info.art_error || '')}</p>
    <div class="acts grid3"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn" data-x="choose">${esc(t('Choose Art…'))}</button><button type="button" class="btn main" data-x="yes">${esc(link ? t('Add to Library') : t('Save'))}</button></div>`, async (x, close) => {
    const err = $('#gi-err', m);
    const read = () => { cur.name = $('#gi-name', m).value.trim(); cur.game = $('#gi-game', m).value.trim(); cur.origin = $('#gi-origin', m).value; };
    switch (x.dataset.x) {
      case 'similar': close(); return go('game', info.similar.id);
      case 'choose': return artPicker(art, cur, own, { id: id || null, key, game: () => ($('#gi-game', m).value.trim() || $('#gi-name', m).value.trim()) }, () => paint());
      case 'yes': {
        read();
        if (!cur.name) return $('#gi-name', m).focus();
        x.disabled = true;
        // The player's own pictures aren't web addresses: they're kept for the game once it's in.
        const mine = Object.keys(own).filter((k) => own[k] && cur[k] === own[k].data);
        const sent = Object.assign({}, cur);
        for (const k of mine) sent[k] = '';
        try {
          let gid = id;
          if (link) {
            const r = await invoke('add_github', { link, info: sent });
            gid = r.id;
            for (const k of gid ? mine : []) await window.ownArt.save(gid, k, own[k]);
            close();
            await loadCatalog(false);
            if (!r.known && !S.library[r.id]) await saveUi({ saved: Object.assign({}, saved(), { [r.id]: Math.floor(Date.now() / 1000) }) }, true);
            toast(tf('{name} is in your Library. Install it whenever you like.', { name: r.name }));
            go('game', r.id);
          } else {
            // Own pictures don't touch the web art kept for the game (it's there again if they're taken off).
            for (const k of ['cover', 'hero', 'logo']) if (mine.includes(k) || !sent[k]) delete sent[k];
            await invoke('update_mine', { id, info: sent });
            for (const k of mine) await window.ownArt.save(gid, k, own[k]);
            // Web art picked here for a kind that had the player's own picture: that picture steps aside.
            const had = S.library[id] || (S.arts || {})[id] || {};
            for (const k of ['cover', 'hero', 'logo']) if (!mine.includes(k) && sent[k] && sent[k] !== info[k] && had[k + '_file']) await window.ownArt.clear(id, k);
            close();
            await loadCatalog(false);
            render(true);
            toast(t('Saved.'));
          }
        } catch (e) { err.textContent = t(String(e && e.message ? e.message : e)); err.hidden = false; x.disabled = false; }
      }
    }
  }, link ? t('Check the Details') : t('Edit Game Info'));
  // What shows: the player's own picture for a kind until other art is picked here.
  const shown = (k) => { const f = id && (S.library[id] || (S.arts || {})[id] || {})[k + '_file']; return f && cur[k] === (info[k] || '') ? 'local:' + f : cur[k]; };
  function paint() {
    const box = $('#gi-cover', m);
    box.innerHTML = shown('cover') ? pic(shown('cover')) : `<span>${esc(cur.name.slice(0, 2).toUpperCase())}</span>`;
    $('#gi-heroimg', m).innerHTML = shown('hero') ? pic(shown('hero')) : '';
    $('#gi-logo', m).innerHTML = shown('logo') ? pic(shown('logo')) : '';
    $('#gi-hero', m).classList.toggle('empty', !shown('hero'));
  }
  // Art follows the Game name: a new name finds its art on its own (with a SteamGridDB key).
  let looked = (cur.game || cur.name).trim().toLowerCase();
  const status = (txt) => { $('#gi-status', m).textContent = txt; };
  let artSeq = 0;
  const artBy = async (g, sgdb) => {
    if (!key) return;
    const err = $('#gi-err', m), my = ++artSeq;
    err.hidden = true; status(t('Finding art…'));
    try {
      const a = sgdb ? await invoke('art_for', { sgdb, key }) : await invoke('github_art', { game: g, sgdbKey: key });
      if (my !== artSeq) return; // a newer pick is on its way
      take(a, true);
      paint();
      if (!art.covers.length) { err.textContent = t('SteamGridDB has no art under that name. Try the game\'s full name.'); err.hidden = false; }
    } catch (e) { if (my === artSeq) { err.textContent = t(String(e && e.message ? e.message : e)); err.hidden = false; } }
    if (my === artSeq) status(hint);
  };
  const refind = () => {
    const g = ($('#gi-game', m).value.trim() || $('#gi-name', m).value.trim());
    if (!g || g.toLowerCase() === looked) return;
    looked = g.toLowerCase();
    artBy(g);
  };
  $('#gi-game', m).addEventListener('change', refind);
  suggestBox($('#gi-game', m), gameFinder(key), (x) => {
    if (x.origin) { $('#gi-origin', m).value = x.origin; if (window.syncDrops) window.syncDrops(); }
    // A console picked: the bit typed to find it isn't the game's name.
    if (!x.game) { $('#gi-game', m).value = ''; looked = $('#gi-name', m).value.trim().toLowerCase(); return; }
    $('#gi-game', m).value = x.game;
    looked = x.game.toLowerCase();
    artBy(x.game, x.sgdb);
  });
  paint();
  const e = $('#gi-err', m); e.hidden = !info.art_error;
  $('#gi-name', m).focus();
}
// Troubleshoot (Beta): what could keep a game from starting, each with a fix where there is one.
const TS_FIX = {
  locate: [N_('Find Its Folder'), (id) => missingModal(id)],
  dllaside: [N_('Move Them Aside'), async (id) => { const moved = await invoke('dll_aside', { id }); toast(moved.length ? tf('Moved aside: {files}. Press Play to try it.', { files: moved.join(', ') }) : t('Nothing needed moving.')); }],
  setup: [N_('Set Up Your Game Copy'), (id) => { forgetSetup(id); return setupModal(id); }],
  quiet: [N_('Turn It Back On'), async (id) => { const q = Object.assign({}, (S.settings.ui || {}).quiet_exits || {}); delete q[id]; await saveUi({ quiet_exits: q }, true); toast(t('The crash window shows for it again.')); }],
  setexe: [N_('Set Game Executable…'), (id) => actOn(id, 'setexe')],
  reinstall: [N_('Reinstall'), (id) => actOn(id, 'versions')],
  proton: [N_('Open Settings'), () => { S.setTab = 'pc'; go('settings'); }],
  unblock: [N_('Unblock'), async (id) => { const n = await invoke('unblock_game', { id }); toast(tn(n, 'Unblocked 1 file.', 'Unblocked {n} files.')); }],
  vcredist: [N_('Install It'), () => installVcredist()],
  copy: [N_('Pick Your Copy'), (id) => setupModal(id)],
  move: [N_('Move…'), (id) => moveModal(id)],
  files: [N_('Open Its Folder'), (id) => invoke('open_folder', { id })],
  dxruntime: [N_('Get It'), () => invoke('open_url', { url: 'https://www.microsoft.com/en-us/download/details.aspx?id=35' })],
  lookroute: [N_('Try Both Ways'), async (id) => { await invoke('look_reset_route', { id }); toast(t('Done. Press Play to try the Look again.')); }],
  clean: [N_('Try a Clean Start'), async (id) => { await invoke('clean_start_next', { id }); playGame(id); }],
};
// What Troubleshoot can say (from troubleshoot in lib.rs), so they get translated.
const TS_TEXT = [
  N_('Set it up again: RecompLauncher\'s older setup for it couldn\'t be kept'),
  N_('It hasn\'t been built from your copy yet'),
  N_('Press Play and pick your copy. The launcher builds the game from it before it starts.'),
  N_('The game built from your copy isn\'t there anymore'),
  N_('It starts the way you set it up, not the launcher\'s way.'),
  N_('Your game files aren\'t where you pointed it anymore.'),
  N_('It needs files that aren\'t on this PC'),
  N_('Missing: {files}. It needs the Visual C++ runtime, and part of it is missing.'),
  N_('Missing: {files}. It needs the older DirectX runtime (June 2010), which Windows doesn\'t come with.'),
  N_('Missing: {files}. They should come with the game. Reinstall it; if they\'re still missing, its developer needs to know.'),
  N_('Missing: {files}. Install them with your system\'s package manager (the names are a good search), then press Play again.'),
  N_('Its folder is in OneDrive'),
  N_('Games often can\'t run from a folder OneDrive syncs: some files may only be online, and syncing locks them while the game runs.'),
  N_('The shader only tries one way in'),
  N_('Since a start that crashed, its shader goes in through {way} only. If the shader doesn\'t show, let it try both ways again.'),
  N_('Its folder\'s path has letters some games can\'t read'),
  N_('Many recomps can\'t open files in a folder whose path has accents or letters outside English. Move it to a folder with plain letters, like C:\\Recomp Library.'),
  N_('It says something it needs is missing'),
  N_('It says your game files aren\'t the right ones'),
  N_('How it closed last time'),
  N_('Code {code}'),
  // Reports and their answers (the launcher's words, and the website's).
  N_('Tell the developer what happened and when.'),
  N_('Pick how it plays.'),
  N_('Sign in to see your reports.'),
  N_('Sign in to answer.'),
  N_('Your reports couldn\'t be loaded. Try again later.'),
  N_('Your answer didn\'t go through. Try again later.'),
  N_('Sign in to delete your review.'),
  N_('Your review couldn\'t be deleted. Try again later.'),
  N_('Your report is in, but the log couldn\'t be kept.'),
  N_('Logs can be 2 MB at most.'),
  N_('Send the log as a text file, like a .txt or .log.'),
  N_('That\'s a lot at once. Try again later.'),
  N_('That\'s a lot of answers in an hour. Try again a bit later.'),
  N_('That report isn\'t yours, or it\'s gone.'),
  N_('That setting isn\'t a slider.'),
  N_('That isn\'t a number.'),
  N_('That isn\'t a game.'),
  N_('Required files'),
  N_('Shared keys'),
  N_('Choose file'),
  N_('Choose folder'),
  N_('Working…'),
  N_('{ready} of {total} discs selected'),
  N_('{ready} of {total} game files selected'),
  N_('Insert your copies of {game}'),
  N_('Finish choosing this game\'s files in Easy Setup.'),
  N_('Checking the selected files'),
  N_('Files selected.'),
  N_('Your files are set up.'),
  N_('Set this game up from its Easy Setup screen.'),
  N_('That file is already picked for another slot.'),
  N_('That file or folder isn\'t the kind this game asks for here.'),
  // The first line of a pick that isn't one an input takes (inputs.rs not_its_kind); the file
  // kinds follow on the next line.
  N_('That isn\'t something this game reads. It takes one of these files:'),
  N_('That isn\'t something this game reads. It takes a folder, or one of these files:'),
  N_('Close the game or stop setup first.'),
  N_('The selected files changed. Run setup again.'),
  N_('It came with old copies of files Windows has newer ones of'),
  N_('{files}: the game uses these instead of Windows\' newer ones, and may close with "a DLL it needs is too old". Moving them aside fixes that.'),
  N_('Your graphics driver is out of date'),
  N_('Its Vulkan is version {version}; recomps need 1.3 or newer. Update your graphics driver from NVIDIA, AMD or Intel.'),
  N_('Missing: {files}. The game makes them itself from your copy of the game, with its setup. Set up your game copy (or run its setup), then press Play again.'),
  N_('Your Windows user folder\'s name has letters some games can\'t read'),
  N_('Some recomps keep saves and settings in your user folder ({folder}) and can\'t open it when its name has accents or letters outside English. If it closes right away, that may be why: tell its developer.'),
  N_('That\'s a program, not your copy of the game. Pick the game file itself.'),
  N_('That\'s the game\'s own folder, where the launcher installed it. Pick your copy of the game: the disc image or the folder with the original game\'s files.'),
  N_('That\'s the folder the launcher installs games into. Pick your copy of the game: the disc image or the folder with the original game\'s files.'),
  N_('The Visual C++ runtime is out of date'),
  N_('Newer recomps need a newer one than this PC has. Updating it is quick.'),
  N_('The launcher couldn\'t tell which program starts the game.'),
  N_('Cloud saves are paused for now. Your saves on this PC are safe.'),
  N_('Cloud saves are paused while we move them to new storage. Your saves on this PC are safe.'),
  N_('Cloud saves aren\'t available right now. Your saves on this PC are safe.'),
  N_('This save is too big for cloud saves (over 95 MB). It\'s kept on this PC.'),
  N_('It starts {name}, which looks like one of the game\'s tools'),
  N_('It sits in a folder for tools or a setup\'s leftovers ({folder}). Choose the game\'s own program, where its setup installed it.'),
  N_('Windows didn\'t let the launcher write the game\'s files (access denied). An antivirus may be checking them, or the library folder is one Windows protects. Try again in a minute, or pick another library folder in Settings → Games and Folders.'),
  N_('This is a Windows version, and it needs Proton to play on Linux. Settings → General → GE-Proton installs it in one press, then press Play again.'),
  N_('GE-Proton is only made for x86-64 PCs.'),
  N_('GitHub\'s answer about GE-Proton didn\'t make sense. Try again later.'),
  N_('That isn\'t a GitHub or GitLab link. It looks like github.com/owner/name or gitlab.com/group/name.'),
  N_('That isn\'t a GitHub, GitLab or SourceForge link. It looks like github.com/owner/name, gitlab.com/group/name or sourceforge.net/projects/name.'),
  N_('We couldn\'t read that project. Check the link, or make sure it has a release with your builds.'),
  N_('That file isn\'t in this recomp\'s own releases, so it wasn\'t downloaded.'),
  N_('Windows needs your permission to install it. Press the button again and choose Yes when Windows asks.'),
  N_('That isn\'t an N64 ROM. Pick your game\'s .z64, .n64 or .v64 file.'),
  N_('That\'s a picture, document or video, not your copy of the game. Pick the game file itself.'),
  N_('That setting isn\'t a list of keys.'),
  N_('That isn\'t one of its actions.'),
  N_('The GE-Proton download didn\'t have Proton in it.'),
  N_('Its Linux build needs a newer Linux'),
  N_('It was built for a newer system library (glibc) than this Linux has. Its Windows version usually runs fine through Proton: switch to it from the game\'s page, or update your system.'),
  N_('That\'s your game\'s disc image or ROM, not the program that starts it. Pick the recomp\'s own program (usually an .exe in its folder); your copy of the game goes in its setup.'),
  N_('That\'s your game\'s disc image or ROM, not the program that starts it. Pick the recomp\'s own program (usually its app); your copy of the game goes in its setup.'),
  N_('That\'s a compressed file, not a program. Unpack it first, then pick the program inside.'),
  N_('That isn\'t a program. Pick the one that starts the game (usually an .exe, or on Linux the file without an extension or an .AppImage).'),
  N_('That isn\'t a program. Pick the one that starts the game (usually the game\'s app).'),
  N_('That folder is empty. Pick the folder with your copy of the game.'),
  N_('Pick your copy of the Mac game (.app).'),
  N_('That Mac app is a different game.'),
  N_('That folder only has pictures, videos or documents in it. Pick the folder with your copy of the game.'),
  N_('Sign in first.'),
  N_('That isn\'t a recomp.'),
  N_('The website didn\'t take it. Try again later.'),
  N_('Wine tools are for Linux.'),
  N_('Windows games need Proton or Wine on this PC first. Settings → General → GE-Proton installs it in one press.'),
  N_('There\'s no Wine prefix yet. Play a Windows game here once and it\'s made.'),
  N_('Pick a Windows program or installer (.exe or .msi).'),
  N_('That isn\'t one of the Wine tools.'),
  N_('Winetricks needs zenity or kdialog to show its window. Install zenity from your distro\'s packages, then try again.'),
  N_('Winetricks isn\'t on this PC. Install winetricks from your distro\'s packages, then try again.'),
  N_('Play a Windows game here once first: that makes the Wine prefix Winetricks works on.'),
  N_('This Proton\'s own Wine couldn\'t be found.'),
  N_('That folder is already one of its save folders.'),
  N_('That folder is inside one of its save folders, or holds one. Pick folders side by side.'),
  N_('It\'s already in your Library.'),
  N_('No updates in 1 month'),
  N_('No updates in {n} months'),
  N_('No updates in 1 year'),
  N_('No updates in {n} years'),
  N_('This build comes as a Flatpak, and Flatpak isn\'t on this PC. Install Flatpak from your system\'s software center.'),
  N_('This build comes as a Flatpak, and the RecompLauncher Flatpak is not allowed to install it. Allow it with: flatpak override --user --talk-name=org.freedesktop.Flatpak com.recomplauncher.RecompLauncher.'),
  N_('This Flatpak file doesn\'t say which app it holds, so it can\'t be installed. Tell its developer.'),
  N_('Installing its Flatpak for the first time. It can take a few minutes; the game starts when it\'s done.'),
  N_('Unpacking the game into your Recomp Library. This happens once; it starts when it\'s done.'),
  N_('That\'s an AppImage, and on Linux the launcher plays games only from a plain folder. Bring it in with Settings → Bring Your Games, and it\'s unpacked into your Recomp Library.'),
  N_('The launcher couldn\'t unpack this game\'s AppImage, and its release has no other Linux build to use instead. On Linux the launcher plays games only from a plain folder. Pick another version on the game\'s page, or tell its developer.'),
  N_('The launcher couldn\'t unpack this game\'s AppImage, and on Linux it plays games only from a plain folder. Install it again from its page, or bring in another build of it.'),
  N_('Your library folder is on a drive Linux games can\'t play from: it\'s formatted for Windows (exFAT, NTFS or FAT), or set up so programs can\'t run from it. Games there lose their run permission and their links. Pick a library folder on a Linux drive, like your home folder, in Settings → Games and folders.'),
  N_('That\'s inside the launcher\'s own folder. Pick a folder of yours, on any drive.'),
  N_('The launcher can\'t write to that folder. Pick another one.'),
  N_('The launcher isn\'t allowed to write to the library folder. Pick one in your home folder in Settings → Games and Folders.'),
  N_('The drive couldn\'t read or write the game\'s files (a drive error, not the download). Check the drive or memory card is plugged in and healthy, or pick a library folder on another drive in Settings → Games and Folders.'),
  N_('The drive ran out of space while installing. Free some up, or pick a library folder on another drive in Settings → Games and Folders.'),
  N_('A folder the install was using isn\'t there anymore (a drive was unplugged or renamed, or a network folder dropped). Check the library folder in Settings → Games and Folders and try again.'),
  N_('The GE-Proton download didn\'t match its checksum. Try again.'),
  N_('The Visual C++ runtime is for Windows.'),
  N_('Microsoft\'s download didn\'t answer as expected. Try again later, or get it from microsoft.com.'),
  N_('The installer was cancelled.'),
  N_('The Visual C++ installer didn\'t finish. Run it from microsoft.com to see why.'),
  N_('A site took too long to answer. Try again in a minute.'),
  N_('A shader (ReShade) and your own launch options are on. If it won\'t start, try once without them.'),
  N_('A shader (ReShade) is on. If it won\'t start, try once without it.'),
  N_('Almost every Windows recomp needs it.'),
  N_('Antivirus may have taken it out, or the download was cut short.'),
  N_('Close it (check the taskbar and the tray), then press Play.'),
  N_('Extras are on'),
  N_('If it won\'t start, a native Linux build (when there is one) usually runs better.'),
  N_('Install Steam with Proton, or umu-launcher, or Wine, then press Play again.'),
  N_('It looks like a Linux build. Reinstall the game to get its Windows build.'),
  N_('It starts {name}'),
  N_('It\'s a Windows version and Proton isn\'t installed'),
  N_('It\'s a Windows version, run through Proton'),
  N_('Its Linux start script is used'),
  N_('Its first-time setup hasn\'t finished'),
  N_('Its folder can\'t be written to'),
  N_('Its folder is there'),
  N_('Its folder isn\'t there'),
  N_('Many recomps draw with Vulkan. Updating the graphics driver adds it.'),
  N_('Press Play and go through the setup window to the end.'),
  N_('That\'s not a Windows program'),
  N_('The Visual C++ runtime is installed'),
  N_('The Visual C++ runtime isn\'t installed'),
  N_('The drive is nearly full'),
  N_('The game\'s files are in its folder'),
  N_('The launcher can write to its folder'),
  N_('The program it starts isn\'t there'),
  N_('What it printed last time'),
  N_('Windows can block or slow down a program with that mark. Unblock takes it off this game\'s files.'),
  N_('Windows marked it as downloaded from the internet'),
  N_('Your copy of the game checks out'),
  N_('Your copy of the game is there'),
  N_('The launcher can\'t check what\'s in it for this game. If the game says files are missing, pick the folder or file that holds the whole game.'),
  N_('It starts {name}, which isn\'t the game'),
  N_('That\'s a program from Windows or another app ({folder}), not this game\'s. Choose the game\'s own program.'),
  N_('Your copy of the game isn\'t set yet'),
  N_('Your copy of the game isn\'t the one it reads'),
  N_('Your copy of the game isn\'t there anymore'),
  N_('Your graphics driver doesn\'t have Vulkan'),
  N_('Your copy of the game may be incomplete'),
  N_('Its size isn\'t one a full dump of the cartridge has. If the game won\'t start, try another copy of your own cartridge.'),
  N_('The shader didn\'t start last time'),
  N_('ReShade didn\'t load in this game, so its shader can\'t show. Play it without the shader.'),
  N_('ReShade didn\'t load in this game. The next time it starts, the shader tries another way in.'),
  N_('Your own launch options are on. If it won\'t start, try once without them.'),
  N_('{error}. Games often can\'t save or set up in protected folders like Program Files.'),
  N_('{gb} GB free. Some games need room for saves and shader caches.'),
  N_('{name} is already open'),
  N_('{path} can\'t be found. Maybe it\'s on a drive that isn\'t connected, or it was moved.'),
];
function actOn(id, a) { const el = document.createElement('i'); el.dataset.id = id; el.dataset.act = a; return act(el, new Event('click')); }
const TS_ICON = { ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', warn: '<path d="M12 8v5M12 16.5v.01"/><path d="M10.3 3.9 2.6 17.5a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>', bad: '<path d="m7 7 10 10M17 7 7 17"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>' };
async function troubleshootModal(id, lastCode) {
  // How it closed last time this session (for checks that only matter after that kind of exit).
  const raw = (S.lastExit || {})[id];
  const name = (libApp(S.library[id] || { id, name: id }) || {}).name || id;
  let checks = null;
  const draw = () => {
    const box = $('#ts-list', m);
    if (!box) return;
    if (!checks) { box.innerHTML = `<p class="muted">${esc(t('Checking…'))}</p>`; return; }
    box.innerHTML = checks.map((c, i) => `<div class="ts-row ${c.level}"><span class="ts-ic"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TS_ICON[c.level] || ''}</svg></span>
      <div class="ts-k"><b>${esc(tf(c.title, c.v))}</b>${c.detail ? `<span class="${c.title === 'What it printed last time' ? 'ts-out' : ''}">${esc(c.title === 'What it printed last time' ? c.detail : tf(c.detail, c.v))}</span>` : ''}</div>
      ${c.fix && TS_FIX[c.fix] ? `<button type="button" class="btn sm${c.level === 'bad' ? ' main' : ''}" data-x="fix" data-i="${i}">${esc(t(TS_FIX[c.fix][0]))}</button>` : ''}</div>`).join('');
  };
  const run = async () => { checks = null; draw(); try { checks = await invoke('troubleshoot', { id, code: Number.isFinite(Number(raw)) && raw !== undefined && raw !== null ? Number(raw) : null }); } catch (e) { checks = [{ level: 'bad', title: String(e && e.message ? e.message : e), detail: '', fix: '' }]; }
    // What setup would say about the copy, which can start with the plain copy's code (stepsSaid).
    checks.forEach((c) => { c.detail = String(c.detail || '').replace(/^CONVERT\|/, ''); });
    if (lastCode) checks.push({ level: 'info', title: 'How it closed last time', detail: 'Code {code}', v: { code: lastCode }, fix: '' });
    // The player said they close it themselves with some codes: shown, and undone here.
    const quiet = ((S.settings.ui || {}).quiet_exits || {})[id] || [];
    if (quiet.length) checks.push({ level: 'info', title: N_('The crash window is off for some of its exits'), detail: N_('You said you closed it yourself when it closed with code {code}.'), v: { code: quiet.join(', ') }, fix: 'quiet' });
    // Problems first, what it printed last.
    const rank = (c) => (c.title === 'What it printed last time' ? 9 : { bad: 0, warn: 1, info: 2, ok: 3 }[c.level] ?? 4);
    checks = checks.map((c, i) => [c, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map((x) => x[0]); draw(); };
  const m = modal(`<div class="ts-h"><h2>${esc(tf('Troubleshoot {name}', { name }))}</h2><span class="bh-tag">${esc(t('Beta'))}</span></div>
    <p class="muted">${esc(t('What could keep it from starting, and a fix where there is one.'))}</p>
    <div class="ts-list" id="ts-list"></div>
    <div class="acts grid2"><button type="button" class="btn" data-x="again">${esc(t('Check Again'))}</button>${noReports(byId(id)) ? '' : `<button type="button" class="btn main" data-x="send">${esc(t('Send to the Developer'))}</button>`}</div>`, async (x, close) => {
    if (x.dataset.x === 'again') return run();
    if (x.dataset.x === 'fix') { const c = checks[Number(x.dataset.i)]; close(); try { await TS_FIX[c.fix][1](id); } catch (e) { fail(e); } return; }
    if (x.dataset.x === 'send') {
      const text = (checks || []).map((c) => { const f = (x) => String(x).replace(/\{(\w+)\}/g, (k, n) => (c.v && n in c.v ? c.v[n] : k)); return `[${c.level}] ${f(c.title)}${c.detail ? ': ' + f(c.detail).replace(/\s+/g, ' ').slice(0, 300) : ''}`; }).join('\n');
      S.betaFb = Object.assign({ kind: 'bug', area: 'Playing a game', mood: '', text: '', contact: '', attach: true, sent: false, busy: false, game: '' }, S.betaFb || {}, { kind: 'bug', area: 'Playing a game', sent: false, text: (t('It won\'t start. Troubleshoot found:') + '\n' + text).slice(0, 1800) });
      S.reportGame = id;
      close();
      return setSection('report');
    }
  }, tf('Troubleshoot {name}', { name }));
  m.querySelector('.modal').classList.add('ts');
  draw();
  run();
}

// A SteamGridDB picture: { url, thumb } (older answers: just the address).
const artUrl = (x) => (typeof x === 'string' ? x : (x && x.url) || '');
const artThumb = (x) => (typeof x === 'string' ? x : (x && (x.thumb || x.url)) || '');
// Columns for a grid of n that never leave one alone on the last row.
const evenCols = (n, tries) => tries.find((c) => n <= c || n % c !== 1) || tries[0];

// Every cover, background and logo SteamGridDB has for the game, to pick from, and the player's
// own pictures from this PC. Another name can be looked up (a bit of it is enough).
function artPicker(shared, cur, own, opt, done) {
  // Art looked up here under another name is used only with Use These.
  const art = { covers: shared.covers || [], heroes: shared.heroes || [], logos: shared.logos || [] };
  let seq = 0;
  const sel = { cover: cur.cover, hero: cur.hero, logo: cur.logo };
  const yours = Object.assign({}, own);
  const KS = { cover: ['covers', N_('Covers ({n})')], hero: ['heroes', N_('Backgrounds ({n})')], logo: ['logos', N_('Logos ({n})')] };
  let tab = 'cover';
  const m = modal(`<h2>${esc(t('Choose Art'))}</h2>
    ${opt.key ? `<div class="ap-search"><input class="field" id="ap-q" type="search" value="${esc(opt.game() || '')}" spellcheck="false" placeholder="${esc(t('Look up another name…'))}" aria-label="${esc(t('Look up another name…'))}"></div>` : ''}
    <div class="seg ap-tabs" role="radiogroup" aria-label="${esc(t('Choose Art'))}">${Object.keys(KS).map((k) => `<button type="button" role="radio" data-x="tab" data-k="${k}"></button>`).join('')}</div>
    <div class="ap-grid" id="ap-grid"></div>
    <div class="acts grid3"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn" data-x="file">${esc(t('Your Picture…'))}</button><button type="button" class="btn main" data-x="use">${esc(t('Use These'))}</button></div>`, async (x, close) => {
    switch (x.dataset.x) {
      case 'tab': tab = x.dataset.k; return draw();
      case 'pick': sel[tab] = x.dataset.u; return draw();
      case 'mine': if (yours[tab]) sel[tab] = yours[tab].data; return draw();
      case 'file': {
        const p = await pickFile({ title: t('A picture'), directory: false, multiple: false, filters: [{ name: t('Pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }] }).catch(fail);
        if (!p) return;
        try { yours[tab] = await window.ownArt.open(opt.id, tab, typeof p === 'string' ? p : p.path); sel[tab] = yours[tab].data; draw(); } catch (e) { fail(e); }
        return;
      }
      case 'use': {
        Object.assign(cur, sel);
        Object.assign(shared, art);
        for (const k of Object.keys(KS)) { if (yours[k] && sel[k] === yours[k].data) own[k] = yours[k]; else delete own[k]; }
        close(); done();
      }
    }
  }, t('Choose Art'));
  m.querySelector('.modal').classList.add('ap');
  function draw() {
    for (const b of $$('[data-x="tab"]', m)) { const k = b.dataset.k; b.textContent = tf(KS[k][1], { n: (art[KS[k][0]] || []).length + (yours[k] ? 1 : 0) }); b.setAttribute('aria-checked', String(k === tab)); }
    const list = art[KS[tab][0]] || [];
    const g = $('#ap-grid', m);
    g.className = 'ap-grid ' + tab;
    const n = list.length + (yours[tab] ? 1 : 0);
    g.style.setProperty('--cols', evenCols(n, tab === 'cover' ? [5, 4, 6, 3] : tab === 'logo' ? [4, 3, 5] : [2, 3]));
    const mineTile = yours[tab] ? `<button type="button" class="ap-it ap-mine${yours[tab].data === sel[tab] ? ' on' : ''}" data-x="mine" aria-pressed="${yours[tab].data === sel[tab]}">${pic(yours[tab].data)}<small>${esc(t('Yours'))}</small></button>` : '';
    g.innerHTML = n ? mineTile + list.map((x) => { const u = artUrl(x); return `<button type="button" class="ap-it${u === sel[tab] ? ' on' : ''}" data-x="pick" data-u="${esc(u)}" aria-pressed="${u === sel[tab]}">${pic(artThumb(x))}</button>`; }).join('')
      : `<p class="muted">${esc(opt.key ? t('SteamGridDB has none of these for this game. Look up another name, or use your own picture.') : t('Use your own picture, or add your own SteamGridDB key in Settings → Games and folders to get art.'))}</p>`;
  }
  // Another name: picked from SteamGridDB's list as you type, its art in place of what's shown.
  const q = $('#ap-q', m);
  if (q) suggestBox(q, gameFinder(opt.key, { sgdbOnly: true }), async (x) => {
    q.value = x.label;
    const g = $('#ap-grid', m), my = ++seq;
    g.innerHTML = `<p class="muted">${esc(t('Loading…'))}</p>`;
    try { const a = await invoke('art_for', { sgdb: x.sgdb, key: opt.key }); if (my !== seq) return; art.covers = a.covers || []; art.heroes = a.heroes || []; art.logos = a.logos || []; } catch (e) { if (my !== seq) return; fail(e); }
    if (m.isConnected) draw();
  });
  draw();
}

function editInfo(id) {
  const a = byId(id);
  if (!a || !a.custom) return;
  // The list entry's own values (not the player's pictures or name shown over them).
  const web = (k, u) => (a[k] !== undefined ? a[k] : u);
  gameInfoModal({ id, info: { name: web('_name', a.name), game: a.game, origin: a.origin, cover: web('_cov', a.cover), hero: web('_hero', a.hero), logo: web('_logo', a.logo) } });
}
function renameModal(id) {
  const a = libApp(S.library[id] || { id, name: id }), names = Object.assign({}, (S.settings.ui || {}).names);
  const own = a._name !== undefined ? a._name : a.name;
  const m = modal(`<h2>${esc(t('Rename'))}</h2><p>${esc(tf('Shown everywhere in the launcher instead of "{name}". Leave it empty for its own name.', { name: own }))}</p>
    <input class="field" id="rn" type="text" value="${esc(names[id] || '')}" placeholder="${esc(own)}" spellcheck="false" autocomplete="off" maxlength="80" aria-label="${esc(t('Name'))}">
    <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Save'))}</button></div>`, async (x, close) => {
    if (x.dataset.x !== 'yes') return;
    const v = $('#rn', m).value.trim();
    if (v && v !== own) names[id] = v; else delete names[id];
    await saveUi({ names });
    byId(id);
    close();
    toast(v && v !== own ? t('Renamed.') : t('Back to its own name.'));
    render(true);
  }, t('Rename'));
  const f = $('#rn', m); f.focus(); f.select();
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('[data-x="yes"]', m).click(); });
}
function launchOptions(id) {
  const g = S.library[id];
  const m = modal(`<h2>${esc(tf('Launch options for {name}', { name: g.name }))}</h2><p>${esc(t('Added after everything else when the game starts. Put a setting with spaces in quotes.'))}</p><p>${esc(t('To set variables for the game or start it through another program, write them before %command%, like Steam: NAME=value %command% --option, or gamemoderun %command%.'))}</p>
    <input class="field" id="lo" type="text" value="${esc(g.args || '')}" placeholder="--example" spellcheck="false" autocomplete="off" aria-label="${esc(t('Launch options'))}">
    <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Save'))}</button></div>`, async (x, close) => {
    if (x.dataset.x !== 'yes') return;
    try { S.library[id] = await invoke('set_game_options', { id, args: $('#lo', m).value, autoUpdate: null }); close(); toast($('#lo', m).value.trim() ? t('Saved. They\'re used the next time it starts.') : t('Launch options cleared.')); refreshGame(); } catch (e) { fail(e); }
  }, t('Launch options'));
  const f = $('#lo', m); f.focus(); f.select();
  f.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('[data-x="yes"]', m).click(); });
}

// ---------- clicks ----------
async function act(el, e) {
  const a = el.dataset.act, id = el.dataset.id;
  // The Cloud saves switch lives in the Manage tab, and the saves handler only redraws the Saves tab.
  if (a === 'saves-cloud' && S.tab === 'installed' && window.accountAct) { await window.accountAct(a, el); return refreshGame(); }
  if (/^(acc|saves|myrep)-/.test(a) && window.accountAct) return window.accountAct(a, el);
  // Settings > Account > Your Profile (player-card.js).
  if (/^pf-/.test(a) && window.pfAct) return window.pfAct(a, el);
  if (/^beta-/.test(a) && window.moreAct) return window.moreAct(a, el);
  if (a === 'project-association') return changeProject(id);
  if (a === 'adopt' && window.adoptAct) return window.adoptAct(a, el);
  if (/^mig-/.test(a) && window.migrateAct) return window.migrateAct(a, el);
  switch (a) {
    case 'scan-report': e.preventDefault(); e.stopPropagation(); return invoke('open_url', { url: el.dataset.url }).catch(fail);
    case 'open': e.preventDefault(); closeMenu(); return go('game', id, el.closest('.tile') ? el : null);
    case 'back': return back();
    case 'tab': return openTab(el.dataset.tab);
    case 'slide': return showSlide(Number(el.dataset.i));
    case 'slide-step': return showSlide((S.slide || 0) + Number(el.dataset.d));
    case 'shelf': { const sh = el.closest('.shelf'); S.shelf[sh.dataset.shelf] = (S.shelf[sh.dataset.shelf] || 0) + Number(el.dataset.d); return layoutShelves(sh.parentElement); }
    case 'sort': S.find.sort = el.dataset.k; S.find.picked = true; return updateDiscover();
    case 'better-go': return betterGo(id, el.dataset.to);
    case 'better-off': { await saveUi({ better_off: Object.assign({}, (S.settings.ui || {}).better_off || {}, { [id]: el.dataset.to }) }, true); return refreshGame(); }
    case 'disc-by': {
      const k = el.dataset.k || '';
      for (const b of $$('[data-act="disc-by"]')) b.setAttribute('aria-checked', String((b.dataset.k || '') === k));
      pickDiscView(k);
      for (const q of $$('#dq, #dqs')) q.placeholder = byGame() ? t('Search games') : t('Search games, recomps or developers');
      return updateDiscover();
    }
    case 'clear-q': { S.q = ''; const top = el.closest('#dstick'); for (const id of ['dq', 'dqs']) { const q = $('#' + id); if (q) q.value = ''; } const q = $(top ? '#dqs' : '#dq'); if (q) q.focus(); return refreshList('dq'); }
    case 'ds-more': return stickPanel();
    case 'pin': { const p = (S.settings.ui || {}).pins || []; const on = p.includes(id); await saveUi({ pins: on ? p.filter((x) => x !== id) : [...p, id] }); return toast(on ? t('Unpinned.') : t('Pinned to the sidebar.')); }
    case 'fav': { const f = (S.settings.ui || {}).favs || []; const on = f.includes(id); await saveUi({ favs: on ? f.filter((x) => x !== id) : [...f, id] }); toast(on ? t('Removed from Favorites.') : t('Added to Favorites.')); return render(true); }
    case 'update-all': {
      const ids = updateAllGames();
      if (ids.length) toast(updatingLine(ids));
      return;
    }
    case 'easy-skip': {
      // Installed: its switch says what it is now (S.easy, from its mode). Not yet: the tick.
      const on = S.library[parentId(id)] ? S.easy.has(id) : !((S.settings.ui || {}).easy_skip || []).includes(id), name = (byId(id) || S.library[id] || { name: id }).name;
      try { await setEasySkip(id, on); } catch (err) { return fail(err); }
      render(true);
      if (!on) return toast(tf('{name} uses Easy Setup again.', { name }));
      // Installed, it's the Manage tab's switch: said in its words. Before install, how it'll install.
      if (S.library[id]) return toast(tf('Easy Setup is off for {name}. You set it up yourself.', { name }));
      toast(tf('{name} skips Easy Setup: it installs as it comes, and you set it up your own way.', { name }));
      return;
    }
    case 'hold-up': return toggleHold(id);
    case 'free-space': return freeUpSpace(id);
    case 'auto-up': return toggleAutoUpdate(id);
    case 'mods-auto': return toggleModsAuto(id);
    case 'rebuild-up': return toggleRebuildAfterUpdate(id);
    case 'launch-opts': return launchOptions(id);
    case 'rename': return renameModal(id);
    case 'troubleshoot': return troubleshootModal(id);
    case 'edit-info': return editInfo(id);
    case 'proxy-save': return saveProxy('custom');
    case 'move-listing': return moveListing(id, el.dataset.to);
    case 'dlss-remove': try { await invoke('dlss_remove'); S.dlssState = { applies: true, have: false }; toast(t('NVIDIA DLSS file removed.')); if (S.view === 'settings') setSection('library', false); } catch (e) { fail(e); } return;
    case 'umu-repair': try { toast(t(await invoke('umu_repair'))); S.protonNow = await invoke('proton_now').catch(() => S.protonNow); if (S.view === 'settings') setSection(S.setTab); } catch (e) { fail(e); } return;
    case 'lb-find': return launchboxSet(null);
    case 'lb-pick': { const p = await pickFile({ title: t('LaunchBox\'s folder'), directory: true }).catch(fail); if (p) await launchboxSet(typeof p === 'string' ? p : p.path); return; }
    case 'lb-forget': await saveUi({ launchbox_dir: '' }); toast(t('LaunchBox folder removed.')); if (S.view === 'settings') setSection(S.setTab, false); return;
    case 'sgdb-save': { const v = ($('#sgdb-key') || {}).value || ''; await saveUi({ sgdb_key: v.trim() }); return toast(v.trim() ? t('Saved. Games you add from GitHub get art now.') : t('Key removed.')); }
    case 'build': return changeBuild(id);
    case 'gh-add': return githubModal();
    case 'recomp-req': return requestModal();
    case 'setup': return setupModal(id);
    // The Reviews card: All Reviews, and a long note opened in place.
    case 'rep-all': return reviewsModal(id);
    case 'rep-open': {
      const note = el.previousElementSibling;
      const open = note.classList.toggle('open');
      el.textContent = open ? t('Show less') : t('Show more');
      return;
    }
    case 'reopen-setup': return setupModal(id);
    case 'setup-cancel': {
      cancelSetup(id);
      if (SU.el && SU.id === id) { SU.el.remove(); SU.el = null; }
      forgetSetup(id);
      loadSetup(id);
      render(true);
      if (S.view === 'game') refreshGame();
      const a = byId(id) || { name: (S.library[id] || {}).name || id };
      toast(tf('Setup for {name} was cancelled.', { name: a.name }));
      return;
    }
    // A release's page: its games, below the buttons, are where each one is set up and played.
    case 'pick-game': {
      const box = document.getElementById('gp-includes');
      // Away from the release's page (Home's banner): its page, where its games are listed.
      if (!box) return go('game', id);
      box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
      box.classList.remove('inc-flash'); void box.offsetWidth; box.classList.add('inc-flash');
      const first = box.querySelector('[data-act="open"], a, button');
      if (first) first.focus({ preventScroll: true });
      return;
    }
    case 'to-update': return toPageUpdate();
    case 'addlib': return addToLibrary(id);
    case 'libview': {
      const wide = !libWide();
      S.settings.ui = Object.assign({}, S.settings.ui, { lib_view: wide ? 'wide' : '' });
      saveUi({ lib_view: wide ? 'wide' : '' }, true);
      const l = $('#llist');
      if (!l) return render(true);
      const b = $('.ts-view');
      if (b) { b.innerHTML = wide ? VIEW_WIDE : VIEW_COVERS; b.title = b.ariaLabel = wide ? t('Show covers') : t('Show wide tiles'); }
      l.classList.toggle('wide', wide);
      l.innerHTML = libraryGrid();
      evenGrids(l);
      fitTitles(l);
      l.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
      return;
    }
    case 'tag': S.find = Object.assign({}, S.find, { tag: el.dataset.tag }); S.q = ''; return go('discover');
    case 'clear-tag': S.find = Object.assign({}, S.find, { tag: '' }); return render(true);
    case 'unsave': return removeFromLibrary(id);
    case 'hide': return hideGame(id);
    case 'unhide': toast(t('It shows in the Catalog again.')); return unhideGame(id);
    case 'hidden-list': return hiddenModal();
    case 'ig-go': return igGo(el.dataset.id);
    case 'sp-go': return invoke('open_url', { url: `${SITE}/api/spons.php?go=${encodeURIComponent(el.dataset.id)}` }).catch(fail);
    case 'skip-ver': {
      const id = el.dataset.id, tag = S.updates[id];
      if (!tag) return;
      await saveUi({ skip_ver: Object.assign({}, (S.settings.ui || {}).skip_ver, { [id]: tag }) }, true);
      delete S.updates[id];
      S.recent = S.recent.filter((r) => r.id !== id);
      toast(tf('{name} stays on the version it has. You\'ll hear about the next one.', { name: (S.library[id] || {}).name || id }));
      renderSide();
      return render(true);
    }
    case 'ui-toggle':
      return saveUi({ [el.dataset.k]: !(S.settings.ui || {})[el.dataset.k] });
    // Easy Setup in Settings, for new games (stored the other way round, as easy_skip_all). Turning
    // it off asks first: it's how the launcher sets games up. Games already installed keep their
    // own mode either way, and a game installed while it's off takes it as its own.
    case 'easy-all': {
      const off = !(S.settings.ui || {}).easy_skip_all;
      if (off && !(await askEasyAllOff())) return;
      return saveUi({ easy_skip_all: off });
    }
    // Add Found Games to the Library (stored the other way round, as found_lib_off): the Library
    // follows at once, not at the next look.
    case 'found-lib':
      await saveUi({ found_lib_off: !(S.settings.ui || {}).found_lib_off }, true);
      await addOwned();
      return render(true);
    // Show Game Names: the desktop shortcuts and Steam entries already made change pictures too.
    case 'game-names': return saveUi({ game_names: !(S.settings.ui || {}).game_names }).then(refreshShortcutArt);
    case 'dl-slow': return saveUi({ dl_slow_play: (S.settings.ui || {}).dl_slow_play === false }).then(sendLimits);
    case 'side-show': { const h = new Set((S.settings.ui || {}).side_hide || []); h.has(el.dataset.k) ? h.delete(el.dataset.k) : h.add(el.dataset.k); return saveUi({ side_hide: [...h] }); }
    case 'side-move': {
      const keys = sideSections().map((b) => b.dataset.go), i = keys.indexOf(el.dataset.k), j = i + Number(el.dataset.d);
      if (i < 0 || j < 0 || j >= keys.length) return;
      [keys[i], keys[j]] = [keys[j], keys[i]];
      return saveUi({ side_order: keys });
    }
    case 'side-reset': return saveUi({ side_order: [], side_hide: [] });
    case 'genre': e.preventDefault(); S.find.genre = el.dataset.g; if (S.view === 'discover') { S.anim = 'enter-soft'; render(true); } else go('discover'); return;
    case 'see-all': return seeAll(el.dataset.see);
    case 'mine': S.find.mine = !S.find.mine; return updateDiscover();
    case 'libf': S.lib.filter = el.dataset.f; return updateLibrary();
    case 'ver-menu': return verMenu(el);
    case 'follow': return toggleFollow(el.dataset.dev);
    case 'play-pick': { const a = byId(id); return menu(el, [a, ...otherInstalled(a)].map((v) => ({ act: 'play', id: v.id, label: tf('Play {name}', { name: recompName(v) }), icon: 'play' }))); }
    case 'great': S.find.great = !S.find.great; return updateDiscover();
    case 'deck-f': S.find.deckgreat = !S.find.deckgreat; return updateDiscover();
    case 'note-x': return closeNote(el.dataset.n);
    // An info box from Home page: its screen, or closed for good on this PC.
    case 'home-go': return HOME_GO['go:' + el.dataset.v] ? go(el.dataset.v) : null;
    case 'home-close': { const id = Number(el.dataset.id); if (!id) return null; return saveUi({ home_closed: [...homeClosed().filter((x) => x !== id), id].slice(-50) }).then(() => render(true)); }
    case 'note-url': { const u = httpsOnly(el.dataset.url); return u ? invoke('open_url', { url: u }).catch(fail) : null; }
    case 'easy-f': S.find.easy = !S.find.easy; return updateDiscover();
    case 'mp-f': S.find.mp = !S.find.mp; return updateDiscover();
    case 'ended-f': S.find.hideEnded = !S.find.hideEnded; return updateDiscover();
    case 'ended-box': {
      S.endedOpen = !S.endedOpen;
      el.setAttribute('aria-expanded', String(S.endedOpen));
      if (el.nextElementSibling) el.nextElementSibling.classList.toggle('open', S.endedOpen);
      if (S.endedOpen) revealEnded(el);
      return;
    }
    case 'self-steam': return selfToSteam(false);
    case 'steam-sync': return steamSync(false);
    case 'steam-remove': return steamRemoveAll();
    case 'ge-proton': return geInstall();
    case 'use-proton': return useProton(id);
    case 'readme': { S.readmeOpen = !S.readmeOpen; const c = el.closest('.rdm'); if (c) { c.classList.toggle('open', S.readmeOpen); el.setAttribute('aria-expanded', String(S.readmeOpen)); } return; }
    case 'run-say': return window.askRun ? window.askRun(id, (S.library[id] || {}).played_secs || 0, true) : null;
    case 'ver-go': if (S.view === 'game') return switchVersion(id); closeMenu(); return go('game', id);
    // An Update button too (the game's page, Downloads): the version on offer.
    case 'install': return S.library[parentId(id)] && S.updates[parentId(id)] ? updateGame(id) : startInstall(id);
    case 'goback': return startInstall(id, undefined, el.dataset.tag);
    case 'wine-tools': return wineTools();
    case 'have-it': return haveIt(id);
    case 'cancel': return cancelDownload(id);
    case 'dl-pause': return invoke('pause', { id });
    case 'dl-pause-all': return pauseAll();
    // A build on Downloads: stopped (after an update, or started from its page), or taken out of
    // the queue.
    case 'build-cancel': {
      S.buildQ = S.buildQ.filter((x) => x !== id);
      if (S.building === id || (S.setupJobs || {})[id]) cancelSetup(id);
      renderSide();
      return render(true);
    }
    // A build's Open on Downloads: its game's page with the build's window on top. A build that ended
    // between the row being drawn and the click has no window left, so only the page opens.
    case 'build-open': go('game', id); if ((S.setupJobs || {})[id]) setupModal(id); return;
    case 'dl-resume': return resumeDl(id);
    case 'dl-again': return S.running.has(id) ? toast(t('Close the game first.'), true) : resumeDl(id);
    case 'play': return playGame(id);
    case 'stop': return invoke('stop', { id });
    case 'resume': return invoke('resume_game').catch(fail);
    case 'version': return startInstall(id, undefined, el.dataset.tag);
    case 'versions': if (S.view === 'game' && S.arg === id) return showTab('updates'); S.nextTab = 'updates'; return go('game', id);
    case 'mod-install': return installMod(id, el.dataset.full);
    case 'open-plugins': return window.plugOpen(el.dataset.tab);
    case 'mod-src': S.modSrc[id] = el.dataset.v; return refreshGame();
    case 'mod-tab': S.modTab[id] = el.dataset.v; return refreshGame();
    case 'all-sort': allState(id).sort = el.dataset.v; return allLoad(id);
    case 'all-retry': return allLoad(id);
    case 'gb-sort': { const g = gbState(id); g.sort = el.dataset.v; g.q = ''; return gbLoad(id); }
    case 'gb-more': return gbLoad(id, true);
    case 'gb-retry': return gbLoad(id);
    case 'ts-retry': return tsRetry(id);
    case 'gb-open': return gbOpen(id, el.dataset.mod);
    case 'mod-remove': return removeMod(id, el.dataset.full);
    case 'mod-update': return updateMod(id, el.dataset.full);
    case 'mods-folder': return invoke('open_mods', { id }).catch(fail);
    case 'mods': if (S.view === 'game' && S.arg === id) return showTab('mods'); S.nextTab = 'mods'; return go('game', id);
    case 'looks': if (S.view === 'game' && S.arg === id) return showTab('looks'); S.nextTab = 'looks'; return go('game', id);
    case 'news-open': S.nextTab = 'updates'; return go('game', id);
    // The sidebar's and Downloads' Update: on the desktop the update window, already downloading.
    case 'self-update': return S.launcherUpd && !document.body.classList.contains('tv-on') ? updateStart(S.launcherUpd, { auto: true }) : selfUpdate();
    case 'self-upd-open': return S.launcherUpd ? updateStart(S.launcherUpd) : checkLauncher(el);
    case 'about-update': return checkLauncher(el);
    case 'cl-more': S.clShown = (S.clShown || CHANGELOG_STEP) + CHANGELOG_STEP; return setSection('changelog', false);
    case 'pick-copy': return pickCopy(id, !!el.dataset.folder);
    case 'gset': return setGameSetting(id, el.dataset.k, el.dataset.i);
    case 'bindcap': return bindAsk(id, el.dataset.k, Number(el.dataset.a), Number(el.dataset.i));
    case 'bindclear': { const o = bindingOf(id, el.dataset.k), a = o && o.bindings.actions[Number(el.dataset.a)]; if (a) bindSet(id, el.dataset.k, Number(el.dataset.a), a.keys.filter((_, j) => j !== Number(el.dataset.i))); return; }
    case 'bindreset': { try { await invoke('reset_game_bindings', { id, setting: el.dataset.k }); } catch (e) { fail(e); } forgetSetup(id); return loadSetup(id); }
    case 'gadv': { await saveUi({ adv_open: Object.assign({}, (S.settings.ui || {}).adv_open || {}, { [id]: !advOpen(id) }) }, true); if (S.view === 'game' && S.arg === id && $('#g-body')) showTab(S.tab); else render(true); return; }
    case 'look': return setLook(id, el.dataset.look);
    case 'gaction': {
      const run = async () => { try { const r = await invoke('game_action', { id, action: el.dataset.k }); if (r) toast(t(r)); } catch (err) { fail(err); } };
      if (!el.classList.contains('danger')) return run();
      const what = el.closest('.set-row').querySelector('b').textContent;
      modal(`<h2>${esc(tf('Clear its {what}?', { what: what.toLowerCase() }))}</h2><p>${esc(el.closest('.set-row').querySelector('span').textContent)}</p>
        <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Keep it'))}</button><button type="button" class="btn danger" data-x="yes">${esc(t('Clear'))}</button></div>`,
        (x, close) => { close(); if (x.dataset.x === 'yes') run(); }, t('Clear'));
      return;
    }
    case 'menu': return openGameMenu(el, id);
    case 'edition': { const ed = editionsFor(id); if (ed) editionPage(id, ed, true); return; }
    case 'folder': try { await invoke('open_folder', { id: id || null, path: el.dataset.path || null }); } catch (err) { fail(err); } return;
    case 'app-menu': try { await invoke('desktop_shortcut', { id, menu: true }); toast(tf(S.os === 'windows' ? '{name} is in your Start menu.' : '{name} is in your app menu.', { name: S.library[id].name })); } catch (err) { fail(err); } return;
    case 'desktop': try { await invoke('desktop_shortcut', { id }); toast(tf('{name} is on your desktop.', { name: S.library[id].name })); } catch (err) { fail(err); } return;
    case 'steam': return addToSteam(id, false);
    case 'shots': S.shotsGame = id || ''; return go('shots');
    case 'shots-game': S.shotsGame = el.dataset.g; S.anim = 'enter-soft'; return render(true);
    case 'shot-open': return viewShot(Number(el.dataset.i));
    case 'about': return aboutModal();
    case 'set-tab': return setSection(el.dataset.k);
    case 'devshot': return devShotView(el.dataset.id, Number(el.dataset.i));
    case 'dl-clear': return saveUi({ [el.dataset.k]: Math.floor(Date.now() / 1000) });
    case 'rel': return toggleRel(el);
    // The Stable Only pick on the Updates tab: the list redraws through the same tab, so the
    // drawers keep their open state (S.relOpen) and only the rows change.
    case 'rel-channel': await setStableOnly(id, !!el.dataset.on); return showTab(S.tab);
    case 'upd-game': S.nextTab = 'updates'; S.toTabs = true; return go('game', id);
    case 'reset': return resetModal(el.dataset.k);
    case 'export-logs': {
      if (el.disabled) return;
      el.disabled = true;
      // The full path: the zip lands in Downloads on a PC with no desktop folder.
      try { const p = await invoke('export_logs'); toast(tf('Saved {file}.', { file: p })); } catch (err) { fail(err); } finally { el.disabled = false; }
      return;
    }
    case 'dev-add': return devAdd();
    case 'dev-open': S.nextTab = 'dev'; return go('game', id);
    case 'dev-check': return devCheck(id, true);
    case 'dev-copy-json': try { await navigator.clipboard.writeText((S.dev[id] || {}).converted || ''); toast(t('Copied.')); } catch (err) { toast(t('Couldn\'t copy.'), true); } return;
    case 'dev-starter': try { const f = await invoke('dev_starter', { id }); toast(tf('Made {file}. Fill it in, then press Check again.', { file: baseName(f) })); delete S.dev[id]; return devCheck(id, true); } catch (err) { return fail(err); }
    case 'dev-file': return invoke('open_folder', { id }).catch(fail);
    case 'dev-remove': try { await invoke('uninstall', { id, deleteFiles: false }); delete S.library[id]; delete S.dev[id]; toast(t('Taken out of your Library. Your folder is still there.')); return go('library'); } catch (err) { return fail(err); }
    case 'refresh': return refreshAll();
    case 'tvsize': return saveSettings({ tv_size: el.dataset.k });
    case 'gfx-mode': if ((S.settings.linux_graphics || '') === el.dataset.k) return; await saveSettings({ linux_graphics: el.dataset.k }); return toast(t('Graphics Mode changes the next time the launcher opens.'));
    case 'shots-folder': return invoke('open_shots', { id }).catch(fail);
    case 'shot-g': return viewShot(Number(el.dataset.i), (S.shots[id] || []).map((p) => ({ path: p, game: (S.library[id] || {}).name })));
    case 'shots-root': return invoke('open_shots', { id: null }).catch(fail);
    case 'shots-root-pick': return pickShotsFolder(el);
    case 'shots-root-reset': return setShotsFolder(null, el);
    case 'go-settings': return go('settings');
    case 'shot-share': try { await invoke('copy_screenshot', { path: el.dataset.path }); toast(t('Copied. Paste it into Discord, X, a message or anywhere.')); } catch (err) { fail(err); } return;
    case 'shot-show': return invoke('show_screenshot', { path: el.dataset.path }).catch(fail);
    case 'shot-del': try { await invoke('delete_screenshot', { path: el.dataset.path }); S.allShots = (S.allShots || []).filter((x) => x.path !== el.dataset.path); delete S.shots[id]; render(true); } catch (err) { fail(err); } return;
    case 'backups': return backupsModal(id);
    case 'move': return moveModal(id);
    case 'lib-default': return saveSettings({ library_dir: el.dataset.path, library_dirs: uniq([S.settings.library_dir, ...S.settings.library_dirs].filter((d) => d !== el.dataset.path)) }).then(loadLibs);
    case 'cover': {
      // The player's own picture for the game's cover (a game the launcher has no art for, or a
      // cover they like better). Tall pictures fit best.
      const p = await pickFile({ title: t('A picture for the cover'), directory: false, multiple: false, filters: [{ name: t('Pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }] }).catch(fail);
      if (!p) return;
      try { S.library[id] = await invoke('set_cover', { id, path: typeof p === 'string' ? p : p.path }); } catch (err) { return fail(err); }
      byId(id); toast(t('Cover changed.')); return render(true);
    }
    case 'cover-reset': try { S.library[id] = await invoke('set_cover', { id, path: null }); } catch (err) { return fail(err); } byId(id); return render(true);
    case 'hero': {
      // A wide picture behind the game's page.
      const p = await pickFile({ title: t('A picture for the background'), directory: false, multiple: false, filters: [{ name: t('Pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }] }).catch(fail);
      if (!p) return;
      try { S.library[id] = await invoke('set_cover', { id, path: typeof p === 'string' ? p : p.path, hero: true }); } catch (err) { return fail(err); }
      byId(id); toast(t('Background changed.')); return render(true);
    }
    case 'customize': return window.customizeModal && window.customizeModal(id);
    case 'hero-reset': try { S.library[id] = await invoke('set_cover', { id, path: null, hero: true }); } catch (err) { return fail(err); } byId(id); return render(true);
    case 'start-page': { await saveUi({ start_page: el.dataset.k || '' }); return render(true); }
    case 'ui-scale': return setUiScale(Number(el.dataset.k));
    case 'theme': { const k = el.dataset.k; await saveUi({ theme: k === 'light' ? 'light' : '', oled: k === 'oled' }); return render(true); }
    case 'hide-name': { await saveSettings({ hide_name: el.dataset.k || '' }, true); return setSection('network', false); }
    case 'skip-backup': return invoke('skip_backup').catch(() => {});
    case 'check-all': return checkAll();
    case 'check-upd': {
      el.disabled = true;
      // Once a minute at most asks the site; a second press within it reads what was just found.
      const fresh = Date.now() - (S.updCheckedAt || 0) >= 60e3;
      if (fresh) S.updCheckedAt = Date.now();
      const ok = await checkUpdates(fresh);
      el.disabled = false;
      if (ok === true && !Object.keys(S.updates || {}).length) toast(offNow() ? t('Can\'t reach recomplauncher.com right now. Try again in a bit.') : t('Everything is up to date.'));
      return render(true);
    }
    case 'lib-remove': {
      // The games in it stay where they are, and in the Library; new games just don't go there.
      await saveSettings({ library_dirs: S.settings.library_dirs.filter((d) => d !== el.dataset.path) });
      if (Number(el.dataset.n)) toast(t('Removed. The games in it stay in your Library.'));
      return loadLibs();
    }
    case 'lib-add': return addLibrary().then(loadLibs);
    case 'rom-add': return addRomFolder();
    case 'rom-make': return makeConsoleFolders();
    case 'rom-names': return consoleFolderNames();
    case 'rom-remove': await saveSettings({ rom_dirs: (S.settings.rom_dirs || []).filter((d) => d !== el.dataset.path) }); return scanRoms();
    case 'rom-scan': return scanRoms();
    case 'rom-emus': return emuFolders();
    case 'copies': return copiesModal(id);
    case 'tv': return window.enterTV && window.enterTV();
    case 'star': return starModal();
    case 'spt-player': return openPlayer(id);
    case 'spt-custom': return openCustomize();
    case 'spt-again': return supportAgain();
    case 'star-hide': return starHide();
    case 'vcredist': return installVcredist();
    case 'report': S.reportGame = id; return setSection('report');
    case 'report-info': S.reportGame = id; S.reportKind = 'info'; return setSection('report');
    case 'portable-open': return invoke('open_folder', { id: null, path: (S.portableInfo || {}).data }).catch(fail);
    case 'portable-make': {
      const f = await pickFile({ title: t('Where to put the portable copy'), directory: true }).catch(fail);
      const path = f && (typeof f === 'string' ? f : f.path);
      if (!path) return;
      try { const at = await invoke('make_portable', { target: path }); toast(tf('Portable copy made in {folder}. Start RecompLauncher from there.', { folder: at })); invoke('open_folder', { id: null, path: at }).catch(() => {}); } catch (err) { fail(err); }
      return;
    }
    case 'setexe':
      try { if (await chooseProgram(id)) { toast(t('Play starts that program now.')); render(true); } } catch (err) { fail(err); }
      return;
    case 'forget-program':
      try {
        await forgetProgram(id);
        forgetSetup(id);
        await loadSetup(id);
        toast(t('The launcher starts it its own way again.'));
        render(true);
      } catch (err) { fail(err); }
      return;
    case 'uninstall': return confirmUninstall(parentId(id));
    case 'play-reset': return resetPlaytime(id);
    case 'start-with': return playGame(id, (START_WITH[id] || [])[Number(el.dataset.k)]);
    case 'url': e.preventDefault(); return invoke('open_url', { url: el.dataset.url }).catch(fail);
    case 'copy-ids': {
      const ids = S.ids || await invoke('data_ids');
      try { await navigator.clipboard.writeText(`Diagnostics ID: ${ids.usage}\nStats ID: ${ids.stats}`); toast(t('Copied.')); } catch (e) { toast(t('Couldn\'t copy.'), true); }
      return;
    }
    case 'reset-ids': {
      try { S.ids = await invoke('reset_ids'); toast(t('New IDs made')); render(true); } catch (e) { fail(e); }
      return;
    }
    case 'toggle': {
      const k = el.dataset.k;
      // Not set yet: on for handhelds, off otherwise; a press sets the opposite of what shows.
      if (k === 'minimize_playing' || k === 'lighter') { const now = S.settings[k] == null ? !!S.handheld : !!S.settings[k]; await saveSettings({ [k]: !now }); applyLighter(); return; }
      if (k === 'hide_ai' && S.view === 'discover') { saveSettings({ hide_ai: !S.settings.hide_ai }, true); return updateDiscover(); }
      // Sharing: what shows is what's sent (nothing before the player was asked).
      if (k === 'share_usage' || k === 'share_stats') return saveSettings({ [k]: !(S.settings.data_asked && S.settings[k]), data_asked: true });
      if (k === 'auto_install') return saveSettings({ auto_install: !autoInstall() });
      // Turned on: the updates already waiting start now, not at the next check.
      if (k === 'auto_update_all') { await saveSettings({ auto_update_all: !autoUpdateAll() }); if (autoUpdateAll()) checkUpdates(); return; }
      if (k === 'mods_auto_all') { await saveSettings({ mods_auto_all: !modsAutoAll() }); if (modsAutoAll()) autoUpdateAllMods(); return; }
      if (k === 'steam_sync') { await saveSettings({ steam_sync: !S.settings.steam_sync }); if (S.settings.steam_sync) steamSync(false); return; }
      if (k === 'start_at_login') { await startAtLogin(!S.settings.start_at_login); return render(true); }
      // Turned off with the controller itself: its highlight goes too, as it does when the mouse moves.
      if (k === 'pad_desktop') { await saveSettings({ pad_desktop: S.settings.pad_desktop === false }); if (S.settings.pad_desktop === false) padLetGo(); return; }
      return saveSettings({ [k]: !S.settings[k] });
    }
    case 'libdir': {
      const p = await pickFile({ title: t('Where new games install'), directory: true, defaultPath: S.settings.library_dir }).catch(fail);
      if (p) saveSettings({ library_dir: typeof p === 'string' ? p : p.path });
      return;
    }
  }
}

document.addEventListener('click', (e) => {
  // The phone layout answers its own taps (phone.js). Its buttons share names with these (play,
  // install, back), so a tap there would also run the desktop's action.
  if (e.target.closest && e.target.closest('#phone')) return;
  if (!e.target.closest('.menu')) closeMenu();
  if (!e.target.closest('.ds-more-w') && !e.target.closest('.dropmenu') && $('#dstick .ds-panel:not([hidden])')) stickPanel(false);
  const link = e.target.closest('[data-url]:not([data-act])');
  if (link) { e.preventDefault(); invoke('open_url', { url: link.dataset.url }).catch(fail); return; }
  const g = e.target.closest('[data-go]');
  if (g) { e.preventDefault(); if (['home', 'discover', 'soon', 'library', 'achievements', 'downloads', 'shots', 'saves', 'support', 'settings'].includes(g.dataset.go) || g.dataset.go.startsWith('plug:')) { if (g.closest('.side')) { if (g.dataset.go === 'discover') S.find.genre = ''; if (g.dataset.go === 'shots') S.shotsGame = ''; } go(g.dataset.go); } return; }
  const a = e.target.closest('[data-act]');
  if (a && a.tagName !== 'SELECT') { if (a.closest('.menu')) closeMenu(); act(a, e); }
});
document.addEventListener('change', (e) => {
  const s = e.target.closest('select[data-act]');
  if (!s) return;
  if (s.dataset.act === 'tvmonitor') return saveSettings({ tv_monitor: s.value });
  if (s.dataset.act === 'gsel') return setGameSetting(s.dataset.id, s.dataset.k, s.value);
  if (s.dataset.act === 'lang') return setLanguage(s.value);
  if (s.dataset.act === 'clock') return saveUi({ clock: s.value });
  if (s.dataset.act === 'sort-sel') { S.find.sort = s.value; S.find.picked = true; return updateDiscover(); }
  if (s.dataset.act === 'origin') { S.find.origin = s.value; return updateDiscover(); }
  if (s.dataset.act === 'genre-sel') { S.find.genre = s.value; return updateDiscover(); }
  if (s.dataset.act === 'tag-sel') { S.find.tag = s.value; return render(true); }
  if (s.dataset.act === 'show-sel') { S.find.show = s.value; return updateDiscover(); }
  if (s.dataset.act === 'runs-sel') { setRuns(s.value).then(() => updateDiscover()); return; }
  if (s.dataset.act === 'libsort') { S.lib.sort = s.value; saveUi({ lib_sort: s.value }, true).catch(() => {}); return updateLibrary(); }
  if (s.dataset.act === 'liborigin') { S.lib.origin = s.value; return updateLibrary(); }
  render(true);
});
function focusSearch() {
  if (S.view !== 'discover' && S.view !== 'library') go('discover');
  setTimeout(() => { const q = $('#dstick.on #dqs') || $('#dq') || $('#lq'); if (q) { q.focus(); q.select(); } }, 60);
}
document.addEventListener('keydown', (e) => {
  // The setup dialog: Escape closes it, and Tab stays inside it.
  // A question over it (the X's Cancel Setup?) is handled as any dialog is, below.
  if (SU.el && [...document.querySelectorAll('.scrim')].pop() === SU.el) {
    // Its own Escape (the window's listener) already ran: once is enough.
    if (e.key === 'Escape') { if (!e.defaultPrevented) { e.preventDefault(); suDismiss(); } return; }
    if (e.key === 'Tab') {
      const items = $$('button:not([disabled])', SU.el);
      const i = items.indexOf(document.activeElement);
      if (items.length && (i < 0 || (e.shiftKey ? i === 0 : i === items.length - 1))) { e.preventDefault(); items[e.shiftKey ? items.length - 1 : 0].focus(); }
    }
    return;
  }
  // Something over the window (a dialog, the file browser, the setup): keys stay inside it.
  const over = [...document.querySelectorAll('.scrim, .oob')].pop();
  if (over) {
    if (e.key === 'Tab') {
      const items = $$('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]', over).filter((x) => x.offsetParent !== null);
      const i = items.indexOf(document.activeElement);
      if (items.length && (i < 0 || (e.shiftKey ? i === 0 : i === items.length - 1))) { e.preventDefault(); items[e.shiftKey ? items.length - 1 : 0].focus(); }
    } else if (!over.contains(document.activeElement)) {
      const f = $('button:not([disabled])', over);
      if (f) f.focus();
      if (e.key === 'Escape' && e.isTrusted && over.classList.contains('scrim')) over.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
    return;
  }
  const typing = e.target.closest && e.target.closest('input, textarea, select');
  if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'f')) { e.preventDefault(); focusSearch(); }
  else if (e.key === '/' && !typing) { e.preventDefault(); focusSearch(); }
  else if (e.key === 'Escape') {
    // One press does one thing. A dialog this press closed is off the page by now, but the key still
    // came from inside it; a field keeps its own Escape, and a key held down did its thing already.
    const fromDialog = e.target.closest && e.target.closest('.scrim');
    const spent = e.defaultPrevented || e.repeat || typing || fromDialog;
    if ($('.menu')) closeMenu();
    else if ($('#dstick .ds-panel:not([hidden])') && !$('.drop.open')) { stickPanel(false); const m = $('#dstick .ds-more'); if (m) m.focus(); }
    else if (e.target.id === 'dq' || e.target.id === 'dqs' || e.target.id === 'lq') { const id = e.target.id === 'lq' ? 'lq' : 'dq'; e.target.value = ''; if (id === 'dq') { S.q = ''; const o = $(e.target.id === 'dq' ? '#dqs' : '#dq'); if (o) o.value = ''; } else S.lq = ''; refreshList(id); e.target.blur(); }
    // A page with a Back button (a game's, a player's): back, as that button, Alt+Left and a
    // controller's B do. Not under the launcher's own update window.
    else if (!spent && !$('.upd-start') && $('#main [data-act="back"]')) { e.preventDefault(); back(); }
  }
  else if (e.altKey && e.key === 'ArrowLeft') back();
});
document.addEventListener('mouseup', (e) => { if (e.button === 3) back(); });
// Typing in a search redraws only the list under it, so the field keeps its place.
function refreshList(which) {
  const box = which === 'dq' ? $('#dlist') : $('#llist');
  if (!box) return render(true);
  morphList(box, which === 'dq' ? discoverGrid() : libraryGrid());
  if (which === 'dq') { const h = $('.dhead h1'); if (h) h.textContent = S.q.trim() ? t('Search') : S.find.genre ? t(GENRES[S.find.genre]) : t('Catalog'); const c = $('.bigsearch .clear'); if (c) c.hidden = !S.q.trim(); const c2 = $('#dstick .clear'); if (c2) c2.hidden = !S.q.trim(); }
}
let qTimer, tileTimer;
document.addEventListener('input', (e) => {
  const id = e.target.id;
  // The Library's tile size: live while dragging, saved once it settles.
  if (e.target.dataset && e.target.dataset.act === 'tile-size') {
    const v = Number(e.target.value);
    const l = $('#llist'); if (l) flipGrid(l, () => { l.style.setProperty('--tile', v); evenGrids(l); });
    // Kept at once (a redraw while dragging keeps it), saved once it settles.
    S.settings.ui = Object.assign({}, S.settings.ui, { tile: v });
    clearTimeout(tileTimer);
    // Redraw once dragging settles so enlarged covers request their sharper image.
    tileTimer = setTimeout(() => saveUi({ tile: v }), 400);
    return;
  }
  // Typing in Home's search box: on to Discover's search, with what's been typed so far.
  if (id === 'hq') {
    S.q = e.target.value;
    go('discover');
    setTimeout(() => { const q = $('#dq'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 30);
    return;
  }
  if (id === 'dq' || id === 'dqs') { const o = $(id === 'dq' ? '#dqs' : '#dq'); if (o) o.value = e.target.value; }
  if (id === 'dqs') { clearTimeout(qTimer); qTimer = setTimeout(() => { S.q = e.target.value; refreshList('dq'); }, 120); return; }
  if (id !== 'dq' && id !== 'lq') return;
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { if (id === 'dq') S.q = e.target.value; else S.lq = e.target.value; refreshList(id); }, 120);
});
$('#isl').addEventListener('click', () => go('downloads'));
// An open menu is part of the page: it stays open and moves with it as it scrolls. Menus are fixed
// to the window, so they're moved by hand, by as much as the page moved. The part that goes under
// the window's top bar or past the page's bottom edge is hidden, as the page's own content is.
let menuScroll = 0;
function scrollMenus() {
  const main = $('#main'), dy = menuScroll - main.scrollTop;
  menuScroll = main.scrollTop;
  const menus = $$('.menu');
  if (!dy || !menus.length) return;
  const top = $('.topbar').getBoundingClientRect().bottom, bottom = main.getBoundingClientRect().bottom;
  for (const m of menus) {
    // A menu that opens upward (the version list near the bottom) is placed by its bottom edge.
    if (m.style.top) m.style.top = parseFloat(m.style.top) + dy + 'px';
    else if (m.style.bottom) m.style.bottom = parseFloat(m.style.bottom) - dy + 'px';
    const r = m.getBoundingClientRect();
    const cutTop = Math.max(0, top - r.top), cutBottom = Math.max(0, r.bottom - bottom);
    m.style.clipPath = cutTop || cutBottom ? `inset(${cutTop}px 0 ${cutBottom}px 0)` : '';
  }
}
// Past the top of a page, the window's buttons get a bar behind them.
$('#main').addEventListener('scroll', () => {
  scrollMenus();
  const s = $('#main').scrollTop > 10; const bar = $('.topbar'); if (bar.classList.contains('solid') !== s) bar.classList.toggle('solid', s);
  if (S.view === 'discover') stickCheck();
  // While it scrolls, tiles passing under the pointer don't light up (that redraw is what made
  // scrolling stutter); they do again a moment after it stops. Marked on the page itself, not the
  // whole window: with hundreds of tiles, a mark on the window made every one of them be looked
  // at again each time a scroll started and stopped.
  const m = $('#main');
  if (!m.classList.contains('scrolling')) m.classList.add('scrolling');
  clearTimeout(scrollEnd.t); scrollEnd.t = setTimeout(scrollEnd, 160);
}, { passive: true });
function scrollEnd() { $('#main').classList.remove('scrolling'); }
$('#collapse').addEventListener('click', toggleSide);
let mqTimer;
document.addEventListener('input', (e) => {
  if (!e.target.matches('[data-modq]')) return;
  clearTimeout(mqTimer);
  mqTimer = setTimeout(() => {
    S.modQ = e.target.value;
    const at = e.target.selectionStart;
    render(true);
    const f = $('[data-modq]');
    if (f) { f.focus(); f.setSelectionRange(at, at); }
  }, 160);
});
let fitTimer;
addEventListener('resize', () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => { renderSide(); evenGrids($('#main')); layoutShelves($('#main')); fitTitles($('#main')); moveTabPill(); }, 90); });
// The sidebar's width changes the room for everything else.
$('#side').addEventListener('transitionend', (e) => { if (e.propertyName === 'width') { evenGrids($('#main')); layoutShelves($('#main')); fitTitles($('#main')); } });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitTitles($('#main')));
// Pictures that don't load go away (the poster's name shows instead); a logo becomes the title.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  // A small copy that couldn't be had: the full picture instead, once.
  if (img.dataset.orig && img.getAttribute('src') !== img.dataset.orig) { img.setAttribute('src', img.dataset.orig); return; }
  if (img.parentNode && img.parentNode.classList.contains('sl-logo')) return logoFail(img);
  if (img.dataset.fallback) { const h = document.createElement('h1'); h.textContent = img.alt; if (img.dataset.fallback !== '1') h.className = img.dataset.fallback; img.replaceWith(h); } else img.remove();
}, true);

// Right-click: the game's menu on a game, the screenshot's on a screenshot, a short one elsewhere.
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('input, textarea, .md, .logbox, .about p')) return;
  e.preventDefault();
  if (document.querySelector('.scrim, .viewer') || document.body.classList.contains('tv-on')) return;
  const at = { x: e.clientX, y: e.clientY };
  if (e.target.closest('#brand')) return menu(at, [{ act: 'about', label: t('About RecompLauncher'), icon: 'info' }, { act: 'refresh', label: t('Refresh'), icon: 'refresh' }]);
  const shot = e.target.closest('.shot[data-path]');
  if (shot) {
    const p = esc(shot.dataset.path);
    menu(at, [{ act: shot.dataset.act, id: shot.dataset.id || '', label: t('View'), icon: 'shot' }, { act: 'shot-share', label: t('Share (copy the picture)'), icon: 'share' }, { act: 'shot-show', label: t('Show in folder'), icon: 'folder' }, '-', { act: 'shot-del', id: shot.dataset.id || '', label: t('Delete'), cls: 'danger', icon: 'bin' }]);
    $$('.menu button').forEach((b) => { b.dataset.path = shot.dataset.path; b.dataset.i = shot.dataset.i; });
    return;
  }
  const g = e.target.closest('[data-id]');
  const id = g && g.dataset.id;
  if (id && (byId(id) || S.library[id])) return openGameMenu(at, id);
  menu(at, [{ act: 'refresh', label: t('Refresh'), icon: 'refresh' }, { act: 'go-settings', label: t('Settings'), icon: 'gear' }, { act: 'about', label: t('About RecompLauncher'), icon: 'info' }]);
});
$('#brand').addEventListener('click', () => aboutModal());
// The art at the top of a game's page is drawn far wider than some pictures are (a small header,
// or the cover standing in when there's no art). Stretched that much it looks blurry, so it's
// softened into a backdrop instead of shown sharp.
function heroSoft(im) {
  if (!im.matches('.gp-hero>img') || !im.naturalWidth || !im.clientWidth) return;
  im.classList.toggle('soft', im.naturalWidth < im.clientWidth * 0.6);
}
// Pictures fade in as they arrive instead of popping in.
document.addEventListener('load', (e) => { if (e.target instanceof HTMLImageElement) { e.target.classList.add('ld'); LOADED.add(e.target.getAttribute('src')); heroSoft(e.target); } }, true);
// A picture that couldn't be had (the site was busy, the connection dropped) is asked for again a
// little later, a few times, instead of leaving an empty tile until the page is drawn again.
const RETRY_AFTER = [5000, 30000, 75000, 150000];
document.addEventListener('error', (e) => {
  const im = e.target;
  if (!(im instanceof HTMLImageElement) || !im.isConnected) return;
  const src = im.getAttribute('src'), n = Number(im.dataset.tries || 0);
  if (!src || src.startsWith('data:') || n >= RETRY_AFTER.length) return;
  im.dataset.tries = String(n + 1);
  setTimeout(() => { if (im.isConnected && im.getAttribute('src') === src && !(im.naturalWidth > 0)) { im.loading = 'eager'; im.removeAttribute('src'); im.setAttribute('src', src); } }, RETRY_AFTER[n]);
}, true);
// Pictures in a part of the page that was just redrawn: one that's in but was never shown gets shown.
function reviveIn(root) {
  for (const im of (root || document).querySelectorAll('img')) {
    if (im.complete && im.naturalWidth > 0) heroSoft(im);
    if (im.complete && im.naturalWidth > 0 && !im.classList.contains('ld')) { im.classList.add('ld'); LOADED.add(im.getAttribute('src')); }
  }
}
function reviveSoon(root) {
  requestAnimationFrame(() => reviveIn(root));
  setTimeout(() => reviveIn(root), 800);
}
// Coming back from Big Picture mode (the window leaving full screen), a picture can be left waiting
// to load, or loaded but never shown: black covers. Each one is shown if it's in, or loaded now.
window.reviveImages = () => {
  for (const im of document.querySelectorAll('#app img')) {
    if (im.complete && im.naturalWidth > 0) { im.classList.add('ld'); LOADED.add(im.getAttribute('src')); continue; }
    if (im.loading === 'lazy') im.loading = 'eager';
    const src = im.getAttribute('src');
    if (src && im.complete) { im.removeAttribute('src'); im.setAttribute('src', src); }
  }
};
// The same when the window comes back from being minimized or hidden in the tray.
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(window.reviveImages, 300); });

// ---------- a controller on the desktop view ----------
// The D-pad or stick moves a highlight between what's on screen, A presses it, B goes back (or
// closes what's open), X opens a game's menu, LB and RB switch pages, and left and right change a
// list or a slider. Holding Menu still opens Big Picture mode. The mouse takes over when it moves.
const PAD = { el: null };
const PAD_ITEMS = 'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function padLayer() {
  if (SU.el && SU.el.isConnected) return SU.el;
  const m = [...document.querySelectorAll('.menu')].pop();
  if (m) return m;
  return [...document.querySelectorAll('.scrim, .oob')].pop() || $('#app') || document.body;
}
function padTargets(root) {
  return [...root.querySelectorAll(PAD_ITEMS)].filter((el) => {
    // Never the window's own buttons (Close would close the launcher). Not the quick buttons on a
    // cover either (the cover itself is the one to pick), nor a list hidden behind its own button.
    if (/^w-/.test(el.id) || el.closest('[inert], [hidden], #tv, .qpw, [aria-hidden="true"]') || el.matches('.sel-hidden')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden';
  });
}
// Where the highlight starts: a dialog's main button, or the first thing on the page in view.
function padStart(root, list) {
  if (root.id !== 'app') return list.find((el) => el.matches('[aria-selected="true"], .btn.main, [data-x="yes"]')) || list[0];
  const main = $('#main'), box = main ? main.getBoundingClientRect() : null;
  const inView = list.filter((el) => main && main.contains(el) && el.getBoundingClientRect().top >= box.top - 4 && el.getBoundingClientRect().top < box.bottom);
  // A page's main button (Play) first, else the first thing at the top.
  return inView.find((el) => el.matches('.btn.main')) || inView.sort((a, b) => { const p = a.getBoundingClientRect(), q = b.getBoundingClientRect(); return (p.top - q.top) || (p.left - q.left); })[0] || list[0];
}
// The highlight put back on a control, without scrolling to it.
function padMark(el) {
  PAD.el = el;
  el.classList.add('pad-focus');
  if (document.activeElement !== el) el.focus({ preventScroll: true });
}
// A page or a list drawn again while the controller is in use keeps its highlight where it was.
new MutationObserver(() => {
  if (!document.body.classList.contains('pad-nav') || !PAD.el || PAD.el.isConnected || PAD.mending || PAD.lost === PAD.el) return;
  PAD.mending = true;
  requestAnimationFrame(() => {
    PAD.mending = false;
    if (!document.body.classList.contains('pad-nav') || !PAD.el || PAD.el.isConnected) return;
    const root = padLayer(), twin = PAD.sig && padTargets(root).find((el) => padSig(el) === PAD.sig);
    if (twin) padMark(twin); else PAD.lost = PAD.el;
  });
}).observe(document.body, { childList: true, subtree: true });
// What a control is, to find it again once the page is drawn anew.
const padSig = (el) => [el.tagName, el.id, el.dataset.act, el.dataset.id, el.dataset.f, el.dataset.k, el.dataset.go, el.getAttribute('aria-label')].join('|');
function padFocus(el) {
  if (!el) return;
  if (PAD.el && PAD.el !== el) PAD.el.classList.remove('pad-focus');
  PAD.el = el;
  PAD.sig = padSig(el);
  document.body.classList.add('pad-nav');
  el.classList.add('pad-focus');
  el.focus({ preventScroll: true });
  // Into view with room around it (its scroll margin), so the next row shows too. Gliding there,
  // unless the stick is held and the moves come quickly: then each one lands at once.
  const now = performance.now(), quick = now - (PAD.at || 0) < 160;
  PAD.at = now;
  padReveal(el, calm() || quick ? 'auto' : 'smooth');
  if (window.pokeSlow) window.pokeSlow();
}
// What scrollIntoView does, but only in the boxes that scroll (the page, a list, a shelf). A box that
// only clips (the top banner's slides, the setup window) would be scrolled too, and its contents
// left out of place: the banner's slides shifted, the setup window's top cut off.
function padReveal(el, behavior) {
  const cs = getComputedStyle(el);
  const m = { t: parseFloat(cs.scrollMarginTop) || 0, b: parseFloat(cs.scrollMarginBottom) || 0, l: parseFloat(cs.scrollMarginLeft) || 0, r: parseFloat(cs.scrollMarginRight) || 0 };
  // How far the boxes inside have already been told to move it.
  let movedX = 0, movedY = 0;
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const bs = getComputedStyle(box);
    const scrollsY = /auto|scroll/.test(bs.overflowY) && box.scrollHeight > box.clientHeight;
    const scrollsX = /auto|scroll/.test(bs.overflowX) && box.scrollWidth > box.clientWidth;
    if (!scrollsY && !scrollsX) continue;
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    const top = r.top - movedY - m.t - (b.top + box.clientTop), bottom = r.bottom - movedY + m.b - (b.top + box.clientTop + box.clientHeight);
    const left = r.left - movedX - m.l - (b.left + box.clientLeft), right = r.right - movedX + m.r - (b.left + box.clientLeft + box.clientWidth);
    // The nearest edge: up or left when it's past the start, else down or right without passing its start.
    const dy = !scrollsY ? 0 : top < 0 ? top : bottom > 0 ? Math.min(bottom, top) : 0;
    const dx = !scrollsX ? 0 : left < 0 ? left : right > 0 ? Math.min(right, left) : 0;
    if (!dx && !dy) continue;
    box.scrollBy({ left: dx, top: dy, behavior });
    movedX += dx;
    movedY += dy;
  }
}
function padCurrent(root, list) {
  if (PAD.el && PAD.el.isConnected && root.contains(PAD.el) && list.includes(PAD.el)) return PAD.el;
  // Drawn anew under the highlight (a list refreshed): the same control in its new place.
  const twin = PAD.el && !PAD.el.isConnected && PAD.sig && list.find((el) => padSig(el) === PAD.sig);
  if (twin) { padMark(twin); return twin; }
  const a = document.activeElement;
  return a && a !== document.body && root.contains(a) && list.includes(a) ? a : null;
}
// The closest control that way: one in line (the same row or column) before one off to the side.
function padMove(dir) {
  const root = padLayer(), list = padTargets(root);
  if (!list.length) return;
  const cur = padCurrent(root, list);
  if (!cur) return padFocus(padStart(root, list));
  const side = dir === 'left' || dir === 'right';
  // Left and right change a list or a slider in place.
  if (side && cur.matches('select')) {
    const opts = [...cur.options], step = dir === 'right' ? 1 : -1;
    let i = cur.selectedIndex + step;
    while (opts[i] && opts[i].disabled) i += step;
    if (opts[i]) { cur.selectedIndex = i; cur.dispatchEvent(new Event('change', { bubbles: true })); }
    return;
  }
  if (side && cur.matches('input[type="range"]')) {
    if (cur.matches('[data-gslide]')) cur.dispatchEvent(new KeyboardEvent('keydown', { key: dir === 'right' ? 'ArrowRight' : 'ArrowLeft', bubbles: true }));
    else { if (dir === 'right') cur.stepUp(); else cur.stepDown(); cur.dispatchEvent(new Event('input', { bubbles: true })); cur.dispatchEvent(new Event('change', { bubbles: true })); }
    return;
  }
  // A list that is a stop itself scrolls first, and lets go at its end.
  if (!side && cur.matches('.pack-list') && listScroll(cur, dir === 'down' ? 1 : -1)) return;
  const c = cur.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2;
  // First only what's wholly past its edge that way; when nothing is (things that overlap), what's
  // well over that way. Never something beside it in the same column (the sidebar's logo isn't
  // "left" of its buttons).
  const pick = (strict) => {
    let best = null, bestScore = Infinity;
    for (const el of list) {
      if (el === cur || el.contains(cur) || cur.contains(el)) continue;
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      let gap, overlap, cross;
      if (side) {
        if (strict ? (dir === 'right' ? r.left < c.right - 6 : r.right > c.left + 6) : (dir === 'right' ? x <= cx + c.width / 2 : x >= cx - c.width / 2)) continue;
        gap = dir === 'right' ? r.left - c.right : c.left - r.right;
        overlap = Math.min(r.bottom, c.bottom) - Math.max(r.top, c.top);
        cross = Math.abs(y - cy);
      } else {
        if (strict ? (dir === 'down' ? r.top < c.bottom - 6 : r.bottom > c.top + 6) : (dir === 'down' ? y <= cy + c.height / 2 : y >= cy - c.height / 2)) continue;
        gap = dir === 'down' ? r.top - c.bottom : c.top - r.bottom;
        overlap = Math.min(r.right, c.right) - Math.max(r.left, c.left);
        cross = Math.abs(x - cx);
      }
      // Off to the side and far away isn't "that way" (the Sort list's right isn't the size slider
      // at the bottom of the window).
      if (overlap <= 0 && cross > Math.max(220, gap * 1.5 + 120)) continue;
      const score = Math.max(gap, -20) + (overlap > 0 ? cross * 0.3 : 400 + cross * 2);
      if (score < bestScore) { bestScore = score; best = el; }
    }
    return best;
  };
  const best = pick(true) || pick(false);
  if (best) padFocus(best);
}
// After a press that changes the page (or opens or closes a list or a dialog), the highlight
// follows as soon as there's something to put it on: what the page put focus on itself (a list
// that closed gives it back to its button), what opened it, else the new page's start.
function padAfter() {
  let tries = 0;
  const look = () => {
    if (!document.body.classList.contains('pad-nav')) return;
    const root = padLayer(), list = padTargets(root);
    if (PAD.el && PAD.el.isConnected && root.contains(PAD.el) && list.includes(PAD.el)) {
      // Still there: only a page that's still on its way in gets another look.
      if (++tries < 8) setTimeout(look, 70);
      return;
    }
    const a = document.activeElement;
    if (a && a !== document.body && list.includes(a)) return padFocus(a);
    if (PAD.from && PAD.from.isConnected && list.includes(PAD.from) && root.id === 'app') return padFocus(PAD.from);
    // The same page drawn again (a filter picked): the same control in its new place.
    const twin = PAD.sig && list.find((el) => padSig(el) === PAD.sig);
    if (twin) return padFocus(twin);
    if (list.length) return padFocus(padStart(root, list));
    if (++tries < 10) setTimeout(look, 70);
  };
  setTimeout(look, 60);
}
window.deskPad = (b) => {
  if (b === 'up' || b === 'down' || b === 'left' || b === 'right') { PAD.armed = true; padMove(b); return true; }
  const root = padLayer(), list = padTargets(root), cur = padCurrent(root, list);
  if (b === 'a') {
    // A page may already have keyboard focus; wait for a direction before using it with A.
    if (root.id === 'app' && !PAD.armed) return true;
    if (!cur) { padMove('down'); return true; }
    if (cur.matches('input[type="range"], select')) return true;
    if (cur.matches('input:not([type="checkbox"]):not([type="radio"]), textarea')) { cur.focus(); return true; }
    if (root.id === 'app') PAD.from = cur;
    cur.click();
    padAfter();
    return true;
  }
  if (b === 'b') {
    const over = [...document.querySelectorAll('.scrim, .oob')].pop();
    const layer = !!(SU.el || $('.menu') || over);
    // The setup window when it's on top: B does what Escape does there (while it builds, minimize).
    // A question over it (the X's Cancel setup?) gets B as any dialog does.
    if (SU.el && (!over || over === SU.el)) suDismiss();
    else if ($('.menu')) closeMenu();
    else if (over) over.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else if (document.activeElement && document.activeElement.matches('input, textarea')) document.activeElement.blur();
    else if (S.back.length || S.view !== 'home') back();
    // Closing a menu or a dialog: back to what opened it.
    if (layer && PAD.from && PAD.from.isConnected && !$('.menu') && !SU.el) setTimeout(() => { if (PAD.from && PAD.from.isConnected && padLayer().contains(PAD.from)) padFocus(PAD.from); }, 30);
    padAfter();
    return true;
  }
  if (b === 'lb' || b === 'rb') {
    const navs = $$('#side .nav[data-go]').filter((n) => n.offsetParent !== null);
    const i = navs.findIndex((n) => n.dataset.go === S.view);
    const next = navs[(i < 0 ? 0 : i + (b === 'rb' ? 1 : -1) + navs.length) % navs.length];
    if (next) { next.click(); padAfter(); }
    return true;
  }
  if (b === 'x' && cur) {
    // Like A: a game the mouse clicked keeps focus, and X shouldn't open its menu before a direction.
    if (root.id === 'app' && !PAD.armed) return true;
    const g = cur.closest('[data-id]');
    if (g) {
      PAD.from = cur;
      const r = cur.getBoundingClientRect();
      cur.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      setTimeout(() => { const m = $('.menu'); if (m) padFocus(padTargets(m)[0]); }, 60);
    }
    return true;
  }
  return false;
};
// The controller no longer moves around the desktop view (Settings → Controllers): no highlight.
// The page drawn again after the switch gives it back its focus, and without the controller's
// own highlight that focus shows the browser's ring, so the focus goes too.
function padLetGo() {
  PAD.armed = false;
  document.body.classList.remove('pad-nav');
  if (PAD.el) PAD.el.classList.remove('pad-focus');
  PAD.el = null;
  const held = document.activeElement;
  if (held && held !== document.body) held.blur();
}
// The controller lets go: no highlight, and A waits for a direction before it presses anything.
function padRest() {
  PAD.armed = false;
  if (!document.body.classList.contains('pad-nav')) return;
  document.body.classList.remove('pad-nav');
  if (PAD.el) PAD.el.classList.remove('pad-focus');
  PAD.el = null;
}
// The mouse moving again.
document.addEventListener('mousemove', (e) => {
  if (Math.abs(e.movementX) + Math.abs(e.movementY) < 3) return;
  padRest();
}, true);
// A game or another app took over: coming back, a lit Play that A ignores would look broken.
window.addEventListener('blur', padRest);

// The window has no system title bar, so these are its buttons. A Mac has its own (app.css hides these).
const W = T.window.getCurrentWindow();
$('#w-min').addEventListener('click', () => W.minimize());
$('#w-max').addEventListener('click', () => W.toggleMaximize());
// Maximized, the middle button shows two overlapping squares (Restore), like Windows' own.
const MAX_ICON = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>';
const RESTORE_ICON = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="3.5" width="7" height="7" rx="1.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3.8 1.5h5c.9 0 1.7.8 1.7 1.7v5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
async function paintMaxButton() {
  let max = false;
  try { max = await W.isMaximized(); } catch (e) { /* the button stays as it is */ }
  const b = $('#w-max');
  if (!b || b.dataset.max === String(max)) return;
  b.dataset.max = String(max);
  b.innerHTML = max ? RESTORE_ICON : MAX_ICON;
  const label = max ? t('Restore') : t('Maximize');
  b.setAttribute('aria-label', label);
  b.title = label;
}
try { W.onResized(() => paintMaxButton()); } catch (e) { /* older runtime */ }
paintMaxButton();
$('#w-close').addEventListener('click', () => W.close());

// What the core says about each install, and what catchUpInstalls finds the page missed: one way in
// for every page (this one first, then Big Picture's and the phone's), each as a Tauri event would be.
const INSTALL_FNS = [];
function onInstall(fn) { INSTALL_FNS.push(fn); }
window.onInstall = onInstall;
function tellInstall(p) { for (const fn of INSTALL_FNS) { try { fn({ payload: p }); } catch (e) { console.error(e); } } }
T.event.listen('install', ({ payload: p }) => tellInstall(p));
// A page can miss what the core says (Big Picture in Steam's Game Mode, #716): an install it has
// heard nothing about for a few seconds is asked after, and whatever it missed is told as it would
// have been. One that has ended and been forgotten is let go, and the library read again.
const INSTALL_QUIET_MS = 4000;
let catchingUp = false;
async function catchUpInstalls() {
  const now = Date.now();
  // A plugin's download (plugins.js) has its own messages.
  const quiet = Object.keys(S.jobs).filter((id) => !S.jobs[id].held && !S.jobs[id].plug && now - (S.jobs[id].at || 0) > INSTALL_QUIET_MS);
  if (catchingUp || !quiet.length) return;
  catchingUp = true;
  try {
    const list = await invoke('install_jobs');
    const known = {};
    for (const p of list || []) known[p.id] = p;
    let gone = false;
    for (const id of quiet) {
      const j = S.jobs[id], p = known[id];
      // Heard from since it was asked.
      if (!j || (j.at || 0) > now) continue;
      // Said in the trail each time: whether a page really misses messages (and where) is what #716
      // still has to find out.
      if (!p) { invoke('ui_note', { text: `Install ${id}: the page let go of it (was "${j.phase}"; the core no longer has it)` }).catch(() => {}); delete S.jobs[id]; ENDED[id] = Date.now(); gone = true; continue; }
      if (p.phase !== j.phase) invoke('ui_note', { text: `Install ${id}: the page missed "${p.phase}" (it was on "${j.phase}")` }).catch(() => {});
      // Every step after the download is the same phase at 0 bytes: a missed step differs only by it.
      if (p.phase !== j.phase || p.done !== j.done || p.step !== j.step) tellInstall(p);
      else j.at = Date.now();
    }
    if (gone) refreshState().then(() => { render(true); if (window.tvSoon) window.tvSoon(); });
  } catch (e) { /* asked again next time */ } finally { catchingUp = false; }
}
setInterval(catchUpInstalls, 2000);

onInstall(({ payload: p }) => {
  const id = p.id;
  // Paused: stopped where it got to, shown with Resume until the player carries on or cancels.
  if (p.phase === 'paused') {
    const j = S.jobs[id] || {};
    delete S.jobs[id];
    (S.paused = S.paused || {})[id] = { id, phase: 'paused', done: j.done || 0, total: j.total || 0 };
    refreshState().then(() => render(true));
    return;
  }
  if (['done', 'error', 'cancelled'].includes(p.phase)) {
    if (S.paused) delete S.paused[id];
    delete S.jobs[id];
    delete DLSPD[id];
    ENDED[id] = Date.now();
    // Over, one way or another: an update waiting its turn may go now, and its mods' updates.
    setTimeout(pumpUpdates, 0);
    modsFreeAgain(id);
    S.recent = [p].concat(S.recent.filter((r) => r.id !== id)).slice(0, 20);
    // Read again, keeping the old list until the new one is in, so Recent doesn't blink away.
    if (p.phase === 'done') loadDlHist();
    const name = byId(id)?.name || id;
    // The library isn't refreshed yet, so this still says whether it was here before this download.
    const wasInstalled = !!S.library[id];
    // Asked as it started: another version can be on offer by now (Downloads' Try again).
    p.update = !!(S.dlUpdate || {})[id];
    const read = refreshState().then(() => { render(true); if (window.tvSoon) window.tvSoon(); });
    if (p.phase === 'done') {
      // How to reach the saves it keeps to itself is only known after a look at what's installed,
      // and its first Play already needs them for cloud saves. Not while the player is in another
      // game: that look also ends its session, and coming back looks anyway.
      if (S.os === 'android' && !document.hidden) androidSync();
      delete S.updates[id]; delete S.mods[id]; forgetSetup(id); loadNews();
      // What the Updates tab knew of each release was for the build installed before (another
      // version, or Change Build to the Linux or Windows one): the tab asks again for this one.
      S.updInfo = {};
      // A paused update was for the version this download replaced.
      if (S.held) delete S.held[id];
      // A game the launcher sets up: straight on to its copy, unless it already has one. Asked when
      // it's time to open it: the player may have opened another setup while this waited.
      const busy = setupOpen;
      // Auto-Install off (Settings → Updates): nothing opens by itself; Set Up on its page starts it.
      const auto = autoInstall();
      // Whether Easy Setup does it is the new release's to say, so it waits for the library (read).
      const after = () => {
        // An update never opens the setup by itself: its files were asked for when it was first set up, and Play asks again if they're missing.
        if (S.easy.has(id) && wasInstalled) afterUpdate(id, name);
        else if (S.easy.has(id) && !busy()) loadSetup(id).then(async () => { const su = S.setup[id]; if (su && su.needs && su.status && !su.status.ready && (!auto || busy())) toast(tf('{name} is installed. Set it up from its page.', { name })); else if (su && su.needs && su.status && !su.status.ready) await setupModal(id); else toast(tf('{name} is ready to play.', { name })); });
        else if (S.easy.has(id)) toast(tf('{name} is installed. Set it up from its page.', { name }));
        else toast(tf('{name} is ready to play.', { name }));
      };
      // A first install of a recomp of several games (the catalog may not list them; its own file
      // does): told where its games went, and set up per game. Anything else as before.
      const next = () => {
        // One that builds again keeps its turn (afterUpdate).
        S.afterUpd.delete(id);
        if (wasInstalled) after();
        else invoke('recomp_games').then((sets) => { const list = groupGames(id, gameList(((sets || {})[id] || {}).games)); if (list.length) packInstalled(id, name, list, auto && !busy()); else after(); }).catch(after);
      };
      // An update's turn lasts until then: the next update's download waits for its build. A first
      // install has no build to wait for, so it holds nothing up.
      if (wasInstalled) S.afterUpd.add(id);
      read.then(next, next).then(() => pumpUpdates());
    }
    else if (p.phase === 'error' && String(p.msg || '').startsWith('PICK_BUILD|')) { S.recent = S.recent.filter((r) => r !== p); pickBuild(id, askedBuilds(p.msg)); }
    else if (p.phase === 'error') { if (!blocked(id, p.msg)) toast(tf('{name}: {msg}', { name, msg: cleanMsg(p.msg) }), true); p.msg = cleanMsg(p.msg); }
    return;
  }
  const had = S.jobs[id];
  p.at = Date.now();
  S.jobs[id] = p;
  if (p.phase === 'download') noteSpeed(id, p);
  if (!had || had.phase !== p.phase) render(true); else { paintProgress(id); paintDlLine(id); paintIsland(); }
});

T.event.listen('game', ({ payload: p }) => {
  if (p.state === 'running') { S.running.add(p.id); if (p.game) S.running.add(p.game); document.body.classList.add('playing'); }
  else {
    S.running.delete(p.id);
    if (p.game) S.running.delete(p.game);
    afterStop(p);
    delete S.shots[p.id];
    // ReShade may have been downloaded for it, and there may be new screenshots to preview on.
    forgetLooks(p.id);
    // Its own menu may have changed its settings while it ran: read again (nothing is written).
    if (S.setup[p.id] && S.setup[p.id] !== 'loading') { forgetSetup(p.id); loadSetup(p.id); }
    modsFreeAgain(p.id, p.game);
  }
  refreshState().then(() => render(true));
  if (p.state !== 'running' && accountId()) playSync([p.id]).then((changed) => changed && render(true));
});
// What the window says once a game has stopped, on the desktop and in Big Picture alike.
function afterStop(p) {
  // The program its launch options start it through stopped before the game ran (GameSeen in
  // game_tree.rs): that program is named, not a crash of the game.
  if (p.wrapper) return failedWindow(t('Game Not Started'), tf(WRAPPER_STOPPED, { wrapper: p.wrapper, code: p.code }));
  // 0xC000013A: its console window was closed, which is how some games are quit.
  if (p.code != null && p.code !== 0 && p.code !== -1073741510 && p.code !== 3221225786) return crashModal(p);
  // A game that closed normally: a good moment to ask, once, how the launcher's going.
  // Once that's been asked, a long session may bring up Support Us instead (support.js), but never
  // both in one run of the launcher.
  setTimeout(() => {
    if (enjoyDue()) return enjoyAsk('played');
    if (!ENJOY.asked) supportPrompt(p.id, p.secs).then((shown) => { if (shown) ENJOY.asked = true; });
  }, 2500);
}

// ---------- how are you enjoying it (asked once) ----------
// Only after clearly playing for a while: two hours of play over at least three sessions, the
// launcher used on two different days. Any answer, or closing it, and it's never asked again.
const ENJOY = { at: Date.now(), asked: false };
function enjoyDue() {
  const ui = S.settings.ui || {};
  if (ENJOY.asked || ui.enjoy_done || !S.settings.setup_done || S.running.size || document.body.classList.contains('tv-on') || document.querySelector('.scrim')) return false;
  const games = Object.values(S.library || {});
  const secs = games.reduce((n, g) => n + (Number(g.played_secs) || 0), 0);
  const sessions = games.reduce((n, g) => n + ((g.sessions || []).length || (g.last_played ? 1 : 0)), 0);
  const days = (ui.enjoy_days || []).length;
  return secs >= 7200 && sessions >= 3 && days >= 2;
}
// Each day the launcher opens, for "used on two different days" (the last few are kept).
function enjoyDay() {
  const d = new Date().toISOString().slice(0, 10), list = ((S.settings.ui || {}).enjoy_days || []).filter((x) => typeof x === 'string');
  if (!list.includes(d)) saveUi({ enjoy_days: [...list, d].slice(-5) }, true).catch(() => {});
}
async function enjoyAsk(why) {
  if (!enjoyDue()) return;
  ENJOY.asked = true;
  await saveUi({ enjoy_done: why }, true).catch(() => {});
  const UP = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v11H4V10zM7 10l4-8a3 3 0 0 1 3 3v4h5.5a2 2 0 0 1 2 2.3l-1.3 8A2 2 0 0 1 18.2 21H7"/></svg>';
  const DOWN = UP.replace('<svg ', '<svg style="transform:rotate(180deg)" ');
  const first = `<h2>${esc(t('How Are You Enjoying RecompLauncher?'))}</h2><p>${esc(t('You\'ve been playing for a while. One tap tells us how it\'s going.'))}</p>
    <div class="acts grid2 enjoy-pick"><button type="button" class="btn enjoy" data-x="up" aria-label="${esc(t('I Like It'))}">${UP}<span>${esc(t('I Like It'))}</span></button><button type="button" class="btn enjoy" data-x="down" aria-label="${esc(t('Not Really'))}">${DOWN}<span>${esc(t('Not Really'))}</span></button></div>`;
  const m = modal(first, async (x, close) => {
    const k = x.dataset.x, box = $('.modal', m);
    if (k === 'up') {
      saveUi({ enjoy_done: 'up' }, true).catch(() => {});
      // Already went to star it (the sidebar or Settings): thanks, without asking again.
      if ((S.settings.ui || {}).star_done) {
        box.innerHTML = `<h2>${esc(t('Thank You for Supporting the Project'))}</h2><p>${esc(t('Glad you like it, and thanks for the star on GitHub.'))}</p>
        <div class="acts"><button type="button" class="btn main" data-x="no">${esc(t('Close'))}</button></div>`;
        return;
      }
      box.innerHTML = `<h2>${esc(t('Thank You for Supporting the Project'))}</h2><p>${esc(t('A star on GitHub helps more players find RecompLauncher.'))}</p>
        <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Maybe Later'))}</button><button type="button" class="btn main" data-x="star">${esc(t('Star on GitHub'))}</button></div>`;
      return;
    }
    if (k === 'down') {
      saveUi({ enjoy_done: 'down' }, true).catch(() => {});
      box.innerHTML = `<h2>${esc(t('Sorry It\'s Not There Yet'))}</h2><p>${esc(t('Tell us what would make it better. Every note is read.'))}</p>
        <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Close'))}</button><button type="button" class="btn main" data-x="tell">${esc(t('Tell Us'))}</button></div>`;
      return;
    }
    if (k === 'star') { starOpen(); return close(); }
    if (k === 'tell') { close(); S.setTab = 'beta'; return go('settings'); }
    return close();
  });
}
// The launcher open a good while without a game ending: asked then instead (still only once).
setInterval(() => { if (Date.now() - ENJOY.at > 25 * 60e3 && document.hasFocus()) enjoyAsk('open'); }, 60e3);

// ---------- Star on GitHub ----------
// A button at the bottom of the sidebar and a banner in Settings > About open a window asking for
// a star. The sidebar's goes once the player has gone to star it, or closed it with its ×.
const GH_REPO = 'https://github.com/elripalda/RecompLauncher';
// GitHub's own star (Octicons star-fill) and the GitHub mark, as on GitHub's Star button.
const STAR_SVG = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>`;
const GH_SVG = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.23-.6-.8-1.23-.79-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>`;
function starDone() {
  const ui = S.settings.ui || {};
  return !!(ui.star_done || ui.star_hide);
}
function paintStarCta() {
  const box = $('#star-cta');
  if (!box) return;
  const show = !!S.settings.setup_done && !starDone();
  box.hidden = !show;
  // Painted once, so its glint doesn't restart on every renderSide, and again after a language change.
  if (!show || box.dataset.lang === curLang()) return;
  box.dataset.lang = curLang();
  const label = t('Star on GitHub'), hide = t('Hide');
  const x = `<button type="button" class="sc-x lbl" data-act="star-hide" aria-label="${esc(hide)}" title="${esc(hide)}"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7-7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>`;
  box.innerHTML = `<button type="button" class="sc-main" data-act="star" title="${esc(label)}"><span class="sc-gh">${GH_SVG(18)}</span><span class="lbl">${esc(label)}</span><span class="lbl sc-st">${STAR_SVG(15)}</span></button>${x}`;
}
async function starHide() {
  await saveUi({ star_hide: Math.floor(Date.now() / 1000) }, true).catch(() => {});
  paintStarCta();
  toast(t('You can still star it from Settings → About.'));
}
// Opens the project on GitHub. Going there counts as starred: the sidebar's button goes. Only once
// the page opened: with no browser to open it (or a Flatpak portal refusing), the button stays.
// Resolves true once it opened, so a caller only thanks the player then.
function starOpen() {
  return invoke('open_url', { url: GH_REPO }).then(() => {
    saveUi({ star_done: Math.floor(Date.now() / 1000) }, true).then(paintStarCta).catch(() => {});
    return true;
  }, (e) => { fail(e); return false; });
}
// Most players have never starred anything: the window shows where GitHub's Star button is.
function starModal() {
  const why = t('RecompLauncher is free and made in the open. A star takes a second and helps more players find it, and shows the developers that their recomps matter.');
  const html = `<div class="star-m"><h2>${esc(t('Star RecompLauncher on GitHub'))}</h2><p>${esc(why)}</p>
    <ol class="star-steps"><li><span>1</span>${esc(t('Star on GitHub opens the project\'s page in your browser.'))}</li><li><span>2</span>${esc(t('Sign in to GitHub, then press Star at the top right.'))}</li></ol>
    <div class="star-fake" aria-hidden="true"><span class="sf-repo">${GH_SVG(16)}<b>elripalda</b> / RecompLauncher</span><span class="sf-btn">${STAR_SVG(14)}Star</span></div>
    <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Maybe Later'))}</button><button type="button" class="btn star-go" data-x="yes">${STAR_SVG(18)}${esc(t('Star on GitHub'))}</button></div></div>`;
  modal(html, (x, close) => {
    if (x.dataset.x !== 'yes') return;
    close();
    starOpen().then((ok) => { if (ok) toast(t('Thanks! Press Star at the top right.')); });
  }, t('Star RecompLauncher on GitHub'));
}
function starBanner() {
  return `<div class="star-banner"><span class="star-badge">${GH_SVG(26)}</span><div class="k"><b>${esc(t('Enjoying RecompLauncher?'))}</b><span>${esc(t('A star on GitHub helps more players find RecompLauncher.'))}</span></div><button type="button" class="btn star-go" data-act="star">${STAR_SVG(17)}${esc(t('Star on GitHub'))}</button></div>`;
}

// Which program starts the game, when the launcher couldn't tell: its download's programs, the
// likeliest first. Pick Another for anything else.
function confirmProgram(id, name, list) {
  let sel = 0;
  const dirOf = (p) => p.replace(/[\\/][^\\/]*$/, '');
  const fileOf = (p) => p.split(/[\\/]/).pop();
  // Programs named like tools (a translator, a patcher, a builder) go below the rest, so the first
  // one, picked already, is the likeliest game.
  const tool = (p) => (/xlate|translat|tool|patch|setup|install|extract|unpack|build|convert|config|crash|unins|redist|shader|compil|deps|server/i.test(fileOf(p)) || /[\\/](deps|tools?|temp|tmp|compilers?|sdk)[\\/]/i.test(p) ? 1 : 0);
  list = [...list].sort((x, y) => tool(x) - tool(y));
  const m = modal(`<h2>${esc(tf('Which Program Starts {name}?', { name }))}</h2><p>${esc(t('Its download has more than one program, and the ones the launcher would pick look like tools. Choose the game, and Play starts it from then on.'))}</p>
    <div class="cp-list" role="radiogroup">${list.map((p, i) => `<button type="button" class="cp-it${i === 0 ? ' on' : ''}" role="radio" aria-checked="${i === 0}" data-x="cp" data-i="${i}"><b>${esc(fileOf(p))}</b><small dir="ltr">${esc(dirOf(p))}</small></button>`).join('')}</div>
    <div class="acts grid2"><button type="button" class="btn" data-x="other">${esc(t('Pick Another…'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Play Starts This One'))}</button></div>`, async (x, close) => {
    if (x.dataset.x === 'cp') { sel = Number(x.dataset.i); for (const b of $$('.cp-it', m)) { const on = Number(b.dataset.i) === sel; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); } return; }
    if (x.dataset.x === 'yes') {
      try { await keepProgram(id, list[sel]); close(); render(true); playGame(id); } catch (e) { fail(e); }
      return;
    }
    if (x.dataset.x === 'other') {
      const g = S.library[id] || {};
      const f = await pickFile({ title: t('The program that starts the game'), program: true, defaultPath: dirOf(list[sel]) || g.path, directory: false, multiple: false, filters: programFilters() }).catch(fail);
      if (!f) return;
      try { await keepProgram(id, typeof f === 'string' ? f : f.path); close(); toast(t('Play starts that program now.')); render(true); } catch (e) { fail(e); }
    }
  }, t('Find the game'));
}
T.event.listen('move', ({ payload: p }) => { if (S.moveWatch) S.moveWatch(p); });
// From the quick menu: the game's screenshots, with the game still running.
T.event.listen('goto', ({ payload: p }) => {
  if (window.tvGoto && document.body.classList.contains('tv-on')) return window.tvGoto(p.view, p.id);
  if (p.view === 'shots') { S.shotsGame = p.id || ''; go('shots'); }
});
T.event.listen('toast', ({ payload }) => fail(payload));
T.event.listen('shortcut-failed', ({ payload }) => shortcutFailed(payload));
// A link from the website: recomplauncher://game/<id> opens that game's page, once the catalog is
// in and the first-time setup is done. A game the catalog doesn't have: Discover, with a word on why.
// recomplauncher://launch/<id>, install/<id> and uninstall/<id> open the page too, then ask. They
// do nothing until the player says yes, so a link on a web page can't change their PC by itself.
let linkWait = 0;
// What a link has open: its question while it's up, or the Uninstall window it opened. Another
// link meanwhile is left alone, so a page can't stack questions over the one the player is reading.
// A link that waited (for the catalog, or the update check) looks again before it goes on.
let linkOpen = null;
function linkBusy() {
  return !!(linkOpen && linkOpen.isConnected);
}
async function linkQuestion(title, html, buttons) {
  // Its own mark: closing it clears only that, never a question another link has up.
  const mine = { isConnected: true };
  linkOpen = mine;
  try { return await ask(title, html, buttons); } finally {
    mine.isConnected = false;
    if (linkOpen === mine) linkOpen = null;
  }
}
async function linkAsk(action, id, waited) {
  const lib = S.library[parentId(id)];
  const a = byId(id) || { name: (S.library[id] || lib || {}).name || id };
  const name = a.name || id;
  // Busy games are said about before any question: a yes to one would only fail or wait behind it.
  const job = S.jobs[id] || S.jobs[parentId(id)];
  if (action === 'uninstall') {
    if (!lib) return toast(tf('{name} isn\'t installed.', { name }), true);
    // Any of its games running holds its files open.
    if ([...S.running].some((x) => parentId(x) === parentId(id))) return toast(t('Close the game first.'), true);
    if (job || S.uninstalling.has(parentId(id))) return toast(tf('{name} is busy. Try again once it\'s done.', { name }), true);
    linkOpen = confirmUninstall(id) || null;
    return;
  }
  if (action === 'launch') {
    if (!lib) return toast(tf('{name} isn\'t installed yet. Press Install on its page first.', { name }), true);
    if (S.running.has(id)) return toast(tf('{name} is already running.', { name }), true);
    const v = await linkQuestion(tf('Play {name}?', { name }), `<p>${esc(t('A link asked RecompLauncher to start this game.'))}</p>`,
      [{ label: t('Cancel'), v: null, focus: true }, { label: t('Play'), v: 'play', main: true }]);
    if (v === 'play') playGame(id);
    return;
  }
  if (action === 'install') {
    if (job) return toast(tf('{name} is already installing.', { name }), true);
    const update = lib && S.updates[parentId(id)];
    // At start-up the update check may not have answered yet: an update it finds is asked about.
    if (lib && !update && !S.updLookedAt && !waited) {
      await updatesIn();
      if (linkBusy()) return console.info(`Link: install ${id} dropped, another link's question opened while it waited`);
      return linkAsk(action, id, true);
    }
    if (lib && !update) return toast(tf('{name} is already installed.', { name }), true);
    // The update the check found, by name (updateGame): a plain install goes to the store's version.
    if (update) {
      const u = await linkQuestion(tf('Update {name}?', { name }), `<p>${esc(t('A link asked RecompLauncher to update this game.'))}</p>`,
        [{ label: t('Cancel'), v: null, focus: true }, { label: t('Update'), v: 'update', main: true }]);
      if (u === 'update') updateGame(id);
      return;
    }
    const v = await linkQuestion(tf('Install {name}?', { name }), `<p>${esc(t('A link asked RecompLauncher to install this game.'))}</p>`,
      [{ label: t('Cancel'), v: null, focus: true }, { label: t('Install'), v: 'install', main: true }]);
    if (v === 'install') startInstall(id);
  }
}
function openLinkedGame(link) {
  const action = link && typeof link === 'object' ? String(link.action || 'open') : 'open';
  const id = String(link && typeof link === 'object' ? link.id : link || '');
  if (!/^[A-Za-z0-9-]{1,80}$/.test(id)) return;
  invoke('take_link').catch(() => {});
  if (linkBusy()) return console.info(`Link: ${action} ${id} left alone, another link's question is open`);
  clearTimeout(linkWait);
  const started = Date.now();
  let asked = false;
  const tryOpen = async () => {
    const ready = S.cat && S.cat.apps && S.cat.apps.length && !document.querySelector('.oob');
    if (!ready && Date.now() - started < 120000) { linkWait = setTimeout(tryOpen, 400); return; }
    const tv = document.body.classList.contains('tv-on') && window.tvGoto;
    const known = () => (S.cat && byId(id)) || S.library[id];
    // Not in the list on disk: it may be newer than that list. Asked for once, then looked at again.
    if (!known() && !asked) {
      asked = true;
      await loadCatalog(true);
      await loadEasy(true);
      render(true);
      if (window.tvRefresh) window.tvRefresh();
    }
    // Another link's question went up while this one waited: that one stays alone.
    if (linkBusy()) return console.info(`Link: ${action} ${id} dropped, another link's question opened while it waited`);
    if (known()) {
      if (tv) window.tvGoto('game', id); else go('game', id);
      if (action !== 'open') linkAsk(action, id);
      return;
    }
    if (tv) window.tvGoto('discover'); else go('discover');
    toast(t('That game isn\'t in RecompLauncher yet'), true);
  };
  tryOpen();
}
T.event.listen('open-game', ({ payload }) => openLinkedGame(payload));
// Something on its way that takes a while (a Flatpak installing before its game starts).
T.event.listen('note', ({ payload }) => toast(t(String(payload)), false, null, 9000));
// The game list couldn't be saved just now: said at once, not on the next look at the state.
T.event.listen('library-unsaved', ({ payload }) => libraryUnsaved(payload));
// The game started on a PC older than it says it needs: once per start, the desktop and Big Picture
// alike.
T.event.listen('system-old', ({ payload }) => {
  const p = payload || {};
  for (const o of p.old || []) toast(systemOldText(p.name || '', o), true, null, 12000);
});
// Linux: a game's AppImage was unpacked into the Recomp Library (when it was brought in, or at its
// first Play after this version). Said once, the same on the desktop and in Big Picture.
function unpackedText(b) {
  const where = b.replaced
    ? tf('{name} is unpacked into your Recomp Library, in place of its AppImage.', { name: b.name })
    : tf('{name} is unpacked into your Recomp Library. Your AppImage stays where it is.', { name: b.name });
  return b.own ? `${where} ${t('To update it, bring in its newer AppImage the same way.')}` : where;
}
T.event.listen('unpacked', async ({ payload }) => {
  toast(unpackedText(payload || {}), false, null, 12000);
  // It plays from its new folder: the page shows that one.
  try { await refreshState(); } catch (e) { return; }
  // Its build is the AppImage's now: the Updates tab asks again which releases have one.
  S.updInfo = {};
  render(true);
  if (window.tvRefresh && document.body.classList.contains('tv-on')) window.tvRefresh();
});
// A shortcut asked to play a game that isn't set up, whose project added setup options, or whose
// switch from another version waits for its first start: its page, then Play (which opens Easy Setup
// or Finish the Update, asks, or switches).
function newOptsFromShortcut(id) {
  invoke('take_options_asked').catch(() => {});
  // Big Picture still starting up draws its first page over anything opened before it.
  if (window.tvWhere && window.tvWhere().starting) return setTimeout(() => newOptsFromShortcut(id), 200);
  if (document.body.classList.contains('tv-on') && window.tvGoto) window.tvGoto('game', id);
  else go('game', id);
  forgetSetup(id);
  playGame(id);
}
T.event.listen('options-new', ({ payload }) => { if (S.cat && S.cat.apps.length) newOptsFromShortcut(String(payload)); });
// Started again from Steam (or anything with --bigpicture) while already open.
T.event.listen('bigpicture', () => { if (window.startTV && !document.body.classList.contains('tv-on')) window.startTV(); });
// Something new from a developer the player follows: Home shows it.
T.event.listen('followed', () => { if (S.view === 'home') render(true); });
// The icon by the clock: its menu in the launcher's language, and where its items go.
const TRAY_WORDS = [N_('Open RecompLauncher'), N_('Playing'), N_('Library'), N_('Catalog'), N_('Screenshots'), N_('Settings'), N_('Big Picture mode'), N_('Quit RecompLauncher'), N_('RecompLauncher is still running'), N_('It\'s by the clock. Right-click its icon to quit.')];
const trayWords = () => invoke('tray_words', { words: Object.fromEntries(TRAY_WORDS.map((k) => [k, t(k)])) }).catch(() => {});
T.event.listen('tray', ({ payload: p }) => {
  const tv = document.body.classList.contains('tv-on');
  if (p === 'bp') { if (!tv && window.enterTV) window.enterTV(); return; }
  const view = { 'go:library': 'library', 'go:discover': 'discover', 'go:shots': 'shots', 'go:settings': 'settings' }[p];
  if (!view) return;
  if (tv && window.tvGoto) return window.tvGoto(view);
  if (view === 'shots') S.shotsGame = '';
  go(view);
});
// Out of sight (minimized, or closed to the clock): animations and timers rest until it's back.
T.event.listen('away', ({ payload: away }) => { S.away = !!away; document.body.classList.toggle('away', S.away); });
T.event.listen('new-recomp', () => loadOwned().then(() => render(true)));
T.event.listen('screenshot', ({ payload: p }) => { delete S.shots[p.id]; forgetLooks(p.id); if (S.view === 'game' && S.arg === p.id) loadShots(p.id); });

// A page that can't be drawn while the launcher starts stays as it was, and the start carries on:
// the window still opens (ui_ready), the update check runs and Big Picture still starts. The error
// still goes to the console and the launcher's trail, so it can be found and fixed.
function startDraw(keepScroll) {
  try { render(keepScroll); } catch (e) { pageError('Drawing the page at start', e); }
}
// The page tells the core once it has drawn a second of frames while in sight. On Linux a start by
// Steam that tried the graphics card keeps it then; one whose window stayed blank, or whose page
// stopped first, never says so and starts on the processor the next time (sysenv.rs, GpuCheck).
function confirmDrawing() {
  let frames = 0, since = 0;
  const step = (now) => {
    // Out of sight, frames may not come at all: counted again once it's back.
    if (document.hidden || S.away) { frames = 0; since = 0; setTimeout(() => requestAnimationFrame(step), 1000); return; }
    if (!since) since = now;
    if (++frames >= 20 && now - since >= 1000) { invoke('ui_drew').catch(() => {}); return; }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function pageError(what, e) {
  console.error(`${what} failed:`, e);
  // WebKit's stack has no message line: the error itself goes first.
  const text = `${what} failed: ${String(e)}${e && e.stack ? `\n${e.stack}` : ''}`;
  invoke('ui_note', { text }).catch(() => {});
}

const starting = (async function start() {
  let loaded = true;
  // The list on disk is asked for alongside the state, not after it: the first screen needs both.
  const catAsk = invoke('get_catalog', { force: false });
  catAsk.catch(() => {});
  // The window is opened before the core has finished starting, so the first look can come too
  // early (a slow phone or emulator): asked again for a few seconds before it counts as failed.
  for (let i = 0; ; i++) {
    try { await refreshState(); break; } catch (e) {
      if (i >= 8) { loaded = false; fail(e); break; }
      await new Promise((ok) => setTimeout(ok, 120 * (i + 1)));
    }
  }
  // Settings that didn't load are never saved over (they'd be lost).
  if (loaded) { try { sideOnce(); } catch (e) { /* the sidebar keeps its order */ } sendLimits(); }
  const lang = (S.settings.ui || {}).lang;
  await loadLang(lang && lang !== 'auto' ? lang : systemLang());
  tDom();
  langIsIn();
  if ((S.settings.ui || {}).start_page === 'library' && Object.keys(S.library).length) S.view = 'library';
  else if ((S.settings.ui || {}).start_page === 'discover') S.view = 'discover';
  // The Library's sort, as the player left it.
  if (['played', 'time', 'az', 'game', 'console', 'size'].includes((S.settings.ui || {}).lib_sort)) S.lib.sort = S.settings.ui.lib_sort;
  startDraw();
  // Android opens Big Picture mode or the phone layout straight away, without first-time setup
  // (folders, the PC's own options), and fills in as the list comes.
  const droid = loaded && S.os === 'android';
  if (droid && !S.settings.asked_location) await saveSettings({ asked_location: true }, true);
  if (droid) {
    // Big Picture (tv.js) and the phone layout (phone.js) load after this file: both are in once the page is.
    if (document.readyState === 'loading') await new Promise((ok) => addEventListener('DOMContentLoaded', ok, { once: true }));
    S.droidDev = await invoke('android_device').catch(() => null);
    // The phone layout has its own short first-time setup (phone.js); Big Picture on a TV or with a
    // controller starts straight away.
    if (!S.settings.setup_done && startsInTV()) await saveSettings({ setup_done: true }, true);
    const open = startsInTV() ? window.startTV : window.startPhone;
    if (open) open();
  }
  trayWords();
  await loadCatalog(false, catAsk);
  if (droid) await androidSync();
  if (droid) androidRedraw();
  // Straight into Big Picture: the desktop page behind it isn't drawn from here on (render). Not
  // sooner: a list that isn't saved yet can take a while to come in, and the window works until then.
  S.startingTV = !droid && !!S.settings.setup_done && startsInTV();
  // The weekly chart comes in on its own: Discover is drawn without waiting for it.
  loadTrending();
  homeSync();
  loadIg();
  enjoyDay();
  // Both read the list on disk, side by side. The window waits a moment for them, so the first
  // screen already has them, but never long: a big folder of copies to look through comes in after.
  const scans = Promise.all([loadOwned(), loadEasy(true)]);
  let scanned = false;
  scans.then(() => { scanned = true; }, () => { scanned = true; });
  await Promise.race([scans, new Promise((ok) => setTimeout(ok, 400))]);
  if (!scanned) scans.finally(() => startDraw());
  // No connection and nothing saved from before: the Library still works.
  if (S.offline && !S.cat.apps.length && Object.keys(S.library).length) S.view = 'library';
  // The page the player picked to open on (Settings → Appearance), when nothing else was opened yet.
  if ((S.settings.ui || {}).start_page === 'library' && S.view === 'home' && Object.keys(S.library).length) S.view = 'library';
  // Discover with nothing to show (offline, nothing saved): the Library, as above.
  if (S.view === 'discover' && S.offline && !S.cat.apps.length && Object.keys(S.library).length) S.view = 'library';
  S.anim = 'enter';
  startDraw(true);
  if (droid) androidRedraw();
  // Update check first (it keeps the release info on disk current), then the news reads from it.
  const upd = afterCatalog();
  applyLighter();
  watchSlow();
  // Handheld or not is worked out in the background when the launcher starts.
  setTimeout(() => invoke('is_handheld').then((h) => { S.handheld = !!h; applyLighter(); if (S.view === 'settings') render(); }).catch(() => {}), 3000);
  loadPc();
  loadNotes();
  loadLibs();
  lookForLauncher(true);
  upd.finally(() => loadNews());
  S.started = true;
  // The first time: the setup, like a new console. After that, TV mode if that's how they play.
  if (document.readyState === 'loading') await new Promise((ok) => addEventListener('DOMContentLoaded', ok, { once: true }));
  if (!S.settings.setup_done && window.firstRun && !droid) window.firstRun();
  else if (window.startTV && startsInTV()) window.startTV();
  else if (!droid) setTimeout(askData, 800);
  // Signed in before cloud saves were asked about once for every game: asked now (account.js; the
  // account may have come in before the settings did, so its own call could not ask yet).
  setTimeout(() => { if (window.askCloudAll) window.askCloudAll(); }, 900);
  // The window opens only now, with the first real screen already drawn (two frames: the draw, then its paint).
  // A hidden window may not get frames at all, so a short timer opens it too, whichever comes first;
  // waiting for the launcher's 4 s fallback on every start would be worse than an early show.
  let shown = false;
  const ready = () => { if (!shown) { shown = true; invoke('ui_ready').catch(() => {}); } };
  requestAnimationFrame(() => requestAnimationFrame(ready));
  setTimeout(ready, 150);
  confirmDrawing();
  // Started by a game link from the website: that game's page.
  invoke('take_link').then((link) => { if (link) setTimeout(() => openLinkedGame(link), window.startTV && startsInTV() ? 1600 : 0); }).catch(() => {});
  // A shortcut asked to play a recomp that still needs setting up: its Set Up window.
  // The same for a game with new setup options to answer before it plays.
  invoke('take_options_asked').then((id) => { if (id) setTimeout(() => newOptsFromShortcut(id), window.startTV && startsInTV() ? 1600 : 0); }).catch(() => {});
})();
// Big Picture didn't open, or the start stopped before it: the desktop page is drawn after all.
starting.catch((e) => pageError('Starting', e)).then(() => {
  if (!S.startingTV) return;
  S.startingTV = false;
  startDraw();
});
