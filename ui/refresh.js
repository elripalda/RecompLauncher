'use strict';
// F5 (Ctrl+R, and Cmd+R on a Mac): everything the window shows is read again and drawn in place.
// The right-click menu's Refresh and Settings' Refresh Catalog do the same.
//
// The window isn't loaded again for it. That took the player back to the first page, and closed an
// open setup, question or Customize and whatever was typed. It's kept for a window that's stuck: one
// that never finished starting, whose refresh fails, or whose refresh never comes back.
//
// What a window load reads (start() in app.js, and what each file asks for as it loads) is read here
// too. A new thing read at start belongs in readDisk or readSite below.

// The website is asked at most this often; in between, F5 reads this PC and draws again.
const REFRESH_EVERY = 60e3;
// Longer than any one request may take, so a slow connection isn't taken for a stuck window.
const REFRESH_HUNG = 45e3;
const REFRESH = { run: null, since: 0, asks: false };

// Ctrl or Shift with F5, and Ctrl+Shift+R, stay the web view's own full reload where it has one
// (Windows). keyCode finds the R key on a keyboard that types another alphabet, as WebView2 does.
function isRefreshKey(e) {
  if (e.altKey || e.shiftKey) return false;
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === 'F5') return !ctrl;
  return ctrl && (String(e.key).toLowerCase() === 'r' || e.keyCode === 82);
}

// First in line, so a dialog that keeps its keys to itself can't let the web view reload the window.
addEventListener('keydown', (e) => {
  if (S.os === 'android' || !isRefreshKey(e)) return;
  // A game's control waiting for its new key takes this one.
  if (BIND) return;
  // Any key only wakes the screensaver (tv.js).
  if (window.tvSaver && window.tvSaver.up()) return;
  // The file browser reads its own folder again (fbKeys).
  if (FB.el && FB.el.contains(e.target)) return;
  e.preventDefault();
  // Held down: the first press did it.
  if (e.repeat) return;
  if (FB.el) return void fbRefresh();
  if (window.tvBrowseRefresh && window.tvBrowseRefresh()) return;
  pressRefresh();
}, true);

function pressRefresh() {
  const hung = REFRESH.run && Date.now() - REFRESH.since > REFRESH_HUNG;
  if ((hung || !S.started) && !reloadLoses()) return location.reload();
  return refreshAll();
}

// Whether loading the window again would lose something: a window or sheet open over the page, a
// game's settings that aren't saved yet, or a text box holding something other than what the page
// put there.
function reloadLoses() {
  if (DRAFTS.size) return true;
  if (document.querySelector('.scrim, .oob, .upd-start, .tv-sheet')) return true;
  const boxes = document.querySelectorAll('textarea, input:not([type="range"])');
  return [...boxes].some((x) => x.value !== x.defaultValue);
}

// One at a time: asked for again while it runs, the one under way answers.
function refreshAll() {
  if (REFRESH.run) {
    if (REFRESH.asks) toast(t('Getting the newest list…'));
    return REFRESH.run;
  }
  REFRESH.since = Date.now();
  REFRESH.run = refreshNow().catch(refreshFailed).finally(() => { REFRESH.run = null; });
  return REFRESH.run;
}

function refreshFailed(e) {
  pageError('Refresh', e);
  if (!reloadLoses()) return location.reload();
  toast(t('Something went wrong. Try again in a bit.'), true);
}

async function refreshNow() {
  const asks = Date.now() - (S.refreshedAt || 0) >= REFRESH_EVERY;
  REFRESH.asks = asks;
  if (asks) {
    S.refreshedAt = Date.now();
    toast(t('Getting the newest list…'));
  }
  // A setting changed just now is saved first, or the state would bring the old one back.
  await settingsSaving;
  await refreshState();
  await loadCatalog(asks);
  await readDisk();
  if (asks) readSite();
  toast(offNow() ? t('Can\'t reach recomplauncher.com right now, so this is the list saved on your PC.') : t('The Catalog is up to date.'));
  render(true);
  if (window.tvRedraw) window.tvRedraw();
}

// The games whose pages are up: the desktop's, and Big Picture's over it.
function gamesOnScreen() {
  const tv = document.body.classList.contains('tv-on') && window.tvWhere ? window.tvWhere().arg : null;
  const desk = S.view === 'game' ? S.arg : null;
  return uniq([tv, desk].filter((id) => id && (S.library[id] || byId(id))));
}

// What was read for a game before goes, so its page reads it again when it opens. A page that's up
// keeps what it shows until the new answer is in, so nothing on it blinks or loses its place.
function forgetGames(shown, stores) {
  for (const kept of stores) {
    for (const id of Object.keys(kept)) if (!shown.includes(id) && kept[id] !== 'loading') delete kept[id];
  }
}

// Everything on this PC.
async function readDisk() {
  const shown = gamesOnScreen();
  forgetGames(shown, [S.mods, S.looks, S.shots]);
  // An open setup works from the status it has.
  if (!setupOpen()) for (const id of Object.keys(S.setup)) if (!shown.includes(id)) forgetSetup(id);
  S.updInfo = {};
  loadPc();
  const pages = shown.filter((id) => S.library[id]).flatMap((id) => [rereadSetup(id), rereadLooks(id), loadMods(id, true), loadShots(id)]);
  const shots = S.allShots ? loadAllShots() : null;
  const saves = S.view === 'saves' ? loadSavesAll() : null;
  const tvSaves = window.tvSavesAllAgain ? window.tvSavesAllAgain() : null;
  await Promise.all([loadOwned(), loadEasy(true), loadPlugins(), loadLibs(), shots, saves, tvSaves, ...pages]);
}

// Everything from the website, once the new list is in. Nothing waits for it: each part draws
// itself as it comes.
function readSite() {
  const shown = gamesOnScreen();
  forgetGames(shown, [S.reports, S.info, S.modList, S.gb, S.allSt]);
  for (const id of shown) {
    if (S.reports[id] !== undefined) loadReports(id);
    rereadInfo(id);
  }
  // Read again as they're shown (relsFor), with the list they had until then.
  for (const r of Object.values(S.rels)) r.key = '';
  COUNTS.at = 0;
  // The update check keeps the release notes on disk current, and the news reads those.
  afterCatalog().finally(loadNews);
  lookForLauncher();
  loadPlugList(true);
  loadTrending();
  homeSync();
  loadIg();
  loadNotes();
  if (window.announceAsk) window.announceAsk();
  loadAccount(true).then(readAccount);
}

// What the signed-in account has.
function readAccount() {
  loadMyReports();
  loadBetas();
  if (window.achStatusAgain) window.achStatusAgain();
  if (window.tvSavesAgain) window.tvSavesAgain();
  for (const id of gamesOnScreen()) if (S.saves[id]) loadSaves(id);
}
