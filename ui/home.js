'use strict';
// Use as Home Screen (Android only): the launcher as the device's home screen. The player turns it
// on in Settings; Android itself keeps the answer (HomeMode.kt and HomePlugin.kt in the Android
// project), so this asks it rather than keeping a copy. While it's on, Home lands in the phone's own
// Big Picture mode (phone.js), or the full one on a tablet or handheld (tv.js), and both get an Apps
// section for the device's other apps, Wi-Fi, battery and the time in the top bar, a Quick Menu on
// View, and Now Playing on Home when Home was pressed during a game. Off, or on a PC, all of it is
// absent: every entry point here answers "not on" and the pages draw what they always did.
(() => {
  const HM = { st: null, apps: null, loading: null, stat: {}, opened: null, playing: null };
  // The system the core put on the page before any script ran: S.os is only filled in once the
  // core answers, which can be after this file has loaded.
  const droid = () => (window.__RL_OS__ || S.os) === 'android';
  const ask = (action, args) => invoke('android_home', { action, args: args || {} });
  const ui = () => (S.settings && S.settings.ui) || {};

  // Whether this device offers the switch (not on Android TV), and whether it's on.
  const supported = () => droid() && !!(HM.st && HM.st.supported);
  const on = () => supported() && !!HM.st.on;

  const redraw = () => {
    if (window.tvHomeRedraw) window.tvHomeRedraw();
    if (window.phoneHomeRedraw) window.phoneHomeRedraw();
  };

  // Only a change redraws: this runs each time the window comes back, often while the page is
  // still sliding in, and drawing it again then cut that short.
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  async function refresh() {
    if (!droid()) return;
    const was = HM.st;
    try { HM.st = await ask('state'); } catch (e) { HM.st = null; }
    if (on()) status();
    if (!same(was, HM.st)) redraw();
  }

  // The switch. On: Android asks which home screen to use (unless the launcher already is). Off:
  // Android goes back to the device's own.
  async function set(want) {
    try { HM.st = await ask('set', { on: want }); } catch (e) { toast(String(e && e.message || e)); return; }
    if (want && !HM.st.isDefault) toast(t('Pick RecompLauncher, then Always.'));
    if (!want) toast(t('Home opens your device\'s own home screen again.'));
    if (want) status();
    redraw();
  }

  // ---------- the device's apps ----------
  async function loadApps(force) {
    if (!on()) return [];
    if (HM.apps && !force) return HM.apps;
    if (HM.loading) return HM.loading;
    const was = HM.apps;
    HM.loading = ask('apps').then((r) => (r && r.apps) || []).catch(() => (was || []));
    const got = await HM.loading;
    HM.loading = null;
    if (was && same(was, got)) return HM.apps;
    HM.apps = got;
    redraw();
    return HM.apps;
  }
  const pins = () => (Array.isArray(ui().home_pins) ? ui().home_pins : []);
  const used = () => ui().home_used || {};
  const sortBy = () => (ui().home_sort === 'used' ? 'used' : 'az');
  // The Apps page: pinned first (in the order pinned), then every app A to Z or most used first.
  function appsView() {
    const list = HM.apps || [];
    const byPkg = new Map(list.map((a) => [a.pkg, a]));
    const pinned = pins().map((p) => byPkg.get(p)).filter(Boolean);
    const all = list.slice();
    if (sortBy() === 'used') all.sort((a, b) => (used()[b.pkg] || 0) - (used()[a.pkg] || 0) || a.name.localeCompare(b.name));
    else all.sort((a, b) => a.name.localeCompare(b.name));
    return { loading: HM.apps == null, pinned, all };
  }
  async function openApp(pkg) {
    try { await ask('open', { pkg }); } catch (e) { toast(String(e && e.message || e)); return; }
    const u = Object.assign({}, used());
    u[pkg] = (u[pkg] || 0) + 1;
    saveUi({ home_used: u });
  }
  async function togglePin(pkg) {
    const now = pins();
    const next = now.includes(pkg) ? now.filter((p) => p !== pkg) : now.concat([pkg]);
    await saveUi({ home_pins: next });
    redraw();
  }
  async function toggleSort() {
    await saveUi({ home_sort: sortBy() === 'az' ? 'used' : '' });
    redraw();
  }

  // ---------- top bar and Quick Menu ----------
  // Wi-Fi from the web view itself (no permission needed); battery, volume and brightness from Android.
  async function status() {
    if (!on()) return;
    try { HM.stat = (await ask('status')) || {}; } catch (e) { HM.stat = {}; }
    const c = navigator.connection;
    HM.stat.wifi = c && c.type ? c.type === 'wifi' || c.type === 'ethernet' : navigator.onLine;
    HM.stat.offline = !navigator.onLine;
    const el = document.querySelector('#tv .tv-hm-st');
    if (el && window.tvHomeStatus) el.outerHTML = window.tvHomeStatus();
    if (window.phoneHomeStatus) window.phoneHomeStatus();
  }
  const showStatus = () => on() && ui().home_status !== false;
  const panel = (kind, pkg) => ask('panel', { kind, pkg: pkg || '' }).catch(() => {});
  const picker = () => ask('picker').catch(() => {});
  const bars = () => ask('bars').catch(() => {});
  async function volume(step) {
    const s = HM.stat;
    if (s.volumeMax == null) return;
    const next = Math.max(0, Math.min(s.volumeMax, (s.volume || 0) + step));
    await ask('volume', { level: next }).catch(() => {});
    await status();
  }
  async function brightness(step) {
    const s = HM.stat;
    const cur = s.brightness >= 0 ? s.brightness : s.deviceBrightness != null ? s.deviceBrightness : 0.5;
    const next = Math.max(0.05, Math.min(1, Math.round((cur + step) * 20) / 20));
    await ask('brightness', { level: next }).catch(() => {});
    await status();
  }

  // ---------- Home while a game is open ----------
  // The game the launcher opened last, until the window comes back to the front.
  const before = window.droidPlayed;
  window.droidPlayed = (id) => { HM.opened = id; if (before) before(id); };
  // The window came back to the front (MainActivity.onResume). From the Home button, a game opened
  // from here is still open behind it: it shows as Now Playing, and the page goes where the player
  // picked. Back any other way, that game was closed.
  window.homeBack = (viaHome) => {
    if (!on()) return;
    const opened = HM.opened;
    HM.opened = null;
    if (!viaHome) { if (opened || HM.playing) { HM.playing = null; redraw(); } return; }
    if (opened) HM.playing = opened;
    status();
    loadApps(true);
    if (document.body.classList.contains('tv-on')) { if (window.tvHomeGo) window.tvHomeGo(ui().home_start || ''); return; }
    if (window.phoneHomeGo) window.phoneHomeGo();
  };
  // Close Game: Android 14 and newer don't let one app close another, so it's the game's own page
  // in Android Settings, with Force Stop.
  function pkgOf(id) {
    if (String(id).startsWith('android:')) return String(id).slice(8);
    const a = byId(id);
    return a && a.android_package ? a.android_package : '';
  }
  function closeGame(id) {
    const pkg = pkgOf(id);
    if (pkg) panel('appinfo', pkg);
    HM.playing = null;
    redraw();
  }
  const playing = () => (on() ? HM.playing : null);
  // Resume: the game's own window again, where it was (Android brings its task to the front).
  function resume(id) {
    const pkg = pkgOf(id);
    if (pkg) ask('open', { pkg }).catch((e) => toast(String(e && e.message || e)));
  }

  window.homeMode = {
    supported, on, set, refresh,
    apps: appsView, loadApps, openApp, togglePin, toggleSort, sortBy, pins,
    stat: () => HM.stat, showStatus, status, panel, picker, bars, volume, brightness,
    playing, closeGame, resume,
  };

  if (!droid()) return;
  refresh();
  // A start that got this far is a good one: Safe Start counts only the ones that never did.
  setTimeout(() => ask('ready').catch(() => {}), 4000);
  setInterval(() => { if (on() && !document.hidden) status(); }, 60000);
  addEventListener('online', () => status());
  addEventListener('offline', () => status());
  // Back from Android's own question or Settings: the answer may have changed there.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
