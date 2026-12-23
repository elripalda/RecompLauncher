'use strict';
// TV mode: full screen, for a controller. Shares the desktop window's data (S) and helpers from
// app.js, and draws its own pages on a stage scaled to the screen (three sizes).
//
// Every page has the same frame: the bar at the top, the hints at the bottom, and the region in
// between where the page's content lives and scrolls. Nothing is placed outside the region, so
// nothing can run into the bar, the hints or each other, whatever the size or the content.
//
// Controllers arrive as `pad` events from the core ({b, kind}); the keyboard works too (arrows,
// Enter, Esc, Q and E for the bumpers, X and Y).
(() => {
  const root = $('#tv');
  const TV = { on: false, view: 'home', arg: null, back: [], hero: null, row: {}, focusKey: null, genre: '', shot: null, sheet: null, sort: null, dl: {}, saves: {}, sizes: null, savesAll: null };
  // Pages that belong to one game (they have a Back pill instead of the sections).
  const GAMEVIEWS = ['game', 'shots', 'mods', 'gsettings', 'gsaves'];
  const TABS = [['home', N_('Home')], ['discover', N_('Catalog')], ['soon', N_('Coming Soon')], ['library', N_('Library')], ['downloads', N_('Downloads')], ['achievements', N_('Achievements')], ['settings', N_('Settings')]];
  // The tabs in the order the player gave the sidebar, without the ones they hid; Settings last.
  const tvTabs = () => {
    const ui = (S.settings && S.settings.ui) || {}, order = ui.side_order || [], hide = new Set(ui.side_hide || []);
    const rank = (k) => (k === 'settings' ? 999 : order.indexOf(k) >= 0 ? order.indexOf(k) : 100 + TABS.findIndex((x) => x[0] === k));
    return TABS.filter(([k]) => k === 'settings' || k === 'home' || k === 'library' || !hide.has(k)).sort((a, b) => rank(a[0]) - rank(b[0]));
  };
  const SX = 96; // the side margin, in stage pixels
  // Android: no desktop view to go back to, and no PC-only settings (see pageSettings).
  const android = () => S.os === 'android';
  // An iPhone or iPad: the same, and no other app can be started, closed or looked into from here.
  const ios = () => S.os === 'ios';
  // A phone or tablet of either kind: the phone layout is what's under Big Picture.
  const mobile = () => android() || ios();
  const MARK = '<svg viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="tvm" x1="0" y1="38" x2="0" y2="218" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#34f2e8"/><stop offset="1" stop-color="#377bb6"/></linearGradient></defs><g fill="url(#tvm)" transform="translate(4 -2)"><path d="M40 40H88V168H116L64 220L12 168H40Z"/><path d="M104 40H172L216 84V116L180 152H104V116H164L180 100V92L164 76H104Z"/><path d="M132 168H184L236 220H184Z"/></g></svg>';
  const ICON = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    erase: '<path d="M9 6h11v12H9l-5-6z"/><path d="m12 10 4 4m0-4-4 4"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 8-8-1.3-1.3a4 4 0 0 1-5-5L9 2l3 3-2 2-3-3L5.3 5.7"/>',
    cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.6A3.8 3.8 0 0 1 17.5 18z"/>',
    user: '<circle cx="12" cy="8.5" r="3.6"/><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    // A list with one item ticked: cloud saves for only the games picked (account.js cloudAllChoices).
    picklist: '<path d="M10 6.5h10M10 12h10M10 17.5h10"/><path d="m3.5 6.5 1.5 1.5 2.5-3"/><circle cx="5.2" cy="12" r=".6"/><circle cx="5.2" cy="17.5" r=".6"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    shot: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M8 6l1.5-2h5L16 6"/><circle cx="12" cy="13" r="3.5"/>',
    puzzle: '<path d="M9 4h4v2.5a1.5 1.5 0 0 0 3 0V4h4v6h-2.5a1.5 1.5 0 0 0 0 3H20v7h-6v-2.5a1.5 1.5 0 0 0-3 0V20H4v-6h2.5a1.5 1.5 0 0 0 0-3H4V4z"/>',
    more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
    steam: '<path d="M12 5v14M5 12h14"/>',
    desk: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    swap: '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    history: '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4.5h4.5"/><path d="M12 8v4.5l3 2"/>',
    pause: '<rect x="6.5" y="5" width="3.5" height="14" rx="1"/><rect x="14" y="5" width="3.5" height="14" rx="1"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    openfolder: '<path d="M3 17.5V7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h7.5A1.5 1.5 0 0 1 20 9.5V11"/><path d="M3 17.5 5.4 12a1.5 1.5 0 0 1 1.4-1H21a1 1 0 0 1 .9 1.4l-2.3 5.7a1.5 1.5 0 0 1-1.4.9H4.5A1.5 1.5 0 0 1 3 17.5z"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    heart: '<path d="M12 20.3s-7.8-4.6-7.8-10.2A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 7.8 2.8c0 5.6-7.8 10.2-7.8 10.2z"/>',
    star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    // The GitHub mark (drawn on a 16-point grid, so scaled up), filled rather than outlined.
    github: '<path transform="scale(1.5)" fill="currentColor" stroke="none" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.23-.6-.8-1.23-.79-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/>',
    heartOn: '<path d="M12 20.3s-7.8-4.6-7.8-10.2A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 7.8 2.8c0 5.6-7.8 10.2-7.8 10.2z" fill="currentColor"/>',
    stop: '<path d="m6 6 12 12M18 6 6 18"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
    chevL: '<path d="m15 5-7 7 7 7"/>',
    chevR: '<path d="m9 5 7 7-7 7"/>',
    disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
    disk: '<rect x="3" y="7" width="18" height="10" rx="2"/><circle cx="17" cy="12" r="1"/>',
    file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
    bin: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>',
    play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
    pin: '<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3z"/><path d="M12 14v6"/>',
    page: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
    save: '<path d="M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M9 3v3.5M12 3v3.5M15 3v3.5M8.5 12h7v5h-7z"/>',
    chevD: '<path d="m5 9 7 7 7-7"/>',
    chevU: '<path d="m5 15 7-7 7 7"/>',
    top: '<path d="M5 4h14M12 20V9m0 0-5 5m5-5 5 5"/>',
    move: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M4 12h16"/>',
    drive: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M7 14h.01M11 14h6"/>',
    upload: '<path d="M12 20V9m0 0-4.5 4.5M12 9l4.5 4.5M5 4h14"/>',
    down: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14"/>',
    pad: '<path d="M7.5 7h9a5 5 0 0 1 4.8 6.4l-1 3.4a2.6 2.6 0 0 1-4.4 1L14 16h-4l-1.9 1.8a2.6 2.6 0 0 1-4.4-1l-1-3.4A5 5 0 0 1 7.5 7z"/><path d="M8 10.5v3M6.5 12h3"/><circle cx="16" cy="11" r=".9" fill="currentColor"/><circle cx="17.6" cy="13" r=".9" fill="currentColor"/>',
  };
  const svg = (k, s = 26) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

  // Button icons for the controller in use: Xbox letters, or PlayStation shapes.
  const glyph = (n, cls = '') => {
    const pref = (S.settings.ui || {}).tv_glyphs;
    const auto = S.padKind || 'xbox';
    const p = padArt(pref || (S.deck && auto === 'xbox' ? 'steam' : auto), n);
    return `<i class="glyph g-${n} ${cls}" style="--m:url(${p.url})" role="img" aria-label="${esc(t(p.name))}"></i>`;
  };

  // ---------- sounds ----------
  // Start-up, moving, going back and changing section are RecompStore's. Picking something and
  // opening a game are soft, short tones made here. Both play through Web Audio: Linux's WebKitGTK
  // and the Mac's WebKit won't play an <audio> from the app's own tauri:// address (it reports a
  // format error), but fetch() reads the file fine everywhere. A WebKit that can't decode the WebM
  // (Opus) file gets the same sound as AAC (.m4a).
  const SFX = {};
  const SFX_VOL = { boot: 0.7, move: 0.3 };
  const playing = {};
  let ctx = null;
  const audio = () => {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    restAudio();
    return ctx;
  };
  // An iPhone's web view can hold sound back: for a moment while it starts, until the player first
  // touches the screen where it asks for that, and after a call or another app took the sound. A
  // sound started meanwhile wouldn't be lost: it would wait, and land together with every other one
  // that was held. So there a sound waits for the web view's word that sound runs, and is left out
  // when that takes more than a moment. A touch or a key asks it to carry on again.
  const HELD_MS = 500;
  const wakeAudio = () => { if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {}); restAudio(); };
  // It also keeps the phone's sound hardware awake for as long as sound runs here, playing something
  // or not. So a while after the last press it rests, and the next press picks it up again.
  const REST_MS = 10000;
  let restT = 0;
  function restAudio() {
    if (!ios() || !ctx) return;
    clearTimeout(restT);
    restT = setTimeout(() => { if (ctx.state === 'running') ctx.suspend().catch(() => {}); }, REST_MS);
  }
  // -> true while sound is held on an iPhone. `again` runs if it's let go within a moment.
  function audioHeld(again) {
    if (!ios() || !ctx || ctx.state === 'running') return false;
    const asked = Date.now();
    ctx.resume().then(() => { if (ctx.state === 'running' && Date.now() - asked < HELD_MS) again(); }, () => {});
    return true;
  }
  if (window.__RL_OS__ === 'ios') {
    for (const type of ['touchend', 'keydown']) addEventListener(type, wakeAudio, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wakeAudio(); });
  }
  const sfxFile = (n, ext) => fetch(`sfx/${n}.${ext}`)
    .then((r) => { if (!r.ok) throw new Error(`sfx ${r.status}`); return r.arrayBuffer(); })
    .then((b) => new Promise((ok, no) => audio().decodeAudioData(b, ok, no)));
  // One decode per sound; a sound that can't load at all stays quiet instead of retrying each press.
  const sfxBuf = (n) => SFX[n] || (SFX[n] = sfxFile(n, 'webm').catch(() => sfxFile(n, 'm4a')).catch(() => null));
  let warmed = false;
  function tone(kind) {
    if (S.noSound) return;
    try {
      audio();
      if (audioHeld(() => tone(kind))) return;
      const t0 = ctx.currentTime, out = ctx.createGain(), lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 2600;
      out.gain.value = 0.9;
      lp.connect(out); out.connect(ctx.destination);
      const note = (f, at, len, vol, f2) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(f, t0 + at);
        if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + at + len * 0.7);
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
        o.connect(g); g.connect(lp);
        o.start(t0 + at); o.stop(t0 + at + len + 0.02);
      };
      if (kind === 'select') { note(740, 0, 0.11, 0.07); note(1110, 0.045, 0.14, 0.055); }
      else if (kind === 'open') { note(330, 0, 0.26, 0.05, 520); note(990, 0.03, 0.2, 0.03, 1480); }
    } catch (e) { /* no sound is fine */ }
  }
  const sfx = (n) => {
    if (S.settings.sounds === false || S.noSound) return;
    if (n === 'select' || n === 'open') return tone(n);
    try {
      // The first sound (start-up) also gets the others ready, so the first move isn't silent.
      if (!warmed) { warmed = true; setTimeout(() => ['move', 'back', 'tab'].forEach(sfxBuf), 0); }
      const asked = Date.now();
      sfxBuf(n).then((buf) => {
        // A sound still loading after a moment would land late, out of step with what was pressed.
        if (!buf || Date.now() - asked > 400 && n !== 'boot') return;
        if (audioHeld(() => sfx(n))) return;
        const c = audio(), src = c.createBufferSource(), g = c.createGain();
        g.gain.value = SFX_VOL[n] || 0.4;
        src.buffer = buf; src.connect(g); g.connect(c.destination);
        // Like the old <audio>: pressing again restarts the sound instead of stacking copies.
        try { if (playing[n]) playing[n].stop(); } catch (e) { /* already ended */ }
        playing[n] = src;
        src.onended = () => { if (playing[n] === src) playing[n] = null; };
        src.start();
      }).catch(() => {});
    } catch (e) { /* no sound is fine */ }
  };  // The phone's Big Picture (phone.js) plays the same sounds, under the same Sounds switch.
  window.tvSfx = sfx;


  // ---------- the stage ----------
  // A bigger stage makes everything smaller on screen.
  const SIZES = { small: [2400, 1350], medium: [2133, 1200], large: [1920, 1080] };
  // A phone held sideways is about 400 points tall: the TV stage would shrink its words to a few
  // points, so Auto draws a little bigger there, and Smaller, Medium and Larger are steps around
  // that (the TV's steps would all be smaller than Auto on a phone).
  const PHONE = [1600, 900];
  const PHONE_SIZES = { small: [1840, 1035], medium: PHONE, large: [1480, 832] };
  // A screen 1280 pixels wide or less (a Steam Deck's 1280x800) showed the TV stage at two thirds,
  // its smallest words under 9 pixels, Valve's floor for the Deck. It draws as a phone held sideways
  // does: Auto a step bigger, and Smaller (about today's) and Larger around it.
  const smallScreen = () => screen.width * (devicePixelRatio || 1) <= 1280;
  // An iPad or an open Duo: this many of the stage's pixels to a point of the screen as it's held, so
  // the words are a size to read upright too. As wide as a TV's at most, and as a phone's at least.
  const PAD = { small: 1.95, medium: 1.7, large: 1.5 };
  function padSize(k) {
    const most = (SIZES[k] || SIZES.large)[0], least = PHONE_SIZES.large[0];
    const w = Math.round(Math.min(most, Math.max(least, window.iosPoints().w * (PAD[k] || PAD.medium))));
    return [w, Math.round(w * 9 / 16)];
  }
  function stageSize() {
    let k = S.settings.tv_size;
    // An iPhone or iPad is told apart by its screen in points: its page is drawn at the phone
    // layout's scale (phone.js iosZoom), which makes an iPad's page fewer pixels tall than a phone's limit.
    const shortSide = ios() ? Math.min(screen.width, screen.height) : Math.min(innerWidth, innerHeight);
    if ((mobile() && shortSide < 600) || smallScreen()) return PHONE_SIZES[k] || PHONE;
    if (ios()) return padSize(k);
    if (!SIZES[k]) { const w = screen.width * (devicePixelRatio || 1); k = w >= 3000 ? 'small' : w >= 2200 ? 'medium' : 'large'; }
    return SIZES[k];
  }
  const stage = () => $('.tv-stage:not(.leaving)', root);
  // Android draws the stage zoomed rather than scaled, where its web engine measures a zoomed page
  // the way it measures a scaled one (Chrome 128 and newer): boxes in the screen's pixels.
  const engine = Number((/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1]) || 0;
  const zoomed = () => android() && engine >= 128;
  // Android: the camera hole. The window reaches under it, so the backdrop fills the screen, and the
  // page's side margins grow by its size instead (--cut, in the stage's pixels; the same on both
  // sides, so the page stays centred whichever way the phone is turned).
  const CUT = { side: 0 };
  async function readCut() {
    if (ios()) return fit();
    if (!android()) return;
    try { const e = await invoke('android_insets'); CUT.side = Math.max(Number(e.left) || 0, Number(e.right) || 0); } catch (e) { return; }
    fit();
  }
  // An iPhone or iPad paints every layer at three times the page's pixels, however small it's scaled
  // afterwards: a stage twice as wide as the page cost three and a half times the painting, on every
  // page and in every move. So there the page itself takes the stage's size (phone.js iosStage), and
  // nothing is painted bigger than it shows.
  // The camera's side is kept clear as on Android, from iOS's safe area, which turns with the screen.
  // The clock and the Home bar are hidden while Big Picture is up (phone.js iosTurn), so the page
  // fills the screen top to bottom. -> what one of the page's pixels comes out at, in points.
  function iosPage(w, h) {
    if (!ios() || !TV.on || !window.iosStage) return 1;
    const page = window.iosStage(w, h);
    // The page takes its new size at once. Should the web view need a moment, it's sized again then.
    if (page.moved) requestAnimationFrame(() => fit());
    if (window.announceFit) window.announceFit();
    const e = window.iosEdges();
    Object.assign(CUT, { side: Math.max(e.left, e.right), left: e.left, right: e.right });
    return page.k;
  }
  window.tvInsets = () => { if (TV.on) readCut(); };
  // The announcement bar's button, for a game the launcher has (announce.js).
  window.tvGame = (id) => { if (TV.on) go('game', id); };
  function fit(st = stage()) {
    if (!st) return;
    const [w, h] = stageSize();
    const point = iosPage(w, h);
    // Scaled to fit the 16:9 size, then stretched to the screen's own shape, so a 16:10 Steam Deck
    // or an ultrawide is filled edge to edge instead of getting bands.
    // The space it has: the window, less the announcement bar over it when one's up (announce.js).
    const vw = root.clientWidth || innerWidth, vh = root.clientHeight || innerHeight;
    const fits = Math.min(vw / w, vh / h);
    // A page of the stage's own size, a rounded pixel off at most, isn't scaled at all.
    const k = ios() && Math.abs(fits - 1) < 0.01 ? 1 : fits;
    // Mid-switch to full screen the window can measure nothing for a moment: sized again shortly,
    // rather than drawn at no size (only the sound, nothing to see).
    if (!(k > 0) || !isFinite(k)) { clearTimeout(fit.again); fit.again = setTimeout(fit, 120); return; }
    const W = Math.round(vw / k), H = Math.round(vh / k);
    st.style.width = W + 'px';
    st.style.height = H + 'px';
    st.style.setProperty('--H', H + 'px');
    st.style.setProperty('--cut', CUT.side ? Math.ceil(CUT.side / k) + 'px' : '0px');
    // A Duo has its camera down one side only, and the other side is the page's (ios.css).
    if (ios()) for (const side of ['left', 'right']) st.style.setProperty(`--cut-${side}`, `${Math.ceil((CUT[side] || 0) / k)}px`);
    // Under the full 1920 width (a phone or small tablet held sideways) the bar tightens up so every
    // section's name stays on one line.
    st.classList.toggle('narrow', W < 1800);
    // A stage shorter than a TV's 1080 (a phone held sideways, a Steam Deck): Home's title, buttons
    // and dock are drawn a size down so they all fit under the bar.
    st.classList.toggle('short', H < 1080);
    st.classList.toggle('shorter', H < 880);
    // Cover Flow and its caption take about 800 of the stage's height under the bar; on a shorter
    // stage (a phone held sideways, or Larger) the whole row is drawn down to fit, never cut.
    // An iPad's screen is taller for its width than a TV's, and so is its stage: there the row is
    // drawn up by as much as the stage is taller than the size it was fitted to, where it stood at a
    // TV's size with an empty band over it and another under its caption.
    const flowMax = ios() ? Math.max(1, H / h) : 1;
    st.style.setProperty('--fk', Math.min(flowMax, Math.max(0.5, (H - 256) / 800)).toFixed(3));
    TV.h = H;
    const flat = zoomed() || (ios() && k === 1);
    // Laid out and painted at the screen's own pixels (sharp words, and no big picture of the
    // page to stretch and draw again while it moves), as the phone layout is.
    st.style.left = st.style.top = flat ? '0' : '';
    st.style.transform = flat ? 'none' : `translate(-50%, -50%) scale(${k})`;
    if (zoomed()) st.style.zoom = String(k);
    TV.k = k;
    // What the stage's pixels come out at on the screen, for how big a picture is worth getting.
    TV.shown = k * point;
    TV.w = W;
    root.style.setProperty('--k', k);
  }
  addEventListener('resize', () => { fit(); if (TV.on && !TV.booting && !$('.tv-boot', root)) draw(true); });
  // An iPhone or iPad gives the page the size it asked for a moment later, and says so to nobody: the
  // start-up screen was drawn for the size before, half as big as the screen, and stood small in the
  // middle of it until Home came.
  function watchSize() {
    if (!ios() || watchSize.on) return;
    watchSize.on = new ResizeObserver(() => { if (TV.on) fit(); });
    watchSize.on.observe(root);
  }

  // A name is its element's own text. A verified developer's tick after it stays beside it, and the
  // tick's spoken label ("Verified developer", inside the picture) is never read as part of the name.
  const nameText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('');
  const nameHtml = (el, text) => esc(text) + (el.dataset.tick || '');
  // Names never wrap or get cut off: smaller first, then the short name, then a glide when focused.
  // Back to its full name at its own size. Writes only, and only what changed: a page fits all its
  // names with every write first and one measuring after (a write then a read lays the whole page
  // out again, and Home has a hundred names on it).
  function fitReset(el) {
    if (!el.dataset.full) {
      el.dataset.full = nameText(el);
      const tick = el.querySelector(':scope > .vtick');
      if (tick) el.dataset.tick = tick.outerHTML;
    } else if (nameText(el) !== el.dataset.full) el.innerHTML = nameHtml(el, el.dataset.full);
    if (el.style.fontSize) el.style.fontSize = '';
    if (el.classList.contains('long')) el.classList.remove('long');
  }
  // Several names at once. Each step writes to every name that needs it and only then measures them,
  // all in one layout: one name after another laid the whole page out again for each pixel of each.
  // A name's width goes with its size, so it's taken down by as many pixels as it's too wide for.
  function fitNames(list) {
    const names = list.map(([el, floor]) => ({ el, floor, w: el.clientWidth })).filter((n) => n.w);
    for (const n of names) n.size = n.base = parseFloat(getComputedStyle(n.el).fontSize);
    const tooWide = (some) => some.map((n) => ({ n, is: n.el.scrollWidth })).filter(({ n, is }) => is > n.w + 0.5);
    // Whole pixels off its own size, the last one the first that isn't over `least`.
    const shrink = (least) => {
      for (let left = names; left.length;) {
        const over = tooWide(left).filter(({ n }) => n.size > least(n));
        for (const { n, is } of over) {
          const want = Math.min(n.size - 1, n.base - Math.ceil(n.base - n.size * (n.w + 0.5) / is));
          n.size = Math.max(want, n.base - Math.ceil(n.base - least(n)));
          n.el.style.fontSize = n.size + 'px';
        }
        left = over.map(({ n }) => n);
      }
    };
    const some = (n) => Math.max(n.floor, n.base * 0.72);
    shrink(some);
    for (const { n } of tooWide(names)) {
      const short = shortName(n.el.dataset.full);
      if (short === n.el.dataset.full) continue;
      n.el.innerHTML = nameHtml(n.el, short);
      n.el.style.fontSize = '';
      n.size = n.base;
    }
    shrink(some);
    shrink((n) => n.floor);
    for (const { n: { el, w }, is } of tooWide(names)) {
      el.classList.add('long');
      el.innerHTML = `<span class="glide">${nameHtml(el, nameText(el))}</span>`;
      el.style.setProperty('--shift', -Math.ceil(is - w + 8) + 'px');
      el.style.setProperty('--glide', Math.max(1.2, (is - w) / 60).toFixed(2) + 's');
    }
  }
  const FIT = [['.tv-h1', 48], ['.tv-card .cap b', 16], ['.tv-name', 15]];
  function fitAll(scope = root) {
    const els = [];
    for (const [sel, floor] of FIT) for (const el of $$(sel, scope)) els.push([el, floor]);
    for (const [el] of els) fitReset(el);
    fitNames(els.filter(([el]) => el.scrollWidth > el.clientWidth + 0.5));
  }

  // Grids: as many columns as fit, never ending on a lone tile.
  function evenCols(n, width, min, gap) {
    const fits = Math.max(1, Math.floor((width + gap) / (min + gap)));
    if (n <= fits) return fits;
    return [fits, fits + 1, fits - 1, fits - 2].find((c) => c >= 2 && n % c !== 1) || fits;
  }

  // Into Big Picture: the launcher fades to dark first, the window goes full screen behind the
  // dark, and only then the start-up begins, so the resize never shows.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // A phone has its own Big Picture mode, made for its screen and for fingers as well as a controller
  // (phone.js). A tablet, a handheld with a controller built in, and Android TV have this one.
  // An iPhone has its own too, and an iPad this one, by the same rule.
  const phoneBp = () => (mobile() && touchHere() && droidPhone() && window.phoneBp) || null;
  async function enter() {
    if (phoneBp()) return phoneBp().enter(padHere());
    if (TV.on) return;
    TV.on = true;
    TV.booting = true;
    hookAndroidBack();
    TV.enteredAt = performance.now();
    watchSize();
    root.innerHTML = '';
    root.hidden = false;
    root.classList.add('tv-cover');
    await wait(still() ? 0 : 240);
    // On Android it takes over from the phone layout once the dark is over it, and is drawn
    // sideways: a tablet held upright turns behind the dark, and Big Picture starts once it has.
    // An iPad or iPhone the same, turned by its own frame (phone.js iosTurn).
    if (mobile()) {
      if (window.phoneLeave) window.phoneLeave();
      if (android()) invoke('android_orientation', { landscape: true }).catch(() => {});
      if (ios() && window.iosTurn) window.iosTurn(true);
      if (window.screenSettle) await window.screenSettle(true, 160);
    }
    document.body.classList.add('tv-on');
    // An iPhone draws lighter while Big Picture is up (app.js applyLighter).
    if (ios()) applyLighter();
    // Full screen on the monitor picked in Settings; where that can't be done, full screen where the
    // window is, as before there was a choice.
    try {
      await invoke('prepare_tv_mode', { monitorId: (S.settings && S.settings.tv_monitor) || '' });
    } catch (e) {
      try { await W.setFullscreen(true); } catch (e2) { /* the window can stay as it is */ }
    }
    await wait(160);
    root.classList.remove('tv-cover');
    boot();
    // iPhone or iPad started straight into Big Picture: the app's start-up mark lifts once this is drawn.
    if (ios()) requestAnimationFrame(() => requestAnimationFrame(() => invoke('ios_frame', { cmd: 'ready' }).catch(() => {})));
    readCut();
  }
  async function leave() {
    saverClose();
    // Android has no desktop view: out of Big Picture is the phone layout (phone.js), on a touch screen.
    // The dark comes over Big Picture first, the phone layout is drawn under it and the screen turns
    // back, and the dark lifts once it has settled. An iPad or iPhone the same.
    if (mobile()) {
      if (!touchHere() || root.classList.contains('out')) return;
      // Full on a phone is for while it's up: once out of it, a controller brings the phone's own Big
      // Picture back rather than Full again (the pick goes back to the device's own, droidPhone).
      if ((S.settings.ui || {}).bp_style === 'full' && droidPhoneSized()) saveUi({ bp_style: null }, true).catch(() => {});
      root.classList.add('tv-cover', 'out');
      await wait(still() ? 0 : 220);
      TV.on = false;
      unwatchNav();
      root.innerHTML = '';
      document.body.classList.remove('tv-on');
      if (ios()) applyLighter();
      if (window.startPhone) window.startPhone();
      if (window.screenSettle) await window.screenSettle(null, 480);
      root.style.transition = 'opacity .26s ease';
      root.style.opacity = '0';
      await wait(still() ? 0 : 270);
      root.hidden = true;
      root.classList.remove('tv-cover', 'out');
      root.style.transition = '';
      root.style.opacity = '';
      return;
    }
    root.classList.add('tv-cover', 'out');
    await wait(still() ? 0 : 220);
    TV.on = false;
    unwatchNav();
    root.innerHTML = '';
    document.body.classList.remove('tv-on');
    if (ios()) applyLighter();
    try { await W.setFullscreen(false); } catch (e) { /* fine */ }
    try {
      await invoke('leave_tv_mode');
    } catch (e) {
      console.warn('leave_tv_mode failed:', e);
      await wait(250);
      try { await invoke('leave_tv_mode'); } catch (retryError) { console.warn('leave_tv_mode retry failed:', retryError); }
    }
    render(true);
    // Pictures left black by the switch out of full screen: shown or loaded again, now and once the
    // window has settled at its size.
    requestAnimationFrame(() => window.reviveImages && window.reviveImages());
    setTimeout(() => window.reviveImages && window.reviveImages(), 700);
    setTimeout(() => window.reviveImages && window.reviveImages(), 1800);
    await wait(120);
    // Then the dark lifts off the launcher.
    root.style.transition = 'opacity .22s ease';
    root.style.opacity = '0';
    await wait(still() ? 0 : 230);
    root.hidden = true;
    root.classList.remove('tv-cover', 'out');
    root.style.transition = '';
    root.style.opacity = '';
  }
  window.enterTV = enter;
  // A redraw from outside (a download's scan result came in): only on Downloads, keeping focus.
  window.tvRedraw = () => { if (TV.on && TV.view === 'downloads' && !TV.sheet) draw(true); };
  window.startTV = enter;
  // For test control (src-tauri/src/test_control): Big Picture's own page, and a way back out.
  window.tvWhere = () => ({ view: TV.view, arg: TV.arg == null ? null : TV.arg, starting: !!TV.booting });
  window.leaveTV = leave;

  function boot() {
    sfx('boot');
    root.innerHTML = `<div class="tv-stage"><div class="tv-boot"><div class="aurora"><i></i><i></i><i></i></div>
      <div class="logo"><svg width="236" height="236" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="tvb" x1="0" y1="38" x2="0" y2="218" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#34f2e8"/><stop offset="1" stop-color="#377bb6"/></linearGradient></defs><g fill="url(#tvb)" transform="translate(4 -2)"><path d="M40 40H88V168H116L64 220L12 168H40Z"/><path d="M104 40H172L216 84V116L180 152H104V116H164L180 100V92L164 76H104Z"/><path d="M132 168H184L236 220H184Z"/></g></svg>
        <img class="word" src="img/wordmark.svg" alt="RecompLauncher"></div>
      <div class="load"><div>${esc(t('Loading your library'))}<span><i></i><i></i><i></i></span></div><div class="bar"><i></i></div></div>
    </div></div>`;
    fit();
    if (!S.news) loadNews();
    setTimeout(() => {
      const b = $('.tv-boot', root);
      if (!b || !TV.on) return;
      b.classList.add('out');
      setTimeout(() => { if (!TV.on) return; fit(); TV.booting = false; TV.view = (S.settings.ui || {}).start_page === 'library' && Object.keys(S.library).length ? 'library' : (S.settings.ui || {}).start_page === 'discover' ? 'discover' : 'home'; TV.back = []; TV.enter = 'boot'; draw(); if (TV.pendingGo) { const [v, a] = TV.pendingGo; TV.pendingGo = null; window.tvGoto(v, a); } if (!S.settings.data_asked && S.settings.setup_done) setTimeout(() => window.tvAskData(), 700); }, 420);
    }, window.iosGames && window.iosGames.from.id ? 900 : 3100);
  }

  // ---------- pieces ----------
  // Full-screen art keeps its original resolution; the site's thumbnails stop at 960 pixels.
  // '' for a pack whose games' covers show there instead (wallOf).
  const heroOf = (a) => (a && !packWall(a, 'hero').length ? media(a.hero || a.cover) : '');
  // A wide card's picture (420 wide on the stage). On a phone or tablet it's sized for the screen
  // as the stage is scaled (sharpOf), which is often a smaller copy that decodes far quicker.
  const wideArt = (a) => (!a || !(a.hero || a.cover) ? '' : media(mobile() ? sharpOf(a.hero || a.cover, 460 * (TV.shown || 1)) : thumbOf(a.hero || a.cover, 960)));
  // A game's Grid picture (the website's wide picture, made with the game's title in it), sized the
  // same way: on a wide tile it shows whole, with no name written over it.
  const gridArt = (a) => { const grid = a ? gridOf(a) : ''; return !grid ? '' : media(mobile() ? sharpOf(grid, 460 * (TV.shown || 1)) : thumbOf(grid, 960)); };
  // ---------- colour from the cover ----------
  // Each game's cover gives the page its colours: a light accent (buttons, the line over the
  // title, the glow) and a deep shade that tints the backdrop. Worked out once per cover from a
  // tiny copy of it.
  const TONES = {};
  // The ones worked out already, for a page that wants its colours before it's drawn (toneNow).
  const TONED = {};
  const lighter = () => document.body.classList.contains('lighter');
  function toneOf(a) {
    if (!a) return Promise.resolve(null);
    // A pack's collage: its first cover's colours.
    const cover = packWall(a)[0] || a.cover;
    if (!cover) return Promise.resolve(null);
    if (TONES[a.id]) return TONES[a.id];
    TONES[a.id] = new Promise((res) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const N = 28, c = document.createElement('canvas');
          c.width = c.height = N;
          const x = c.getContext('2d', { willReadFrequently: true });
          x.drawImage(img, 0, 0, N, N);
          const d = x.getImageData(0, 0, N, N).data;
          // Colours sorted into twelve hues, each counted by how vivid it is; the strongest hue wins.
          const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
          let all = 0, lum = 0;
          for (let i = 0; i < d.length; i += 4) lum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
          lum /= d.length / 4;
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
            const mx = Math.max(r, g, b), mn = Math.min(r, g, b), ch = mx - mn;
            if (ch < 0.08 || mx < 0.15) continue;
            let h = mx === r ? ((g - b) / ch) % 6 : mx === g ? (b - r) / ch + 2 : (r - g) / ch + 4;
            h = (h * 60 + 360) % 360;
            const w = ch * ch * mx, bin = bins[Math.floor(h / 30) % 12];
            bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w; all += w;
          }
          const best = bins.reduce((p, q) => (q.w > p.w ? q : p));
          if (!best.w || all < 2) return res({ h: 215, s: 12, l: lum, grey: true });
          const r = best.r / best.w, g = best.g / best.w, b = best.b / best.w;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, ch = mx - mn;
          let h = mx === r ? ((g - b) / ch) % 6 : mx === g ? (b - r) / ch + 2 : (r - g) / ch + 4;
          h = Math.round((h * 60 + 360) % 360);
          const sat = ch / (1 - Math.abs(2 * l - 1) || 1);
          const S1 = Math.round(Math.min(88, Math.max(48, sat * 100)));
          res({ h, s: S1, l: lum });
        } catch (e) { res(null); }
      };
      img.onerror = () => res(null);
      img.src = media(thumbOf(cover, 400));
    });
    TONES[a.id].then((tn) => { TONED[a.id] = tn; });
    return TONES[a.id];
  }
  // Settings: Accent Color picked in place of each game's. Teal is the launcher's own (tv.css).
  const ACCENTS = { purple: { h: 268, s: 80 }, orange: { h: 28, s: 90 }, pink: { h: 330, s: 80 } };
  // The phone's own Big Picture (phone.js, Android) takes its Game Art accent from the same colours.
  window.tvToneOf = toneOf;
  // The colours for the game in view (none: the launcher's own).
  const TONE_VARS = ['--acc', '--accd', '--accink'];
  // No tone (`tn` null) is the launcher's own colours: what `root` has without any, and what a page
  // that wears its own asks for by name (tv.css). Only what's new is
  // written: everything in `el` takes its colours from it, so each write restyles all of that.
  function wearTone(el, tn) {
    const light = document.body.classList.contains('light');
    const is = !tn ? ['', '', ''] : light ? [`hsl(${tn.h} ${Math.min(tn.s, 75)}% 38%)`, `hsl(${tn.h} 40% 90%)`, '#FFFFFF']
      : [`hsl(${tn.h} ${tn.s}% 64%)`, `hsl(${tn.h} ${Math.round(tn.s * 0.55)}% 13%)`, '#08101C'];
    TONE_VARS.forEach((k, i) => {
      if (el.style.getPropertyValue(k) === is[i]) return;
      if (is[i]) el.style.setProperty(k, is[i]); else el.style.removeProperty(k);
    });
    if (el !== root) el.classList.toggle('tv-plain', !tn);
  }
  // The colours for a game, if they're known without waiting for its cover (else undefined).
  function toneNow(id) {
    const pick = (S.settings.ui || {}).tv_accent;
    if (pick === 'teal' || (!id && !ACCENTS[pick])) return null;
    if (ACCENTS[pick]) return ACCENTS[pick];
    const tn = TONED[id];
    return tn && tn.grey ? null : tn;
  }
  function setTone(id) {
    TV.toneWant = id || null;
    const paint = (tn) => {
      if (TV.toneWant !== (id || null)) return;
      if (!ios()) return wearTone(root, tn);
      // An iPhone or iPad: each page wears its own colours, only they need them, and the page being
      // got ready has them before it's painted for the first time. Around both pages at once, each
      // was restyled and painted again, its shade and its lights over the whole screen, in the middle
      // of the change. Colours that come while the page fades in wait until it's in.
      const R = TV.reveal, st = R ? R.st : stage();
      const wear = () => { if (st && TV.toneWant === (id || null)) wearTone(st, tn); };
      if (R && R.started) TV.afterReveal = wear; else wear();
    };
    const now = toneNow(id);
    if (now !== undefined) return paint(now);
    const a = byId(id) || (S.library[id] && libApp(S.library[id]));
    toneOf(a).then((tn) => paint(tn && !tn.grey ? tn : null));
  }
  const libAppOf = (id) => byId(id) || (S.library[id] ? libApp(S.library[id]) : { id, name: id });
  // A game's name as its logo when it has one (app.js logoOf), else as text. A game in several
  // editions, before one is picked, is the recomp's own name as text: its logo and game name are
  // still one edition's.
  const titleOf = (a, cls = 'tv-h1') => {
    if (noEditionYet(a)) return `<h1 class="${cls}">${esc(recompName(a))}</h1>`;
    return logoOf(a) ? `<img class="tv-logo" src="${esc(media(logoOf(a)))}" alt="${esc(a.name)}" data-fallback="${cls}">` : `<h1 class="${cls}">${esc(a.name)}</h1>`;
  };
  // Pinned games (Settings: Home Shows Pinned Games).
  const pins = () => ((S.settings.ui || {}).tv_pins || []).filter((id) => byId(id) || S.library[id]);
  const homePinned = () => (S.settings.ui || {}).tv_home === 'pinned';
  const installed = () => libRecs().sort((x, y) => (y.last_played || 0) - (x.last_played || 0) || (y.installed_at || 0) - (x.installed_at || 0)).map((g) => ({ g, a: libApp(g) }));
  // The dock and Continue playing: a recomp of several games brings only its played ones (jumpRecs).
  const recent = () => jumpRecs().sort((x, y) => (y.last_played || 0) - (x.last_played || 0) || (y.installed_at || 0) - (x.installed_at || 0)).map((g) => ({ g, a: libApp(g) }));
  const pool = () => visible().filter((a) => forOS(a) && !a.soon);
  const timeLine = (g) => {
    if (!g) return '';
    const play = gamePlaytime(byId(g.id)) || g;
    return !play.last_played ? t('Not played yet') : `${ago(play.last_played).replace(/^./, (c) => c.toUpperCase())} · ${playedFor(play)}`;
  };

  const htmlIn = (text, v) => esc(text).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
  // A wide card (Continue playing, What's new).
  function card(a, key, sub) {
    const g = S.library[a.id];
    const name = shownName(a);
    return `<button type="button" class="tv-card" data-f data-key="${key}" data-hero="${esc(a.id)}" data-go-game="${esc(a.id)}">
      <span class="ph">${esc(name)}</span>${packFour(a, 960, 'hero') || (a.hero || a.cover ? `<img src="${esc(wideArt(a))}" alt="">` : '')}
      ${S.running.has(a.id) ? `<span class="tv-badge">${esc(t('Playing'))}</span>` : S.updates[a.id] ? `<span class="tv-badge">${esc(t('Update'))}</span>` : sreqBadge(a)}
      <span class="cap"><b>${esc(name)}</b><span>${esc(sub != null ? sub : g ? timeLine(g) : a.game || '')}</span></span></button>`;
  }

  // A cover, with its name under it. `wide`: the game's Grid picture instead (its background when
  // it has none), for the Library's Wide view.
  function poster(a, key, sub, rank, move, wide) {
    const st = status(a), j = S.jobs[a.id];
    const vers = TV.view !== 'library' && !j && verGroup(a);
    // One label: with a versions count on the poster, Setup Required stays on the game's page.
    const badge = st === 'update' ? `<span class="tv-badge">${esc(t('Update'))}</span>` : st === 'uninstalling' ? `<span class="tv-badge">${esc(t('Uninstalling…'))}</span>` : st === 'running' ? `<span class="tv-badge">${esc(t('Playing'))}</span>` : st === 'soon' ? `<span class="tv-badge soon">${savedSoon(a) ? svg('heartOn', 15) : ''}${esc(t('Soon'))}</span>` : (vers ? '' : sreqBadge(a)) || (st === 'installed' && TV.view !== 'library' && !String(key).startsWith('c:') && !String(key).startsWith('inc:') ? `<span class="tv-badge left">${esc(t('Installed'))}</span>` : '');
    // A chart's rank: a plain number in a square, gold for the top three, like the website.
    const rk = rank ? `<span class="tv-rank${rank <= 3 ? ' top' : ''}">${fmtNum(rank)}</span>` : '';
    // Like the site, the chart's covers show only the rank and its change: no other tags.
    // Only Easy Setup and the versions count on a card (icons when both); Great on Deck and the
    // project's state are on the game's page.
    const easy = !rank && !j && !S.library[a.id] && easyTag(a) ? `<span class="tv-easyb${vers ? ' ico' : ''}" title="${esc(t('Easy Setup'))}" aria-label="${esc(t('Easy Setup'))}">${svg('disc', 16)}${vers ? '' : esc(t('Easy Setup'))}</span>` : '';
    // The cover's own colour glowing behind it when it's in focus: not on a phone or tablet, where a
    // blurred picture behind every cover, faded in and out on each move, cost its graphics chip more
    // than it gave (the focus ring and the backdrop already carry the game's colour there).
    const four = packFour(a, wide ? 960 : 400, wide ? 'grid' : 'cover');
    const first = four ? packWall(a, wide ? 'grid' : 'cover')[0] : a.cover;
    const pic = wide && !four ? gridArt(a) || wideArt(a) : first ? media(thumbOf(first, 400)) : '';
    const art = four || (pic ? `<img src="${esc(pic)}" alt="" loading="lazy" decoding="async">` : '');
    const name = shownName(a);
    const conId = newConId();
    const con = consoleLine(a, 'tv-con', conId, { tv: true });
    return `<div class="tv-cell">${pic && !mobile() ? `<span class="aura${wide ? ' wide' : ''}" style="background-image:url('${cssUrl(pic)}')"></span>` : ''}<button type="button" class="tv-poster${wide ? ' wide' : coverLabelPush(a)}" data-f data-key="${key}" data-hero="${esc(a.id)}" data-go-game="${esc(a.id)}" aria-label="${esc(name)}"${con ? ` aria-describedby="${conId}"` : ''}>
      <span class="ph">${esc(name)}</span>${art}${wide ? '' : coverLabel(a)}${rk}${rank ? '' : badge}${easy}${rank ? (j ? '' : move || '') : TV.view !== 'library' && !j && verGroup(a) ? `<span class="tv-vers">${svg('layers', 18)}${fmtNum(verGroup(a).list.length)}</span>` : ''}${j ? `<span class="tv-pbar"><i data-prog-bar="${esc(a.id)}" style="width:${pct(j)}%"></i></span>` : ''}</button>
      <span class="tv-name">${esc(name)}${(devOf(a) || {}).verified ? TICK(18) : ''}</span>${con}${sub ? `<span class="tv-sub">${esc(sub)}</span>` : ''}</div>`;
  }

  const btn = (key, act, label, { cls = '', icon = '', id = '', g = '' } = {}) => `<button type="button" class="tv-btn ${cls}" data-f data-key="${key}" data-tvact="${act}" data-id="${esc(id)}">${g ? glyph(g, 'tv-keyg') : icon ? svg(icon) : ''}<span>${label}</span></button>`;

  // The main button: Play, Install, Update, a download's progress, or Back to the game.
  // Setup Required: a yellow badge on the cover until it's set up (setupDone: its Easy Setup finished, or it plays already).
  // Only on a game in the player's Library, as a to-do: nothing that reads as a warning on the rest.
  const sreqBadge = (a) => S.library[a.id] && needsSetup(a) && !a.soon && !setupDone(a.id) ? `<span class="tv-badge sreq">${svg('wrench', 16)}${esc(t('Setup Required'))}</span>` : '';
  // ---------- iPhone and iPad ----------
  // Play on a game that's an app of its own opens it when iOS lets the launcher (app.js iosPlay).
  // When it didn't open, this says where the game is, as the phone layout does (phone.js iosHomeSheet). Get Again hands
  // it to AltStore or SideStore once more.
  function iosHome(id) {
    const head = `<h3>${esc(t('Open It from Your Home Screen'))}</h3><p class="tv-sh-p">${esc(t('The launcher couldn\'t open it from here. If the game isn\'t on your Home Screen yet, finish installing it in AltStore or SideStore, or get it again.'))}</p>`;
    sheet('', [
      { label: t('OK'), icon: 'check', run: () => {} },
      { label: t('Get Again'), icon: 'down', run: () => startInstall(id, undefined, (S.library[id] || {}).tag || undefined).then(() => draw(true)) },
    ], 'tv-ask', head);
  }
  // Every Play in Big Picture goes through here.
  const play = (id) => (ios() ? iosPlay(id, iosHome) : playGame(id));
  // What installs the games: the launcher itself, or AltStore or SideStore, each game then an app of
  // its own on the Home Screen. In an app built without the part that runs games (iosGames.noPart)
  // one of the two is asked for before the first game. tag: the release picked, kept for after.
  const IOS_STORES = [['altstore', 'AltStore'], ['sidestore', 'SideStore']];
  function iosPickStore(id, tag) {
    const head = `<h3>${esc(t('Install With'))}</h3><p class="tv-sh-p">${esc(t('iPhones don\'t let one app install another. Pick the app that installs your games: it signs each one with your own Apple ID. You can change this in Settings.'))}</p>`;
    const pick = ([k, name]) => ({ label: name, icon: 'down', run: async () => { await saveUi({ ios_get: k }, true); if (id) await startInstall(id, undefined, tag || undefined); draw(true); } });
    sheet('', IOS_STORES.map(pick).concat([{ label: t('Not Now'), icon: 'close', run: () => {} }]), 'tv-ask', head);
  }
  // Settings, Install With and Game Signing.
  const iosWith = () => [...(window.iosGames.noPart() ? [] : [['', 'RecompLauncher']]), ...IOS_STORES];
  const iosWithNow = () => iosWith().find(([k]) => k === window.iosGames.store()) || iosWith()[0];
  const iosRows = () => {
    const now = iosWithNow();
    const pick = `<button type="button" class="tv-item" data-f data-key="s:ioswith" data-tvact="ioswith" data-seg="1" data-val="${esc(now[1])}"><span class="k">${esc(t('Install With'))}<small>${esc(now[0] ? t('Each game is an app of its own on your Home Screen') : t('Games go inside the launcher and open from here'))}</small></span><span class="tv-seg">${iosWith().map((x) => `<span class="${x[0] === now[0] ? 'on' : ''}">${esc(x[1])}</span>`).join('')}</span></button>`;
    if (window.iosGames.hands()) return pick;
    return `${pick}<button type="button" class="tv-item" data-f data-key="s:iossign" data-tvact="iossign"><span class="k">${esc(t('Game Signing'))}<small>${esc(window.iosGames.line())}</small></span>${svg('chevR', 30)}</button>`;
  };
  // Setting games up (ios.js): the certificate that signs them. What it shows changes as it goes, so
  // the sheet is put up again for each step.
  function iosSet() {
    const G = window.iosGames, v = G.view();
    const steps = v.steps ? `<ol class="tv-sreq-steps">${v.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : '';
    const note = v.no ? `<p class="tv-sh-p ed-warn">${esc(v.no)}</p>` : v.ok ? `<p class="tv-sh-p"><b>${esc(v.ok)}</b></p>` : '';
    const facts = v.facts ? `<dl class="tv-igq">${v.facts.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('')}</dl>` : '';
    const items = v.acts.map(([k, label, main]) => ({ label, icon: main ? 'check' : 'chevR', focus: main, run: () => G.act(k) }));
    const out = { label: v.ok ? t('Done') : t('Not Now'), icon: v.ok ? 'check' : 'close', focus: !!v.ok, run: () => G.closed() };
    if (v.ok) items.unshift(out); else if (!v.facts) items.push(out);
    sheet('', items, 'tv-ask ios', `<h3>${esc(v.title)}</h3>${v.text ? `<p class="tv-sh-p">${esc(v.text)}</p>` : ''}${steps}${facts}${note}`);
    TV.sheet.igs = true;
  }
  // A press on the sheet closes it before its step runs, so the next one opens fresh. One that's
  // still up (the store's answer came in) goes at once, with no fade under the new one.
  function iosPaint() {
    if (TV.sheet && !TV.sheet.igs) return;
    if (!TV.sheet && !window.iosGames.going()) return draw(true);
    const old = topSheet();
    if (old) old.remove();
    TV.sheet = null;
    iosSet();
  }
  function iosTell(m) {
    const head = `<h3>${esc(m.title)}</h3><p class="tv-sh-p">${esc(m.text)}</p>${m.more ? `<pre class="tv-igmore" dir="ltr">${esc(m.more)}</pre>` : ''}`;
    sheet('', m.acts.map(([k, label, main]) => ({ label, icon: k === 'play' ? 'play' : k === 'get' ? 'down' : 'check', focus: main, run: () => window.iosGames.told(k, m.id) })), 'tv-ask ios', head);
  }
  if (window.iosGames) {
    window.iosGames.layout({ up: () => TV.on && !TV.booting && !!stage(), big: () => true, open: iosSet, close: () => { if (TV.sheet && TV.sheet.igs) closeSheet(); }, paint: iosPaint, tell: iosTell, pick: iosPickStore, resume: (id) => { if (TV.view !== 'game') go('game', id); } });
  }
  // What a Setup Required recomp needs on the PC, as a sheet to read: its developer's steps, the
  // README and its folder. A note, never a gate: Play is on the game's page and just runs.
  function tvSetupReq(id) {
    const a = byId(id);
    if (!a) return;
    const inst = S.library[id];
    const steps = devSteps(a);
    const readme = a.setup_readme || (a.repo ? window.repoReadme(a.repo) : '');
    const head = `<h3>${esc(tf('Set up {name}', { name: a.name }))}</h3><p class="tv-sreq-p">${esc(t('This one needs a few things on your PC before it plays. Do these once, in order:'))}</p>
      ${steps.length ? `<ol class="tv-sreq-steps">${steps.map((x) => `<li dir="auto">${esc(x)}</li>`).join('')}</ol>` : `<p class="tv-sreq-p">${esc(t('Its developer\'s README has the steps.'))}</p>`}
      ${inst ? '' : `<p class="tv-sreq-p dim">${esc(t('Install it first, then come back here.'))}</p>`}`;
    const items = [readme ? { label: t('Open the README'), icon: 'page', run: () => invoke('open_url', { url: readme }).catch(fail) } : null];
    if (inst) items.push({ label: t('Open its folder'), icon: 'folder', run: () => invoke('open_folder', { id }).catch(fail) },
      { label: t('Play'), icon: 'play', run: () => play(id) },
      { label: t('Close'), icon: 'chevL', run: () => {} });
    else items.push({ label: t('Install'), sub: a.size || '', icon: 'down', run: () => startInstall(id).then(() => draw(true)) }, { label: t('Close'), icon: 'chevL', run: () => {} });
    sheet(tf('Set up {name}', { name: a.name }), items.filter(Boolean), 'sreq', head);
  }
  // Where a new game goes (app.js locationModal), as a sheet: each library, the default first.
  window.tvLocation = (id) => {
    if (!TV.on) return false;
    const a = byId(id) || { name: id };
    const libs = (S.libs && S.libs.length ? S.libs : [{ path: S.settings.library_dir, default: true }]).slice().sort((x, y) => (y.default ? 1 : 0) - (x.default ? 1 : 0));
    const go = async (dir) => { await saveSettings({ asked_location: true }); await startInstall(id, dir || S.settings.library_dir); draw(true); };
    const items = libs.map((l) => ({ label: l.path, sub: [l.free != null ? tf('{free} free', { free: fmtB(l.free) }) : '', l.default ? t('default') : ''].filter(Boolean).join(' · '), icon: 'folder', run: () => go(l.path) }));
    items.push({ label: t('Cancel'), icon: 'chevL', gap: true, run: () => {} });
    const title = tf('Where should {name} go?', { name: a.name });
    sheet(title, items, 'where', `<h3>${esc(title)}</h3><p class="tv-sreq-p dim">${esc(t('Each game gets its own folder in your Recomp Library. Updates always go to the same place, and you can move a game to another drive later.'))}</p>`);
    return true;
  };
  // The Linux build or the Windows one (app.js pickBuild), as a sheet: the desktop's dialog has no
  // way to move between its buttons with a controller, so only the highlighted one could be picked.
  // Starts on the one the desktop lights.
  window.tvPickBuild = (title, say, choices, go) => {
    if (!TV.on) return false;
    const pick = (system) => { go(system); draw(true); };
    const items = choices.map((c) => ({ label: c.label, sub: c.sub, tag: c.tag, pill: c.pill, icon: 'down', focus: c.lit, run: () => pick(c.system) }));
    items.push({ label: t('Cancel'), icon: 'chevL', gap: true, run: () => {} });
    sheet(title, items, 'where', `<h3>${esc(title)}</h3><p class="tv-sreq-p dim">${esc(say)}</p>`);
    return true;
  };
  // A game whose folder isn't there (app.js missingModal), as a sheet for the controller.
  window.tvMissing = (id) => {
    if (!TV.on) return false;
    const g = S.library[id];
    if (!g) return true;
    const a = libAppOf(id);
    const head = `<h3>${esc(tf('Can\'t Find {name}', { name: a.name }))}</h3><p class="tv-sh-p">${esc(t('Its folder isn\'t where it was. If it\'s on a drive that isn\'t connected, connect it and try again.'))}</p><p class="tv-sh-p" dir="ltr">${esc(g.path)}</p>`;
    sheet('', [
      { label: t('Try Again'), icon: 'refresh', run: async () => { await refreshState(); draw(true); if (S.missing.has(id)) window.tvMissing(id); else play(id); } },
      { label: t('Find Its Folder…'), icon: 'folder', run: async () => {
        const p = await pickFile({ title: tf('Where {name} is now', { name: a.name }), directory: true }).catch(fail);
        if (!p) return;
        try { S.library[id] = await invoke('locate_game', { id, path: typeof p === 'string' ? p : p.path }); await refreshState(); draw(true); toast(tf('Found {name}.', { name: a.name })); } catch (e) { fail(e); }
      } },
      { label: t('Remove from Library'), icon: 'bin', run: async () => { try { await invoke('forget_game', { id }); if (window.keepOut) await window.keepOut(id); await refreshState(); draw(true); } catch (e) { fail(e); } } },
    ], '', head);
    return true;
  };
  // Sharing, asked once of players who had the launcher before it was asked (app.js askData).
  window.tvAskData = () => {
    if (!TV.on) return false;
    if (TV.booting || TV.flying || !stage() || TV.sheet) { setTimeout(() => window.tvAskData(), 400); return true; }
    if (S.settings.data_asked) return true;
    const set = async (u, s) => { await saveSettings({ data_asked: true, share_usage: u, share_stats: s }, true); };
    const head = `<h3>${esc(t('Help Improve RecompLauncher?'))}</h3><p class="tv-sh-p">${esc(t('RecompLauncher can send a little information to help fix problems and see what players use. Nothing is sent unless you say so, and you can change this any time in Settings.'))}</p>`;
    sheet('', [
      { label: t('Don\'t Share'), sub: t('Nothing is sent'), icon: 'close', run: () => set(false, false) },
      { label: t('Share Anonymous Stats'), sub: t('When the launcher is open and which recomps are played, under a random ID'), icon: 'check', run: () => set(false, true) },
      { label: t('Share Both'), sub: S.os === 'android' || S.os === 'ios' ? t('Also your device\'s model and what went wrong when a game crashes. No names, no files.') : t('Also your PC\'s parts and what went wrong when a game crashes. No names, no files.'), icon: 'check', run: () => set(true, true) },
    ], 'tv-ask', head);
    return true;
  };
  // Cloud saves for every game, asked once after signing in (account.js askCloudAll): true,
  // false, or null when closed without an answer.
  window.tvCloudAll = (title, lead, choices) => new Promise((res) => {
    const show = () => {
      if (!TV.on) return res(null);
      if (TV.booting || TV.flying || !stage() || TV.sheet) return setTimeout(show, 400);
      let done = false;
      const fin = (v) => { if (!done) { done = true; res(v); } };
      const head = `<h3>${esc(title)}</h3><p class="tv-sh-p">${esc(lead)}</p>`;
      const items = choices.map((c) => ({ label: c.label, tag: c.tag, sub: c.sub, icon: c.tvIcon, run: () => fin(c.v) }));
      sheet('', items, 'tv-ask', head);
      TV.sheet.onClose = () => setTimeout(() => fin(null), 0);
    };
    show();
  });
  window.tvSetupReq = (id) => {
    if (!TV.on) return false;
    if (TV.booting || TV.flying || !stage()) { setTimeout(() => window.tvSetupReq(id), 300); return true; }
    tvSetupReq(id);
    return true;
  };
  // `want`: the game's page, where Save (Coming Soon) and Add to Library carry how many want it (wantTag in app.js).
  function mainButton(a, key, want = false) {
    const st = status(a), id = a.id;
    const wants = () => (want && !a.custom ? wantTag(wantCount(id)) : '');
    // A release that carries several games (a pack): each is set up and played from its own page, so
    // the release's main button goes to them (the row below), and says the pack is installed (its
    // games in that row then carry no Installed label). An update stays the release's own. One that
    // isn't installed yet only installs: its games are in that row.
    if (key === 'g-main' && isPackPage(a) && st === 'get') return btn(key, 'install', esc(t('Install')), { cls: 'main', id, g: 'a' });
    if (key === 'g-main' && isPackPage(a) && !['running', 'uninstalling', 'settingup', 'busy', 'paused', 'update'].includes(st)) {
      return btn(key, 'pickgame', esc(S.library[id] ? t('Installed · Choose a Game') : t('Choose a Game')), { cls: 'main', id, g: 'a', icon: 'grid' });
    }
    switch (st) {
      case 'running': return btn(key, 'resume', esc(t('Back to the game')), { cls: 'main', id, g: 'a' });
      case 'uninstalling': return `<button type="button" class="tv-btn" data-f data-key="${key}" disabled><span>${esc(t('Uninstalling…'))}</span></button>`;
      case 'settingup': {
        const sj = S.setupJobs && (S.setupJobs[id] || S.setupJobs[parentId(id)]);
        // Said as on the desktop's game page and Downloads: "Building the game · 42%".
        if (sj) return btn(key, 'setup-reopen', esc(setupLine(sj)), { cls: 'main', id, g: 'a' });
        return `<button type="button" class="tv-btn" data-f data-key="${key}" disabled><span>${esc(t('Its setup is open'))}</span></button>`;
      }
      case 'busy': return `<button type="button" class="tv-btn wide" data-f data-key="${key}" data-tvact="cancel" data-id="${esc(id)}">${glyph('a', 'tv-keyg')}${progress(id)}</button>`;
      case 'paused': return btn(key, 'dl-resume', esc(t('Resume')), { cls: 'main', id, g: 'a' });
      case 'update': return btn(key, 'install', esc(t('Update now')), { cls: 'main', id, g: 'a' });
      case 'installed': { return easyNotReady(id) ? btn(key, 'setup', esc(t('Easy Setup')), { cls: 'main easy', id, g: 'a' }) : btn(key, 'play', esc(isServer(byId(id) || { id }) ? t('Start Server') : t('Play')), { cls: 'main', id, g: 'a' }); }
      case 'soon': return a.custom ? `<button type="button" class="tv-btn" data-f data-key="${key}" disabled><span>${esc(t('Coming soon'))}</span></button>` : isSaved(id) ? btn(key, 'unsave', esc(t('Saved')) + wants(), { cls: 'save-on', id, icon: 'heartOn' }) : btn(key, 'addlib', esc(t('Save')) + wants(), { cls: 'main', id, icon: 'heart' });
      case 'nobuild': return `<button type="button" class="tv-btn" data-f data-key="${key}" disabled><span>${esc(noBuildText(a))}</span></button>`;
      default: return isSaved(id) ? btn(key, 'install', esc(turnkey(a) ? t('Easy Setup') : t('Install')), { cls: turnkey(a) ? 'main easy' : 'main', id, g: 'a' }) : btn(key, 'addlib', esc(t('Add to Library')) + wants(), { cls: 'main', id, g: 'a' });
    }
  }

  const updatesReady = () => Object.keys(S.updates || {}).filter((id) => S.library[id] && !S.jobs[id]).length + (S.launcherUpd ? 1 : 0);
  // Settings, or its Customization page: the same rows and the same panel beside them.
  const setView = () => TV.view === 'settings' || TV.view === 'custom';
  const tabOf = () => (['about', 'saves', 'storage', 'custom', 'plugins'].includes(TV.view) ? 'settings' : TV.view === 'player' ? 'achievements' : GAMEVIEWS.includes(TV.view) ? TV.from || 'home' : TV.view);
  const clock = () => new Date().toLocaleTimeString(curLocale(), timeOpts({ hour: 'numeric', minute: '2-digit' }));
  // The bar's left end stays empty (it keeps its place, so the sections stay in the middle): the
  // mark there looked out of place next to the sections.
  const bar = () => `<header class="tv-bar"><div class="tv-brand" aria-hidden="true"></div>
    <nav class="tv-nav" aria-label="${esc(t('Sections'))}">${glyph('lb', 'tv-bumpg')}<span class="tv-tab-pill" aria-hidden="true"></span>${tvTabs().map(([k, n]) => `<button type="button" class="tv-tab${tabOf() === k ? ' on' : ''}" data-f data-key="tab:${k}" data-tab="${k}">${esc(t(n))}${k === 'downloads' && updatesReady() ? `<b class="tv-tab-n">${updatesReady()}</b>` : ''}</button>`).join('')}${glyph('rb', 'tv-bumpg')}</nav>
    <div class="tv-status"><span class="tv-clock" id="tv-clock">${clock()}</span></div></header>`;
  // The game page has a Back pill instead of the sections.
  const gameBar = () => `<header class="tv-bar"><button type="button" class="tv-back" data-f data-key="back" data-tvact="back">${glyph('b', 'tv-keyg')}<span>${esc(t('Back'))}</span></button><span></span>
    <div class="tv-status"><span class="tv-clock" id="tv-clock">${clock()}</span></div></header>`;

  function hints(list) {
    const g = (k) => k.toLowerCase().split('+').map((n) => glyph(n)).join('<em>+</em>');
    const playing = S.running.size > 0;
    return `<footer class="tv-hints">${list.map(([k, l]) => `<span>${g(k)}${esc(l)}</span>`).join('')}${playing ? `<span class="end">${glyph('view')}${esc(t('Hold for the quick menu'))}</span>` : ''}</footer>`;
  }

  const region = (inner, cls = '') => `<main class="tv-region ${cls}"><div class="tv-scroll" id="tv-scroll">${inner}</div></main>`;
  // The game's art, blurred soft (most of it is small), washed with the cover's colours.
  const bgMode = () => (S.settings.ui || {}).tv_bg || '';
  // Backdrop: Your Picture (not on Android or an iPhone): a picture of the player's own, kept in the launcher's
  // covers folder (backdrop_pick in art.rs), where the window may show it. None kept: Aurora.
  const ownBg = () => (S.os !== 'android' && bgMode() === 'pic' && (S.settings.ui || {}).tv_bg_file) || '';
  const bgModes = () => ['', 'grid', 'drift', 'art'].concat(S.os === 'android' || S.os === 'ios' ? [] : ['pic']);
  // Home and Cover Flow show the launcher's own backdrop (lit in the game's colours) unless the
  // player picked the game's art; other pages always show the launcher's, game pages the game's.
  const backdrop = (a, cls = '') => ((cls === 'home' || cls === 'flowbg') && bgMode() !== 'art') || (!a && cls !== 'flowbg')
    ? `<div class="tv-full amb ${cls}" id="tv-bg"></div>`
    : `<div class="tv-full ${cls}" id="tv-bg">${wallOf(a) || (a && (a.hero || a.cover) ? `<img src="${esc(heroOf(a))}" alt="">` : '<div class="tv-glow"></div>')}<i class="tv-bokeh" aria-hidden="true"></i></div>`;
  // A pack with no background of its own: its games' covers, as on the desktop (packWall). Plain
  // tiles, drawn once: nothing on them moves with the focus.
  const wallOf = (a) => { const w = packWall(a, 'hero'); return w.length ? `<div class="tv-wall" data-wall="${esc(wallKey(a))}" aria-hidden="true">${wallTiles(w, 40, WALL_W, 10)}</div>` : ''; };
  // `raw`: the title is HTML already (with a tag after it).
  const pageHead = (title, sub, raw) => `<div class="tv-head"><h2>${raw ? title : esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
  const row = (name, title, items) => `<section class="tv-sec" data-sec="${name}"><h3>${esc(title)}</h3><div class="tv-rowview"><div class="tv-row" data-row="${name}">${items}</div></div></section>`;

  // ---------- pages ----------
  // Home's dock: your pinned games (Settings), else the ones you played last, all in one row.
  const DOCK_MAX = 12;
  // Each row under the dock shows this many at most. Home draws every row at once, and a row of
  // every Easy Setup game made it hundreds of covers: each move then restyled all of them.
  const HOME_ROW = 14;
  function dockList() {
    if (homePinned()) { const p = pins().map(libAppOf); if (p.length) return { list: p, kind: 'pinned' }; }
    const mine = recent().map((x) => x.a);
    if (mine.length) return { list: mine.slice(0, DOCK_MAX), kind: 'mine' };
    // Nothing installed yet: the games picked for the top of Home, in their order.
    const picked = window.bannerApps && bannerApps();
    return picked ? { list: turnkeyFirst(picked), kind: 'banner' } : { list: turnkeyFirst(oneEach(pool().filter(notPC).sort(byDl)).slice(0, 10)), kind: 'top' };
  }
  // Notes from the RecompStore team, under the header: B or the X closes one for good.
  function tvNotes() {
    // One at a time, in the room beside the game's name (closing it brings the next).
    const n = notesShown()[0];
    if (!n) return '';
    const link = httpsOnly(n.link);
    return `<div class="tv-notes"><div class="tv-tnote ${esc(n.tone || 'cyan')}" role="note"><div class="tn-top"><span class="tn-l">RecompLauncher</span><button type="button" class="tv-btn sm tv-tnote-x" data-f data-key="note:x:${esc(n.id)}" data-tvact="notex" data-n="${esc(n.id)}" aria-label="${esc(t('Close'))}">${svg('stop', 20)}</button></div><p dir="auto">${esc(n.body)}</p>${link ? `<div class="tn-acts"><button type="button" class="tv-btn sm" data-f data-key="note:l:${esc(n.id)}" data-tvact="noteurl" data-url="${esc(link)}"><span>${esc(n.linkText || t('Learn More'))}</span></button></div>` : ''}</div></div>`;
  }
  // Big Picture's own rows, each under the name the website's Home page list uses for the desktop
  // row it matches (admin: Launcher > Home page), in the order they come without that list.
  // Jump back in is the row of your games when the dock shows your pinned ones.
  const TV_HOME_ROWS = ['played', 'favs', 'found', 'ready', 'easy', 'news', 'updated', 'follow', 'new', 'trend'];
  // Each row's name, as it shows on Home.
  const ROW_NAMES = { played: N_('Continue playing'), favs: N_('Favorites'), found: N_('Found in your folders'), ready: N_('Ready to Play'), easy: N_('Drop in Your Copy'), news: N_('What\'s new for your games'), updated: N_('Recently updated'), follow: N_('From developers you follow'), new: N_('Just added'), trend: N_('Trending This Week') };
  // Trending This Week is Most played until this week's chart is in.
  const rowName = (id) => (id === 'trend' && !trendList(pool()).length ? t('Most played') : t(ROW_NAMES[id] || id));
  // The website's list when there is one (the same one the desktop's Home follows: its order, its
  // hidden rows, its info boxes and banners), else the order above.
  const sitePlan = () => (S.home ? homePlan(S.home) : TV_HOME_ROWS.map((id) => ({ k: 'row', id })));
  // Settings > Home Rows: the rows the player hid, and their own order ({ order, hide }, row ids).
  function myRows() {
    const m = (S.settings.ui || {}).tv_rows || {};
    return { order: Array.isArray(m.order) ? m.order : [], hide: Array.isArray(m.hide) ? m.hide : [] };
  }
  // The rows Home can show, in the player's order. One they haven't placed (new in this version, or
  // brought back on the website) keeps its place among the others they haven't placed, after theirs.
  function rowOrder() {
    const { order } = myRows();
    const ids = sitePlan().filter((x) => x.k === 'row').map((x) => x.id);
    const rank = (id) => (order.includes(id) ? order.indexOf(id) : order.length + ids.indexOf(id));
    return [...ids].sort((p, q) => rank(p) - rank(q));
  }
  // The website's list with the player's rows: rows take each other's places, so the website's info
  // boxes and banners keep theirs, and the rows they hid come out.
  function homePlanMine() {
    const ids = rowOrder(), { hide } = myRows();
    let n = 0;
    const plan = sitePlan().map((x) => (x.k === 'row' ? { k: 'row', id: ids[n++] } : x));
    return plan.filter((x) => !(x.k === 'row' && hide.includes(x.id)));
  }
  // What goes under the dock, top to bottom.
  function tvHomeRows(d, games) {
    const byRow = {
      played: () => {
        const mine = d.kind === 'pinned' ? recent().map((x) => x.a) : [];
        return mine.length ? row('cont', t('Continue playing'), mine.slice(0, 14).map((a) => poster(a, 'c2:' + a.id, timeLine(S.library[a.id]))).join('')) : '';
      },
      favs: () => {
        const fav = favs().map((id) => libApp(S.library[id]));
        return fav.length ? row('favs', t('Favorites'), fav.slice(0, 14).map((a) => poster(a, 'fv:' + a.id)).join('')) : '';
      },
      // With nothing found and no folder picked yet, the same box as the desktop's: what the scan
      // does, and a button to pick a folder.
      found: () => {
        const owned = foundInFolders();
        if (owned.length) return row('own', t('Found in your folders'), owned.slice(0, HOME_ROW).map((a) => poster(a, 'o:' + a.id, t('You have it'))).join(''));
        // A phone doesn't run games from ROM folders: no box there.
        return (S.settings.rom_dirs || []).length || S.os === 'android' || S.os === 'ios' ? '' : tvFoundBox();
      },
      ready: () => {
        const ready = oneEach(games.filter(easyTag).sort(byNew), true);
        return ready.length >= 4 ? row('ready', t('Ready to Play'), ready.slice(0, 14).map((a) => poster(a, 'r:' + a.id)).join('')) : '';
      },
      easy: () => {
        const disc = oneEach(games.filter((a) => S.easy.has(a.parent || a.id) && easyTag(a) && !haveAny(a)));
        return disc.length >= 2 ? row('disc', t('Drop in Your Copy'), disc.slice(0, HOME_ROW).map((a) => poster(a, 'e:' + a.id, t('Easy Setup'))).join('')) : '';
      },
      news: () => {
        const news = (S.news || []).filter((x) => byId(x.id) || S.library[x.id]).slice(0, 8);
        return news.length ? row('news', t('What\'s new for your games'), news.map((x) => card(byId(x.id) || { id: x.id, name: x.name }, `w:${x.id}:${x.tag}`, `${x.title.startsWith(x.name) ? x.tag : x.title} · ${date(x.date)}`)).join('')) : '';
      },
      updated: () => {
        const upd = recentlyUpdated(games).slice(0, 14);
        return upd.length ? row('upd', t('Recently updated'), upd.map((a) => poster(a, 'u:' + a.id, tf('Updated {when}', { when: ago(Date.parse(a.released) / 1000) }))).join('')) : '';
      },
      follow: () => {
        if (!follows().length) return '';
        const mine = oneEach(games.filter((a) => a.dev && follows().includes(a.dev)).sort(byNew), true);
        return mine.length ? row('follow', t('From developers you follow'), mine.slice(0, 14).map((a) => poster(a, 'fl:' + a.id, (devOf(a) || {}).name || a.author || '')).join('')) : '';
      },
      new: () => row('new', t('Just added'), turnkeyFirst(oneEach([...games].sort(byNew), true).slice(0, 14)).map((a) => poster(a, 'n:' + a.id)).join('')),
      // This week's chart when it's in (each version on its own, with the chart's ranks), else the most played.
      trend: () => {
        const trend = trendList(pool());
        if (trend.length) return row('trend', t('Trending This Week'), trend.slice(0, 14).map(({ a, e }) => poster(a, 'tr:' + a.id, byLine(a), Number(e.rank), trendChip(e, 'tv-move'))).join(''));
        if (d.kind === 'top') return '';
        return row('top', t('Most played'), turnkeyFirst(oneEach(pool().filter(notPC).sort(byDl)).slice(0, 14)).map((a) => poster(a, 't:' + a.id)).join(''));
      },
    };
    const plan = homePlanMine();
    // Android while it's for testers only: why the list is empty, and Sign In when that's the fix.
    if (S.listGate) plan.unshift({ k: 'gate' });
    return plan.map((x) => {
      if (x.k === 'gate') return tvGateBox();
      if (x.k === 'row') return byRow[x.id] ? byRow[x.id]() : '';
      if (x.k === 'banner') return tvHomeBanner(x);
      if (x.k === 'box') return tvHomeBox(x);
      return '';
    });
  }
  function tvGateBox() {
    const add = S.account && S.account.signedIn ? '' : `<div class="tv-acts"><button type="button" class="tv-btn sm" data-f data-key="gate:in" data-tvact="signin"><span>${esc(t('Sign in'))}</span></button></div>`;
    return `<section class="tv-sec tv-hbox" data-sec="gate"><div class="tv-hbox-in"><span class="ic">${DISC_L}</span><div class="k"><b dir="auto">${esc(t('Android games'))}</b><p dir="auto">${esc(t(S.listGate))}</p></div>${add}</div></section>`;
  }
  // The desktop's "It finds the games you already have" box (foundCallout), as an info box.
  function tvFoundBox() {
    const add = `<div class="tv-acts"><button type="button" class="tv-btn sm" data-f data-key="found:add" data-tvact="romadd"><span>${esc(t('Add a folder'))}</span></button></div>`;
    return `<section class="tv-sec tv-hbox" data-sec="found"><div class="tv-hbox-in"><span class="ic">${DISC_L}</span><div class="k"><b dir="auto">${esc(t('It finds the games you already have'))}</b><p dir="auto">${esc(t('Point the launcher at your ROM and disc image folders. It shows which have recomps and sets them up with your copy.'))}</p></div>${add}</div></section>`;
  }
  // An info box from the website's list, as wide as a row, in the player's language when it's
  // translated (homeWord, as on the desktop). Its button and its close button (when
  // it has them) are picked with the controller like any other; one with neither shows above the
  // row under it (keepInView), since nothing in it can take the focus.
  function tvHomeBox(x) {
    if (!homeBoxShows(x)) return '';
    const id = String(Number(x.id) || 0);
    const title = homeWord(x, 'title'), text = homeWord(x, 'text'), label = homeWord(x, 'btn');
    const goBtn = homeBoxAct(x) ? `<button type="button" class="tv-btn sm" data-f data-key="hb:${id}:go" data-tvact="hbgo" data-id="${id}"><span>${esc(label)}</span></button>` : '';
    const close = x.close ? `<button type="button" class="tv-btn sm tv-hbox-x" data-f data-key="hb:${id}:x" data-tvact="hbclose" data-id="${id}" aria-label="${esc(t('Close'))}">${svg('stop', 20)}</button>` : '';
    const acts = goBtn || close ? `<div class="tv-acts">${goBtn}${close}</div>` : '';
    const words = `${title ? `<b dir="auto">${esc(title)}</b>` : ''}${text ? `<p dir="auto">${esc(text)}</p>` : ''}`;
    return `<section class="tv-sec tv-hbox${acts ? '' : ' still'}" data-sec="hb:${id}"><div class="tv-hbox-in"><span class="ic">${homeIcon(x.icon)}</span><div class="k">${words}</div>${acts}</div></section>`;
  }
  // A banner spot from the website's list: what's booked in it, as wide as a row. A opens it; its
  // views and clicks count as on the desktop (sponsWatch, api/spons.php).
  function tvHomeBanner(x) {
    const sp = x && x.sp;
    if (!sp || !sp.id || !sp.img || sponsOff()) return '';
    const id = String(Number(sp.id) || 0);
    const img = /^https?:/i.test(sp.img) ? sp.img : SITE + sp.img;
    return `<section class="tv-sec tv-hban" data-sec="hbn:${id}"><button type="button" class="tv-spb" data-f data-key="hbn:${id}" data-tvact="spgo" data-id="${id}" data-sp="${id}" aria-label="${esc(sp.alt || '')}"><img src="${esc(media(img))}" alt="${esc(sp.alt || '')}" decoding="async"><span class="sp-tag">${esc(sp.house ? t('From us') : t('Sponsored'))}</span></button></section>`;
  }
  // The box behind a button, looked up again in the list (the page's own copy of it is never trusted).
  const homeBoxOf = (id) => ((S.home && S.home.items) || []).find((x) => x && x.k === 'box' && String(Number(x.id) || 0) === String(id)) || null;
  async function tvHomeBoxGo(id) {
    const a = homeBoxAct(homeBoxOf(id));
    if (!a) return;
    sfx('select');
    if (a.act === 'rom-add') { await addRomFolder(); return draw(true); }
    if (a.act === 'go') return switchTo(a.view, 'in');
    if (a.act === 'game') return go('game', a.id);
    return invoke('open_url', { url: a.url }).catch(fail);
  }
  async function tvHomeBoxClose(id) {
    const n = Number(id);
    if (!n) return;
    sfx('back');
    // The focus goes on to what's under the box (or over it, when it was the last thing on Home).
    const sec = $(`.tv-stage:not(.leaving) [data-sec="hb:${n}"]`, root);
    const near = (el, way) => { for (let s = el && el[way]; s; s = s[way]) { const f = $('[data-f]', s); if (f) return f; } return null; };
    const next = near(sec, 'nextElementSibling') || near(sec, 'previousElementSibling');
    if (next) TV.focusKey = next.dataset.key;
    await saveUi({ home_closed: [...homeClosed().filter((x) => x !== n), n].slice(-50) });
    draw(true);
  }

  // Settings > Home Rows: every row Home can show, in the player's order, each marked shown or
  // hidden. A on one picks what to do with it (tvRowSheet), and the list comes back after.
  function tvRowsSheet(at = 0) {
    const { order, hide } = myRows();
    const items = rowOrder().map((id) => {
      const off = hide.includes(id);
      return { label: rowName(id), sub: off ? t('Hidden') : t('On Home'), icon: off ? 'close' : 'check', cls: off ? 'off' : '', run: () => setTimeout(() => tvRowSheet(id), 250) };
    });
    if (order.length || hide.length) items.push({ gap: true, label: t('Reset to Default'), sub: t('The rows in the usual order, all shown'), icon: 'history', run: () => saveRows([], [], null) });
    sheet(t('Home Rows'), items, 'tv-rowsheet');
    const el = at && $(`.tv-rowsheet:not(.out) [data-sheet="${at}"]`, stage());
    if (el) focus(el, true);
  }
  // One row: show or hide it, or move it.
  function tvRowSheet(id) {
    const ids = rowOrder(), i = ids.indexOf(id), { order, hide } = myRows();
    const moved = (j) => { const o = ids.filter((x) => x !== id); o.splice(j, 0, id); return o; };
    // Showing or hiding keeps the order as the player left it: rows they never moved stay unplaced.
    const items = [hide.includes(id)
      ? { label: t('Show on Home'), icon: 'check', run: () => saveRows(order, hide.filter((x) => x !== id), id) }
      : { label: t('Hide from Home'), icon: 'close', run: () => saveRows(order, [...hide, id], id) }];
    if (i > 0) items.push({ label: t('Move Up'), icon: 'chevU', run: () => saveRows(moved(i - 1), hide, id) });
    if (i < ids.length - 1) items.push({ label: t('Move Down'), icon: 'chevD', run: () => saveRows(moved(i + 1), hide, id) });
    if (i > 1) items.push({ label: t('Move to Top'), icon: 'top', run: () => saveRows(moved(0), hide, id) });
    sheet(rowName(id), items);
  }
  // Saves the rows' order and the hidden ones, then shows the list again on the row that changed.
  async function saveRows(order, hide, id) {
    await saveUi({ tv_rows: order.length || hide.length ? { order, hide } : null });
    draw(true);
    setTimeout(() => tvRowsSheet(id ? rowOrder().indexOf(id) : 0), 250);
  }

  function pageHome() {
    const d = dockList(), list = d.list;
    const sel = list.find((a) => a.id === TV.hero) || (TV.heroBelow && TV.hero ? libAppOf(TV.hero) : null) || list[0];
    TV.hero = sel ? sel.id : null;
    // Below the dock, a press of down away: the rest of Home, in the order set on the website.
    // As on the desktop: the rows list a multi-game recomp's games; the dock and the chart keep the recomp.
    const games = withGames(pool());
    const rows = tvHomeRows(d, games).filter(Boolean);
    // Covers: every game in the dock fits across, smaller when there are more of them. Wide
    // pictures: as many as fit, and the row slides.
    const wide = (S.settings.ui || {}).tv_dock === 'wide';
    const n = Math.max(1, list.length), avail = (TV.w || 1920) - SX * 2, gap = 22;
    // A short stage (a phone held sideways) has the height for smaller covers only: no taller than
    // about two fifths of the room under the bar.
    const short = (TV.h || 1080) < 1000, tall = Math.min(224, Math.floor(((TV.h || 1080) - 246) * 0.42 / 1.5));
    const w = wide ? Math.max(short ? 260 : 300, Math.min(short ? 330 : 400, Math.floor((avail - gap * (Math.min(n, 4) - 1)) / Math.min(n, 4)))) : Math.max(Math.min(168, tall), Math.min(tall, Math.floor((avail - gap * (n - 1)) / n)));
    for (const a of list) preload(heroOf(a));
    const dock = list.map((a) => {
      const st = status(a), j = S.jobs[a.id];
      const badge = st === 'running' ? `<span class="tv-badge">${esc(t('Playing'))}</span>` : st === 'update' ? `<span class="tv-badge">${esc(t('Update'))}</span>` : '';
      // Wide: the game's Grid picture, else its background with its name over it.
      const four = packFour(a, wide ? 960 : 400, wide ? 'grid' : 'cover');
      const grid = wide && !four ? gridArt(a) : '';
      const pic = grid || (wide ? wideArt(a) : a.cover ? media(thumbOf(a.cover, 400)) : '');
      return `<button type="button" class="tv-dk${wide ? ' wide' : ''}${TV.sort && TV.sort.id === a.id ? ' moving' : ''}" data-f data-key="c:${esc(a.id)}" data-hero="${esc(a.id)}" data-dock="${esc(a.id)}" aria-label="${esc(a.name)}"><span class="ph">${esc(a.name)}</span>${four || (pic ? `<img src="${esc(pic)}" alt="" decoding="async">` : '')}${wide && !grid && !coversOnly() ? `<span class="cap">${esc(a.name)}</span>` : ''}${badge}${j ? `<span class="tv-pbar"><i data-prog-bar="${esc(a.id)}" style="width:${pct(j)}%"></i></span>` : ''}${TV.sort && TV.sort.id === a.id ? `<span class="tv-mv">${svg('chevL', 26)}${svg('chevR', 26)}</span>` : ''}</button>`;
    }).join('');
    const label = d.kind === 'pinned' ? t('Pinned') : d.kind === 'mine' ? t('Continue playing') : d.kind === 'banner' ? t('Featured') : t('Most played recomps');
    const hintList = TV.sort ? [['dpad', t('Move')], ['A', t('Done')], ['B', t('Cancel')]] : [['A', t('Select')], ['X', t('Options')], ['Y', t('Game page')], ['LB+RB', t('Sections')]];
    return `${backdrop(sel, 'home')}${bar()}
      ${region(`<div class="tv-home1">${tvNotes()}<div class="tv-hero" id="tv-hero">${sel ? heroText(sel, S.library[sel.id], true) : `<h1 class="tv-h1">${esc(t('Welcome'))}</h1>`}</div>
        <section class="tv-dock${TV.sort ? ' sorting' : ''}" style="--dw:${w}px;--dg:${gap}px"><h3>${esc(label)}</h3><div class="tv-rowview"><div class="tv-row tv-dockrow" data-row="dock">${dock}</div></div></section>
        ${rows.length ? `<div class="tv-down" aria-hidden="true">${svg('chevD', 34)}</div>` : ''}</div>${rows.join('')}`, 'home')}
      ${hints(hintList)}`;
  }

  // What A does for a game, as a sheet item: play, carry on, update, set up or install.
  function mainItem(a) {
    const st = status(a), id = a.id;
    switch (st) {
      case 'running': return { label: t('Back to the game'), icon: 'play', run: () => invoke('resume_game').catch(fail) };
      case 'uninstalling': return null;
      case 'busy': return { label: t('Cancel the download'), sub: progLabel(S.jobs[id])[0], icon: 'stop', run: () => cancelDownload(id) };
      case 'paused': return { label: t('Resume'), sub: progLabel(S.paused[id])[1], icon: 'down', run: () => resumeDl(id) };
      case 'update': return { label: t('Update now'), sub: S.updates[id] ? tf('{v} is out', { v: S.updates[id] }) : '', icon: 'refresh', run: () => updateGame(id).then(() => draw(true)) };
      case 'installed': {
        if (easyNotReady(id)) return { label: t('Easy Setup'), sub: t('Pick your copy of the game'), icon: 'disc', run: () => tvSetup(id) };
        return { label: isServer(byId(id) || { id }) ? t('Start Server') : t('Play'), icon: 'play', play: true, run: () => play(id), sub: updateBuildDue(id) ? t('Needs a new build after the update') : '' };
      }
      case 'settingup': {
        const sj = S.setupJobs && (S.setupJobs[id] || S.setupJobs[parentId(id)]);
        if (!sj) return null;
        const sp = setupProg(sj);
        return { label: sp.label, sub: sp.pct ? `${sp.pct}%` : '', icon: 'disc', run: () => tvSetup(id) };
      }
      case 'soon': case 'nobuild': return null;
      default: return isSaved(id) ? { label: t('Install'), sub: a.size || '', icon: 'down', run: () => startInstall(id).then(() => draw(true)) } : { label: t('Add to Library'), sub: t('Install it whenever you like'), icon: 'plus', run: () => addToLibrary(id).then(() => draw(true)) };
    }
  }
  // The main button's words, for Home's hero (where the button is the A key, not a target).
  function mainWords(a) {
    const st = status(a);
    if (st === 'busy') return progLabel(S.jobs[a.id])[0];
    if (st === 'uninstalling') return t('Uninstalling…');
    if (st === 'soon') return t('Coming soon');
    if (st === 'nobuild') return noBuildText(a);
    if (st === 'settingup') {
      const sj = S.setupJobs && (S.setupJobs[a.id] || S.setupJobs[parentId(a.id)]);
      return sj ? setupLine(sj) : t('Its setup is open');
    }
    const m = mainItem(a);
    return m ? m.label : t('Game page');
  }
  // Why the site put it on the banner, with its fact ("Trending · No. 3 This Week").
  function bannerWords(a) {
    const k = window.bannerKick ? bannerKick(a.id) : { label: '' };
    return k.label ? [k.label, k.fact].filter(Boolean).join(' · ') : '';
  }
  // The line over a game's title: what's going on with it for you.
  const heroKick = (a, g) => (S.running.has(a.id) ? t('Playing now') : S.updates[a.id] ? t('Update ready') : g ? (g.last_played ? tf('Played {when}', { when: ago(g.last_played) }) : t('In your library')) : bannerWords(a) || (a.featured ? t('Featured') : t('Most played')));
  function heroText(a, g, home) {
    const kick = heroKick(a, g);
    const play = gamePlaytime(a);
    const meta = [a.game ? '' : consoleHTML(a), esc(g ? (play?.played_secs ? tf('{time} played', { time: fmtTime(play.played_secs) }) : '') : a.downloads ? tf('{n} downloads', { n: fmtN(a.downloads) }) : '')].filter(Boolean).join(' · ');
    const acts = home
      ? `<span class="tv-btn main tv-fake" data-hact="main" data-id="${esc(a.id)}">${glyph('a', 'tv-keyg')}<span>${esc(mainWords(a))}</span></span><span class="tv-btn tv-fake" data-hact="page" data-id="${esc(a.id)}">${glyph('y', 'tv-keyg')}<span>${esc(t('Game page'))}</span></span>`
      : `${mainButton(a, 'hero-main')}${btn('hero-page', 'page', esc(t('Game page')), { id: a.id, g: 'y' })}`;
    // On Home the time played joins the line over the title, to leave the logo room.
    return `<span class="tv-kick">${esc(kick)}${home && meta ? ` · ${g && play?.played_secs ? esc(fmtTime(play.played_secs)) : meta}` : ''}</span>${titleOf(a)}${a.game ? `<p class="tv-based">${DISC_S.replace(/14/g, '24')}<span>${htmlIn(t('Based on {game}'), { game: `<b>${esc(a.game)}</b>` })}${shownConsoles(a).length ? ` · ${consoleHTML(a)}` : ''}</span></p>` : ''}${meta && !home ? `<p class="tv-meta">${meta}</p>` : ''}
      <div class="tv-acts">${acts}</div>`;
  }

  // Big grids come in a few rows at a time: eight rows at first, and more as you get near the end,
  // so a page with hundreds of games opens at once and moving around it stays quick.
  // An iPhone or iPad starts with five, two more than its screen shows.
  const LAZY = new Map();
  let lazyN = 0;
  // How long after it's asked for a new page has come in, so what it needs itself is fetched first.
  const AHEAD_AFTER = 700;
  // Grids no longer on the page.
  function dropLazy() { for (const id of LAZY.keys()) if (!$(`[data-lazy="${id}"]`, root)) LAZY.delete(id); }
  function grid(list, key, opts = {}) {
    const w = TV.w || stageSize()[0];
    const cols = evenCols(list.length, w - SX * 2, opts.min || 210, opts.gap || 30);
    TV.gridShown = TV.gridShown || {};
    const sig = `${TV.view}:${key}:${list.length}:${list[0] ? list[0].id : ''}`;
    // Going back to a game further down: its row and three more, kept through refreshes of the page.
    const back = ios() ? backTo(list, key) : -1;
    if (back >= 0) TV.gridShown[sig] = Math.max(TV.gridShown[sig] || 0, back + 1 + cols * 3);
    const want = Math.max(cols * (ios() ? 5 : 8), TV.gridShown[sig] || 0);
    const first = list.length <= cols * 10 ? list.length : Math.min(list.length, Math.ceil(want / cols) * cols);
    let lazy = '';
    if (first < list.length) {
      const gid = 'z' + ++lazyN;
      LAZY.set(gid, { list, key, opts, shown: first, cols, sig });
      lazy = ` data-lazy="${gid}"`;
    }
    return `<div class="tv-grid ${opts.cls || ''}"${lazy} style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${list.slice(0, first).map((a, i) => (opts.item ? opts.item(a, i) : poster(a, key + ':' + a.id))).join('')}</div>`;
  }
  // The place in a grid of the game you're going back to (-1: none).
  function backTo(list, key) {
    const to = TV.focusKey;
    return to && to.startsWith(key + ':') ? list.findIndex((a) => key + ':' + a.id === to) : -1;
  }
  // The next rows of a grid, once the one you're on is within three rows of the end of what's there.
  function growGrid(el) {
    const g = el && el.closest('.tv-grid[data-lazy]');
    if (!g) return;
    const L = LAZY.get(g.dataset.lazy);
    if (!L) return;
    const i = [...g.children].findIndex((c) => c.contains(el));
    if (i < L.shown - L.cols * 3) return;
    // An iPhone or iPad takes just enough for three to follow: one for each step down, so no single
    // step has six rows to build.
    moreRows(g, L, ios() ? Math.ceil((i + 1 + L.cols * 3 - L.shown) / L.cols) : 6);
  }
  function moreRows(g, L, rows) {
    const from = L.shown, next = L.list.slice(from, from + L.cols * rows);
    L.shown += next.length;
    TV.gridShown[L.sig] = L.shown;
    g.insertAdjacentHTML('beforeend', next.map((a, j) => (L.opts.item ? L.opts.item(a, from + j) : poster(a, L.key + ':' + a.id))).join(''));
    if (L.shown >= L.list.length) { LAZY.delete(g.dataset.lazy); g.removeAttribute('data-lazy'); }
    coversAhead(g.closest('.tv-region'), 0);
  }
  // An iPhone or iPad fetches the covers further along before they come on the screen (ios-ahead.js).
  const coversAhead = (reg, wait) => { if (reg && window.iosAhead) window.iosAhead(reg, wait); };
  // A page has been drawn: what's further down gets ready once it has come in.
  function lookAhead(reg, wait) {
    if (!reg || !ios()) return;
    coversAhead(reg, wait);
    growAtRest(reg, wait + 50);
  }

  // The same for a finger, which scrolls without moving the focus (an iPhone or iPad): the next rows
  // once the end of what's there is within so many screens. Without them the Catalog ended at its
  // fifth row. Answers whether there were any.
  function growDown(reg, screens) {
    let grew = false;
    for (const g of $$('.tv-grid[data-lazy]', reg)) {
      const L = LAZY.get(g.dataset.lazy);
      if (!L || r0(g).bottom >= r0(reg).bottom + r0(reg).height * screens) continue;
      moreRows(g, L, 2);
      grew = true;
    }
    return grew;
  }
  // Rows built while the page flies past are drawn late: a fast swipe ran into empty screen. So most
  // are built while it rests, a few at a time, as far as a swipe or two goes.
  let restTimer = 0;
  function growAtRest(reg, wait) {
    clearTimeout(restTimer);
    restTimer = setTimeout(() => {
      if (!TV.on || !reg.isConnected || reg.closest('.leaving')) return;
      if (growDown(reg, 4)) growAtRest(reg, 50);
    }, wait);
  }

  // How narrow a cover in the Library grid may be (Settings, Cover Size): at full size a row fits 9,
  // 7 or 5 of them. Only the Library: the Catalog's grids keep their own size.
  const COVER_MIN = { small: 160, large: 300 };
  const coverMin = () => COVER_MIN[(S.settings.ui || {}).tv_covers] || 210;
  // Covers Only (Settings, the same switch as the desktop's and the phone's): the Library and Home
  // show just the covers, with no name under any of them, not even the one you're on.
  const coversOnly = () => !!(S.settings.ui || {}).hide_names;
  // The Library laid out the way the player picked (Settings, Library View): a grid of covers, or
  // Cover Flow (one row of cases, the focused one up front and the rest turned away).
  function libView(list) {
    const v = (S.settings.ui || {}).tv_view;
    if (v === 'flow') {
      // Laid out in the page itself, around the game you were on, so coming back doesn't slide in.
      // Each game is a block of tinted glass with real thickness (solid sides running back from its
      // face), the cover set into it, and its reflection on the floor. No panel closes the block at
      // the back: the face always hides it at Cover Flow's angles, and the browser could sort it in
      // front of the cover, which drew a dark frame over the top and left of the game in front.
      const at = Math.max(0, list.findIndex((a) => a.id === TV.flowId));
      FLOW.row = null;
      const box = (a, k) => {
        const g = flowGeom(k - at), pic = a.cover ? esc(media(thumbOf(a.cover, 400))) : '';
        const art = packFour(a, 400) || (pic ? `<img src="${pic}" alt="" decoding="async">` : '');
        const badge = S.running.has(a.id) ? `<span class="tv-badge">${esc(t('Playing'))}</span>` : S.updates[a.id] ? `<span class="tv-badge">${esc(t('Update'))}</span>` : sreqBadge(a);
        const sl = '<span class="wl l"></span><span class="wl r"></span><span class="wl t"></span><span class="wl b"></span>';
        // A div, not a button: a button's own inner box flattens everything in it, and the block needs real depth.
        return `<div role="button" tabindex="-1" class="tv-fcase" style="${g.css}" data-f data-key="L:${esc(a.id)}" data-hero="${esc(a.id)}" data-go-game="${esc(a.id)}" aria-label="${esc(a.name)}"><span class="bx">${sl}<span class="plate"><span class="front"><span class="ph">${esc(a.name)}</span>${art}<span class="shade"></span>${badge}</span></span>${art && !lighter() ? `<span class="refl">${art}</span>` : ''}</span></div>`;
      };
      return `<div class="tv-flow${(S.settings.ui || {}).tv_case === 'blue' ? ' blue' : ''}${flowLayKey() ? ' lay-' + flowLayKey() : ''}"><div class="tv-flow-floor" aria-hidden="true"></div><div class="tv-flow-row tv-row" data-row="flow">${list.map(box).join('')}</div>
        <div class="tv-flow-cap" id="tv-flowcap"></div></div>`;
    }
    if (v === 'list') return listView(list);
    const cls = coversOnly() ? 'bare' : '';
    // Wide: four Grid pictures across, the shape of a TV.
    if (v === 'wide') return grid(list, 'L', { min: 400, cls, item: (a) => poster(a, 'L:' + a.id, '', 0, '', true) });
    return grid(list, 'L', { min: coverMin(), cls });
  }
  // List: a row per game (its Grid picture, name and when you played it), and beside the list a
  // panel with the game you're on, large. Moving along the list only changes the panel.
  function listView(list) {
    const at = list.find((a) => a.id === TV.listId) || list[0];
    const rows = list.map((a) => {
      const g = S.library[a.id], pic = gridArt(a) || wideArt(a);
      const badge = S.running.has(a.id) ? t('Playing') : S.updates[a.id] ? t('Update') : '';
      return `<button type="button" class="tv-item tv-lrow" data-f data-key="L:${esc(a.id)}" data-hero="${esc(a.id)}" data-go-game="${esc(a.id)}"><span class="pic">${packFour(a, 960, 'grid') || (pic ? `<img src="${esc(pic)}" alt="" loading="lazy" decoding="async">` : '')}</span><span class="k">${esc(a.name)}<small>${esc(g ? timeLine(g) : a.game || '')}</small></span>${badge ? `<span class="tv-lbadge">${esc(badge)}</span>` : sreqBadge(a)}</button>`;
    }).join('');
    return `<div class="tv-lview"><div class="tv-list tv-lcol">${rows}</div><aside class="tv-lpane" id="tv-lpane" data-id="${esc(at.id)}">${listPane(at)}</aside></div>`;
  }
  // The List view's panel for one game: its art with its logo, what's going on with it, and a few facts.
  function listPane(a) {
    const g = S.library[a.id], art = wideArt(a);
    const title = logoOf(a) ? `<img class="logo" src="${esc(media(logoOf(a)))}" alt="${esc(a.name)}">` : `<h3>${esc(a.name)}</h3>`;
    const based = a.game ? `<p class="tv-based"><span>${htmlIn(t('Based on {game}'), { game: `<b>${esc(a.game)}</b>` })}${shownConsoles(a).length ? ` · ${consoleHTML(a)}` : ''}</span></p>` : '';
    const play = gamePlaytime(a);
    const facts = [[t('Version'), g ? g.tag : storeVersion(a) ? window.verText(storeVersion(a)) : ''], [t('Played'), play && play.played_secs ? fmtTime(play.played_secs) : ''], [t('Size'), a.size]].filter(([, v]) => v);
    return `<div class="art">${packFour(a, 960, 'hero') || (art ? `<img src="${esc(art)}" alt="" decoding="async">` : '')}${title}</div>
      <div class="body"><p class="kick">${esc(heroKick(a, g))}</p>${based}${a.blurb ? `<p class="sum" dir="auto">${esc(a.blurb)}</p>` : ''}
      ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<span><b>${esc(v)}</b>${esc(k)}</span>`).join('')}</div>` : ''}</div>`;
  }
  // The panel follows the row you move to.
  function listFollow(el) {
    TV.listId = el.dataset.hero;
    const pane = $('#tv-lpane', root);
    if (!pane || pane.dataset.id === TV.listId) return;
    pane.dataset.id = TV.listId;
    pane.innerHTML = listPane(libAppOf(TV.listId));
    pane.classList.remove('swap'); void pane.offsetWidth; pane.classList.add('swap');
  }
  // Cover Flow, drawn every frame from one number: where along the row the view is. It glides to
  // the game you move to, however fast you go, so nothing jumps; each case's place comes from how
  // far it is from that point.
  const FLOW = { pos: 0, target: 0, raf: 0, row: null, items: [], last: 0, vel: 0, tw: null, szT: 0 };
  // Where a case stands, d places from the one in front, for each layout (Settings, Cover Flow
  // Layout). Sizes are for a case 346 px wide; t is how far d is into its first step (0 to 1), al
  // fades a case out before the edge of the screen, dim darkens it.
  // - Open: the one in front faces you; every case on the left turns the same way toward the middle,
  //   every case on the right the other way, all at one depth and one even spacing.
  // - Flat: no turn, the cases either side a little smaller and darker, evenly spaced.
  // - Arc: fanned out along a gentle curve, like cards held in a hand.
  // step is how far one game is along the row, for a drag.
  const FLOW_LAY = {
    '': { step: 162, f: (a, sg, t) => ({ x: sg * (t * 314 + Math.max(0, a - 1) * 162), z: -t * 162, ry: -sg * t * 42, al: 1 - (a - 5.5), dim: Math.min(0.35, t * 0.12 + Math.max(0, a - 1) * 0.05) }) },
    flat: { step: 309, f: (a, sg, t) => ({ x: sg * (t * 350 + Math.max(0, a - 1) * 309), s: 1 - 0.2 * t, al: 1 - (a - 3.4), dim: Math.min(0.5, t * 0.3 + Math.max(0, a - 1) * 0.06) }) },
    // The curve stops just past the last case shown, so the ones out of sight don't hang below the
    // page and make it scroll.
    arc: { step: 249, f: (a, sg) => ({ x: sg * a * 249, y: Math.min(a, 4) ** 2 * 15, z: -a * 43, rz: sg * Math.min(a, 5) * 5, s: 1 - Math.min(a, 4) * 0.07, al: 1 - (a - 3.8), dim: Math.min(0.4, a * 0.1) }) },
  };
  const flowLayKey = () => { const k = (S.settings.ui || {}).tv_flow; return FLOW_LAY[k] ? k || '' : ''; };
  const flowLay = () => FLOW_LAY[flowLayKey()];
  // How much Cover Flow is drawn down to fit a short screen (set with the stage's size in fit()).
  const flowK = () => Number(stage() && stage().style.getPropertyValue('--fk')) || 1;
  function flowGeom(d) {
    const a = Math.abs(d), sg = d < 0 ? -1 : 1;
    const g = flowLay().f(a, sg, Math.min(a, 1));
    const s = g.s || 1, al = Math.max(0, Math.min(1, g.al)), dim = g.dim, hide = al <= 0;
    const tf = `translate3d(${g.x.toFixed(1)}px,${(g.y || 0).toFixed(1)}px,${(g.z || 0).toFixed(1)}px) rotateY(${(g.ry || 0).toFixed(2)}deg)`
      + (g.rz ? ` rotateZ(${g.rz.toFixed(2)}deg)` : '') + (s !== 1 ? ` scale3d(${s.toFixed(3)},${s.toFixed(3)},${s.toFixed(3)})` : '');
    // How high it stacks, nearer the one in front higher. Used on Linux and on an iPhone or iPad,
    // where each case is drawn in a 3D space of its own (see tv.css) and this is what puts one over
    // another.
    const z = 1000 - Math.round(a * 100);
    return { css: `transform:${tf};--z:${z};--al:${al.toFixed(3)};--dim:${dim.toFixed(3)}${hide ? ';visibility:hidden' : ''}`, tf, z, al, dim, hide };
  }
  function flowPaint() {
    const row = FLOW.row;
    if (!row || !row.isConnected) return false;
    const lo = Math.floor(FLOW.pos) - 7, hi = Math.ceil(FLOW.pos) + 7;
    FLOW.items.forEach((c, k) => {
      if (k < lo || k > hi) { if (c.style.visibility !== 'hidden') c.style.visibility = 'hidden'; return; }
      const g = flowGeom(k - FLOW.pos);
      c.style.visibility = g.hide ? 'hidden' : '';
      if (g.hide) return;
      c.style.transform = g.tf;
      c.style.setProperty('--z', g.z);
      // Faded one part at a time: fading the whole block would flatten it.
      c.style.setProperty('--al', g.al.toFixed(3));
      c.style.setProperty('--dim', g.dim.toFixed(3));
    });
    return true;
  }
  // How the row moves to the game you go to (Settings, Cover Flow Motion):
  // - Spring, the default: it overshoots a touch and settles, so each move feels physical.
  // - Snap: fast and crisp, for holding the stick down a long Library.
  // - Ease: an eased move of the same length every time (about a third of a second for one game).
  const flowMotion = () => ({ snap: 'snap', ease: 'ease' })[(S.settings.ui || {}).tv_motion] || '';
  const flowStop = () => { FLOW.raf = 0; FLOW.last = 0; FLOW.vel = 0; FLOW.tw = null; };
  function flowTick(now) {
    const dt = Math.min(0.05, FLOW.last ? (now - FLOW.last) / 1000 : 1 / 60);
    FLOW.last = now;
    const diff = FLOW.target - FLOW.pos, m = flowMotion();
    if (m === 'ease') {
      // A new tween from wherever the row is whenever the target moves, so a quick run never jumps.
      if (!FLOW.tw || FLOW.tw.to !== FLOW.target) FLOW.tw = { from: FLOW.pos, to: FLOW.target, t0: now - dt * 1000, dur: 330 * Math.min(2.4, Math.sqrt(Math.max(1, Math.abs(diff)))) };
      const u = Math.min(1, (now - FLOW.tw.t0) / FLOW.tw.dur);
      FLOW.pos = FLOW.tw.from + (FLOW.tw.to - FLOW.tw.from) * (1 - (1 - u) ** 3);
      FLOW.vel = 0;
    } else if (m === 'snap') {
      FLOW.pos += diff * (1 - Math.exp(-dt * 26));
      FLOW.vel = 0;
    } else {
      // A spring a little under its critical damping (0.55 of it), stepped once per frame.
      FLOW.vel += (diff * 190 - FLOW.vel * 15.2) * dt;
      FLOW.pos += FLOW.vel * dt;
    }
    if (Math.abs(FLOW.target - FLOW.pos) < 0.002 && Math.abs(FLOW.vel) < 0.02) { FLOW.pos = FLOW.target; flowPaint(); flowStop(); return; }
    if (!flowPaint()) { flowStop(); return; }
    FLOW.raf = requestAnimationFrame(flowTick);
  }
  function flowLayout(el, instant) {
    const row = el.closest('.tv-flow-row');
    if (!row) return;
    if (FLOW.row !== row) { FLOW.row = row; FLOW.items = $$('.tv-fcase', row); instant = true; }
    const i = FLOW.items.indexOf(el);
    FLOW.target = i;
    // The row moves (Settings, Cover Flow Motion) unless the player asked for no motion: Lighter
    // Launcher turned on by hand, or the system's Reduce Motion (still). A phone, a TV box or a
    // handheld PC is lighter by default to save its graphics chip (no blurs or moving backdrop), and
    // moving a row of cases is cheap: there every motion landed at once and they all looked the same.
    // Drawn on the processor, every step of the glide paints the whole row of cases again: a move
    // took about a second at 15 frames a second. There the row lands on the game at once.
    if (instant || still() || cpuDraw()) { if (FLOW.raf) cancelAnimationFrame(FLOW.raf); FLOW.pos = i; flowPaint(); flowStop(); }
    else if (!FLOW.raf) { FLOW.last = 0; FLOW.raf = requestAnimationFrame(flowTick); }
    TV.flowId = el.dataset.hero;
    // The art for the games either side is fetched ahead, so the backdrop is ready when you get there.
    for (let k = Math.max(0, i - 3); k <= Math.min(FLOW.items.length - 1, i + 3); k++) preload(heroOf(libAppOf(FLOW.items[k].dataset.hero)));
    tiltStart();
    const a = libAppOf(el.dataset.hero);
    const g = S.library[el.dataset.hero];
    const cap = $('#tv-flowcap', root);
    if (cap) { cap.innerHTML = flowCap(a, g); cap.classList.remove('swap'); void cap.offsetWidth; cap.classList.add('swap'); }
    clearTimeout(FLOW.szT);
    if (g && !flowSize(g)) FLOW.szT = setTimeout(() => flowSizeAsk(g), 350);
  }

  // Cover Flow's line under the cover (Settings, Cover Flow Details): when you last played the game,
  // for how long, your achievements in it and the room it takes, each after its own icon. Icons is
  // the default; Pill holds them in one soft strip. Anything it doesn't know yet is left out.
  const flowDet = () => ((S.settings.ui || {}).tv_details === 'pill' ? 'pill' : '');
  const FACT_ICON = {
    last: 'M2.5 12a9.5 9.5 0 1 0 19 0a9.5 9.5 0 1 0-19 0zM11.1 7.1h1.8v4.55l3.05 1.8-.9 1.55-3.95-2.3zM11.3 3.6h1.4v2.1h-1.4zM11.3 18.3h1.4v2.1h-1.4zM18.3 11.3h2.1v1.4h-2.1zM3.6 11.3h2.1v1.4H3.6z',
    time: 'M7.2 5.2h9.6c2.5 0 4.3 1.5 4.9 4l1.3 5.9c.5 2.4-1 4.4-3.1 4.4-1.2 0-2.2-.6-2.9-1.6l-1.2-1.8c-.4-.6-1-.9-1.7-.9H9.9c-.7 0-1.3.3-1.7.9L7 17.9c-.7 1-1.7 1.6-2.9 1.6-2.1 0-3.6-2-3.1-4.4l1.3-5.9c.6-2.5 2.4-4 4.9-4zM6.45 7.5h1.5v1.65H9.6v1.5H7.95v1.65h-1.5v-1.65H4.8v-1.5h1.65zM16.05 8.3a.85.85 0 1 0 1.7 0a.85.85 0 1 0-1.7 0zM17.7 9.9a.85.85 0 1 0 1.7 0a.85.85 0 1 0-1.7 0zM16.05 11.5a.85.85 0 1 0 1.7 0a.85.85 0 1 0-1.7 0zM14.4 9.9a.85.85 0 1 0 1.7 0a.85.85 0 1 0-1.7 0zM8.15 13.3a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0zM13.35 13.3a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0z',
    ach: 'M6.5 3h11v1.6h2.6c.5 0 .9.4.9.9v1.3c0 2.6-1.9 4.6-4.4 4.9-.9 1.6-2.4 2.7-4.1 3V17h2.4c.6 0 1 .4 1 1v1.5H18v1.9H6v-1.9h2.1V18c0-.6.4-1 1-1h2.4v-2.3c-1.7-.3-3.2-1.4-4.1-3C4.9 11.4 3 9.4 3 6.8V5.5c0-.5.4-.9.9-.9h2.6zM4.6 6.2v.6c0 1.5.9 2.8 2.2 3.3-.2-.6-.3-1.3-.3-2V6.2zM19.4 6.2v.6c0 1.5-.9 2.8-2.2 3.3.2-.6.3-1.3.3-2V6.2zM12 5.2l.95 1.95 2.15.3-1.55 1.5.37 2.13L12 10.07l-1.92 1.01.37-2.13-1.55-1.5 2.15-.3z',
    size: 'M6.5 2.5h11a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM6.9 9.6a5.1 5.1 0 1 0 10.2 0a5.1 5.1 0 1 0-10.2 0zM10.75 9.6a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0zM6.3 19a.7.7 0 1 0 1.4 0a.7.7 0 1 0-1.4 0zM16.3 19a.7.7 0 1 0 1.4 0a.7.7 0 1 0-1.4 0zM16.6 18.3l-3.2-5.4 1.05-.6 3.2 5.4z',
  };
  // Solid shapes with their details cut out (a clock, a gamepad, a trophy, a hard drive).
  const factIcon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${FACT_ICON[k]}"/></svg>`;
  function flowFacts(g) {
    const play = gamePlaytime(byId(g.id)) || g;
    const out = [['last', play.last_played ? agoCap(play.last_played) : t('Not played yet')]];
    if (play.last_played) out.push(['time', playedFor(play)]);
    const ach = window.achTV && window.achTV.count(g.id);
    if (ach) out.push(['ach', tf('{n} of {total}', { n: fmtN(ach.got), total: fmtN(ach.total) })]);
    const size = flowSize(g);
    if (size) out.push(['size', fmtB(size)]);
    return out;
  }
  function flowCap(a, g) {
    const facts = g ? flowFacts(g).map(([k, v]) => `<span>${factIcon(k)}${esc(v)}</span>`) : [];
    // The name every other view shows (the player's own, or the game's with Show Game Names), and
    // the game it's based on under it when that's another name: two recomps of one game differ.
    const game = a.game && a.game !== a.name ? basedGame(a) : '';
    const based = game ? `<span class="tv-flow-based">${htmlIn(t('Based on {game}'), { game })}</span>` : '';
    return `<b>${esc(a.name)}</b>${based}<div class="tv-flow-det${flowDet() ? ' pill' : ''}">${facts.join(flowDet() ? '<i></i>' : '')}</div>`;
  }
  // The room an installed game takes: asked once it has been in front for a moment (not for every
  // game the row passes on the way) and kept until it's updated or installed again.
  const FLOWSZ = new Map();
  const sizeKey = (g) => `${g.id}|${g.tag || g.version || ''}|${g.installed_at || ''}`;
  const flowSize = (g) => FLOWSZ.get(sizeKey(g)) || (TV.sizes && TV.sizes.sizes && TV.sizes.sizes[g.id]) || 0;
  function flowSizeAsk(g) {
    const key = sizeKey(g);
    if (FLOWSZ.has(key)) return;
    FLOWSZ.set(key, 0);
    invoke('game_size', { id: g.id }).then((n) => {
      FLOWSZ.set(key, n || 0);
      const cap = TV.flowId === g.id && n && $('#tv-flowcap');
      if (cap) cap.innerHTML = flowCap(libAppOf(g.id), S.library[g.id] || g);
    }).catch(() => {});
  }

  // Pictures fetched ahead of time (kept while they're likely to be needed).
  const PRE = new Map();
  function preload(src) {
    if (!src || PRE.has(src)) return;
    const im = new Image();
    im.decoding = 'async';
    im.src = src;
    PRE.set(src, im);
    // Full-size backdrops are big: a phone keeps fewer of them ready.
    if (PRE.size > (mobile() ? 16 : 60)) PRE.delete(PRE.keys().next().value);
  }
  // Whether this window must leave controllers to the core; null until it answers. On Windows,
  // while SDL reads them, asking for gamepads starts WebView2's own controller reading, and that
  // switches off a controller reconnecting through the Xbox Wireless Adapter (#496, #1036).
  let padsWindowOff = null;
  // Outside the launcher (a page opened on its own) there's no core to ask: the window reads them.
  const padsAnswer = Promise.resolve().then(() => invoke('pads_window_off')).catch(() => false).then((off) => { padsWindowOff = off; return off; });
  // What the core has said since: asked again once the window listens, then told whenever that
  // changes. null until then. See leaveToCore.
  let padsSaid = null;
  // The box you're on tilts with the right stick (or the mouse over it), like turning it in your hands.
  const TILT = { raf: 0, x: 0, y: 0, mx: 0, my: 0, mouseAt: 0, el: null, stick: [0, 0], asking: false, askedAt: 0 };
  // The core's right stick, asked for every 50 ms at most; the tilt eases towards the last answer.
  function askRightStick() {
    if (TILT.asking || performance.now() - TILT.askedAt < 50) return;
    TILT.asking = true;
    TILT.askedAt = performance.now();
    invoke('pad_right_stick').then((s) => { TILT.stick = s; }).catch(() => {}).finally(() => { TILT.asking = false; });
  }
  function tiltStart() {
    if (TILT.raf || lighter()) return;
    TILT.raf = requestAnimationFrame(tiltTick);
  }
  // At rest the box you're on faces straight ahead, front and centre; the right stick turns it.
  const REST = { y: 0, x: 0 };
  function tiltTick() {
    TILT.raf = 0;
    const f = FLOW.row && FLOW.row.isConnected && $('.tv-fcase.f .bx', FLOW.row);
    // Turned (.tilt) or facing ahead. Said with a class: a rule that reads what's in `style` has
    // everything inside an element restyled each time its style is written, all over the launcher.
    const turn = (box, how) => { box.classList.toggle('tilt', !!how); box.style.transform = how; };
    if (TILT.el && TILT.el !== f) turn(TILT.el, '');
    TILT.el = f;
    if (!f || !TV.on) { TILT.x = TILT.y = 0; return; }
    let sx = 0, sy = 0;
    if (performance.now() - TILT.mouseAt < 1500) { sx = TILT.mx; sy = TILT.my; }
    else if (leaveToCore()) {
      askRightStick();
      [sx, sy] = TILT.stick;
      if (Math.hypot(sx, sy) < 0.15) sx = sy = 0;
    } else if (leaveToCore() === false && navigator.getGamepads) {
      for (const gp of navigator.getGamepads()) {
        if (!gp || gp.axes.length < 4) continue;
        const x = gp.axes[2] || 0, y = gp.axes[3] || 0;
        if (Math.hypot(x, y) > Math.hypot(sx, sy)) { sx = x; sy = y; }
      }
      if (Math.hypot(sx, sy) < 0.15) sx = sy = 0;
    }
    const tx = sx * 22, ty = -sy * 14;
    TILT.x += (tx - TILT.x) * 0.16;
    TILT.y += (ty - TILT.y) * 0.16;
    turn(f, Math.abs(TILT.x) + Math.abs(TILT.y) < 0.05 ? '' : `rotateY(${(REST.y + TILT.x).toFixed(2)}deg) rotateX(${(REST.x + TILT.y).toFixed(2)}deg)`);
    // Still and centred: the loop rests, and the next stick or mouse movement wakes it.
    if (Math.abs(TILT.x) + Math.abs(TILT.y) < 0.05 && !sx && !sy) { TILT.idle = setTimeout(tiltStart, 150); return; }

    TILT.raf = requestAnimationFrame(tiltTick);
  }
  root.addEventListener('pointermove', (e) => {
    const f = e.target.closest && e.target.closest('.tv-fcase.f');
    if (!f) return;
    const r = f.getBoundingClientRect();
    TILT.mx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2));
    TILT.my = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2));
    TILT.mouseAt = performance.now();
    tiltStart();
  });

  // Opening a game: the camera flies into the cover you picked and comes out on the game's page.
  // The page you were on grows toward you around that cover and fades, while the game's page settles
  // in from just behind the screen. Going back runs the other way, out to the cover you came from.
  // Only transforms and opacity move, so it stays smooth on handhelds too.
  const FLY = { D: 280, IN: 'cubic-bezier(.45,0,.6,.4)', OUT: 'cubic-bezier(.2,.75,.15,1)' };
  // Nothing animates (Lighter Launcher turned on, or the system asking for less motion; see applyLighter).
  const still = () => document.body.classList.contains('still');
  const calm = still;
  // The web view draws on the processor (Graphics Mode: Safer, Auto on NVIDIA, or no graphics card
  // it can use; see app.css), painting again every part that moves, on every frame.
  const cpuDraw = () => document.body.classList.contains('cpu-draw');
  // The cover's own rectangle on screen (a Cover Flow box: its front).
  const faceOf = (el) => (el.querySelector('.front') || el).getBoundingClientRect();
  // A point on screen, in the page's own units (it's drawn at 1920 wide and scaled to the screen).
  function stagePt(st, x, y) { const s = st.getBoundingClientRect(), k = s.width / st.offsetWidth || 1; return { x: (x - s.left) / k, y: (y - s.top) / k }; }
  // What moves with the camera (the backdrop and the page itself) and what only fades (bar and hints).
  const movers = (st) => $$(':scope > .tv-full, :scope > .tv-region', st);
  const fixers = (st) => $$(':scope > .tv-bar, :scope > .tv-hints', st);
  // For each part that moves: point p brought to the middle of the screen, s times bigger.
  const camera = (st, p, s) => movers(st).map((m) => ({ m, origin: `${(p.x - m.offsetLeft).toFixed(1)}px ${(p.y - m.offsetTop).toFixed(1)}px`, to: `translate(${(st.offsetWidth / 2 - p.x).toFixed(1)}px,${(st.offsetHeight / 2 - p.y).toFixed(1)}px) scale(${s})` }));
  // The first things on a page, which come up one after another as it arrives.
  function bitsOf(st) {
    const sc = $('.tv-scroll', st);
    let kids = sc ? [...sc.children] : [];
    if (kids.length === 1) kids = [...kids[0].children];
    return kids.slice(0, 6);
  }
  // The camera has stopped: anything that wanted to redraw meanwhile does it now.
  function landed() {
    clearTimeout(TV.flyGuard);
    TV.flying = false;
    if (TV.later) { TV.later = false; draw(true); }
  }
  // The cover on a tile, or a pack's collage, once it's in: what the flat picture shows. '' before that.
  function faceHtml(el) {
    const four = $('.pack-four', el);
    if (four) return $('img.ld', four) ? four.outerHTML : '';
    const img = $('img', el);
    return img && img.complete && img.naturalWidth ? `<img src="${esc(img.getAttribute('src'))}" alt="">` : '';
  }
  // Where the picture of the cover is: moved and grown, and turned like the block it stands for
  // (the block you're on rests turned a touch), or flat.
  const cardPose = (x, y, k, turned) => `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${k.toFixed(3)}) perspective(1500px) rotateY(${turned ? REST.y : 0}deg) rotateX(${turned ? REST.x : 0}deg)`;
  function flatCard(face, left, top, w, h) {
    const c = document.createElement('div');
    c.className = 'tv-thru-card';
    Object.assign(c.style, { left: left + 'px', top: top + 'px', width: w + 'px', height: h + 'px' });
    c.innerHTML = face;
    // Its picture has loaded already, so it's drawn together with the card. Left to the browser, the
    // card went dark for about a tenth of a second first, right where the cover was.
    for (const im of c.querySelectorAll('img')) { im.loading = 'eager'; im.decoding = 'sync'; }
    root.append(c);
    return c;
  }
  // A flat picture of a Cover Flow block's cover, over everything, exactly where the cover is.
  function shelfCard(el, r) {
    if (!el.matches('.tv-fcase')) return null;
    const face = faceHtml($('.front', el));
    if (!face) return null;
    // Its true size (the box on screen is a touch narrower, as the block stands turned), centred on it.
    const f = $('.front', el), st = el.closest('.tv-stage'), k = st ? st.getBoundingClientRect().width / st.offsetWidth : 1;
    const w = f ? f.offsetWidth * k : r.width, h = f ? f.offsetHeight * k : r.height;
    return flatCard(face, r.left + r.width / 2 - w / 2, r.top + r.height / 2 - h / 2, w, h);
  }
  // A flat picture of any other cover (a tile on a row or in the Library), exactly where it is.
  function tileCard(el, r) {
    const face = faceHtml(el);
    if (!face || !r.width) return null;
    return flatCard(face, r.left, r.top, r.width, r.height);
  }
  // A phone or tablet: the cover you picked lifts toward you, then the game's page fades in over the
  // shelf (draw; on an iPhone or iPad, comeThenShow). Only the flat picture of the cover moves, one
  // small layer, so a phone's graphics chip keeps up; flying the camera through a page three times its
  // size flickered there. The art the page opens on is decoded on the way, so it's there when the page
  // shows.
  function flyLight(el, id, old, r) {
    const a = libAppOf(id), D = 240;
    sfx('open');
    TV.flying = true;
    // On an iPhone or iPad the page may take longer to be ready, and its colours come with it (draw):
    // they're only worked out here.
    clearTimeout(TV.flyGuard); TV.flyGuard = setTimeout(() => { if (TV.flying) landed(); }, ios() ? 2800 : D * 4);
    if (ios()) toneOf(a); else setTone(id);
    const src = heroOf(a);
    preload(src);
    const im = src && PRE.get(src);
    const ready = im && im.decode ? im.decode().catch(() => {}) : Promise.resolve();
    // An iPhone or iPad: taps are turned away while it flies (the click below). Taking them off the
    // page restyled all of it, just as the cover starts to move.
    if (!ios()) old.style.pointerEvents = 'none';
    const turned = el.matches('.tv-fcase');
    const card = shelfCard(el, r) || tileCard(el, r);
    // A third of the way to the middle of the screen, a little bigger.
    const dx = (innerWidth / 2 - r.left - r.width / 2) * 0.3, dy = (innerHeight / 2 - r.top - r.height / 2) * 0.3;
    if (ios()) {
      if (card) card.style.opacity = String(HELD);
      return comeThenShow(card, id, el, turned, [dx, dy], old);
    }
    if (card) el.style.visibility = 'hidden';
    if (card) card.animate([{ transform: cardPose(0, 0, 1, turned) }, { transform: cardPose(dx, dy, 1.18, false) }], { duration: D, easing: FLY.OUT, fill: 'forwards' });
    const t0 = performance.now();
    Promise.race([ready, wait(D)]).then(() => wait(Math.max(0, D * 0.6 - (performance.now() - t0)))).then(() => {
      go('game', id, { quiet: true });
      if (card) card.animate([{ transform: cardPose(dx, dy, 1.18, false), opacity: 1 }, { transform: cardPose(dx * 1.4, dy * 1.4, 1.32, false), opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' }).onfinish = () => card.remove();
      setTimeout(landed, 220);
    });
  }
  // An iPhone or iPad: the cover lifts off the shelf and passes into the game's own art, which comes in
  // over the whole screen behind it, both moved by the graphics chip. The page is built meanwhile and
  // what's on it shows as soon as it's ready, over the art it opens on. The cover never waits for the
  // page: standing in the middle of the screen, or only just going on, it looked stuck.
  // It fades while it's moving fastest, so it's never seen to stop, and the page starts to show (PAGE)
  // while it does: the two overlap, with no moment of only the art between them.
  const COME = { LIFT: 440, ART: 240, PAGE: 190, FAR: 1.7, BIG: 1.5, EASE: 'cubic-bezier(.42,0,.6,1)' };
  function comeThenShow(card, id, el, turned, [dx, dy], old) {
    const ahead = artAhead(old, id);
    const pic = card && card.querySelector('img');
    // Its picture first: put up before that, the card was a dark block where the cover had been.
    const painted = pic && pic.decode ? Promise.race([pic.decode().catch(() => {}), wait(120)]) : Promise.resolve();
    painted.then(() => nextFrames(1)).then(() => {
      const t0 = performance.now();
      softly(ahead, { opacity: HELD }, { opacity: 1 }, COME.ART);
      let lift = null;
      if (card) {
        el.style.visibility = 'hidden';
        card.style.opacity = '';
        lift = softly(card, { transform: cardPose(0, 0, 1, turned) }, { transform: cardPose(dx * COME.FAR, dy * COME.FAR, COME.BIG, false) }, COME.LIFT, { ease: COME.EASE });
        const fade = softly(card, { opacity: 1 }, { opacity: 0 }, COME.LIFT * 0.45, { after: COME.LIFT * 0.3 });
        fade.onfinish = fade.oncancel = () => card.remove();
      }
      return handedOver(lift).then(() => t0);
    }).then((t0) => {
      TV.revealGate = wait(Math.max(0, COME.PAGE - (performance.now() - t0)));
      go('game', id, { quiet: true });
      TV.revealGate = null;
      const R = TV.reveal;
      (R ? R.done : Promise.resolve()).then(() => {
        // Another page was asked for before this one was in: the shelf is still there, as it was.
        ahead.remove();
        el.style.visibility = '';
        landed();
      });
    });
  }
  // The art a game's page opens on, and its colours, over the page that's up (`old`). In that page, so
  // it goes with it, and not showing yet, so it's painted by the time it does.
  function artAhead(old, id) {
    const a = libAppOf(id), art = document.createElement('div');
    art.className = 'tv-ahead';
    art.innerHTML = backdrop(a, 'game').replace(' id="tv-bg"', '');
    for (const im of art.querySelectorAll('img')) im.decoding = 'sync';
    const now = toneNow(id);
    wearTone(art, now);
    if (now === undefined) toneOf(a).then((tn) => wearTone(art, tn && !tn.grey ? tn : null));
    art.style.opacity = String(HELD);
    old.append(art);
    return art;
  }
  // A move goes on while the page is busy only once iOS moves it itself. Since iOS 27 it's handed over
  // with the first frame drawn after the move has its start time, and that frame leaves the page after
  // its requestAnimationFrame calls: a page built inside one of those held the frame back, and the cover
  // stood still a few pixels from the shelf until the page was done.
  const handedOver = (move) => Promise.resolve(move && move.ready).catch(() => {}).then(() => nextFrames(2)).then(() => wait(0));
  const nextFrames = (n) => new Promise((ok) => { const step = () => (--n > 0 ? requestAnimationFrame(step) : ok()); requestAnimationFrame(step); });
  function fly(el, id) {
    if (TV.flying) return;
    const old = stage(), r = faceOf(el);
    // Drawn on the processor, both pages are painted again at every size on the way (flying back
    // out to the Library drew 11 to 13 frames a second), so there the game's page simply opens.
    if (mobile() && !calm() && !cpuDraw() && old && r.width) return flyLight(el, id, old, r);
    if (calm() || mobile() || cpuDraw() || !old || !r.width) return go('game', id);
    const a = libAppOf(id), D = FLY.D;
    sfx('open');
    TV.flying = true;
    // Whatever happens on the way, the controls never stay locked.
    clearTimeout(TV.flyGuard); TV.flyGuard = setTimeout(() => { if (TV.flying) landed(); }, D * 3);
    setTone(id);
    const p = stagePt(old, r.left + r.width / 2, r.top + r.height / 2);
    // The art the page opens on is decoded while the camera moves, so it's there when the page shows.
    const src = heroOf(a);
    preload(src);
    const im = src && PRE.get(src);
    const ready = im && im.decode ? im.decode().catch(() => {}) : Promise.resolve();
    old.style.pointerEvents = 'none';
    const card = shelfCard(el, r);
    if (card) {
      // Cover Flow: the shelf's glass blocks stay as they are and only fade, a little closer; a flat
      // picture of the cover is what the camera flies through. (Blowing the 3D shelf itself up to
      // three times its size is too much for some graphics cards, and it showed as flicker.)
      for (const c of camera(old, p, 1.08)) {
        c.m.style.transformOrigin = c.origin;
        c.m.animate([{ transform: 'none', opacity: 1 }, { transform: `scale(1.08)`, opacity: 0 }], { duration: D * 0.7, easing: 'ease-in', fill: 'forwards' });
      }
      el.style.visibility = 'hidden';
      const k = Math.max(innerWidth / r.width, innerHeight / r.height) * 1.15;
      card.animate([{ transform: cardPose(0, 0, 1, true) }, { transform: cardPose(innerWidth / 2 - r.left - r.width / 2, innerHeight / 2 - r.top - r.height / 2, k, false) }], { duration: D, easing: FLY.IN, fill: 'forwards' });
      card.animate([{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], { duration: D, easing: 'ease-in', fill: 'forwards' }).onfinish = () => card.remove();
    } else {
      for (const c of camera(old, p, 3.2)) {
        c.m.style.transformOrigin = c.origin;
        c.m.animate([{ transform: 'none' }, { transform: c.to }], { duration: D, easing: FLY.IN, fill: 'forwards' });
        // It's gone a little before the camera gets there, so the two pages are never both clear at once.
        c.m.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: D * 0.8, easing: 'ease-in', fill: 'forwards' });
      }
    }
    for (const f of fixers(old)) f.animate([{ opacity: 1 }, { opacity: 0 }], { duration: D * 0.45, easing: 'ease-out', fill: 'forwards' });
    const t0 = performance.now();
    Promise.race([ready, wait(D * 0.6)]).then(() => wait(Math.max(0, D * 0.35 - (performance.now() - t0)))).then(() => {
      go('game', id, { enter: 'thru', quiet: true, fly: { key: el.dataset.key } });
      const st = stage(), ms = Math.round(D * 0.82);
      if (!st) return landed();
      st.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: FLY.OUT });
      // The game's page settles in from just behind the screen: its art a touch slower than the page on it.
      for (const m of movers(st)) { m.animate([{ transform: m.matches('.tv-full') ? 'scale(.93)' : 'scale(.86)' }, { transform: 'none' }], { duration: ms, easing: FLY.OUT }); }
      bitsOf(st).forEach((b, i) => b.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: Math.round(D * 0.7), delay: Math.round(D * 0.2 + i * D * 0.06), easing: FLY.OUT, fill: 'backwards' }));
      // Gone once the camera has passed through it (it's fully faded by then).
      setTimeout(() => old.remove(), D + 30);
      setTimeout(() => {
        st.classList.remove('tvx-thru');
        landed();
      }, ms + 40);
    });
  }
  function flyBack(f) {
    const st = stage(), old = $('.tv-stage.leaving', root);
    const done = () => {
      if (old) old.remove();
      if (st) { st.classList.remove('tvx-thruback'); for (const m of movers(st)) m.style.transformOrigin = ''; }
      landed();
    };
    const el = f && st && $(`[data-key="${CSS.escape(f.key)}"]`, st);
    const r = el && faceOf(el);
    if (!r || !r.width || calm()) {
      // Nothing to fly back to: the game's page simply fades away.
      if (old) { old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' }).onfinish = done; return; }
      return done();
    }
    TV.flying = true;
    const p = stagePt(st, r.left + r.width / 2, r.top + r.height / 2), D = Math.round(FLY.D * 0.85);
    clearTimeout(TV.flyGuard); TV.flyGuard = setTimeout(() => { if (TV.flying) done(); }, D * 3);
    if (old) {
      for (const m of movers(old)) m.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.9)' }], { duration: D * 0.45, easing: FLY.IN, fill: 'forwards' });
      for (const x of fixers(old)) x.animate([{ opacity: 1 }, { opacity: 0 }], { duration: D * 0.45, fill: 'forwards' });
    }
    const card = shelfCard(el, r);
    if (card) {
      // Back to Cover Flow: the picture of the cover flies back onto the shelf, which fades in
      // around it, and hands over to the block itself.
      el.style.visibility = 'hidden';
      const k = Math.max(innerWidth / r.width, innerHeight / r.height) * 1.15;
      card.animate([{ transform: cardPose(innerWidth / 2 - r.left - r.width / 2, innerHeight / 2 - r.top - r.height / 2, k, false), opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: cardPose(0, 0, 1, true), opacity: 1 }], { duration: D, delay: D * 0.1, easing: FLY.OUT, fill: 'both' });
      for (const m of movers(st)) {
        m.style.transformOrigin = `${(p.x - m.offsetLeft).toFixed(1)}px ${(p.y - m.offsetTop).toFixed(1)}px`;
        m.animate([{ transform: 'scale(1.08)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: D, delay: D * 0.2, easing: FLY.OUT, fill: 'backwards' });
      }
      setTimeout(() => {
        el.style.visibility = '';
        card.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: 'ease-out', fill: 'forwards' }).onfinish = () => card.remove();
      }, Math.round(D * 1.1) + 10);
    } else {
      for (const c of camera(st, p, 2.2)) {
        c.m.style.transformOrigin = c.origin;
        c.m.animate([{ transform: c.to, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: D, delay: D * 0.2, easing: FLY.OUT, fill: 'backwards' });
      }
    }
    for (const x of fixers(st)) x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: D * 0.6, delay: D * 0.2, fill: 'backwards' });
    setTimeout(done, Math.round(D * 1.2) + 40);
  }
  function pageLibrary() {
    // Installed games first, then the ones added to the Library but not installed yet.
    const list = installed().map((x) => x.a).concat(Object.keys(saved()).filter((id) => !S.library[id] && byId(id)).map((id) => byId(id)));
    const flow = (S.settings.ui || {}).tv_view === 'flow';
    return `${backdrop(null, flow ? 'flowbg' : '')}${bar()}
      ${region(list.length ? libView(list) : `<p class="tv-empty">${esc(t('Install a recomp from the Catalog and it shows up here'))}</p>`, flow ? 'flowreg' : 'libreg')}
      ${hints([['A', t('Open')], ['X', t('Options')], ['B', t('Back')], ['LB+RB', t('Sections')]])}`;
  }

  // Discover's Sort & Filter: the order, a console, and a way back to everything.
  function discoverRedraw() { TV.swap = true; TV.focusKey = TV.focusKey || 'g:@filter'; TV.gridShown = {}; draw(true); setScroll(0, true); }
  // Runs On: on Linux the same choice as the desktop's, kept between launches.
  const runsNow = () => (S.os === 'linux' ? runsPick() : TV.druns || '');
  const setRunsNow = (k) => (S.os === 'linux' ? saveUi({ runs_linux: k }, true) : Promise.resolve((TV.druns = k)));
  function tvFilter() {
    const apps = pool(), org = TV.dorigin || '', srt = TV.dsort || 'popular';
    const pickRuns = () => sheet(t('Runs On'), runsList().map(([k, n]) => ({ label: t(n), icon: runsNow() === k ? 'check' : '', run: () => { setRunsNow(k); TV.focusKey = 'g:@filter'; discoverRedraw(); } })));
    const runsName = t((runsList().find(([k]) => k === runsNow()) || runsList()[0])[1]);
    const SORTS = [['popular', t('Popular')], ['new', t('Newest')], ['updated', t('Recently updated')], ['stars', t('Most stars')], ['az', t('A to Z')]];
    const pickShow = () => sheet(t('Show'), showsNow(TV.dshow || '').map(([k, n]) => ({ label: t(n), icon: (TV.dshow || '') === k ? 'check' : '', run: () => { TV.dshow = k; TV.focusKey = 'g:@filter'; discoverRedraw(); } })));
    const origins = consoleChoices(apps);
    const pickSort = () => sheet(t('Sort'), SORTS.map(([k, n]) => ({ label: n, icon: k === srt ? 'check' : '', run: () => { TV.dsort = k; TV.focusKey = 'g:@filter'; discoverRedraw(); } })));
    const pickConsole = () => sheet(t('Console'), [{ label: t('Any'), icon: org ? '' : 'check', run: () => { TV.dorigin = ''; TV.focusKey = 'g:@filter'; discoverRedraw(); } }].concat(origins.map(([o, n]) => ({ label: o.name, sub: tn(n, '1 recomp', '{n} recomps'), icon: o.id === org ? 'check' : '', run: () => { TV.dorigin = o.id; TV.focusKey = 'g:@filter'; discoverRedraw(); } }))));
    const tagN = {};
    for (const a of apps) for (const tg of tagsOf(a)) tagN[tg] = (tagN[tg] || 0) + 1;
    const pickTag = () => sheet(t('Tag'), [{ label: t('Any'), icon: TV.dtag ? '' : 'check', run: () => { TV.dtag = ''; TV.focusKey = 'g:@filter'; discoverRedraw(); } }].concat(Object.keys(tagN).sort((x, y) => tagN[y] - tagN[x]).map((tg) => ({ label: tg, sub: tn(tagN[tg], '1 recomp', '{n} recomps'), icon: tg === TV.dtag ? 'check' : '', run: () => { TV.dtag = tg; TV.focusKey = 'g:@filter'; discoverRedraw(); } }))));
    sheet(t('Sort & Filter'), [
      ...(S.os === 'linux' ? [{ label: t('Runs On'), sub: runsName, icon: 'pad', run: pickRuns }] : []),
      { label: t('Sort'), sub: (SORTS.find(([k]) => k === srt) || SORTS[0])[1], icon: 'layers', run: pickSort },
      { label: t('Console'), sub: org ? originName(org) : t('Any'), icon: 'pad', run: pickConsole },
      { label: t('Tag'), sub: TV.dtag || t('Any'), icon: 'pin', run: pickTag },
      { label: t('Show'), sub: t((SHOWS.find(([k]) => k === (TV.dshow || '')) || SHOWS[0])[1]), icon: 'layers', run: pickShow },
      { label: t('Plays great'), sub: TV.dgreat ? t('On') : t('Off'), icon: 'check', cls: TV.dgreat ? 'on' : '', run: () => { TV.dgreat = !TV.dgreat; TV.focusKey = 'g:@filter'; discoverRedraw(); } },
      { label: t('Hide Ended'), sub: TV.dended ? t('On') : t('Off'), icon: 'history', cls: TV.dended ? 'on' : '', run: () => { TV.dended = !TV.dended; TV.dendedOpen = false; TV.focusKey = 'g:@filter'; discoverRedraw(); } },
      ...(onHandheld() ? [{ label: t('Great on Deck'), sub: TV.ddeck ? t('On') : t('Off'), icon: 'pad', cls: TV.ddeck ? 'on' : '', run: () => { TV.ddeck = !TV.ddeck; TV.focusKey = 'g:@filter'; discoverRedraw(); } }] : []),
      ...(S.os !== 'linux' ? [{ label: t('Runs On'), sub: runsName, icon: 'pad', run: pickRuns }] : []),
      { label: t('Search'), sub: TV.dq ? TV.dq : t('Find a game by name'), icon: 'search', run: tvSearch },
      { label: t('Clear All'), sub: t('Every recomp, most popular first'), icon: 'refresh', gap: true, run: () => { TV.dq = ''; TV.dorigin = ''; TV.dtag = ''; TV.dshow = ''; TV.dgreat = false; TV.dended = false; TV.dendedOpen = false; TV.ddeck = false; TV.dsort = ''; TV.genre = ''; if (runsNow()) setRunsNow(''); TV.focusKey = 'g:@filter'; discoverRedraw(); } },
    ]);
  }
  // Search with the controller: an on-screen keyboard (a keyboard types straight in too). The games
  // narrow as you type.
  const KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
  function tvSearch() {
    TV.dq = TV.dq || '';
    let later = 0;
    const show = () => { const f = $('#tv-kbq', root); if (f) f.textContent = TV.dq || ''; const ph = $('#tv-kbph', root); if (ph) ph.hidden = !!TV.dq; };
    const changed = () => { show(); clearTimeout(later); later = setTimeout(() => { TV.gridShown = {}; TV.focusKey = 'g:@search'; draw(true); setScroll(0, true); }, 220); };
    const type = (c) => { if (TV.dq.length < 40) { TV.dq += c; changed(); } };
    const items = KEYS.map((k) => ({ label: k, cls: 'key', run: () => type(k.toLowerCase()) }))
      .concat([{ label: t('Space'), cls: 'key wide', run: () => type(' ') }, { label: t('Delete'), cls: 'key wide', icon: 'erase', run: () => { TV.dq = TV.dq.slice(0, -1); changed(); } }, { label: t('Clear'), cls: 'key wide', run: () => { TV.dq = ''; changed(); } }, { label: t('Done'), cls: 'key wide done', icon: 'check', run: () => { TV.sheet.keep = false; closeSheet(); } }]);
    const head = `<h3>${esc(t('Search'))}</h3><div class="tv-kb-field">${svg('search', 26)}<span id="tv-kbq"></span><span id="tv-kbph" class="ph">${esc(t('Type a game\'s name'))}</span><i class="caret"></i></div><div class="tv-kb-hints"><span>${glyph('y')}${esc(t('Space'))}</span><span>${glyph('x')}${esc(t('Delete'))}</span></div>`;
    sheet(t('Search'), items, 'kb', head);
    TV.sheet.keep = true;
    TV.sheet.kb = { type, del: () => { TV.dq = TV.dq.slice(0, -1); changed(); } };
    // Like a console's keyboard: Y types a space, X deletes.
    TV.sheet.keys = (b) => { if (b === 'y') { type(' '); sfx('move'); return true; } if (b === 'x') { TV.sheet.kb.del(); sfx('move'); return true; } return false; };
    TV.sheet.onClose = () => { clearTimeout(later); TV.gridShown = {}; TV.focusKey = 'g:@search'; draw(true); setScroll(0, true); };
    show();
  }
  // Typing a few words with the controller (a report's note): Send once there are `min` letters.
  // `start` is what's already there, and `ok` names the last key when it isn't Send.
  window.tvType = ({ title, hint, min = 0, max = 1000, more = '', keys = '', start = '', ok = '' }) => new Promise((res) => {
    let text = String(start).slice(0, max), settled = false;
    const done = (v) => { if (settled) return; settled = true; res(v); };
    const show = () => {
      const f = $('#tv-kbq', root); if (f) f.textContent = text;
      const ph = $('#tv-kbph', root); if (ph) ph.hidden = !!text;
      const n = $('#tv-kbn', root); if (n) n.textContent = min && text.trim().length < min ? tf('{n} more letters', { n: min - text.trim().length }) : '';
    };
    const type = (c) => { if (text.length < max) { text += c; show(); } };
    const del = () => { text = text.slice(0, -1); show(); };
    const send = () => {
      if (text.trim().length < min) { sfx('back'); toast(tf('A few more words, please: at least {n} letters.', { n: min })); return; }
      TV.sheet.keep = false; done(text.trim()); closeSheet();
    };
    // A link needs a few more keys than words do (`keys`, like "./:-_").
    const extra = keys.split('').filter((k) => !KEYS.includes(k.toUpperCase()));
    const items = KEYS.concat(extra).map((k) => ({ label: k, cls: 'key', run: () => type(k.toLowerCase()) }))
      .concat([{ label: t('Space'), cls: 'key wide', run: () => type(' ') }, { label: t('Delete'), cls: 'key wide', icon: 'erase', run: del }, { label: t('Clear'), cls: 'key wide', run: () => { text = ''; show(); } }, { label: ok || t('Send'), cls: 'key wide done', icon: 'check', run: send }]);
    const head = `<h3>${esc(title)}</h3><div class="tv-kb-field"><span id="tv-kbq"></span><span id="tv-kbph" class="ph">${esc(hint || '')}</span><i class="caret"></i></div><div class="tv-kb-hints"><span>${glyph('y')}${esc(t('Space'))}</span><span>${glyph('x')}${esc(t('Delete'))}</span><span id="tv-kbn"></span></div>${more}`;
    sheet(title, items, 'kb', head);
    TV.sheet.keep = true;
    TV.sheet.kb = { type, del };
    TV.sheet.keys = (b) => { if (b === 'y') { type(' '); sfx('move'); return true; } if (b === 'x') { del(); sfx('move'); return true; } return false; };
    TV.sheet.onClose = () => done(null);
    show();
  });
  // Recomp Achievements, sized for the TV. Testers get their profile, events, Beaten and Mastered
  // games, recent unlocks and the leaderboard; everyone else gets what it is and how to join.
  // Reporting a problem stays in the desktop view.
  const ACH_STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2 6.3 20.3l1.2-6.4-4.7-4.4 6.4-.8z"/></svg>';
  const achTag = (k) => `<span class="tv-ach-tag ${k === 'b' ? 'silver' : 'gold'}">${ACH_STAR}${esc(k === 'b' ? t('Beaten') : t('Mastered'))}</span>`;
  // Columns that never leave one card alone on the last row.
  const achCols = (n, opts) => (n <= opts[0] ? n : opts.find((c) => n % c !== 1) || opts[0]);
  const achBar = (n, of, gold) => `<span class="tv-ach-bar${gold ? ' gold' : ''}"><i style="width:${of ? Math.min(100, Math.round((n / of) * 100)) : 0}%"></i></span>`;
  function pageAchTV() {
    const AT = window.achTV;
    const pg = AT ? AT.page() : { tester: false };
    const signed = !!(S.account && S.account.signedIn);
    if (!pg.tester) {
      const st = pg.status || {}, app = st.application;
      const pending = signed && app && app.status === 'pending';
      const feats = [
        [t('Unlocks While You Play'), t('Achievements pop up in the corner the moment you earn them, right over your recomp.'), '<path d="M12 3l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16l-5.1 2.6 1-5.6-4.1-4 5.7-.8z"/>'],
        [t('Your Profile and Rating'), t('Every achievement adds to your points and rank, on every PC you play on.'), '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>'],
        [t('Leaderboards'), t('See how you stack up against other players, overall and game by game. Only Ranked unlocks count.'), '<path d="M6 20V11M12 20V4M18 20v-7"/>'],
      ];
      const cards = feats.map(([h, d, ic]) => `<div class="tv-ach-card"><span class="ic" aria-hidden="true"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ic}</svg></span><b>${esc(h)}</b><p>${esc(d)}</p></div>`).join('');
      // Open beta (the website's `open`, on unless it says false): anyone signed in gets in, so there's nothing to sign up for.
      const closed = st.open === false;
      const line = !signed ? (closed ? t('Sign in, then sign up as a tester on the Achievements page in the desktop view.') : t('Sign in to start unlocking achievements.'))
        : pending ? t('You\'re on the list. We approve testers in waves, and this page unlocks on its own once you\'re in.')
        : closed ? t('Sign up as a tester on the Achievements page in the desktop view.') : t('Loading…');
      const acts = signed ? '' : btn('ach-in', 'signin', esc(t('Sign in')), { cls: 'main', g: 'a' });
      return `${backdrop(null)}${bar()}
        ${region(`<div class="tv-ach">${pageHead(t('Achievements'), t('Earn achievements in your recomps, track them on your profile and climb the leaderboards.'))}<span class="tv-ach-pill">${esc(pending ? t('On the List') : t('Beta'))}</span>
          <p class="tv-ach-ok" data-f data-key="ach-line">${esc(line)}</p>
          <div class="tv-ach-cards">${cards}</div>
          ${acts ? `<div class="tv-acts">${acts}</div>` : ''}</div>`)}
        ${hints([['A', t('Select')], ['B', t('Back')], ['LB+RB', t('Sections')]])}`;
    }
    const p = pg.profile || {}, u = (S.account && S.account.user) || {};
    const rk = (n) => (n ? `<small>#${esc(fmtN(n))}</small>` : '');
    const box = (v, k, sub) => `<div class="tv-ach-box"><b>${v}${sub || ''}</b><span>${esc(k)}</span></div>`;
    // With a gamer profile, their card (calling card, ring, level, title, rank) stands where the
    // plain name was: the same card as the desktop's, drawn larger (player-card.js).
    const card = window.myCard ? window.myCard() : null;
    const who = card ? `<div class="tv-pf">${window.pfHero(card, '', 132)}</div>` : `<div class="tv-ach-who"><b>${esc(u.username || t('Player'))}</b></div>`;
    const prof = `<section class="tv-ach-prof${card ? ' has-card' : ''}" data-f data-key="ach-prof">${who}
      <div class="tv-ach-boxes">${box(esc(fmtN(p.points || 0)), t('Points'), rk(p.rank))}${box(esc(fmtN(p.score || 0)), t('Score'), rk(p.score_rank))}${box(esc(fmtN(p.beaten_count || (p.beaten || []).length || 0)), t('Beaten'))}${box(esc(fmtN(p.mastered_count || 0)), t('Mastered'))}</div>
      <p class="tv-ach-i"><i aria-hidden="true">i</i><span><b>${esc(t('Score'))}</b> · ${esc(t('Points weighted by how rare each achievement is.'))}</span></p></section>`;
    // The catalog's copy of the cover first, else the one the website sends with the game.
    const cover = (g) => { const a = byId(g.id), c = (a && a.cover) || g.cover; return c ? `<img src="${esc(media(thumbOf(c, 400)))}" alt="" loading="lazy" ${origAttr(c)}>` : ''; };
    const nameOf = (g) => (byId(g.id) || {}).name || g.name || g.id;
    const sec = (h, inner) => `<section class="tv-block"><h3>${esc(h)}</h3>${inner}</section>`;
    const evs = p.events || [];
    const evHtml = evs.length ? sec(t('Events'), `<div class="tv-ach-evs" style="--c:${achCols(evs.length, [3, 2])}">${evs.map((e, i) => `<div class="tv-ach-ev${e.won ? ' won' : ''}" data-f data-key="ach-ev:${i}"><span class="ic">${ACH_STAR}</span><div><b>${esc(e.title || '')}</b>${e.won ? `<em>${esc(t('Finished'))}</em>` : `${achBar(Number(e.have) || 0, Number(e.goal) || 0, true)}<small>${esc(tf('{n} of {total}', { n: fmtN(Number(e.have) || 0), total: fmtN(Number(e.goal) || 0) }))}</small>`}</div></div>`).join('')}</div>`) : '';
    const ms = (p.mastered || []).map((m) => Object.assign({ kind: 'm' }, m));
    const done = ms.concat((p.beaten || []).filter((b) => !ms.some((m) => m.id === b.id)).map((b) => Object.assign({ kind: 'b' }, b)));
    const doneHtml = sec(t('Beaten and Mastered'), done.length
      ? `<div class="tv-ach-done" style="--c:${done.length <= 6 ? 6 : achCols(done.length, [6, 5, 4])}">${done.map((m) => `<button type="button" class="tv-ach-gm" data-f data-key="ach-g:${esc(m.id)}" data-tvact="page" data-id="${esc(m.id)}"><span class="cv"><span class="ph">${esc(nameOf(m))}</span>${cover(m)}</span>${achTag(m.kind)}<b>${esc(nameOf(m))}</b></button>`).join('')}</div>`
      : `<p class="tv-empty" data-f data-key="ach-none">${esc(t('Beat a game and it lands here; unlock every achievement and it\'s Mastered.'))}</p>`);
    const recent = (p.recent || []).slice(0, 6);
    const recHtml = sec(t('Recent Unlocks'), recent.length
      ? `<div class="tv-list">${recent.map((r, i) => `<button type="button" class="tv-item tv-ach-un" data-f data-key="ach-r:${i}" data-tvact="page" data-id="${esc(r.game)}"><span class="tv-ach-star">${ACH_STAR}</span><span class="k">${esc(r.title || tf('Achievement {n}', { n: r.id }))}<small>${esc([r.name || nameOf({ id: r.game }), r.rarity != null && AT ? AT.rarityText(r.rarity) : '', r.ranked ? t('Ranked') : t('Casual')].filter(Boolean).join(' · '))}</small></span><span class="tv-pill">${esc(tf('{n} pts', { n: fmtN(r.points || 0) }))}</span></button>`).join('')}</div>`
      : `<p class="tv-empty" data-f data-key="ach-nr">${esc(t('Your unlocks show here the moment you earn them.'))}</p>`);
    const rows = (pg.board || []).slice(0, 10);
    const me = u.username;
    const lbHtml = rows.length ? sec(t('Leaderboard'), `<div class="tv-ach-lb">${rows.map((r) => `<button type="button" class="${r.username === me ? 'you' : ''}" data-f data-key="ach-lb:${esc(r.username || '')}" data-tvact="player" data-id="${esc(r.username || '')}"><span>${esc(String(r.rank || ''))}</span><b>${esc(r.username || '')}</b><em>${esc(fmtN(r.points || 0))}</em></button>`).join('')}</div>`) : '';
    const n = pg.status && pg.status.note;
    const note = n && typeof n === 'object' && (n.title || n.text) ? `<section class="tv-ach-pin" data-f data-key="ach-note"><b>${esc(n.title || '')}</b>${String(n.text || '').split(/\n+/).filter(Boolean).map((l) => `<p>${esc(l)}</p>`).join('')}</section>` : '';
    return `${backdrop(null)}${bar()}
      ${region(`<div class="tv-ach">${pageHead(t('Achievements'), t('Your Recomp Achievements across every game. Report problems from the desktop view.'))}${note}${prof}${evHtml}${doneHtml}${recHtml}${lbHtml}</div>`)}
      ${hints([['A', t('Select')], ['B', t('Back')], ['LB+RB', t('Sections')]])}`;
  }
  // Another player's profile, opened from the leaderboard: their card as on the desktop, drawn
  // larger, with what they show off. Reporting it opens a sheet of the website's reasons.
  function pagePlayerTV(name) {
    const AT = window.achTV;
    const o = AT ? AT.player(name) : null;
    const c = o && o.card;
    const hint = hints([['A', t('Select')], ['B', t('Back')]]);
    if (!c) {
      const line = !o || o.asking ? t('Loading the profile…') : o.gone ? `${t('This profile isn\'t available.')} ${t('The player may have changed their name or hidden their profile.')}` : t("Can't reach recomplauncher.com right now. Try again in a bit.");
      const again = o && o.err ? btn('pv-again', 'pv-again', esc(t('Try Again')), { cls: 'main', id: name }) : '';
      return `${backdrop(null)}${bar()}${region(`<div class="tv-ach">${pageHead(t('Player Profile'))}<p class="tv-ach-ok" data-f data-key="pv-line">${esc(line)}</p>${again ? `<div class="tv-acts">${again}</div>` : ''}</div>`)}${hint}`;
    }
    const st = c.stats || {}, who = (c.user || {}).username || name;
    const rk = (n) => (n ? `<small>#${esc(fmtN(n))}</small>` : '');
    const box = (v, k, sub) => `<div class="tv-ach-box"><b>${v}${sub || ''}</b><span>${esc(k)}</span></div>`;
    const acts = `<div class="tv-acts">${btn('pv-report', 'pv-report', esc(t('Report This Profile')), { id: who })}</div>`;
    const prof = `<section class="tv-ach-prof has-card" data-f data-key="pv-prof"><div class="tv-pf">${window.pfHero(c, '', 132)}</div>
      <div class="tv-ach-boxes">${box(esc(fmtN(st.points || 0)), t('Points'), rk(st.rank))}${box(esc(fmtN(st.score || 0)), t('Score'), rk(st.score_rank))}${box(esc(fmtN(st.beaten || 0)), t('Beaten'))}${box(esc(fmtN(st.mastered || 0)), t('Mastered'))}</div></section>`;
    const cover = (g) => { const a = byId(g.id), cv = (a && a.cover) || g.cover; return cv ? `<img src="${esc(media(thumbOf(cv, 400)))}" alt="" loading="lazy" ${origAttr(cv)}>` : ''; };
    const nameOf = (g) => (byId(g.id) || {}).name || g.name || g.label || g.id;
    const sec = (h, inner) => `<section class="tv-block"><h3>${esc(h)}</h3>${inner}</section>`;
    const shown = (c.showcase || []).slice(0, 3);
    const showHtml = shown.length ? sec(t('Trophy Showcase'), `<div class="tv-ach-done" style="--c:6">${shown.map((g) => `<button type="button" class="tv-ach-gm" data-f data-key="pv-g:${esc(g.id)}" data-tvact="page" data-id="${esc(g.id)}"><span class="cv"><span class="ph">${esc(nameOf(g))}</span>${cover(g)}</span>${achTag('m')}<b>${esc(nameOf(g))}</b></button>`).join('')}</div>`) : '';
    const worn = (c.badges || []).slice(0, 6);
    const bdgHtml = worn.length ? sec(t('Badges'), `<div class="tv-pv-badges" data-f data-key="pv-badges">${worn.map((b) => `<div>${bdgItem(b, 64)}<b>${esc(b.name || '')}</b></div>`).join('')}</div>`) : '';
    const WORD = { mastered: t('Mastered'), beaten: t('Beaten') };
    const acts2 = (c.activity || []).slice(0, 6);
    const actHtml = acts2.length ? sec(t('Recent Activity'), `<div class="tv-list">${acts2.map((a, i) => `<button type="button" class="tv-item tv-ach-un" data-f data-key="pv-a:${i}" data-tvact="page" data-id="${esc(a.game)}"><span class="tv-ach-star">${ACH_STAR}</span><span class="k">${esc(a.kind === 'unlock' ? (a.title || nameOf({ id: a.game, name: a.label })) : `${WORD[a.kind] || ''}: ${nameOf({ id: a.game, name: a.label })}`)}<small>${esc([a.kind === 'unlock' ? nameOf({ id: a.game, name: a.label }) : '', a.ranked == null ? '' : a.ranked ? t('Ranked') : t('Casual')].filter(Boolean).join(' · '))}</small></span></button>`).join('')}</div>`) : '';
    return `${backdrop(null)}${bar()}
      ${region(`<div class="tv-ach">${pageHead(t('Player Profile'))}${prof}${acts}${showHtml}${bdgHtml}${actHtml}</div>`)}
      ${hint}`;
  }
  // The website's reasons for a report, as a sheet; the note is left to the desktop and the website.
  function reportPlayerTV(name) {
    const AT = window.achTV;
    if (!(S.account && S.account.signedIn)) { toast(t('Sign in to report a profile.')); return; }
    const send = async (why) => {
      try { await invoke('prof_report', { name, why, note: '' }); toast(t('Thanks. Your report is in.')); } catch (e) { fail(e); }
    };
    sheet(t('Report This Profile'), [...AT.WHY.map(([k, l]) => ({ label: t(l), run: () => send(k) })), { label: t('Cancel'), icon: 'close', gap: true, run: () => {} }]);
  }

  // A game page's Achievements block: the banner, progress, every achievement with its tag and
  // rarity, the Bonus group and the leaderboards. Only for testers, and only when it has a list.
  function achGameTV(id) {
    const AT = window.achTV;
    const d = AT && AT.game(id);
    if (!d || d.allowed === false) return '';
    const list = d.list && Array.isArray(d.list.achievements) ? d.list.achievements : [];
    if (!list.length) return '';
    const mine = d.mine || {};
    const have = new Set((d.unlocked || []).map(Number));
    const main = list.filter((x) => !AT.isBonus(x)), bonus = list.filter(AT.isBonus);
    const got = main.filter((x) => have.has(Number(x.id))).length;
    const mastered = !!(d.mastered || mine.mastered), beaten = !mastered && !!mine.beaten;
    const TYPE = { win: t('Win'), progression: t('Progression'), missable: t('Missable') };
    const item = (x) => {
      const on = have.has(Number(x.id)), ty = String(x.type || '').toLowerCase();
      const rare = mine.rarity ? AT.rarityText(((mine.rarity[x.id] || mine.rarity[Number(x.id)] || {}).rate) || 0) : '';
      return `<div class="tv-ach-row${on ? ' got' : ''}" data-f data-key="ach-a:${esc(x.id)}"><span class="tv-ach-star${on ? ' on' : ''}">${ACH_STAR}</span><span class="k"><b>${esc(x.title || tf('Achievement {n}', { n: x.id }))}${TYPE[ty] ? `<em class="ty ${ty}">${esc(TYPE[ty])}</em>` : ''}</b><small>${esc(x.description || '')}</small>${ty === 'missable' && !on ? `<small class="miss">${esc(t('Can be missed. Read the description before playing on.'))}</small>` : ''}${rare ? `<small class="rare">${esc(rare)}</small>` : ''}</span><span class="pts">${Number(x.points) ? esc(tf('{n} pts', { n: x.points })) : ''}</span></div>`;
    };
    const banner = mastered || beaten ? `<div class="tv-ach-banner ${mastered ? 'gold' : 'silver'}">${ACH_STAR}<b>${esc(mastered ? t('Mastered') : t('Beaten'))}</b></div>` : '';
    const boards = d.list && Array.isArray(d.list.leaderboards) ? d.list.leaderboards : [];
    const web = (AT.A.web[id] || {}).leaderboards || [];
    const me = (S.account && S.account.user && S.account.user.username) || '';
    const lb = boards.map((b, i) => {
      const w = web.find((x) => String(x.id) === String(b.id)) || {}, fmt = b.format || w.format || 'score';
      const best = (mine.boards || []).find((x) => String(x.id) === String(b.id));
      const top = AT.topOf(w).slice(0, 10);
      return `<div class="tv-ach-board" data-f data-key="ach-b:${i}"><b>${esc(b.title || w.title || t('Leaderboard'))}</b><p class="best"><span>${esc(t('Your Best'))}</span><em>${best ? esc(AT.fmtValue(best.value, fmt)) : '—'}</em></p>${top.length ? `<ol>${top.map((r, j) => `<li class="${AT.nameIn(r) === me ? 'you' : ''}"><span>${esc(String(r.rank || j + 1))}</span><b>${esc(AT.nameIn(r))}</b><em>${esc(r.display || AT.fmtValue(r.value, fmt))}</em></li>`).join('')}</ol>` : `<p class="none">${esc(t('Nobody has an entry yet.'))}</p>`}</div>`;
    });
    return `<section class="tv-block tv-ach-game"><h3>${esc(t('Achievements'))} <small>${esc(tf('{n} of {total}', { n: got, total: main.length }))}${d.total ? ' · ' + esc(tf('{n} of {total} points', { n: d.points, total: d.total })) : ''}</small></h3>
      ${banner}${achBar(got, main.length, mastered)}
      <div class="tv-ach-rows">${main.map(item).join('')}</div>
      ${bonus.length ? `<h4 class="tv-lh">${esc(t('Bonus'))}</h4><p class="tv-note">${esc(t('Bonus achievements don\'t count for Beaten or Mastered.'))}</p><div class="tv-ach-rows">${bonus.map(item).join('')}</div>` : ''}
      ${lb.length ? `<h4 class="tv-lh">${esc(t('Leaderboards'))}</h4><div class="tv-ach-boards">${lb.join('')}</div>` : ''}
      <p class="tv-note">${esc(t('Report problems from the desktop view'))}</p></section>`;
  }
  function pageDiscover() {
    wantCounts();
    const g = TV.genre || '';
    const apps = withGames(pool());
    const genres = Object.keys(GENRES).filter((x) => apps.some((a) => a.genre === x));
    // "Easy Setup" is a chip of its own, before the genres.
    // Search, a console and the order narrow it further (Sort & Filter).
    const q = (TV.dq || '').trim(), org = TV.dorigin || '', srt = TV.dsort || 'popular';
    const order = srt === 'new' ? byNew : srt === 'updated' ? byUpdated : srt === 'az' ? (x, y) => shownName(x).localeCompare(shownName(y)) : srt === 'stars' ? (x, y) => (y.stars || 0) - (x.stars || 0) : byDlConsolesFirst;
    // `ended`: the ended projects those filters would show (what "Hide ended" takes out of the list).
    const chain = (ended) => apps.filter((a) => (g === 'easy' ? easyTag(a) : g === 'mp' ? isMulti(a) : g === 'hh' ? window.greatHandheld(a) : !g || a.genre === g))
      .filter((a) => !org || onConsole(a, org))
      .filter((a) => !TV.dtag || tagsOf(a).includes(TV.dtag))
      .filter((a) => showOk(a, TV.dshow) && (!TV.dgreat || playsGreat(a)) && (!TV.ddeck || !onHandheld() || greatOnDeck(a)) && runsFits(a, runsNow()))
      .filter((a) => !q || window.sMatch(`${shownName(a)} ${recompName(a)} ${a.game || ''} ${a.parentName || ''} ${a.author || ''} ${tagsOf(a).join(' ')}`, q))
      .filter((a) => (ended ? isEnded(a) : !TV.dended || !isEnded(a)));
    const byOrder = (l) => l.sort((x, y) => (x.soon ? 1 : 0) - (y.soon ? 1 : 0) || order(x, y));
    const each = byOrder(chain(false));
    // Every version counts, not every tile.
    const count = recompCount(each);
    // A search lists every version that matches (sideBySide), so each recomp is found by its own name.
    const found = q ? sideBySide(each) : oneEach(each, srt === 'new');
    // "Hide ended" doesn't lose them: they wait in a closed box under the list, greyed out.
    const endedList = TV.dended ? (q ? sideBySide : (l) => oneEach(l, srt === 'new'))(byOrder(chain(true))) : [];
    const endedBox = endedList.length ? `<section class="tv-ended${TV.dendedOpen ? ' open' : ''}${TV.endedAnim ? ' fresh' : ''}"><button type="button" class="tv-chip tool tv-ended-head" data-f data-key="g:@ended" data-tvact="dended" aria-expanded="${!!TV.dendedOpen}">${esc(t('Ended Projects'))}<b class="tv-chip-n">${endedList.length}</b></button>${TV.dendedOpen ? `<div class="tv-ended-body">${grid(endedList, 'E')}</div>` : ''}</section>` : '';
    // Discover's own order (no sort picked): Easy Setup recomps first.
    // On a handheld, the games handheld players say run well come first.
    const hhFirst = (l) => (S.handheld ? [...l].sort((x, y) => (window.greatHandheld(y) ? 1 : 0) - (window.greatHandheld(x) ? 1 : 0)) : l);
    const list = hhFirst(TV.dsort ? found : turnkeyFirst(found));
    const nf = (org ? 1 : 0) + (srt !== 'popular' ? 1 : 0) + (TV.dtag ? 1 : 0) + (TV.dshow ? 1 : 0) + (TV.dgreat ? 1 : 0) + (TV.dended ? 1 : 0) + (runsNow() ? 1 : 0) + (TV.ddeck && onHandheld() ? 1 : 0);
    const tagChip = TV.dtag ? `<button type="button" class="tv-chip tool act" data-f data-key="g:@tag" data-tvact="dtagclear">${esc(t('Tag'))}: ${esc(TV.dtag)} ${svg('stop', 18)}</button>` : '';
    const tools = tagChip + `<button type="button" class="tv-chip tool${q ? ' act' : ''}" data-f data-key="g:@search" data-tvact="dsearch">${svg('search', 20)}${esc(q ? `“${TV.dq.trim()}”` : t('Search'))}</button><button type="button" class="tv-chip tool${nf ? ' act' : ''}" data-f data-key="g:@filter" data-tvact="dfilter">${svg('filter', 20)}${esc(t('Sort & Filter'))}${nf ? `<b class="tv-chip-n">${nf}</b>` : ''}</button>`;
    const chips = `<div class="tv-rowview chips"><div class="tv-row tv-chips" data-row="genres"><span class="tv-chip-pill" aria-hidden="true"></span>${tools}${[['', N_('All')]].concat(apps.some(easyTag) ? [['easy', N_('Easy Setup')]] : [], apps.some(isMulti) ? [['mp', N_('Multiplayer')]] : [], apps.some(window.greatHandheld) ? [['hh', N_('Great on Handhelds')]] : [], genres.map((x) => [x, GENRES[x]])).map(([x, n]) => `<button type="button" class="tv-chip${g === x ? ' on' : ''}" data-f data-key="g:${x}" data-genre="${x}">${x === 'easy' ? DISC_S.replace(/14/g, '20') : x === 'hh' ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="6.5" width="19" height="11" rx="3.5"/><path d="M7 10.5v3M5.5 12h3"/><circle cx="16.5" cy="11" r=".8" fill="currentColor"/><circle cx="18" cy="13" r=".8" fill="currentColor"/></svg>' : x === 'mp' ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9" r="2.6"/><path d="M3 19c.6-3.3 3-5 6-5s5.4 1.7 6 5M15.5 14.2c2.7-.3 4.8 1.2 5.5 4.3"/></svg>' : catIcon(x)}${esc(t(n))}</button>`).join('')}</div></div>`;
    return `${backdrop(null)}${bar()}
      ${region(`${pageHead(q ? tf('Results for “{q}”', { q: TV.dq.trim() }) : TV.dtag ? tf('All recomps with {tag}', { tag: TV.dtag }) : org ? originName(org) : g === 'easy' ? t('Easy Setup') : g === 'hh' ? t('Great on Handhelds') : g === 'mp' ? t('Multiplayer') : g ? t(GENRES[g]) : t('Catalog'), count === 1 ? tf('1 recomp for {os}. You bring your own copy of each game.', { n: 1, os: OS_NAME[S.os] }) : tf('{n} recomps for {os}. You bring your own copy of each game.', { n: count, os: OS_NAME[S.os] }))}${chips}
        <div class="tv-gridwrap${TV.swap ? ' swap' : ''}">${list.length ? grid(list, 'D') : `<p class="tv-empty">${esc(q || org || TV.dtag ? t('Nothing matches. Try another search or clear the filters.') : t('Nothing here yet.'))}</p>`}</div>${endedBox}`)}
      ${hints([['A', t('Open')], ['X', t('Options')], ['Y', t('Game page')], ['LB+RB', t('Sections')]])}`;
  }

  // The desktop's scan pill for one file, as a plain label: on the TV the whole row is what A presses.
  const scanTag = (h) => scanPill(Object.assign({}, h, { plain: true }));

  function pageDownloads() {
    const act = Object.keys(S.jobs), rec = S.recent.filter((r) => !S.jobs[r.id]).slice(0, 6);
    const item = (id, inner, k, extra = '', more = '') => { const a = libAppOf(id); return `<button type="button" class="tv-item" data-f data-key="${k}" data-go-game="${esc(id)}"${more}>${a.cover ? `<img src="${esc(media(thumbOf(a.cover, 400)))}" alt="">` : '<span class="ph"></span>'}<span class="k">${esc(a.name)}<small>${inner}</small></span>${extra}</button>`; };
    const ups = Object.keys(S.updates || {}).filter((id) => S.library[id] && !S.jobs[id]);
    // Recently installed, with how the store checked each one in the same pill as the desktop.
    // A opens the game.
    if (!S.dlHist && typeof loadDlHist === 'function') loadDlHist();
    const done = latestPerGame((S.dlHist || []).filter((h) => h.tag)).slice(0, 6).map((h) => {
      const a = libAppOf(h.id);
      const press = `data-go-game="${esc(h.id)}"`;
      const pill = scanTag(wasFile(h));
      return `<button type="button" class="tv-item" data-f data-key="scan:${esc(h.id + '@' + h.tag)}" ${press}>${a.cover ? `<img src="${esc(media(thumbOf(a.cover, 400)))}" alt="">` : '<span class="ph"></span>'}<span class="k">${esc(a.name || h.name)}<small>${esc(tf('Installed {tag}', { tag: h.tag }))}</small></span>${pill}</button>`;
    }).filter(Boolean);
    // The launcher's own update is counted in the Downloads badge, so it needs a row here too, or the
    // badge points at a page with nothing to press. Same words and same selfUpdate() as the desktop.
    const lu = S.launcherUpd;
    const self = lu ? [`<button type="button" class="tv-item" data-f data-key="u:@launcher" data-tvact="selfupdate"><img class="mark" src="img/mark.svg" alt=""><span class="k">${esc(tf('RecompLauncher {version} is ready', { version: verName(lu.version) }))}<small>${esc(tf('You have {version}. It updates in a moment and opens again by itself.', { version: verName(S.version) }))}</small></span><span class="tv-pill on">${esc(t('Update now'))}</span></button>`] : [];
    // Builds, as on the desktop: the ones running with their bar, then the ones waiting their turn.
    const builds = buildsNow();
    const buildsWaiting = S.buildQ.filter((id) => !S.jobs[id] && !builds.includes(id));
    // A on a build that has sent its first step opens its window too, on the game's page, like the
    // desktop's Open. Before that step it has no window, so A only opens the page.
    const buildItem = (id) => item(id, '', 'b:' + id, buildBar(id), (S.setupJobs || {})[id] ? ' data-build-open="1"' : '');
    const buildItems = builds.map(buildItem).concat(buildsWaiting.map((id) => item(id, esc(t('Waiting to build')), 'b:' + id)));
    const items = self.concat(act.map((id) => item(id, '', 'd:' + id, progress(id))), buildItems).concat(ups.map((id) => item(id, esc(tf('Update ready: {from} → {to}', { from: S.library[id].tag || '?', to: S.updates[id] })), 'u:' + id, scanTag(nextFile(id, S.updates[id], { update: true }))))).concat(rec.map((r) => item(r.id, r.phase === 'error' ? esc(cleanMsg(r.msg)) : r.phase === 'cancelled' ? esc(t('Cancelled')) : esc(t('Installed and ready to play')), 'r:' + r.id)));
    // Check for Updates is Y here, the desktop button's check (checkAll): this line says what it's
    // doing or found, and when the games were last looked at. It's there even when empty, so the
    // list under it doesn't move.
    const chk = checkAllState(), ago = checkedAgo();
    const chkWhat = chk.look ? `${checkAllIcon(chk.look, 22)}<b>${esc(chk.label)}</b>` : '';
    const chkLine = `<div class="tv-chk${chk.look ? ' is-' + chk.look : ''}">${chkWhat}${ago ? `<span>${esc(ago)}</span>` : ''}</div>`;
    return `${backdrop(null)}${bar()}
      ${region(`${pageHead(t('Downloads'), t('Each download is checked against GitHub\'s checksum before it\'s installed.'))}${chkLine}
        <div class="tv-list">${items.length ? items.join('') : `<p class="tv-empty">${esc(t('Nothing downloading.'))}</p>`}</div>
        ${done.length ? `<h3 class="tv-lh">${esc(t('Recent'))}</h3><div class="tv-list">${done.join('')}</div>` : ''}`)}
      ${hints([['A', t('Open')], ['B', t('Back')], ['Y', t('Check for Updates')], ['LB+RB', t('Sections')]])}`;
  }

  // Coming Soon: what the catalog announces before its first release (Discover here leaves them out),
  // with Request a Recomp first on the row, as on the desktop page.
  function pageSoonTV() {
    const list = window.soonList();
    const req = `<div class="tv-rowview chips"><div class="tv-row tv-chips" data-row="soon-tools"><button type="button" class="tv-chip tool" data-f data-key="c:@req" data-tvact="recomp-req">${svg('plus', 20)}${esc(t('Request a Recomp'))}</button></div></div>`;
    const sub = list.length ? tn(list.length, '1 recomp on the way', '{n} recomps on the way') : t('Nothing announced right now');
    return `${backdrop(null)}${bar()}
      ${region(`${pageHead(t('Coming Soon'), sub)}${req}
        <div class="tv-gridwrap">${list.length ? grid(list, 'C') : `<p class="tv-empty">${esc(t('Know of a recomp the launcher should have? Press Request a Recomp to ask for it.'))}</p>`}</div>`)}
      ${hints([['A', t('Open')], ['X', t('Options')], ['LB+RB', t('Sections')]])}`;
  }
  // The project's link typed with the controller (GitHub, GitLab, SourceForge, or a Forgejo or
  // Gitea server). The desktop view also takes a note.
  async function tvRequest() {
    sfx('select');
    const typed = await window.tvType({ title: t('Request a Recomp'), hint: 'https://...', max: 300, keys: ':/.-_' });
    if (!typed) return;
    const url = window.reqUrl(typed);
    const known = window.listedFor(url);
    if (known) { toast(tf('{name} is already in the launcher. Here it is.', { name: known.name })); return go('game', known.id); }
    try {
      await invoke('recomp_request', { url, note: null });
      toast(t('Request sent. Thanks! It\'ll be looked at soon.'));
    } catch (e) { fail(e); }
  }

  // Hide the Site's Name, with the desktop's three choices (HIDE_NAME in app.js): A or right goes to the next.
  function hideNameItem() {
    const now = HIDE_NAME.find(([k]) => k === S.settings.hide_name) || HIDE_NAME[0];
    const choices = HIDE_NAME.map(([k, n]) => `<span class="${k === now[0] ? 'on' : ''}">${esc(t(n))}</span>`).join('');
    return `<button type="button" class="tv-item" data-f data-key="s:hidename" data-tvact="hidename" data-seg="1" data-val="${esc(t(now[1]))}"><span class="k">${esc(t('Hide the Site\'s Name'))}<small>${esc(t(HIDE_NAME_NOTE))}</small></span><span class="tv-seg">${choices}</span></button>`;
  }
  // This PC's Name, as Settings > Account has it on the desktop, typed with the controller. Empty:
  // the computer's own name.
  async function tvDevName() {
    sfx('open');
    const typed = await window.tvType({ title: t('This PC\'s Name'), hint: t('Computer name'), max: 40, keys: "-'", start: (S.settings.ui || {}).device_name || '', ok: t('Save') });
    if (typed == null) return;
    const name = typed.trim();
    try {
      await saveUi({ device_name: name });
      toast(name ? t('Saved. New saves from this PC carry that name.') : t('Back to the computer\'s own name.'));
    } catch (e) { fail(e); }
    TV.focusKey = 's:devname';
    draw(true);
  }
  // Settings in groups, with the focused one shown large on the right (what it does, and its value).
  function pageSettings() {
    // A phone or tablet: no desktop view to leave for, and none of the PC-only settings.
    const droid = S.os === 'android' || S.os === 'ios';
    // An iPhone or iPad: its saves aren't copied yet, and there are no folders to show.
    const apple = S.os === 'ios';
    const sw = (k, label, sub, on = !!S.settings[k]) => `<button type="button" class="tv-item" data-f data-key="s:${k}" data-toggle="${k}" data-sw="${on ? 1 : 0}"><span class="k">${esc(label)}<small>${esc(sub)}</small></span><span class="switch" aria-checked="${on}"></span></button>`;
    const head = (n) => `<h3 class="tv-lh">${esc(n)}</h3>`;
    return `${backdrop(null)}${bar()}
      ${region(`${pageHead(t('Settings'), droid ? '' : t('Folders, updates and the rest are in the desktop view.'))}
        <div class="tv-setwrap"><div class="tv-list tv-setlist">
          ${head(t('Account'))}
          ${S.account && S.account.signedIn
            ? `<button type="button" class="tv-item" data-f data-key="s:account" data-tvact="account" data-val="${esc(S.account.user.username)}"><span class="k">${esc(tf('Signed in as {name}', { name: S.account.user.username }))}<small>${esc(apple ? t('Your saved games and reviews follow you.') : t('Cloud saves keep each game\'s saves on your account'))}</small></span><span class="tv-pill on">${esc(t('Account'))}</span></button>`
            : `<button type="button" class="tv-item" data-f data-key="s:account" data-tvact="account"><span class="k">${esc(t('Sign in'))}<small>${esc(apple ? t('Keep your saved games with your account, and write reviews.') : t('Back your saves up to a RecompStore account, and play on with them on any PC'))}</small></span><span class="tv-pill on">${esc(t('Sign in'))}</span></button>`}
          ${droid ? '' : (() => { const name = (S.settings.ui || {}).device_name || '', now = name || t('Computer name'); return `<button type="button" class="tv-item" data-f data-key="s:devname" data-tvact="devname" data-val="${esc(now)}"><span class="k">${esc(t('This PC\'s Name'))}<small>${esc(t('Shown next to the saves this PC makes, so you can tell your PCs apart. Leave it empty to use the computer\'s own name. Saves already made keep the name they had.'))}</small></span><span class="tv-pill on">${esc(t('Change'))}</span></button>`; })()}
          ${head(t('Display'))}
          ${droid ? '' : (() => {
            const m = window.monitorPicked(S.monitors, S.settings.tv_monitor);
            const now = m ? window.monitorName(m) : t('Main Display');
            return `<button type="button" class="tv-item" data-f data-key="s:monitor" data-tvact="monitor" data-val="${esc(now)}"><span class="k">${esc(t('Monitor'))}<small>${esc(now)}</small></span><span class="tv-pill on">${esc(t('Change'))}</span></button>`;
          })()}
          <button type="button" class="tv-item" data-f data-key="s:custom" data-tvact="custom"><span class="k">${esc(t('Customization'))}<small>${esc(t('How Big Picture mode looks'))}</small></span>${svg('chevR', 30)}</button>
          ${droid ? '' : `<button type="button" class="tv-item" data-f data-key="s:plugins" data-tvact="plugins"><span class="k"><span>${esc(t('Plugins'))}${window.plugUpdateCount && plugUpdateCount() ? window.plugDot() : ''}</span><small>${esc(t('Plugins add to the launcher. Turn on only the ones you want.'))}</small></span>${svg('chevR', 30)}</button>`}
          ${droid && window.secondHere && window.secondHere() ? (() => { const v = (S.settings.ui || {}).second_screen === 'off' ? 'Off' : 'On'; return `<button type="button" class="tv-item" data-f data-key="s:second" data-tvact="second" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Second Screen'))}<small>${esc(t('The smaller screen shows your player card and your games. Tap a game there to open it here.'))}</small></span><span class="tv-seg">${[N_('On'), N_('Off')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })() : ''}
          <button type="button" class="tv-item" data-f data-key="s:lang" data-tvact="lang" data-val="${esc(langName())}"><span class="k">${esc(t('Language'))}<small>${esc(langName())}</small></span><span class="tv-pill on">${esc(t('Change'))}</span></button>
          ${clockRow()}
          ${S.noSound ? '' : sw('sounds', t('Sounds'), t('The start-up sound and a soft click as you move around'), S.settings.sounds !== false)}
          ${sw('pad_stick', t('Move with the left stick'), t('Turn it off if your stick drifts. The d-pad still works.'), S.settings.pad_stick !== false)}
          ${droid ? '' : sw('pad_desktop', t('Controller as a Mouse'), t('On: the desktop view ignores your controller\'s buttons, so a mouse mapping doesn\'t press things twice. Big Picture mode always uses the controller.'), S.settings.pad_desktop === false)}
          ${droid ? '' : `${head(t('Starting up'))}
          ${sw('start_in_tv', t('Start in Big Picture mode'), t('Open full screen, ready for a controller'))}
          ${S.canStartAtLogin ? sw('start_at_login', t('Start with your PC'), startAtLoginNote()) : ''}
          ${head(t('When you close the window'))}
          ${sw('close_to_tray', t('Close to tray'), t('Keep RecompLauncher running when you close the window. Turn off to exit on close. Quit always exits.'))}`}
          ${head(t('Games and updates'))}
          ${sw('notify', t('Notifications'), t('RecompLauncher updates, developers you follow, games you saved'))}
          ${S.settings.notify ? sw('notify_owned', t('New Recomps for Your Games'), t('When a new recomp comes out for a game you own')) : ''}
          ${apple ? iosRows() : ''}
          ${apple && window.iosGames.hands() ? '' : sw('auto_update_all', t('Update All Games Automatically'), t('Every installed game takes a new release as soon as the launcher finds one'))}
          ${apple ? '' : `${sw('mods_auto_all', t('Update Every Game\'s Mods Automatically'), t('New mod versions install on their own while the game is closed. A game\'s Mods tab can keep its mods waiting.'))}
          ${sw('backup_before_update', t('Back up saves before updates'), t('The newest five copies of each game\'s saves'))}
          ${sw('auto_install', t('Auto-Install'), t('Open a game\'s Easy Setup as soon as it finishes downloading'), S.settings.auto_install !== false)}`}
          ${sw('hide_ai', t('Hide AI-assisted recomps'), t('They won\'t show in the Catalog'))}
          ${droid ? '' : sw('discord', t('Discord status'), t('Show the game you\'re playing on your Discord profile'), S.settings.discord !== false)}
          ${(() => { const on = window.reviewAskOn ? window.reviewAskOn() : true; return `<button type="button" class="tv-item" data-f data-key="s:reviewask" data-tvact="reviewask"><span class="k">${esc(t('Ask After Playing'))}<small>${esc(t('After you play a game for a while, the launcher asks how it ran. Never again for a game you\'ve reviewed.'))}</small></span><span class="switch" aria-checked="${on}"></span></button>`; })()}
          ${S.steam ? sw('steam_sync', t('Keep Steam in Sync'), t('Installed games go in your Steam library, in a RecompLauncher collection, and leave it when you uninstall them')) : ''}
          ${S.steam && S.settings.steam_sync ? `<button type="button" class="tv-item" data-f data-key="s:steamsync" data-tvact="steamsync"><span class="k">${esc(t('Sync Now'))}<small>${esc(t('Steam takes changes while it\'s closed. This restarts it to put them in now.'))}</small></span><span class="tv-pill on">${esc(t('Sync Now'))}</span></button>` : ''}
          ${S.steam ? `<button type="button" class="tv-item" data-f data-key="s:steamremove" data-tvact="steamremove"><span class="k">${esc(t('Remove from Steam'))}<small>${esc(S.settings.steam_sync ? t('Takes out the games RecompLauncher put in Steam. Keep Steam in Sync turns off too.') : t('Takes out the games RecompLauncher put in Steam. Games you added yourself stay.'))}</small></span><span class="tv-pill">${esc(t('Remove All'))}</span></button>` : ''}
          ${apple ? '' : `<button type="button" class="tv-item" data-f data-key="s:storage" data-tvact="storage"><span class="k">${esc(t('Storage'))}<small>${esc(t('How much room each game takes, and uninstalling'))}</small></span>${svg('chevR', 30)}</button>
          <button type="button" class="tv-item" data-f data-key="s:saves" data-tvact="saves"><span class="k">${esc(t('Saves'))}<small>${esc(t('Every game\'s save copies, to restore an older one'))}</small></span>${svg('chevR', 30)}</button>`}
          ${S.os !== 'windows' ? '' : (() => { const dir = S.pictures || S.settings.screenshots_dir || ''; return `<button type="button" class="tv-item" data-f data-key="s:shotsdir" data-tvact="shotsdir" data-val="${esc(dir)}"><span class="k">${esc(t('Screenshots Folder'))}<small>${esc(dir)}</small></span><span class="tv-pill on">${esc(t('Change'))}</span></button>`; })()}
          ${head(t('Networking'))}
          ${hideNameItem()}
          ${head(t('Controller'))}
          ${(() => { const g = (S.settings.ui || {}).tv_glyphs; const v = g === 'ps' ? 'PlayStation' : g === 'xbox' ? 'Xbox' : g === 'nintendo' ? 'Nintendo' : g === 'steam' ? 'Steam' : 'Automatic'; return `<button type="button" class="tv-item" data-f data-key="s:glyphs" data-tvact="glyphs" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Button Icons'))}<small>${esc(t('Which controller\'s buttons are shown. Automatic follows the one you use.'))}</small></span><span class="tv-seg">${[N_('Automatic'), 'Xbox', 'PlayStation', 'Nintendo', 'Steam'].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          <button type="button" class="tv-item" data-f data-key="s:buttons"><span class="k">${esc(t('Buttons'))}<small>${esc(t('What each button does'))}</small></span></button>
          ${droid ? `<button type="button" class="tv-item" data-f data-key="s:padtest" data-tvact="padtest"><span class="k">${esc(t('Controller Test'))}<small>${esc(t('The last buttons you pressed, and any press that came in twice'))}</small></span>${svg('chevR', 30)}</button>` : ''}
          ${droid && !touchHere() ? '' : `${head(t('Big Picture mode'))}
          ${droid ? `<button type="button" class="tv-item" data-f data-key="s:bpstyle" data-tvact="bpstyle" data-val="${esc(t('Full'))}"><span class="k">${esc(t('Big Picture style'))}<small>${esc(t('Phone is made for this screen. Full is the big-screen one tablets and PCs have.'))}</small></span><span class="tv-pill on">${esc(t('Full'))}</span></button>` : ''}
          <button type="button" class="tv-item" data-f data-key="s:leave" data-tvact="leave"><span class="k">${esc(t('Leave Big Picture mode'))}<small>${esc(droid ? t('The phone layout, for playing with your fingers') : t('Back to the desktop view, for mouse and keyboard'))}</small></span><span class="tv-pill on">${esc(t('Leave'))}</span></button>`}
          ${sponsAccountOff() ? '' : `${head(t('Sponsored'))}
          <button type="button" class="tv-item" data-f data-key="s:sponsored" data-tvact="sponsored"><span class="k">${esc(t('Show sponsored content'))}<small>${esc(t('The sponsored spot on Home, and a card on some game pages with the price of the original game at a partner store. Using them supports the launcher.'))}</small></span><span class="switch" aria-checked="${!(S.settings.ui || {}).hide_buy}"></span></button>`}
          ${head(t('About'))}
          <button type="button" class="tv-item tv-star" data-f data-key="s:star" data-tvact="star"><span class="tv-star-ic">${svg('github', 24)}</span><span class="k">${esc(t('Star on GitHub'))}<small>${esc(t('A star on GitHub helps more players find RecompLauncher.'))}</small></span>${svg('chevR', 30)}</button>
          <button type="button" class="tv-item" data-f data-key="s:support" data-tvact="support">${HEART}<span class="k">${esc(t('Support RecompLauncher'))}<small>${esc(t('Help keep it running and growing'))}</small></span>${svg('chevR', 30)}</button>
          <button type="button" class="tv-item" data-f data-key="s:about" data-tvact="about"><span class="k">${esc(t('About RecompLauncher'))}<small>${esc(t('Who makes it, and where to find the Discord'))}</small></span>${svg('chevR', 30)}</button>
        </div><aside class="tv-setpanel" id="tv-setpanel" aria-live="polite"></aside></div>`, 'top')}
      ${hints([['A', t('Change')], ['dpad', t('Pick')], ['B', t('Back')], ['LB+RB', t('Sections')]])}`;
  }

  // Customization: how Big Picture mode looks, on a page of its own (Settings had grown long with it).
  // Each row works as it did in Settings; B goes back there.
  function pageCustom() {
    const droid = S.os === 'android' || S.os === 'ios';
    const size = { small: 'Smaller', medium: 'Medium', large: 'Larger' }[S.settings.tv_size] || 'Auto';
    const head = (n) => `<h3 class="tv-lh">${esc(n)}</h3>`;
    return `${backdrop(null)}${bar()}
      ${region(`${pageHead(t('Customization'), t('How Big Picture mode looks'))}
        <div class="tv-setwrap"><div class="tv-list tv-setlist">
          ${head(t('Look'))}
          <button type="button" class="tv-item" data-f data-key="s:size" data-tvact="size" data-seg="1" data-val="${esc(t(size))}"><span class="k">${esc(t('Size'))}<small>${esc(t('How big everything is in Big Picture mode'))}</small></span><span class="tv-seg">${[N_('Auto'), N_('Smaller'), N_('Medium'), N_('Larger')].map((n) => `<span class="${n === size ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>
          ${(() => { const ui = S.settings.ui || {}; const v = ui.theme === 'light' ? 'Light' : ui.oled ? 'OLED' : 'Dark'; return `<button type="button" class="tv-item" data-f data-key="s:theme" data-tvact="theme" data-seg="1" data-val="${esc(v === 'Light' ? tc('Light|theme') : t(v))}"><span class="k">${esc(t('Theme'))}<small>${esc(t('Dark, black for OLED screens, or light.'))}</small></span><span class="tv-seg">${[N_('Dark'), N_('OLED'), N_('Light|theme')].map((n) => `<span class="${n.split('|')[0] === v ? 'on' : ''}">${esc(tc(n))}</span>`).join('')}</span></button>`; })()}
          ${(() => { const v = { teal: 'Teal', purple: 'Purple', orange: 'Orange', pink: 'Pink' }[(S.settings.ui || {}).tv_accent] || 'Game Art'; return `<button type="button" class="tv-item" data-f data-key="s:accent" data-tvact="accent" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Accent Color'))}<small>${esc(t('The color of buttons and highlights. Game Art takes it from the game you\'re on.'))}</small></span><span class="tv-seg">${[N_('Game Art'), N_('Teal'), N_('Purple'), N_('Orange'), N_('Pink')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          ${(() => { const v = ownBg() ? 'Your Picture|backdrop' : { grid: 'Grid', drift: 'Drift', art: 'Game Art' }[bgMode()] || 'Aurora'; return `<button type="button" class="tv-item" data-f data-key="s:bg" data-tvact="bgmode" data-seg="1" data-val="${esc(tc(v))}"><span class="k">${esc(t('Backdrop'))}<small>${esc(droid ? t('Behind Home and the Library: a moving backdrop in the launcher\'s colors, or the art of the game you\'re on') : t('Behind Home and the Library: a moving backdrop in the launcher\'s colors, the art of the game you\'re on, or a picture of your own'))}</small></span><span class="tv-seg">${[N_('Aurora'), N_('Grid'), N_('Drift'), N_('Game Art')].concat(droid ? [] : [N_('Your Picture|backdrop')]).map((n) => `<span class="${n === v ? 'on' : ''}">${esc(tc(n))}</span>`).join('')}</span></button>`; })()}
          ${ownBg() ? `<button type="button" class="tv-item" data-f data-key="s:bgpic" data-tvact="bgpic" data-val="${esc(t('Change'))}"><span class="k">${esc(tc('Your Picture|backdrop'))}<small>${esc((S.settings.ui || {}).tv_bg_name || '')}</small></span><span class="tv-pill on">${esc(t('Change'))}</span></button>` : ''}
          ${(() => { const m = ['5', '10', '30'].includes((S.settings.ui || {}).tv_saver) ? S.settings.ui.tv_saver : ''; const name = (v) => (v ? tf('{n} min', { n: Number(v) }) : t('Off')); return `<button type="button" class="tv-item" data-f data-key="s:saver" data-tvact="saver" data-seg="1" data-val="${esc(name(m))}"><span class="k">${esc(t('Screensaver'))}<small>${esc(t('Your games\' art in 4K when nothing\'s been pressed for a while'))}</small></span><span class="tv-seg">${['', '5', '10', '30'].map((v) => `<span class="${v === m ? 'on' : ''}">${esc(name(v))}</span>`).join('')}</span></button>`; })()}
          ${head(t('Home'))}
          ${(() => { const v = homePinned() ? 'Pinned Games' : 'Continue Playing'; return `<button type="button" class="tv-item" data-f data-key="s:home" data-tvact="homeview" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Home Shows'))}<small>${esc(t('Pin games with X on any game. On Home, press X on a pinned game and pick Move to change its place.'))}</small></span><span class="tv-seg">${[N_('Continue Playing'), N_('Pinned Games')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          ${(() => { const v = (S.settings.ui || {}).tv_dock === 'wide' ? 'Wide' : 'Covers'; return `<button type="button" class="tv-item" data-f data-key="s:dock" data-tvact="dockview" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Home Row'))}<small>${esc(t('Your games on Home as covers, or as wide pictures'))}</small></span><span class="tv-seg">${[N_('Covers'), N_('Wide')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          <button type="button" class="tv-item" data-f data-key="s:homerows" data-tvact="homerows"><span class="k">${esc(t('Home Rows'))}<small>${esc(t('Pick which rows Home shows, and their order'))}</small></span><span class="tv-pill on">${esc(t('Change'))}</span></button>
          ${head(t('Library'))}
          ${(() => { const v = { flow: 'Cover Flow', wide: 'Wide', list: 'List' }[(S.settings.ui || {}).tv_view] || 'Covers'; return `<button type="button" class="tv-item" data-f data-key="s:view" data-tvact="libview" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Library View'))}<small>${esc(t('How your games are laid out in the Library'))}</small></span><span class="tv-seg">${[N_('Covers'), N_('Wide'), N_('List'), N_('Cover Flow')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          ${(() => { const v = { small: 'Smaller', large: 'Larger' }[(S.settings.ui || {}).tv_covers] || 'Medium'; return `<button type="button" class="tv-item" data-f data-key="s:covers" data-tvact="covsize" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Cover Size'))}<small>${esc(t('How big the covers are in the Library grid'))}</small></span><span class="tv-seg">${[N_('Smaller'), N_('Medium'), N_('Larger')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          ${(() => { const v = (S.settings.ui || {}).hide_names ? 'On' : 'Off'; return `<button type="button" class="tv-item" data-f data-key="s:bare" data-tvact="bare" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Covers Only'))}<small>${esc(t('Hide the names under game covers in the Library and on Home.'))}</small></span><span class="tv-seg">${[N_('Off'), N_('On')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          ${(() => { const v = (S.settings.ui || {}).hide_tile_consoles ? 'Off' : 'On'; return `<button type="button" class="tv-item" data-f data-key="s:cons" data-tvact="tilecons" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Consoles Under Names'))}<small>${esc(t('A line under each game\'s name with its console. Move to a game for every edition, version or game in a pack. Off while Console Labels on Covers is on.'))}</small></span><span class="tv-seg">${[N_('Off'), N_('On')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          ${(() => { const v = (S.settings.ui || {}).tv_case === 'blue' ? 'Blue' : 'Black'; return `<button type="button" class="tv-item" data-f data-key="s:case" data-tvact="casecolor" data-seg="1" data-val="${esc(t(v))}"><span class="k">${esc(t('Case Color'))}<small>${esc(t('The color of the game cases in Cover Flow'))}</small></span><span class="tv-seg">${[N_('Black'), N_('Blue')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(t(n))}</span>`).join('')}</span></button>`; })()}
          ${(S.settings.ui || {}).tv_view === 'flow' ? (() => { const v = { flat: 'Flat|layout', arc: 'Arc|layout' }[flowLayKey()] || 'Open|layout'; return `<button type="button" class="tv-item" data-f data-key="s:flowlay" data-tvact="flowlay" data-seg="1" data-val="${esc(tc(v))}"><span class="k">${esc(t('Cover Flow Layout'))}<small>${esc(t('How the games either side of the one in front are laid out'))}</small></span><span class="tv-seg">${[N_('Open|layout'), N_('Flat|layout'), N_('Arc|layout')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(tc(n))}</span>`).join('')}</span></button>`; })() : ''}
          ${(S.settings.ui || {}).tv_view === 'flow' ? (() => { const v = { snap: 'Snap|motion', ease: 'Ease|motion' }[flowMotion()] || 'Spring|motion'; return `<button type="button" class="tv-item" data-f data-key="s:flowmot" data-tvact="flowmot" data-seg="1" data-val="${esc(tc(v))}"><span class="k">${esc(t('Cover Flow Motion'))}<small>${esc(t('How the row moves when you go to another game'))}</small></span><span class="tv-seg">${[N_('Spring|motion'), N_('Snap|motion'), N_('Ease|motion')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(tc(n))}</span>`).join('')}</span></button>`; })() : ''}
          ${(S.settings.ui || {}).tv_view === 'flow' ? (() => { const v = flowDet() ? 'Pill|details' : 'Icons|details'; return `<button type="button" class="tv-item" data-f data-key="s:flowdet" data-tvact="flowdet" data-seg="1" data-val="${esc(tc(v))}"><span class="k">${esc(t('Cover Flow Details'))}<small>${esc(t('How your play time, achievements and size show under the game in front'))}</small></span><span class="tv-seg">${[N_('Icons|details'), N_('Pill|details')].map((n) => `<span class="${n === v ? 'on' : ''}">${esc(tc(n))}</span>`).join('')}</span></button>`; })() : ''}
        </div><aside class="tv-setpanel" id="tv-setpanel" aria-live="polite"></aside></div>`, 'top')}
      ${hints([['A', t('Change')], ['dpad', t('Pick')], ['B', t('Back')], ['LB+RB', t('Sections')]])}`;
  }

  // Storage: every installed game by the room it takes, biggest first. A on one to uninstall it.
  function pageStorage() {
    if (!TV.sizes) { TV.sizes = 'loading'; invoke('game_sizes').then((r) => { TV.sizes = r || { sizes: {}, drives: [] }; if (TV.on && TV.view === 'storage') draw(true); }).catch(() => { TV.sizes = { sizes: {}, drives: [] }; if (TV.on && TV.view === 'storage') draw(true); }); }
    const z = TV.sizes === 'loading' ? null : TV.sizes;
    const list = installed().map((x) => ({ a: x.a, g: x.g, size: z ? z.sizes[x.g.id] : null })).sort((p, q) => (q.size || 0) - (p.size || 0) || p.a.name.localeCompare(q.a.name));
    const max = Math.max(1, ...list.map((x) => x.size || 0)), total = list.reduce((n, x) => n + (x.size || 0), 0);
    const drives = z ? z.drives.map((d) => tf('{drive} has {free} free', { drive: d.drive, free: fmtB(d.free) })).join(' · ') : '';
    const items = list.map((x) => `<button type="button" class="tv-item tv-stor" data-f data-key="st:${esc(x.g.id)}" data-tvact="stor" data-id="${esc(x.g.id)}">${x.a.cover ? `<img src="${esc(media(thumbOf(x.a.cover, 400)))}" alt="" ${origAttr(x.a.cover)}>` : '<span class="ph"></span>'}<span class="k">${esc(x.a.name)}<small>${esc(x.g.path)}</small></span><span class="tv-stor-r"><b>${x.size == null ? esc(z ? '—' : t('Loading…')) : esc(fmtB(x.size))}</b><i><em style="width:${x.size ? Math.max(2, Math.round((x.size / max) * 100)) : 0}%"></em></i></span></button>`).join('');
    return `${backdrop(null)}${gameBar()}
      ${region(`${pageHead(t('Storage'), z ? [tf('Your games take {size}', { size: fmtB(total) || '0 KB' }), drives].filter(Boolean).join(' · ') : t('Loading…'))}
        <div class="tv-list">${items || `<p class="tv-empty">${esc(t('Nothing installed yet.'))}</p>`}</div>`)}
      ${hints([['A', t('Options')], ['B', t('Back')]])}`;
  }

  // Saves: every game with save copies, newest first.
  async function readSavesAll() {
    try { TV.savesAll = (await invoke('saves_overview')) || { games: [] }; } catch (e) { TV.savesAll = { error: String(e && e.message ? e.message : e), games: [] }; }
    if (TV.on && TV.view === 'saves') draw(true);
  }
  function pageSavesAll() {
    if (!TV.savesAll) { TV.savesAll = 'loading'; readSavesAll(); }
    const o = TV.savesAll === 'loading' ? null : TV.savesAll;
    const games = o ? (o.games || []).map((x) => ({ ...x, g: S.library[x.id] || {}, a: byId(x.id) })).filter((x) => x.g.name || x.a) : [];
    const withSaves = games.filter((x) => x.copies).sort((p, q) => ((q.newest || {}).when || 0) - ((p.newest || {}).when || 0));
    const none = games.length - withSaves.length;
    const items = withSaves.map((x) => { const a = x.a || { id: x.id, name: x.g.name }; return `<button type="button" class="tv-item tv-stor" data-f data-key="sv:${esc(x.id)}" data-tvact="gsaves" data-id="${esc(x.id)}">${a.cover ? `<img src="${esc(media(thumbOf(a.cover, 400)))}" alt="">` : '<span class="ph"></span>'}<span class="k">${esc(a.name)}<small>${esc(tf('Last saved {when}', { when: ago(x.newest.when) }))}${x.cloudOn === true ? ' · ' + esc(t('In the cloud')) : ''}</small></span><span class="tv-stor-r"><b>${esc(tn(x.copies, '1 copy', '{n} copies'))}</b><small>${esc(fmtB(x.size))}</small></span></button>`; }).join('');
    return `${backdrop(null)}${gameBar()}
      ${region(`${pageHead(t('Saves'), t('After every session the launcher keeps a copy of each game\'s saves. Pick a game to restore an older one.'))}
        ${o && o.error ? `<p class="tv-empty">${esc(t(o.error))}</p>` : ''}
        <div class="tv-list">${!o ? `<p class="tv-empty">${esc(t('Loading…'))}</p>` : items || `<p class="tv-empty">${esc(t('Install a game and play it once. Its saves are copied here after every session.'))}</p>`}</div>
        ${none ? `<p class="tv-note">${esc(tn(none, '1 more game has no saves yet. Play it once and its saves show up here.', '{n} more games have no saves yet. Play them once and their saves show up here.'))}</p>` : ''}`)}
      ${hints([['A', t('Open')], ['B', t('Back')]])}`;
  }

  // One game's saves, in the desktop tab's order: where they stand (A does the one thing to do about
  // it), every save in one list (A restores one), the settings, and where it saves. Back Up Now only
  // without cloud saves: with them, Sync Now copies the save before it goes up.
  async function loadGameSaves(id) {
    try { TV.saves[id] = await invoke('saves_info', { id }); } catch (e) { TV.saves[id] = { error: String(e && e.message ? e.message : e) }; }
    // The page asked the cloud just now: the status above the game's buttons says the same.
    if (!TV.saves[id].error) S.saveNext[saveIdOf(id)] = TV.saves[id].incoming || null;
    // Whatever just changed the page changed its status too.
    loadSaveStatus(saveIdOf(id));
    if (TV.on && TV.view === 'gsaves' && TV.arg === id) draw(true);
  }
  // The saves on screen, read again (refresh.js): a game's asks the cloud, the overview is this PC's.
  window.tvSavesAgain = () => { if (TV.on && TV.view === 'gsaves') loadGameSaves(TV.arg); };
  window.tvSavesAllAgain = () => (TV.on && TV.view === 'saves' ? readSavesAll() : null);
  // The desktop's next steps as this page's actions. Reporting a problem stays in the desktop view.
  const TV_STEP = { 'acc-signin': 'account', 'saves-cloud': 'gs-cloud', 'saves-sync': 'gs-sync', 'saves-place': 'gs-place' };
  // The status, as the item that leads the page.
  function savesStatusItem(id, sv) {
    const b = window.saveBadgeFor(id);
    if (!b) return '';
    const sid = saveIdOf(id);
    const st = S.saveStat[sid] || {};
    const phase = S.savePhase[sid], running = S.running.has(parentId(sid));
    // A newer save from another PC that Play brings in: A syncs it now, as on the desktop.
    const next = incomingSave(S.saveNext[sid], st, phase, running);
    const picked = (sv.spots || []).some((p) => p.from === 'player');
    const step = next ? INCOMING_STEP : saveNextStep(st, phase, running, picked);
    const act = step && !sv.busy && TV_STEP[step.act];
    // Reporting stays in the desktop view, and the account page needs a browser: said instead.
    const desk = !step ? '' : step.act === 'report' ? ` ${t('Report problems from the desktop view')}.` : step.act === 'url' ? ` ${t('Free up space on your account page at recomplauncher.com.')}` : '';
    const tvact = act ? ` data-tvact="${act}" data-id="${esc(id)}"` : '';
    const pill = act ? `<span class="tv-pill on">${esc(t(step.label))}</span>` : '';
    const note = b.note ? ` <i>· ${esc(b.note)}</i>` : '';
    return `<button type="button" class="tv-item tv-svs sb-${b.tone}" data-f data-key="gs:status"${tvact} role="status">${window.saveBadgeIcon(b.mark, 34)}<span class="k"><b>${esc(b.label)}${note}</b><small>${esc(statusCardText(st, b, picked) + desk)}</small></span>${pill}</button>`;
  }
  // Nobody has said where it saves: red, as on the desktop, and A picks the folder.
  function savesUnknownItem(id) {
    return `<button type="button" class="tv-item tv-svs sb-bad" data-f data-key="gs:pick" data-tvact="gs-place" data-id="${esc(id)}">${window.saveBadgeIcon('alert', 34)}<span class="k"><b>${esc(t(SAVES_UNKNOWN))}</b><small>${esc(t(SAVES_UNKNOWN_HELP))}</small></span><span class="tv-pill on">${esc(t(SAVES_PICK))}</span></button>`;
  }
  function savesHistoryItem(id, r, sv) {
    const marks = historyMarks(r, sv).map((m) => `<span class="tv-svm tv-svm-${m.k}">${esc(m.label)}</span>`).join('');
    const which = r.name ? `data-name="${esc(r.name)}"` : `data-v="${esc(r.v)}"`;
    // A cloud save that can be deleted carries its version, for the sheet's Delete.
    const del = r.deletable ? ` data-cv="${esc(r.v)}"` : '';
    // The save in the game now and the one Play brings in have nothing to restore: the status
    // above gets the newer one now.
    const act = r.current || r.incoming ? '' : ` data-tvact="gs-restore" data-id="${esc(id)}" ${which}${del}`;
    // The save in the game now is lit, and says so where the others say Restore.
    const cur = `<span class="tv-svh-cur">${CURRENT_ICON}${esc(t('In the game now'))}</span>`;
    const next = `<span class="tv-svh-next">${NEXT_ICON}${esc(t(SYNCS_ON_PLAY))}</span>`;
    const side = r.current ? cur : r.incoming ? next : `<span class="tv-pill">${esc(t('Restore'))}</span>`;
    return `<button type="button" class="tv-item${r.current ? ' tv-svh-current' : ''}" data-f data-key="gc:${esc(r.name || r.v)}"${act}><span class="k">${esc(whenText(r.when))}<span class="tv-svh-marks">${marks}</span><small>${esc(historyDetails(r))}</small></span>${side}</button>`;
  }
  // A save folder. A opens it, or, when the player may change it (Easy Setup skipped), asks
  // whether to open it or pick another, as the desktop's Open and Change.
  function savesSpotItem(id, p, i, sv) {
    const from = esc(t(spotFrom(p, sv)));
    const said = spotSet(p) ? `<span class="tv-svp-set${p.from === 'catalog' ? ' ours' : ''}">${SET_ICON}${from}</span>` : from;
    const act = sv.override ? 'gs-spot' : 'gs-open';
    return `<button type="button" class="tv-item" data-f data-key="gs:spot:${i}" data-tvact="${act}" data-id="${esc(id)}"${p.exists ? ' data-exists="1"' : ''}>${svg('folder')}<span class="k tv-path">${esc(p.path)}<small>${said}${p.exists ? '' : ' · ' + esc(t('Not there yet'))}</small></span></button>`;
  }
  // The folder its developer or RecompLauncher names, while the player's own is used: A goes back to it.
  function savesNamedItem(id, o) {
    const text = NAMED_UNUSED[o.by] || NAMED_UNUSED.developer;
    return `<button type="button" class="tv-item tv-svp-unused" data-f data-key="gs:named" data-tvact="gs-named" data-id="${esc(id)}">${svg('folder')}<span class="k tv-path">${esc(o.path)}<small>${esc(t(text))}</small></span><span class="tv-pill">${esc(t(USE_NAMED))}</span></button>`;
  }
  function pageGameSaves(id) {
    const a = libAppOf(id), g = S.library[id] || {};
    const s0 = TV.saves[id];
    if (s0 === undefined) { TV.saves[id] = 'loading'; loadGameSaves(id); }
    const sv = s0 && s0 !== 'loading' ? s0 : null;
    let body = `<p class="tv-empty">${esc(t('Loading…'))}</p>`;
    let unknown = false;
    if (sv && sv.error) body = `<p class="tv-empty">${esc(t(sv.error))}</p>`;
    else if (sv) {
      // Nobody has said where it saves: picking the folder is the one thing to do (first, so it has the
      // focus), and backing up or syncing waits for it, as on the desktop.
      unknown = window.savesUnknown(sv);
      const on = sv.cloudOn === true;
      const shareTitle = saveShareTitle(id);
      const rows = saveHistory(sv);
      const shown = historyShown(id, rows);
      const more = rows.length - shown.length;
      const toggle = historyToggle(id, rows, more);
      const empty = unknown ? t('No backups yet.') : g.last_played ? t('No saves found yet. If it saves somewhere unusual, its developer can say where in recomplauncher.json.') : t('Play it once and its saves are copied here after.');
      body = `<div class="tv-list">
        ${unknown ? savesUnknownItem(id) : savesStatusItem(id, sv)}
        ${unknown || (sv.signedIn && on) ? '' : `<button type="button" class="tv-item" data-f data-key="gs:now" data-tvact="gs-backup" data-id="${esc(id)}"${S.running.has(id) ? ' disabled' : ''}>${svg('upload')}<span class="k">${esc(t('Back up now'))}<small>${esc(t('A copy of its saves as they are right now'))}</small></span></button>`}
        <h3 class="tv-lh">${esc(t('Save History'))}</h3>
        ${on && sv.offline ? `<p class="tv-note">${esc(t('The cloud can\'t be reached right now, so only the copies on this PC are listed.'))}</p>` : ''}
        ${rows.length ? shown.map((r) => savesHistoryItem(id, r, sv)).join('') : `<p class="tv-note">${esc(empty)}</p>`}
        ${toggle ? `<button type="button" class="tv-item" data-f data-key="gs:more" data-tvact="${toggle.more ? 'gs-more' : 'gs-less'}" data-id="${esc(id)}">${svg('history')}<span class="k">${esc(toggle.label)}</span></button>` : ''}
        ${shareTitle ? `<h3 class="tv-lh">${esc(t('Settings'))}</h3>` : ''}
        ${shareTitle ? `<button type="button" class="tv-item" data-f data-key="gs:share" data-tvact="gs-share" data-id="${esc(id)}" role="switch" aria-checked="${saveShareOn(shareTitle)}"><span class="k">${esc(t(SHARE_SAVES))}<small>${esc(t(SHARE_SAVES_HELP))}</small></span><span class="switch" aria-hidden="true" aria-checked="${saveShareOn(shareTitle)}"></span></button>` : ''}
        ${unknown ? '' : `<h3 class="tv-lh">${esc(t('Where it saves'))}</h3>`}
        ${(sv.spots || []).map((p, i) => savesSpotItem(id, p, i, sv)).join('')}
        ${overrideOn(sv) ? savesNamedItem(id, sv.override) : ''}
      </div>`;
    }
    return `${backdrop(a, 'game')}${gameBar()}
      ${region(`${pageHead(tf('Saves for {game}', { game: a.name }), unknown ? t(SAVES_UNKNOWN) : t('After every session the launcher keeps a copy. Restore an older one with A.'))}${body}`)}
      ${hints([['A', t('Select')], ['B', t('Back')]])}`;
  }

  // The language picked in Settings, or the computer's when it's left to follow it.
  const langName = () => {
    const l = (S.settings.ui || {}).lang, name = (c) => (LANGS.find((x) => x[0] === c) || [c, c])[1];
    return !l || l === 'auto' ? tf('Same as your computer ({lang})', { lang: name(systemLang()) }) : name(l);
  };
  // The clock: the language's own, or 12- or 24-hour, each shown as 3:30 in the afternoon.
  function clockRow() {
    const saved = (S.settings.ui || {}).clock;
    const cur = saved === '12' || saved === '24' ? saved : '';
    const choices = [['', t('Auto')], ['12', clockSample('12')], ['24', clockSample('24')]];
    const segs = choices.map(([c, n]) => `<span class="${c === cur ? 'on' : ''}">${esc(n)}</span>`).join('');
    const val = choices.find(([c]) => c === cur)[1];
    return `<button type="button" class="tv-item" data-f data-key="s:clock" data-tvact="clock" data-seg="1" data-val="${esc(val)}"><span class="k">${esc(t('Clock'))}<small>${esc(t('Auto follows the language'))}</small></span><span class="tv-seg">${segs}</span></button>`;
  }
  function pickLang() {
    const cur = (S.settings.ui || {}).lang || 'auto';
    const items = [['auto', S.os === 'windows' ? t('Same as Windows') : t('Same as your computer')]].concat(LANGS).map(([c, n]) => ({ label: (c === cur ? '✓ ' : '') + n, run: () => window.setLanguage && window.setLanguage(c) }));
    sheet(t('Language'), items);
    const at = items.findIndex((x) => x.label.startsWith('✓'));
    if (at > 0) focus($(`[data-sheet="${at}"]`, root), true);
  }
  // The monitors, asked again (one may have been plugged in since), the main display first. Picking
  // one while Big Picture is on moves it there at once.
  async function tvMonitorSheet() {
    try { S.monitors = (await invoke('list_monitors')) || []; } catch (e) { S.monitors = S.monitors || []; }
    const picked = window.monitorPicked(S.monitors, S.settings.tv_monitor);
    const moveTo = async (id) => {
      await saveSettings({ tv_monitor: id }, true);
      try {
        await W.setFullscreen(false);
        await invoke('prepare_tv_mode', { monitorId: id });
      } catch (e) {
        try { await W.setFullscreen(true); } catch (e2) { /* Big Picture stays where it is */ }
      }
      if (setView()) draw(true);
    };
    const items = [{ label: (picked ? '' : '✓ ') + t('Main Display'), run: () => moveTo('') }];
    for (const m of S.monitors) items.push({ label: (picked === m ? '✓ ' : '') + window.monitorName(m), run: () => moveTo(m.id) });
    sheet(t('Monitor'), items);
    const at = items.findIndex((x) => x.label.startsWith('✓'));
    if (at > 0) focus($(`[data-sheet="${at}"]`, root), true);
  }

  const shotsOf = (id) => (S.allShots || []).filter((x) => !id || x.id === id);
  function pageShots(id) {
    const list = shotsOf(id);
    if (!S.allShots) loadAllShots().then(() => TV.on && TV.view === 'shots' && draw(true));
    const name = id ? (S.library[id] || {}).name || '' : '';
    return `${backdrop(id ? byId(id) : null, 'dim')}${gameBar()}
      ${region(`${pageHead(id ? tf('{name}: screenshots', { name }) : t('Screenshots'), list.length ? tn(list.length, '1 screenshot. Share one and paste it anywhere.', '{n} screenshots. Share one and paste it anywhere.') : S.os === 'macos' ? t('In-game screenshot capture is not available on Mac yet.') : t('None yet. Press View + RB while you play, or F12 on a keyboard.'))}
        ${list.length ? grid(list, 'sh', { min: 380, gap: 30, cls: 'shots', item: (x, i) => `<div class="tv-cell"><button type="button" class="tv-shot" data-f data-key="sh:${i}" data-shot-i="${i}"><img src="${esc(fileSrc(x.path))}" alt="" loading="lazy"></button><span class="tv-name">${esc(id ? when(x.time) : x.game)}</span></div>` }) : ''}`, 'top')}
      ${hints([['A', t('View')], ['X', t('Share')], ['B', t('Back')]])}`;
  }

  // A screenshot, full screen: left and right for the others, X shares it, Y deletes it, B goes back.
  function shotView(i) {
    const list = shotsOf(TV.arg);
    if (!list[i]) return;
    TV.shot = i;
    let v = $('.tv-viewer', stage());
    if (!v) { v = document.createElement('div'); v.className = 'tv-viewer'; stage().append(v); }
    // Opened again as it was closing (B, then A at once; or a click on the screenshots, which show
    // at once where it's gone at once): it stays.
    clearTimeout(v.gone);
    v.classList.remove('out');
    const x = list[i];
    v.innerHTML = `<img src="${esc(fileSrc(x.path))}" alt="${esc(t('Screenshot'))}"><div class="tv-viewer-bar"><span><b>${esc(x.game)}</b> · ${esc(when(x.time))} · ${esc(tf('{i} of {n}', { i: i + 1, n: list.length }))}</span>
      <span class="tv-hints-inline"><span>${glyph('x')}${esc(t('Share'))}</span><span>${glyph('y')}${esc(t('Delete'))}</span><span>${glyph('b')}${esc(t('Back'))}</span></span></div>`;
  }
  // Closed, it goes once it has faded, unless it's opened again first.
  const closeShot = () => { const v = $('.tv-viewer', root); if (v) { v.classList.add('out'); clearTimeout(v.gone); v.gone = setTimeout(() => v.remove(), 200); } TV.shot = null; };
  async function shotAct(name) {
    const list = shotsOf(TV.arg);
    const x = list[TV.shot];
    if (!x) return closeShot();
    if (name === 'left' && TV.shot > 0) { sfx('move'); shotView(TV.shot - 1); }
    else if (name === 'right' && TV.shot < list.length - 1) { sfx('move'); shotView(TV.shot + 1); }
    else if (name === 'b') { sfx('back'); closeShot(); }
    else if (name === 'x') { try { await invoke('copy_screenshot', { path: x.path }); toast(t('Copied. Paste it into Discord, X, a message or anywhere.')); sfx('select'); } catch (e) { fail(e); } }
    else if (name === 'y') {
      try { await invoke('delete_screenshot', { path: x.path }); } catch (e) { return fail(e); }
      S.allShots = S.allShots.filter((s) => s.path !== x.path);
      delete S.shots[x.id];
      const left = shotsOf(TV.arg);
      if (!left.length) { closeShot(); draw(true); } else { draw(true); shotView(Math.min(TV.shot, left.length - 1)); }
    }
  }

  // On one game's page: the recomp it's part of and how many games that holds (opening the
  // recomp's page), and when the game is picked in the recomp's own menu, that it is.
  function tvPartOf(a) {
    if (!a.parent) return '';
    const name = a.parentName || (byId(a.parent) || {}).name || '';
    const n = gamesOf(a.parent, byId(a.parent)).length;
    const count = n ? ` · ${esc(tn(n, '1 game', '{n} games'))}` : '';
    const pick = picksInMenu(a) ? `<span>${esc(t('Pick the game in its menu when it starts.'))}</span>` : '';
    return `<p class="tv-partof"><button type="button" class="tv-tag" data-f data-key="g-parent" data-go-game="${esc(a.parent)}">${esc(tf('Part of {name}', { name }))}${count}</button>${pick}</p>`;
  }

  // System requirements, as on the desktop page (sysReqTable in app.js): a block under About with
  // the lines and pills for this player's system only. Nothing for a game that gives nothing for it.
  function tvSysReq(a) {
    const redraw = () => TV.on && TV.view === 'game' && TV.arg === a.id && draw(true);
    const r = sysReqOf(a.id, redraw);
    if (!r) return '';
    const tb = sysReqTable(r, sysRoomOf(a.id, redraw));
    if (!tb && !r.notes) return '';
    const forOs = tb && r.yours ? `<span class="tv-sr-os">${esc(OS_NAME[r.yours] || r.yours)}</span>` : '';
    const notes = r.notes ? `<p class="tv-sr-notes" dir="auto">${esc(r.notes)}</p>` : '';
    // The table and the notes are each a stop for the controller, so neither is taller than the
    // screen can show at once.
    const table = tb ? `<div class="tv-panel tv-sysreq" data-f data-key="g-sysreq">${sysReqGrid(tb, 'tv')}</div>` : '';
    const notesPanel = notes ? `<div class="tv-panel tv-sysreq" data-f data-key="g-sysreq-notes">${notes}</div>` : '';
    return `<section class="tv-block"><h3>${esc(t('System Requirements'))}${forOs}</h3>${table}${notesPanel}</section>`;
  }

  // What the panel says of a game that isn't installed, as HTML: the store's facts, and after the version
  // how the store checked the file Install gets (`fileScan`, a label or nothing).
  function storeFacts(a, fileScan) {
    const facts = [[t('Latest release'), date(a.released)], [t('Downloads'), a.downloads ? fmtN(a.downloads) : ''], [t('Played on RecompLauncher'), playersText(a)], [starsLabel(a.repo), starsText(a)], [t('Size'), a.size]];
    const version = [esc(t('Version')), esc(window.verText(storeVersion(a)))];
    const safety = [esc(t('Safety')), fileScan];
    const rest = facts.map(([k, v]) => [esc(k), esc(v || '')]);
    return [version, safety, ...rest].filter(([, v]) => v);
  }

  // The first time a game's page opens on an iPhone or iPad, where its saves stand is known a moment
  // later: the line's place is kept, or Play would jump down under the finger as it came in.
  function sbRoom(id) {
    const asked = ios() && S.library[parentId(id)] && S.saveStat[saveIdOf(id)] === undefined;
    return asked ? '<p class="tv-sbadge room" aria-hidden="true"><b>&nbsp;</b></p>' : '';
  }
  function pageGame(id) {
    wantCounts();
    const a = byId(id) || (S.library[id] ? libApp(S.library[id]) : null);
    if (!a) return pageHome();
    const g = S.library[id];
    const shots = g ? S.shots[id] : null;
    if (g && !shots) loadShots(id).then(() => TV.on && TV.view === 'game' && draw(true));
    if (S.mods[id] === undefined) loadMods(id);
    // A pack's Wikipedia article would be one of its games': a pack shows only the About set for it on the site.
    const pack = isPackPage(a);
    if (!pack && S.info[id] === undefined) loadInfo(id);
    if (g && S.setup[id] === undefined) loadSetup(id);
    const su = S.setup[id] && S.setup[id] !== 'loading' ? S.setup[id] : null;
    const info = !pack && S.info[id] && S.info[id] !== 'loading' ? S.info[id] : null;
    const modsOk = !!(S.mods[id] && S.mods[id] !== 'loading');
    const dv = devOf(a);
    // Console (with its colour dot) and genre: one quiet line, as on the desktop page and the website.
    const chips = [conChip(a), GENRES[a.genre] ? `<span class="k">${esc(t(GENRES[a.genre]))}</span>` : ''].join('');
    // Who made it, under "Based on" as on the desktop page: their picture, their name, Verified.
    const who = (dv && dv.name) || a.author;
    const face = devPic(a);
    const pic = face ? `<img class="tv-dev-pic" src="${esc(face)}" alt="">` : '';
    const vchip = dv && dv.verified ? `<em class="tv-vchip">${TICK(20)}${esc(t('Verified developer'))}</em>` : '';
    const byLine = who ? `<p class="tv-based tv-by">${pic}<span>${htmlIn(t('By {who}'), { who: `<b>${esc(who)}</b>` })}</span>${vchip}</p>` : '';
    const ps = projectState(a);
    const deckChip = greatOnDeck(a) ? `<span class="tv-st deck">${DECK_ICON(18)}${esc(t('Great on Deck'))}</span>` : '';
    const stChip = !ps ? '' : ps.kind === 'quiet' ? `<span class="tv-st quiet">${esc(ps.label)}</span>` : `<span class="tv-st ${ps.kind}">${STATE_ICON[ps.kind] || ''}${esc(t(STATE_PILL[ps.kind]))}</span>`;
    const stNote = ps && ps.kind !== 'quiet' ? `<p class="tv-stnote ${ps.kind}"><b>${STATE_ICON[ps.kind] || ''}${esc(t(STATE_PILL[ps.kind]))}</b><span dir="auto">${esc(ps.note)}</span></p>` : '';;
    const checks = readyRows(a);
    // How the store checked the installed file, or the one Install gets; a game the player brought
    // themselves has no release.
    const itsFile = g ? haveFile(g) : relFile(a);
    const fileScan = !(g && g.local) && itsFile.tag && scanInfo(itsFile) ? scanTag(itsFile) : '';
    const play = gamePlaytime(a);
    const rows = [
      ...checks.map((r) => [r.k, okMark(r.v)]),
      [esc(t('Version')), esc(g ? `${g.tag || t('Not known')} · ${g.pinned ? t('picked by you') : S.updates[parentId(id)] ? tf('{v} is out', { v: S.updates[parentId(id)] }) : (S.held || {})[parentId(id)] ? t('updates paused') : t('up to date')}` : storeVersion(a) ? window.verText(storeVersion(a)) : '—')],
      ...(fileScan ? [[esc(t('Safety')), fileScan]] : []),
      // An installed game shows the recomp's own numbers too, like one that isn't installed yet.
      ...(g && !g.local ? [[t('Latest release'), date(a.released)], [t('Size'), a.size]].filter(([, v]) => v).map(([k, v]) => [esc(k), esc(v)]) : []),
      ...(g || play?.last_played ? playtimeRows(a, play).map(([label, value]) => [esc(label), esc(value)]) : [[esc(t('Downloads')), esc(a.downloads ? fmtN(a.downloads) : '—')]]),
      ...(modsOk && g ? [[esc(t('Mods')), esc(tf('{n} installed', { n: (S.mods[id].installed || []).length }))]] : []),
    ];
    const bad = checks.filter((r) => r.v === false).length;
    // Where its saves stand (account.js), above the buttons as on the desktop: a line, not a button.
    const sb = g && window.saveBadgeFor ? window.saveBadgeFor(id) : null;
    const sbNote = sb && sb.note ? `<small>${esc(sb.note)}</small>` : '';
    const sbLine = sb ? `<p class="tv-sbadge sb-${sb.tone}" role="status" aria-label="${esc(t('Cloud saves'))}">${window.saveBadgeIcon(sb.mark, 26)}<b>${esc(sb.label)}</b>${sbNote}</p>` : sbRoom(id);
    const acts = [
      mainButton(a, 'g-main', true),
      // Once it's set up, its steps stay a press away without calling it a to-do (the desktop's How to Set Up card).
      needsSetup(a) ? (g && setupDone(id) ? btn('g-sreq', 'setupreq', esc(t('How to Set Up')), { id, icon: 'wrench' }) : btn('g-sreq', 'setupreq', esc(t('Setup Required')), { cls: 'warn-o', id, icon: 'wrench' })) : '',
      !g && !a.custom && !a.soon && !ios() ? btn('g-have', 'haveit', esc(t('Locate Installed')), { id, icon: 'openfolder' }) : '',
      window.followLink(a) ? btn('g-xfollow', 'xfollow', esc(window.followLabel(window.followLink(a))), { id, icon: 'page' }) : '',
      devOf(a) ? btn('g-follow', 'follow', esc(follows().includes(devOf(a).slug) ? t('Following') : t('Follow')), { id, icon: follows().includes(devOf(a).slug) ? 'check' : 'user' }) : '',
      verGroup(a) ? btn('g-vers', 'versions', esc(tn(verGroup(a).list.length, '1 version', '{n} versions')), { id, icon: 'layers' }) : '',
      g && !ios() ? btn('g-shots', 'shots', esc(t('Screenshots')), { id, icon: 'shot' }) : '',
      g && !ios() && (hasSettings(id) || looksHere()) ? btn('g-set', 'gsettings', esc(t('Game settings')), { id, icon: 'gear' }) : '',
      g && modsOk ? btn('g-mods', 'mods', esc(t('Mods')), { id, icon: 'puzzle' }) : '',
      // Setup Options is in the X sheet: while its project has a new option, Options says so.
      btn('g-more', 'more', esc(t('Options')) + (g && canSetUpAgain(id) && newPrepOpts(su).length ? `<b class="tv-new">${esc(t('New option'))}</b>` : ''), { id, g: 'x' }),
    ].filter(Boolean).join('');
    const ab = a.about && (a.about.summary || aboutFacts(a.about).length) ? a.about : null;
    const score = ab && ab.rating !== null && ab.rating !== undefined && ab.rating !== '' && Number.isFinite(Number(ab.rating)) ? Math.round(Number(ab.rating)) : null;
    const about = ab ? `<section class="tv-block"><h3>${esc(t('About the game'))}${score !== null ? ` <small class="tv-score"><b>${score}</b>${esc(t('Critic and player score'))}</small>` : ''}</h3><div class="tv-panel tv-igdb" data-f data-key="g-about">${ab.summary ? `<p class="tv-about" dir="auto">${esc(String(ab.summary).split(/\n\s*\n/)[0])}</p>` : ''}${aboutFacts(ab).length ? `<dl>${aboutFacts(ab).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}${aboutSource(ab) ? `<p class="tv-src">${esc(aboutSource(ab).label)}</p>` : ''}</div></section>`
      : info ? `<section class="tv-block"><h3>${esc(tf('About {title}', { title: info.title }))}</h3><p class="tv-about">${esc(info.text.split('\n\n')[0])}</p><p class="tv-src">${esc(t('From Wikipedia'))}</p></section>`
      : a.blurb && g ? `<section class="tv-block"><h3>${esc(t('About it'))}</h3><p class="tv-about">${esc(a.blurb)}</p></section>` : '';
    // Not installed yet: what the recomp is and who makes it come first; what it needs comes after.
    const devText = a.blurb || notesLine(a.description);
    const facts = storeFacts(a, fileScan);
    const checkBlock = !g && checks.length ? `<section class="tv-block"><h3>${esc(t('Before you install'))}${bad ? ` <small>${esc(tn(bad, '1 thing to do', '{n} things to do'))}</small>` : ''}</h3><div class="tv-panel tv-checks" data-f data-key="g-checks"><dl>${checks.map((r) => `<div><dt>${esc(r.k)}<small>${esc(r.d || '')}</small></dt><dd>${okMark(r.v)}</dd></div>`).join('')}</dl></div></section>` : '';
    const aside = g
      ? `<aside class="tv-panel" aria-label="${esc(t('Details'))}"><h2>${esc(bad ? t('Before you play') : t('Ready to play'))}</h2>${a.blurb && (ab || info) ? `<p class="tv-devtext tv-blurb">${esc(a.blurb)}</p>` : ''}<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${tvRuns(a)}</aside>`
      : `<aside class="tv-panel" aria-label="${esc(t('Details'))}"><h2>${esc(t('About this recomp'))}</h2>${devText ? `<p class="tv-devtext">${esc(devText)}</p>` : ''}${tvRuns(a)}<dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></aside>`;
    const shotRow = shots && shots.length ? `<section class="tv-block"><h3>${esc(t('Screenshots'))} <small>${esc(tf('{n} taken', { n: shots.length }))}</small></h3><div class="tv-shots">${shots.slice(0, 4).map((f, i) => `<button type="button" data-f data-key="shot:${i}" data-tvact="shots" data-id="${esc(id)}"><img src="${esc(fileSrc(f))}" alt="${esc(t('Screenshot'))}"></button>`).join('')}</div></section>` : '';
    return `${backdrop(a, 'game')}${gameBar()}
      ${region(`<div class="tv-game">
        <div class="tv-g-main">
          <div class="tv-g-chips">${chips}${deckChip}${stChip}</div>
          ${titleOf(a)}
          ${(() => { const to = replacedBy(a.id); return to ? `<p class="tv-partof"><span>${esc(tf('This listing was replaced by {name}', { name: recompName(to) }))}</span><button type="button" class="tv-tag" data-f data-key="g-moveto" data-tvact="moveto" data-id="${esc(a.id)}" data-to="${esc(to.id)}">${esc(t('Move to It'))}</button></p>` : ''; })()}
          ${tvPartOf(a)}
          ${basedGame(a) ? `<p class="tv-based">${DISC_S.replace(/14/g, '24')}<span>${htmlIn(t('Based on {game}'), { game: basedGame(a) })}</span>${needsSetup(a) && !setupDone(id) ? `<span class="tv-easy sreq">${svg('wrench', 20)}${esc(t('Setup Required'))}</span>` : S.library[id] && setUpByYou(id) ? `<span class="tv-easy">${esc(t('Set Up by You'))}</span>` : easyTag(a) ? `<span class="tv-easy">${esc(t('Easy Setup'))}</span>` : ''}</p>` : ''}
          ${byLine}
          ${play?.last_played ? `<p class="tv-meta">${esc(tf('{time} played · last played {when}', { time: playedFor(play), when: ago(play.last_played) }))}</p>` : ''}
          ${sbLine}
          <div class="tv-acts">${acts}</div>
          ${a.soon && !a.custom ? `<p class="tv-soon-note" dir="auto">${esc(soonNoteText(a))}</p>` : ''}
          ${stNote}
          ${tagsOf(a).length ? `<div class="tv-acts tv-tags" aria-label="${esc(t('Tags'))}">${tagsOf(a).map((tg) => `<button type="button" class="tv-tag" data-f data-key="tag:${esc(tg)}" data-tvact="tag" data-tag="${esc(tg)}">${window.FeatIcons ? window.FeatIcons.svg(window.FeatIcons.feat(tg), 19) : ''}<span>${esc(tg)}</span></button>`).join('')}</div>` : ''}
          ${ownAbout(a.id) ? `<section class="tv-block"><h3>${esc(t('Your Description'))}</h3><div class="tv-panel" data-f data-key="g-own"><p class="tv-about" dir="auto">${esc(ownAbout(a.id))}</p></div></section>` : ''}${about}${tvSysReq(a)}${checkBlock}${shotRow}${achGameTV(id)}
        </div>
        ${aside}
      </div>${(() => { const inc = a.parent ? [] : gamesOf(a.id, a).map((x) => byId(a.id + '--' + x.id)).filter(Boolean); return inc.length ? row('inc', tn(inc.length, 'Includes 1 Game', 'Includes {n} Games'), inc.map((x) => poster(x, 'inc:' + x.id)).join('')) : ''; })()}${(() => { const like = moreLike(a); return like.length ? row('like', t('More like this'), like.map((x) => poster(x, 'm:' + x.id)).join('')) : ''; })()}`, 'game')}
      ${hints([['A', t('Select')], ['X', t('Options')], ['B', t('Back')]])}`;
  }

  // A game's mods: the ones installed first, then the most popular on Thunderstore, GameBanana or
  // both in one list. A installs or removes; X goes to the next store when the game has both.
  function pageMods(id) {
    const a = byId(id) || { id, name: (S.library[id] || {}).name || id };
    const m = S.mods[id];
    if (m === undefined) loadMods(id);
    const ready = m && m !== 'loading';
    const both = ready && modStoreChoices(id, m).length > 1;
    const src = ready ? modStore(id, m) : '';
    const have = new Set(((ready && m.installed) || []).map((x) => x.full));
    const word = (full) => (have.has(full) ? (modNewer(id, full) ? t('Update') : t('Installed')) : t('Install'));
    const pill = (full) => `<span class="tv-pill${have.has(full) ? ' on' : ''}">${esc(modBusy[full] ? modBusyWord(full) : word(full))}</span>`;
    const newNote = (full) => (modNewer(id, full) ? ' · ' + tf('{v} is out', { v: modNewer(id, full) }) : '');
    // The file icon sits under the picture, so it shows when the picture can't load.
    const pic = (img) => `<span class="tv-mpic sq"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MI.file}</svg>${img ? `<img src="${esc(modMedia(img))}" alt="">` : ''}</span>`;
    const isGb = (x) => String(x.full).startsWith('gb:');
    // Installed, in the order the desktop shows them: a needed mod right under the one that needs it.
    const mine = ready ? modsInOrder(m).map((r) => {
      const open = isGb(r.x) ? `data-gbmod="${esc(r.x.full.slice(3))}"` : `data-mod="${esc(r.x.full)}"`;
      return `<button type="button" class="tv-item${r.by ? ' tv-mod-sub' : ''}" data-f data-key="mi:${esc(r.x.full)}" ${open}>${pic(r.x.needed ? '' : r.x.icon)}<span class="k"><span data-raw>${esc(r.x.name)}</span><small>${esc(modLine(r) + newNote(r.x.full))}</small></span>${pill(r.x.full)}</button>`;
    }) : [];
    const hand = ready ? (m.others || []).map((f) => `<div class="tv-item tv-static" data-f data-key="mh:${esc(f)}">${pic('')}<span class="k"><span data-raw>${esc(f)}</span><small>${esc(t('Added by hand'))}</small></span></div>`) : [];
    // A store's row; `on`: the store's name, when the list has both.
    const onStore = (on) => (on ? ' · ' + tf('on {store}', { store: on }) : '');
    const tsItem = (p, on) => `<button type="button" class="tv-item" data-f data-key="mo:${esc(p.full)}" data-mod="${esc(p.full)}">${pic(p.icon)}<span class="k"><span data-raw>${esc(p.name)}</span><small>${esc(tf('By {who} · {n} downloads', { who: p.owner, n: fmtN(p.downloads) }) + onStore(on) + ' · ' + p.desc)}</small></span>${pill(p.full)}</button>`;
    const gbItem = (x, on) => `<button type="button" class="tv-item" data-f data-key="go:${x.id}" data-gbmod="${x.id}">${pic(x.image)}<span class="k"><span data-raw>${esc(x.name)}</span><small>${esc(tf('By {who}', { who: x.author }) + (x.category ? ' · ' + x.category : '') + onStore(on))}</small></span>${pill('gb:' + x.id)}</button>`;
    let list = '', head;
    // Try Again under a list that couldn't be read: `kind` is all-retry, ts-retry or gb-retry.
    const retryItem = (kind) => `<button type="button" class="tv-item" data-f data-key="${kind}" data-${kind}="${esc(id)}"><span class="k">${esc(t('Try again'))}</span></button>`;
    // A store whose plugin isn't on: where its mods come from, and the way to the Plugins page.
    const openPlugins = (k) => `<button type="button" class="tv-item" data-f data-key="${k}" data-tvact="plugins"><span class="k">${esc(t('Open Plugins'))}</span>${svg('chevR', 30)}</button>`;
    const plug = MOD_STORE_PLUGIN[src];
    const noPlugin = plug && !storePlugin(plug) ? `<p class="tv-empty">${esc(tf('{store} mods come from the {store} plugin.', { store: storeName(plug) }))}</p>${openPlugins('mods-plugins')}` : '';
    // Installed mods of a store whose plugin isn't on aren't checked for updates: one line says so.
    const unchecked = src ? storesUnchecked(m).map((s) => `<p class="tv-empty">${esc(tf('Get the {store} plugin to check these mods for updates.', { store: storeName(s) }))}</p>${openPlugins('mods-unchecked:' + s)}`).join('') : '';
    if (noPlugin) {
      list = noPlugin;
      head = '';
    } else if (src === 'all') {
      const st = allState(id);
      if (!st.rows && !st.loading && !st.error) allLoad(id);
      const mine = (r) => have.has(r.ts ? r.ts.full : 'gb:' + r.gb.id);
      const item = (r) => (r.ts ? tsItem(r.ts, 'Thunderstore') : gbItem(r.gb, 'GameBanana'));
      list = st.error ? `<p class="tv-empty">${esc(t(st.error))}</p>${retryItem('all-retry')}` : !st.rows || st.loading ? `<p class="tv-empty">${esc(t('Loading the mods…'))}</p>` : st.rows.filter((r) => !mine(r)).slice(0, 30).map(item).join('');
      head = t('From GameBanana and Thunderstore');
    } else if (src === 'ts') {
      if (!S.modList[id]) loadModList(id);
      const ml = S.modList[id] || { loading: true, list: [] };
      const item = (p) => tsItem(p, '');
      list = ml.loading ? `<p class="tv-empty">${esc(t('Loading the mods…'))}</p>` : ml.error ? `<p class="tv-empty">${esc(t(ml.error))}</p>${retryItem('ts-retry')}` : (ml.list || []).filter((p) => !have.has(p.full)).slice(0, 30).map(item).join('');
      head = t('From Thunderstore. Turn them on and off in the game\'s own Mods menu.');
    } else if (!src) {
      const none = m === null ? t('This game doesn\'t take mods from the launcher.') : ready ? t('No mods yet.') : t('Loading the mods…');
      list = mine.length ? '' : `<p class="tv-empty">${esc(none)}</p>`;
      head = '';
    } else {
      const g = gbState(id);
      if (ready && !g.mods.length && !g.loading && !g.error && !g.tried) { g.tried = true; gbLoad(id); }
      const item = (x) => gbItem(x, '');
      list = g.error ? `<p class="tv-empty">${esc(t(g.error))}</p>${retryItem('gb-retry')}` : !g.mods.length ? `<p class="tv-empty">${esc(t('Loading the mods…'))}</p>` : g.mods.filter((x) => !have.has('gb:' + x.id)).slice(0, 30).map(item).join('');
      head = t('From GameBanana. Mods are turned on when they install.');
    }
    return `${backdrop(a, 'dim')}${gameBar()}
      ${region(`${pageHead(tf('{name}: mods', { name: a.name }), head)}
        ${mine.length || hand.length ? `<h3 class="tv-subh">${esc(t('Installed'))}</h3><div class="tv-list">${mine.concat(hand).join('')}${unchecked}</div>` : ''}
        ${src && !noPlugin ? `<h3 class="tv-subh">${esc(t('Most popular'))}</h3>` : ''}
        <div class="tv-list">${list}</div>${src && S.library[id] ? tvModsAutoRow(id) : ''}`, 'top')}
      ${hints([['A', t('Install or remove')], ['B', t('Back')]].concat(both ? [['X', modStoreName(modStoreNext(id, m))]] : []))}`;
  }
  // The game's own Update This Game's Mods Automatically, the page's last row: A switches it.
  function tvModsAutoRow(id) {
    const on = modsAuto(id);
    return `<div class="tv-list"><button type="button" class="tv-item" data-f data-key="mods-auto" data-mods-auto="${esc(id)}" data-sw="${on ? 1 : 0}"><span class="k">${esc(t('Update This Game\'s Mods Automatically'))}<small>${esc(modsAutoSub())}</small></span><span class="switch" aria-checked="${on}"></span></button></div>`;
  }
  // A mod's name over its sheet, as its maker wrote it (Title Case leaves it alone).
  const modHead = (name) => `<h3 data-raw>${esc(name)}</h3>`;
  // An installed mod: out it comes, or, with a newer version out, a choice of Update or Remove.
  // Update is greyed out, with the reason under it, while another mod of the game is going in or
  // coming out (see modsBusyHere) or the game can't take mod changes.
  function tvInstalledMod(id, full) {
    const v = modNewer(id, full);
    if (!v) return removeMod(id, full);
    const rec = ((S.mods[id] || {}).installed || []).find((x) => x.full === full) || { name: full };
    const busy = modsBusyHere(id) ? t('Wait until the mod finishes going in or coming out, then try again.') : '';
    const why = busy || modsBlocked(id);
    const update = { label: tf('Update to {v}', { v }), raw: true, sub: why, icon: 'down', off: !!busy, run: () => updateMod(id, full) };
    sheet(rec.name, [update, { label: t('Remove'), run: () => removeMod(id, full) }], '', modHead(rec.name));
  }
  // A GameBanana mod: an installed one as above; otherwise its file goes in (a list when it has a few).
  async function tvGbMod(id, modId) {
    const full = 'gb:' + modId;
    if (modBusy[full] || TV.gbOpening) return;
    const have = ((S.mods[id] || {}).installed || []).some((x) => x.full === full);
    sfx('select');
    if (have) return tvInstalledMod(id, full);
    return tvGbFiles(id, modId);
  }
  // A GameBanana mod's files, to install one: at once when it has one, else from a list.
  // `said(rec)`: the note when it's an update (see gbInstallFile).
  async function tvGbFiles(id, modId, said) {
    let d;
    TV.gbOpening = true;
    try { d = await gbDetail(id, modId); } catch (e) { return storeFail('gamebanana', e); } finally { TV.gbOpening = false; }
    const files = d.files.filter((f) => f.ok);
    if (!files.length) return toast(t('This mod can\'t be installed from here. Its page on GameBanana says how.'), true);
    const tick = () => { const tm = setInterval(soon, 400); return () => clearInterval(tm); };
    const go = async (f) => { const stop = tick(); await gbInstallFile(id, d, f.id, choose, said); stop(); soon(); };
    // A mod in versions: which one.
    const choose = (list) => new Promise((resolve) => {
      let picked = null;
      sheet(t('Which version?'), list.map((v) => ({ label: v, raw: true, run: () => { picked = v; } })));
      TV.sheet.onClose = () => setTimeout(() => resolve(picked), 0);
    });
    if (files.length === 1) return go(files[0]);
    sheet(d.name, files.map((f) => ({ label: f.name, raw: true, sub: [f.version ? 'v' + f.version : '', fmtB(f.size), f.desc].filter(Boolean).join(' · '), run: () => go(f) })), '', modHead(d.name));
  }
  window.tvGbFiles = tvGbFiles;


  // A game's own settings, set up by the launcher: its copy of the game, then each setting.
  // Left and right (or A) change a setting.
  // A game's settings: a heading where the group changes, advanced ones after Show Advanced Options,
  // and sliders that left and right move a step at a time.
  function tvSettingRows(id, prof) {
    if (!prof) return [];
    const open = advOpen(id);
    let last = '';
    const rows = prof.settings.filter((o) => open || !o.advanced).map((o) => {
      const g = o.group || '', head = g && g !== last ? `<div class="tv-subh">${esc(g)}</div>` : '';
      last = g;
      // Key bindings: a row for each action, its keys on the right; A changes them.
      if (o.bindings) {
        const dupes = window.bindDupes(o);
        const acts = o.bindings.actions.map((a, ai) => { const d = dupes(a); return `<button type="button" class="tv-item${o.applies ? '' : ' off'}" data-f data-key="gb:${esc(o.id)}:${ai}" data-tvact="bind" data-k="${esc(o.id)}" data-a="${ai}" data-id="${esc(id)}"${o.applies ? '' : ' disabled'}><span class="k">${esc(a.label)}${d.length ? `<small>${esc(tf('Also used by {action}', { action: d.join(', ') }))}</small>` : ''}</span><span class="tv-pill">${esc(a.keys.join(' · ') || t('None'))}</span></button>`; });
        const reset = `<button type="button" class="tv-item${o.bindings.changed && o.applies ? '' : ' off'}" data-f data-key="gb:${esc(o.id)}:@reset" data-tvact="bindreset" data-k="${esc(o.id)}" data-id="${esc(id)}"${o.bindings.changed && o.applies ? '' : ' disabled'}><span class="k">${esc(t('Reset to Default'))}<small>${esc(o.label)}</small></span></button>`;
        return head + (o.label && o.label !== g ? `<div class="tv-subh">${esc(o.label)}</div>` : '') + acts.join('') + reset;
      }
      const val = o.slider ? o.slider.value : o.own != null ? o.own : (o.choices[o.current] || '');
      return `${head}<button type="button" class="tv-item${o.applies ? '' : ' off'}" data-f data-key="gs:${esc(o.id)}" data-gset="${esc(o.id)}"${o.slider ? ' data-slide="1"' : ''} data-id="${esc(id)}"${o.applies ? '' : ' disabled'}><span class="k">${esc(o.label)}<small>${esc(o.help)}</small></span><span class="tv-cycle">${svg('chevL', 22)}<b>${esc(val)}</b>${svg('chevR', 22)}</span></button>`;
    });
    if (prof.settings.some((o) => o.advanced)) rows.push(`<button type="button" class="tv-item" data-f data-key="gs:@adv" data-tvact="gadv" data-id="${esc(id)}"><span class="k">${esc(open ? t('Hide Advanced Options') : t('Show Advanced Options'))}</span><span class="tv-pill">${svg(open ? 'chevL' : 'chevR', 20)}</span></button>`);
    return rows;
  }
  // An action's keys: change one, add one, or clear one.
  function bindSheet(id, k, ai) {
    const su = S.setup[id], o = su && su !== 'loading' && su.settings.find((x) => x.id === k && x.bindings);
    const a = o && o.bindings.actions[ai];
    if (!a) return;
    const ask = (i) => () => {
      TV.focusKey = `gb:${k}:${ai}`;
      window.bindAsk(id, k, ai, i, (act) => {
        $('.tv-capture', root)?.remove();
        if (!act) return;
        const el = document.createElement('div');
        el.className = 'tv-capture';
        el.innerHTML = `<div class="tv-capture-in"><b>${esc(act.pad ? t('Press a button, or a key on your keyboard') : t('Press a key on your keyboard'))}</b><small>${esc(act.label)}</small></div>`;
        stage().append(el);
      });
    };
    const items = a.keys.map((key, i) => ({ label: key, sub: t('Change'), run: ask(i) }));
    if (a.keys.length < o.bindings.max) items.push({ label: t('Add a Key'), run: ask(a.keys.length) });
    a.keys.forEach((key, i) => items.push({ label: tf('Clear {key}', { key }), gap: i === 0, run: () => { TV.focusKey = `gb:${k}:${ai}`; return window.bindSet(id, k, ai, a.keys.filter((_, j) => j !== i)); } }));
    sheet(a.label, items);
  }
  // A slider, one step from the value it really has; written a moment after the last press.
  const tvSlideWrites = {};
  function stepSlider(el, o, step) {
    const sl = o.slider, cur = parseFloat(sl.value);
    const k = ((Number.isFinite(cur) ? cur : sl.min) - sl.min) / sl.step;
    const n = step > 0 ? Math.floor(k + 1e-9) + 1 : Math.ceil(k - 1e-9) - 1;
    const places = Math.max(stepPlaces(sl.step), stepPlaces(sl.min)), m = 10 ** places;
    const v = Math.min(sl.max, Math.max(sl.min, Math.round((sl.min + n * sl.step) * m) / m));
    sl.value = v.toFixed(places);
    const b = el.querySelector('.tv-cycle b');
    if (b) { b.textContent = sl.value; b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
    setPanel(el);
    const id = el.dataset.id, key = id + '|' + o.id;
    clearTimeout(tvSlideWrites[key]);
    tvSlideWrites[key] = setTimeout(async () => {
      try { sl.value = await invoke('set_game_slider', { id, setting: o.id, value: v }); if (b) b.textContent = sl.value; } catch (e) { fail(e); }
    }, 300);
  }
  function pageGameSettings(id) {
    const a = byId(id) || { id, name: (S.library[id] || {}).name || id };
    const su = S.setup[id];
    if (su === undefined) loadSetup(id);
    const win = looksHere();
    const li = win ? S.looks[id] : null;
    if (win && li === undefined) loadLooks(id);
    const LD = window.Looks && Looks.defs();
    const waiting = su === undefined || su === 'loading' || (win && !(window.Looks && Looks.failed()) && (li === undefined || li === 'loading' || !LD));
    const prof = su && su !== 'loading' ? su : null;
    const look = li && li.ok && LD ? LD.looks.find((l) => l.id === li.look) : null;
    const lookRows = li && li.ok && LD ? [
      `<button type="button" class="tv-item" data-f data-key="gs:__look" data-gset="__look" data-id="${esc(id)}"><span class="k">${esc(t('Shader'))}<small>${esc(S.os === 'linux' ? t('Drawn over the game by vkBasalt.') : t('Drawn over the game by ReShade.'))}</small></span><span class="tv-cycle">${svg('chevL', 22)}<b>${esc(look ? t(look.name) : t('Original'))}</b>${svg('chevR', 22)}</span></button>`,
      `<button type="button" class="tv-item${look ? '' : ' off'}" data-f data-key="gs:__amount" data-gset="__amount" data-id="${esc(id)}"${look ? '' : ' disabled'}><span class="k">${esc(t('Amount'))}<small>${esc(t('How strong the shader is.'))}</small></span><span class="tv-cycle">${svg('chevL', 22)}<b>${esc(tf('{pct}%', { pct: li.amount }))}</b>${svg('chevR', 22)}</span></button>`,
    ] : [];
    const items = waiting ? `<p class="tv-empty">${esc(t('Loading…'))}</p>` : [
      prof && prof.needs ? (() => {
        // Built from a copy that's gone since: it plays without it, as on the desktop.
        const gone = copyNotNeeded(id), have = prof.copy || gone;
        const sub = prof.copy ? baseName(prof.copy) : gone ? copyGoneText(id) : prof.needs;
        return `<button type="button" class="tv-item" data-f data-key="gs:copy" data-tvact="setup" data-id="${esc(id)}"><span class="k">${esc(t('Your copy of the game'))}<small>${esc(sub)}</small></span><span class="tv-pill${have ? ' on' : ''}">${esc(have ? t('Change') : t('Insert it'))}</span></button>`;
      })() : '',
      ...lookRows,
      ...tvSettingRows(id, prof),
      ...(prof ? prof.actions : []).map((x) => `<button type="button" class="tv-item" data-f data-key="ga:${esc(x.id)}" data-tvact="gaction" data-k="${esc(x.id)}" data-id="${esc(id)}"><span class="k">${esc(x.label)}<small>${esc(x.help)}</small></span><span class="tv-pill on">${esc(x.kind === 'clear' ? t('Clear') : t('Open'))}</span></button>`),
    ].join('') || `<p class="tv-empty">${esc(t('Nothing to set for this game.'))}</p>`;
    const sub = prof && prof.settings.length ? t('Saved in the game\'s own settings, so they\'re the same in its own launcher.') : S.os === 'linux' ? t('Shaders are drawn over the game. Press Home while you play to turn one off and on.') : t('Shaders are drawn over the game. Press Home while you play to fine-tune one.');
    return `${backdrop(a, 'dim')}${gameBar()}
      ${region(`${pageHead(tf('{name}: settings', { name: a.name }), sub)}<div class="tv-setwrap"><div class="tv-list">${items}</div><aside class="tv-setpanel" id="tv-setpanel" aria-live="polite"></aside></div>`, 'top')}
      ${hints([['A', t('Change')], ['B', t('Back')]])}`;
  }
  // Look and Amount: left and right go through the looks, or change the amount by 10.
  async function cycleLook(el, step) {
    const id = el.dataset.id, li = S.looks[id], LD = Looks.defs();
    if (!li || !LD || el.disabled) return;
    sfx('move');
    let look = li.look || '', amount = li.amount;
    if (el.dataset.gset === '__look') {
      const ids = [''].concat(LD.looks.map((l) => l.id));
      look = ids[(ids.indexOf(look) + step + ids.length) % ids.length];
    } else {
      amount = Math.max(0, Math.min(100, amount + step * 10));
    }
    li.look = look; li.amount = amount;
    const b = el.querySelector('.tv-cycle b');
    const l = LD.looks.find((x) => x.id === look);
    if (b) { b.textContent = el.dataset.gset === '__look' ? (l ? t(l.name) : t('Original')) : tf('{pct}%', { pct: amount }); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
    const amt = $('[data-gset="__amount"]', root);
    if (amt) { amt.disabled = !l; amt.classList.toggle('off', !l); }
    setPanel(el);
    // Saved a moment after the last press, one save per game.
    const prev = lookSaves[id] ? lookSaves[id].prev : { look: (S.library[id] || {}).look || '', amount: (S.library[id] || {}).look_amount ?? 50 };
    if (lookSaves[id]) clearTimeout(lookSaves[id].t);
    lookSaves[id] = { prev, t: setTimeout(() => saveLook(id), 250) };
  }
  const lookSaves = {};
  async function saveLook(id) {
    const job = lookSaves[id];
    if (!job) return;
    clearTimeout(job.t);
    delete lookSaves[id];
    const li = S.looks[id];
    if (!li || li === 'loading') return;
    const want = { look: li.look || '', amount: li.amount };
    try {
      await invoke('set_look', { id, look: want.look, amount: want.amount });
      if (S.library[id]) { S.library[id].look = want.look; S.library[id].look_amount = want.amount; }
    } catch (e) {
      // Not saved: show what the game will really start with.
      li.look = job.prev.look; li.amount = job.prev.amount;
      fail(e);
      soon();
    }
  }
  window.tvFlushLooks = () => Promise.all(Object.keys(lookSaves).map(saveLook));
  async function cycleSetting(el, step) {
    const id = el.dataset.id, k = el.dataset.gset, su = S.setup[id];
    if (k === '__look' || k === '__amount') return cycleLook(el, step);
    const o = su && su.settings && su.settings.find((x) => x.id === k);
    if (!o || !o.applies) return;
    sfx('move');
    if (o.slider) return stepSlider(el, o, step);
    const i = (o.current + step + o.choices.length) % o.choices.length;
    o.current = i;
    o.own = null;
    const b = el.querySelector('.tv-cycle b');
    if (b) { b.textContent = o.choices[i]; b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
    setPanel(el);
    try { await invoke('set_game_setting', { id, setting: k, choice: i }); } catch (e) { fail(e); }
    forgetSetup(id);
    await loadSetup(id);
  }

  // A short list over the page (More on a game page): A picks, B closes. An item marked `raw` (a mod's
  // file name or version) is shown as it is: Title Case leaves it alone.
  const sheetHTML = (items, head) => `<div class="tv-sheet-in">${head}${items.map((x, i) => `${x.gap ? '<hr class="tv-sh-gap">' : ''}<button type="button" class="tv-item${x.cls ? ' ' + x.cls : ''}${x.off ? ' off' : ''}" data-f data-key="sheet:${i}" data-sheet="${i}"${x.off ? ' disabled' : ''}>${x.icon ? svg(x.icon) : ''}<span class="k"${x.raw ? ' data-raw' : ''}>${x.tag ? `<span>${esc(x.label)}<em class="tv-newer">${esc(x.tag)}</em></span>` : esc(x.label)}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span>${x.pill || ''}</button>`).join('')}</div>`;
  function sheet(title, items, cls, head) {
    TV.sheet = { items, prev: (focused() || {}).dataset?.key };
    const el = document.createElement('div');
    el.className = 'tv-sheet' + (cls ? ' ' + cls : '');
    el.innerHTML = sheetHTML(items, head || `<h3>${esc(title)}</h3>`);
    stage().append(el);
    // The item marked focus starts focused (Finish the Update's switch after it flips), else the first.
    const at = Math.max(0, items.findIndex((x) => x.focus));
    focus($(`[data-sheet="${at}"]`, el), true);
    sfx('open');
  }
  // Settings > Controller Test (Android): the last presses, newest first, each with the road it came
  // by (the controller read by the page, a key from Android, or the system's Back) and whether it was
  // a second arrival of a press already counted. Refresh shows the presses made since.
  function padTestSheet() {
    const log = window.padLog ? window.padLog().reverse().slice(0, 14) : [];
    const items = [{ label: t('Refresh'), icon: 'refresh', run: () => setTimeout(padTestSheet, 0) }];
    log.forEach((x, i) => {
      const gap = log[i + 1] ? `+${x.at - log[i + 1].at} ms` : '';
      items.push({ label: `${x.b.toUpperCase()} · ${x.from}`, sub: [gap, x.twin ? t('Same press, left out') : ''].filter(Boolean).join(' · '), cls: x.twin ? 'off' : '', run: () => setTimeout(padTestSheet, 0) });
    });
    if (!log.length) items.push({ label: t('Nothing pressed yet'), run: () => {} });
    sheet(t('Controller Test'), items);
  }
  // Settings > About > Star on GitHub: the desktop's window as a sheet, with the same two steps.
  // On a Deck in Game Mode a browser is awkward, so it says the PC works just as well.
  function starSheet() {
    const head = `<h3>${esc(t('Star RecompLauncher on GitHub'))}</h3><p class="tv-sh-p">${esc(t('RecompLauncher is free and made in the open. A star takes a second and helps more players find it, and shows the developers that their recomps matter.'))}</p>
      <ol class="star-steps"><li><span>1</span>${esc(t('Star on GitHub opens the project\'s page in your browser.'))}</li><li><span>2</span>${esc(t('Sign in to GitHub, then press Star at the top right.'))}</li></ol>
      <div class="star-fake" aria-hidden="true"><span class="sf-repo">${GH_SVG(18)}<b>elripalda</b> / RecompLauncher</span><span class="sf-btn">${STAR_SVG(16)}Star</span></div>
      <p class="tv-sh-p tv-star-later">${esc(t('Or star it later from your PC.'))}</p>`;
    sheet('', [
      { label: t('Star on GitHub'), icon: 'star', run: () => starOpen().then((ok) => { if (ok) toast(t('Thanks! Press Star at the top right.')); }) },
      { label: t('Maybe Later'), icon: 'close', run: () => {} },
    ], 'tv-ask tv-star-sheet', head);
  }

  // Reviews, in one line and a bar: the site's player score as the desktop shows it (scoreNow), what
  // it's from, the other score and where it's heading. There's no pointer here to hover for how
  // it's worked out, so that's said under the bar.
  function tvRuns(a) {
    const s = scoreNow(a.id);
    if (!s) return `<div class="tv-runs none"><span class="k">${esc(t('Reviews'))}</span><b>${esc(t('No reviews yet'))}</b></div>`;
    const under = [scoreFrom(s), scoreSub(s), scoreTrend(s)].filter(Boolean).join(' · ');
    return `<div class="tv-runs"><span class="k">${esc(t('Reviews'))}</span><div class="tv-runs-l"><b class="${scoreTone(s.score)}">${scoreOf100(s)}</b><small>${esc(under)}</small></div>${runBar(runTally(s.verdicts))}<p class="tv-runs-how">${esc(t(SCORE_HOW))}</p></div>`;
  }
  // The sheet is drawn at once, so what it lists is loaded first. The release list can take a while
  // on a slow connection: the sheet opens without Change Build then, and gets it with the answer.
  function openGameSheet(id) {
    sfx('open');
    const builds = loadBuilds(id);
    const soon = new Promise((done) => setTimeout(done, 400));
    const at = [TV.view, TV.arg].join('@');
    // Back pressed in the meantime: no sheet over another page.
    const here = () => TV.on && !TV.sheet && [TV.view, TV.arg].join('@') === at;
    return Promise.all([loadStartWith(id), Promise.race([builds, soon])]).then(() => {
      if (!here()) return;
      gameSheet(id);
      builds.then(() => addChangeBuild(id));
    });
  }
  // Draws the open Options sheet again with Change Build in it. The focus stays on its row.
  function addChangeBuild(id) {
    if (!TV.sheet || TV.sheet.game !== id || !twoBuilds(id)) return;
    if (TV.sheet.items.some((x) => x.changeBuild)) return;
    const el = topSheet();
    const scrolled = $('.tv-sheet-in', el).scrollTop;
    const row = $('.f', el);
    const label = row ? TV.sheet.items[row.dataset.sheet].label : '';
    const { items, head } = gameSheetParts(id);
    TV.sheet.items = items;
    el.innerHTML = sheetHTML(items, head);
    $('.tv-sheet-in', el).scrollTop = scrolled;
    const at = Math.max(0, items.findIndex((x) => x.label === label));
    focus($(`[data-sheet="${at}"]`, el), true);
  }
  // X on any game: everything you can do with it, in a sheet from the side.
  function gameSheet(id) {
    const { title, items, head } = gameSheetParts(id);
    sheet(title, items, 'tv-gsheet', head);
    TV.sheet.game = id;
  }
  function gameSheetParts(id) {
    const a = libAppOf(id), g = S.library[id];
    const onPage = GAMEVIEWS.includes(TV.view) && TV.arg === id;
    const pinned = pins().includes(id);
    const m = mainItem(a);
    // Play is the big button on the page and on the tile, so the sheet doesn't repeat it. Setup
    // Options goes first instead (as in the desktop's "…" menu), marked while there's a new option.
    const fresh = g && canSetUpAgain(id) ? newPrepOpts(S.setup[id]).length : 0;
    const setupItem = g && canSetUpAgain(id) ? [{ label: t('Setup Options'), sub: t('Your copy and its options'), tag: fresh ? t('New option') : '', icon: 'disc', run: () => { closeSheet(); setTimeout(() => tvSetup(id), 250); } }] : [];
    const items = [
      ...(m && !m.play ? [m] : []),
      ...setupItem,
      // Start With at the top, as in the desktop's "…" menu (a game with Setup Options never has it):
      // only with two or more programs to pick.
      ...(startWithList(id).length ? [{ label: t('Start With'), sub: t('Pick which of its programs starts this time'), icon: 'play', run: () => { closeSheet(); setTimeout(() => window.startWith(id), 250); } }] : []),
      ...(g && changeEditionOk(id) ? [{ label: t('Change Edition…'), sub: t('Play another edition of it'), icon: 'swap', run: () => { closeSheet(); setTimeout(() => { const ed = editionsFor(id); if (ed) tvEdition(id, ed, true); }, 250); } }] : []),
      ...(TV.view !== 'game' || !onPage ? [{ label: t('Game page'), sub: a.game ? tf('Based on {game}', { game: a.game }) : '', icon: 'page', run: () => go('game', id) }] : []),
      { label: pinned ? t('Unpin from Home') : t('Pin to Home'), sub: pinned ? t('It comes off your Home row') : t('Keep it on Home, in the order you like'), icon: 'pin', run: () => togglePin(id) },
      ...(pinned && TV.view === 'home' && homePinned() && $(`.tv-dk[data-dock="${CSS.escape(id)}"]`, stage()) ? [{ label: t('Move'), sub: t('Change where it sits on Home'), icon: 'move', run: () => startSort(id) }] : []),
      ...(TV.view === 'game' && onPage && verGroup(a) ? [{ label: tn(verGroup(a).list.length, '1 version', '{n} versions'), sub: t('Pick which one this page is for'), icon: 'layers', run: () => pickVersion(id) }] : []),
      ...(byId(id) && !byId(id).custom ? [window.isHidden(id) ? { label: t('Show in Catalog'), sub: t('It shows in the Catalog and on Home again'), icon: 'search', run: async () => { closeSheet(); await window.unhideGame(id); draw(true); } } : { label: t('Hide from Catalog'), sub: t('It won\'t show in the Catalog or on Home'), icon: 'stop', run: async () => { closeSheet(); await window.hideGame(id); draw(true); } }] : []),
      // An iPhone's game is an app of its own on the Home Screen: its saves, files, pictures and
      // settings are out of reach from here, so those are left out there.
      ...(g && !ios() ? [
        { gap: true, label: t('Saves'), sub: t('Back them up, or restore an older one'), icon: 'save', run: () => go('gsaves', id) },
        ...(hasSettings(id) || looksHere() ? [{ label: t('Game settings'), sub: t('Its own settings, and shaders'), icon: 'gear', run: () => go('gsettings', id) }] : []),
        { label: t('Screenshots'), icon: 'shot', run: async () => { await loadAllShots(); go('shots', id); } },
        ...(S.mods[id] && S.mods[id] !== 'loading' ? [{ label: t('Mods'), icon: 'puzzle', run: () => go('mods', id) }] : []),
        ...(S.running.has(id) ? [{ label: t('Close the game'), sub: t('Anything you haven\'t saved is lost'), icon: 'stop', run: () => invoke('stop', { id }) }] : []),
        // No Add to desktop on a Mac: the shortcut the launcher makes is Linux's .desktop file, which a Mac ignores.
        ...(S.steam || S.os !== 'macos' ? [{ gap: true, ...(S.steam ? { label: t('Add to Steam'), sub: t('With its art'), icon: 'steam', run: () => addToSteam(id, false) } : { label: t('Add to desktop'), sub: t('A shortcut that starts it'), icon: 'desk', run: async () => { try { await invoke('desktop_shortcut', { id }); toast(tf('{name} is on your desktop.', { name: g.name })); } catch (e) { fail(e); } } }) }] : []),
        ...(S.steam && S.os !== 'macos' ? [{ label: t('Add to desktop'), sub: t('A shortcut that starts it'), icon: 'desk', run: async () => { try { await invoke('desktop_shortcut', { id }); toast(tf('{name} is on your desktop.', { name: g.name })); } catch (e) { fail(e); } } }] : []),
        ...(S.account && S.account.signedIn ? [{ label: cloudOn(g) ? t('Turn off cloud saves') : t('Turn on cloud saves'), sub: cloudOn(g) ? t('Its saves stay on this PC from now on') : t('Its saves go to your account after you play'), icon: 'cloud', run: async () => { try { S.library[id] = await invoke('saves_cloud', { id, on: !cloudOn(g) }); toast(cloudOn(g) ? t('Cloud saves are off for it. What\'s in the cloud stays there.') : t('Cloud saves are on for it.')); } catch (e) { fail(e); } } }] : []),
        ...(window.tvBetaItem && window.tvBetaItem(id) ? [window.tvBetaItem(id)] : []),
        // The same switch as the game's Manage tab on the desktop, and the same skip list under Settings.
        ...(!g.local && window.autoUpdates ? [(() => { const on = window.autoUpdates(id); return { label: on ? t('Turn off automatic updates') : t('Update automatically'), sub: on ? t('Updates wait for you in Downloads') : t('Installs new releases as soon as the launcher finds them. Your saves are backed up first.'), icon: 'refresh', run: async () => { await window.toggleAutoUpdate(id); draw(true); } }; })()] : []),
        ...(!g.local && window.holdItem ? [(() => { const on = window.holdItem(id)[0]?.check; return { label: on ? t('Resume Updates') : t('Pause Updates'), sub: on ? ((S.held || {})[id] ? tf('{v} is out', { v: S.held[id] }) : t('It updates like the rest again')) : t('It stays on the version it has'), icon: 'pause', run: async () => { await window.toggleHold(id); draw(true); } }; })()] : []),
        { label: t('Older releases'), sub: t('Go back to an older one, or forward again'), icon: 'history', run: () => versionsSheet(id) },
        ...(twoBuilds(id) ? [{ changeBuild: true, label: t('Change Build…'), sub: t('The Linux build, or the Windows one through Proton'), icon: 'swap', run: () => { closeSheet(); setTimeout(() => changeBuild(id), 250); } }] : []),
        { label: t('Open its folder'), sub: g.path, icon: 'folder', run: () => invoke('open_folder', { id }).catch(fail) },
        ...(!S.running.has(id) && window.hasOwnPlaytime(id) ? [{ label: t('Reset Play Time'), sub: t('Its play time on this PC starts again from zero'), icon: 'history', run: () => { closeSheet(); setTimeout(() => window.resetPlaytime(id), 250); } }] : []),
      ] : []),
      ...(g ? [
        // As the desktop's Troubleshoot menu: about its listing, so it goes to us (no_reports too).
        ...(window.sendWrongInfo ? [{ label: t('Report Wrong Game Info'), sub: t('Its console, art, About or name is wrong'), icon: 'wrench', run: () => { closeSheet(); setTimeout(() => wrongInfoTV(id), 250); } }] : []),
        ...(g.inside && !S.jobs[id] ? [{ gap: true, label: t('Add Game Files'), sub: t('Your own copy of the game, or anything else it reads'), icon: 'folder', run: () => window.iosGames.addFiles(id) }] : []),
        ...(!S.running.has(id) && !S.jobs[id] && !S.uninstalling.has(id) ? [{ gap: true, label: t('Uninstall'), sub: ios() ? '' : t('Take it off this PC'), icon: 'bin', cls: 'danger', run: () => tvUninstall(id) }] : []),
      ] : []),
    ];
    const st = S.running.has(id) ? t('Playing now') : g ? timeLine(g) : a.game ? tf('Based on {game}', { game: a.game }) : '';
    const head = `<div class="tv-sh-head">${a.cover ? `<img src="${esc(media(thumbOf(a.cover, 400)))}" alt="">` : ''}<div><b>${esc(a.name)}</b>${st ? `<span>${esc(st)}</span>` : ''}</div></div>`;
    return { title: a.name, items, head };
  }
  // Report Wrong Game Info with the controller: what's wrong as a sheet, then a note to type if the
  // player wants one. The same report as the desktop form (beta.js sendWrongInfo).
  async function wrongInfoTV(id) {
    const list = window.WRONG_INFO || [];
    const i = await window.tvAsk(t('What\'s wrong?'), list.map(([, n]) => ({ label: t(n) })).concat([{ label: t('Cancel'), icon: 'close', gap: true }]));
    if (i == null || i < 0 || i >= list.length) return;
    const note = await window.tvType({ title: t('Report Wrong Game Info'), hint: t('What it shows, and what it should be. Optional.'), max: 1800 });
    if (note == null) return;
    try { await window.sendWrongInfo({ game: id, what: list[i][0], note }); toast(t('Sent. Thanks, we\'ll check the listing.')); } catch (e) { fail(e); }
  }
  async function togglePin(id) {
    const now = pins(), on = now.includes(id);
    const next = on ? now.filter((x) => x !== id) : now.concat(id);
    const first = !on && !now.length && !homePinned();
    await saveUi(first ? { tv_pins: next, tv_home: 'pinned' } : { tv_pins: next });
    const name = libAppOf(id).name;
    toast(on ? tf('{name} is off your Home row.', { name }) : first ? tf('{name} is pinned. Home now shows your pinned games; Settings switches it back.', { name }) : tf('{name} is pinned to Home.', { name }));
    if (TV.view === 'home') { TV.focusKey = 'c:' + id; draw(true); }
  }
  // Moving a pinned game along the dock: left and right move it, A keeps it there, B puts it back.
  function startSort(id) {
    TV.sort = { id, was: pins() };
    TV.focusKey = 'c:' + id;
    sfx('select');
    draw(true);
  }
  function sortMove(dir) {
    const list = pins(), i = list.indexOf(TV.sort.id), j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    // The others slide aside instead of jumping (where each was, to where it is).
    const before = {};
    for (const e of $$('.tv-dk', stage())) before[e.dataset.dock] = e.getBoundingClientRect().left;
    S.settings.ui = Object.assign({}, S.settings.ui, { tv_pins: list });
    TV.focusKey = 'c:' + TV.sort.id;
    draw(true);
    for (const e of $$('.tv-dk', stage())) {
      const dx = (before[e.dataset.dock] ?? 0) - e.getBoundingClientRect().left;
      if (dx) e.animate([{ translate: `${dx / (TV.k || 1)}px 0` }, { translate: '0 0' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    sfx('move');
  }
  async function endSort(keep) {
    const s0 = TV.sort;
    TV.sort = null;
    if (keep) await saveUi({ tv_pins: pins() });
    else S.settings.ui = Object.assign({}, S.settings.ui, { tv_pins: s0.was });
    sfx(keep ? 'select' : 'back');
    TV.focusKey = 'c:' + s0.id;
    draw(true);
  }
  // Uninstall, from a controller: the same choices as on the desktop.
  function tvUninstall(id) {
    const g = S.library[id];
    // Already on its way out: a second press would only fail once the first one is done.
    if (!g || S.uninstalling.has(id)) return;
    if (S.running.has(id)) return toast(t('Close the game first.'), true);
    // keep: a copy of its saves first, as the desktop's tick does (on unless the player picks the
    // item that deletes them too).
    const run = (del, keep = true) => async () => {
      if (S.uninstalling.has(id)) return;
      S.uninstalling.add(id);
      draw(true);
      let r = {};
      try { r = (await invoke('uninstall', { id, deleteFiles: del, keepSaves: keep })) || {}; } catch (e) { S.uninstalling.delete(id); await refreshState(); draw(true); return fail(e); }
      S.uninstalling.delete(id);
      if (window.usageUninstall) window.usageUninstall(id);
      if (window.keepOut) await window.keepOut(id);
      delete S.updates[id];
      if (TV.sizes && TV.sizes.sizes) delete TV.sizes.sizes[id];
      await refreshState();
      render(true);
      if (r.left) toast(tf('{name} is uninstalled, but a few of its files are still in use and stayed in {path}. Close whatever is using them (or restart), then delete that folder.', { name: g.name, path: r.path }), true);
      else if (del && r.kept && r.saves_stuck) toast(tf('{name} is uninstalled, but its folder stayed: a copy of its saves couldn\'t be made first. It\'s in {path}.', { name: g.name, path: r.path }), true);
      else toast(tf('{name} is uninstalled.', { name: g.name }));
      if (r.saves_kept) toast(t('A copy of its saves is kept. Install it again and put them back from its Saves tab.'));
      draw(true);
    };
    const own = ownFolder(g);
    sheet(tf('Uninstall {name}?', { name: g.name }), [
      { label: t('Keep it'), sub: t('Nothing changes'), icon: 'chevL', run: () => {} },
      // An iPhone's game inside the launcher keeps its saves with it. One on the Home Screen only leaves
      // the Library, and nothing of it is the launcher's to keep or delete.
      ...(g.inside ? [{ label: t('Uninstall, Keep Saves'), sub: t('They\'re there again if you get it back'), icon: 'bin', run: run(true) },
        { label: t('Uninstall and Delete Saves'), sub: t('The files you added go too'), icon: 'bin', cls: 'danger', run: run(true, false) }]
        : ios() ? [{ label: t('Uninstall'), icon: 'bin', cls: 'danger', run: run(false) }] : own
        ? [{ label: t('Uninstall and delete its folder'), sub: tf('{path}. A copy of its saves is kept first.', { path: g.path }), icon: 'bin', cls: 'danger', run: run(true) },
          { label: t('Delete its folder and its saves'), sub: tf('{path}, with the saves and settings inside it', { path: g.path }), icon: 'bin', cls: 'danger', run: run(true, false) },
          { label: t('Uninstall, keep its folder'), sub: staysInLibrary(id) ? t('Its files stay, and it stays in your Library under Not Installed') : t('It comes out of your Library and its files stay'), icon: 'folder', run: run(false) }]
        : [{ label: t('Uninstall'), sub: tf('Its folder stays where it is: {path}', { path: g.path }), icon: 'bin', cls: 'danger', run: run(false) }]),
    ]);
  }

  // The versions of a game: pick one and its page takes this one's place.
  function pickVersion(id) {
    const a = byId(id), g = verGroup(a);
    if (!g) return;
    const why = pickWhy(g);
    const items = g.list.map((v) => ({
      // The project's name, not the game's: the list is there to tell the versions apart.
      label: recompName(v),
      // Why the site recommends it, on the Recommended line.
      sub: [v.id === g.pick ? (why ? `${t('Recommended')}: ${why}` : t('Recommended')) : '', packLine(v), S.library[v.id] ? t('Installed') : '', v.author, v.adds, v.downloads ? tf('{n} downloads', { n: fmtN(v.downloads) }) : ''].filter(Boolean).join(' · '),
      icon: v.id === id ? 'check' : 'layers',
      run: () => {
        if (v.id === TV.arg) return;
        TV.arg = v.id;
        TV.enter = 'in';
        TV.scrollY = 0;
        TV.focusKey = 'g-vers';
        sfx('select');
        draw();
        const vb = $('[data-key="g-vers"]', root);
        if (vb) focus(vb, true);
      },
    }));
    sheet(tf('{n} versions of {game}', { n: g.list.length, game: g.name }), items, 'tv-versheet');
    TV.sheet.vers = true;
    const at = g.list.findIndex((v) => v.id === id);
    const el = $(`.tv-sheet:not(.out) [data-sheet="${Math.max(0, at)}"]`, root);
    if (el) focus(el, true);
  }
  // A question as a sheet, for app.js (cloud saves before Play): resolves to the pick, or -1.
  // `head`: text over the choices (escaped already), in the wide sheet that has room for it.
  window.tvAsk = (title, items, head) => new Promise((res) => {
    if (!TV.on) return res(null);
    let done = false;
    const fin = (v) => { if (!done) { done = true; res(v); } };
    sheet(title, items.map((x, i) => ({ ...x, run: () => fin(i) })), head ? 'sreq' : '', head);
    TV.sheet.onClose = () => setTimeout(() => fin(-1), 0);
    packStop($('.tv-packs', topSheet()));
  });
  // The games in the question before a pack installs. A list that goes on past its edge is a stop
  // above the buttons: up and down scroll it, and let go at its ends. A short one is only text.
  function packStop(box) {
    const list = box && $('.tv-pack', box);
    if (!list || list.scrollHeight <= list.clientHeight + 4) return;
    box.dataset.f = '';
    box.dataset.key = 'sheet:list';
    listEdge(list);
    TV.sheet.keys = (b, cur) => {
      if (cur !== box || (b !== 'up' && b !== 'down') || !listScroll(list, b === 'down' ? 1 : -1)) return false;
      sfx('move');
      return true;
    };
  }
  // Where such a list is: its rail, and its last rows fading while there's more below.
  function listEdge(list) {
    railFor(list);
    list.classList.toggle('fades', list.scrollHeight - list.clientHeight - list.scrollTop > 2);
  }
  // Signing in from the couch: a QR code for a phone, and the code to type.
  window.tvSignIn = (s) => {
    if (!TV.on) return null;
    TV.sheet = { items: [{ label: t('Cancel') }], prev: (focused() || {}).dataset?.key, onClose: () => s.onClose && s.onClose() };
    const el = document.createElement('div');
    el.className = 'tv-sheet tv-signin';
    el.innerHTML = `<div class="tv-sheet-in"><h3>${esc(t('Sign in with your phone'))}</h3><div class="tv-signin-two"><div class="tv-qr">${s.qr}</div><div><p>${esc(t('Scan the code with your phone, or go to recomplauncher.com/activate and type:'))}</p><div class="tv-code">${esc(s.code)}</div><p class="tv-wait" data-st>${esc(t('Waiting for you to sign in…'))}</p></div></div>
      <button type="button" class="tv-item" data-f data-key="sheet:0" data-sheet="0"><span class="k">${esc(t('Cancel'))}</span></button></div>`;
    stage().append(el);
    focus($('[data-sheet="0"]', el), true);
    sfx('open');
    return {
      say: (m) => { const p = $('[data-st]', el); if (p) p.textContent = m; },
      close: (quiet) => { if (quiet && TV.sheet) TV.sheet.onClose = null; if (topSheet() === el) closeSheet(); },
    };
  };
  // A sheet is open: a notice from app.js waits until it's answered (libraryUnsavedNotice).
  window.tvSheetOpen = () => !!TV.sheet;
  // The sheet on top (the file browser can be over the setup sheet).
  const topSheet = () => $$('.tv-sheet:not(.out)', root).pop();
  function closeSheet() {
    if (TV.sheet && TV.sheet.browse) return tbClose(null);
    if (TV.sheet && TV.sheet.onClose) TV.sheet.onClose();
    const el = topSheet();
    if (el) { el.classList.add('out'); setTimeout(() => el.remove(), 200); }
    const prev = TV.sheet && TV.sheet.prev;
    TV.sheet = null;
    const back = prev && $(`.tv-stage:not(.leaving) > :not(.tv-sheet) [data-key="${CSS.escape(prev)}"]`, root);
    if (back) focus(back, true);
  }

  // ---------- picking a file or folder with a controller ----------
  // The launcher's own browser, full screen: places on the left, the folder on the right. A opens or
  // picks, B goes up a folder (and leaves at the top), X uses the open folder, Y opens Options: copy
  // or cut what's focused, paste it into the open folder, or jump to places.
  const TB = { el: null };
  window.tvBrowse = async (opts) => {
    let places;
    try { places = await invoke('fs_places'); } catch (e) { return null; }
    if (TB.el) tbClose(null);
    return new Promise((resolve) => {
      const el = document.createElement('div');
      el.className = 'tv-sheet tv-browse';
      stage().append(el);
      Object.assign(TB, { el, opts, places, path: '', list: null, games: {}, resolve, prevSheet: TV.sheet, prevKey: (focused() || {}).dataset?.key, n: 0, menu: null, busy: '' });
      sfx('open');
      tbGo(fbStart(opts, places));
    });
  };
  // F5 while the file browser is open: its folder, as it is now, with the same item lit. Not while
  // its menu is up or it copies something: those draw it again themselves.
  window.tvBrowseRefresh = () => {
    if (!TB.el) return false;
    if (!TB.menu && !TB.busy) tbAgain((focused() || {}).dataset?.key);
    return true;
  };
  // A folder that's opening is read as it is now anyway: asking for this one would call it off.
  function tbAgain(key) { if (!TB.opening) tbGo(TB.path, key); }
  function tbClose(v) {
    if (!TB.el) return;
    const el = TB.el, resolve = TB.resolve;
    TB.el = null;
    el.classList.add('out');
    setTimeout(() => el.remove(), 200);
    TV.sheet = TB.prevSheet || null;
    const back = TB.prevKey && $(`.tv-stage [data-key="${CSS.escape(TB.prevKey)}"]:not(.tv-browse *)`, root);
    if (back) focus(back, true);
    resolve(v);
  }
  async function tbGo(path, keepKey) {
    if (!TB.el || !path) return;
    const n = ++TB.n;
    TB.opening = true;
    let v;
    try { v = await invoke('fs_list', { path }); } catch (e) { v = { path, parent: null, entries: [], denied: true, games: {} }; }
    if (!TB.el || n !== TB.n) return;
    TB.opening = false;
    if (!v) v = { path, parent: null, entries: [], denied: true, games: {} };
    const from = TB.path;
    Object.assign(TB, { list: v, games: v.games || {}, path: v.path });
    tbDraw(keepKey || (from && from.startsWith(v.path) && from !== v.path ? 'tb:e:' + from : null));
  }
  function tbPick(p) {
    if (!p) return;
    fbRemember(TB.opts, TB.opts.directory ? p : TB.path);
    sfx('select');
    tbClose(p);
  }
  function tbDraw(focusKey) {
    const el = TB.el, o = TB.opts, P = TB.places;
    const items = [];
    const item = (key, html, run, cls = '') => { items.push({ run }); return `<button type="button" class="tv-item ${cls}" data-f data-key="${esc(key)}" data-sheet="${items.length - 1}">${html}</button>`; };
    const place = (p) => item('tb:p:' + p.path, `${svg(p.kind === 'drive' ? 'disk' : p.kind === 'games' ? 'disc' : 'folder', 24)}<span class="k">${esc(p.kind === 'drive' ? tf('Drive {name}', { name: p.name }) : ['desktop', 'documents', 'downloads', 'home'].includes(p.kind) ? t(p.name) : p.name)}${p.kind === 'drive' && p.total ? `<small>${esc(tf('{free} free', { free: fmtB(p.free) }))}</small>` : ''}</span>`, () => tbGo(p.path), TB.path === p.path ? 'on' : '');
    const sec = (title, list) => (list.length ? `<h4>${esc(title)}</h4>${list.map(place).join('')}` : '');
    const pins = fbPins().map((p) => ({ path: p, name: p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p, kind: 'folder' }));
    const side = sec(t('Pinned'), pins) + sec(t('Your game folders'), P.games) + sec(t('Quick access'), P.quick) + sec(t('Drives'), P.drives) + sec(t('Game library'), P.library);
    const L = TB.list || { entries: [] };
    const rows = L.entries.filter((e) => fbTakes(o, e));
    const list = L.denied ? `<p class="tv-empty">${esc(t('This folder can\'t be opened.'))}</p>`
      : !rows.length ? `<p class="tv-empty">${esc(o.directory ? t('No folders in here. Use this one, or go up.') : t('Nothing you can pick in here.'))}</p>`
        : rows.slice(0, 400).map((e) => {
          const g = TB.games[e.path];
          const icon = e.dir ? (e.kind === 'game' ? 'disc' : 'folder') : g || e.kind === 'disc' ? 'disc' : 'file';
          const folder = e.dir && !fbProgramBundle(o, e);
          return item('tb:e:' + e.path, `${svg(icon, 24)}<span class="k">${esc(e.name)}${g ? `<small class="tb-game">${esc(g.name)}</small>` : !e.dir && e.size ? `<small>${esc(fmtB(e.size))}</small>` : ''}</span>${folder ? svg('chevR', 22) : ''}`, () => (folder ? tbGo(e.path) : tbPick(e.path)), g ? 'has' : '');
        }).join('');
    const refresh = item('tb:refresh', `${svg('refresh', 24)}<span class="k">${esc(t('Refresh'))}</span>`, () => tbAgain('tb:refresh'));
    const useHere = o.directory ? item('tb:use', `<span class="k">${esc(t('Use this folder'))}<small>${esc(TB.path)}</small></span>`, () => tbPick(TB.path), 'main') : '';
    // Options (Y) on what's focused: copy or cut it, paste what was copied into this folder.
    let menu = '';
    const M = TB.menu;
    if (M) {
      const mi = (key, label, sub, run) => item('tb:m:' + key, `<span class="k">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>`, run);
      const name = M.path ? M.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '';
      const into = TB.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || TB.path;
      // Rust says what can be cut or copied (files::Guard): nothing in ~/.local and the like moves,
      // since that pulls Steam out from under itself, and Steam's folder isn't copied whole.
      const entry = M.path ? L.entries.find((e) => e.path === M.path) : null;
      menu = `<div class="tb-menu"><h3>${esc(t('Options'))}</h3>${name ? `<p>${esc(name)}</p>` : ''}${[
        entry && entry.copy ? mi('copy', t('Copy'), t('Then paste it into another folder'), () => { TB.clip = { path: M.path, cut: false, name }; tbMenuClose(); toast(tf('{name} copied. Open a folder and press Y to paste it.', { name })); }) : '',
        entry && entry.cut ? mi('cut', t('Cut'), t('Move it to another folder'), () => { TB.clip = { path: M.path, cut: true, name }; tbMenuClose(); toast(tf('{name} cut. Open a folder and press Y to paste it.', { name })); }) : '',
        TB.clip && !L.denied ? mi('paste', TB.clip.cut ? t('Move Here') : t('Paste Here'), tf('{name} into {folder}', { name: TB.clip.name, folder: into }), () => tbPaste()) : '',
        mi('places', t('Places'), t('Your folders and drives'), () => { TB.menu = null; tbDraw(); const p = $('.tb-side .tv-item.on', el) || $('.tb-side .tv-item', el); if (p) focus(p); }),
      ].join('')}</div>`;
    }
    // Redrawn in place (the Options menu, a paste): both lists stay where they were scrolled to.
    const keep = TB.path === TB.drawn ? [$('.tb-side', el), $('.tb-list', el)].map((x) => (x ? x.scrollTop : 0)) : null;
    TB.drawn = TB.path;
    el.innerHTML = `<div class="tb-in"><aside class="tb-side">${side}</aside><section class="tb-main"><div class="tb-head"><h2>${esc(o.title || t('Choose'))}</h2><p class="${TB.busy ? 'tb-busy' : ''}">${esc(TB.busy || TB.path)}</p></div>${useHere}${refresh}<div class="tb-list">${list}</div></section></div>${menu}
      ${hints(M ? [['A', t('Select')], ['B', t('Back')]] : [['A', t('Open')], ['B', L.parent ? t('Up a folder') : t('Back')]].concat(o.directory ? [['X', t('Use this folder')]] : [], [['Y', t('Options')]]))}`;
    TV.sheet = {
      items, keep: true, browse: true, prev: TB.prevKey,
      back: () => { if (TB.menu) { tbMenuClose(); return true; } if (TB.list && TB.list.parent) tbGo(TB.list.parent); else tbClose(null); return true; },
      keys: (name, cur) => {
        if (TB.menu) {
          // Up and down stay in the menu; A picks, B closes it.
          if (name === 'up' || name === 'down') {
            const its = $$('.tb-menu .tv-item', el), n = its[its.indexOf(cur) + (name === 'down' ? 1 : -1)];
            if (n) { focus(n); sfx('move'); }
            return true;
          }
          return !['a', 'b'].includes(name);
        }
        if (name === 'x' && o.directory) { tbPick(TB.path); return true; }
        if (name === 'y') {
          const f = focused(), k = (f && f.dataset.key) || '';
          TB.menu = { path: k.startsWith('tb:e:') ? k.slice(5) : '', back: k };
          sfx('open'); tbDraw();
          return true;
        }
        // The bumpers and Menu would switch pages under it: they do nothing here.
        return ['lb', 'rb', 'menu', 'x'].includes(name);
      },
    };
    if (keep) { const [a, b] = [$('.tb-side', el), $('.tb-list', el)]; if (a) a.scrollTop = keep[0]; if (b) b.scrollTop = keep[1]; }
    requestAnimationFrame(() => { railFor($('.tb-list', el)); railFor($('.tb-side', el)); });
    const f = (M && $('.tb-menu .tv-item', el)) || (focusKey && $(`[data-key="${CSS.escape(focusKey)}"]`, el)) || $('.tb-list .tv-item', el) || $('.tb-main .tv-item', el) || $('.tb-side .tv-item', el);
    if (f) focus(f, true);
  }
  function tbMenuClose() {
    const back = TB.menu && TB.menu.back;
    TB.menu = null;
    sfx('back');
    tbDraw(back);
  }
  // Paste what was copied or cut into the open folder; a big disc image takes a while.
  async function tbPaste() {
    const c = TB.clip, dir = TB.path;
    if (!c || !dir) return;
    TB.menu = null;
    TB.busy = c.cut ? tf('Moving {name}…', { name: c.name }) : tf('Copying {name}…', { name: c.name });
    tbDraw();
    try {
      const to = await invoke('fs_paste', { from: c.path, toDir: dir, cut: c.cut });
      if (c.cut) TB.clip = null;
      TB.busy = '';
      toast(c.cut ? tf('Moved {name} here.', { name: c.name }) : tf('Copied {name} here.', { name: c.name }));
      if (TB.el) tbGo(TB.path, 'tb:e:' + to);
    } catch (e) {
      TB.busy = '';
      fail(e);
      if (TB.el) tbDraw();
    }
  }

  // ---------- setting a game up with the player's copy, full screen ----------
  const TS = { id: null, stage: 'steps', step: '', steps: {}, q: [], at: 0, path: '', extras: false, result: null, err: '' };
  async function tvSetup(id) {
    if (TS.id && TS.stage === 'run' && TS.id !== id) return toast(t('Finish the setup that\'s running first.'));
    if (TS.id !== id) setupOpened(id);
    const activeJob = S.setupJobs && (S.setupJobs[id] || S.setupJobs[parentId(id)]);
    if (activeJob) {
      if (TV.sheet) closeSheet();
      Object.assign(TS, {
        id,
        upd: false,
        stage: 'run',
        step: activeJob.step || 'read',
        steps: jobSteps(activeJob),
        q: [],
        at: Date.now(),
        path: activeJob.copy || '',
        extras: !!activeJob.extras,
        result: null,
        err: '',
      });
      tsDraw();
      sfx('open');
      return;
    }
    // A game in several editions asks which one the player has first, as the desktop's window does.
    const ed = editionsFor(id);
    if (ed && !shownEditionId(ed.rid, ed.lead)) return tvEdition(id, ed, false);
    if (S.setup[id] === undefined || S.setup[id] === 'loading') await loadSetup(id);
    const su = S.setup[id];
    if (!su || !su.needs) return toast(t('This game asks for your copy itself the first time it starts.'));
    if (TV.sheet) closeSheet();
    // The same steps as the desktop window (setup-steps.js), as items for the controller.
    Object.assign(TS, { id, stage: 'steps', named: { at: 0 }, step: '', steps: {}, q: [], at: 0, path: '', extras: false, result: null, err: '', uerr: '', upd: false });
    tsDraw();
    sfx('open');
  }
  // Which edition the player has (or, from Change Edition, plays from now on) as a sheet: each with
  // its console and name, and what switching drops said above them. Picking one goes on to its setup.
  function tvEdition(id, ed, changing) {
    if (TV.sheet) closeSheet();
    const cur = changing ? shownEditionId(ed.rid, ed.lead) : '', warn = changing ? editionWarn(id, ed) : '';
    const head = `<h3>${esc(changing ? t('Change Your Edition') : t('Which Edition Do You Have?'))}</h3><p class="tv-sh-p">${esc(t('Pick the edition you own: Easy Setup asks for its file next.'))}</p>${warn ? `<p class="tv-sh-p ed-warn">${esc(warn)}</p>` : ''}`;
    sheet('', ed.list.map((g) => ({
      label: originName(g.console || g.origin) || g.name,
      sub: [g.name, g.id === cur ? t('Your edition') : ''].filter(Boolean).join(' · '),
      icon: g.id === cur ? 'check' : 'disc',
      run: async () => {
        if (g.id === cur) return;
        const next = await keepEdition(id, ed, g.id);
        if (!next) return;
        if (next !== id && TV.arg === id) TV.arg = next;
        draw(true);
        tvSetup(next);
      },
    })), 'tv-ask tv-edsheet', head);
    const at = ed.list.findIndex((g) => g.id !== cur);
    const el = $(`.tv-sheet:not(.out) [data-sheet="${Math.max(0, at)}"]`, root);
    if (el) focus(el, true);
  }
  // An update that needs a new build (update-build.js on the desktop): the options it added and
  // Build Now asked first, then the build on this screen, and the game starts when it's done.
  async function tvUpdateBuild(id) {
    if (S.setupJobs && (S.setupJobs[id] || S.setupJobs[parentId(id)])) return tvSetup(id);
    if (TS.id && TS.stage === 'run' && TS.id !== id) return toast(t('Finish the setup that\'s running first.'));
    let su = S.setup[id];
    if (su === undefined || su === 'loading') {
      await loadSetup(id);
      su = S.setup[id];
      if (SETUP_ERRORS[id]) return fail(SETUP_ERRORS[id]);
    }
    const a = byId(id) || { name: (S.library[id] || {}).name || id };
    const answers = {};
    for (const o of newPrepOpts(su)) {
      const sub = o.license && o.license.name ? tf('Accepts the {license}', { license: o.license.name }) : '';
      // The option's name is in the title: Big Picture shows the title and the buttons only.
      const v = await ask(tf('New in {name}: {option}', { name: a.name, option: o.label }), o.note ? `<p>${esc(o.note)}</p>` : '',
        [{ label: t('Not now'), v: 'off', focus: true }, { label: t('Turn on'), sub, icon: 'check', v: 'on', main: true }]);
      if (v === null) return;
      answers[o.id] = v === 'on';
    }
    // Build Again After Updates, as on the desktop: the same switch as the game's settings. Its
    // choice flips it and asks again, so the sheet shows the new state. After a flip the focus stays
    // on it, so a second A flips it back instead of starting the build.
    let go = 'auto', flipped = false;
    // What the desktop window says, over the choices.
    const head = `<h3>${esc(t('Finish the Update'))}</h3><p class="tv-sreq-p">${esc(updLead(a, su, S.library[id] || {}))}</p><p class="tv-sreq-p">${esc(t('Your saves and settings stay as they are.'))}</p>`;
    while (go === 'auto') {
      const auto = su.rebuilds ? [{ label: t('Build Again After Updates'), sub: t('Next time, it builds in the background right after the update downloads.'), tag: buildsAfterUpdate(id) ? t('On') : t('Off'), v: 'auto', focus: flipped }] : [];
      const list = [{ label: t('Build Now'), sub: t('The game starts when it\'s done.'), icon: 'check', v: 'build' }, ...auto, { label: t('Not now'), v: null }];
      const i = await window.tvAsk(t('Finish the Update'), list, head);
      go = i == null || i < 0 ? null : list[i].v;
      if (go === 'auto') { await toggleRebuildAfterUpdate(parentId(id)); flipped = true; }
    }
    if (go !== 'build') return;
    if (Object.keys(answers).length) {
      TS.optsSaving = invoke('set_prepare_opts', { id, opts: answers }).catch(fail);
      for (const o of su.prepare_options || []) if (o.id in answers) { o.on = answers[o.id]; o.new = false; }
    }
    if (prepBlocked(su)) return toast(prepReq());
    if (TS.id !== id) setupOpened(id);
    if (TV.sheet) closeSheet();
    Object.assign(TS, { id, upd: true, stage: 'run', named: { at: 0 }, step: '', steps: {}, q: [], at: 0, path: '', extras: false, result: null, err: '', uerr: '' });
    sfx('open');
    tsBegin(su.kept ? '' : (su.copy || ''), true);
  }
  window.tvUpdateBuild = tvUpdateBuild;
  function tsDraw() {
    const st = stage();
    if (!st || !TS.id) return;
    if (TS.stage !== 'run') { clearInterval(TS.tick); TS.tick = 0; }
    const id = TS.id, a = byId(id) || { name: (S.library[id] || {}).name || id }, su = S.setup[id] || {};
    let el = $('.tv-setup:not(.out)', st);
    const prevKey = (focused() || {}).dataset?.key;
    if (!el) { el = document.createElement('div'); el.className = 'tv-sheet tv-setup'; st.append(el); }
    const stepsScroll = $('.ss-scroll', el)?.scrollTop || 0;
    const cov = a.cover ? media(thumbOf(a.cover, 400)) : '';
    const med = (state) => `<div class="tv-media">${gameMediaHtml(a, state)}</div>`;
    let items = [], body = '';
    const it = (label, sub, run, cls = '') => { items.push({ run }); const i = items.length - 1; return `<button type="button" class="tv-item ${cls}" data-f data-key="ts:${i}" data-sheet="${i}"><span class="k">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span></button>`; };
    if (TS.stage === 'steps') {
      body = stepsShell(id, su, TS.named, a, true);
      // NVIDIA DLSS, when this game wants it: fetched with its progress in the row, as on the desktop.
      setTimeout(() => runtimeFetch(id, TS.named, () => { if (TS.id === id && TS.stage === 'steps') tsDraw(); }), 0);
      setTimeout(() => stepsCopySync(id, TS.named, () => { if (TS.id === id && TS.stage === 'steps') tsDraw(); }), 0);
    } else if (TS.stage === 'run') {
      const { order, sub } = tsLines();
      const names = { read: N_('Reading your copy'), verify: N_('Checking your copy'), extras: N_('Getting the extras'), setup: N_('Setting it up') };
      const s = TS.steps, cur = order.indexOf(TS.step);
      if (!TS.tick) TS.tick = setInterval(tsTick, TS_TICK);
      const fill = (k, i) => (i < cur ? 100 : i === cur ? Math.round(((s[k] && s[k].pct) || 0) * 100) : 0);
      const weight = { read: 5, verify: TS.extras ? 70 : 80, extras: 15, setup: 10 };
      let tot = 0, have = 0;
      order.forEach((k, i) => { tot += weight[k]; have += weight[k] * fill(k, i) / 100; });
      if (el.dataset.stage === 'run' && el.dataset.step === TS.step + order.length && $('.track', el)) {
        $('.pct', el).textContent = tf('{pct}%', { pct: Math.floor((have / tot) * 100) });
        $$('.tk', el).forEach((tk, i) => { $('u', tk).style.width = fill(order[i], i) + '%'; $('span', tk).textContent = sub[order[i]]; });
        return;
      }
      el.dataset.step = TS.step + order.length;
      body = `${med(cur <= 0 ? 'is-in' : 'is-busy')}<div class="tt"><div class="pct">${esc(tf('{pct}%', { pct: Math.floor((have / tot) * 100) }))}</div><p>${esc(tf('Setting up {name}', { name: a.name }))}</p></div>
        <div class="track" style="grid-template-columns:repeat(${order.length},minmax(0,1fr))">${order.map((k, i) => `<div class="tk${i > cur ? ' w' : i === cur ? ' now' : ''}"><i><u style="width:${fill(k, i)}%"></u></i><b>${esc(t(names[k]))}</b><span>${esc(sub[k])}</span></div>`).join('')}</div>
        <div class="two" style="margin-top:20px"><button type="button" class="tv-btn" data-f data-key="ts:0" data-sheet="0"><span>${esc(t('Run in Background'))}</span></button><button type="button" class="tv-btn" data-f data-key="ts:1" data-sheet="1"><span>${esc(t('Cancel Setup'))}</span></button></div>`;
      items = [
        { run: () => {
          TS.stage = 'bg';
          closeSheet();
          toast(tf('Setup for {name} will continue in the background.', { name: a.name }));
        } },
        { run: () => {
          invoke('setup_cancel', { id }).catch(() => {});
          if (S.setupJobs) delete S.setupJobs[id];
          TS.stage = 'cancelled';
          closeSheet();
          toast(tf('Setup for {name} was cancelled.', { name: a.name }));
        } }
      ];
    } else if (TS.stage === 'ready' && TS.upd) {
      // The update's build is done: the game starts, as Play asked.
      closeSheet();
      setTimeout(() => play(id), 0);
      return;
    } else if (TS.stage === 'ready') {
      const r = TS.result || {};
      items = [{ run: () => play(id) }, { run: () => { if (TV.view === 'gsettings' && TV.arg === id) draw(true); else go('gsettings', id); } }];
      body = `${med('is-done')}<div class="tt"><span class="ok${r.verified ? '' : ' plain'}">${esc(r.text || t('Checked'))}</span><h2>${esc(t('Ready to play'))}</h2><p>${esc(tf('{name} is set up with your copy.', { name: a.name }))}</p></div>
        <div class="two"><button type="button" class="tv-btn main" data-f data-key="ts:0" data-sheet="0">${glyph('a', 'tv-keyg')}<span>${esc(t('Play'))}</span></button><button type="button" class="tv-btn" data-f data-key="ts:1" data-sheet="1"><span>${esc(t('Settings'))}</span></button></div>`;
    } else if (TS.stage === 'wrong') {
      const w = TS.wrong || {};
      items = [{ run: () => { TS.stage = 'steps'; TS.named = Object.assign({}, TS.named, { copy: '', busy: false }); setTimeout(tsDraw, 0); } }, { run: () => tsBegin(TS.path, true) }];
      body = `${med('ghost')}<div class="tt"><h2>${esc(t('This Looks Like Another Copy'))}</h2><p>${esc(tf('Your copy reads as {found}. This recomp is made for {want}.', { found: w.found || '', want: (w.want || []).join(', ') }))} ${esc(t('Another region or version of the game may not work with it.'))}</p></div>
        <div class="two"><button type="button" class="tv-btn main" data-f data-key="ts:0" data-sheet="0">${glyph('a', 'tv-keyg')}<span>${esc(t('Try another copy'))}</span></button><button type="button" class="tv-btn" data-f data-key="ts:1" data-sheet="1"><span>${esc(t('Use It Anyway'))}</span></button></div>`;
    } else {
      // Windows blocked its setup program: every copy would fail the same, so Close instead of
      // Try Another Copy, as on the desktop.
      const retry = setupFailRetry(TS.err);
      const back = () => { TS.stage = 'steps'; TS.named = Object.assign({}, TS.named, { copy: '', busy: false }); setTimeout(tsDraw, 0); };
      items = [{ run: retry ? back : closeSheet }];
      // Copy and Open Full Log: items like the rest, so A presses them.
      const runs = {
        copy: () => setupFailAct('copy', id, TS.err),
        open: () => setupFailAct('open', id, TS.err),
      };
      const button = (act, label) => {
        items.push({ run: runs[act] });
        const at = items.length - 1;
        return `<button type="button" class="tv-btn" data-f data-key="ts:fail-${act}" data-sheet="${at}"><span>${esc(label)}</span></button>`;
      };
      const failHtml = setupFailHtml(TS.err, { p: 'err', row: 'tv-logb', tail: 'tv-tail', button });
      body = `${med('ghost')}<div class="tt"><h2>${esc(setupFailTitle(TS.err))}</h2>${failHtml}</div><div class="two" style="grid-template-columns:1fr;width:520px"><button type="button" class="tv-btn main" data-f data-key="ts:0" data-sheet="0">${glyph('a', 'tv-keyg')}<span>${esc(retry ? t('Try another copy') : t('Close'))}</span></button></div>`;
    }
    el.dataset.stage = TS.stage;
    el.innerHTML = `${cov ? `<div class="glow" style="background-image:url('${cssUrl(cov)}')"></div>` : ''}${body}`;
    if (TS.stage === 'steps') {
      $('.ss-scroll', el).scrollTop = stepsScroll;
      // Each button of the steps is an item: A presses it. Keyed by what it does, so focus comes
      // back to the same one after the redraw.
      $$('[data-ss]', el).forEach((b) => {
        if (b.disabled) return;
        const at = items.length, act = b.dataset.ss, input = b.dataset.input || '';
        b.dataset.f = ''; b.dataset.key = `ss:${act}:${input}`; b.dataset.sheet = at;
        items.push({ run: () => tsStep(id, act, input) });
      });
      // The setup step's options: A turns one on or off, kept at once.
      $$('.su-opt', el).forEach((row) => {
        const box = $('input[data-popt]', row);
        const o = (su.prepare_options || []).find((x) => x.id === box?.dataset.popt);
        if (!o || box.disabled) return;
        const at = items.length;
        row.dataset.f = ''; row.dataset.key = 'po:' + o.id; row.dataset.sheet = at;
        // The item turns it on or off; the label's own click would tick the box a second time.
        row.addEventListener('click', (e) => e.preventDefault());
        items.push({ run: () => {
          o.on = !o.on;
          o.new = false;
          TS.optsSaving = invoke('set_prepare_opts', { id, opts: { [o.id]: o.on } }).catch(fail);
          tsDraw();
        } });
      });
      // An option's license, to read before turning it on.
      $$('.ss-opts a[data-url]', el).forEach((link) => {
        const at = items.length;
        link.dataset.f = ''; link.dataset.key = 'url:' + link.dataset.url; link.dataset.sheet = at;
        items.push({ run: () => invoke('open_url', { url: link.dataset.url }).catch(fail) });
      });
    }
    // B leaves: it keeps setup running in background. In the steps, B goes back a step first.
    TV.sheet = {
      items,
      keep: TS.stage !== 'ready',
      prev: TV.sheet ? TV.sheet.prev : prevKey,
      back: () => {
        if (TS.stage !== 'steps' || !(TS.named.at > 0)) return false;
        TS.named.at -= 1;
        sfx('back');
        tsDraw();
        return true;
      },
      onClose: () => {
        if (TS.stage === 'run') {
          toast(tf('Setup for {name} will continue in the background.', { name: a.name }));
        }
        if (TS.stage === 'ready') { forgetSetup(id); loadSetup(id); }
        setupClosed(id);
        TS.id = null;
        TS.upd = false;
        clearInterval(TS.tick); TS.tick = 0;
      }
    };
    // The same control again after a redraw; on a new step, its main button (Next or Set Up).
    const same = TS.stage === 'steps' && prevKey ? $$('[data-sheet]', el).find((x) => x.dataset.key === prevKey) : null;
    const main = TS.stage === 'steps' ? $('.ss-foot .btn.main[data-sheet]', el) : null;
    // A failed setup: Try Another Copy, not the log's Copy above it.
    const retry = TS.stage === 'error' ? $('[data-key="ts:0"]', el) : null;
    const f = same || main || retry || $('[data-sheet]', el);
    if (f) focus(f, true);
  }
  // The running setup's steps and the line under each, the running one with its time left.
  function tsLines() {
    const order = (TS.kept ? [] : ['read', 'verify']).concat(TS.extras ? ['extras'] : [], ['setup']);
    const s = TS.steps;
    const sub = { read: (s.read && s.read.text) || baseName(TS.path), verify: verifyLine(s.verify, t('Reading all of it')), extras: (s.extras && t(s.extras.text)) || t('What the game needs from your copy'), setup: t('Settings, controller and your copy') };
    const left = stepLeft(s[TS.step]);
    if (left) sub[TS.step] += ` · ${left}`;
    if (setupWaits(TS.id)) sub[order[0]] = t('Waiting for the build before it');
    return { order, sub };
  }
  // As on the desktop (suTick): a quiet step sends no events, so its line is looked at again every
  // TS_TICK while setup runs on this screen, and the check stops with the run or the sheet.
  const TS_TICK = 10000;
  function tsTick() {
    const el = TV.on && TS.id && TS.stage === 'run' && $('.tv-setup:not(.out)', stage() || document);
    if (!el) { clearInterval(TS.tick); TS.tick = 0; return; }
    const { order, sub } = tsLines();
    const line = $$('.tk span', el)[order.indexOf(TS.step)];
    if (line) line.textContent = sub[TS.step];
  }
  // A button of the steps, pressed with A: the same actions as the desktop window's (ssAct).
  async function tsStep(id, act, input) {
    const ns = TS.named;
    const was = ns.at;
    const pending = stepsAction(id, act, input, ns);
    tsDraw();
    const r = await pending;
    if (TS.id !== id || TS.stage !== 'steps') return;
    if (ns.at !== was) sfx(ns.at > was ? 'select' : 'back');
    if (r === 'ready') { TS.stage = 'ready'; TS.result = { text: t('Your previous setup') }; sfx('select'); return tsDraw(); }
    if (r === 'skip') { closeSheet(); return skipEasyHere(id); }
    if (r !== 'run') return tsDraw();
    const go = await stepsRun(id, ns, TS.optsSaving);
    if (TS.id !== id) return;
    if (!go) { sfx('back'); return tsDraw(); }
    if (go.ready) { TS.stage = 'ready'; TS.result = { text: go.ready }; sfx('select'); return tsDraw(); }
    if (go.kept) return tsBegin('', true);
    if (go.copy) return tsBegin(go.copy);
    Object.assign(TS, { stage: 'run', step: 'read', steps: {}, q: [], at: Date.now(), path: '', kept: false });
    tsDraw();
    try { await invoke('setup_inputs_run', { id }); } catch (e) { TS.stage = 'error'; TS.err = String(e && e.message ? e.message : e); tsDraw(); }
  }
  async function tsBegin(path, anyway) {
    if (prepBlocked(S.setup[TS.id])) { toast(prepReq()); TS.stage = 'steps'; return tsDraw(); }
    await TS.optsSaving;
    if (!anyway) {
      let w = null;
      try { w = await invoke('copy_check', { id: TS.id, path }); } catch (e) { /* can't tell: go ahead */ }
      if (!TS.id) return;
      if (w) { Object.assign(TS, { stage: 'wrong', path, wrong: w }); return tsDraw(); }
    }
    // setup_copy turns away a game with named inputs too: those set up with the copy instead.
    const named = ((S.setup[TS.id] || {}).inputs || []).length > 0;
    // No path: built again from what it kept, so there's no copy to read or check.
    Object.assign(TS, { stage: 'run', path, kept: !path && !named, step: 'read', steps: {}, q: [], at: Date.now(), extras: false });
    tsDraw();
    const run = named ? invoke('setup_inputs_run', { id: TS.id, copy: path || null }) : invoke('setup_copy', { id: TS.id, path });
    try { await run; } catch (e) { TS.stage = 'error'; TS.err = String(e && e.message ? e.message : e); tsDraw(); }
  }
  const TS_ORDER = ['read', 'verify', 'extras', 'setup', 'done'];
  function tsPump() {
    clearTimeout(TS.timer);
    while (TS.q.length) {
      const ev = TS.q[0];
      if (ev.step === 'error') {
        TS.q = [];
        sfx('back');
        // Its step said one of the files is wrong: back to that row, to choose another.
        if (TS.named && stepsMarkWrong(TS.id, TS.named, ev.text)) { TS.stage = 'steps'; TS.err = ''; return tsDraw(); }
        TS.stage = 'error'; TS.err = ev.text;
        return tsDraw();
      }
      if (TS_ORDER.indexOf(ev.step) > TS_ORDER.indexOf(TS.step)) {
        const wait = 750 - (Date.now() - TS.at);
        if (wait > 0) { TS.timer = setTimeout(tsPump, wait); return; }
        TS.step = ev.step; TS.at = Date.now();
      }
      TS.q.shift();
      TS.extras = ev.extras;
      // Its time left, as on the desktop (stepEvent and stepLeft, app.js).
      TS.steps[ev.step] = stepEvent(TS.steps[ev.step], ev);
      if (ev.step === 'done') {
        TS.result = ev;
        const sid = TS.id;
        forgetSetup(sid);
        loadSetup(sid).catch(() => {}).finally(() => {
          if (TS.id !== sid) return;
          TS.stage = 'ready';
          sfx('select'); tsDraw();
        });
        return;
      }
    }
    tsDraw();
  }
  T.event.listen('setup', ({ payload: p }) => { if (TV.on && TS.id && idOnPage(p.id) === TS.id && TS.stage === 'run') { TS.q.push(p); tsPump(); } });
  window.tvSetup = tvSetup;
  window.tvSetupBusy = () => !!(TV.on && TS.id);

  async function versionsSheet(id) {
    let list = [];
    try { list = await invoke('versions', { id }); } catch (e) { return fail(e); }
    const g = S.library[id];
    // By name, the newest too: with no version the install goes to the one the store let out (#393).
    const items = list.slice(0, 8).map((v) => ({ label: v.name || v.tag, sub: [v.tag, v.newest ? t('the newest') : '', g && g.tag === v.tag ? t('installed') : '', date(v.date)].filter(Boolean).join(' · '), pill: scanTag(g && !g.local && g.tag === v.tag ? haveFile(g) : nextFile(id, v.tag)), run: () => (g && g.tag === v.tag ? null : startInstall(id, undefined, v.tag)) }));
    if (!items.length) return toast(t('No other versions for this PC.'));
    sheet(t('Other versions'), items);
  }

  // ---------- drawing and focus ----------
  // About: who makes it, where to find it, and the Discord, with codes to scan from a phone.
  const HEART = '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path fill="#FF5E7A" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.5 1.2 4.4 2.6.9-1.4 2.3-2.6 4.4-2.6 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z"/></svg>';
  function pageAbout() {
    return `${backdrop(null)}${bar()}
      ${region(`<div class="tv-about">
        <div class="tv-about-l">${MARK}<img class="tv-about-wm" src="img/${document.body.classList.contains('light') ? 'wordmark-dark' : 'wordmark'}.svg" alt="RecompLauncher">
          <p class="v">${esc(tf('Version {v}', { v: verName(S.version) }))}</p>
          <p>${esc(t('RecompLauncher has no game files and never downloads any. Every recomp comes from its developer\'s own GitHub, and you set it up with your own copy of the game.'))}</p>
          <p class="by">${esc(t('Made by Ripalda'))}</p>
          <button type="button" class="tv-btn" data-f data-key="ab:back" data-tvact="back">${glyph('b', 'tv-keyg')}<span>${esc(t('Back'))}</span></button></div>
        <div class="tv-qrs"><figure><img src="img/qr-discord.svg" alt=""><figcaption><b>${esc(t('Discord'))}</b><span>${esc(t('News, help and a place to send your logs'))}</span></figcaption></figure>
          <figure><img src="img/qr-site.svg" alt=""><figcaption><b>recomplauncher.com</b><span>${esc(t('Every recomp, and the newest launcher'))}</span></figcaption></figure>
          <figure><img src="img/qr-support.svg" alt=""><figcaption><b class="tv-heart">${HEART}${esc(t('Support Us'))}</b><span>recomplauncher.com/support</span></figcaption></figure></div></div>`)}
      ${hints([['B', t('Back')]])}`;
  }
  // Settings > Plugins: installed plugins with their switches and waiting updates, then the ones on
  // the signed list to get. The desktop's Settings > Plugins has the rest (uninstall, sites).
  function pagePlugins() {
    const cat = S.plugCat || { state: 'none', plugins: [] };
    const rows = (cat.plugins || []).filter((r) => r.plugin && r.plugin.version);
    const busy = window.plugBusyText || (() => '');
    const updates = rows.filter((r) => r.installed && r.update && !r.needs_newer && cat.state === 'ok').map((r) => {
      const more = r.more && ((r.more.permissions || []).length || (r.more.sites || []).length);
      const sub = more ? tf('Version {v} is out. It wants to do more than this one.', { v: r.plugin.version }) : tf('Version {v} is out.', { v: r.plugin.version });
      return `<button type="button" class="tv-item" data-f data-key="pupd:${esc(r.plugin.id)}" data-plug-upd="${esc(r.plugin.id)}"><span class="k"><span>${esc(tf('Update {name}', { name: r.plugin.name }))}<i class="plug-dot"></i></span><small>${esc(sub)}</small></span><span class="tv-pill on">${esc(busy(r.plugin.id) || t('Update'))}</span></button>`;
    }).join('');
    const have = (S.plugins.plugins || []).map((p) => {
      const m = p.manifest;
      const notes = [window.plugWho ? window.plugWho(m.version, m.author, p.ours, p.checked) : m.version];
      if (!p.here) notes.push(t('This plugin isn\'t made for this system.'));
      else if (p.pulled && !p.enabled) notes.push(t('Turned off: RecompLauncher pulled this version.') + ' ' + p.pulled);
      // The player's own choice, as the desktop draws it: under All Off a line at the top of Installed says why none runs.
      const on = !!p.enabled;
      return `<button type="button" class="tv-item" data-f data-key="pl:${esc(m.id)}" data-plug-on="${esc(m.id)}"${p.here ? '' : ' disabled'}><span class="k">${esc(m.name)}<small>${esc(notes.join(' · '))}</small></span><span class="switch" aria-checked="${on}"></span></button>`;
    }).join('');
    const autoOn = !!S.settings.plugins_auto;
    const auto = `<button type="button" class="tv-item" data-f data-key="s:plugins_auto" data-toggle="plugins_auto" data-sw="${autoOn ? 1 : 0}"><span class="k">${esc(t('Update Plugins Automatically'))}<small>${esc(t('New versions install on their own. One that asks to do more waits for you.'))}</small></span><span class="switch" aria-checked="${autoOn}"></span></button>`;
    // Big Picture has no All Off switch of its own, so it says where to turn plugins back on.
    const allOff = S.plugins.all_off ? `<p class="tv-empty">${esc(t('Every plugin is turned off now. Turn them back on in Settings > Plugins on the desktop.'))}</p>` : '';
    const notHad = rows.filter((r) => !r.installed);
    // An expired list is still shown, as on the desktop, but nothing installs from it.
    const canGet = cat.state === 'ok';
    const pill = (r) => (busy(r.plugin.id) ? busy(r.plugin.id) : r.needs_newer ? t('Needs a newer launcher') : t('Install'));
    const getItem = (r) => {
      const sub = [window.plugWho ? window.plugWho(r.plugin.version, r.plugin.by, r.ours, true) : r.plugin.version, r.plugin.description].filter(Boolean).join(' · ');
      const off = !canGet || r.needs_newer;
      const act = canGet ? `<span class="tv-pill on">${esc(pill(r))}</span>` : '';
      // One that can't install now still takes focus, so a controller can read down a long list;
      // it has nothing to do when chosen.
      const does = off ? ' aria-disabled="true"' : ` data-plug-get="${esc(r.plugin.id)}"`;
      return `<button type="button" class="tv-item${off ? ' off' : ''}" data-f data-key="pget:${esc(r.plugin.id)}"${does}><span class="k">${esc(r.plugin.name)}<small>${esc(sub)}</small></span>${act}</button>`;
    };
    const get = notHad.map(getItem).join('');
    const listNote = cat.state === 'none' ? t('The plugin list couldn\'t be loaded. Check your connection.') : cat.state === 'expired' ? t('This plugin list is too old to install from. The launcher gets a newer one when it can reach recomplauncher.com.') : get ? '' : t('You have every plugin on the list.');
    // No list, or one too old to install from: the same Try Again as the desktop.
    const again = canGet ? '' : `<button type="button" class="tv-item" data-f data-key="prelist" data-plug-relist="1"><span class="k">${esc(t('Try Again'))}</span></button>`;
    return `${backdrop(null)}${bar()}
      ${region(`${pageHead(t('Plugins'), t('Plugins add to the launcher. Turn on only the ones you want.'))}
        <h3 class="tv-subh">${esc(t('Installed'))}</h3><div class="tv-list">${allOff}${updates}${have || `<p class="tv-empty">${esc(t('No plugins yet. Find one in Get Plugins.'))}</p>`}</div>
        <h3 class="tv-subh">${esc(t('Updates'))}</h3><div class="tv-list">${auto}</div>
        <h3 class="tv-subh">${esc(t('Get Plugins'))}</h3><div class="tv-list">${get}${listNote ? `<p class="tv-empty">${esc(listNote)}</p>` : ''}${again}</div>`)}
      ${hints([['A', t('Choose')], ['B', t('Back')]])}`;
  }
  // A plugin's switch on the Plugins page. A version we pulled turns back on the same way.
  async function togglePlugin(id) {
    const p = (S.plugins.plugins || []).find((x) => x.manifest.id === id);
    try { await invoke('plugin_enable', { id, on: !(p && p.enabled) }); } catch (e) { fail(e); }
    await loadPlugins();
    draw(true);
  }
  // Get Plugins' Install sheet, and an update's "also wants to" question, as Big Picture sheets.
  // Resolves true for Install or Update.
  function plugAskTV(r, update) {
    const e = r.plugin;
    const lines = update ? window.plugMoreLines(r) : window.plugListedLines(e);
    const on = S.plugins.all_off ? t('Every plugin is turned off now, so it stays off until you turn them back on.') : t('It\'s turned on once it\'s installed.');
    const intro = update ? tf('Version {v} also wants to:', { v: e.version }) : t('It can:');
    const foot = update ? '' : `<p class="tv-sh-p">${esc(window.plugWho(e.version, e.by, r.ours, true))}</p><p class="tv-sh-p">${esc(on)}</p>`;
    const head = `<h3>${esc(update ? tf('Update {name}?', { name: e.name }) : tf('Install {name}?', { name: e.name }))}</h3><p class="tv-sh-p">${esc(intro)}</p><ul class="tv-sh-p plug-perms">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${foot}`;
    // Closing runs before the picked item, so the answer is read once both are done.
    return new Promise((done) => {
      let yes = false;
      sheet('', [
        { label: update ? t('Update') : t('Install'), icon: 'down', run: () => { yes = true; } },
        { label: update ? t('Not Now') : t('Cancel'), icon: 'close', run: () => {} },
      ], 'tv-ask', head);
      TV.sheet.onClose = () => setTimeout(() => done(yes), 0);
    });
  }
  const VIEWS = { home: pageHome, library: pageLibrary, achievements: pageAchTV, discover: pageDiscover, soon: pageSoonTV, downloads: pageDownloads, settings: pageSettings, custom: pageCustom, about: pageAbout, storage: pageStorage, saves: pageSavesAll, plugins: pagePlugins };
  // A new page comes in with its entrance (`anim`, one of the tvx- rules in tv.css), except where the
  // web view draws on the processor: there it's simply there. Each row, tile and line coming in
  // moves on a layer of its own, which the processor paints and puts together on every frame: going
  // back to the Library drew about 20 frames a second.
  // An iPhone or iPad has none either but at start-up: a new page shows whole, ready, over the old one (draw).
  function entranceOf(anim) {
    if (!anim || cpuDraw()) return '';
    if (ios() && anim !== 'boot') return '';
    return ' tvx-' + anim;
  }
  function draw(keep) {
    expandLib();
    if (!TV.on || TV.booting) return;
    // A refresh while the camera is flying would cut it short: it waits until the game's page has landed.
    if (keep && TV.flying) { TV.later = true; return; }
    // A phone or tablet: a refresh while a new page is still coming in (the list, a download or the
    // app coming back often lands then) took the page under it away at once and cut the new one's
    // way in short. It waits until the page is in.
    clearTimeout(TV.inWait);
    const inLeft = (TV.inUntil || 0) - performance.now();
    if (keep && mobile() && inLeft > 0) { TV.inWait = setTimeout(() => draw(true), inLeft + 20); return; }
    if (!keep) TV.inUntil = mobile() && !calm() ? performance.now() + 600 : 0;
    const prevKey = keep ? (focused() || {}).dataset?.key : null;
    const prevScroll = keep ? TV.scrollY || 0 : 0;
    const v = TV.view, began = performance.now();
    // An iPhone or iPad: a page opened anew has its first rows again, or those up to the game you go
    // back to (backTo). With every row ever scrolled past, the Catalog took longer to open each time.
    if (!keep && ios()) TV.gridShown = {};
    const html = v === 'game' ? pageGame(TV.arg) : v === 'shots' ? pageShots(TV.arg) : v === 'mods' ? pageMods(TV.arg) : v === 'gsettings' ? pageGameSettings(TV.arg) : v === 'gsaves' ? pageGameSaves(TV.arg) : v === 'player' ? pagePlayerTV(TV.arg) : (VIEWS[v] || pageHome)();
    const anim = keep ? '' : TV.enter || 'in';
    if (!keep) TV.panelKey = null;
    TV.enter = null;
    let fresh = document.createElement('div');
    fresh.className = 'tv-stage' + entranceOf(anim);
    // An iPhone or iPad: a page asked for while the last one was still being got ready (never shown)
    // takes its place, over the page that's still on screen.
    const showing = !keep && ios() ? revealCut() : null;
    const old = showing || stage();
    let hold = null;
    // A phone or tablet patches the page that's up in place when something changes (a download, the
    // list, a count): its pictures stay decoded and on screen. Building the whole page again made
    // every cover blink while the new copies decoded.
    const patch = keep && old && mobile() && !old.classList.contains('leaving');
    if (patch) fit();
    // Sized before it goes on the page: the space there is doesn't depend on it, and asking for that
    // with the new page in had all of it laid out once at the wrong size.
    else { fresh.innerHTML = html; fit(fresh); }
    const toneId = GAMEVIEWS.includes(v) ? TV.arg : v === 'home' ? TV.hero : v === 'library' ? libTone() : null;
    // An iPhone or iPad: in its own colours from the start, where they're known, so it's styled once.
    const dress = !keep && ios() ? toneNow(toneId) : undefined;
    if (dress !== undefined) wearTone(fresh, dress);
    // A screenshot or a sheet that's open stays open across a redraw, and so does the prompt of a
    // control waiting for its key (bindSheet): the next key is still taken for it.
    const keepers = keep && old ? $$(':scope > .tv-viewer, :scope > .tv-sheet, :scope > .tv-capture', old) : [];
    // A new page comes in over the old one, which fades out under it (its bar and hints go at
    // once, so the new ones are simply there).
    for (const x of $$('.tv-stage.leaving', root)) if (x !== old) (paneOf(x) || x).remove();
    ambient();
    if (patch) {
      // A sheet or a screenshot open on it is set aside while the page is patched, then put back.
      for (const k of keepers) k.remove();
      morph(old, html);
      fresh = old;
    } else if (old && !keep && ios() && !calm() && anim !== 'boot') {
      // An iPhone or iPad: the new page is built and laid out over the one on screen without showing,
      // until the pictures in its first screen are decoded, and then fades in as the old one fades out
      // (revealOver), each in a pane of its own. Fading the new page in while it was still being built
      // and its covers decoded, with every row and tile coming in on a layer of its own, drew three or
      // four frames for the whole change, the two pages showing through each other, and covers that
      // came in empty. The page you were on keeps its bar and hints until then (tv.css).
      old.classList.add('leaving');
      for (const e of $$('[id]', old)) e.removeAttribute('id');
      for (const e of $$('[data-key]', old)) e.removeAttribute('data-key');
      const pane = document.createElement('div');
      pane.className = 'tv-pane';
      pane.style.opacity = String(HELD);
      pane.append(fresh);
      inPane(old).after(pane);
      hold = old;
    } else if (old && !keep && mobile() && !calm()) {
      // A phone or tablet: the new page fades in over the old one, which stays under it until the new
      // one is all there, then goes. (Fading the old one out at the same time showed the dark screen
      // behind both for a moment: a blink on every page change.)
      old.classList.add('leaving');
      old.style.pointerEvents = 'none';
      for (const e of $$('[id]', old)) e.removeAttribute('id');
      for (const e of $$('[data-key]', old)) e.removeAttribute('data-key');
      old.after(fresh);
      const a = fresh.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      a.onfinish = a.oncancel = () => old.remove();
    } else if (old && !keep && (anim === 'thru' || anim === 'thruback')) {
      // Flying into or out of a game: the page you were on stays while the camera moves, over the
      // next one on the way back and under it on the way in.
      old.classList.add('leaving');
      // It keeps its look exactly as it was (the cover you picked stays lit and turned); only its
      // names go, so nothing on the new page is mistaken for it.
      old.style.pointerEvents = 'none';
      for (const e of $$('[id]', old)) e.removeAttribute('id');
      for (const e of $$('[data-key]', old)) e.removeAttribute('data-key');
      if (anim === 'thru') old.after(fresh); else old.before(fresh);
    } else if (old) old.replaceWith(fresh); else root.prepend(fresh);
    // Moved over without playing their way in again (a sheet would slide in on every redraw).
    keepers.forEach((k) => { k.style.animation = 'none'; k.classList.add('kept'); fresh.append(k); });
    fitAll();
    TV.swap = false;
    // Patched in place on an iPhone or iPad, the page is where it was, and may be moving under a finger.
    if (keep && !(patch && ios())) setScroll(prevScroll, true);
    requestAnimationFrame(() => window.tvRails && window.tvRails());
    movePill();
    moveTabPill(!keep);
    const tone = () => { if (!keep || TV.view !== 'home') setTone(toneId); };
    if (!hold) tone();
    const pick = (k) => k && $(`.tv-stage:not(.leaving) > :not(.tv-sheet) [data-key="${CSS.escape(k)}"]`, root);
    // Where focus goes: back where it was, else the page's main button, its first item, or the
    // section's tab. If the page was still loading when it got the tab, its first item once it's there.
    // (The team's notes on top of Home are never where it starts.)
    // Looked for on the new page only: the one going away is still under it for a moment (a phone or
    // tablet fades the new one in over it), and focus put there was gone with it, nothing lit.
    const first = $('.tv-region .tv-btn.main[data-f]:not([disabled])', fresh) || $('.tv-region [data-f]:not([disabled]):not([data-key^="note:"])', fresh);
    // The game you were last on in the Library's Cover Flow or List.
    const lastOn = (S.settings.ui || {}).tv_view === 'list' ? TV.listId : TV.flowId;
    let want = (TV.sheet && topSheet() && ($('[data-f].f', topSheet()) || $('[data-f]', topSheet()))) || (TV.parked && first) || pick(prevKey) || pick(TV.focusKey) || (TV.view === 'library' && lastOn && pick('L:' + lastOn)) || first;
    TV.parked = false;
    if (!want) { want = $('.tv-tab.on', fresh) || $('.tv-back', fresh) || $('[data-f]', fresh); TV.parked = true; }
    TV.focusKey = null;
    if (want) focus(want, true);
    // A banner from the website's list counts its view once it's on screen.
    if (v === 'home') sponsWatch();
    dropLazy();
    lookAhead($('.tv-region', fresh), hold ? AHEAD_AFTER : 0);
    // Its colours after, so they're the new page's own until it's in (setTone).
    if (hold) { revealOver(fresh, hold, began); tone(); }
  }
  // An iPhone or iPad: each page sits in a pane of its own, the screen's size and not scaled, which
  // the graphics chip keeps as one picture at the screen's own pixels. The page in it is laid out
  // larger than the screen and scaled down: faded by itself, it was painted again at its full size.
  function paneOf(st) {
    const up = st.parentElement;
    return up && up.classList.contains('tv-pane') ? up : null;
  }
  function inPane(st) {
    const had = paneOf(st);
    if (had) return had;
    const pane = document.createElement('div');
    pane.className = 'tv-pane';
    st.before(pane);
    pane.append(st);
    return pane;
  }
  // An iPhone or iPad: the new page (`st`, in its pane, not showing yet) fades in over the page that
  // was on screen (`old`) once the pictures in its first screen are decoded (a quarter of a second
  // at most) and whatever opened it is ready to let it show (TV.revealGate, a game's cover lifting).
  // Only the two panes' opacity changes while it does, which the graphics chip does on its own; the
  // colours that come with the page wait until it's in (setTone).
  const REVEAL_MS = 190;
  // How long the old page's rows and hints take to go, and how much of that the new page waits for: the two
  // are never read through each other. The old page's art stays under the new one until it's in, so
  // nothing blinks dark between them.
  const CLEAR_MS = 110, CLEAR_LEAD = 60;
  // How much a page being got ready shows: none that can be seen, but not none at all, so that it's
  // painted while it waits. At no opacity its pane wasn't painted until it began to show, a whole
  // screen of painting in the first frame of its fade.
  const HELD = 0.001;
  // The graphics chip takes a move over two or three frames after it began, and shows it from there: one
  // that starts fast was a third of the way in its first picture, a leap. So a move holds still for that
  // long (STILL), then sets off softly. It has to hold still as part of the move: one that begins later
  // (a delay) is handed over later too.
  // from, to: what changes, as in animate(). after: how long until it sets off.
  const STILL = 40, SOFT = 'cubic-bezier(.4,0,.4,1)';
  function softly(el, from, to, ms, { after = 0, ease = SOFT, fill = 'forwards' } = {}) {
    const all = STILL + after + ms;
    return el.animate([from, { ...from, offset: (STILL + after) / all, easing: ease }, to], { duration: all, easing: 'linear', fill });
  }
  function revealOver(st, old, began) {
    const R = { st, pane: paneOf(st), old, under: paneOf(old), started: false };
    // How long it takes goes in the launcher's record (ios-pace.js).
    R.pace = window.iosPace ? window.iosPace(TV.view, began) : null;
    R.done = new Promise((ok) => { R.onDone = ok; });
    TV.reveal = R;
    const gate = TV.revealGate;
    TV.revealGate = null;
    // Looked at once whatever drew the page is done with it (Back scrolls it to where it was).
    const ready = Promise.resolve().then(() => {
      if (TV.reveal !== R) return null;
      R.below = outOfSight(st);
      for (const x of R.below) x.classList.add('tv-later');
      const decoded = Promise.all(inSight(st).map((im) => im.decode().catch(() => {})));
      return Promise.all([Promise.race([decoded, wait(250)]), gate]);
    });
    ready.then(() => new Promise((ok) => requestAnimationFrame(ok))).then(() => {
      if (TV.reveal !== R) return;
      if (!R.pane.isConnected) { revealEnd(R); return; }
      R.started = true;
      TV.revealing = true;
      if (R.pace) R.pace.in();
      // A refresh of the page waits until it's in (draw).
      TV.inUntil = Math.max(TV.inUntil || 0, performance.now() + STILL + CLEAR_LEAD + REVEAL_MS + 60);
      R.pane.style.opacity = '';
      // The art the page opens on is up already, over the old one (artAhead): only what's on it comes in.
      const onArt = !!$(':scope > .tv-ahead', old);
      const after = onArt ? 0 : CLEAR_LEAD;
      // The rows are on a layer of their own already (the region scrolls), so this paints nothing again.
      if (!onArt) for (const x of [$('.tv-region', old), $('.tv-hints', old)]) if (x) softly(x, { opacity: 1 }, { opacity: 0 }, CLEAR_MS);
      const show = R.show = softly(R.pane, { opacity: HELD }, { opacity: 1 }, REVEAL_MS, { after, fill: 'none' });
      if (!onArt) softly(R.under, { opacity: 1 }, { opacity: 0 }, REVEAL_MS, { after, ease: 'ease-in' });
      show.onfinish = show.oncancel = () => revealEnd(R);
    });
  }
  function revealEnd(R) {
    R.under.remove();
    showLater(R.below);
    R.onDone();
    if (TV.reveal !== R) return;
    TV.reveal = null;
    TV.revealing = false;
    if (R.pace) R.pace.end();
    const after = TV.afterReveal;
    TV.afterReveal = null;
    if (after) after();
  }
  // Another page asked for before the last one is in. One that was still being got ready never
  // shows: it goes, and the page still on screen stays under the next one (answered for draw). One
  // already coming in is simply all there now.
  function revealCut() {
    const R = TV.reveal;
    if (!R) return null;
    TV.reveal = null;
    TV.revealing = false;
    // The next page sets its own colours.
    TV.afterReveal = null;
    const held = !R.started && R.old.isConnected && R.pane.isConnected;
    if (held) R.pane.remove();
    else { R.under.remove(); showLater(R.below); }
    if (R.show) R.show.cancel();
    R.onDone();
    return held ? R.old : null;
  }
  // What a page has below the screen isn't painted until the page is in (tv.css .tv-later): painted
  // with the rest, it held up the first picture of the page, and nobody sees it yet. It keeps its
  // place, so nothing moves, and the controller can go there at any time.
  function outOfSight(st) {
    return $$('.tv-scroll .tv-sec, .tv-scroll .tv-block, .tv-scroll .tv-grid > *', st).filter((x) => x.getBoundingClientRect().top >= innerHeight);
  }
  // Then a few at a time, from the top, so no single frame has them all to paint.
  function showLater(list) {
    if (!list || !list.length) return;
    for (const x of list.splice(0, 6)) x.classList.remove('tv-later');
    requestAnimationFrame(() => showLater(list));
  }
  // The pictures on a page that are on screen (a page is drawn larger than the screen and scrolled).
  function inSight(st) {
    return $$('img', st).filter((im) => {
      const r = im.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    });
  }
  // The launcher's own backdrop, under every page: Aurora (slow light), Grid (a floor running to the
  // horizon), Drift (specks of light) or the player's own picture, still on handhelds and with Lighter Launcher.
  function ambient() {
    const pic = ownBg();
    const m = pic ? 'pic' : bgMode() === 'grid' ? 'grid' : bgMode() === 'drift' ? 'drift' : 'aurora';
    let el = $(':scope > .tv-ambient', root);
    if (!el) { el = document.createElement('div'); el.setAttribute('aria-hidden', 'true'); root.prepend(el); }
    const cls = `tv-ambient m-${m}`;
    // A new picture of the player's own redraws it too.
    if (el.className !== cls || el.dataset.pic !== pic) { el.className = cls; el.dataset.pic = pic; el.innerHTML = m === 'pic' ? `<i class="pic" style="background-image:url('${cssUrl(media('local:' + pic))}')"></i>` : m === 'grid' ? '<i class="sky"></i><i class="sun"></i><i class="floor"></i>' : m === 'drift' ? '<i class="d1"></i><i class="d2"></i><i class="d3"></i>' : '<i class="a1"></i><i class="a2"></i><i class="a3"></i>'; }
  }
  window.tvRefresh = () => soon();
  // Drawn now, so a page that can't be drawn says so to whoever asked (refresh.js).
  window.tvRedraw = () => { if (!$('.tv-boot', root)) draw(true); };
  // A game moved to another id (one added by link, now on the official list): the page on and
  // the pages behind it follow.
  window.tvRemap = (from, to) => {
    if (TV.arg === from) TV.arg = to;
    if (TV.hero === from) TV.hero = to;
    for (const b of TV.back) if (b.arg === from) b.arg = to;
  };
  window.tvGoto = (view, id) => {
    if (!TV.on) return;
    // Still starting up: it goes there once the first page is in.
    if (TV.booting) { TV.pendingGo = [view, id]; return; }
    if (view === 'shots') { loadAllShots().then(() => go('shots', id || null)); }
    else go(view, id || null);
  };

  // The Library's colours: Cover Flow's and List's follow the game you're on, the grids' are the launcher's.
  const libTone = () => ({ flow: TV.flowId, list: TV.listId })[(S.settings.ui || {}).tv_view] || null;
  const focused = () => $('.tv-stage:not(.leaving) [data-f].f', root);
  const r0 = (e) => e.getBoundingClientRect();

  // tapped: a finger picked it, so it's in view. Nothing moves under the finger.
  function focus(el, instant, tapped) {
    if (!el) return;
    const old = focused();
    if (old && old !== el) old.classList.remove('f');
    el.classList.add('f');
    growGrid(el);
    edBar(el);
    // Home: the backdrop and the hero follow the focused game.
    const hid = el.dataset.hero;
    if (hid && TV.view === 'home' && hid !== TV.hero && !el.closest('.tv-hero')) {
      TV.hero = hid;
      TV.heroBelow = !el.closest('.tv-dock');
      const a = libAppOf(hid);
      settle(el, a, instant);
      const hero = $('#tv-hero', root);
      if (hero) { hero.innerHTML = heroText(a, S.library[hid], true); hero.classList.remove('swap'); void hero.offsetWidth; hero.classList.add('swap'); fitAll(hero); }
    }
    if (TV.view === 'gsettings' || setView()) setPanel(el);
    if (el.classList.contains('tv-fcase')) { flowLayout(el, instant); settle(el, libAppOf(el.dataset.hero), instant); return; }
    if (el.classList.contains('tv-lrow')) { listFollow(el); settle(el, libAppOf(el.dataset.hero), instant); }
    if (!tapped) keepInView(el, instant);
    conTipSide(el);
  }
  // A game page's first chip: its console, or the line of a game in several editions or a pack on
  // several consoles, a focus stop whose list opens above it.
  function conChip(a) {
    const edLine = consoleLine(a, 'tv-con', '', { page: true, tv: true });
    if (edLine) return `<span class="k k1 tv-edchip" data-f data-key="g-consoles">${edLine}</span>`;
    const conName = consoleHTML(a, consolesOf(a));
    return conName ? `<span class="k k1" style="--c:${CONSOLE_COLORS[oneConsole(a)] || CONSOLE_COLORS.other}">${conName}</span>` : '';
  }
  // A game in several editions opens no list over the covers next to it: while it has focus, the
  // bottom bar's free end names its editions (games.js editionBar). Gone again on the next game.
  function edBar(el) {
    const stage = el.closest('.tv-stage');
    const bar = stage && stage.querySelector(':scope > .tv-hints');
    if (!bar) return;
    const old = bar.querySelector('.tv-edbar');
    if (old) old.remove();
    const html = el.dataset.hero ? editionBar(libAppOf(el.dataset.hero)) : '';
    if (!html) return;
    // Before "Hold for the quick menu" while a game runs, which keeps the far end.
    const end = bar.querySelector(':scope > .end');
    if (end) end.insertAdjacentHTML('beforebegin', html);
    else bar.insertAdjacentHTML('beforeend', html);
  }
  // A focused cover's console list opens above its line, and so does a game page's edition chip's. A
  // short cover near the page's top (a Wide one in the first row), or a long list over the chip, can
  // leave too little room up there, and the region would cut the list off, so there it opens below
  // the line. Measured in the page's own layout, where the scroll is going to, not where it is mid-glide.
  const REGION_FADE = 26;
  // The line whose list a focused element opens: a cover's (beside it) or the chip's (inside it).
  function tipLine(el) {
    if (el.classList.contains('tv-poster')) return el.parentElement.querySelector('.tv-con.has-tip');
    if (el.classList.contains('tv-edchip')) return el.querySelector('.tv-con.has-tip');
    return null;
  }
  function conTipSide(el) {
    const con = tipLine(el);
    const sc = $('#tv-scroll', root);
    if (!con || !sc || !sc.contains(con)) return;
    con.classList.remove('down');
    let top = con.querySelector('.con-tip').offsetTop, n = con;
    while (n && n !== sc) { top += n.offsetTop; n = n.offsetParent; }
    if (top - (TV.scrollY || 0) < REGION_FADE) con.classList.add('down');
  }
  // The backdrop and the colours follow the game you stop on, not each one you pass: a change fades
  // two full-screen pictures into each other and restyles the whole page, too much to start on
  // every press while you're moving along a row.
  let settleT = 0;
  function settle(el, a, instant) {
    clearTimeout(settleT);
    const view = TV.view;
    const run = () => {
      // Moved on, or off to another page (whose own backdrop is already right): nothing to do.
      if (TV.view !== view || !el.isConnected || !el.classList.contains('f') || el.closest('.tv-stage.leaving')) return;
      swapBg(a);
      setTone(el.dataset.hero);
    };
    if (instant) run(); else settleT = setTimeout(run, 220);
  }
  // The backdrop changes to another game's art: the new picture, once it's ready to draw, goes in
  // under the old one, which fades away over it. Moving on before it's ready skips it.
  const BG_NOW = '#tv-bg>:is(img,.tv-glow,.tv-wall):not(.gone)';
  function swapBg(a) {
    const bg = $('#tv-bg', root);
    if (!bg || bg.classList.contains('amb')) return;
    const src = heroOf(a), wall = wallOf(a);
    const want = wall ? wallKey(a) : src;
    TV.bgWant = want;
    const cur = $(BG_NOW, bg);
    if (cur && (cur.dataset.wall || cur.getAttribute('src') || '') === want) return;
    const put = () => {
      if (TV.bgWant !== want || !bg.isConnected) return;
      for (const o of $$(BG_NOW, bg)) { o.classList.add('gone'); setTimeout(() => o.remove(), 380); }
      bg.insertAdjacentHTML('afterbegin', wall || (src ? `<img src="${esc(src)}" alt="" decoding="async">` : '<div class="tv-glow"></div>'));
    };
    if (wall) return void wallReady(a).then(put);
    if (!src) return put();
    preload(src);
    const im = PRE.get(src);
    (im && im.decode ? im.decode().catch(() => {}) : Promise.resolve()).then(put);
  }
  // The focused setting, large: its value with arrows, every choice as a dot, and what it does.
  function setPanel(el) {
    const p = $('#tv-setpanel', root);
    if (!p || !el) return;
    // Anything outside the list (the section's tab, as the page opens by a tap or a click) has
    // nothing to describe: the first setting shows, rather than an empty panel.
    if (!el.closest('.tv-setwrap .tv-list')) el = $('.tv-setwrap .tv-list [data-f]', stage() || root) || el;
    const su = S.setup[TV.arg] || {}, k = el.dataset.gset;
    let html, preview = false;
    if (k === '__look' || k === '__amount') {
      const li = S.looks[TV.arg] || {}, LD = Looks.defs();
      const ids = [''].concat(LD.looks.map((l) => l.id));
      const l = LD.looks.find((x) => x.id === li.look);
      const isLook = k === '__look';
      html = `<span class="k">${esc(isLook ? t('Shader') : t('Amount'))}</span><div class="tv-lkprev"><canvas></canvas></div>
        <div class="val">${svg('chevL', 34)}<b>${esc(isLook ? (l ? t(l.name) : t('Original')) : tf('{pct}%', { pct: li.amount }))}</b>${svg('chevR', 34)}</div>
        <div class="dots">${isLook ? ids.map((x) => `<i class="${x === (li.look || '') ? 'on' : ''}"></i>`).join('') : [0, 20, 40, 60, 80, 100].map((x) => `<i class="${li.amount >= x && (x === 100 || li.amount < x + 20) ? 'on' : ''}"></i>`).join('')}</div>
        <p>${esc(isLook ? (l ? t(l.blurb) : t('The game as it comes, with nothing on top.')) : t('Light to strong.'))}</p>`;
      preview = true;
    } else if (k) {
      const o = (su.settings || []).find((x) => x.id === k);
      if (!o) return;
      if (o.slider) {
        const sl = o.slider, pct = Math.max(0, Math.min(100, ((parseFloat(sl.value) - sl.min) / ((sl.max - sl.min) || 1)) * 100)) || 0;
        html = `<span class="k">${esc(o.applies ? t('Setting') : t('Not used right now'))}</span><h3>${esc(o.label)}</h3>
          <div class="val">${svg('chevL', 34)}<b>${esc(sl.value)}</b>${svg('chevR', 34)}</div>
          <div class="tv-slbar"><i style="width:${pct.toFixed(1)}%"></i></div><p>${esc(o.help)}</p>`;
      } else
      html = `<span class="k">${esc(o.applies ? t('Setting') : t('Not used right now'))}</span><h3>${esc(o.label)}</h3>
        <div class="val">${svg('chevL', 34)}<b>${esc(o.choices[o.current] || '')}</b>${svg('chevR', 34)}</div>
        <div class="dots">${o.choices.map((c, i) => `<i class="${i === o.current ? 'on' : ''}" title="${esc(c)}"></i>`).join('')}</div><p>${esc(o.help)}</p>`;
    } else if (el.dataset.key === 'gs:copy') {
      const gone = copyNotNeeded(TV.arg);
      html = `<span class="k">${esc(t('Your copy'))}</span><h3>${esc((su.status ? su.status.ready : su.copy) ? t('Set up') : t('Not set up yet'))}</h3><p>${esc(su.copy || (gone ? copyGoneText(TV.arg) : su.needs) || '')}</p>`;
    } else if (el.dataset.key === 's:buttons' && window.buttonGuide) {
      html = `<span class="k">${esc(t('Controller'))}</span><div class="tv-padguide">${window.buttonGuide(glyph).map(([k, n, d]) => `<div><span class="pg-k">${k}</span><span class="pg-t"><b>${esc(n)}</b></span></div>`).join('')}</div>`;
    } else if (el.dataset.key === 's:homerows') {
      // The rows in the order Home shows them, the hidden ones faded.
      const { hide } = myRows();
      const list = rowOrder().map((id) => `<li class="${hide.includes(id) ? 'off' : ''}">${esc(rowName(id))}</li>`).join('');
      html = `<span class="k">${esc(t('Setting'))}</span><h3>${esc(t('Home Rows'))}</h3><ol class="tv-rowlist">${list}</ol>`;
    } else if (el.dataset.key === 's:monitor') {
      const m = window.monitorPicked(S.monitors, S.settings.tv_monitor);
      html = `<span class="k">${esc(t('Monitor'))}</span><h3>${esc(m ? window.monitorName(m) : t('Main Display'))}</h3><p>${esc(t('The screen Big Picture mode opens on.'))}</p>`;
    } else if (setView()) {
      // Launcher settings: what it is, its value, and what it does.
      const kEl = $('.k', el), on = el.dataset.sw;
      const val = on != null ? (on === '1' ? t('On') : t('Off')) : el.dataset.val || '';
      const segs = el.dataset.seg ? $$('.tv-seg > span', el) : [];
      html = `<span class="k">${esc(t('Setting'))}</span><h3>${esc(kEl ? kEl.firstChild.textContent : '')}</h3>${segs.length ? `<div class="val">${svg('chevL', 34)}<b>${esc(val)}</b>${svg('chevR', 34)}</div><div class="dots">${segs.map((x) => `<i class="${x.classList.contains('on') ? 'on' : ''}"></i>`).join('')}</div>` : val ? `<div class="val solo"><b>${esc(val)}</b></div>` : ''}<p>${esc(($('small', el) || {}).textContent || '')}</p>`;
    } else {
      const kEl = $('.k', el);
      html = `<span class="k">${esc(t('Button'))}</span><h3>${esc(kEl ? kEl.firstChild.textContent : '')}</h3><p>${esc(($('small', el) || {}).textContent || '')}</p>`;
    }
    // Fades only when it moves to another setting, not when the page redraws around the same one
    // (changing a setting redraws it).
    const key = el.dataset.key || '';
    if (p.dataset.k === key && !k) return;
    const swap = TV.panelKey !== key;
    TV.panelKey = key;
    p.dataset.k = key;
    // The preview stays put while the look changes, so it doesn't flash.
    const old = preview && !swap ? $('.tv-lkprev canvas', p) : null;
    p.innerHTML = html;
    if (old) $('.tv-lkprev', p).replaceChildren(old);
    if (swap) { p.classList.remove('swap'); void p.offsetWidth; p.classList.add('swap'); }
    if (preview) {
      const id = TV.arg, li = S.looks[id] || {};
      lookPicture(id).then((img) => {
        const c = $('.tv-lkprev canvas', p);
        if (!img || !c) return;
        const w = Math.round(c.clientWidth * (window.devicePixelRatio || 1) * (TV.shown || 1));
        if (c.width !== w) { c.width = w; c.height = Math.round(w * 9 / 16); }
        Looks.draw(c, img, li.look || '', li.amount, li.lines);
      });
    }
  }

  // The region scrolls up and down; rows slide sideways.
  // How far the page scrolls: to its end and 40 px past it, so its last row clears the bottom edge.
  // A page that fits doesn't scroll at all: Cover Flow is exactly as tall as the region, and the
  // 40 px added to it gave it a scroll and a rail with nothing to scroll to.
  // An iPhone or iPad scrolls the region itself (scrollPage), as far as there is page.
  const scrollMax = (sc, reg) => (ios() ? reg.scrollHeight - reg.clientHeight : sc.scrollHeight <= reg.clientHeight ? 0 : sc.scrollHeight - reg.clientHeight + 40);
  // A slim rail at the page's right edge: where you are in a long page (a controller can't drag
  // it, so it only shows the place). Not on Home, which moves row by row, nor on a page that fits.
  function rail(y) {
    const sc = $('.tv-stage:not(.leaving) #tv-scroll', root) || $('#tv-scroll', root);
    if (!sc) return;
    const reg = sc.parentElement, H = reg.clientHeight, max = scrollMax(sc, reg), total = H + max;
    // Where the region itself scrolls, the rail stands beside it, or it would scroll away with the page.
    const host = ios() ? reg.parentElement : reg;
    let r = $(':scope > .tv-rail', host);
    if (TV.view === 'home' || !max) { if (r) r.hidden = true; return; }
    if (!r) { r = document.createElement('div'); r.className = 'tv-rail'; r.setAttribute('aria-hidden', 'true'); r.innerHTML = '<i></i>'; host.append(r); }
    r.hidden = false;
    const track = r.clientHeight || H - 40, th = Math.max(48, Math.round(track * (H / total)));
    if (r.firstChild.style.height !== th + 'px') r.firstChild.style.height = th + 'px';
    r.firstChild.style.transform = `translateY(${Math.round((track - th) * Math.min(1, Math.max(0, y) / max))}px)`;
  }
  // The same for a list that scrolls by itself (the folder browser, a sheet's list).
  function railFor(box) {
    if (!box) return;
    const host = box.parentElement;
    let r = host && $(':scope > .tv-rail.box', host);
    if (box.scrollHeight <= box.clientHeight + 4) { if (r) r.hidden = true; return; }
    if (!r) { r = document.createElement('div'); r.className = 'tv-rail box'; r.setAttribute('aria-hidden', 'true'); r.innerHTML = '<i></i>'; if (getComputedStyle(host).position === 'static') host.style.position = 'relative'; host.append(r); }
    r.hidden = false;
    r.style.top = box.offsetTop + 'px'; r.style.height = box.clientHeight + 'px'; r.style.left = (box.offsetLeft + box.offsetWidth - 8) + 'px';
    const track = box.clientHeight, th = Math.max(40, Math.round(track * (box.clientHeight / box.scrollHeight)));
    r.firstChild.style.height = th + 'px';
    r.firstChild.style.transform = `translateY(${Math.round((track - th) * (box.scrollTop / Math.max(1, box.scrollHeight - box.clientHeight)))}px)`;
  }
  document.addEventListener('scroll', (e) => { const b = e.target; if (b && b.classList && (b.classList.contains('tb-list') || b.classList.contains('tb-side') || b.classList.contains('tv-sheet-in'))) railFor(b); }, true);
  document.addEventListener('scroll', (e) => { if (e.target.matches && e.target.matches('.tv-pack')) listEdge(e.target); }, true);
  window.tvRails = () => { rail(TV.scrollY || 0); for (const b of $$('.tb-list, .tb-side, .tv-sheet-in', root)) railFor(b); };
  // A finger is dragging the page (touch, below): its size was measured when the drag began, and
  // the page has no easing until it lets go, so each move is drawn as it comes.
  let heldMax = null;
  function setScroll(y, instant) {
    const sc = $('#tv-scroll', root);
    if (!sc) return;
    const reg = sc.parentElement;
    if (ios()) return scrollPage(reg, y, instant);
    const max = heldMax != null ? heldMax : scrollMax(sc, reg);
    y = Math.max(0, Math.min(max, y));
    TV.scrollY = y;
    if (heldMax != null) instant = false;
    // Measured before the page is moved: measured after, all of it was laid out again for this.
    rail(y);
    // A page that's at its top already isn't moved to it.
    const moves = !!y || !!sc.style.transform;
    if (instant && moves) sc.style.transition = 'none';
    if (moves) sc.style.transform = `translateY(${-y}px)`;
    // The panel beside a long list (Settings', the Library's List) stays in view as the list moves:
    // the page is moved by a transform, where position:sticky does nothing.
    const sp = $('#tv-setpanel, #tv-lpane', sc);
    if (sp) {
      const wrap = sp.parentElement;
      let wt = 0, n2 = wrap;
      while (n2 && n2 !== sc) { wt += n2.offsetTop; n2 = n2.offsetParent; }
      const room = Math.max(0, wrap.offsetHeight - sp.offsetHeight);
      if (instant) sp.style.transition = 'none';
      sp.style.transform = `translateY(${Math.round(Math.min(room, Math.max(0, y - wt + 24)))}px)`;
      if (instant) requestAnimationFrame(() => { sp.style.transition = ''; });
    }
    if (instant && moves) requestAnimationFrame(() => { if (heldMax == null) sc.style.transition = ''; });
    clearTop(y);
  }
  // Home's hero and its arrow down show at the page's top only.
  function clearTop(y) {
    const hero = $('#tv-hero', root);
    if (hero) hero.style.opacity = y > 60 ? '0' : '1';
    const down = $('.tv-down', root);
    if (down) down.style.opacity = y > 60 ? '0' : '';
  }
  // An iPhone or iPad: the region and the rows are the system's own scrolling lists (tv.css), so a
  // finger moves them as it does in every other app, at the screen's full speed however busy the page
  // is. Moved by the page (as Android's still are), each flick leapt three times as far in the first
  // picture after the finger let go. The controller moves the same lists (ios-glide.js).
  function scrollPage(reg, y, instant) {
    TV.scrollY = Math.max(0, Math.min(scrollMax(null, reg), y));
    glide(reg, 'scrollTop', TV.scrollY, instant);
    rail(reg.scrollTop);
    clearTop(TV.scrollY);
  }
  const glide = (box, way, to, instant) => window.iosGlide.to(box, way, to, instant || calm());
  // A finger on the screen stops what the controller set going, and the page is where it stopped.
  function holdStill() {
    window.iosGlide.stop();
    const sc = $('#tv-scroll', root);
    if (sc) TV.scrollY = sc.parentElement.scrollTop;
  }
  // While the controller moves the page, where it's going counts, not where it is.
  root.addEventListener('scroll', (e) => {
    const reg = ios() && e.target;
    if (!reg || !reg.classList.contains('tv-region') || reg.parentElement !== stage()) return;
    rail(reg.scrollTop);
    if (window.iosGlide.on(reg)) return;
    TV.scrollY = Math.max(0, reg.scrollTop);
    clearTop(TV.scrollY);
    growDown(reg, 2);
    growAtRest(reg, 200);
  }, true);
  function keepInView(el, instant) {
    // In the setup steps, the list scrolls inside its page: the focused item is brought into it.
    const inputs = el.closest('.ss-scroll');
    if (inputs) {
      const top = (el.getBoundingClientRect().top - inputs.getBoundingClientRect().top) / (TV.k || 1) + inputs.scrollTop;
      if (top < inputs.scrollTop + 12) inputs.scrollTo({ top: Math.max(0, top - 12), behavior: instant ? 'auto' : 'smooth' });
      else if (top + el.offsetHeight > inputs.scrollTop + inputs.clientHeight - 12) inputs.scrollTo({ top: top + el.offsetHeight - inputs.clientHeight + 12, behavior: instant ? 'auto' : 'smooth' });
      return;
    }
    const r = el.closest('.tv-row');
    if (r) {
      const view = r.parentElement, items = $$('[data-f]', r);
      const i = items.indexOf(el);
      // Keep one tile before the focused one in view (two near the end), and never slide past the last.
      const lead = items[Math.max(0, i - 1)];
      const maxX = Math.max(0, r.scrollWidth - (view.clientWidth - SX * 2));
      // A tile can sit in a wrapper (for its badges), so measure the row's own child.
      const cell = lead && ([...r.children].find((c) => c.contains(lead)) || lead);
      const x = i === 0 || !cell ? 0 : Math.max(0, Math.min(cell.offsetLeft, maxX));
      if (ios()) glide(view, 'scrollLeft', x, instant);
      else slideRow(r, x, instant);
    }
    // The file browser's lists and a long sheet scroll on their own.
    const box = el.closest('.tb-list, .tb-side, .tv-sheet-in');
    if (box) {
      const top = el.offsetTop - box.offsetTop, pad = 24;
      if (top - box.scrollTop < pad) box.scrollTo({ top: Math.max(0, top - pad), behavior: instant ? 'auto' : 'smooth' });
      else if (top + el.offsetHeight - box.scrollTop > box.clientHeight - pad) box.scrollTo({ top: top + el.offsetHeight - box.clientHeight + pad, behavior: instant ? 'auto' : 'smooth' });
      return;
    }
    if (el.closest('.tv-sheet, .tv-viewer')) return;
    // The bar at the top (Back, the tabs): the page goes back to its top too.
    if (el.closest('.tv-bar')) { if (TV.scrollY) setScroll(0, instant); return; }
    const sc = $('#tv-scroll', root);
    if (!sc || !sc.contains(el)) return;
    const reg = sc.parentElement, H = reg.clientHeight;
    // Where the element sits in the scrolling content.
    let top = 0, n = el;
    while (n && n !== sc) { top += n.offsetTop; n = n.offsetParent; }
    const h = el.offsetHeight;
    let y = TV.scrollY || 0;
    if (TV.view === 'home') {
      // Home: the hero, then each row moving up into its place.
      const sec = el.closest('.tv-sec');
      // Info boxes with nothing to press can't take the focus: they show with the row under them.
      let top = sec;
      while (top && top.previousElementSibling && top.previousElementSibling.matches('.tv-hbox.still')) top = top.previousElementSibling;
      y = !top ? 0 : top.offsetTop - 24;
    } else {
      const pad = 70;
      if (top - y < pad) y = top - pad;
      if (top + h - y > H - pad) y = top + h - H + pad;
      // Anything that fits on the first screen shows with the page's top (its title, its logo).
      if (top < 260 || top + h < H - pad) y = 0;
    }
    setScroll(y, instant);
  }

  function slideRow(r, x, instant) {
    if (instant) r.style.transition = 'none';
    r.style.transform = `translateX(${-x}px)`;
    if (instant) requestAnimationFrame(() => { r.style.transition = ''; });
  }

  // The genre chips' highlight slides from one to the next.
  function movePill() {
    const p = $('.tv-chip-pill', root), on = $('.tv-chip.on', root);
    if (!p || !on) return;
    const from = TV.pill;
    const to = { x: on.offsetLeft, w: on.offsetWidth };
    p.style.transition = 'none';
    if (from) { p.style.transform = `translateX(${from.x}px)`; p.style.width = from.w + 'px'; }
    void p.offsetWidth;
    p.style.transition = '';
    p.style.transform = `translateX(${to.x}px)`;
    p.style.width = to.w + 'px';
    TV.pill = to;
  }

  function moveTabPill(slide) {
    // Out of Big Picture (or between pages) there's no stage: nothing to measure.
    const st = stage();
    if (!st) return;
    const p = $('.tv-tab-pill', st), on = $('.tv-tab.on', st);
    if (!p) return;
    watchNav();
    if (!on) { p.style.opacity = '0'; TV.tabPill = null; return; }
    const to = { x: on.offsetLeft, w: on.offsetWidth };
    const from = TV.tabPill;
    p.style.transition = 'none';
    if (from && slide && !still()) { p.style.transform = `translateX(${from.x}px)`; p.style.width = from.w + 'px'; void p.offsetWidth; p.style.transition = ''; }
    p.style.transform = `translateX(${to.x}px)`;
    p.style.width = to.w + 'px';
    TV.tabPill = to;
  }
  // The pill is measured from the tabs, which change size when the font arrives or the bar tightens:
  // measured again then, so it never sits beside the open section.
  let navSeen = null;
  const navRO = window.ResizeObserver ? new ResizeObserver(() => moveTabPill(false)) : null;
  // Leaving Big Picture takes the bar away: it's watched no more (its last resize, to nothing,
  // came after the stage was gone and threw an error each time).
  function unwatchNav() {
    if (navRO) navRO.disconnect();
    navSeen = null;
  }
  function watchNav() {
    const st = stage();
    if (!st) return;
    const nav = $('.tv-nav', st);
    if (!navRO || !nav || nav === navSeen) return;
    navRO.disconnect();
    navRO.observe(nav);
    navSeen = nav;
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => moveTabPill(false)).catch(() => {});

  // Up, down, left and right: the nearest thing in that direction, rows first.
  function move(dir) {
    TV.parked = false;
    const cur = focused();
    const scope = (TV.sheet && topSheet()) || stage();
    const all = $$('[data-f]', scope).filter((e) => (!e.disabled || e === cur) && !e.closest('.tv-sheet.out'));
    if (!cur) { if (all[0]) focus(all[0]); return; }
    // Within a row, left and right go to the neighbour wherever it has slid to.
    const rowEl = cur.closest('.tv-row, .tv-acts, .tv-shots, .tv-nav');
    if (rowEl && (dir === 'left' || dir === 'right')) {
      const items = $$('[data-f]', rowEl).filter((e) => !e.disabled);
      const n = items[items.indexOf(cur) + (dir === 'right' ? 1 : -1)];
      if (n) return focus(n);
      if (rowEl.classList.contains('tv-row') || rowEl.classList.contains('tv-nav') || rowEl.classList.contains('tv-acts')) return;
    }
    // Home: up from the row of your games stops at the team's note first, when there is one.
    // Down from it goes back to the game you were on.
    if (dir === 'up' && !TV.sheet && cur.closest('.tv-dock')) {
      const note = $('.tv-stage:not(.leaving) .tv-notes [data-tvact="noteurl"]', root) || $('.tv-stage:not(.leaving) .tv-notes [data-f]', root);
      if (note) { TV.noteFrom = cur.dataset.key; return focus(note); }
    }
    if (dir === 'down' && !TV.sheet && cur.closest('.tv-notes')) {
      const below = $$('[data-f]', cur.closest('.tv-notes')).find((e) => r0(e).top >= r0(cur).bottom - 4);
      const dock = (TV.noteFrom && $(`.tv-stage:not(.leaving) .tv-dock [data-key="${CSS.escape(TV.noteFrom)}"]`, root)) || $('.tv-stage:not(.leaving) .tv-dock [data-f]', root);
      if (below || dock) return focus(below || dock);
    }
    // Rows remember where you were; coming back lands there.
    const fromRow = cur.closest('.tv-row');
    if (fromRow) TV.row[fromRow.dataset.row] = cur.dataset.key;
    const r = cur.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const regionEl = $('.tv-region', root);
    const reg = regionEl ? regionEl.getBoundingClientRect() : null;
    let best = null, bestScore = Infinity;
    // Up and down stay in the page while there's somewhere to go in it: the header (the tabs) is
    // always on screen, and a row scrolled up out of view under it could lose to the tabs by a
    // few pixels. The header is for when there's nothing more that way.
    const page = (dir === 'up' || dir === 'down') && cur.closest('.tv-region');
    let inBest = null, inScore = Infinity;
    for (const e of all) {
      if (e === cur) continue;
      const q = e.getBoundingClientRect();
      if (!q.width) continue;
      const ex = q.left + q.width / 2, ey = q.top + q.height / 2;
      const dx = ex - cx, dy = ey - cy;
      let main, side;
      // How far apart sideways: nothing when they overlap (a wide panel right above or below
      // counts as straight ahead), then a little for how far their middles are apart.
      const gapX = Math.max(0, Math.max(q.left, r.left) - Math.min(q.right, r.right)), gapY = Math.max(0, Math.max(q.top, r.top) - Math.min(q.bottom, r.bottom));
      if (dir === 'right') { if (q.left < r.right - 4) continue; main = q.left - r.right + Math.abs(dx) * 0.1; side = gapY + Math.abs(dy) * 0.05; }
      else if (dir === 'left') { if (q.right > r.left + 4) continue; main = r.left - q.right + Math.abs(dx) * 0.1; side = gapY + Math.abs(dy) * 0.05; }
      else if (dir === 'down') { if (q.top < r.bottom - 4) continue; main = q.top - r.bottom + Math.abs(dy) * 0.1; side = gapX + Math.abs(dx) * 0.05; }
      else { if (q.bottom > r.top + 4) continue; main = r.top - q.bottom + Math.abs(dy) * 0.1; side = gapX + Math.abs(dx) * 0.05; }
      // Tiles slid out of a row's view don't count when coming in from above or below.
      if ((dir === 'down' || dir === 'up') && reg && (q.right < reg.left || q.left > reg.right)) continue;
      const score = main + Math.abs(side) * 2.4;
      if (score < bestScore) { bestScore = score; best = e; }
      if (page && score < inScore && page.contains(e)) { inScore = score; inBest = e; }
    }
    if (inBest) best = inBest;
    // Home: up and down stop at an info box on the way. Its buttons sit at its right end, so the
    // nearest thing straight down from a cover could be the row past it.
    if ((dir === 'up' || dir === 'down') && TV.view === 'home' && !TV.sheet) best = boxOnTheWay(cur, best, dir) || best;
    if (!best) return;
    const into = best.closest('.tv-row');
    // From an info box's buttons (at its right end) or a banner (as wide as the page) into a row it
    // hasn't been in: the row's start, not whichever cover happens to sit below.
    if (into && cur.closest('.tv-hbox, .tv-hban') && !TV.row[into.dataset.row]) best = $('[data-f]', into) || best;
    if (into && into !== fromRow && TV.row[into.dataset.row]) {
      const back = $$('[data-f]', into).find((x) => x.dataset.key === TV.row[into.dataset.row]);
      if (back) best = back;
    }
    focus(best);
  }

  // The first button of an info box between where the focus is and where it's going on Home (its
  // rows, boxes and banners are the page's sections, top to bottom), or null when there's none.
  function boxOnTheWay(cur, best, dir) {
    const sc = cur.closest('#tv-scroll');
    if (!sc) return null;
    const secs = [...sc.children];
    const past = dir === 'down' ? secs.length : -1;
    const at = (e) => { const s = e && e.closest('#tv-scroll > *'); return s ? secs.indexOf(s) : past; };
    const step = dir === 'down' ? 1 : -1, to = at(best);
    for (let i = at(cur) + step; i !== to && i >= 0 && i < secs.length; i += step) {
      const btn = secs[i].matches('.tv-hbox') && $('[data-f]', secs[i]);
      if (btn) return btn;
    }
    return null;
  }

  function go(view, arg, opts = {}) {
    // A sheet left open doesn't follow to the next page.
    if (TV.sheet) { TV.sheet = null; for (const sh of $$('.tv-sheet', root)) sh.remove(); }
    TV.back.push({ view: TV.view, arg: TV.arg, key: (opts.fly && opts.fly.key) || (focused() || {}).dataset?.key, y: TV.scrollY, x: rowAt(focused()), fly: opts.fly || null });
    if (GAMEVIEWS.includes(view)) TV.from = GAMEVIEWS.includes(TV.view) ? TV.from : TV.view;
    TV.view = view; TV.arg = arg;
    // Its saves are read again each time its page is opened: a session made a copy since, or the
    // website didn't answer the last time.
    if (view === 'gsaves') delete TV.saves[arg];
    if (view === 'mods') modsOpened(arg);
    TV.enter = opts.enter || (view === 'game' ? 'game' : 'in');
    TV.scrollY = 0;
    if (!opts.quiet) sfx('open');
    draw();
  }

  function back() {
    if (TV.sheet) { if (TV.sheet.back && TV.sheet.back()) return; return closeSheet(); }
    // Discover narrowed to a tag: B takes the tag off first.
    if (TV.view === 'discover' && TV.dtag) { sfx('back'); TV.dtag = ''; TV.focusKey = 'g:@filter'; return discoverRedraw(); }
    const b = TV.back.pop();
    if (!b) {
      if (TV.view !== 'home') { TV.view = 'home'; TV.enter = 'back'; draw(); return; }
      // Back on Home: offer the way out, like Steam (B or Esc, then A).
      const out = !mobile() || touchHere();
      return sheet(out ? t('Leave Big Picture mode') : t('Quit RecompLauncher'), [
        ...(out ? [{ label: t('Leave Big Picture mode'), sub: mobile() ? t('The phone layout, for playing with your fingers') : t('Back to the desktop view, for mouse and keyboard'), icon: 'chevL', run: () => leave() }] : []),
        // An iPhone's apps are closed by the player, from the app switcher, never by themselves.
        ...(ios() ? [] : [{ label: t('Quit RecompLauncher'), icon: 'close', run: () => invoke('quit_launcher').catch(fail) }]),
        { label: t('Cancel'), icon: 'check', run: () => {} },
      ]);
    }
    TV.view = b.view; TV.arg = b.arg; TV.focusKey = b.key;
    TV.enter = b.fly && !calm() ? 'thruback' : 'back';
    draw();
    if (ios()) putBack(b);
    else if (b.y) { setScroll(b.y, true); const f = focused(); if (f) keepInView(f, true); }
    if (b.fly) requestAnimationFrame(() => flyBack(b.fly));
    // Back from signing in, say: the page stands as it was, and is read again.
    if (TV.view === 'gsaves') loadGameSaves(TV.arg);
  }

  // An iPhone or iPad: the page and the row you left are where a finger left them, and move only if the
  // game you were on isn't in view there (a row that's gone, a shorter list).
  function rowAt(el) {
    const view = ios() && el && el.closest('.tv-rowview');
    return view ? view.scrollLeft : 0;
  }
  function putBack(b) {
    const f = focused(), view = f && f.closest('.tv-rowview');
    if (view) glide(view, 'scrollLeft', b.x || 0, true);
    setScroll(b.y || 0, true);
    if (f && !seen(f)) keepInView(f, true);
  }
  function seen(el) {
    const reg = el.closest('.tv-region');
    if (!reg) return true;
    const a = r0(el), b = r0(reg);
    return a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
  }

  function tab(step) {
    const order = tvTabs().map((x) => x[0]);
    const i = order.indexOf(tabOf());
    switchTo(order[(i + step + order.length) % order.length], step > 0 ? 'right' : 'left');
  }
  function switchTo(view, enter) {
    if (TV.sheet) closeSheet();
    // Home asks for the website's list again (at most once a minute), as the desktop's does.
    if (view === 'home') homeMaybe();
    TV.back = [];
    TV.view = view; TV.arg = null;
    TV.enter = enter || 'in';
    TV.scrollY = 0;
    sfx('tab');
    draw();
  }

  // The same pick as the desktop's Where it saves: the player's folder from now on, or in place
  // of the named one for a game set up without Easy Setup.
  async function pickSavesFolder(id) {
    const p = await pickFile({ title: t('The folder where the game keeps its saves'), directory: true }).catch(fail);
    if (!p) return;
    try { S.library[id] = await invoke(placeCommand(TV.saves[id]), { id, path: typeof p === 'string' ? p : p.path }); } catch (e) { return fail(e); }
    toast(t('Saved. Backups and cloud saves use that folder now.'));
    return loadGameSaves(id);
  }

  async function activate(el) {
    if (!el || el.disabled) return;
    // With a sheet open, only what's on it can be picked.
    if (TV.sheet && !el.closest('.tv-sheet')) return;
    if (el.dataset.sheet !== undefined) { const it = TV.sheet && TV.sheet.items[Number(el.dataset.sheet)]; if (!(TV.sheet && TV.sheet.keep)) closeSheet(); TV.calm = performance.now() + 300; if (it && it.run) { sfx('select'); await it.run(); } return; }
    if (el.dataset.tab) return switchTo(el.dataset.tab, 'in');
    if (el.dataset.genre !== undefined) {
      if (TV.genre === el.dataset.genre) return;
      sfx('select');
      TV.genre = el.dataset.genre; TV.focusKey = el.dataset.key; TV.swap = true;
      const keepY = TV.scrollY;
      draw(true);
      setScroll(keepY, false);
      return;
    }
    if (el.dataset.toggle === 'start_at_login') { sfx('select'); await startAtLogin(!S.settings.start_at_login); draw(true); return; }
    if (el.dataset.toggle) { sfx('select'); const k = el.dataset.toggle, on = k === 'sounds' || k === 'discord' || k === 'auto_install' ? S.settings[k] !== false : !!S.settings[k]; await saveSettings({ [k]: !on }); draw(true); if (k === 'steam_sync' && !on && window.steamSync) window.steamSync(false); if (k === 'auto_update_all' && !on) checkUpdates(); if (k === 'mods_auto_all' && !on) autoUpdateAllMods(); return; }
    if (el.dataset.modsAuto) { sfx('select'); await toggleModsAuto(el.dataset.modsAuto); draw(true); return; }
    if (el.dataset.plugOn) { sfx('select'); await togglePlugin(el.dataset.plugOn); return; }
    if (el.dataset.plugGet) return window.plugGetListed(el.dataset.plugGet, false, plugAskTV);
    if (el.dataset.plugUpd) return window.plugGetListed(el.dataset.plugUpd, true, plugAskTV);
    if (el.dataset.plugRelist) { sfx('select'); return window.plugLoadCatalog(true); }
    if (el.dataset.shotI !== undefined) { sfx('select'); return shotView(Number(el.dataset.shotI)); }
    if (el.dataset.gset) return cycleSetting(el, 1);
    if (el.dataset.gbmod) return tvGbMod(TV.arg, el.dataset.gbmod);
    if (el.dataset.allRetry) { sfx('select'); return allLoad(el.dataset.allRetry); }
    if (el.dataset.tsRetry) { sfx('select'); return tsRetry(el.dataset.tsRetry); }
    if (el.dataset.gbRetry) { sfx('select'); return gbLoad(el.dataset.gbRetry); }
    if (el.dataset.mod) {
      const full = el.dataset.mod, have = ((S.mods[TV.arg] || {}).installed || []).some((x) => x.full === full);
      if (modBusy[full]) return;
      sfx('select');
      return have ? tvInstalledMod(TV.arg, full) : installMod(TV.arg, full);
    }
    // Home's dock: A plays (or installs, updates, sets up); the game's page is Y.
    if (el.dataset.dock) { const m = mainItem(libAppOf(el.dataset.dock)); if (m) { sfx('select'); return m.run(); } return fly(el, el.dataset.dock); }
    if (el.dataset.seg) return segStep(el.dataset.tvact, 1);
    const act = el.dataset.tvact, id = el.dataset.id;
    switch (act) {
      case 'play': sfx('select'); return play(id);
      case 'resume': sfx('select'); return invoke('resume_game').catch(fail);
      case 'cancel': return cancelDownload(id).then(() => draw(true));
      case 'dl-resume': sfx('select'); return resumeDl(id);
      case 'selfupdate': sfx('select'); return selfUpdate();
      case 'install': sfx('select'); return startInstall(id).then(() => draw(true));
      case 'page': return go('game', id);
      case 'player': if (window.achTV && window.achTV.isMine(id)) return go('achievements'); return go('player', id);
      case 'pv-report': sfx('open'); return reportPlayerTV(id);
      case 'pv-again': window.achTV.again(id); return draw(true);
      case 'back': return back();
      case 'leave': return leave();
      // Android: over to the Big Picture made for phones (phone.js), kept as the player's pick.
      case 'bpstyle': await saveUi({ bp_style: 'phone' }, true); await leave(); return window.phoneBp && window.phoneBp.enter(padHere());
      case 'monitor': sfx('open'); return tvMonitorSheet();
      case 'bgpic': sfx('open'); await pickBackdrop(); TV.panelKey = null; return draw(true);
      case 'devname': return tvDevName();
      case 'homerows': return tvRowsSheet();
      // Asking for a review after a long session, as Settings > Reviews has it on the desktop.
      case 'reviewask': sfx('select'); await window.setReviewAsk(!window.reviewAskOn()); return draw(true);
      // Show sponsored content, the same setting as the desktop's (stored the other way round).
      case 'sponsored': sfx('select'); await saveUi({ hide_buy: !sponsLocalOff() }); return draw(true);
      case 'lang': sfx('open'); return pickLang();
      case 'account':
        sfx('open');
        if (!(S.account && S.account.signedIn)) return window.signIn && window.signIn(false);
        return sheet(S.account.user.username, [
          { label: t('Stay signed in'), sub: t('Nothing changes'), icon: 'chevL', run: () => {} },
          { label: t('Sign out'), sub: t('Your saves stay on this PC'), icon: 'user', run: () => window.signOut && window.signOut() },
        ]);
      case 'versions': return pickVersion(id);
      case 'xfollow': { const f = window.followLink(byId(id)); if (f) { sfx('select'); invoke('open_url', { url: f }).catch(fail); } return; }
      case 'follow': { const d = devOf(byId(id)); if (d) { sfx('select'); await toggleFollow(d.slug); draw(true); } return; }
      case 'shots': await loadAllShots(); return go('shots', id);
      case 'mods': return go('mods', id);
      case 'gsettings': return go('gsettings', id);
      case 'unsave': sfx('select'); await removeFromLibrary(id); TV.focusKey = 'g-main'; return draw(true);
      case 'notex': sfx('back'); return closeNote(el.dataset.n).then(() => draw(true));
      case 'noteurl': { const u = httpsOnly(el.dataset.url); return u ? invoke('open_url', { url: u }).catch(fail) : null; }
      // Home's info boxes and banners, from the website's list.
      case 'hbgo': return tvHomeBoxGo(id);
      case 'hbclose': return tvHomeBoxClose(id);
      case 'romadd': sfx('select'); await addRomFolder(); return draw(true);
      case 'spgo': { const n = Number(id); if (!n) return; sfx('select'); return invoke('open_url', { url: `${SITE}/api/spons.php?go=${n}` }).catch(fail); }
      case 'haveit': sfx('select'); return window.haveIt(id);
      case 'pick-copy': case 'setup': case 'setup-reopen': sfx('select'); return tvSetup(id);
      case 'setupreq': return tvSetupReq(id);
      case 'pickgame': { const p = $('[data-key^="inc:"]'); if (p) { sfx('move'); focus(p); } return; }
      case 'addlib': sfx('select'); await addToLibrary(id); TV.focusKey = 'g-main'; return draw(true);
      case 'dsearch': return tvSearch();
      case 'recomp-req': return tvRequest();
      case 'signin': sfx('select'); return window.signIn && window.signIn(false);
      case 'tag': sfx('select'); TV.dtag = el.dataset.tag; TV.genre = ''; TV.dq = ''; TV.dorigin = ''; TV.gridShown = {}; return go('discover');
      case 'dtagclear': sfx('back'); TV.dtag = ''; TV.focusKey = 'g:@filter'; return discoverRedraw();
      case 'dfilter': return tvFilter();
      case 'dended': {
        sfx('select');
        // Closing: the box fades out first, then the page is drawn without it.
        if (TV.dendedOpen && !calm()) { const box = el.closest('.tv-ended'); if (box) { box.classList.add('out'); await new Promise((r) => setTimeout(r, 200)); } }
        TV.dendedOpen = !TV.dendedOpen; TV.endedAnim = TV.dendedOpen; TV.focusKey = 'g:@ended';
        draw(true);
        TV.endedAnim = false;
        // Opening: the page scrolls down with it, so the first row of covers is in view.
        const head = TV.dendedOpen ? $('.tv-stage:not(.leaving) .tv-ended-head', root) : null, reg = head && $('#tv-scroll', root) && $('#tv-scroll', root).parentElement;
        if (head && reg) setScroll((TV.scrollY || 0) + r0(head).top - r0(reg).top - 140);
        return;
      }
      case 'bind': return bindSheet(id, el.dataset.k, Number(el.dataset.a));
      case 'bindreset': { sfx('select'); try { await invoke('reset_game_bindings', { id, setting: el.dataset.k }); } catch (e) { fail(e); } forgetSetup(id); TV.focusKey = el.dataset.key; return loadSetup(id); }
      case 'gadv': sfx('select'); await saveUi({ adv_open: Object.assign({}, (S.settings.ui || {}).adv_open || {}, { [id]: !advOpen(id) }) }, true); TV.focusKey = 'gs:@adv'; return draw(true);
      case 'gaction': {
        const run = async () => { try { const r = await invoke('game_action', { id, action: el.dataset.k }); if (r) toast(t(r)); } catch (e) { fail(e); } };
        const a = ((S.setup[id] || {}).actions || []).find((x) => x.id === el.dataset.k);
        if (!a || a.kind !== 'clear') return run();
        return sheet(tf('Clear its {what}?', { what: a.label.toLowerCase() }), [
          { label: t('Keep it'), sub: t('Nothing changes'), icon: 'chevL', run: () => {} },
          { label: t('Clear it'), sub: a.help, icon: 'bin', run },
        ]);
      }
      case 'more': return openGameSheet(id);
      case 'about': sfx('open'); return go('about');
      case 'support': sfx('select'); return invoke('open_url', { url: SUPPORT }).catch(fail);
      case 'star': return starSheet();
      case 'storage': sfx('open'); TV.sizes = null; return go('storage');
      case 'padtest': return padTestSheet();
      case 'custom': return go('custom');
      // Opened: the plugin list is read again from the site, once each time.
      case 'plugins': sfx('open'); if (window.plugLoadCatalog) window.plugLoadCatalog(true); return go('plugins');
      case 'steamsync': sfx('select'); return window.steamSync && window.steamSync(false);
      // Redrawn after: Keep Steam in Sync may have turned off.
      case 'steamremove': sfx('select'); if (window.steamRemoveAll) await window.steamRemoveAll(); return draw(true);
      case 'moveto': sfx('open'); return moveListing(id, el.dataset.to).then(() => { if (TV.view === 'game' && TV.arg === id) { TV.arg = el.dataset.to; draw(true); } });
      case 'saves': sfx('open'); TV.savesAll = null; return go('saves');
      case 'shotsdir': {
        sfx('open');
        const dir = S.pictures || S.settings.screenshots_dir || '';
        return sheet(t('Screenshots Folder'), [
          { label: t('Change'), sub: t('Choose a folder for your screenshots'), icon: 'folder', run: () => window.pickShotsFolder && window.pickShotsFolder() },
          ...(S.settings.screenshots_dir ? [{ label: t('Use Default'), sub: t('Save screenshots in the usual folder again'), icon: 'refresh', run: () => window.setShotsFolder && window.setShotsFolder(null) }] : []),
          { label: t('Open the folder'), sub: dir, icon: 'openfolder', run: () => invoke('open_shots', { id: null }).catch(fail) },
        ]);
      }
      case 'gsaves': return go('gsaves', id);
      case 'stor': {
        const g = S.library[id];
        if (!g) return;
        sfx('open');
        return sheet(g.name, [
          ...(!S.running.has(id) && !S.jobs[id] && !S.uninstalling.has(id) ? [{ label: t('Uninstall'), sub: t('Take it off this PC'), icon: 'bin', cls: 'danger', run: () => tvUninstall(id) }] : []),
          { label: t('Open its folder'), sub: g.path, icon: 'folder', run: () => invoke('open_folder', { id }).catch(fail) },
          { label: t('Game page'), icon: 'page', run: () => go('game', id) },
        ]);
      }
      case 'gs-sync': {
        const sv = TV.saves[id];
        if (sv?.busy) return;
        if (sv && sv !== 'loading') sv.busy = true;
        draw(true);
        try { await syncCloudNow(id); } catch (e) { fail(e); }
        delete S.saves[id];
        return loadGameSaves(id);
      }
      case 'gs-cloud': {
        sfx('select');
        const g = S.library[id] || {};
        try { S.library[id] = await invoke('saves_cloud', { id, on: !cloudOn(g) }); } catch (e) { fail(e); }
        return loadGameSaves(id);
      }
      case 'gs-share': {
        sfx('select');
        const title = saveShareTitle(id);
        if (title) await toggleSaveShare(title);
        return draw(true);
      }
      case 'gs-more': sfx('select'); S.savesMore.add(id); return draw(true);
      case 'gs-less': sfx('select'); S.savesMore.delete(id); return draw(true);
      case 'gs-backup': {
        sfx('select');
        try { const c = await invoke('saves_backup', { id }); toast(c ? t('Backed up.') : t('Nothing changed since the last copy.')); } catch (e) { fail(e); }
        return loadGameSaves(id);
      }
      case 'gs-open': return invoke('saves_open', { id }).catch(fail);
      case 'gs-place': return pickSavesFolder(id);
      case 'gs-spot': {
        sfx('open');
        const open = { label: t('Open'), sub: t('Where the game keeps its saves'), icon: 'folder', run: () => invoke('saves_open', { id }).catch(fail) };
        const change = { label: t('Change'), sub: t('The folder where the game keeps its saves'), icon: 'folder', run: () => pickSavesFolder(id) };
        return sheet(t('Where it saves'), el.dataset.exists ? [open, change] : [change]);
      }
      case 'gs-named': {
        sfx('select');
        try { S.library[id] = await invoke('saves_set_override', { id, path: null }); } catch (e) { return fail(e); }
        toast(t('Saved. Backups and cloud saves use that folder again.'));
        return loadGameSaves(id);
      }
      case 'gs-restore': {
        sfx('open');
        const name = el.dataset.name || null, v = el.dataset.v || null, cv = el.dataset.cv || null;
        const del = { label: t('Delete from the cloud'), sub: t('Gone from your account for good. Copies on this PC stay.'), icon: 'bin', cls: 'danger', run: async () => { try { await invoke('saves_cloud_delete', { id, v: cv }); toast(t('Deleted from the cloud.')); } catch (e) { fail(e); } loadGameSaves(id); } };
        return sheet(t('Restore this save?'), [
          { label: t('Keep what\'s there'), sub: t('Nothing changes'), icon: 'chevL', run: () => {} },
          { label: t('Restore it'), sub: t('It takes the place of the game\'s saves on this PC'), icon: 'history', run: async () => { await restoreSave(id, name, v); loadGameSaves(id); } },
          ...(cv ? [del] : []),
        ]);
      }
    }
    if (el.dataset.goGame) {
      // A tile grows into the page; buttons and list items just go there.
      if (el.matches('.tv-fcase, .tv-poster, .tv-card, .tv-dk')) return fly(el, el.dataset.goGame);
      go('game', el.dataset.goGame);
      // A build's row on Downloads: its window on top, unless the build ended since the row was drawn.
      if (el.dataset.buildOpen && (S.setupJobs || {})[el.dataset.goGame]) tvSetup(el.dataset.goGame);
      return;
    }
  }

  // Backdrop: Your Picture. Picked with the launcher's own browser (made for a controller here); the
  // core keeps a copy, so moving or deleting the file later changes nothing. Its name is kept to show.
  async function pickBackdrop() {
    const filters = [{ name: t('Pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }];
    const p = await pickFile({ title: tc('Your Picture|backdrop'), directory: false, multiple: false, filters }).catch(fail);
    const path = p && (typeof p === 'string' ? p : p.path);
    if (!path) return null;
    const kept = await invoke('backdrop_pick', { path }).catch(fail);
    if (!kept) return null;
    await saveUi({ tv_bg: 'pic', tv_bg_file: kept, tv_bg_name: String(path).split(/[\\/]/).pop() });
    return kept;
  }
  // Settings with a few choices side by side: A or right goes to the next, left to the one before.
  async function segStep(act, dir) {
    const roll = (list, cur) => list[(list.indexOf(cur) + dir + list.length) % list.length];
    const ui = S.settings.ui || {};
    sfx('select');
    if (act === 'size') { await saveSettings({ tv_size: roll(['', 'small', 'medium', 'large'], S.settings.tv_size || '') }); TV.pill = null; TV.tabPill = null; }
    else if (act === 'libview') await saveUi({ tv_view: roll(['', 'wide', 'list', 'flow'], ui.tv_view || '') });
    else if (act === 'casecolor') await saveUi({ tv_case: roll(['', 'blue'], ui.tv_case || '') });
    else if (act === 'covsize') await saveUi({ tv_covers: roll(['small', '', 'large'], ui.tv_covers || '') });
    else if (act === 'bare') await saveUi({ hide_names: roll([false, true], !!ui.hide_names) });
    else if (act === 'tilecons') await saveUi({ hide_tile_consoles: roll([false, true], !!ui.hide_tile_consoles) });
    else if (act === 'flowlay') await saveUi({ tv_flow: roll(['', 'flat', 'arc'], flowLayKey()) });
    else if (act === 'flowmot') await saveUi({ tv_motion: roll(['', 'snap', 'ease'], flowMotion()) });
    else if (act === 'flowdet') await saveUi({ tv_details: roll(['', 'pill'], flowDet()) });
    else if (act === 'homeview') await saveUi({ tv_home: roll(['', 'pinned'], ui.tv_home || '') });
    else if (act === 'dockview') await saveUi({ tv_dock: roll(['', 'wide'], ui.tv_dock || '') });
    else if (act === 'bgmode') {
      const next = roll(bgModes(), ownBg() ? 'pic' : bgMode() === 'pic' ? '' : bgMode());
      // Your Picture with none kept yet: the player picks one first. Cancelled, nothing changes.
      if (next === 'pic' && !ui.tv_bg_file) await pickBackdrop();
      else await saveUi({ tv_bg: next });
    }
    else if (act === 'accent') { await saveUi({ tv_accent: roll(['', 'teal', 'purple', 'orange', 'pink'], ui.tv_accent || '') }); setTone(TV.toneWant); }
    else if (act === 'clock') await saveUi({ clock: roll(['', '12', '24'], ui.clock || '') });
    else if (act === 'saver') await saveUi({ tv_saver: roll(['', '5', '10', '30'], ui.tv_saver || '') });
    else if (act === 'glyphs') await saveUi({ tv_glyphs: roll(['', 'xbox', 'ps', 'nintendo', 'steam'], ui.tv_glyphs || '') });
    // A handheld's second screen (second.js): on unless turned off.
    else if (act === 'second') await saveUi({ second_screen: roll(['', 'off'], ui.second_screen || '') });
    else if (act === 'ioswith') await saveUi({ ios_get: roll(iosWith().map(([k]) => k), iosWithNow()[0]) || null });
    else if (act === 'iossign') return window.iosGames.setUp();
    else if (act === 'hidename') await saveSettings({ hide_name: roll(HIDE_NAME.map(([k]) => k), S.settings.hide_name || '') }, true);
    else if (act === 'theme') {
      const now = ui.theme === 'light' ? 2 : ui.oled ? 1 : 0, next = (now + dir + 3) % 3;
      await saveUi({ theme: next === 2 ? 'light' : '', oled: next === 1 });
      if (window.renderSide) window.renderSide();
      setTone(null);
    }
    TV.panelKey = null;
    return draw(true);
  }

  // The notes scroll inside the dialog; a dialog without them scrolls as a whole.
  function dialogScroll(dlg, dir) {
    const box = $('.md', dlg) || $('.modal', dlg);
    if (!box) return;
    box.scrollBy({ top: dir * 200, behavior: 'smooth' });
  }
  // Up or down in a dialog whose text goes on past its edge that way (What's New) scrolls the text
  // while nothing to pick shows up on screen that way, instead of jumping the highlight past it.
  function dialogReads(dlg, dir) {
    const box = $('.md', dlg) || $('.modal', dlg);
    if (!box) return false;
    const more = dir > 0 ? box.scrollTop + box.clientHeight < box.scrollHeight - 2 : box.scrollTop > 2;
    if (!more) return false;
    const lit = $('.pad-focus', dlg) || document.activeElement;
    if (!lit || !dlg.contains(lit)) return true;
    const from = lit.getBoundingClientRect(), view = box.getBoundingClientRect();
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      const ahead = dir > 0 ? r.top >= from.bottom - 4 : r.bottom <= from.top + 4;
      return ahead && r.height > 2 && r.top >= view.top && r.bottom <= view.bottom;
    };
    return !$$('button, a[href], input, select, textarea, [data-x]', box).some(shown);
  }
  // A dialog from the desktop view (one without a sheet of its own): the desktop's own controller
  // handling moves the highlight between its buttons, switches and lists, so every choice in it
  // can be picked, not just its main button.
  function dialogPad(dlg, name) {
    if (name === 'b') { if (!dlg.dataset.busy) dlg.remove(); return; }
    const dir = { up: -1, down: 1, left: 0, right: 0 }[name];
    if (name !== 'a' && dir === undefined) return;
    if (!window.deskPad) {
      if (dir) dialogScroll(dlg, dir);
      return;
    }
    // Nothing lit yet: the first press lights its main button, and A presses it at once, as before.
    const active = document.activeElement;
    const lit = $('.pad-focus', dlg) || (active && active !== dlg && dlg.contains(active));
    if (!lit) {
      window.deskPad('down');
      if (name !== 'a') return;
    }
    if (dir && dialogReads(dlg, dir)) return dialogScroll(dlg, dir);
    window.deskPad(name);
  }

  function press(name) {
    if (!TV.on) return false;
    // The screensaver up: any button brings the page back, and does nothing else.
    if (saverClose()) return true;
    // While the camera is flying into or out of a game, it finishes first.
    if (TV.flying) return true;
    // A dialog on top (Restart Steam, Switch games): the d-pad moves between its choices, A picks,
    // B closes it. The newest one, when one opened another.
    const dlg = [...document.querySelectorAll('.scrim')].pop();
    if (dlg) {
      dialogPad(dlg, name);
      return true;
    }
    if ($('.tv-boot', root)) return true;
    if (TV.shot != null && $('.tv-viewer', root)) { shotAct(name); return true; }
    // Just after picking from a sheet, the page under it is changing: a press then is the same
    // press bouncing, not a new one.
    if (TV.calm && performance.now() < TV.calm && !TV.sheet && ['a', 'x', 'y'].includes(name)) return true;
    const cur = focused();
    if (TV.sheet && TV.sheet.keys && TV.sheet.keys(name, cur)) return true;
    if (TV.sort && !TV.sheet) {
      if (name === 'left' || name === 'right') sortMove(name === 'right' ? 1 : -1);
      else if (name === 'a' || name === 'x') endSort(true);
      else if (name === 'b') endSort(false);
      return true;
    }
    switch (name) {
      case 'left': case 'right': if (cur && cur.dataset.gset) { cycleSetting(cur, name === 'right' ? 1 : -1); break; }
        if (cur && cur.dataset.seg && !TV.sheet) { segStep(cur.dataset.tvact, name === 'right' ? 1 : -1); break; }
      // falls through
      case 'up': case 'down': { const before = focused(); move(name); if (focused() !== before) sfx('move'); break; }
      case 'a': activate(cur); break;
      case 'b': if (TV.sheet || TV.back.length || TV.view !== 'home') sfx('back'); back(); break;
      case 'x': if (TV.view === 'mods') { const mm = S.mods[TV.arg]; if (mm && mm !== 'loading' && modStoreChoices(TV.arg, mm).length > 1) { S.modSrc[TV.arg] = modStoreNext(TV.arg, mm); sfx('move'); draw(true); } break; }
        if (TV.view === 'shots' && cur && cur.dataset.shotI !== undefined) { TV.shot = Number(cur.dataset.shotI); shotAct('x'); break; }
        if (TV.sheet && (TV.sheet.vers || TV.sheet.game)) { sfx('back'); closeSheet(); break; }
        if (!TV.sheet) {
          // Options for the game in focus, or the page's game.
          const gid = (cur && (cur.dataset.hero || cur.dataset.goGame || (cur.dataset.tvact === 'stor' && cur.dataset.id))) || (GAMEVIEWS.includes(TV.view) && TV.arg);
          if (gid) openGameSheet(gid);
        }
        break;
      case 'y': {
        if (TV.sheet) break;
        // On Downloads, Y checks every game and RecompLauncher for updates (A still opens a game).
        if (TV.view === 'downloads') { sfx('select'); checkAll(); break; }
        const id = cur && (cur.dataset.hero || cur.dataset.goGame || (cur.closest('.tv-hero') && TV.hero));
        if (id && TV.view !== 'game') {
          // From Home's big picture, the camera flies into that game's cover in the row below.
          const from = cur.matches('.tv-dk, .tv-poster, .tv-fcase, .tv-card') ? cur : $(`.tv-dk[data-dock="${CSS.escape(id)}"]`, stage());
          if (from) fly(from, id); else go('game', id);
        }
        break;
      }
      case 'lb': tab(-1); break;
      case 'rb': tab(1); break;
      case 'menu': switchTo('settings'); break;
      default: return false;
    }
    return true;
  }

  // ---------- the screensaver ----------
  // Settings, Screensaver (ui.tv_saver: '' off, or '5', '10' or '30' minutes; off until the player turns
  // it on). After that long with nothing pressed, Big Picture shows the art of the player's games full
  // screen, one after another, and any button, key, click or touch brings back the page as it was.
  // Only pictures at least 3840 pixels wide: anything smaller looks soft on a TV. They're the website's
  // 4K copies (project_hero_4k, hero_4k), or a background the player set themselves when that's 4K
  // (checked as it loads). Never while a game runs, a dialog is up or the window isn't in front.
  // The picture drifts slowly across (a transition, which the page's resting animations don't pause);
  // it stays still and changes without a fade where motion is reduced or the window draws without the
  // graphics card (cpu-draw).
  const SAVER = { el: null, list: [], i: -1, run: 0, timer: 0, tick: 0, tried: -1, from: null };
  const SAVER_MIN = 3840;
  const SAVER_MAX = 12;
  const SAVER_EACH = 20000;
  const saverMins = () => Number((S.settings.ui || {}).tv_saver) || 0;
  const saverStill = () => document.body.classList.contains('still') || document.body.classList.contains('cpu-draw');
  // A game's 4K picture: a background the player set themselves (only that one), else the website's 4K
  // copy of the recomp's own background, then of the game's.
  function saverPic(a) {
    if (!a) return '';
    if (/^local:/.test(a.hero || '')) return a.hero;
    return a.project_hero_4k || a.hero_4k || '';
  }
  // What it shows: the player's games, last played first, then popular ones from the Catalog in a new
  // order each time, 12 in all. [{ a, g, pic }]
  function saverList(rand = Math.random) {
    const out = [], seen = new Set();
    for (const { g, a } of installed()) {
      const pic = saverPic(a);
      if (pic && !seen.has(a.id)) { seen.add(a.id); out.push({ a, g, pic }); }
    }
    const more = pool().filter((a) => !seen.has(a.id) && !S.library[a.id] && saverPic(a)).sort((x, y) => (y.downloads || 0) - (x.downloads || 0)).slice(0, 30);
    for (let i = more.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [more[i], more[j]] = [more[j], more[i]]; }
    for (const a of more) out.push({ a, g: null, pic: saverPic(a) });
    return out.slice(0, SAVER_MAX);
  }
  // Whether it may come up (or stay up).
  const saverMay = () => TV.on && !TV.booting && !TV.flying && saverMins() > 0 && !S.running.size && !S.away
    && !document.querySelector('.scrim') && !$('.tv-boot', root) && (typeof windowInFront !== 'function' || windowInFront());
  // A picture loaded and decoded, or null when it doesn't load or is under 3840 wide.
  function saverLoad(pic) {
    return new Promise((done) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => (img.decode ? img.decode() : Promise.resolve()).catch(() => {}).then(() => done(img.naturalWidth >= SAVER_MIN ? img : null));
      img.onerror = () => done(null);
      img.src = media(pic);
    });
  }
  // The next one that loads, taking out the ones that don't. -> { item, img } or null.
  async function saverPick(run) {
    while (SAVER.list.length) {
      const k = (SAVER.i + 1) % SAVER.list.length;
      const item = SAVER.list[k];
      const img = await saverLoad(item.pic);
      if (run !== SAVER.run) return null;
      if (img) { SAVER.i = k; return { item, img }; }
      SAVER.list.splice(k, 1);
      if (k <= SAVER.i) SAVER.i--;
    }
    return null;
  }
  // Where a picture sits: big enough to cover the window, and a little more to drift across (a quarter
  // of the window at most, around its middle), the other way each time. -> [width, height, from, to]
  function saverFit(nw, nh, vw, vh, i, stay) {
    const k = Math.max(vw / nw, vh / nh) * (stay ? 1 : 1.06);
    const w = nw * k, h = nh * k, dx = w - vw, dy = h - vh;
    const rx = Math.min(dx, vw / 4), ry = Math.min(dy, vh / 4);
    const at = (f) => `translate(${Math.round(-(dx - rx) / 2 - f * rx)}px, ${Math.round(-(dy - ry) / 2 - f * ry)}px)`;
    if (stay) return [Math.round(w), Math.round(h), `translate(${Math.round(-dx / 2)}px, ${Math.round(-dy / 2)}px)`, null];
    return [Math.round(w), Math.round(h), at(i % 2 ? 1 : 0), at(i % 2 ? 0 : 1)];
  }
  function saverShow(item, img) {
    const el = SAVER.el, stay = saverStill();
    const pics = $('.sv-pics', el);
    const [w, h, from, to] = saverFit(img.naturalWidth, img.naturalHeight, el.clientWidth || innerWidth, el.clientHeight || innerHeight, SAVER.i, stay);
    img.className = 'sv-pic';
    img.alt = '';
    img.style.width = w + 'px';
    img.style.height = h + 'px';
    img.style.transform = from;
    const old = $$('.sv-pic', pics);
    pics.append(img);
    if (stay) old.forEach((x) => x.remove());
    else {
      img.style.opacity = '0';
      void img.offsetWidth; // its first place is drawn, so the move and the fade start from it
      img.style.transition = `opacity 1.2s ease, transform ${SAVER_EACH + 1500}ms linear`;
      img.style.opacity = '1';
      img.style.transform = to;
      setTimeout(() => old.forEach((x) => x.remove()), 1300);
    }
    const a = item.a, info = $('.sv-info', el);
    const fill = () => {
      info.innerHTML = `${logoOf(a) ? `<img class="sv-logo" src="${esc(media(logoOf(a)))}" alt="">` : `<h1>${esc(a.name)}</h1>`}<p>${item.g ? esc(timeLine(item.g)) : consoleHTML(a)}</p>`;
      const logo = $('.sv-logo', info);
      if (logo) logo.onerror = () => logo.replaceWith(Object.assign(document.createElement('h1'), { textContent: a.name }));
      info.classList.remove('swap');
    };
    if (stay || !info.childElementCount) fill(); else { info.classList.add('swap'); setTimeout(() => { if (SAVER.el === el) fill(); }, 450); }
    $('.sv-dots', el).innerHTML = SAVER.list.length > 1 ? SAVER.list.map((x, k) => `<i class="${k === SAVER.i ? 'on' : ''}"></i>`).join('') : '';
  }
  async function saverOpen() {
    if (SAVER.el || !saverMay()) return false;
    const run = ++SAVER.run;
    SAVER.list = saverList();
    SAVER.i = -1;
    const first = await saverPick(run);
    if (!first || run !== SAVER.run || !saverMay()) return false;
    const el = document.createElement('div');
    el.className = 'tv-saver' + (saverStill() ? '' : ' in');
    el.setAttribute('role', 'presentation');
    el.innerHTML = `<div class="sv-pics"></div><div class="sv-shade"></div><div class="sv-clock"></div><div class="sv-info"></div><div class="sv-wake">${glyph('a', 'tv-keyg')}<span>${esc(t('Press any button'))}</span></div><div class="sv-dots"></div>`;
    // A click, a touch, the wheel or the mouse moving a little brings the page back.
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); saverClose(); });
    el.addEventListener('wheel', (e) => { e.preventDefault(); saverClose(); }, { passive: false });
    el.addEventListener('pointermove', (e) => {
      if (!SAVER.from) { SAVER.from = [e.clientX, e.clientY]; return; }
      if (Math.abs(e.clientX - SAVER.from[0]) + Math.abs(e.clientY - SAVER.from[1]) > 12) saverClose();
    });
    SAVER.el = el;
    SAVER.from = null;
    root.append(el);
    saverShow(first.item, first.img);
    const clockEl = $('.sv-clock', el);
    clockEl.textContent = clock();
    SAVER.tick = setInterval(() => { clockEl.textContent = clock(); }, 15000);
    if (el.classList.contains('in')) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('in')));
    const step = async () => {
      if (run !== SAVER.run) return;
      // Behind other windows it waits where it is rather than loading pictures nobody sees.
      if (typeof windowInFront === 'function' && !windowInFront()) { SAVER.timer = setTimeout(step, 5000); return; }
      const next = await saverPick(run);
      if (run !== SAVER.run) return;
      if (next) saverShow(next.item, next.img);
      SAVER.timer = setTimeout(step, SAVER_EACH);
    };
    SAVER.timer = setTimeout(step, SAVER_EACH);
    return true;
  }
  // -> whether it was up.
  function saverClose() {
    SAVER.run++;
    clearTimeout(SAVER.timer);
    clearInterval(SAVER.tick);
    const el = SAVER.el;
    if (!el) return false;
    SAVER.el = null;
    SAVER.list = [];
    if (saverStill()) el.remove();
    else { el.classList.add('out'); setTimeout(() => el.remove(), 260); }
    return true;
  }
  // Every 10 seconds: up once nothing has been pressed for the time picked (once for each time it's
  // left alone), and down when a game starts, a dialog opens or Big Picture closes.
  setInterval(() => {
    if (SAVER.el) { if (!TV.on || S.running.size || document.querySelector('.scrim')) saverClose(); return; }
    if (typeof window.stirredAt !== 'function' || !saverMay()) return;
    const at = window.stirredAt();
    if (at === SAVER.tried || Date.now() - at < saverMins() * 60000) return;
    SAVER.tried = at;
    saverOpen();
  }, 10000);
  // Any key wakes it, and does nothing else (Enter doesn't also press what's in focus).
  document.addEventListener('keydown', (e) => {
    if (!SAVER.el || !TV.on || e.key === 'F11') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    saverClose();
  }, true);
  window.tvSaver = { open: saverOpen, close: saverClose, up: () => !!SAVER.el };

  // Controllers: from the core (SDL), with the window's own gamepad support as the fallback while
  // the core reads none (leaveToCore).
  let lastPad = { b: '', t: 0 };
  const BORN = performance.now();
  // Holding Menu on the desktop view opens Big Picture mode: not in the first few seconds after the
  // launcher opens, and not while the first-run setup is up.
  const holdOpensTV = () => document.hasFocus() && performance.now() - BORN > 3000 && !document.querySelector('.oob');
  // Android: one controller press can reach the page by two roads. The controller's own buttons
  // are read below (getGamepads); Android also turns a press into a key (the D-pad into arrow keys)
  // or, for B, into the system's Back when the web view doesn't take it first. One press moved two
  // places, skipped a section on the tab bar, or went back two pages. Each arrival is timed by when
  // the press happened, not when the page got round to it (a busy page can hold one road for a few
  // hundred milliseconds), and the same button from another road within 150 ms of it is the same
  // press. Back carries no time of its own, so it gets a wider window. Held down, the window's own
  // reading repeats, so key repeats are left out while a controller is connected. A controller
  // the window doesn't read (one that only sends keys) still works through the keys.
  const twins = {};
  let padAt = 0; // when the press being handled happened (the controller's own clock), else now
  const PAD_LOG = [];
  // A time from an event or a controller, if it's on the page's own clock and not in the future;
  // else now.
  const pressAt = (t) => { const now = performance.now(); return t > 0 && t <= now + 1 && now - t < 3000 ? t : now; };
  function padTwin(b, from, at = performance.now()) {
    if (!android()) return false;
    at = pressAt(at);
    const last = twins[b];
    const win = from === 'back' || (last && last.roads.has('back')) ? 400 : 150;
    // Up to one arrival from each road makes one press: a second from the same road is a new press.
    const twin = !!last && !last.roads.has(from) && Math.abs(at - last.at) < win;
    if (twin) last.roads.add(from); else twins[b] = { at, roads: new Set([from]) };
    // The last presses, for Settings > Controller Test.
    PAD_LOG.push({ b, from, at: Math.round(at), twin });
    if (PAD_LOG.length > 40) PAD_LOG.shift();
    return twin;
  }
  // A key on Android while a controller is connected: true when it's a press already counted by the
  // other road, or a key repeat (phone.js asks too, for its own Big Picture).
  const keyTwin = (e, b) => android() && padHere() && (e.repeat || padTwin(b, 'key', e.timeStamp || performance.now()));
  window.padKeyTwin = keyTwin;
  // The system's Back on Android: true when it's a controller's B already counted.
  const backTwin = () => padHere() && padTwin('b', 'back');
  window.padBackTwin = backTwin;
  window.padLog = () => PAD_LOG.slice();
  function pad(b, kind) {
    // A controller press counts as the player being here (app.js: animations rest when nobody is).
    if (window.stirred) window.stirred();
    // The same button twice within 70 ms is one press arriving twice (a PlayStation controller
    // read directly and again through Steam Input): only the first counts, and the button icons
    // don't flip between the two.
    const at = performance.now();
    if (b !== 'menu-hold' && b === lastPad.b && at - lastPad.t < 70) return;
    if (b !== 'menu-hold') lastPad = { b, t: at };
    if (padTwin(b, 'pad', padAt || at)) return;
    // Waiting for a key binding: the press is the answer.
    if (window.bindPad && b !== 'menu-hold' && window.bindPad(b, kind || S.padKind)) return;
    if (kind && kind !== S.padKind) {
      S.padKind = kind;
      if (TV.on && !$('.tv-boot', root)) draw(true); // the button icons follow the controller
    }
    const pb = !TV.on && phoneBp();
    if (pb && pb.on()) return void pb.pad(b, kind);
    // Android, the phone layout up: it asks whether to switch to the controller view, switches, or
    // keeps the phone view and moves around it with the controller (Settings, When a Controller Connects).
    // An iPhone or iPad the same.
    if (!TV.on && mobile() && window.phonePad && window.phoneOn && window.phoneOn()) return void window.phonePad(b, kind);
    if (pb) {
      if (b !== 'menu-hold') pb.enter(true);
      return;
    }
    if (!TV.on) {
      // Android: a controller in use is Big Picture mode. An iPhone or iPad the same.
      if (mobile()) { enter(); return; }
      // Settings → Controllers, Controller as a Mouse on (pad_desktop false): the desktop view leaves
      // the controller alone (a player using it as a mouse, its RB a click, would also change the
      // page), apart from holding Menu for Big Picture mode.
      if (S.settings.pad_desktop === false) {
        if (b === 'menu-hold' && holdOpensTV()) enter();
        return;
      }
      // The file browser and the first-run setup take the controller while they're up.
      if (window.fbPad && window.fbPad(b)) return;
      if (window.oobPad && window.oobPad(b)) return;
      // The desktop view moves with the controller too.
      if (b !== 'menu-hold' && document.hasFocus() && window.deskPad && window.deskPad(b)) {
        if (!TV.hinted && !document.querySelector('.oob')) { TV.hinted = true; if (window.toast) toast(t('Hold Menu on your controller to switch to Big Picture mode.')); }
        return;
      }
      // A controller on the desktop view: holding Menu (Options) for a second and letting go opens TV mode.
      if (b === 'menu-hold' && holdOpensTV()) enter();
      else if (!TV.hinted && ['a', 'b', 'up', 'down', 'left', 'right', 'menu'].includes(b) && !document.querySelector('.oob')) { TV.hinted = true; if (window.toast) toast(t('Hold Menu on your controller to switch to Big Picture mode.')); }
      return;
    }
    if (saverClose()) return; // the screensaver up: any button only wakes it
    // Holding Menu (Options) for a second and letting go goes back to the desktop view, the way it came in.
    if (b === 'menu-hold') { if (!TV.sheet && performance.now() - (TV.enteredAt || 0) > 2000) leave(); return; }
    root.classList.add('mouse-off');
    press(b);
  }
  // Only presses sent to this window (the quick menu over a game gets its own).
  ((w) => (w && typeof w.listen === 'function' ? w.listen.bind(w) : T.event.listen))(T.webviewWindow && T.webviewWindow.getCurrentWebviewWindow && T.webviewWindow.getCurrentWebviewWindow())('pad', ({ payload }) => {
    if (typeof payload === 'string') pad(payload); else pad(payload.b, payload.kind);
  });
  const STD = { 0: 'a', 1: 'b', 2: 'x', 3: 'y', 4: 'lb', 5: 'rb', 6: 'lt', 7: 'rt', 8: 'view', 9: 'menu', 10: 'ls', 11: 'rs', 12: 'up', 13: 'down', 14: 'left', 15: 'right', 16: 'guide' };
  const held = {};
  const menuAt = {};
  let menuMissed = false;
  let rep = { b: null, t: 0, n: 0 };
  // A backup for when the launcher's own controller reading isn't there. A timer, not every frame,
  // so an idle window doesn't keep drawing; and it stops while the core reads a controller.
  const rested = {};
  // While a game runs, the window leaves the controller to it until the player switches back here,
  // as the core does (pads::CAME_BACK): a game that opened behind the launcher reads it too.
  let padBack = true;
  T.event.listen('game', ({ payload }) => { if (payload && payload.state === 'running') padBack = false; });
  window.addEventListener('focus', () => { padBack = true; });
  // Whether the window leaves controllers to the core now: the core's answer at the start
  // (padsWindowOff), then its word whenever that changes. A controller is read once: while SDL reads
  // one, the window's own reading stays out. It knows far fewer controllers and guesses the buttons
  // of one it has no layout for, so a controller read by both could press things by itself (a Switch
  // Pro controller on a cable went through the side menu on Linux).
  function leaveToCore() { return padsSaid !== null ? padsSaid : padsWindowOff; }
  // The core says so before it opens a controller, so the window is out before the controller
  // sends anything.
  const padsHeard = T.event.listen('pads-window-off', ({ payload }) => { padsSaid = !!payload; padsChanged(); });
  let polling = false, padTimer = 0;
  function padsChanged() {
    if (polling || leaveToCore() !== false || !navigator.getGamepads) return;
    polling = true;
    pollPads();
  }
  // How long until the controllers are read again. An iPhone or iPad with none looks twice a second,
  // not sixty times: every look keeps its processor awake, and the page hears of a controller as it
  // connects anyway (listenForPads), which reads it at once.
  const padWait = () => (!document.hasFocus() || S.away || (ios() && !padHere()) ? 500 : TV.on ? 16 : 33);
  function padsNow() {
    if (!polling) return;
    clearTimeout(padTimer);
    pollPads();
  }
  // What the window saw of the controllers is out of date once the core has read them: a Menu press
  // it was timing isn't a hold, a direction stops repeating, and when it reads them again it starts
  // from how they are then (`afresh`), so a button already down presses nothing until it's let go,
  // as in the core (pads::HeldOver).
  let afresh = false;
  function leftToCore() {
    for (const k in menuAt) delete menuAt[k];
    rep = { b: null, t: 0, n: 0 };
    afresh = true;
  }
  // Which buttons a controller has, from the name the web view gives it.
  function padKindOf(id) {
    if (ios()) return iosPadKind(id);
    if (/054c|sony|dualsense|playstation|wireless controller/i.test(id)) return 'ps';
    if (/057e|nintendo|pro controller|joy-con/i.test(id)) return 'nintendo';
    if (/28de|valve|steam/i.test(id) || S.deck) return 'steam';
    return 'xbox';
  }
  // An iPhone gives a controller's own name with no maker's number in it: "Xbox Wireless Controller",
  // "DualSense Wireless Controller", "Pro Controller", "Joy-Con (L/R)", "Backbone One". Any other
  // one (a clip-on controller, most of all) has an Xbox controller's letters.
  function iosPadKind(id) {
    if (/xbox/i.test(id)) return 'xbox';
    if (/dualshock|dualsense|playstation|sony/i.test(id)) return 'ps';
    if (/nintendo|pro controller|joy-con/i.test(id)) return 'nintendo';
    return 'xbox';
  }
  function pollPads() {
    if (leaveToCore() !== false || !navigator.getGamepads) { polling = false; leftToCore(); return; }
    padTimer = setTimeout(pollPads, padWait());
    // A Menu hold counts only if it's watched whole, like the core's: while the window isn't reading
    // (no focus, minimized, a game reading the controller) it sees no press start or end, so it
    // starts over, and a Menu already down when it reads again isn't timed.
    if (!document.hasFocus() || S.away || (S.running.size && !padBack)) { for (const k in menuAt) delete menuAt[k]; menuMissed = true; return; }
    const seen = new Set();
    for (const gp of navigator.getGamepads()) {
      if (!gp) continue;
      seen.add(gp.index);
      const kind = padKindOf(gp.id);
      const now = {};
      // Buttons go by what's printed on them: on a Nintendo pad A is on the right, B at the bottom.
      // An iPhone already hands them over by what's printed on them, so nothing is swapped there.
      const nin = kind === 'nintendo' && !ios() ? { 0: 'b', 1: 'a', 2: 'y', 3: 'x' } : {};
      gp.buttons.forEach((bt, i) => { const k = nin[i] || STD[i]; if (k && bt.pressed) now[k] = 1; });
      const [ax, ay] = [gp.axes[0] || 0, gp.axes[1] || 0];
      // The stick counts once it has been seen resting near the middle (a wheel or a worn stick
      // that sits pushed all the way doesn't scroll on its own).
      const rk = gp.index + ':' + gp.id;
      if (Math.abs(ax) < 0.3 && Math.abs(ay) < 0.3) rested[rk] = true;
      if (S.settings.pad_stick !== false && rested[rk]) { if (ax < -0.6) now.left = 1; if (ax > 0.6) now.right = 1; if (ay < -0.6) now.up = 1; if (ay > 0.6) now.down = 1; }
      const k = gp.index;
      if (afresh) { held[k] = now; continue; }
      // An iPhone tells the page about a controller that was on before the launcher opened at its
      // first press. That press says the controller is here (the prompt comes up, or Big Picture):
      // it isn't also a press on whatever came up, so what's down then counts as held.
      if (ios() && !held[k]) { held[k] = now; continue; }
      held[k] = held[k] || {};
      padAt = gp.timestamp || performance.now();
      for (const b of Object.keys(now)) if (!held[k][b]) { pad(b, kind); if (['up', 'down', 'left', 'right'].includes(b)) rep = { b, t: performance.now(), n: 0 }; if (b === 'menu' && !menuMissed) menuAt[k] = performance.now(); }
      // Menu held for a second or two and let go switches the view, as in the core (pads::MenuHold):
      // not while it's held, since holding Start for 3 seconds turns some controllers off.
      if (!now.menu && k in menuAt) { const t = performance.now() - menuAt[k]; delete menuAt[k]; if (t > 900 && t < 2500) pad('menu-hold', kind); }
      if (rep.b && now[rep.b] && performance.now() - rep.t > 400 + rep.n * 120) { rep.n++; padAt = 0; pad(rep.b, kind); }
      if (rep.b && !now[rep.b]) rep.b = null;
      held[k] = now;
      padAt = 0;
    }
    menuMissed = false;
    afresh = false;
    // A controller that's gone takes what it held with it: its place in the list can come back
    // (for it, turned on again, or another) with nothing held.
    for (const k in held) if (!seen.has(Number(k))) { delete held[k]; delete menuAt[k]; }
  }
  // Asked again once the window listens, for a change between the first answer and then.
  Promise.all([padsAnswer, padsHeard]).then(() => invoke('pads_window_off')).then((off) => { if (padsSaid === null) padsSaid = !!off; }, () => {}).then(padsChanged);

  // F11 switches between the desktop view and Big Picture mode.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'F11' || e.repeat || document.querySelector('.oob')) return;
    e.preventDefault();
    if (TV.on) leave(); else enter();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!TV.on) return;
    // The search sheet takes letters, numbers and Backspace from a keyboard.
    const kb = TV.sheet && TV.sheet.kb;
    if (kb && !e.ctrlKey && !e.altKey && !e.metaKey && (/^[a-z0-9 '&:.\-]$/i.test(e.key) || e.key === 'Backspace')) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Backspace') kb.del(); else kb.type(e.key.toLowerCase());
      return;
    }
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', ' ': 'a', Escape: 'b', Backspace: 'b', q: 'lb', e: 'rb', PageUp: 'lb', PageDown: 'rb', x: 'x', y: 'y', F10: 'menu' };
    const n = map[e.key];
    if (!n) return;
    e.preventDefault();
    e.stopPropagation();
    if (keyTwin(e, n)) return;
    root.classList.add('mouse-off');
    press(n);
  }, true);

  root.addEventListener('mousemove', () => root.classList.remove('mouse-off'));
  // An iPhone or iPad: a tap on the name under a cover is a tap on the cover, as on its Home Screen.
  function namedBy(el) {
    const cell = ios() && el.closest('.tv-cell');
    return cell ? $('[data-f]', cell) : null;
  }
  // Where the last press began (see the dimmed page beside a pop-up, below).
  root.addEventListener('pointerdown', (e) => { TV.pressedOn = e.target; }, true);
  root.addEventListener('click', (e) => {
    // The dimmed page beside a pop-up (Options, Sort, a list of choices): a click or tap there closes
    // it, just as B or Esc do, so a mouse or a finger alone can always get out of one, as on the
    // desktop. Only when pressed there too: a press on a choice, dragged off to call it off, isn't one.
    // And only beside a panel: the setup screen and the file browser fill the screen.
    if (ios() && TV.flying) return e.stopPropagation();
    const beside = TV.sheet && e.target === topSheet() && TV.pressedOn === e.target;
    if (beside && $(':scope > .tv-sheet-in', e.target)) { e.stopPropagation(); return press('b'); }
    const fk = e.target.closest('.tv-fake[data-hact]');
    if (fk) { e.stopPropagation(); const id = fk.dataset.id; if (fk.dataset.hact === 'page') { const d = $(`.tv-dk[data-dock="${CSS.escape(id)}"]`, stage()); return d ? fly(d, id) : go('game', id); } const m = mainItem(libAppOf(id)); return m ? m.run() : go('game', id); }
    const el = e.target.closest('[data-f]') || namedBy(e.target);
    if (!el) return;
    if (el.matches('.tv-fcase') && !el.classList.contains('f')) { e.stopPropagation(); return focus(el); }
    e.stopPropagation();
    if (!el.classList.contains('f')) focus(el, false, ios());
    // A setting with its choices in a row (Size, Theme, Backdrop): a tap or click on one of them picks
    // that one. A press anywhere else on the row, or A, still moves to the next.
    const seg = el.dataset.seg && e.target.closest('.tv-seg > span');
    if (seg) {
      const all = $$('.tv-seg > span', el), to = all.indexOf(seg), at = all.findIndex((x) => x.classList.contains('on'));
      if (to >= 0 && at >= 0) return to === at ? sfx('select') : segStep(el.dataset.tvact, to - at);
    }
    activate(el);
  });

  // Touch screens (Android): drag a page up and down, or a row of games sideways, as the d-pad
  // moves them. A tap is a click, so it picks and opens like a mouse; a drag never counts as one.
  // Sizes are measured once when the finger lands and moves are drawn once a frame, so a drag never
  // lays the page out again; past either end it gives a little and springs back, and a flick carries
  // on and slows down, as a phone's own lists do.
  const touch = { at: null, dragEnd: 0, frame: 0 };
  const rowX = (r) => -new DOMMatrixReadOnly(getComputedStyle(r).transform).m41 || 0;
  const FLING = 'transform .8s cubic-bezier(.16,1,.3,1)';
  // How far past an end the page goes for a pull: less and less the further it's pulled.
  const give = (over, room) => room * 0.22 * (1 - 1 / (over / room * 0.5 + 1));
  const drawDrag = () => {
    touch.frame = 0;
    const at = touch.at;
    if (!at || !at.axis) return;
    const want = at.axis === 'y' ? at.y0 - at.dy : at.x0 - at.dx;
    const max = at.max, room = at.room;
    const v = want < 0 ? -give(-want, room) : want > max ? max + give(want - max, room) : want;
    at.now = v;
    if (at.flow) { FLOW.pos = at.flow.p0 - at.dx / at.flow.step; flowPaint(); return; }
    if (at.axis === 'y') {
      if (v >= 0 && v <= max) return setScroll(v);
      at.sc.style.transform = `translateY(${-v}px)`;
      return;
    }
    at.row.style.transform = `translateX(${-v}px)`;
  };
  root.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || TV.sheet) { touch.at = null; return; }
    const p = e.touches[0];
    const row = e.target.closest('.tv-row');
    // An iPhone or iPad scrolls by itself (scrollPage): only Cover Flow is dragged from here.
    if (ios()) {
      holdStill();
      if (!row || !row.classList.contains('tv-flow-row')) { touch.at = null; root.classList.remove('mouse-off'); return; }
    }
    touch.at = { x: p.clientX, y: p.clientY, row, axis: '', dx: 0, dy: 0, trail: [[performance.now(), p.clientX, p.clientY]] };
    root.classList.remove('mouse-off');
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    const at = touch.at;
    if (!at || TV.sheet) return;
    const p = e.touches[0];
    const k = TV.k || 1;
    at.dx = (p.clientX - at.x) / k;
    at.dy = (p.clientY - at.y) / k;
    const now = performance.now();
    at.trail.push([now, p.clientX, p.clientY]);
    while (at.trail.length > 2 && now - at.trail[0][0] > 100) at.trail.shift();
    if (!at.axis) {
      if (Math.abs(at.dx) < 14 && Math.abs(at.dy) < 14) return;
      at.axis = at.row && Math.abs(at.dx) > Math.abs(at.dy) ? 'x' : 'y';
      // Measured once for the whole drag.
      if (at.axis === 'y') {
        at.sc = $('#tv-scroll', root);
        if (!at.sc) { touch.at = null; return; }
        const reg = at.sc.parentElement;
        at.y0 = TV.scrollY || 0;
        at.max = heldMax = scrollMax(at.sc, reg);
        at.room = reg.clientHeight;
        at.sc.style.transition = 'none';
      } else if (at.row.classList.contains('tv-flow-row')) {
        // Cover Flow: the row itself never moves; the finger moves the point the cases are laid out
        // around, one case per case-width dragged, and lets go on the nearest one.
        if (FLOW.row !== at.row) { FLOW.row = at.row; FLOW.items = $$('.tv-fcase', at.row); }
        if (!FLOW.items.length) { touch.at = null; return; }
        if (FLOW.raf) cancelAnimationFrame(FLOW.raf);
        flowStop();
        at.flow = { p0: FLOW.pos, step: flowLay().step * flowK() };
      } else {
        const view = at.row.parentElement;
        at.x0 = rowX(at.row);
        at.max = Math.max(0, at.row.scrollWidth - (view.clientWidth - SX * 2));
        at.room = view.clientWidth;
        at.row.style.transition = 'none';
      }
    }
    if (!touch.frame) touch.frame = requestAnimationFrame(drawDrag);
  }, { passive: true });
  const touchDone = () => {
    const at = touch.at;
    touch.at = null;
    heldMax = null;
    if (touch.frame) { cancelAnimationFrame(touch.frame); touch.frame = 0; }
    if (!at || !at.axis) return;
    touch.dragEnd = performance.now();
    // The flick's speed over its last tenth of a second, carried on for about a third of a second.
    const tr = at.trail, a = tr[0], b = tr[tr.length - 1], dt = Math.max(16, b[0] - a[0]), k = TV.k || 1;
    const speed = ((at.axis === 'y' ? b[2] - a[2] : b[1] - a[1]) / k) / dt;
    const fresh = performance.now() - b[0] < 80;
    if (at.flow) {
      const n = FLOW.items.length, go = FLOW.pos - (fresh ? speed * 320 : 0) / at.flow.step;
      const el = FLOW.items[Math.max(0, Math.min(n - 1, Math.round(go)))];
      if (el) focus(el); else flowPaint();
      return;
    }
    const from = at.now == null ? (at.axis === 'y' ? at.y0 : at.x0) : at.now;
    const to = Math.max(0, Math.min(at.max, from - (fresh ? speed * 320 : 0)));
    if (at.axis === 'y') {
      at.sc.style.transition = FLING;
      setScroll(to);
      setTimeout(() => { if (!touch.at && at.sc.style.transition === FLING) at.sc.style.transition = ''; }, 820);
    } else {
      at.row.style.transition = FLING;
      at.row.style.transform = `translateX(${-to}px)`;
      setTimeout(() => { if (at.row.style.transition === FLING) at.row.style.transition = ''; }, 820);
    }
  };
  root.addEventListener('touchend', touchDone, { passive: true });
  root.addEventListener('touchcancel', touchDone, { passive: true });
  // The click a browser sends at the end of a drag is dropped.
  root.addEventListener('click', (e) => {
    if (performance.now() - touch.dragEnd > 350) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);

  // Android's Back (the gesture or the button) is B: back a page, and on Home the way out.
  let backHooked = false;
  function hookAndroidBack() {
    const app = window.__TAURI__ && window.__TAURI__.app;
    if (backHooked || !android() || !app || !app.onBackButtonPress) return;
    backHooked = true;
    // Big Picture: B. The phone layout: back a page, and from Home, out of the way like any app.
    app.onBackButtonPress(() => {
      if (backTwin()) return;
      if (TV.on) return press('b');
      if (window.phoneBp && window.phoneBp.on()) return window.phoneBp.back();
      if (window.phoneOn && window.phoneOn() && !window.phoneBack()) invoke('android_to_back').catch(() => {});
    }).catch(() => { backHooked = false; });
  }
  window.hookAndroidBack = hookAndroidBack;
  // Android tells the page about a controller once a button on it is pressed: that press switches to
  // Big Picture mode. With the last controller gone, a phone goes back to the phone layout.
  // Listened for only there (the launcher says which system this is before any script runs). On a
  // PC the core reads controllers (pads.rs), and listening starts the web view's own reading: on
  // Windows, WebView2's keeps hold of an Xbox controller that turned off, which then switches itself
  // off again as it reconnects through the Xbox Wireless Adapter (#1036).
  // An iPhone or iPad the same as Android: its web view is the only reader, and it tells the page
  // about a controller that was already connected once a button on it is pressed, and about one
  // that connects later as it connects.
  const PAD_GONE_MS = 1500;
  function listenForPads() {
    if (window.__RL_OS__ !== 'android' && window.__RL_OS__ !== 'ios') return;
    addEventListener('gamepadconnected', () => {
      if (ios()) padsNow();
      if (!mobile() || TV.on || !window.phoneOn || !window.phoneOn()) return;
      if (window.phonePadHello) return window.phonePadHello();
      if (phoneBp()) phoneBp().enter(true); else enter();
    });
    const gone = () => {
      if (TV.on) leave();
      else if (phoneBp()) phoneBp().padGone();
    };
    addEventListener('gamepaddisconnected', () => {
      if (!mobile() || padHere()) return;
      // An iPhone's game is opened from the Home Screen, so the launcher goes to the back and comes
      // forward again all the time, and its controllers can go and come with it. There, gone means
      // still gone a moment later with the launcher in front.
      if (ios()) return void setTimeout(() => { if (!padHere() && !document.hidden) gone(); }, PAD_GONE_MS);
      gone();
    });
  }
  listenForPads();

  // Keep the pages current while things happen elsewhere.
  let redraw = 0;
  const soon = () => { if (!TV.on || TV.booting || $('.tv-boot', root)) return; clearTimeout(redraw); redraw = setTimeout(() => draw(true), 120); };
  window.tvSoon = soon;
  onInstall(({ payload: p }) => { if (['done', 'error', 'cancelled', 'prepare', 'queued', 'unpack', 'clone', 'verify', 'installing', 'backup'].includes(p.phase) || (p.phase === 'download' && !TV.dl[p.id])) { TV.dl[p.id] = p.phase === 'download'; setTimeout(soon, 300); } });
  // A logo that doesn't load becomes the name, sized to fit.
  root.addEventListener('error', (e) => { if (e.target && e.target.classList && e.target.classList.contains('tv-logo')) setTimeout(fitAll, 0); }, true);
  T.event.listen('game', () => setTimeout(soon, 300));
  T.event.listen('screenshot', () => setTimeout(soon, 400));
  // A session's copy was made, or a save went up or came down, while a game's saves are open.
  T.event.listen('saves', () => { if (TV.on && TV.view === 'gsaves') loadGameSaves(TV.arg); });
  setInterval(() => { const c = $('#tv-clock', root); if (c) c.textContent = clock(); }, 20000);
})();
