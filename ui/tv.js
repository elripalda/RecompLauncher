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
  // A text that names the device: the one for a PC, or the one for a phone, a handheld or a TV.
  const onThis = (pc, device) => (android() ? device : pc);
  // What each sharing switch sends, in Settings and where it's asked.
  const usageText = () => onThis(t('Your PC\'s parts, which games you play and for how long, and what went wrong when one crashes or won\'t install. No names, no files.'), t('Your phone\'s model, which games you play and for how long, and what went wrong when one won\'t install. No names, no files.'));
  const statsText = () => t('When the launcher is open and which recomps are being played, under a random ID that isn\'t linked to you or your account.');
  const MARK = '<svg viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="tvm" x1="0" y1="38" x2="0" y2="218" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#34f2e8"/><stop offset="1" stop-color="#377bb6"/></linearGradient></defs><g fill="url(#tvm)" transform="translate(4 -2)"><path d="M40 40H88V168H116L64 220L12 168H40Z"/><path d="M104 40H172L216 84V116L180 152H104V116H164L180 100V92L164 76H104Z"/><path d="M132 168H184L236 220H184Z"/></g></svg>';
  const ICON = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 8-8-1.3-1.3a4 4 0 0 1-5-5L9 2l3 3-2 2-3-3L5.3 5.7"/>',
    cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.6A3.8 3.8 0 0 1 17.5 18z"/>',
    user: '<circle cx="12" cy="8.5" r="3.6"/><path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    ticked: '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="m7.5 12.3 3 3 6-6.3"/>',
    unticked: '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/>',
    // A list with one item ticked: cloud saves for only the games picked (account.js cloudAllChoices).
    picklist: '<path d="M10 6.5h10M10 12h10M10 17.5h10"/><path d="m3.5 6.5 1.5 1.5 2.5-3"/><circle cx="5.2" cy="12" r=".6"/><circle cx="5.2" cy="17.5" r=".6"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    shot: '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M8 6l1.5-2h5L16 6"/><circle cx="12" cy="13" r="3.5"/>',
    art: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="m21 15.5-4.5-4.5L7 19"/>',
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

  // A button's picture: Xbox letters, or PlayStation shapes (app.js's padKind says whose).
  const glyph = (n, cls = '') => {
    const p = padArt(padKind(), n);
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
    return ctx;
  };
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
  function stageSize() {
    let k = S.settings.tv_size;
    if ((android() && Math.min(innerWidth, innerHeight) < 600) || smallScreen()) return PHONE_SIZES[k] || PHONE;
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
    if (!android()) return;
    try { const e = await invoke('android_insets'); CUT.side = Math.max(Number(e.left) || 0, Number(e.right) || 0); } catch (e) { return; }
    fit();
  }
  window.tvInsets = () => { if (TV.on) readCut(); };
  // The announcement bar's button, for a game the launcher has (announce.js).
  window.tvGame = (id) => { if (TV.on) go('game', id); };
  function fit() {
    const st = stage();
    if (!st) return;
    const [w, h] = stageSize();
    // Scaled to fit the 16:9 size, then stretched to the screen's own shape, so a 16:10 Steam Deck
    // or an ultrawide is filled edge to edge instead of getting bands.
    // The space it has: the window, less the announcement bar over it when one's up (announce.js).
    const vw = root.clientWidth || innerWidth, vh = root.clientHeight || innerHeight;
    const k = Math.min(vw / w, vh / h);
    // Mid-switch to full screen the window can measure nothing for a moment: sized again shortly,
    // rather than drawn at no size (only the sound, nothing to see).
    if (!(k > 0) || !isFinite(k)) { clearTimeout(fit.again); fit.again = setTimeout(fit, 120); return; }
    const W = Math.round(vw / k), H = Math.round(vh / k);
    st.style.width = W + 'px';
    st.style.height = H + 'px';
    st.style.setProperty('--H', H + 'px');
    st.style.setProperty('--cut', CUT.side ? Math.ceil(CUT.side / k) + 'px' : '0px');
    // Under the full 1920 width (a phone or small tablet held sideways) the bar tightens up so every
    // section's name stays on one line.
    st.classList.toggle('narrow', W < 1800);
    // A stage shorter than a TV's 1080 (a phone held sideways, a Steam Deck): Home's title, buttons
    // and dock are drawn a size down so they all fit under the bar.
    st.classList.toggle('short', H < 1080);
    st.classList.toggle('shorter', H < 880);
    // Cover Flow and its caption take about 800 of the stage's height under the bar; on a shorter
    // stage (a phone held sideways, or Larger) the whole row is drawn down to fit, never cut.
    // With the Library's tabs over it, it has that much less, and some more: the words under the case
    // don't get smaller with it.
    const tabs = $('.flowreg .tv-chips', st) ? 92 : 0;
    st.style.setProperty('--tabs', tabs + 'px');
    st.style.setProperty('--fk', Math.min(1, Math.max(0.5, (H - 256 - tabs * 1.3) / 800)).toFixed(3));
    TV.h = H;
    if (zoomed()) {
      // Laid out and painted at the screen's own pixels (sharp words, and no big picture of the
      // page to stretch and draw again while it moves), as the phone layout is.
      st.style.left = st.style.top = '0';
      st.style.transform = 'none';
      st.style.zoom = String(k);
    } else st.style.transform = `translate(-50%, -50%) scale(${k})`;
    TV.k = k;
    TV.w = W;
    window.osk.fit();
    root.style.setProperty('--k', k);
  }
  addEventListener('resize', () => { fit(); if (TV.on && !TV.booting && !$('.tv-boot', root)) draw(true); });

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
  function fitName(el, floor, isReset) {
    if (!isReset) fitReset(el);
    const w = el.clientWidth;
    if (!w) return;
    const base = parseFloat(getComputedStyle(el).fontSize);
    const shrink = (f) => { let size = parseFloat(el.style.fontSize) || base; while (el.scrollWidth > w + 0.5 && size > f) { size -= 1; el.style.fontSize = size + 'px'; } };
    shrink(Math.max(floor, base * 0.72));
    const short = shortName(el.dataset.full);
    if (el.scrollWidth > w + 0.5 && short !== el.dataset.full) { el.innerHTML = nameHtml(el, short); el.style.fontSize = ''; shrink(Math.max(floor, base * 0.72)); }
    shrink(floor);
    const over = el.scrollWidth - w;
    if (over > 0.5) {
      el.classList.add('long');
      el.innerHTML = `<span class="glide">${nameHtml(el, nameText(el))}</span>`;
      el.style.setProperty('--shift', -Math.ceil(over + 8) + 'px');
      el.style.setProperty('--glide', Math.max(1.2, over / 60).toFixed(2) + 's');
    }
  }
  const FIT = [['.tv-h1', 48], ['.tv-card .cap b', 16], ['.tv-name', 15]];
  function fitAll(scope = root, skip = '') {
    const els = [];
    for (const [sel, floor] of FIT) for (const el of $$(sel, scope)) if (!skip || !el.closest(skip)) els.push([el, floor]);
    for (const [el] of els) fitReset(el);
    // One layout for all of them; only the names that don't fit are worked on one at a time.
    const over = els.filter(([el]) => el.clientWidth && el.scrollWidth > el.clientWidth + 0.5);
    for (const [el, floor] of over) fitName(el, floor, true);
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
  const phoneBp = () => (android() && touchHere() && droidPhone() && window.phoneBp) || null;
  async function enter() {
    if (phoneBp()) return phoneBp().enter(padHere());
    if (TV.on) return;
    TV.on = true;
    TV.booting = true;
    hookAndroidBack();
    TV.enteredAt = performance.now();
    root.innerHTML = '';
    root.hidden = false;
    root.classList.add('tv-cover');
    await wait(still() ? 0 : 240);
    // On Android it takes over from the phone layout once the dark is over it, and is drawn
    // sideways: a tablet held upright turns behind the dark, and Big Picture starts once it has.
    if (android()) {
      if (window.phoneLeave) window.phoneLeave();
      invoke('android_orientation', { landscape: true }).catch(() => {});
      if (window.screenSettle) await window.screenSettle(true, 160);
    }
    document.body.classList.add('tv-on');
    // Full screen on the monitor picked in Settings; where that can't be done, full screen where the
    // window is, as before there was a choice.
    try {
      await invoke('prepare_tv_mode', { monitorId: (S.settings && S.settings.tv_monitor) || '' });
    } catch (e) {
      try { await W.setFullscreen(true); } catch (e2) { /* the window can stay as it is */ }
    }
    await wait(160);
    root.classList.remove('tv-cover');
    // Couldn't start: back to the launcher, instead of a dark window.
    try { boot(); } catch (e) { pageError('Opening Big Picture', e); return leave(); }
    readCut();
  }
  // It can be left before its start scene is over, or because that failed. It isn't starting anymore
  // then either: a game's shortcut waits for that (newOptsFromShortcut).
  async function leave() {
    saverClose();
    // Android has no desktop view: out of Big Picture is the phone layout (phone.js), on a touch screen.
    // The dark comes over Big Picture first, the phone layout is drawn under it and the screen turns
    // back, and the dark lifts once it has settled.
    if (android()) {
      if (!touchHere() || root.classList.contains('out')) return;
      tsLeft();
      // Full on a phone is for while it's up: once out of it, a controller brings the phone's own Big
      // Picture back rather than Full again (the pick goes back to the device's own, droidPhone).
      if ((S.settings.ui || {}).bp_style === 'full' && droidPhoneSized()) saveUi({ bp_style: null }, true).catch(() => {});
      root.classList.add('tv-cover', 'out');
      await wait(still() ? 0 : 220);
      sheetGone();
      TV.booting = false;
      TV.on = false;
      unwatchNav();
      root.innerHTML = '';
      document.body.classList.remove('tv-on');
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
    tsLeft();
    root.classList.add('tv-cover', 'out');
    await wait(still() ? 0 : 220);
    sheetGone();
    TV.booting = false;
    TV.on = false;
    unwatchNav();
    root.innerHTML = '';
    document.body.classList.remove('tv-on');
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
  // The desktop page isn't drawn while Big Picture is on (render in app.js).
  window.tvIsOn = () => TV.on;
  window.tvBack = () => press('b');
  // A redraw from outside (a download's scan result came in): only on Downloads, keeping focus.
  window.tvRedraw = () => { if (TV.on && TV.view === 'downloads' && !TV.sheet) draw(true); };
  window.startTV = enter;
  // For test control (src-tauri/src/test_control): Big Picture's own page, and a way back out.
  window.tvWhere = () => ({ view: TV.view, arg: TV.arg == null ? null : TV.arg, starting: !!TV.booting });
  window.leaveTV = leave;

  // The logo, the name and the loading bar of the start scene are all in after 1.9 s (.tv-boot in
  // tv.css). It stands a moment longer, so nothing is cut off as it comes in.
  const BOOT_MIN = 2300;
  // With the game list still not in by then (a slow phone or TV box), the first page opens all the
  // same and fills in as the list comes.
  const BOOT_MAX = 3100;
  function boot() {
    sfx('boot');
    root.innerHTML = `<div class="tv-stage"><div class="tv-boot"><div class="aurora"><i></i><i></i><i></i></div>
      <div class="logo"><svg width="236" height="236" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="tvb" x1="0" y1="38" x2="0" y2="218" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#34f2e8"/><stop offset="1" stop-color="#377bb6"/></linearGradient></defs><g fill="url(#tvb)" transform="translate(4 -2)"><path d="M40 40H88V168H116L64 220L12 168H40Z"/><path d="M104 40H172L216 84V116L180 152H104V116H164L180 100V92L164 76H104Z"/><path d="M132 168H184L236 220H184Z"/></g></svg>
        <img class="word" src="img/wordmark.svg" alt="RecompLauncher"></div>
      <span class="fontload" aria-hidden="true">侍</span>
      <div class="load"><div>${esc(t('Loading your library'))}<span><i></i><i></i><i></i></span></div><div class="bar"><i></i></div></div>
    </div></div>`;
    fit();
    if (!S.news) loadNews().then(soon); // the first page can be up before the news is in
    TV.bootSkip = false;
    const scene = $('.tv-boot', root), since = performance.now();
    const look = () => {
      if (!scene.isConnected) return; // left again meanwhile
      const age = performance.now() - since;
      const seen = age >= BOOT_MIN || TV.bootSkip || still();
      if (age < BOOT_MAX && !(seen && S.cat)) return void setTimeout(look, 50);
      if (still()) return firstPage();
      scene.classList.add('out');
      setTimeout(() => { if (scene.isConnected) firstPage(); }, 420);
    };
    look();
  }
  function firstPage() {
    fit();
    TV.booting = false;
    const page = (S.settings.ui || {}).start_page;
    TV.view = page === 'library' && Object.keys(S.library).length ? 'library' : page === 'discover' ? 'discover' : 'home';
    TV.back = [];
    TV.enter = 'boot';
    draw();
    TV.quiet = performance.now() + 400;
    if (TV.pendingGo) { const to = TV.pendingGo; TV.pendingGo = null; window.tvGoto(...to); }
    if (!S.settings.data_asked && S.settings.setup_done) setTimeout(() => window.tvAskData(), 700);
  }
  // Presses now belong to the start, not to a page. The first page takes none for a moment either:
  // one meant to end the start scene can come just too late, and would start the game in focus.
  const starting = () => TV.booting || performance.now() < TV.quiet;
  // Takes a press that belongs to the start: it ends the scene and does nothing else. A direction
  // held on the controller comes again after 0.4 s, then every 0.12 s: one held since the scene stays
  // left out until it's let go, one first pressed on the page moves from then on.
  function startTook() {
    if (!starting()) return false;
    TV.quiet = Math.max(TV.quiet || 0, performance.now() + 250);
    TV.bootSkip = true;
    return true;
  }

  // ---------- pieces ----------
  // Full-screen art keeps its original resolution; the site's thumbnails stop at 960 pixels.
  // '' for a pack whose games' covers show there instead (wallOf).
  const heroOf = (a) => (a && !packWall(a, 'hero').length ? media(a.hero || a.cover) : '');
  // A wide card's picture (420 wide on the stage). On a phone or tablet it's sized for the screen
  // as the stage is scaled (sharpOf), which is often a smaller copy that decodes far quicker.
  const wideArt = (a) => (!a || !(a.hero || a.cover) ? '' : media(android() ? sharpOf(a.hero || a.cover, 460 * (TV.k || 1)) : thumbOf(a.hero || a.cover, 960)));
  // A game's Grid picture (the website's wide picture, made with the game's title in it), sized the
  // same way: on a wide tile it shows whole, with no name written over it.
  const gridArt = (a) => { const grid = a ? gridOf(a) : ''; return !grid ? '' : media(android() ? sharpOf(grid, 460 * (TV.k || 1)) : thumbOf(grid, 960)); };
  // ---------- colour from the cover ----------
  // Each game's cover gives the page its colours: a light accent (buttons, the line over the
  // title, the glow) and a deep shade that tints the backdrop. Worked out once per cover from a
  // tiny copy of it.
  const TONES = {};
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
    return TONES[a.id];
  }
  // Settings: Accent Color picked in place of each game's. Teal is the launcher's own (tv.css).
  const ACCENTS = { purple: { h: 268, s: 80 }, orange: { h: 28, s: 90 }, pink: { h: 330, s: 80 } };
  // The phone's own Big Picture (phone.js, Android) takes its Game Art accent from the same colours.
  window.tvToneOf = toneOf;
  // The colours for the game in view (none: the launcher's own).
  function setTone(id) {
    TV.toneWant = id || null;
    const paint = (tn) => {
      if (TV.toneWant !== (id || null)) return;
      const light = document.body.classList.contains('light');
      if (!tn) { root.style.removeProperty('--acc'); root.style.removeProperty('--accd'); root.style.removeProperty('--accink'); return; }
      root.style.setProperty('--acc', light ? `hsl(${tn.h} ${Math.min(tn.s, 75)}% 38%)` : `hsl(${tn.h} ${tn.s}% 64%)`);
      root.style.setProperty('--accd', light ? `hsl(${tn.h} 40% 90%)` : `hsl(${tn.h} ${Math.round(tn.s * 0.55)}% 13%)`);
      root.style.setProperty('--accink', light ? '#FFFFFF' : '#08101C');
    };
    const pick = (S.settings.ui || {}).tv_accent;
    if (pick === 'teal') return paint(null);
    if (ACCENTS[pick]) return paint(ACCENTS[pick]);
    if (!id) return paint(null);
    const a = byId(id) || (S.library[id] && libApp(S.library[id]));
    toneOf(a).then((tn) => paint(tn && !tn.grey ? tn : null));
  }
  const libAppOf = (id) => byId(id) || (isComing(id) ? comingApp(id) : S.library[id] ? libApp(S.library[id]) : { id, name: id });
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
  const installed = () => libRecs().sort(byPlayed).map((g) => ({ g, a: libApp(g) }));
  // The dock and Continue Playing: a recomp of several games brings only its played ones (jumpRecs).
  const recent = () => jumpRecs().sort(byPlayed).map((g) => ({ g, a: libApp(g) }));
  // Coming Soon games have a tab of their own, so only a search finds them here.
  const findable = () => visible().filter(forOS);
  const pool = () => findable().filter((a) => !a.soon);
  // When: this version, as the lists' order goes. How long: the game in all its versions.
  const timeLine = (g) => {
    if (!g) return '';
    const last = lastPlayed(g.id);
    return !last ? t('Not played yet') : `${ago(last).replace(/^./, (c) => c.toUpperCase())} · ${playedFor(gamePlaytime(byId(g.id)) || recompPlaytime(g.id))}`;
  };

  const htmlIn = (text, v) => esc(text).replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
  // A wide card (Continue Playing, What's new).
  function card(a, key, sub) {
    const g = S.library[a.id];
    const name = shownName(a);
    return `<button type="button" class="tv-card" data-f data-key="${key}" data-hero="${esc(a.id)}" data-go-game="${esc(a.id)}">
      <span class="ph">${esc(name)}</span>${packFour(a, 960, 'hero') || (a.hero || a.cover ? `<img src="${esc(wideArt(a))}" alt="">` : '')}
      ${stateBadge(a)}
      <span class="cap"><b>${esc(name)}</b><span>${esc(sub != null ? sub : g ? timeLine(g) : basedGame(a, true))}</span></span></button>`;
  }

  // What an installed game's picture says about it right now, wherever it's shown.
  const STATE_WORDS = { running: N_('Playing'), uninstalling: N_('Uninstalling…'), update: N_('Update') };
  const stateWord = (a) => (isMissing(a.id) ? t('Missing') : STATE_WORDS[status(a)] ? t(STATE_WORDS[status(a)]) : '');
  const stateBadge = (a) => {
    const word = stateWord(a);
    return word ? `<span class="tv-badge${isMissing(a.id) ? ' miss' : ''}">${esc(word)}</span>` : '';
  };
  // The plugin a Library game came with, on its cover: its icon alone, the name is on the game's page.
  const plugIcon = (a) => (S.library[a.id] && S.library[a.id].added_by ? plugMark(S.library[a.id], 'tv-plug') : '');

  // The label on the cover of a game that isn't out yet: with a heart when the player saved it.
  const soonBadge = (a) => `<span class="tv-badge soon">${savedSoon(a) ? svg('heartOn', 15) : ''}${esc(t('Soon'))}</span>`;

  // A cover, with its name under it. `wide`: the game's Grid picture instead (its background when
  // it has none), for the Library's Wide view.
  function poster(a, key, sub, rank, move, wide) {
    const st = status(a), j = S.jobs[a.id];
    const vers = TV.view !== 'library' && !j && verGroup(a);
    const badge = stateBadge(a) || (st === 'soon' ? soonBadge(a) : st === 'installed' && TV.view !== 'library' && !String(key).startsWith('c:') && !String(key).startsWith('inc:') ? `<span class="tv-badge left">${esc(t('Installed'))}</span>` : '');
    // A chart's rank: a plain number in a square, gold for the top three, like the website.
    const rk = rank ? `<span class="tv-rank${rank <= 3 ? ' top' : ''}">${fmtNum(rank)}</span>` : '';
    // Like the site, the chart's covers show only the rank and its change: no other tags.
    // Only Easy Setup and the versions count on a card (icons when both); Great on Deck and the
    // project's state are on the game's page.
    const easy = !rank && !j && !S.library[a.id] && easyTag(a) ? `<span class="tv-easyb${vers ? ' ico' : ''}" title="${esc(t('Easy Setup'))}" aria-label="${esc(t('Easy Setup'))}">${svg('disc', 16)}${vers ? '' : esc(t('Easy Setup'))}</span>` : '';
    // The cover's own colour glowing behind it when it's in focus: not on Android, where a blurred
    // picture behind every cover, faded in and out on each move, cost a phone's graphics chip more
    // than it gave (the focus ring and the backdrop already carry the game's colour there).
    const four = packFour(a, wide ? 960 : 400, wide ? 'grid' : 'cover');
    const first = four ? packWall(a, wide ? 'grid' : 'cover')[0] : a.cover;
    const pic = wide && !four ? gridArt(a) || wideArt(a) : first ? media(thumbOf(first, 400)) : '';
    const art = four || (pic ? `<img src="${esc(pic)}" alt="" loading="lazy" decoding="async">` : '');
    const name = shownName(a);
    const conId = newConId();
    const con = consoleLine(a, 'tv-con', conId, { tv: true });
    const plug = TV.view === 'library' ? plugIcon(a) : '';
    return `<div class="tv-cell">${pic && !android() ? `<span class="aura${wide ? ' wide' : ''}" style="background-image:url('${cssUrl(pic)}')"></span>` : ''}<button type="button" class="tv-poster${wide ? ' wide' : coverLabelPush(a)}" data-f data-key="${key}" data-hero="${esc(a.id)}" data-go-game="${esc(a.id)}" aria-label="${esc(name)}"${con ? ` aria-describedby="${conId}"` : ''}>
      <span class="ph">${esc(name)}</span>${art}${wide ? '' : coverLabel(a)}${rk}${rank ? '' : badge}${plug}${easy}${rank ? (j ? '' : move || '') : TV.view !== 'library' && !j && verGroup(a) ? `<span class="tv-vers">${svg('layers', 18)}${fmtNum(verGroup(a).list.length)}</span>` : ''}${j ? `<span class="tv-pbar"><i data-prog-bar="${esc(a.id)}" style="width:${pct(j)}%"></i></span>` : ''}</button>
      <span class="tv-name">${esc(name)}${(devOf(a) || {}).verified ? TICK(18) : ''}</span>${con}${sub ? `<span class="tv-sub">${esc(sub)}</span>` : ''}</div>`;
  }

  const btn = (key, act, label, { cls = '', icon = '', id = '', g = '' } = {}) => `<button type="button" class="tv-btn ${cls}" data-f data-key="${key}" data-tvact="${act}" data-id="${esc(id)}">${g ? glyph(g, 'tv-keyg') : icon ? svg(icon) : ''}<span>${label}</span></button>`;

  // The main button: Play, Install, Update, a download's progress, or Back to the game.
  // Where a new game goes (app.js locationModal), as a sheet: each library, the default first.
  window.tvLocation = (id, tag) => {
    if (!TV.on) return false;
    const a = byId(id) || { name: id };
    const libs = (S.libs && S.libs.length ? S.libs : [{ path: S.settings.library_dir, default: true }]).slice().sort((x, y) => (y.default ? 1 : 0) - (x.default ? 1 : 0));
    const go = async (dir) => { await saveSettings({ asked_location: true }); await startInstall(id, dir || S.settings.library_dir, tag); draw(true); };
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
    const pick = async (system) => { await go(system); draw(true); };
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
      { label: t('Try Again'), icon: 'refresh', run: async () => { await refreshState(); draw(true); if (S.missing.has(id)) window.tvMissing(id); else playGame(id); } },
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
    const pick = { share_usage: false, share_stats: false };
    const turn = (k, label, sub) => ({ label, sub, pill: `<span class="switch" data-share="${k}" aria-checked="false"></span>`, run: () => { pick[k] = !pick[k]; $(`[data-share="${k}"]`, stage()).setAttribute('aria-checked', String(pick[k])); } });
    const head = `<h3>${esc(t('Help Improve RecompLauncher?'))}</h3><p class="tv-sh-p">${esc(t('RecompLauncher can send a little information to help fix problems and see what players use. Both are off unless you turn them on, and you can change this any time in Settings.'))}</p>`;
    sheet('', [
      turn('share_usage', t('Share usage and diagnostics'), usageText()),
      turn('share_stats', t('Share anonymous usage stats'), statsText()),
      { gap: true, label: t('Save'), icon: 'check', run: async () => { closeSheet(); await saveSettings({ data_asked: true, ...pick }, true); } },
    ], 'tv-ask', head);
    // The switches turn in place, so the sheet stays open until Save.
    TV.sheet.keep = true;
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
  // What can be done with a game now, its main thing first. The buttons on its page, what A does on
  // Home and the first rows of its Options all come from here. `act`: what MAIN_DO runs, '' when
  // it can only be waited for. `words`: what its button says, when that's not its label. `page`: only
  // a button on the game's page. `home`: what Home says in its place, where A then opens the page.
  function mainActs(a) {
    const st = status(a), id = a.id, rid = parentId(id);
    // A release that carries several games (a pack): each is set up and played from its own page, so
    // the release's main button goes to them (the row below), and says the pack is installed (its
    // games in that row then carry no Installed label). An update stays the release's own. One that
    // isn't installed yet only installs: its games are in that row. Home has no row, so there A opens the page.
    const pack = isPackPage(a);
    const pick = { act: 'pickgame', label: S.library[id] ? t('Installed · Choose a Game') : t('Choose a Game'), icon: 'grid', page: true, home: t('Choose a Game') };
    const cancel = { act: 'cancel', id: rid, label: t('Cancel the download'), words: t('Cancel'), icon: 'stop' };
    const play = () => (pack ? pick : { act: 'play', label: isServer(byId(id) || { id }) ? t('Start Server') : playWord(id), icon: 'play', play: true });
    // A program that plays files of the player's: its page is where they're added.
    // The program of a plugin that has a newer one: its update, as on the desktop.
    const newer = typeof programNewer === 'function' ? programNewer(id) : null;
    const adding = [
      ...(newer ? [{ act: newer.act ? 'program' : '', id: newer.plugin, label: newer.label, icon: 'refresh', page: true }] : []),
      ...(takesGames(id) && !easyNotReady(id) ? [{ act: 'add-games', label: t('Add Games'), icon: 'plus' }] : []),
    ];
    switch (st) {
      case 'running': return [{ act: 'resume', label: t('Back to the game'), icon: 'play' }];
      case 'uninstalling': return [{ act: '', label: t('Uninstalling…') }];
      case 'settingup': {
        const sj = S.setupJobs && (S.setupJobs[id] || S.setupJobs[rid]);
        if (!sj) return [{ act: '', label: t('Its setup is open') }];
        const sp = setupProg(sj);
        // Said as on the desktop's game page and Downloads: "Building the game · 42%".
        return [{ act: 'setup-reopen', label: sp.label, words: setupLine(sj), sub: sp.pct ? `${sp.pct}%` : '', icon: 'disc' }];
      }
      case 'busy': {
        const said = progLabel(S.jobs[rid])[0];
        const main = canPause(rid) ? { act: 'dl-pause', label: t('Pause'), icon: 'pause' } : canSkip(rid) ? { act: 'skip-backup', label: t('Skip'), icon: 'chevR' } : { act: '', label: said };
        return [{ ...main, id: rid, sub: said }, ...(canCancel(rid) ? [cancel] : [])];
      }
      case 'paused': return [{ act: 'dl-resume', id: rid, label: t('Resume'), sub: progLabel(S.paused[rid])[1], icon: 'down' }, cancel];
      case 'update': return [{ act: 'install', label: t('Update now'), sub: updateOf(id) ? tf('{v} is out', { v: updateOf(id) }) : '', icon: 'refresh' }, play(), ...adding];
      case 'installed': return [easyNotReady(id) && !pack ? { act: 'setup', label: t('Easy Setup'), sub: isProgram(id) ? t('Choose the files it needs') : t('Pick your copy of the game'), icon: 'disc', cls: 'easy' } : play(), ...adding];
      case 'soon': {
        if (a.custom) return [{ act: '', label: t('Coming soon') }];
        return [isSaved(id) ? { act: 'unsave', label: t('Saved'), icon: 'heartOn', cls: 'save-on', wants: true, page: true, home: t('Coming soon') } : { act: 'addlib', label: t('Save'), icon: 'heart', wants: true, page: true, home: t('Coming soon') }];
      }
      case 'nobuild': return [pack ? pick : canProton(a) ? { act: 'use-proton', label: t('Play With Proton'), icon: 'play' } : { act: '', label: noBuildText(a) }];
      default: {
        const get = { act: 'install', label: t('Install'), sub: a.size || '', icon: 'down' };
        const install = pack ? { ...get, home: pick.home } : turnkey(a) ? { ...get, label: t('Easy Setup'), icon: 'disc', cls: 'easy' } : get;
        const add = { act: 'addlib', label: t('Add to Library'), sub: t('Install it whenever you like'), icon: 'plus', wants: true };
        return [isSaved(id) || pack ? install : add, ...(a.custom ? [] : [{ act: 'haveit', label: t('Locate Installed'), icon: 'openfolder', page: true }])];
      }
    }
  }
  // What each of them does.
  const MAIN_DO = {
    play: (id) => playGame(id),
    resume: () => invoke('resume_game').catch(fail),
    cancel: (id) => cancelDownload(id).then(() => draw(true)),
    'dl-pause': (id) => invoke('pause', { id }).catch(fail),
    'dl-resume': (id) => resumeDl(id),
    'skip-backup': () => invoke('skip_backup').catch(() => {}),
    // An update by the name the page shows, as on the desktop: with no version, the install picks its own.
    install: (id) => (S.library[parentId(id)] && updateOf(id) ? updateGame(id) : startInstall(id)).then(() => draw(true)),
    setup: (id) => tvSetup(id),
    'setup-reopen': (id) => tvSetup(id),
    'use-proton': (id) => useProton(id).then(() => draw(true)),
    haveit: (id) => window.haveIt(id),
    'add-games': (id) => window.addPlayerGames(id),
    program: (plugin) => window.getProgram(plugin),
    unsave: async (id) => { await removeFromLibrary(id); TV.focusKey = 'g-main'; draw(true); },
    addlib: async (id) => { await addToLibrary(id); TV.focusKey = 'g-main'; draw(true); },
    pickgame: (id) => { const p = $('[data-key^="inc:"]'); return p ? focus(p) : go('game', id); },
  };
  const playButton = (key, id, label, cls, icon) => `<button type="button" class="tv-btn ${cls} starts" data-f data-key="${key}" data-tvact="play" data-id="${esc(id)}"${startingAttrs(id)}>${playInside(icon, label)}</button>`;
  // `want`: the game's page, where Save (Coming Soon) and Add to Library carry how many want it (wantTag in app.js).
  function mainButton(a, key, want = false) {
    const m = mainActs(a)[0], id = m.id || a.id;
    // The bar stays the button for the whole download, so the focus has a place while there's
    // nothing to press.
    if (status(a) === 'busy') return `<button type="button" class="tv-btn wide" data-f data-key="${key}" data-tvact="${m.act}" data-id="${esc(id)}">${m.act ? `${glyph('a', 'tv-keyg')}<span>${esc(m.label)}</span>` : ''}${progress(id, true)}</button>`;
    if (!m.act) return `<button type="button" class="tv-btn" data-f data-key="${key}" disabled><span>${esc(m.label)}</span></button>`;
    if (m.play) return playButton(key, id, m.label, 'main', glyph('a', 'tv-keyg'));
    const wants = m.wants && want && !a.custom ? wantTag(wantCount(id)) : '';
    // Save has its heart, the others the A of the controller.
    const own = status(a) === 'soon' ? { icon: m.icon } : { g: 'a' };
    const cls = m.cls === 'save-on' ? m.cls : `main ${m.cls || ''}`.trim();
    return btn(key, m.act, esc(m.words || m.label) + wants, { cls, id, ...own });
  }
  // The page's buttons beside the main one: Play under an update, Cancel, Locate Installed.
  function sideButtons(a) {
    const one = (m) => (m.play ? playButton('g-play', a.id, m.label, '', svg('play')) : btn(`g-${m.act}`, m.act, esc(m.words || m.label), { id: m.id || a.id, icon: m.icon }));
    return mainActs(a).slice(1).map(one).join('');
  }

  const updatesReady = () => readyUpdates().length + (S.launcherUpd ? 1 : 0);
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

  // `over`: of something that lies over the page (the file browser) and has its own buttons.
  function hints(list, over) {
    const g = (k) => k.toLowerCase().split('+').map((n) => glyph(n)).join('<em>+</em>');
    const quick = S.running.size > 0 ? `<span class="end">${glyph('view')}${esc(t('Hold for the quick menu'))}</span>` : '';
    return `<footer class="tv-hints">${list.map(([k, l]) => `<span>${g(k)}${esc(l)}</span>`).join('')}${(!over && settingsBar()) || quick}</footer>`;
  }
  // The settings of this game that aren't saved yet, on each of its pages: Discard, and Save (Y).
  function settingsBar() {
    const id = TV.arg;
    if (!GAMEVIEWS.includes(TV.view) || !changesOf(id).length) return '';
    const saving = !!draftOf(id).saving, off = saving ? ' disabled' : '';
    return `<div class="tv-setbar"><b>${esc(changesText(id))}</b>
      <button type="button" class="tv-btn" data-f data-key="sb:discard" data-tvact="set-discard" data-id="${esc(id)}"${off}>${esc(t('Discard'))}</button>
      <button type="button" class="tv-btn main" data-f data-key="sb:save" data-tvact="set-save" data-id="${esc(id)}"${off}>${glyph('y', 'tv-keyg')}<span>${esc(saving ? t('Saving…') : t('Save'))}</span></button></div>`;
  }

  const region = (inner, cls = '') => `<main class="tv-region ${cls}"><div class="tv-scroll" id="tv-scroll">${inner}</div></main>`;
  // The game's art, blurred soft (most of it is small), washed with the cover's colours.
  const bgMode = () => (S.settings.ui || {}).tv_bg || '';
  // Backdrop: Your Picture (not on Android): a picture of the player's own, kept in the launcher's
  // covers folder (backdrop_pick in art.rs), where the window may show it. None kept: Aurora.
  const ownBg = () => (S.os !== 'android' && bgMode() === 'pic' && (S.settings.ui || {}).tv_bg_file) || '';
  const bgModes = () => ['', 'grid', 'drift', 'art'].concat(S.os === 'android' ? [] : ['pic']);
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
  // Continue Playing is the row of your games when the dock shows your pinned ones.
  const TV_HOME_ROWS = ['played', 'favs', 'found', 'ready', 'easy', 'news', 'updated', 'follow', 'new', 'trend', 'rated'];
  // Each row's name, as it shows on Home.
  const ROW_NAMES = { played: N_('Continue Playing'), favs: N_('Favorites'), found: N_('Found in your folders'), ready: N_('Ready to Play'), easy: N_('Drop in Your Copy'), news: N_('What\'s new for your games'), updated: N_('Recently updated'), follow: N_('From developers you follow'), new: N_('Just added'), trend: N_('Trending This Week'), rated: N_('Top Rated by Players') };
  // Trending This Week is Popular Right Now until this week's chart is in.
  const rowName = (id) => (id === 'trend' && !trendList(pool()).length ? t('Popular Right Now') : t(ROW_NAMES[id] || id));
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
        return mine.length ? row('cont', t('Continue Playing'), mine.slice(0, 14).map((a) => poster(a, 'c2:' + a.id, timeLine(S.library[a.id]))).join('')) : '';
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
        return (S.settings.rom_dirs || []).length || S.os === 'android' ? '' : tvFoundBox();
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
        return mine.length ? row('follow', t('From developers you follow'), mine.slice(0, 14).map((a) => poster(a, 'fl:' + a.id, devName(a))).join('')) : '';
      },
      new: () => row('new', t('Just added'), turnkeyFirst(oneEach([...games].sort(byNew), true).slice(0, 14)).map((a) => poster(a, 'n:' + a.id)).join('')),
      // This week's chart when it's in (each version on its own, with the chart's ranks), else the most played.
      trend: () => {
        const trend = trendList(pool());
        if (trend.length) return row('trend', t('Trending This Week'), trend.slice(0, 14).map(({ a, e }) => poster(a, 'tr:' + a.id, byLine(a), Number(e.rank), trendChip(e, 'tv-move'))).join(''));
        if (d.kind === 'top') return '';
        return row('top', t('Popular Right Now'), turnkeyFirst(oneEach(pool().filter(notPC).sort(byDl)).slice(0, 14)).map((a) => poster(a, 't:' + a.id)).join(''));
      },
      rated: () => {
        const top = topRated(pool());
        return top.length >= 4 ? row('rated', t('Top Rated by Players'), top.slice(0, 14).map((a) => poster(a, 'tp:' + a.id)).join('')) : '';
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
    // What players say about each recomp (at most once an hour), for Top Rated by Players.
    wantCounts();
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
      const j = S.jobs[a.id];
      const badge = stateBadge(a);
      // Wide: the game's Grid picture, else its background with its name over it.
      const four = packFour(a, wide ? 960 : 400, wide ? 'grid' : 'cover');
      const grid = wide && !four ? gridArt(a) : '';
      const pic = grid || (wide ? wideArt(a) : a.cover ? media(thumbOf(a.cover, 400)) : '');
      return `<button type="button" class="tv-dk${wide ? ' wide' : ''}${TV.sort && TV.sort.id === a.id ? ' moving' : ''}" data-f data-key="c:${esc(a.id)}" data-hero="${esc(a.id)}" data-dock="${esc(a.id)}" aria-label="${esc(a.name)}"><span class="ph">${esc(a.name)}</span>${four || (pic ? `<img src="${esc(pic)}" alt="" decoding="async">` : '')}${wide && !grid && !coversOnly() ? `<span class="cap">${esc(a.name)}</span>` : ''}${badge}${j ? `<span class="tv-pbar"><i data-prog-bar="${esc(a.id)}" style="width:${pct(j)}%"></i></span>` : ''}${TV.sort && TV.sort.id === a.id ? `<span class="tv-mv">${svg('chevL', 26)}${svg('chevR', 26)}</span>` : ''}</button>`;
    }).join('');
    const label = d.kind === 'pinned' ? t('Pinned') : d.kind === 'mine' ? t('Continue Playing') : d.kind === 'banner' ? t('Featured') : t('Popular Right Now');
    const hintList = TV.sort ? [['dpad', t('Move')], ['A', t('Done')], ['B', t('Cancel')]] : [['A', t('Select')], ['X', t('Options')], ['Y', t('Game page')], ['LB+RB', t('Sections')]];
    return `${backdrop(sel, 'home')}${bar()}
      ${region(`<div class="tv-home1">${tvNotes()}<div class="tv-hero" id="tv-hero">${sel ? heroText(sel, S.library[sel.id], true) : `<h1 class="tv-h1">${esc(t('Welcome'))}</h1>`}</div>
        <section class="tv-dock${TV.sort ? ' sorting' : ''}" style="--dw:${w}px;--dg:${gap}px"><h3>${esc(label)}</h3><div class="tv-rowview"><div class="tv-row tv-dockrow" data-row="dock">${dock}</div></div></section>
        ${rows.length ? `<div class="tv-down" aria-hidden="true">${svg('chevD', 34)}</div>` : ''}</div>${rows.join('')}`, 'home')}
      ${hints(hintList)}`;
  }

  // One of them as a sheet item, and what A does for a game on Home. Null when A only opens its page.
  const actItem = (a, { act, id = a.id, label, sub, icon, play }) => ({ label, sub, icon, play, run: () => MAIN_DO[act](id) });
  function mainItem(a) {
    const m = mainActs(a)[0];
    return m.act && !m.home ? actItem(a, m) : null;
  }
  // The main button's words, for Home's hero (where the button is the A key, not a target).
  function mainWords(a) {
    const m = mainActs(a)[0];
    return m.home || m.words || m.label;
  }
  // Why the site put it on the banner, with its fact ("Trending · No. 3 This Week").
  function bannerWords(a) {
    const k = window.bannerKick ? bannerKick(a.id) : { label: '' };
    return k.label ? [k.label, k.fact].filter(Boolean).join(' · ') : '';
  }
  // Under a title: the game it's based on, and its console. One game of a pack is the game itself, so
  // only its console.
  function basedLine(a, icon) {
    const game = basedGame(a);
    const words = [game && htmlIn(t('Based on {game}'), { game }), shownConsoles(a).length ? consoleHTML(a) : ''].filter(Boolean);
    return a.game && words.length ? `<p class="tv-based">${icon}<span>${words.join(' · ')}</span></p>` : '';
  }
  // The line over a game's title: what's going on with it for you.
  const heroKick = (a, g) => (S.running.has(a.id) ? t('Playing now') : updateOf(a.id) ? t('Update ready') : g ? (lastPlayed(a.id) ? tf('Played {when}', { when: ago(lastPlayed(a.id)) }) : t('In your library')) : bannerWords(a) || t('Popular Right Now'));
  function heroText(a, g, home) {
    const kick = heroKick(a, g);
    const play = gamePlaytime(a), time = g && play?.played_secs ? playedFor(play) : '';
    const timeLong = time && play.played_secs >= 60 ? tf('{time} played', { time }) : time;
    const meta = [a.game ? '' : consoleHTML(a), esc(g ? timeLong : a.downloads ? tf('{n} downloads', { n: fmtN(a.downloads) }) : '')].filter(Boolean).join(' · ');
    const m = home && mainItem(a);
    const main = m && m.play
      ? `<span class="tv-btn main tv-fake starts" data-hact="main" data-id="${esc(a.id)}"${startingAttrs(a.id)}>${playInside(glyph('a', 'tv-keyg'), m.label)}</span>`
      : `<span class="tv-btn main tv-fake" data-hact="main" data-id="${esc(a.id)}">${glyph('a', 'tv-keyg')}<span>${esc(mainWords(a))}</span></span>`;
    const acts = home
      ? `${main}<span class="tv-btn tv-fake" data-hact="page" data-id="${esc(a.id)}">${glyph('y', 'tv-keyg')}<span>${esc(t('Game page'))}</span></span>`
      : `${mainButton(a, 'hero-main')}${btn('hero-page', 'page', esc(t('Game page')), { id: a.id, g: 'y' })}`;
    // On Home the time played joins the line over the title, to leave the logo room.
    return `<span class="tv-kick">${esc(kick)}${home && meta ? ` · ${time ? esc(time) : meta}` : ''}</span>${titleOf(a)}${basedLine(a, DISC_S.replace(/14/g, '24'))}${meta && !home ? `<p class="tv-meta">${meta}</p>` : ''}
      <div class="tv-acts">${acts}</div>`;
  }

  // Big grids come in parts of three rows: three parts at first, and more as you get near the end,
  // so a page with hundreds of games opens at once and moving around it stays quick.
  const LAZY = new Map(), emptied = new Map();
  let lazyN = 0;
  function grid(list, key, opts = {}) {
    const w = TV.w || stageSize()[0];
    const cols = evenCols(list.length, w - SX * 2, opts.min || 210, opts.gap || 30);
    const covers = (from, to) => list.slice(from, to).map((a, i) => (opts.item ? opts.item(a, from + i) : poster(a, key + ':' + a.id))).join('');
    const part = (html, tall) => `<div class="tv-grid ${opts.cls || ''}${tall ? ' still' : ''}" style="grid-template-columns:repeat(${cols},minmax(0,1fr))${tall ? ';height:' + tall : ''}">${html}</div>`;
    TV.gridShown = TV.gridShown || {};
    const sig = `${TV.view}:${key}:${list.length}:${list[0]?.id}`;
    if (list.length <= cols * 10) {
      TV.gridShown[sig] = list.length;
      return part(covers(0, list.length));
    }
    const size = cols * 3, count = Math.ceil(list.length / size);
    // In another order now (the sizes arrived, say): as far as the game you're on, wherever it went.
    const on = TV.backTo || TV.sheet?.prev;
    const at = list.findIndex((a) => key + ':' + a.id === on);
    const shown = Math.min(count, Math.max(3, Math.ceil((TV.gridShown[sig] || 0) / size), Math.floor(at / size) + 1));
    TV.gridShown[sig] = shown * size;
    const L = {
      sig, size, count, shown,
      covers: (i) => covers(i * size, (i + 1) * size),
      part: (i) => part(L.covers(i)),
      games: (i) => [w, opts.min, opts.cls, ...list.slice(i * size, (i + 1) * size).map((a) => a.id)].join(' '),
    };
    const tall = (i) => TV.backTo && at >= 0 && i !== Math.floor(at / size) && emptied.get(L.games(i));
    const parts = Array.from({ length: shown }, (_, i) => (tall(i) ? part('', tall(i)) : L.part(i))).join('');
    const gid = 'z' + ++lazyN;
    LAZY.set(gid, L);
    return `<section class="tv-parts" data-lazy="${gid}">${parts}</section>`;
  }
  // The next rows of a grid, once you're in the last two parts of what's there.
  function growGrid(el) {
    const p = el && el.closest('.tv-parts > .tv-grid');
    const L = p && LAZY.get(p.parentElement.dataset.lazy);
    if (!L || L.shown >= L.count || [...p.parentElement.children].indexOf(p) < L.shown - 2) return;
    p.parentElement.insertAdjacentHTML('beforeend', L.part(L.shown));
    TV.gridShown[L.sig] = ++L.shown * L.size;
    const added = p.parentElement.lastElementChild;
    added.classList.add('still');
    fitAll(added);
  }
  function gamesIn(p) {
    const g = p.parentElement;
    return LAZY.get(g.dataset.lazy).games([...g.children].indexOf(p));
  }
  function emptyParts(parts) {
    const heights = parts.map((p) => getComputedStyle(p).height);
    parts.forEach((p, i) => {
      emptied.set(gamesIn(p), heights[i]);
      p.style.height = heights[i];
      p.classList.add('still');
      p.innerHTML = '';
    });
  }
  function refillPart(p) {
    const g = p.parentElement;
    emptied.delete(gamesIn(p));
    // Loaded now, still out of view: the web view would start a lazy cover only once its row is seen.
    p.innerHTML = LAZY.get(g.dataset.lazy).covers([...g.children].indexOf(p)).replaceAll(' loading="lazy"', '');
    p.style.height = '';
    fitAll(p);
  }
  function topIn(sc, el) {
    let top = 0;
    for (let n = el; n && n !== sc; n = n.offsetParent) top += n.offsetTop;
    return top;
  }
  function startGlideAt(sc, y) {
    const glide = sc.style.transition;
    sc.style.transition = 'none';
    sc.style.transform = `translateY(${-y}px)`;
    sc.getBoundingClientRect();
    sc.style.transition = glide;
  }
  function keepNearbyCovers(sc, y, instant) {
    const H = sc.parentElement.clientHeight, parts = $$('.tv-parts > .tv-grid', sc), f = $('[data-f].f', sc);
    if (!H || !parts.length) return;
    const now = instant ? y : -new DOMMatrixReadOnly(getComputedStyle(sc).transform).m42;
    const from = Math.max(y - H * 8, Math.min(y + H * 8, now));
    const at = f ? topIn(sc, f) : y;
    const near = new Set(parts.filter((p) => {
      const top = topIn(sc, p), bottom = top + p.offsetHeight;
      const passes = bottom > Math.min(from, y) - H * 2 && top < Math.max(from, y) + H * 3;
      return passes || (bottom > at - H && top < at + H * 2);
    }));
    if (f) emptyParts(parts.filter((p) => !near.has(p) && p.childElementCount));
    for (const p of near) if (!p.childElementCount) refillPart(p);
    if (from !== now) startGlideAt(sc, from);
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
        const badge = stateBadge(a);
        const sl = '<span class="wl l"></span><span class="wl r"></span><span class="wl t"></span><span class="wl b"></span>';
        // A div, not a button: a button's own inner box flattens everything in it, and the block needs real depth.
        return `<div role="button" tabindex="-1" class="tv-fcase" style="${g.css}" data-f data-key="L:${esc(a.id)}" data-hero="${esc(a.id)}" data-go-game="${esc(a.id)}" aria-label="${esc(a.name)}"><span class="bx">${sl}<span class="plate"><span class="front"><span class="ph">${esc(a.name)}</span>${art}<span class="shade"></span>${badge}${plugIcon(a)}</span></span>${art && !lighter() ? `<span class="refl">${art}</span>` : ''}</span></div>`;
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
      const badge = stateWord(a);
      return `<button type="button" class="tv-item tv-lrow" data-f data-key="L:${esc(a.id)}" data-hero="${esc(a.id)}" data-go-game="${esc(a.id)}"><span class="pic">${packFour(a, 960, 'grid') || (pic ? `<img src="${esc(pic)}" alt="" loading="lazy" decoding="async">` : '')}</span><span class="k">${esc(a.name)}<small>${esc(g ? timeLine(g) : basedGame(a, true))}</small></span>${badge ? `<span class="tv-lbadge">${esc(badge)}</span>` : ''}</button>`;
    }).join('');
    return `<div class="tv-lview"><div class="tv-list tv-lcol">${rows}</div><aside class="tv-lpane" id="tv-lpane" data-id="${esc(at.id)}">${listPane(at)}</aside></div>`;
  }
  // The List view's panel for one game: its art with its logo, what's going on with it, and a few facts.
  function listPane(a) {
    const g = S.library[a.id], art = wideArt(a);
    const title = logoOf(a) ? `<img class="logo" src="${esc(media(logoOf(a)))}" alt="${esc(a.name)}">` : `<h3>${esc(a.name)}</h3>`;
    const based = basedLine(a, '');
    const play = gamePlaytime(a);
    const facts = [[t('Version'), g ? shownTag(g) : storeVersion(a) ? window.verText(storeVersion(a)) : ''], [t('Played'), play && play.played_secs ? playedFor(play) : ''], [t('Size'), a.size]].filter(([, v]) => v);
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
    // How high it stacks, nearer the one in front higher. Used on Linux only, where each case is
    // drawn in a 3D space of its own (see tv.css) and this is what puts one over another.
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

  // The words and colours of the case in front on a new page, when focus isn't on a case (it's on the
  // tabs over them, say): a case brings its own as it gets focus.
  function flowFront(page) {
    const cases = $$('.tv-fcase', page);
    if (!cases.length || cases.some((x) => x.classList.contains('f'))) return;
    const front = cases.find((x) => x.dataset.hero === TV.flowId) || cases[0];
    flowLayout(front, true);
    swapBg(libAppOf(front.dataset.hero));
    setTone(front.dataset.hero);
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
    const last = lastPlayed(g.id);
    const out = [['last', last ? agoCap(last) : t('Not played yet')]];
    if (last) out.push(['time', playedFor(gamePlaytime(byId(g.id)) || recompPlaytime(g.id))]);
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
  const flowSize = (g) => roomOf(g.id, FLOWSZ.get(sizeKey(g)) || (TV.sizes && TV.sizes.sizes && TV.sizes.sizes[g.id]));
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
    if (PRE.size > (android() ? 16 : 60)) PRE.delete(PRE.keys().next().value);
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
    if (TILT.el && TILT.el !== f) TILT.el.style.transform = '';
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
    f.style.transform = Math.abs(TILT.x) + Math.abs(TILT.y) < 0.05 ? '' : `rotateY(${(REST.y + TILT.x).toFixed(2)}deg) rotateX(${(REST.x + TILT.y).toFixed(2)}deg)`;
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
  // A flat picture of a Cover Flow block's cover, over everything, exactly where the cover is.
  function shelfCard(el, r) {
    if (!el.matches('.tv-fcase')) return null;
    const face = faceHtml($('.front', el));
    if (!face) return null;
    const c = document.createElement('div');
    c.className = 'tv-thru-card';
    // Its true size (the box on screen is a touch narrower, as the block stands turned), centred on it.
    const f = $('.front', el), st = el.closest('.tv-stage'), k = st ? st.getBoundingClientRect().width / st.offsetWidth : 1;
    const w = f ? f.offsetWidth * k : r.width, h = f ? f.offsetHeight * k : r.height;
    Object.assign(c.style, { left: r.left + r.width / 2 - w / 2 + 'px', top: r.top + r.height / 2 - h / 2 + 'px', width: w + 'px', height: h + 'px' });
    c.innerHTML = face;
    root.append(c);
    return c;
  }
  // A flat picture of any other cover (a tile on a row or in the Library), exactly where it is.
  function tileCard(el, r) {
    const face = faceHtml(el);
    if (!face || !r.width) return null;
    const c = document.createElement('div');
    c.className = 'tv-thru-card';
    Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    c.innerHTML = face;
    root.append(c);
    return c;
  }
  // A phone or tablet: the cover you picked lifts toward you, then the game's page fades in over the
  // shelf (draw). Only the flat picture of the cover moves, one small layer, so a phone's graphics
  // chip keeps up; flying the camera through a page three times its size flickered there. The art the
  // page opens on is decoded on the way, so it's there when the page shows.
  function flyLight(el, id, old, r) {
    const a = libAppOf(id), D = 240;
    sfx('open');
    TV.flying = true;
    clearTimeout(TV.flyGuard); TV.flyGuard = setTimeout(() => { if (TV.flying) landed(); }, D * 4);
    setTone(id);
    const src = heroOf(a);
    preload(src);
    const im = src && PRE.get(src);
    const ready = im && im.decode ? im.decode().catch(() => {}) : Promise.resolve();
    old.style.pointerEvents = 'none';
    const turned = el.matches('.tv-fcase');
    const card = shelfCard(el, r) || tileCard(el, r);
    // A third of the way to the middle of the screen, a little bigger.
    const dx = (innerWidth / 2 - r.left - r.width / 2) * 0.3, dy = (innerHeight / 2 - r.top - r.height / 2) * 0.3;
    if (card) {
      el.style.visibility = 'hidden';
      card.animate([{ transform: cardPose(0, 0, 1, turned) }, { transform: cardPose(dx, dy, 1.18, false) }], { duration: D, easing: FLY.OUT, fill: 'forwards' });
    }
    const t0 = performance.now();
    Promise.race([ready, wait(D)]).then(() => wait(Math.max(0, D * 0.6 - (performance.now() - t0)))).then(() => {
      go('game', id, { quiet: true });
      if (card) card.animate([{ transform: cardPose(dx, dy, 1.18, false), opacity: 1 }, { transform: cardPose(dx * 1.4, dy * 1.4, 1.32, false), opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' }).onfinish = () => card.remove();
      setTimeout(landed, 220);
    });
  }
  function fly(el, id) {
    if (TV.flying) return;
    const old = stage(), r = faceOf(el);
    // Drawn on the processor, both pages are painted again at every size on the way (flying back
    // out to the Library drew 11 to 13 frames a second), so there the game's page simply opens.
    if (android() && !calm() && !cpuDraw() && old && r.width) return flyLight(el, id, old, r);
    if (calm() || android() || cpuDraw() || !old || !r.width) return go('game', id);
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
  // The desktop Library's tabs (app.js libTabs), over the covers. The filters stay on the desktop.
  function libTabRow(tabs) {
    if (!tabs.length) return '';
    const tab = ([k, name]) => `<button type="button" class="tv-chip${k === TV.libTab ? ' on' : ''}" data-f data-key="lt:${k}" data-libtab="${k}">${esc(t(name))}</button>`;
    const kind = libTabKind(TV.libTab);
    const more = kind ? `<button type="button" class="tv-chip" data-f data-key="lt:@more" data-tvact="getmore" data-k="${kind}">${esc(t('Get More'))}</button>` : '';
    return `<div class="tv-rowview chips"><div class="tv-row tv-chips" data-row="libtabs"><span class="tv-chip-pill" aria-hidden="true"></span>${tabs.map(tab).join('')}${more}</div></div>`;
  }
  function pageLibrary() {
    const tabs = libTabs();
    if (!tabs.some(([k]) => k === TV.libTab)) TV.libTab = 'all';
    // The order the player saved: S.lib.sort can be another one for a single visit (Home's See all).
    const by = (S.settings.ui || {}).lib_sort || 'played';
    // Installed games first, then the ones added to the Library but not installed yet.
    const list = [...sortLib(installed(), by), ...sortLib(savedItems(), by)].map((x) => x.a).filter((a) => inLibTab(a.id, TV.libTab));
    const flow = (S.settings.ui || {}).tv_view === 'flow';
    return `${backdrop(null, flow ? 'flowbg' : '')}${bar()}
      ${region(list.length ? libTabRow(tabs) + libView(list) : `<p class="tv-empty">${esc(t('Install a recomp from the Catalog and it shows up here'))}</p>`, flow ? 'flowreg' : 'libreg')}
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
  // The on-screen keyboard (keyboard.js) over the page: every place that types comes through here. While
  // it's up it counts as an open sheet, so nothing else asks a question or leaves the page meanwhile.
  function typeOver(o) {
    const before = TV.sheet;
    // Closed for it (the page is left, or a question that can't wait), the sheet under it closes too.
    const away = (how) => () => { window.osk.shut(); if (before && before[how]) before[how](); };
    const at = TV.sheet = { items: [], onClose: away('onClose'), gone: away('gone') };
    const closed = () => { if (TV.sheet === at) TV.sheet = before; };
    // The core reads the clipboard: the window only may after a click or a key, not a controller's press.
    const clip = () => invoke('clipboard_text').catch(() => navigator.clipboard.readText());
    return window.osk.open({ ...o, root, stage, glyph, sfx, clip, closed });
  }
  // Typing a few words (a link, a report's note): `ok` names the last key when it isn't Send, and the
  // other options are the keyboard's own. Resolves to the text, or to null when it was closed.
  window.tvType = typeOver;
  // Catalog's search: the covers found show over the keys as the player types. B is Done here (`stays`):
  // Catalog shows what was found.
  const FOUND_MAX = 24;
  async function tvSearch() {
    const pic = (a) => (a.cover ? media(thumbOf(a.cover, 400)) : '');
    const openGame = (q, id) => { TV.dq = q; TV.focusKey = 'g:@search'; go('game', id); };
    const results = (q) => {
      const { list, count } = discoverFound(q);
      const say = !list.length ? t('Nothing matches. Try another search or clear the filters.') : tn(count, '1 recomp', '{n} recomps');
      return { say, list: list.slice(0, FOUND_MAX).map((a) => ({ name: shownName(a), pic: pic(a), badge: status(a) === 'soon' ? soonBadge(a) : '', run: () => openGame(q, a.id) })) };
    };
    const typed = await typeOver({ title: t('Search'), hint: t('Type a game\'s name'), start: TV.dq || '', max: 40, ok: t('Done'), latin: true, stays: true, results });
    // Not when a game found was opened, or Big Picture closed.
    if (typed == null || !TV.on || TV.view !== 'discover') return;
    TV.dq = typed.trim();
    TV.gridShown = {};
    TV.focusKey = 'g:@search';
    draw(true);
    setScroll(0, true);
  }
  // A text field in one of the desktop's windows over Big Picture (the note after a crash): typed on the
  // same keyboard, and put back in its field as if it was typed there. B leaves it in the field too.
  async function typeInto(field) {
    const lines = field.tagName === 'TEXTAREA';
    const said = field.placeholder || '';
    const label = field.getAttribute('aria-label') || (field.labels && field.labels[0] ? field.labels[0].innerText.trim() : '');
    // A field with only an example in it: what the window is about names it.
    const heading = $('h2', field.closest('.scrim') || root);
    const name = label || (heading ? heading.textContent.trim() : t('Note'));
    const text = await typeOver({ title: name, ask: lines ? said : '', hint: lines ? '' : said, start: field.value, max: field.maxLength > 0 ? field.maxLength : 2000, ok: t('Done'), lines, secret: field.type === 'password', latin: field.type === 'url', stays: true });
    if (text == null || !field.isConnected) return;
    field.value = text;
    for (const n of ['input', 'change']) field.dispatchEvent(new Event(n, { bubbles: true }));
    field.focus({ preventScroll: true });
  }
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
      const line = !signed ? (closed && !android() ? t('Sign in, then sign up as a tester on the Achievements page in the desktop view.') : t('Sign in to start unlocking achievements.'))
        : pending ? t('You\'re on the list. We approve testers in waves, and this page unlocks on its own once you\'re in.')
        : closed ? onThis(t('Sign up as a tester on the Achievements page in the desktop view.'), t('Sign up as a tester on the Achievements page on your PC.')) : t('Loading…');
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
      ? `<div class="tv-list">${recent.map((r, i) => `<button type="button" class="tv-item tv-ach-un" data-f data-key="ach-r:${i}" data-tvact="page" data-id="${esc(r.game)}">${achIcon(r.icon, 56) || `<span class="tv-ach-star">${ACH_STAR}</span>`}<span class="k">${esc(r.title || tf('Achievement {n}', { n: r.id }))}<small>${esc([r.name || nameOf({ id: r.game }), r.rarity != null && AT ? AT.rarityText(r.rarity) : '', r.ranked ? t('Ranked') : t('Casual')].filter(Boolean).join(' · '))}</small></span><span class="tv-pill">${esc(tf('{n} pts', { n: fmtN(r.points || 0) }))}</span></button>`).join('')}</div>`
      : `<p class="tv-empty" data-f data-key="ach-nr">${esc(t('Your unlocks show here the moment you earn them.'))}</p>`);
    const rows = (pg.board || []).slice(0, 10);
    const me = u.username;
    const lbHtml = rows.length ? sec(t('Leaderboard'), `<div class="tv-ach-lb">${rows.map((r) => `<button type="button" class="${r.username === me ? 'you' : ''}" data-f data-key="ach-lb:${esc(r.username || '')}" data-tvact="player" data-id="${esc(r.username || '')}"><span>${esc(String(r.rank || ''))}</span><b>${esc(r.username || '')}</b><em>${esc(fmtN(r.points || 0))}</em></button>`).join('')}</div>`) : '';
    const n = pg.status && pg.status.note;
    const note = n && typeof n === 'object' && (n.title || n.text) ? `<section class="tv-ach-pin" data-f data-key="ach-note"><b>${esc(n.title || '')}</b>${String(n.text || '').split(/\n+/).filter(Boolean).map((l) => `<p>${esc(l)}</p>`).join('')}</section>` : '';
    return `${backdrop(null)}${bar()}
      ${region(`<div class="tv-ach">${pageHead(t('Achievements'), onThis(t('Your Recomp Achievements across every game. Report problems from the desktop view.'), ''))}${note}${prof}${evHtml}${doneHtml}${recHtml}${lbHtml}</div>`)}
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
    const acts2 = (c.activity || []).slice(0, 6);
    const actRow = (a, i) => {
      const line = AT.activityLine(a, nameOf({ id: a.game, name: a.label }));
      return `<button type="button" class="tv-item tv-ach-un" data-f data-key="pv-a:${i}" data-tvact="page" data-id="${esc(a.game)}"><span class="tv-ach-star">${ACH_STAR}</span><span class="k">${esc(line.big)}<small>${esc(line.small)}</small></span></button>`;
    };
    const actHtml = acts2.length ? sec(t('Recent Activity'), `<div class="tv-list">${acts2.map(actRow).join('')}</div>`) : '';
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
    const { shown, main, bonus, has, got, canHide, hideGot, need, of } = AT.partsOf(d);
    if (!shown.length) return '';
    const mine = d.mine || {};
    const { mastered, beaten } = AT.standing(d);
    const TYPE = { win: t('Win'), progression: t('Progression'), missable: t('Missable') };
    const item = (x) => {
      const on = has(x), ty = String(x.type || '').toLowerCase();
      const rare = AT.rarityOf(mine, x.id);
      return `<div class="tv-ach-row${on ? ' got' : ''}" data-f data-key="ach-a:${esc(x.id)}">${achIcon(x.icon, 56, !on) || `<span class="tv-ach-star${on ? ' on' : ''}">${ACH_STAR}</span>`}<span class="k"><b>${esc(x.title || tf('Achievement {n}', { n: x.id }))}${TYPE[ty] ? `<em class="ty ${ty}">${esc(TYPE[ty])}</em>` : ''}</b><small>${esc(x.description || '')}</small>${ty === 'missable' && !on ? `<small class="miss">${esc(t('Can be missed. Read the description before playing on.'))}</small>` : ''}${rare ? `<small class="rare">${esc(rare)}</small>` : ''}</span><span class="pts">${Number(x.points) ? esc(tf('{n} pts', { n: x.points })) : ''}</span></div>`;
    };
    const banner = mastered || beaten ? `<div class="tv-ach-banner ${mastered ? 'gold' : 'silver'}">${ACH_STAR}<b>${esc(mastered ? t('Mastered') : t('Beaten'))}</b></div>` : '';
    const hide = canHide ? `<div class="tv-list"><button type="button" class="tv-item" data-f data-key="ach-hide" data-tvact="ach-hide" role="switch" aria-checked="${hideGot}"><span class="k">${esc(t('Hide Unlocked'))}<small>${esc(t('Show only the achievements you still need.'))}</small></span><span class="switch" aria-hidden="true" aria-checked="${hideGot}"></span></button></div>` : '';
    const boards = d.list && Array.isArray(d.list.leaderboards) ? d.list.leaderboards : [];
    const web = (AT.A.web[id] || {}).leaderboards || [];
    const me = (S.account && S.account.user && S.account.user.username) || '';
    const lb = boards.map((b, i) => {
      const w = web.find((x) => String(x.id) === String(b.id)) || {}, fmt = b.format || w.format || 'score';
      const best = AT.myBest((mine.boards || []).find((x) => String(x.id) === String(b.id)), w);
      const top = AT.topOf(w).slice(0, 10);
      return `<div class="tv-ach-board" data-f data-key="ach-b:${i}"><b>${esc(b.title || w.title || t('Leaderboard'))}</b><p class="best"><span>${esc(t('Your Best'))}</span><em>${best ? esc(AT.fmtValue(best.value, fmt)) : '—'}</em></p>${top.length ? `<ol>${top.map((r, j) => `<li class="${AT.nameIn(r) === me ? 'you' : ''}"><span>${esc(String(r.rank || j + 1))}</span><b>${esc(AT.nameIn(r))}</b><em>${esc(r.display || AT.fmtValue(r.value, fmt))}</em></li>`).join('')}</ol>` : `<p class="none">${esc(t('Nobody has an entry yet.'))}</p>`}</div>`;
    });
    return `<section class="tv-block tv-ach-game"><h3>${esc(t('Achievements'))} <small>${esc(tf('{n} of {total}', { n: got, total: of }))}${d.total ? ' · ' + esc(tf('{n} of {total} points', { n: d.points, total: d.total })) : ''}</small></h3>
      ${banner}${achBar(got, of, mastered)}
      ${hide}${need.length || !main.length ? `<div class="tv-ach-rows">${need.map(item).join('')}</div>` : `<p class="tv-note">${esc(t('You have every achievement here. Turn off Hide Unlocked to see them.'))}</p>`}
      ${bonus.length ? `<h4 class="tv-lh">${esc(t('Bonus'))}</h4><p class="tv-note">${esc(t('Bonus achievements don\'t count for Beaten or Mastered.'))}</p><div class="tv-ach-rows">${bonus.map(item).join('')}</div>` : ''}
      ${lb.length ? `<h4 class="tv-lh">${esc(t('Leaderboards'))}</h4><div class="tv-ach-boards">${lb.join('')}</div>` : ''}
      ${android() ? '' : `<p class="tv-note">${esc(t('Report problems from the desktop view'))}</p>`}</section>`;
  }
  // What Catalog shows for a search: its games in order (`list`), how many recomps they are (`count`) and
  // the ended projects "Hide Ended" takes out (`gone`). A console, a tag and the rest of Sort & Filter count.
  function discoverFound(q) {
    const g = TV.genre || '', org = TV.dorigin || '', srt = TV.dsort || 'popular';
    const apps = withGames(q ? findable() : pool());
    const order = srt === 'new' ? byNew : srt === 'updated' ? byUpdated : srt === 'az' ? (x, y) => shownName(x).localeCompare(shownName(y)) : srt === 'stars' ? (x, y) => (y.stars || 0) - (x.stars || 0) : byDlConsolesFirst;
    // `ended`: the ended projects those filters would show (what "Hide ended" takes out of the list).
    const chain = (ended) => apps.filter((a) => (g === 'easy' ? easyTag(a) : g === 'mp' ? isMulti(a) : g === 'hh' ? window.greatHandheld(a) : !g || a.genre === g))
      .filter((a) => !org || onConsole(a, org))
      .filter((a) => !TV.dtag || tagsOf(a).includes(TV.dtag))
      .filter((a) => showOk(a, TV.dshow) && (!TV.dgreat || playsGreat(a)) && (!TV.ddeck || !onHandheld() || greatOnDeck(a)) && runsFits(a, runsNow()))
      .filter((a) => !q || window.sMatch(searchText(a), q))
      .filter((a) => (ended ? isEnded(a) : !TV.dended || !isEnded(a)));
    const byOrder = (l) => l.sort((x, y) => soonLast(x, y) || order(x, y));
    const each = byOrder(chain(false));
    // A search lists every version that matches (sideBySide), so each recomp is found by its own name.
    const found = q ? sideBySide(each) : oneEach(each, srt === 'new');
    // "Hide ended" doesn't lose them: they wait in a closed box under the list, greyed out.
    const gone = TV.dended ? (q ? sideBySide : (l) => oneEach(l, srt === 'new'))(byOrder(chain(true))) : [];
    // Discover's own order (no sort picked): Easy Setup recomps first, and on a handheld the games
    // handheld players say run well before those.
    const hhFirst = (l) => (S.handheld ? [...l].sort((x, y) => (window.greatHandheld(y) ? 1 : 0) - (window.greatHandheld(x) ? 1 : 0)) : l);
    const list = TV.dsort ? found : hhFirst(turnkeyFirst(found));
    // Every version counts, not every tile. When only Coming Soon games are found, those count, as on the desktop.
    return { apps, list, gone, count: recompCount(each) || list.length };
  }
  function pageDiscover() {
    wantCounts();
    const g = TV.genre || '';
    // "Easy Setup" is a chip of its own, before the genres.
    // Search, a console and the order narrow it further (Sort & Filter).
    const q = (TV.dq || '').trim(), org = TV.dorigin || '', srt = TV.dsort || 'popular';
    const { apps, list, gone, count } = discoverFound(q);
    const genres = Object.keys(GENRES).filter((x) => apps.some((a) => a.genre === x));
    const endedBox = gone.length ? `<section class="tv-ended${TV.dendedOpen ? ' open' : ''}${TV.endedAnim ? ' fresh' : ''}"><button type="button" class="tv-chip tool tv-ended-head" data-f data-key="g:@ended" data-tvact="dended" aria-expanded="${!!TV.dendedOpen}">${esc(t('Ended Projects'))}<b class="tv-chip-n">${gone.length}</b></button>${TV.dendedOpen ? `<div class="tv-ended-body">${grid(gone, 'E')}</div>` : ''}</section>` : '';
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

  // A row's wide picture, as Home's wide covers pick it: the game's Grid picture, else its background
  // cut to the same shape. With only a tall cover, that one whole, over a blurred copy of itself.
  function dlPic(a) {
    if (a.plug) {
      const made = plugMan(a.plug.plugin);
      return `<span class="tv-dlpic plug-ph">${made ? plugIcon(made, made.icon) : PUZZLE}</span>`;
    }
    const four = packFour(a, 400, 'grid');
    if (four) return `<span class="tv-dlpic">${four}</span>`;
    const wide = gridArt(a) || (a.hero ? wideArt(a) : '');
    if (wide) return `<span class="tv-dlpic"><img src="${esc(wide)}" alt=""></span>`;
    if (!a.cover) return '<span class="tv-dlpic"></span>';
    const cover = esc(media(thumbOf(a.cover, 400)));
    return `<span class="tv-dlpic tall"><img class="soft" src="${cover}" alt=""><img src="${cover}" alt=""></span>`;
  }
  function dlRow(id, key, { sub = '', end = '', cls = '', more = '' }) {
    const a = downloadOf(id);
    const words = `<span class="k"><span class="nm">${esc(a.name)}</span>${sub ? `<small>${sub}</small>` : ''}</span>`;
    return `<button type="button" class="tv-item tv-dlrow ${cls}" data-f data-key="${esc(key)}"${a.plug ? ` data-plug="${esc(id)}"` : ` data-go-game="${esc(id)}"`}${more}>${dlPic(a)}${words}${end}</button>`;
  }
  // A part of the page: its heading, how many are in it, what can be done with all of them, its rows.
  function dlPart(title, rows, end = '') {
    if (!rows.length) return '';
    return `<div class="tv-dlh"><h3>${esc(title)}</h3><span class="n">${rows.length}</span>${end}</div><div class="tv-list">${rows.join('')}</div>`;
  }
  // What's running or waiting: downloads (a paused one too), then builds, as on the desktop.
  function dlMoving() {
    const paused = Object.keys(S.paused || {}).filter((id) => !S.jobs[id]);
    const builds = buildsNow();
    const waiting = S.buildQ.filter((id) => !S.jobs[id] && !builds.includes(id));
    const downloads = Object.keys(S.jobs).concat(paused).map((id) => dlRow(id, 'd:' + id, { end: progress(id, true) }));
    // A on a build that has sent its first step opens its window too, on the game's page, like the
    // desktop's Open. Before that step it has no window, so A only opens the page.
    const building = builds.map((id) => dlRow(id, 'b:' + id, { end: buildBar(id), more: (S.setupJobs || {})[id] ? ' data-build-open="1"' : '' }));
    const queued = waiting.map((id) => dlRow(id, 'b:' + id, { sub: esc(t('Waiting to build')) }));
    return dlPart(dlTitle(builds, waiting), downloads.concat(building, queued));
  }
  // What A does for the launcher's own update: where it can't update itself, the browser downloads it.
  const selfGo = () => (S.updatesItself ? t('Update') : t('Download It'));
  // What A does on a row, as a button drawn at its end.
  const dlGo = (words) => `<span class="tv-btn main tv-fake">${glyph('a', 'tv-keyg')}<span>${esc(words)}</span></span>`;
  // The updates that are ready, each started with A right here.
  function dlUpdates() {
    const ups = readyUpdates(), lu = S.launcherUpd;
    const rows = ups.map((id) => {
      const fromTo = withNewVer('{from} → {to}', { from: S.library[id].tag || '?', to: S.updates[id] }, 'to');
      const scan = scanTag(nextFile(id, S.updates[id], { update: true }));
      return dlRow(id, 'u:' + id, { sub: fromTo, end: scan + dlGo(t('Update')), more: ` data-tvact="dl-update" data-id="${esc(id)}"` });
    });
    // The launcher's own update is counted in the Downloads badge, so it needs a row here too, or the
    // badge points at a page with nothing to press. Same words and same selfUpdate() as the desktop.
    const selfSub = S.updatesItself ? tf('You have {version}. It updates in a moment and opens again by itself.', { version: verName(S.version) }) : tf('You\'re on {version}.', { version: verName(S.version) });
    if (lu) rows.push(`<button type="button" class="tv-item tv-dlrow" data-f data-key="u:@launcher" data-tvact="selfupdate"><span class="tv-dlpic"><img class="mark" src="img/mark.svg" alt=""></span><span class="k">${esc(tf('RecompLauncher {version} is ready', { version: verName(lu.version) }))}<small>${esc(selfSub)}</small></span>${dlGo(selfGo())}</button>`);
    // Games only: the launcher's own update closes it, so that one is always pressed by itself.
    const forAll = updatesForAll().length;
    const all = forAll > 1 ? `<button type="button" class="tv-chip tool" data-f data-key="u:@all" data-tvact="dl-update-all">${svg('down', 22)}${esc(tf('Update All {n} Games', { n: forAll }))}</button>` : '';
    return dlPart(t('Updates ready'), rows, all);
  }
  // Each tried again with A. Skip This Version is in its options (X).
  function dlFailed() {
    const row = (r) => dlRow(r.id, 'r:' + r.id, { sub: esc(cleanMsg(r.msg)), end: dlGo(t('Try Again')), more: ` data-tvact="dl-again" data-id="${esc(r.id)}"` });
    return dlPart(t('Didn\'t finish'), failedDownloads().slice(0, 6).map(row));
  }
  // The history: each game's newest download.
  const pastOnes = () => latestPerGame(recentDownloads().filter((h) => h.tag)).slice(0, 6);
  const pastKey = (h) => `scan:${h.id}@${h.tag}`;
  // Each with what it did and when. Smaller, without boxes and without the store's mark, so nothing
  // in it looks like an update that's ready.
  function dlPast() {
    const rows = pastOnes().map((h) => dlRow(h.id, pastKey(h), { cls: 'past', sub: didWhat(h), end: `<span class="when">${esc(dayOf(h.when))}</span>` }));
    return rows.length ? `<section class="tv-past">${dlPart(t('Recent'), rows)}</section>` : '';
  }
  function pageDownloads() {
    if (!S.dlHist) loadDlHist();
    // Check for Updates is Y here, the desktop button's check (checkAll): this line says what it's
    // doing or found, and when the games were last looked at.
    const chk = checkAllState(), ago = checkedAgo();
    const chkWhat = chk.look ? `${checkAllIcon(chk.look, 22)}<b>${esc(chk.label)}</b>` : '';
    const chkLine = `<div class="tv-chk${chk.look ? ' is-' + chk.look : ''}">${chkWhat}${ago ? `<span>${esc(ago)}</span>` : ''}</div>`;
    const body = dlMoving() + dlUpdates() + dlFailed() + dlPast();
    // A small screen (a Steam Deck) has the height for slightly lower rows only.
    const low = (TV.h || 1080) < 1050 ? ' low' : '';
    return `${backdrop(null)}${bar()}
      ${region(`<div class="tv-dl${low}">${pageHead(t('Downloads'), t('Each download is checked against GitHub\'s checksum before it\'s installed.'))}${chkLine}
        ${body || `<p class="tv-empty">${esc(t('Nothing downloading.'))}</p>`}</div>`)}
      ${hints(dlHints(null))}`;
  }
  // What the buttons do for the row in focus: A updates one, opens another.
  function dlHints(el) {
    const does = { 'dl-update': t('Update'), 'dl-again': t('Try Again'), selfupdate: selfGo(), 'dl-update-all': t('Update All') };
    const a = (el && does[el.dataset.tvact]) || t('Open');
    const x = el && el.dataset.goGame ? [['X', t('Options')]] : [];
    // A plugin's download has no page to open.
    const opens = el && el.dataset.plug ? [] : [['A', a]];
    return [...opens, ...x, ['Y', t('Check for Updates')], ['B', t('Back')], ['LB+RB', t('Sections')]];
  }
  function dlHintBar(el) {
    const old = $(':scope > .tv-hints', stage());
    if (old) old.outerHTML = hints(dlHints(el));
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
  // Gitea server), then a note if the player wants one, as the desktop's form has.
  async function tvRequest() {
    sfx('select');
    const typed = await window.tvType({ title: t('Request a Recomp'), ask: t('Know of a recomp the launcher doesn\'t have? Paste the link to its project page, and it goes to RecompLauncher for a look.'), hint: 'https://...', max: 300, ok: t('Next'), latin: true });
    const url = (typed || '').trim();
    if (!url) return;
    const known = await window.listedFor(url);
    if (known) { toast(tf('{name} is already in the launcher. Here it is.', { name: known.name })); return go('game', known.id); }
    const note = await window.tvType({ title: t('Note'), ask: t('Anything to add? Which game it is, or why you\'d like it (optional)'), max: 500, about: url });
    if (note == null) return;
    try {
      await invoke('recomp_request', { url, note: note || null });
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
    const typed = await window.tvType({ title: t('This PC\'s Name'), hint: t('Computer name'), max: 40, start: (S.settings.ui || {}).device_name || '', ok: t('Save') });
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
    // Android: no desktop view to leave for, and none of the PC-only settings.
    const droid = S.os === 'android';
    // One that can't be used on this PC (`na`) still takes focus, so a controller can reach it and read why.
    // `note`: a line the panel on the right adds to what the switch does (setPanel). In the list it could
    // end up under the bottom edge, where nothing takes the focus to bring it into view.
    const sw = (k, label, sub, on = !!S.settings[k], note = '', na = false) => `<button type="button" class="tv-item${na ? ' na' : ''}" data-f data-key="s:${k}"${na ? ' aria-disabled="true"' : ` data-toggle="${k}"`} data-sw="${on ? 1 : 0}"${note ? ` data-note="${esc(note)}"` : ''}><span class="k">${esc(label)}<small>${esc(sub)}</small></span><span class="switch" aria-checked="${on}"></span></button>`;
    const head = (n) => `<h3 class="tv-lh">${esc(n)}</h3>`;
    return `${backdrop(null)}${bar()}
      ${region(`${pageHead(t('Settings'), droid ? '' : t('Folders, updates and the rest are in the desktop view.'))}
        <div class="tv-setwrap"><div class="tv-list tv-setlist">
          ${head(t('Account'))}
          ${S.account && S.account.signedIn
            ? `<button type="button" class="tv-item" data-f data-key="s:account" data-tvact="account" data-val="${esc(S.account.user.username)}"><span class="k">${esc(tf('Signed in as {name}', { name: S.account.user.username }))}<small>${esc(t('Cloud saves keep each game\'s saves on your account'))}</small></span><span class="tv-pill on">${esc(t('Account'))}</span></button>`
            : `<button type="button" class="tv-item" data-f data-key="s:account" data-tvact="account"><span class="k">${esc(t('Sign in'))}<small>${esc(t('Back your saves up to a RecompStore account, and play on with them on any PC'))}</small></span><span class="tv-pill on">${esc(t('Sign in'))}</span></button>`}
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
          ${sw('sounds', t('Sounds'), S.noSound ? t('Sounds can\'t play: GStreamer\'s base or good plugins are missing.') : t('The start-up sound and a soft click as you move around'), !S.noSound && S.settings.sounds !== false, '', S.noSound)}
          ${sw('pad_stick', t('Move with the left stick'), t('Turn it off if your stick drifts. The d-pad still works.'), S.settings.pad_stick !== false)}
          ${droid ? '' : sw('pad_desktop', t('Controller as a Mouse'), t('On: the desktop view ignores your controller\'s buttons, so a mouse mapping doesn\'t press things twice. Big Picture mode always uses the controller.'), S.settings.pad_desktop === false)}
          ${droid ? '' : `${head(t('Starting up'))}
          ${sw('start_in_tv', t('Start in Big Picture mode'), t('Open full screen, ready for a controller'))}
          ${S.canStartAtLogin ? sw('start_at_login', t('Start with your PC'), startAtLoginNote()) : ''}
          ${head(t('When you close the window'))}
          ${sw('close_to_tray', t('Close to tray'), t('Keep RecompLauncher running when you close the window. Turn off to exit on close. Quit still closes it, and asks first while a download or setup is running.'))}`}
          ${head(t('Games and updates'))}
          ${sw('notify', t('Notifications'), t('RecompLauncher updates, developers you follow, games you saved'))}
          ${S.settings.notify ? sw('notify_owned', t('New Recomps for Your Games'), t('When a new recomp comes out for a game you own')) : ''}
          ${sw('auto_update_all', t('Update All Games Automatically'), t('Every installed game takes a new release as soon as the launcher finds one'), undefined, droid ? '' : buildsAloneNote(true))}
          ${droid ? '' : sw('rebuild_after_update_all', t('Build All Games Again After Updates'), t('When a new release has to be built again before it plays, it builds in the background right after the update downloads.'), undefined, buildsAloneNote())}
          ${sw('mods_auto_all', t('Update Every Game\'s Mods Automatically'), t('New mod versions install on their own while the game is closed. A game\'s Mods tab can keep its mods waiting.'))}
          ${sw('backup_before_update', t('Back up saves before updates'), t('The newest five copies of each game\'s saves'))}
          ${sw('auto_install', t('Auto-Install'), t('Open a game\'s Easy Setup as soon as it finishes downloading'), S.settings.auto_install !== false)}
          ${sw('hide_ai', t('Hide AI-assisted recomps'), t('They won\'t show in the Catalog'))}
          ${droid ? '' : sw('discord', t('Discord status'), t('Show the game you\'re playing on your Discord profile'), S.settings.discord !== false)}
          ${(() => { const on = window.reviewAskOn ? window.reviewAskOn() : true; return `<button type="button" class="tv-item" data-f data-key="s:reviewask" data-tvact="reviewask"><span class="k">${esc(t('Ask After Playing'))}<small>${esc(t('After you play a game for a while, the launcher asks how it ran. Never again for a game you\'ve reviewed.'))}</small></span><span class="switch" aria-checked="${on}"></span></button>`; })()}
          ${S.steam ? sw('steam_sync', t('Keep Steam in Sync'), t('Installed games go in your Steam library, in a RecompLauncher collection, and leave it when you uninstall them')) : ''}
          ${S.steam && S.settings.steam_sync ? `<button type="button" class="tv-item" data-f data-key="s:steamsync" data-tvact="steamsync"><span class="k">${esc(t('Sync Now'))}<small>${esc(t('Steam takes changes while it\'s closed. This restarts it to put them in now.'))}</small></span><span class="tv-pill on">${esc(t('Sync Now'))}</span></button>` : ''}
          ${S.steam ? `<button type="button" class="tv-item" data-f data-key="s:steamremove" data-tvact="steamremove"><span class="k">${esc(t('Remove from Steam'))}<small>${esc(S.settings.steam_sync ? t('Takes out the games RecompLauncher put in Steam. Keep Steam in Sync turns off too.') : t('Takes out the games RecompLauncher put in Steam. Games you added yourself stay.'))}</small></span><span class="tv-pill">${esc(t('Remove All'))}</span></button>` : ''}
          <button type="button" class="tv-item" data-f data-key="s:storage" data-tvact="storage"><span class="k">${esc(t('Storage'))}<small>${esc(t('How much room each game takes, and uninstalling'))}</small></span>${svg('chevR', 30)}</button>
          <button type="button" class="tv-item" data-f data-key="s:saves" data-tvact="saves"><span class="k">${esc(t('Saves'))}<small>${esc(t('Every game\'s save copies, to restore an older one'))}</small></span>${svg('chevR', 30)}</button>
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
          ${head(t('Help and Privacy'))}
          ${sw('share_usage', t('Share usage and diagnostics'), usageText(), shares('share_usage'))}
          ${sw('share_stats', t('Share anonymous usage stats'), statsText(), shares('share_stats'))}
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
    const droid = S.os === 'android';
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
    // A game the player added has no folder of its own: it's a file of theirs.
    const list = installed().filter((x) => !x.g.playerFile).map((x) => ({ a: x.a, g: x.g, size: z ? roomOf(x.g.id, z.sizes[x.g.id]) || null : null })).sort((p, q) => (q.size || 0) - (p.size || 0) || p.a.name.localeCompare(q.a.name));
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
    const withSaves = games.filter((x) => x.copies || bigSave(x)).sort((p, q) => ((q.newest || {}).when || 0) - ((p.newest || {}).when || 0));
    const none = games.length - withSaves.length;
    const items = withSaves.map((x) => { const a = x.a || { id: x.id, name: x.g.name }; return savesGameItem(a, `${esc(x.newest ? tf('Last saved {when}', { when: ago(x.newest.when) }) : t('No backups yet.'))}${x.cloudOn === true || bigSave(x) ? ' · ' + esc(savePlace(x).label) : ''}`, `<span class="tv-stor-r"><b>${esc(tn(x.copies, '1 copy', '{n} copies'))}</b><small>${esc(fmtB(x.size))}</small></span>`); }).join('');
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
    const step = next ? INCOMING_STEP : saveNextStep(st, phase, running, picked, pluginNoReports(id));
    const act = step && !sv.busy && TV_STEP[step.act];
    // Reporting stays in the desktop view, and the account page needs a browser: said instead.
    const desk = !step ? '' : step.act === 'report' ? onThis(` ${t('Report problems from the desktop view')}.`, '') : step.act === 'url' ? ` ${t('Free up space on your account page at recomplauncher.com.')}` : '';
    const tvact = act ? ` data-tvact="${act}" data-id="${esc(id)}"` : '';
    const pill = act ? `<span class="tv-pill on">${esc(t(step.label))}</span>` : '';
    const note = b.note ? ` <i>· ${esc(b.note)}</i>` : '';
    return `<button type="button" class="tv-item tv-svs sb-${b.tone}" data-f data-key="gs:status"${tvact} role="status">${window.saveBadgeIcon(b.mark, 34)}<span class="k"><b>${esc(b.label)}${note}</b><small>${esc(statusCardText(st, b, picked) + desk)}</small></span>${pill}</button>`;
  }
  // Nobody has said where it saves: red, as on the desktop, and A picks the folder.
  function savesUnknownItem(id, says) {
    return `<button type="button" class="tv-item tv-svs sb-bad" data-f data-key="gs:pick" data-tvact="gs-place" data-id="${esc(id)}">${window.saveBadgeIcon('alert', 34)}<span class="k"><b>${esc(t(says.head))}</b><small>${esc(t(says.help))}</small></span><span class="tv-pill on">${esc(t(SAVES_PICK))}</span></button>`;
  }
  // A game in a list that opens its saves: its cover and name, the line under it, and what's at the end.
  function savesGameItem(a, small = '', end = '') {
    const cover = a.cover ? `<img src="${esc(media(thumbOf(a.cover, 400)))}" alt="">` : '<span class="ph"></span>';
    return `<button type="button" class="tv-item tv-stor" data-f data-key="sv:${esc(a.id)}" data-tvact="gsaves" data-id="${esc(a.id)}">${cover}<span class="k">${esc(a.name)}${small ? `<small>${small}</small>` : ''}</span>${end}</button>`;
  }
  // Every game of the pack keeps its own saves: the games lead, and A opens one's.
  function savesEachGame(a, says) {
    return `<p class="tv-note">${esc(t(says.help))}</p>${packGameApps(a).map((c) => savesGameItem(c, '', svg('chevR', 30))).join('')}`;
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
  // A save folder. A opens it, or, when the player can do more with it (spotActs), lists that.
  function savesSpotItem(id, p, i, sv) {
    const from = esc(t(spotFrom(p, sv)));
    const said = spotSet(p) ? `<span class="tv-svp-set${p.from === 'catalog' ? ' ours' : ''}">${SET_ICON}${from}</span>` : from;
    const can = spotActs(p, sv);
    const act = can.change || can.remove ? 'gs-spot' : 'gs-open';
    return `<button type="button" class="tv-item" data-f data-key="gs:spot:${i}" data-tvact="${act}" data-id="${esc(id)}" data-spot="${i}">${svg('folder')}<span class="k tv-path">${esc(p.path)}<small>${said}${p.exists ? '' : ' · ' + esc(t('Not there yet'))}</small></span></button>`;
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
    let unknown = false, says = null;
    if (sv && sv.error) body = `<p class="tv-empty">${esc(t(sv.error))}</p>`;
    else if (sv) {
      // Nobody has said where it saves: picking the folder is the one thing to do (first, so it has the
      // focus), and backing up or syncing waits for it, as on the desktop.
      unknown = window.savesUnknown(sv);
      says = unknown ? unknownSays(id, sv) : null;
      const each = !!says && !!says.each;
      const kept = !each || savesKept(sv);
      const on = sv.cloudOn === true;
      const shareTitle = saveShareTitle(id);
      const rows = saveHistory(sv);
      const shown = historyShown(id, rows);
      const more = rows.length - shown.length;
      const toggle = historyToggle(id, rows, more);
      const empty = unknown || bigSave(sv) ? t('No backups yet.') : g.last_played ? t('No saves found yet. If it saves somewhere unusual, its developer can say where in recomplauncher.json.') : t('Play it once and its saves are copied here after.');
      body = `<div class="tv-list">
        ${each ? savesEachGame(a, says) : unknown ? savesUnknownItem(id, says) : savesStatusItem(id, sv)}
        ${unknown || (sv.signedIn && on) ? '' : `<button type="button" class="tv-item" data-f data-key="gs:now" data-tvact="gs-backup" data-id="${esc(id)}"${S.running.has(id) ? ' disabled' : ''}>${svg('upload')}<span class="k">${esc(t('Back up now'))}<small>${esc(t('A copy of its saves as they are right now'))}</small></span></button>`}
        ${kept ? `<h3 class="tv-lh">${esc(t('Save History'))}</h3>` : ''}
        ${on && sv.offline ? `<p class="tv-note">${esc(onThis(t('The cloud can\'t be reached right now, so only the copies on this PC are listed.'), t('The cloud can\'t be reached right now, so only the copies on this device are listed.')))}</p>` : ''}
        ${rows.length ? shown.map((r) => savesHistoryItem(id, r, sv)).join('') : kept ? `<p class="tv-note">${esc(empty)}</p>` : ''}
        ${toggle ? `<button type="button" class="tv-item" data-f data-key="gs:more" data-tvact="${toggle.more ? 'gs-more' : 'gs-less'}" data-id="${esc(id)}">${svg('history')}<span class="k">${esc(toggle.label)}</span></button>` : ''}
        ${shareTitle ? `<h3 class="tv-lh">${esc(t('Settings'))}</h3>` : ''}
        ${shareTitle ? `<button type="button" class="tv-item" data-f data-key="gs:share" data-tvact="gs-share" data-id="${esc(id)}" role="switch" aria-checked="${saveShareOn(shareTitle)}"><span class="k">${esc(t(SHARE_SAVES))}<small>${esc(t(SHARE_SAVES_HELP))}</small></span><span class="switch" aria-hidden="true" aria-checked="${saveShareOn(shareTitle)}"></span></button>` : ''}
        ${unknown ? '' : `<h3 class="tv-lh">${esc(t('Where it saves'))}</h3>`}
        ${(sv.spots || []).map((p, i) => savesSpotItem(id, p, i, sv)).join('')}
        ${overrideOn(sv) ? savesNamedItem(id, sv.override) : ''}
      </div>`;
    }
    return `${backdrop(a, 'game')}${gameBar()}
      ${region(`${pageHead(tf('Saves for {game}', { game: a.name }), unknown ? t(says.head) : t('After every session the launcher keeps a copy. Restore an older one with A.'))}${body}`)}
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
  // the lines and checks for this player's system only. Nothing for a game that gives nothing for it.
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

  // A button of the note pressed: the note may be gone after, so the main button has the focus then.
  // A listing that moved goes on on the new one's page.
  async function noticeActTV(id, what, to) {
    sfx('select');
    await noticeGo(id, what, to);
    if (TV.view !== 'game' || TV.arg !== id) return;
    if (what === 'move-listing' && S.library[to]) TV.arg = to;
    if (!TV.sheet) TV.focusKey = 'g-main';
    draw(true);
  }
  // The note by Play (gameNotice in app.js).
  function gameNoteTV(a) {
    const n = gameNotice(a);
    if (!n) return '';
    const btns = n.acts.map(([what, to, label]) => `<button type="button" class="tv-btn" data-f data-key="g-n:${what}" data-tvact="notice" data-id="${esc(a.id)}" data-what="${what}" data-to="${esc(to)}"><span>${esc(label)}</span></button>`).join('');
    const title = n.title ? `<b>${esc(n.title)}</b>` : '';
    return `<div class="tv-stnote ${n.kind}" role="note">${title}<span dir="auto">${esc(n.text)}</span>${btns ? `<div class="tv-acts">${btns}</div>` : ''}</div>`;
  }
  function pageGame(id) {
    wantCounts();
    const a = pageApp(id);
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
    const who = devName(a);
    const face = devPic(a);
    const pic = face ? `<img class="tv-dev-pic" src="${esc(face)}" alt="">` : '';
    const vchip = dv && dv.verified ? `<em class="tv-vchip">${TICK(20)}${esc(t('Verified developer'))}</em>` : '';
    const setUpTag = S.library[id] && setUpByYou(id) ? t('Set Up by You') : easyTag(a) ? t('Easy Setup') : '';
    const easy = setUpTag ? `<span class="tv-easy">${esc(setUpTag)}</span>` : '';
    const based = basedGame(a) ? `${DISC_S.replace(/14/g, '24')}<span>${htmlIn(t('Based on {game}'), { game: basedGame(a) })}</span>` : '';
    // The tag sits behind what it's based on, else behind who made it: never on a line of its own.
    const byLine = who || (easy && !based) ? `<p class="tv-based tv-by">${pic}${who ? `<span>${htmlIn(t('By {who}'), { who: `<b>${esc(who)}</b>` })}</span>` : ''}${vchip}${based ? '' : easy}</p>` : '';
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
    // Where it stands beside its version. A game the store took off has no newer one to compare with.
    const upState = !g || a.off_store ? '' : g.pinned ? t('picked by you') : updateOf(id) ? tf('{v} is out', { v: updateOf(id) }) : heldOf(id) ? t('updates paused') : t('up to date');
    const rows = [
      ...checks.map((r) => [r.k, okMark(r.v)]),
      ...(g && g.tag === 'own' ? [] : [[esc(t('Version')), esc(g ? [g.tag || t('Not known'), upState].filter(Boolean).join(' · ') : storeVersion(a) ? window.verText(storeVersion(a)) : '—')]]),
      ...(fileScan ? [[esc(t('Safety')), fileScan]] : []),
      // An installed game shows the recomp's own numbers too, like one that isn't installed yet.
      ...(g && !g.local ? [[t('Latest release'), date(a.released)], [t('Size'), a.size]].filter(([, v]) => v).map(([k, v]) => [esc(k), esc(v)]) : []),
      ...(g || play?.last_played ? playtimeRows(a, play).map(([label, value]) => [esc(label), esc(value)]) : [[esc(t('Downloads')), esc(a.downloads ? fmtN(a.downloads) : '—')]]),
      ...(modsOk && g ? [[esc(t('Mods')), esc(tf('{n} installed', { n: (S.mods[id].installed || []).length }))]] : []),
    ];
    const bad = readyTodo(checks);
    const toDo = bad ? ` <small>${esc(tn(bad, '1 thing to do', '{n} things to do'))}</small>` : '';
    // Where its saves stand (account.js), above the buttons as on the desktop: a line, not a button.
    const sb = g && window.saveBadgeFor ? window.saveBadgeFor(id) : null;
    const sbNote = sb && sb.note ? `<small>${esc(sb.note)}</small>` : '';
    const sbLine = sb ? `<p class="tv-sbadge sb-${sb.tone}" role="status" aria-label="${esc(t('Cloud saves'))}">${window.saveBadgeIcon(sb.mark, 26)}<b>${esc(sb.label)}</b>${sbNote}</p>` : '';
    const acts = [
      mainButton(a, 'g-main', true),
      sideButtons(a),
      window.followLink(a) ? btn('g-xfollow', 'xfollow', esc(window.followLabel(window.followLink(a))), { id, icon: 'page' }) : '',
      devOf(a) ? btn('g-follow', 'follow', esc(follows().includes(devOf(a).slug) ? t('Following') : t('Follow')), { id, icon: follows().includes(devOf(a).slug) ? 'check' : 'user' }) : '',
      verGroup(a) ? btn('g-vers', 'versions', esc(tn(verGroup(a).list.length, '1 version', '{n} versions')), { id, icon: 'layers' }) : '',
      g ? btn('g-shots', 'shots', esc(t('Screenshots')), { id, icon: 'shot' }) : '',
      g && (hasSettings(id) || looksHere()) ? btn('g-set', 'gsettings', esc(settingsWord(id)), { id, icon: 'gear' }) : '',
      g && modsOk ? btn('g-mods', 'mods', esc(t('Mods')), { id, icon: 'puzzle' }) : '',
      // Setup Options is in the X sheet: while its project has a new option, Options says so.
      btn('g-more', 'more', esc(t('Options')) + (g && canSetUpAgain(id) && newPrepOpts(su).length ? `<b class="tv-new">${esc(t('New option'))}</b>` : ''), { id, g: 'x' }),
    ].filter(Boolean).join('');
    const ab = a.about && (a.about.summary || aboutFacts(a.about).length) ? a.about : null;
    const score = ab && ab.rating !== null && ab.rating !== undefined && ab.rating !== '' && Number.isFinite(Number(ab.rating)) ? Math.round(Number(ab.rating)) : null;
    const about = ab ? `<section class="tv-block"><h3>${esc(t('About the game'))}${score !== null ? ` <small class="tv-score"><b>${score}</b>${esc(t('Critic and player score'))}</small>` : ''}</h3><div class="tv-panel tv-igdb" data-f data-key="g-about">${ab.summary ? `<p class="tv-about" dir="auto">${esc(String(ab.summary).split(/\n\s*\n/)[0])}</p>` : ''}${aboutFacts(ab).length ? `<dl>${aboutFacts(ab).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}${aboutSource(ab) ? `<p class="tv-src">${esc(aboutSource(ab).label)}</p>` : ''}</div></section>`
      : info ? `<section class="tv-block"><h3>${esc(tf('About {title}', { title: info.title }))}</h3><p class="tv-about">${esc(info.text.split('\n\n')[0])}</p><p class="tv-src">${esc(t('From Wikipedia'))}</p></section>`
      : a.blurb && g ? `<section class="tv-block"><h3>${esc(t('About it'))}</h3><p class="tv-about">${esc(a.blurb)}</p></section>` : '';
    // What the plugin that brings this program says about it, below its games as on the desktop.
    const said = window.programAbout ? window.programAbout(id) : [];
    const programParts = said.map((part, i) => `<section class="tv-block">${part.title ? `<h3>${esc(part.title)}</h3>` : ''}<div class="tv-panel" data-f data-key="g-prog:${i}">${part.text.map((p) => `<p class="tv-about" dir="auto">${esc(p)}</p>`).join('')}</div></section>`).join('');
    // Not installed yet: what the recomp is and who makes it come first; what it needs comes after.
    const devText = a.blurb || notesLine(a.description);
    const facts = storeFacts(a, fileScan);
    const checkBlock = !g && checks.length ? `<section class="tv-block"><h3>${esc(t('Before you install'))}${toDo}</h3><div class="tv-panel tv-checks" data-f data-key="g-checks"><dl>${checks.map((r) => `<div><dt>${esc(r.k)}<small>${esc(r.d || '')}</small></dt><dd>${okMark(r.v)}</dd></div>`).join('')}</dl></div></section>` : '';
    const aside = g
      ? `<aside class="tv-panel" aria-label="${esc(t('Details'))}"><h2>${esc(bad ? t('Before you play') : t('Ready to play'))}${toDo}</h2>${a.blurb && (ab || info) ? `<p class="tv-devtext tv-blurb">${esc(a.blurb)}</p>` : ''}<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${tvRuns(a)}</aside>`
      : `<aside class="tv-panel" aria-label="${esc(t('Details'))}"><h2>${esc(t('About this recomp'))}</h2>${devText ? `<p class="tv-devtext">${esc(devText)}</p>` : ''}${tvRuns(a)}<dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></aside>`;
    const shotRow = shots && shots.length ? `<section class="tv-block"><h3>${esc(t('Screenshots'))} <small>${esc(tf('{n} taken', { n: shots.length }))}</small></h3><div class="tv-shots">${shots.slice(0, 4).map((f, i) => `<button type="button" data-f data-key="shot:${i}" data-tvact="shots" data-id="${esc(id)}"><img src="${esc(fileSrc(f))}" alt="${esc(t('Screenshot'))}"></button>`).join('')}</div></section>` : '';
    return `${backdrop(a, 'game')}${gameBar()}
      ${region(`<div class="tv-game">
        <div class="tv-g-main">
          <div class="tv-g-chips">${chips}${g && g.added_by ? plugMark(g, 'tv-st') : ''}${deckChip}${stChip}</div>
          ${titleOf(a)}
          ${tvPartOf(a)}
          ${based ? `<p class="tv-based">${based}${easy}</p>` : ''}
          ${byLine}
          ${play?.last_played ? `<p class="tv-meta">${esc(tf('{time} played · last played {when}', { time: playedFor(play), when: ago(play.last_played) }))}</p>` : ''}
          ${sbLine}
          <div class="tv-acts">${acts}</div>
          ${a.soon && !a.custom ? `<p class="tv-soon-note" dir="auto">${esc(soonNoteText(a))}</p>` : ''}
          ${gameNoteTV(a) || stNote}
          ${tagsOf(a).length ? `<div class="tv-acts tv-tags" aria-label="${esc(t('Tags'))}">${tagsOf(a).map((tg) => `<button type="button" class="tv-tag" data-f data-key="tag:${esc(tg)}" data-tvact="tag" data-tag="${esc(tg)}">${window.FeatIcons ? window.FeatIcons.svg(window.FeatIcons.feat(tg), 19) : ''}<span>${esc(tagWord(tg, a))}</span></button>`).join('')}</div>` : ''}
          ${ownAbout(a.id) ? `<section class="tv-block"><h3>${esc(t('Your Description'))}</h3><div class="tv-panel" data-f data-key="g-own"><p class="tv-about" dir="auto">${esc(ownAbout(a.id))}</p></div></section>` : ''}${about}${tvSysReq(a)}${checkBlock}${shotRow}${achGameTV(id)}
        </div>
        ${aside}
      </div>${(() => { const inc = a.parent ? [] : gamesOf(a.id, a).map((x) => byId(a.id + '--' + x.id)).filter(Boolean); return inc.length ? row('inc', tn(inc.length, 'Includes 1 Game', 'Includes {n} Games'), inc.map((x) => poster(x, 'inc:' + x.id)).join('')) : ''; })()}${programParts}${(() => { const like = moreLike(a); return like.length ? row('like', t('More like this'), like.map((x) => poster(x, 'm:' + x.id)).join('')) : ''; })()}`, 'game')}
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
    // What the first rows are, by the order the desktop's Mods tab can put a store's list in.
    const orders = { popular: t('Most popular'), new: t('Newest'), liked: t('Most liked') };
    let list = '', head, top = orders.popular;
    // The store's first rows, without the installed ones. None left, or a store with none, says so.
    const none = (q) => `<p class="tv-empty">${esc(q ? t('Nothing matches.') : t('No other mods in this list.'))}</p>`;
    const firstOf = (rows, item, q) => rows.slice(0, 30).map(item).join('') || none(q);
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
      list = st.error ? `<p class="tv-empty">${esc(t(st.error))}</p>${retryItem('all-retry')}` : !st.rows || st.loading ? `<p class="tv-empty">${esc(t('Loading the mods…'))}</p>` : firstOf(st.rows.filter((r) => !mine(r)), item);
      top = orders[st.sort];
      head = t('From GameBanana and Thunderstore');
    } else if (src === 'ts') {
      if (!S.modList[id]) loadModList(id);
      const ml = S.modList[id] || { loading: true, list: [] };
      const item = (p) => tsItem(p, '');
      list = ml.loading ? `<p class="tv-empty">${esc(t('Loading the mods…'))}</p>` : ml.error ? `<p class="tv-empty">${esc(t(ml.error))}</p>${retryItem('ts-retry')}` : firstOf((ml.list || []).filter((p) => !have.has(p.full)), item);
      head = t('From Thunderstore. Turn them on and off in the game\'s own Mods menu.');
    } else if (!src) {
      const why = m === null ? t('This game doesn\'t take mods from the launcher.') : ready ? t('No mods yet.') : t('Loading the mods…');
      list = mine.length ? '' : `<p class="tv-empty">${esc(why)}</p>`;
      head = '';
    } else {
      const g = gbState(id);
      if (ready && !g.mods.length && !g.loading && !g.error && !g.tried) { g.tried = true; gbLoad(id); }
      const item = (x) => gbItem(x, '');
      list = g.error ? `<p class="tv-empty">${esc(t(g.error))}</p>${retryItem('gb-retry')}` : g.loading && !g.mods.length ? `<p class="tv-empty">${esc(t('Loading the mods…'))}</p>` : firstOf(g.mods.filter((x) => !have.has('gb:' + x.id)), item, g.q);
      // The desktop's search and order stay while the launcher is open.
      top = g.q ? tf('Results for “{q}”', { q: g.q }) : orders[g.sort];
      head = t('From GameBanana. Mods are turned on when they install.');
    }
    return `${backdrop(a, 'dim')}${gameBar()}
      ${region(`${pageHead(tf('{name}: mods', { name: a.name }), head)}
        ${mine.length || hand.length ? `<h3 class="tv-subh">${esc(t('Installed'))}</h3><div class="tv-list">${mine.concat(hand).join('')}${unchecked}</div>` : ''}
        ${src && !noPlugin ? `<h3 class="tv-subh">${esc(top)}</h3>` : ''}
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
  // A row's name, with the dot of a change that isn't saved behind it.
  const settingName = (label, dot) => (dot ? `<span>${esc(label)}${dot}</span>` : esc(label));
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
        const acts = o.bindings.actions.map((a, ai) => { const d = dupes(a); return `<button type="button" class="tv-item${o.applies ? '' : ' off'}" data-f data-key="gb:${esc(o.id)}:${ai}" data-tvact="bind" data-k="${esc(o.id)}" data-a="${ai}" data-id="${esc(id)}"${o.applies ? '' : ' disabled'}><span class="k">${settingName(a.label, changeDot(id, `${o.id}|${a.key}`))}${d.length ? `<small>${esc(tf('Also used by {action}', { action: d.join(', ') }))}</small>` : ''}</span><span class="tv-pill">${esc(a.keys.join(' · ') || t('None'))}</span></button>`; });
        const reset = `<button type="button" class="tv-item${o.bindings.changed && o.applies ? '' : ' off'}" data-f data-key="gb:${esc(o.id)}:@reset" data-tvact="bindreset" data-k="${esc(o.id)}" data-id="${esc(id)}"${o.bindings.changed && o.applies ? '' : ' disabled'}><span class="k">${esc(t('Reset to Default'))}<small>${esc(o.label)}</small></span></button>`;
        return head + (o.label && o.label !== g ? `<div class="tv-subh">${esc(o.label)}</div>` : '') + acts.join('') + reset;
      }
      return `${head}<button type="button" class="tv-item${o.applies ? '' : ' off'}" data-f data-key="gs:${esc(o.id)}" data-gset="${esc(o.id)}"${o.slider ? ' data-slide="1"' : ''} data-id="${esc(id)}"${o.applies ? '' : ' disabled'}><span class="k">${settingName(o.label, changeDot(id, o.id))}<small>${esc(o.help)}</small></span><span class="tv-cycle">${svg('chevL', 22)}<b>${esc(optionValue(o))}</b>${svg('chevR', 22)}</span></button>`;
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
  // A slider, one step up or down.
  function stepSlider(el, o, step) {
    const b = el.querySelector('.tv-cycle b');
    const show = (text) => { if (b) b.textContent = text; setPanel(el); };
    slideSet(el.dataset.id, o, slideStep(o.slider, step > 0), show);
    if (b) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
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
    // Why there's no shader to pick, in the desktop's words.
    const noShader = win && window.Looks && Looks.failed() ? [t('Shaders didn\'t load'), t('Restart the launcher to try again.')]
      : li && li.why && !li.ok ? [t('Shaders aren\'t available for this game'), t(li.why)] : null;
    const lookRows = li && li.ok && LD ? [
      `<button type="button" class="tv-item" data-f data-key="gs:__look" data-gset="__look" data-id="${esc(id)}"><span class="k">${settingName(t('Shader'), changeDot(id, '@look'))}<small>${esc(S.os === 'linux' ? t('Drawn over the game by vkBasalt.') : t('Drawn over the game by ReShade.'))}</small></span><span class="tv-cycle">${svg('chevL', 22)}<b>${esc(look ? t(look.name) : t('Original'))}</b>${svg('chevR', 22)}</span></button>`,
      `<button type="button" class="tv-item${look ? '' : ' off'}" data-f data-key="gs:__amount" data-gset="__amount" data-id="${esc(id)}"${look ? '' : ' disabled'}><span class="k">${settingName(t('Amount'), changeDot(id, '@amount'))}<small>${esc(t('How strong the shader is.'))}</small></span><span class="tv-cycle">${svg('chevL', 22)}<b>${esc(tf('{pct}%', { pct: li.amount }))}</b>${svg('chevR', 22)}</span></button>`,
    ] : noShader ? [`<div class="tv-item tv-static" data-f data-key="gs:__look"><span class="k">${esc(noShader[0])}<small>${esc(noShader[1])}</small></span></div>`] : [];
    const items = waiting ? `<p class="tv-empty">${esc(t('Loading…'))}</p>` : [
      prof && prof.needs ? (() => {
        // Built from a copy that's gone since: it plays without it, as on the desktop.
        const gone = copyNotNeeded(id), have = prof.copy || gone || (prof.program && prof.status.ready);
        const sub = prof.copy ? baseName(prof.copy) : gone ? copyGoneText(id) : prof.program ? t('Choose the files it needs') : prof.needs;
        return `<button type="button" class="tv-item" data-f data-key="gs:copy" data-tvact="setup" data-id="${esc(id)}"><span class="k">${esc(prof.program ? t('Files') : t('Your copy of the game'))}<small>${esc(sub)}</small></span><span class="tv-pill${have ? ' on' : ''}">${esc(have ? t('Change') : t('Insert it'))}</span></button>`;
      })() : '',
      ...lookRows,
      ...tvSettingRows(id, prof),
      ...(prof ? prof.actions : []).map((x) => `<button type="button" class="tv-item" data-f data-key="ga:${esc(x.id)}" data-tvact="gaction" data-k="${esc(x.id)}" data-id="${esc(id)}"><span class="k">${esc(x.label)}<small>${esc(x.help)}</small></span><span class="tv-pill on">${esc(x.kind === 'clear' ? t('Clear') : t('Open'))}</span></button>`),
    ].join('') || `<p class="tv-empty">${esc(t('Nothing to set for this game.'))}</p>`;
    const savedIn = () => (isProgram(id) ? t('Saved in its own settings') : t('Saved in the game\'s own settings, so they\'re the same in its own launcher.'));
    const sub = prof && prof.settings.length ? savedIn() : noShader ? '' : S.os === 'linux' ? t('Shaders are drawn over the game. Press Home while you play to turn one off and on.') : t('Shaders are drawn over the game. Press Home while you play to fine-tune one.');
    return `${backdrop(a, 'dim')}${gameBar()}
      ${region(`${pageHead(tf('{name}: settings', { name: a.name }), sub)}<div class="tv-setwrap"><div class="tv-list">${items}</div><aside class="tv-setpanel" id="tv-setpanel" aria-live="polite"></aside></div>`, 'top')}
      ${hints([['A', t('Change')], ['B', t('Back')]])}`;
  }
  // Look and Amount: left and right go through the looks, or change the amount by 10.
  function cycleLook(el, step) {
    const id = el.dataset.id, li = S.looks[id], LD = Looks.defs();
    if (!li || !LD || el.disabled) return;
    sfx('move');
    let look = li.look || '', amount = li.amount;
    const forLook = el.dataset.gset === '__look';
    if (forLook) {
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
    return changeSetting(id, forLook ? { kind: 'look', look } : { kind: 'amount', amount });
  }
  function cycleSetting(el, step) {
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
    return changeSetting(id, { kind: 'choice', setting: k, choice: i });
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
    // The item marked focus starts focused, else the first.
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
    // Still downloading for a plugin: there's no game to do anything with yet.
    if (isComing(id)) return;
    sfx('open');
    const builds = loadBuilds(id);
    const soon = new Promise((done) => setTimeout(done, 400));
    // Opened from Home, the game's setup may not be read yet: it says whether its releases build.
    const setup = S.easy.has(id) && S.library[id] && S.setup[id] === undefined ? loadSetup(id) : null;
    const at = [TV.view, TV.arg].join('@');
    // Back pressed in the meantime: no sheet over another page.
    const here = () => TV.on && !TV.sheet && [TV.view, TV.arg].join('@') === at;
    return Promise.all([loadStartWith(id), Promise.race([builds, soon]), Promise.race([setup, soon])]).then(() => {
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
  // Build Again After Updates in a game's Options: the same switch, for the same games, as its
  // Manage tab on the desktop. Like the automatic updates one, it's named after what pressing it does.
  function buildAgainItem(id) {
    if (!S.easy.has(id) || !(S.setup[id] || {}).rebuilds) return [];
    const on = buildsAfterUpdate(id);
    const label = on ? t('Turn Off Building After Updates') : t('Build Again After Updates');
    const sub = on ? t('Builds when you press Play') : t('Builds in the background after an update');
    const run = async () => { await toggleRebuildAfterUpdate(id); draw(true); };
    return [{ label, sub, icon: 'refresh', run }];
  }
  // Rows with a line above the first, whichever of them that is here.
  const ownGroup = (rows) => rows.map((row, i) => (i ? row : { ...row, gap: true }));
  // An Android game is an app of its own, without a folder the launcher could open.
  function folderItem(id) {
    if (android()) return [];
    return [{ label: t('Open its folder'), sub: S.library[id].path, icon: 'folder', run: () => invoke('open_folder', { id }).catch(fail) }];
  }
  function gameSheetParts(id) {
    const a = libAppOf(id), g = S.library[id];
    const onPage = GAMEVIEWS.includes(TV.view) && TV.arg === id;
    const pinned = pins().includes(id);
    // Play is the big button on the page and on the tile, so the sheet doesn't repeat it. Setup
    // Options goes first instead (as in the desktop's "…" menu), marked while there's a new option.
    const fresh = g && canSetUpAgain(id) ? newPrepOpts(S.setup[id]).length : 0;
    const setupItem = g && canSetUpAgain(id) ? [{ label: t('Setup Options'), sub: isProgram(id) ? t('Choose the files it needs') : t('Your copy and its options'), tag: fresh ? t('New option') : '', icon: 'disc', run: () => { closeSheet(); setTimeout(() => tvSetup(id), 250); } }] : [];
    const offered = S.updates[id];
    const getsUpdates = !!g && !g.local && !g.playerFile && !a.off_store;
    const items = [
      ...mainActs(a).filter((m, i) => m.act && !m.page && !(m.play && i === 0)).map((m) => actItem(a, m)),
      ...setupItem,
      // Start With at the top, as in the desktop's "…" menu (a game with Setup Options never has it):
      // only with two or more programs to pick.
      ...(startWithList(id).length ? [{ label: t('Start With'), sub: t('Pick which of its programs starts this time'), icon: 'play', run: () => { closeSheet(); setTimeout(() => window.startWith(id), 250); } }] : []),
      ...(g && g.playerFile ? [{ label: t('Pick Its File Again'), sub: g.playerFile, icon: 'page', run: () => { closeSheet(); setTimeout(() => window.movePlayerGame(id), 250); } }] : []),
      ...(canSkipUpdate(id) ? [{ label: t('Skip This Version'), sub: offered, icon: 'chevR', run: () => skipUpdate(id, offered) }] : []),
      ...(g && changeEditionOk(id) ? [{ label: t('Change Edition…'), sub: t('Play another edition of it'), icon: 'swap', run: () => { closeSheet(); setTimeout(() => { const ed = editionsFor(id); if (ed) tvEdition(id, ed, true); }, 250); } }] : []),
      ...(TV.view !== 'game' || !onPage ? [{ label: t('Game page'), sub: basedGame(a) ? tf('Based on {game}', { game: basedGame(a, true) }) : '', icon: 'page', run: () => go('game', id) }] : []),
      { label: pinned ? t('Unpin from Home') : t('Pin to Home'), sub: pinned ? t('It comes off your Home row') : t('Keep it on Home, in the order you like'), icon: 'pin', run: () => togglePin(id) },
      ...(pinned && TV.view === 'home' && homePinned() && $(`.tv-dk[data-dock="${CSS.escape(id)}"]`, stage()) ? [{ label: t('Move'), sub: t('Change where it sits on Home'), icon: 'move', run: () => startSort(id) }] : []),
      ...(TV.view === 'game' && onPage && verGroup(a) ? [{ label: tn(verGroup(a).list.length, '1 version', '{n} versions'), sub: t('Pick which one this page is for'), icon: 'layers', run: () => pickVersion(id) }] : []),
      // Its pictures, as the desktop's Customize changes them (any game, installed or not).
      { label: t('Change Art'), sub: t('Its cover, Grid picture, background and logo'), icon: 'art', run: () => setTimeout(() => artSheet(id), 250) },
      ...(byId(id) && !byId(id).custom && !(g && g.playerFile) ? [window.isHidden(id) ? { label: t('Show in Catalog'), sub: t('It shows in the Catalog and on Home again'), icon: 'search', run: async () => { closeSheet(); await window.unhideGame(id); draw(true); } } : { label: t('Hide from Catalog'), sub: t('It won\'t show in the Catalog or on Home'), icon: 'stop', run: async () => { closeSheet(); await window.hideGame(id); draw(true); } }] : []),
      ...(g ? [
        { gap: true, label: t('Saves'), sub: t('Back them up, or restore an older one'), icon: 'save', run: () => go('gsaves', id) },
        ...(hasSettings(id) || looksHere() ? [{ label: settingsWord(id), sub: t('Its own settings, and shaders'), icon: 'gear', run: () => go('gsettings', id) }] : []),
        { label: t('Screenshots'), icon: 'shot', run: async () => { await loadAllShots(); go('shots', id); } },
        ...(S.mods[id] && S.mods[id] !== 'loading' ? [{ label: t('Mods'), icon: 'puzzle', run: () => go('mods', id) }] : []),
        ...(S.running.has(id) ? [{ label: t('Close the game'), sub: t('Anything you haven\'t saved is lost'), icon: 'stop', run: () => invoke('stop', { id }) }] : []),
        ...ownGroup([
        ...(S.steam ? [{ label: t('Add to Steam'), sub: t('With its art'), icon: 'steam', run: () => addToSteam(id, false) }] : []),
        ...(desktopShortcuts() ? [{ label: t('Add to desktop'), sub: t('A shortcut that starts it'), icon: 'desk', run: async () => { try { await invoke('desktop_shortcut', { id }); toast(tf('{name} is on your desktop.', { name: g.name })); } catch (e) { fail(e); } } }] : []),
        ...(S.account && S.account.signedIn ? [{ label: cloudOn(g) ? t('Turn off cloud saves') : t('Turn on cloud saves'), sub: cloudOn(g) ? onThis(t('Its saves stay on this PC from now on'), t('Its saves stay on this device from now on')) : t('Its saves go to your account after you play'), icon: 'cloud', run: async () => { try { S.library[id] = await invoke('saves_cloud', { id, on: !cloudOn(g) }); toast(cloudOn(g) ? t('Cloud saves are off for it. What\'s in the cloud stays there.') : t('Cloud saves are on for it.')); } catch (e) { fail(e); } } }] : []),
        ...(window.tvBetaItem && window.tvBetaItem(id) ? [window.tvBetaItem(id)] : []),
        // The same switch as the game's Manage tab on the desktop, and the same skip list under Settings.
        // Its releases are the program's, so a game the player added has nothing about them.
        ...(getsUpdates && window.autoUpdates ? [(() => { const on = window.autoUpdates(id); return { label: on ? t('Turn off automatic updates') : t('Update automatically'), sub: on ? t('Updates wait for you in Downloads') : t('Installs new releases as soon as the launcher finds them. Your saves are backed up first.'), icon: 'refresh', run: async () => { await window.toggleAutoUpdate(id); draw(true); } }; })()] : []),
        ...(g.playerFile || a.off_store ? [] : buildAgainItem(id)),
        ...(getsUpdates && window.holdItem ? [(() => { const on = window.holdItem(id)[0]?.check; return { label: on ? t('Resume Updates') : t('Pause Updates'), sub: on ? (heldOf(id) ? tf('{v} is out', { v: heldOf(id) }) : t('It updates like the rest again')) : t('It stays on the version it has'), icon: 'pause', run: async () => { await window.toggleHold(id); draw(true); } }; })()] : []),
        ...(g.playerFile || a.off_store ? [] : [{ label: t('Other versions'), sub: t('Go back to an older one, or forward again'), icon: 'history', run: () => versionsSheet(id) }]),
        ...(!g.playerFile && twoBuilds(id) ? [{ changeBuild: true, label: t('Change Build…'), sub: t('The Linux build, or the Windows one through Proton'), icon: 'swap', run: () => { closeSheet(); setTimeout(() => changeBuild(id), 250); } }] : []),
        ...folderItem(id),
        ...(!S.running.has(id) && window.hasOwnPlaytime(id) ? [{ label: t('Reset Play Time'), sub: onThis(t('Its play time on this PC starts again from zero'), t('Its play time on this device starts again from zero')), icon: 'history', run: () => { closeSheet(); setTimeout(() => window.resetPlaytime(id), 250); } }] : []),
        // As the desktop's Troubleshoot menu: about its listing, so it goes to us (no_reports too).
        ...(window.sendWrongInfo && !pluginNoReports(id) ? [{ label: t('Report Wrong Game Info'), sub: t('Its console, art, About or name is wrong'), icon: 'wrench', run: () => { closeSheet(); setTimeout(() => wrongInfoTV(id), 250); } }] : []),
        ]),
        ...(g.playerFile && !S.running.has(id) ? [{ gap: true, label: t('Remove from Library'), icon: 'bin', cls: 'danger', run: () => window.removePlayerGame(id) }] : []),
        ...(!g.playerFile && canUninstall(id) ? [{ gap: true, label: t('Uninstall'), sub: onThis(t('Take it off this PC'), t('Take it off this device')), icon: 'bin', cls: 'danger', run: () => tvUninstall(id) }] : []),
      ] : []),
    ];
    const st = S.running.has(id) ? t('Playing now') : g ? timeLine(g) : basedGame(a) ? tf('Based on {game}', { game: basedGame(a, true) }) : '';
    const head = `<div class="tv-sh-head">${a.cover ? `<img src="${esc(media(thumbOf(a.cover, 400)))}" alt="">` : ''}<div><b>${esc(a.name)}</b>${st ? `<span>${esc(st)}</span>` : ''}</div></div>`;
    return { title: a.name, items, head };
  }
  // Report Wrong Game Info with the controller: what's wrong as a sheet, then a note to type if the
  // player wants one. The same report as the desktop form (beta.js sendWrongInfo).
  async function wrongInfoTV(id) {
    const list = window.WRONG_INFO || [];
    const i = await window.tvAsk(t('What\'s wrong?'), list.map(([, n]) => ({ label: t(n) })).concat([{ label: t('Cancel'), icon: 'close', gap: true }]));
    if (i == null || i < 0 || i >= list.length) return;
    const note = await window.tvType({ title: t('Report Wrong Game Info'), ask: t('What it shows, and what it should be. Optional.'), max: 1800, about: id });
    if (note == null) return;
    try { await window.sendWrongInfo({ game: id, what: list[i][0], note }); toast(t('Sent. Thanks, we\'ll check the listing.')); } catch (e) { fail(e); }
  }
  // ---------- a game's pictures, with a controller ----------
  // X on a game > Change Art: its cover, Grid picture, background and logo, each from the one
  // RecompLauncher picked, one made from its background and logo (Grid only), SteamGridDB (with the
  // player's own key, set on the desktop) or a picture on this PC. LB and RB switch the kind. A
  // picture is framed the usual way (a cover, Grid picture or background filling its frame, a logo
  // whole), as Add From GitHub frames one; the desktop's Customize frames by hand.
  const ART_TABS = [['cover', N_('Cover')], ['grid', N_('Grid')], ['hero', N_('Background')], ['logo', N_('Logo')]];
  // SteamGridDB's lists for each kind (art_for's answer).
  const SG_LIST = { cover: 'covers', grid: 'grids', hero: 'heroes', logo: 'logos' };
  const AS = { el: null };
  const sgKey = () => ((S.settings.ui || {}).sgdb_key || '').trim();
  // The player's own picture of a kind for this game (this version, as Customize keeps it).
  const ownArtFile = (id, k) => ownPics(id)[k + '_file'] || '';
  // A picture as the core reads it for art_made: the player's own file, else its web address.
  const artAddr = (u) => (!u ? '' : String(u).startsWith('local:') ? u : webUrl(u));
  function artSheet(id, kind) {
    if (AS.el) AS.el.remove();
    const a = libAppOf(id);
    const el = document.createElement('div');
    el.className = 'tv-sheet tv-artsheet';
    stage().append(el);
    Object.assign(AS, { el, id, kind: kind || 'cover', view: 'tiles', busy: false, prevKey: (focused() || {}).dataset?.key, sg: { term: a.game || a.name, games: null, sel: 0, art: {}, err: '', asked: false } });
    sfx('open');
    artDraw();
    // With a key, SteamGridDB's pictures for the game are looked up at once, so its tile shows some.
    if (sgKey()) artFind();
  }
  function artKind(step) {
    const i = ART_TABS.findIndex((x) => x[0] === AS.kind);
    AS.kind = ART_TABS[(i + step + ART_TABS.length) % ART_TABS.length][0];
    sfx('move');
    // The same place in the new kind when it has one (a tab follows to the new kind's tab).
    const at = ((focused() || {}).dataset || {}).key || '';
    artDraw(at.startsWith('as:tab:') ? 'as:tab:' + AS.kind : at);
  }
  function artDraw(focusKey) {
    const el = AS.el;
    if (!el || !el.isConnected) return;
    const a = libAppOf(AS.id), k = AS.kind;
    const items = [];
    const item = (key, html, run, cls = '') => { items.push({ run }); return `<button type="button" class="tv-item ${cls}" data-f data-key="${esc(key)}" data-sheet="${items.length - 1}">${html}</button>`; };
    const tabs = ART_TABS.map(([x, label]) => item('as:tab:' + x, esc(t(label)), () => { if (AS.kind !== x) { AS.kind = x; sfx('move'); artDraw('as:tab:' + x); } }, 'tv-arttab' + (x === k ? ' on' : ''))).join('');
    const own = ownArtFile(AS.id, k);
    const now = own ? `<span class="tv-artnow ${k}"><img src="${esc(media('local:' + own))}" alt=""><small>${esc(t('Yours, in use'))}</small></span>` : '';
    const body = AS.view === 'sg' ? artSgBody(k, item) : artTiles(a, k, own, item);
    el.innerHTML = `<div class="tv-sheet-in${AS.busy ? ' busy' : ''}"><div class="tv-arthead"><div><h3>${esc(AS.view === 'sg' ? 'SteamGridDB' : t('Change Art'))}</h3><p class="tv-sh-p">${esc(a.name)}</p></div>${now}</div>
      <div class="tv-arttabs">${glyph('lb')}${tabs}${glyph('rb')}</div>${body}</div>`;
    el.classList.add('kept');
    TV.sheet = {
      items, keep: true, prev: AS.prevKey,
      // B: from SteamGridDB's pictures back to the choices, then out.
      back: () => { if (AS.view !== 'sg') return false; AS.view = 'tiles'; artDraw('as:sgdb'); return true; },
      keys: (name) => {
        if (name === 'lb' || name === 'rb') { artKind(name === 'rb' ? 1 : -1); return true; }
        // The page's own buttons do nothing under it.
        return ['menu', 'x', 'y'].includes(name);
      },
      onClose: () => { AS.el = null; },
    };
    const f = (focusKey && $(`[data-key="${CSS.escape(focusKey)}"]`, el)) || $('.tv-artgrid .tv-item, .tv-artsg .tv-item', el) || $('.tv-artgame.on', el) || $('.tv-item', el);
    if (f) focus(f, true);
  }
  // The choices for a kind, each with the picture it gives.
  function artTiles(a, k, own, item) {
    const usual = usualArt(a, k);
    // The player's own background or logo makes a game's wide tiles until they pick a Grid picture
    // (applyCover): then the one RecompLauncher picked isn't the one showing.
    const theirs = !own && k === 'grid' && usual && !a.grid;
    const inUse = !own && !theirs;
    const img = (u, cls = '') => (u ? `<img${cls ? ` class="${cls}"` : ''} src="${esc(media(k === 'logo' ? u : thumbOf(u, 640)))}" alt="">` : '');
    const tile = (key, pic, label, sub, run, cls = '') => item(key, `<span class="pic ${cls}">${pic}</span><span class="k">${esc(label)}<small>${esc(sub)}</small></span>`, run, 'tv-arttile');
    const sub = own ? t('Go back to the one picked for this game') : theirs ? t('Your own background and logo show instead') : t('The one picked for this game');
    const tiles = [
      tile('as:usual', (usual ? img(usual) : `<em>${esc(t('None yet'))}</em>`) + (inUse ? `<b class="tv-badge">${esc(t('In Use'))}</b>` : ''), t('From RecompLauncher'), sub, () => (own ? artUse(null) : null), usual ? '' : 'none'),
    ];
    if (k === 'grid') {
      tiles.push(a.hero ? tile('as:made', img(a.hero) + img(a.logo, 'logo'), t('Made From Its Background'), t('Its background with its logo on top'), () => artMade(a), 'made')
        : tile('as:made', `<em>${esc(t('None yet'))}</em>`, t('Made From Its Background'), t('It has no background to make one from.'), () => toast(t('It has no background to make one from.'), true), 'none'));
    }
    const sg = AS.sg, game = sg.games && sg.games[sg.sel];
    const some = ((game && sg.art[game.id]) || {})[SG_LIST[k]] || [];
    const mosaic = some.slice(0, 4).map((x) => `<img src="${esc(media(x.thumb))}" alt="">`).join('');
    tiles.push(tile('as:sgdb', mosaic || svg('grid', 64), 'SteamGridDB', sgKey() ? t('Hundreds more made by players') : t('Needs your own SteamGridDB key, set on the desktop in Settings → Games and folders'),
      () => (sgKey() ? artSgOpen() : toast(t('Add your SteamGridDB key in Settings → Games and folders first.'), true)), mosaic ? 'more' : 'icon'));
    tiles.push(tile('as:file', svg('shot', 64), t('Your Own Picture'), onThis(t('A file on this PC'), t('A file on this device')), () => artFile(), 'icon'));
    return `<div class="tv-artgrid ${k}">${tiles.join('')}</div>`;
  }
  // SteamGridDB: the game found by its name (another of the names it found can be picked), and its
  // pictures of this kind.
  function artSgBody(k, item) {
    const sg = AS.sg, game = sg.games && sg.games[sg.sel];
    const games = (sg.games || []).slice(0, 6).map((g, i) => item('as:g:' + i, `<span class="k">${esc(g.name)}${g.year ? `<small>${esc(g.year)}</small>` : ''}</span>`, () => { sg.sel = i; artLoad(); }, 'tv-artgame' + (i === sg.sel ? ' on' : ''))).join('');
    const art = game && sg.art[game.id];
    const list = art ? art[SG_LIST[k]] || [] : null;
    const wait = `<p class="tv-empty">${esc(t('Loading…'))}</p>`;
    const pics = sg.err ? `<p class="tv-empty">${esc(sg.err)}</p>`
      : !sg.games ? wait
        : !game ? `<p class="tv-empty">${esc(t('SteamGridDB has nothing by that name. Try another.'))}</p>`
          : !list ? wait
            : !list.length ? `<p class="tv-empty">${esc(t('SteamGridDB has none of these for this game.'))}</p>`
              : list.map((x, i) => item('as:p:' + i, `<img src="${esc(media(x.thumb))}" alt="" loading="lazy">`, () => artSgPick(x.url), 'tv-artpick')).join('');
    return `${games ? `<div class="tv-artgames">${games}</div>` : ''}<div class="tv-artsg ${k}">${pics}</div>`;
  }
  async function artFind() {
    const sg = AS.sg;
    if (sg.asked) return;
    sg.asked = true;
    try { sg.games = await invoke('art_search', { term: sg.term, key: sgKey() }); } catch (e) { sg.games = []; sg.err = errText(e); }
    if (AS.sg === sg) await artLoad();
  }
  async function artLoad() {
    const sg = AS.sg, game = sg.games && sg.games[sg.sel];
    // Still on a tab where the sheet put it while the pictures came: to the first picture once they're in.
    const redraw = () => { if (AS.sg !== sg) return; const at = (focused() || {}).dataset?.key || ''; artDraw(at.startsWith('as:tab:') ? null : at); };
    if (!game || sg.art[game.id]) return redraw();
    redraw();
    try { sg.art[game.id] = await invoke('art_for', { sgdb: game.id, key: sgKey() }); } catch (e) { sg.err = errText(e); }
    redraw();
  }
  function artSgOpen() {
    AS.view = 'sg';
    artDraw();
    artFind();
  }
  async function artSgPick(url) {
    if (AS.busy) return;
    const pic = await artGet(() => invoke('art_source', { id: AS.id, kind: AS.kind, url }));
    if (pic) await artUse(pic);
  }
  async function artFile() {
    if (AS.busy) return;
    const p = await pickFile({ title: t('A picture'), directory: false, multiple: false, filters: [{ name: t('Pictures'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }] }).catch(fail);
    if (!p) return;
    const pic = await artGet(() => window.ownArt.open(AS.id, AS.kind, typeof p === 'string' ? p : p.path));
    if (pic) await artUse(pic);
  }
  async function artMade(a) {
    if (AS.busy) return;
    const pic = await artGet(() => invoke('art_made', { id: AS.id, hero: artAddr(a.hero), logo: artAddr(a.logo) || null }));
    if (pic) await artUse(pic);
  }
  // A picture read in by the core ({ src, data }), with the sheet marked busy meanwhile.
  async function artGet(read) {
    AS.busy = true;
    artDraw((focused() || {}).dataset?.key);
    try { return await read(); } catch (e) { fail(e); return null; } finally { AS.busy = false; artDraw((focused() || {}).dataset?.key); }
  }
  // Kept as this game's picture of the kind (null: back to the one RecompLauncher picked); the page
  // behind and the sheet show it at once.
  async function artUse(pic) {
    if (AS.busy) return;
    const id = AS.id, k = AS.kind;
    AS.busy = true;
    try {
      if (pic) await window.ownArt.save(id, k, pic); else await window.ownArt.clear(id, k);
      toast(pic ? t('Saved. It shows everywhere now, and in Steam the next time you add it.') : t('Back to the one picked for this game.'));
    } catch (e) { fail(e); }
    AS.busy = false;
    soon();
    if (AS.id !== id || !AS.el) return;
    AS.view = 'tiles';
    artDraw('as:usual');
  }
  window.tvArtSheet = artSheet;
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
  // A game no catalog knows has no page once it's gone: the Library is there instead, as on the desktop.
  function leaveGone(id) {
    TV.back = TV.back.filter((b) => b.arg !== id);
    if (!GAMEVIEWS.includes(TV.view) || TV.arg !== id) return draw(true);
    // Opened from the Library, B would go from the Library to the Library.
    if (TV.back.length && TV.back[TV.back.length - 1].view === 'library') TV.back.pop();
    Object.assign(TV, { view: 'library', arg: null, enter: 'back', scrollY: 0 });
    draw();
  }
  // Uninstall, from a controller: the same choices as on the desktop.
  async function tvUninstall(id) {
    id = parentId(id);
    const g = S.library[id];
    // Already on its way out: a second press would only fail once the first one is done.
    if (!g || S.uninstalling.has(id)) return;
    if (S.running.has(id)) return toast(t('Close the game first.'), true);
    // keep: a copy of its saves first, as the desktop's tick does (on unless the player picks the
    // item that deletes them too).
    const run = (del, keep = true) => async () => {
      const going = uninstallNow(id, del, keep);
      draw(true);
      const gone = await going;
      if (gone && TV.sizes && TV.sizes.sizes) delete TV.sizes.sizes[id];
      if (gone && g.added_by) return leaveGone(id);
      draw(true);
    };
    if (ownApp(id)) {
      return sheet(g.name, [
        { label: t('Keep it'), sub: t('Nothing changes'), icon: 'chevL', run: () => {} },
        { label: t('Remove From Library'), sub: t('It comes out of your Library and its files stay'), icon: 'bin', cls: 'danger', run: run(false, false) },
      ]);
    }
    // Android asks its own question, and takes the game's app with everything in it.
    if (S.os === 'android') return run(false, false)();
    const picks = await folderPicks(g);
    const own = !!picks || ownFolder(g);
    // Nobody has said where it saves: no copy can be made, so only deleting them too is offered.
    const can = !own || (await keepsSaves(id));
    // Big Picture closed, something else opened, or it's gone, while the core answered.
    if (!TV.on || TV.sheet || !S.library[id] || S.uninstalling.has(id)) return;
    const title = tf('Uninstall {name}?', { name: g.name });
    const keepFolder = { label: t('Uninstall, keep its folder'), sub: staysInLibrary(id) ? t('Its files stay, and it stays in your Library under Not Installed') : t('It comes out of your Library and its files stay'), icon: 'folder', run: run(false) };
    const pack = gamesGoToo(id);
    const said = [pack ? `<p class="tv-sh-p">${esc(pack)}</p>` : '', can ? '' : `<p class="tv-sh-p ed-warn"><b>${esc(savesNotKept()[0])}</b> ${esc(savesNotKept()[1])}</p>`, picksGoToo(picks) ? `<p class="tv-sh-p">${esc(picksGoToo(picks))}</p>` : ''].join('');
    sheet(title, [
      { label: t('Keep it'), sub: t('Nothing changes'), icon: 'chevL', run: () => {} },
      // A plugin's game keeps its folder unless the player picks otherwise, so that comes first.
      ...(picks ? [keepFolder] : []),
      ...(own
        ? [...(can ? [{ label: t('Uninstall and delete its folder'), sub: tf('{path}. A copy of its saves is kept first.', { path: g.path }), icon: 'bin', cls: 'danger', run: run(true) }] : []),
          { label: t('Delete its folder and its saves'), sub: tf('{path}, with the saves and settings inside it', { path: g.path }), icon: 'bin', cls: 'danger', run: run(true, false) },
          ...(picks ? [] : [keepFolder])]
        : [{ label: t('Uninstall'), sub: tf('Its folder stays where it is: {path}', { path: g.path }), icon: 'bin', cls: 'danger', run: run(false) }]),
    ], '', said ? `<h3>${esc(title)}</h3>${said}` : '');
  }

  // The versions of a game: pick one and its page takes this one's place.
  function pickVersion(id) {
    const a = byId(id), g = verGroup(a);
    if (!g) return;
    const why = pickWhy(g);
    const items = g.list.map((v) => ({
      // The project's name, not the game's: the list is there to tell the versions apart.
      label: recompName(v),
      // The line is cut after two rows: the short facts come first and the long texts last.
      sub: [v.id === g.pick ? t('Recommended') : '', S.library[v.id] ? t('Installed') : '', devName(v), updatedSay(v), v.downloads ? tf('{n} downloads', { n: fmtN(v.downloads) }) : '', packLine(v), v.id === g.pick ? why : '', v.blurb].filter(Boolean).join(' · '),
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
    let done = false;
    const fin = (v) => { if (!done) { done = true; res(v); } };
    const open = () => {
      if (!TV.on) return fin(null);
      // Another question is up (Update All can ask about two games): over it, that one would never
      // get its answer, so this one waits its turn.
      if (TV.sheet && TV.sheet.asks) return setTimeout(open, 200);
      sheet(title, items.map((x, i) => ({ ...x, run: () => fin(i) })), head ? 'sreq' : '', head);
      TV.sheet.asks = true;
      TV.sheet.onClose = () => setTimeout(() => fin(-1), 0);
      TV.sheet.gone = () => fin(-1);
      packStop($('.tv-packs', topSheet()));
    };
    open();
  });
  // The games to add to a program, for player-games.js: Add on top, then Pick a File and Select All,
  // then the rows. Each press ticks and the sheet stays open. Says what was pressed, as foundWindow.
  window.tvGameList = (title, list) => new Promise((res) => {
    let how = null;
    const mark = (on) => (on ? 'ticked' : 'unticked');
    const press = (x) => () => { how = x; closeSheet(); };
    const file = { label: t('Pick a File'), icon: 'page', run: press('file') };
    const items = () => {
      if (listEmpty(list)) return [{ label: t('Add a folder'), icon: 'folder', run: press('folder') }, file];
      if (!list.rows.length) return [file];
      const n = tickedOf(list.rows).length, all = allTicked(list.rows);
      return [
        { label: n ? addWords(n) : t('Add'), icon: 'plus', off: !n, run: press('add') },
        file,
        { label: t('Select All'), icon: mark(all), run: () => { tickAll(list.rows, !all); list.draw(); } },
        ...list.rows.map((f, i) => ({ gap: !i, raw: true, file: f.file, label: f.name, sub: foundLine(f), icon: mark(f.on), off: f.have, run: () => { f.on = !f.on; list.draw(); } })),
      ];
    };
    const head = () => `<h3>${esc(title)}</h3><p class="tv-sh-p">${esc(listSays(list))}</p>`;
    sheet(title, items(), 'sreq', head());
    let started = false;
    const mine = Object.assign(TV.sheet, { keep: true, asks: true, onClose: () => setTimeout(() => res(how), 0), gone: () => res(null) });
    // The same sheet drawn again, where it was scrolled to and on the same row.
    list.draw = () => {
      if (TV.sheet !== mine) return;
      const el = topSheet(), top = $('.tv-sheet-in', el).scrollTop, was = mine.items[$('.f', el)?.dataset.sheet] || {};
      mine.items = items();
      el.innerHTML = sheetHTML(mine.items, head());
      $('.tv-sheet-in', el).scrollTop = top;
      const same = (x) => !x.off && x.file === was.file && (x.file || x.label === was.label);
      // It starts on the first game, as soon as there is one.
      const game = (x) => !x.off && x.file;
      const at = [started ? same : game, same, (x) => !x.off].map((is) => mine.items.findIndex(is)).find((i) => i >= 0);
      focus($(`[data-sheet="${at}"]`, el), true);
      started = list.rows.length > 0;
    };
    list.draw();
  });
  // An added game left the Library while its page was open: its program's page takes its place.
  window.tvLeaveGame = (id, to) => {
    // B would go back to its page otherwise.
    TV.back = TV.back.filter((b) => b.arg !== id);
    if (TV.on && GAMEVIEWS.includes(TV.view) && TV.arg === id) { TV.arg = to; TV.focusKey = 'g-main'; }
  };
  // An open sheet goes away with its page: a question on it is answered as if it was closed, or
  // whoever asked would wait for good, and so would the next question.
  function sheetGone() {
    const gone = TV.sheet && TV.sheet.gone;
    TV.sheet = null;
    if (gone) gone();
  }
  // A question that can't wait (closing.js) takes the place of a sheet that's open.
  window.tvShutSheet = () => { if (TV.sheet) closeSheet(); };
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
  // A long folder is drawn this many rows at a time: every move of the focus measures all of them.
  const TB_ROWS = 400;
  window.tvBrowse = async (opts) => {
    let places;
    try { places = await invoke('fs_places'); } catch (e) { return null; }
    if (TB.el) tbClose(null);
    return new Promise((resolve) => {
      const el = document.createElement('div');
      el.className = 'tv-sheet tv-browse';
      stage().append(el);
      Object.assign(TB, { el, opts, places, path: '', list: null, games: {}, rows: TB_ROWS, resolve, prevSheet: TV.sheet, prevKey: (focused() || {}).dataset?.key, n: 0, menu: null, busy: '' });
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
    if (from !== v.path) TB.rows = TB_ROWS;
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
    const rows = L.entries.filter((e) => fbAccepts(o, e));
    // Far enough down for the row the focus goes to.
    const at = rows.findIndex((e) => 'tb:e:' + e.path === focusKey);
    if (at >= TB.rows) TB.rows = Math.ceil((at + 1) / TB_ROWS) * TB_ROWS;
    const cut = L.more && rows.length <= TB.rows ? `<p class="tv-empty">${esc(t('Only the first 2,000 items are shown.'))}</p>` : '';
    const list = L.denied ? `<p class="tv-empty">${esc(t('This folder can\'t be opened.'))}</p>`
      : !rows.length ? `<p class="tv-empty">${esc(o.directory ? t('No folders in here. Use this one, or go up.') : t('Nothing you can pick in here.'))}</p>`
        : rows.slice(0, TB.rows).map((e) => {
          const g = TB.games[e.path];
          const icon = e.dir ? (e.kind === 'game' ? 'disc' : 'folder') : g || e.kind === 'disc' ? 'disc' : 'file';
          const folder = e.dir && !fbProgramBundle(o, e);
          const unpacks = fbArchive(e) && !fbTakes(o, e);
          const open = () => (folder ? tbGo(e.path) : unpacks ? tbExtract(e.path) : tbPick(e.path));
          const size = !e.dir && e.size ? fmtB(e.size) : '';
          const sub = [size, unpacks ? t('Extract here') : ''].filter(Boolean).join(' · ');
          return item('tb:e:' + e.path, `${svg(icon, 24)}<span class="k">${esc(e.name)}${g ? `<small class="tb-game">${esc(g.name)}</small>` : sub ? `<small>${esc(sub)}</small>` : ''}</span>${folder ? svg('chevR', 22) : ''}`, open, g ? 'has' : '');
        }).join('') + (rows.length > TB.rows
          ? item('tb:more', `<span class="k">${esc(t('Show More'))}<small>${esc(tf('{a} of {b}', { a: TB.rows, b: rows.length }))}</small></span>`, () => tbMore(rows))
          : '');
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
        entry && fbArchive(entry) ? mi('extract', t('Extract here'), '', () => tbExtract(M.path)) : '',
        entry && entry.copy ? mi('copy', t('Copy'), t('Then paste it into another folder'), () => { TB.clip = { path: M.path, cut: false, name }; tbMenuClose(); toast(tf('{name} copied. Open a folder and press Y to paste it.', { name })); }) : '',
        entry && entry.cut ? mi('cut', t('Cut'), t('Move it to another folder'), () => { TB.clip = { path: M.path, cut: true, name }; tbMenuClose(); toast(tf('{name} cut. Open a folder and press Y to paste it.', { name })); }) : '',
        TB.clip && !L.denied ? mi('paste', TB.clip.cut ? t('Move Here') : t('Paste Here'), tf('{name} into {folder}', { name: TB.clip.name, folder: into }), () => tbPaste()) : '',
        mi('places', t('Places'), t('Your folders and drives'), () => { TB.menu = null; tbDraw(); const p = $('.tb-side .tv-item.on', el) || $('.tb-side .tv-item', el); if (p) focus(p); }),
      ].join('')}</div>`;
    }
    // Redrawn in place (the Options menu, a paste): both lists stay where they were scrolled to.
    const keep = TB.path === TB.drawn ? [$('.tb-side', el), $('.tb-list', el)].map((x) => (x ? x.scrollTop : 0)) : null;
    TB.drawn = TB.path;
    el.innerHTML = `<div class="tb-in"><aside class="tb-side">${side}</aside><section class="tb-main"><div class="tb-head"><h2>${esc(o.title || t('Choose'))}</h2><p class="${TB.busy ? 'tb-busy' : ''}">${esc(TB.busy || TB.path)}</p></div>${useHere}${refresh}<div class="tb-list">${list}${cut}</div></section></div>${menu}
      ${hints(M ? [['A', t('Select')], ['B', t('Back')]] : [['A', t('Open')], ['B', L.parent ? t('Up a folder') : t('Back')]].concat(o.directory ? [['X', t('Use this folder')]] : [], [['Y', t('Options')]]), true)}`;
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
  function tbMore(rows) {
    const next = rows[TB.rows];
    TB.rows += TB_ROWS;
    tbDraw('tb:e:' + next.path);
  }
  // Unpacks an archive next to itself and opens what came out, unless the player went on meanwhile
  // (also to a folder that's still opening).
  async function tbExtract(path) {
    if (TB.busy) return;
    const { el, path: dir } = TB, key = 'tb:e:' + path;
    TB.menu = null;
    TB.busy = t('Extracting…');
    tbDraw(key);
    try {
      const to = await invoke('fs_extract', { path });
      toast(t('Extracted.'));
      if (TB.el !== el) return;
      TB.busy = '';
      if (TB.path === dir && !TB.opening) {
        // The Options menu is about a row of the folder that's left now.
        TB.menu = null;
        tbDraw(key);
        return tbGo(to);
      }
    } catch (e) {
      fail(e);
      if (TB.el !== el) return;
      TB.busy = '';
    }
    tbDraw((focused() || {}).dataset?.key);
  }
  // Paste what was copied or cut into the open folder; a big disc image takes a while.
  async function tbPaste() {
    const c = TB.clip, { el, path: dir } = TB;
    if (!c || !dir) return;
    TB.menu = null;
    TB.busy = c.cut ? tf('Moving {name}…', { name: c.name }) : tf('Copying {name}…', { name: c.name });
    tbDraw();
    try {
      const to = await invoke('fs_paste', { from: c.path, toDir: dir, cut: c.cut });
      if (c.cut) TB.clip = null;
      toast(c.cut ? tf('Moved {name} here.', { name: c.name }) : tf('Copied {name} here.', { name: c.name }));
      if (TB.el !== el) return;
      TB.busy = '';
      tbAgain('tb:e:' + to);
    } catch (e) {
      fail(e);
      if (TB.el !== el) return;
      TB.busy = '';
      tbDraw();
    }
  }

  // ---------- setting a game up with the player's copy, full screen ----------
  const TS = { id: null, stage: 'steps', step: '', steps: {}, q: [], at: 0, path: '', extras: false, result: null, err: '' };
  async function tvSetup(id) {
    id = setupRunOf(id);
    if (TS.id && TS.stage === 'run' && TS.id !== id) return toast(t('Finish the setup that\'s running first.'));
    if (QUIET.has(id)) return quietAsked(id);
    if (TS.id !== id) setupOpened(id);
    const activeJob = S.setupJobs && (S.setupJobs[id] || S.setupJobs[parentId(id)]);
    if (activeJob && activeJob.upd) return updWindow(id);
    if (activeJob) {
      if (TV.sheet) closeSheet();
      Object.assign(TS, {
        id,
        upd: false,
        stage: 'run',
        // As on the desktop: the copy it runs with, not what the last setup here had.
        named: { at: 0, copy: activeJob.copy || '' },
        step: activeJob.step || 'read',
        steps: jobSteps(activeJob),
        q: [],
        at: Date.now(),
        path: activeJob.copy || '',
        kept: stepsFromKept(id, activeJob.copy),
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
    if (su && su.status && su.status.reason === 'program') return tvSetup(parentId(id));
    if (!su || !su.needs) return toast(t('This game asks for your copy itself the first time it starts.'));
    if (TV.sheet) closeSheet();
    // The same steps as the desktop window (setup-steps.js), as items for the controller.
    Object.assign(TS, { id, stage: 'steps', named: { at: 0, error: takeSetupNote(id) }, step: '', steps: {}, q: [], at: 0, path: '', extras: false, result: null, err: '', uerr: '', upd: false });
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
  // The build after an update, on this screen (updWindow in update-build.js, which decides when).
  window.tvUpdateRun = (run) => {
    if (TV.sheet) closeSheet();
    Object.assign(TS, run, { uerr: '' });
    sfx('open');
    tsPump();
  };
  function tsDraw() {
    const st = stage();
    if (!st || !TS.id) return;
    if (TS.stage !== 'run') { clearInterval(TS.tick); TS.tick = 0; TS.asks = false; }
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
      const { order, names, sub, whole } = setupSteps(TS);
      const s = TS.steps, cur = order.indexOf(TS.step);
      if (!TS.tick) TS.tick = setInterval(tsTick, TS_TICK);
      const fill = (k, i) => (i < cur ? 100 : i === cur ? Math.round(((s[k] && s[k].pct) || 0) * 100) : 0);
      const drawn = TS.step + order.length + (TS.asks ? ' asks' : '');
      if (el.dataset.stage === 'run' && el.dataset.step === drawn && $('.track', el)) {
        $('.pct', el).textContent = tf('{pct}%', { pct: whole });
        $$('.tk', el).forEach((tk, i) => { $('u', tk).style.width = fill(order[i], i) + '%'; $('span', tk).textContent = sub[order[i]]; });
        return;
      }
      el.dataset.step = drawn;
      const two = (key, first, second) => `<div class="two" style="margin-top:20px"><button type="button" class="tv-btn" data-f data-key="${key}:0" data-sheet="0"><span>${esc(first)}</span></button><button type="button" class="tv-btn" data-f data-key="${key}:1" data-sheet="1"><span>${esc(second)}</span></button></div>`;
      // Asked right here: the build goes on meanwhile, and may end before the answer.
      const sure = () => `<div class="tt"><h2>${esc(tf('Cancel setup for {name}?', { name: a.name }))}</h2><p>${esc(t(CANCEL_LOSES))}</p></div>${two('tc', t('No'), t('Yes'))}`;
      body = `${med(cur <= 0 ? 'is-in' : 'is-busy')}<div class="tt"><div class="pct">${esc(tf('{pct}%', { pct: whole }))}</div><p>${esc(TS.upd ? tf('Updating {name}', { name: a.name }) : tf('Setting up {name}', { name: a.name }))}</p></div>
        <div class="track" style="grid-template-columns:repeat(${order.length},minmax(0,1fr))">${order.map((k, i) => `<div class="tk${i > cur ? ' w' : i === cur ? ' now' : ''}"><i><u style="width:${fill(k, i)}%"></u></i><b>${esc(names[k])}</b><span>${esc(sub[k])}</span></div>`).join('')}</div>
        ${TS.asks ? sure() : two('ts', t('Run in Background'), t('Cancel Setup'))}`;
      const showAsk = (on) => { TS.asks = on; tsDraw(); };
      items = TS.asks ? [
        { run: () => showAsk(false) },
        { run: () => {
          if (setupOver(TS)) return showAsk(false);
          TS.stage = 'cancelled';
          closeSheet();
          cancelSetup(id);
          toast(tf('Setup for {name} was cancelled.', { name: a.name }));
        } }
      ] : [
        { run: () => {
          TS.stage = 'bg';
          closeSheet();
          toast(tf('Setup for {name} will continue in the background.', { name: a.name }));
        } },
        { run: () => showAsk(true) }
      ];
    } else if (TS.stage === 'ready' && TS.upd) {
      // The update's build is done: the game starts, as Play asked.
      closeSheet();
      setTimeout(() => playGame(id, undefined, true), 0);
      return;
    } else if (TS.stage === 'ready') {
      const r = TS.result || {};
      items = [{ run: () => playGame(id) }, { run: () => { if (TV.view === 'gsettings' && TV.arg === id) draw(true); else go('gsettings', id); } }];
      body = `${med('is-done')}<div class="tt"><span class="ok${r.verified ? '' : ' plain'}">${esc(r.text || t('Checked'))}</span><h2>${esc(isProgram(id) ? t('You\'re all set') : t('Ready to play'))}</h2><p>${esc(isProgram(id) ? setUpText(id, a.name) : tf('{name} is set up with your copy.', { name: a.name }))}</p></div>
        <div class="two"><button type="button" class="tv-btn main" data-f data-key="ts:0" data-sheet="0">${glyph('a', 'tv-keyg')}<span>${esc(playWord(id))}</span></button><button type="button" class="tv-btn" data-f data-key="ts:1" data-sheet="1"><span>${esc(t('Settings'))}</span></button></div>`;
    } else if (TS.stage === 'wrong') {
      const w = TS.wrong || {};
      items = [{ run: tsAgain }, { run: () => tsBegin(TS.path, true) }];
      body = `${med('ghost')}<div class="tt"><h2>${esc(t('This Looks Like Another Copy'))}</h2><p>${esc(tf('Your copy reads as {found}. This recomp is made for {want}.', { found: w.found || '', want: (w.want || []).join(', ') }))} ${esc(t('Another region or version of the game may not work with it.'))}</p></div>
        <div class="two"><button type="button" class="tv-btn main" data-f data-key="ts:0" data-sheet="0">${glyph('a', 'tv-keyg')}<span>${esc(t('Try another copy'))}</span></button><button type="button" class="tv-btn" data-f data-key="ts:1" data-sheet="1"><span>${esc(t('Use It Anyway'))}</span></button></div>`;
    } else if (TS.stage === 'convert') {
      const { pct, far } = tsConvLine();
      items = [{ run: () => invoke('convert_cancel').catch(() => {}) }];
      body = `${med('is-busy')}<div class="tt"><h2>${esc(t('Making a Plain Copy'))}</h2><p>${esc(baseName(TS.conv.dest))}</p></div>
        <div class="track" style="grid-template-columns:minmax(0,1fr)"><div class="tk now"><i><u style="width:${pct}%"></u></i><b>${esc(far)}</b><span>${esc(t('Your own file stays as it is. Setup goes on with the plain copy when it\'s done.'))}</span></div></div>
        <div class="two" style="grid-template-columns:1fr;width:520px"><button type="button" class="tv-btn" data-f data-key="ts:0" data-sheet="0"><span>${esc(t('Stop'))}</span></button></div>`;
    } else if (/^CONVERT\|/.test(TS.err || '')) {
      items = [{ run: () => setupConvert(TS, tsDraw, tsBegin) }, { run: tsAgain }];
      body = `${med('ghost')}<div class="tt"><h2>${esc(t('Make a Plain Copy?'))}</h2><p>${esc(stepsSaid(TS.err))} ${esc(t('The launcher can make a plain copy beside it and set the game up with that. Your own file stays as it is.'))}</p></div>
        <div class="two" style="width:1240px"><button type="button" class="tv-btn main" data-f data-key="ts:0" data-sheet="0">${glyph('a', 'tv-keyg')}<span>${esc(t('Make a Plain Copy'))}</span></button><button type="button" class="tv-btn" data-f data-key="ts:1" data-sheet="1"><span>${esc(t('Try another copy'))}</span></button></div>`;
    } else {
      // As on the desktop: Try Another Copy takes the copy that didn't work out of its box, Try
      // Again keeps it, and Close when Windows blocked its setup program.
      const retry = setupFailRetry(TS.err);
      const label = !retry ? t('Close') : TS.badCopy ? t('Try another copy') : t('Try Again');
      const same = () => { TS.stage = 'steps'; TS.named = Object.assign({}, TS.named, { busy: false }); setTimeout(tsDraw, 0); };
      items = [{ run: !retry ? closeSheet : TS.badCopy ? tsAgain : same }];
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
      body = `${med('ghost')}<div class="tt"><h2>${esc(setupFailTitle(TS.err, TS.badCopy))}</h2>${failHtml}</div><div class="two" style="grid-template-columns:1fr;width:520px"><button type="button" class="tv-btn main" data-f data-key="ts:0" data-sheet="0">${glyph('a', 'tv-keyg')}<span>${esc(label)}</span></button></div>`;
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
        if (TS.asks) { TS.asks = false; sfx('back'); tsDraw(); return true; }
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
        if (TS.stage === 'convert') invoke('convert_cancel').catch(() => {});
        setupClosed(id);
        // In the background it goes on, and a cancelled one is read again once it stopped (cancelSetup).
        if (!['run', 'bg', 'cancelled'].includes(TS.stage)) readSetupAfter(id, TS.stage);
        TS.id = null;
        TS.upd = false;
        TS.asks = false;
        clearInterval(TS.tick); TS.tick = 0;
      }
    };
    // The same control again after a redraw; on a new step, its main button (Next or Set Up).
    const same = (TS.stage === 'steps' || TS.asks) && prevKey ? $$('[data-sheet]', el).find((x) => x.dataset.key === prevKey) : null;
    const main = TS.stage === 'steps' ? $('.ss-foot .btn.main[data-sheet]', el) : null;
    // A failed setup: its main button, not the log's Copy above it.
    const retry = TS.stage === 'error' ? $('[data-key="ts:0"]', el) : null;
    const f = same || main || retry || $('[data-sheet]', el);
    if (f) focus(f, true);
  }
  // As on the desktop (suTick): a quiet step sends no events, so its line is looked at again every
  // TS_TICK while setup runs on this screen, and the check stops with the run or the sheet.
  const TS_TICK = 10000;
  function tsTick() {
    const el = TV.on && TS.id && TS.stage === 'run' && $('.tv-setup:not(.out)', stage() || document);
    if (!el) { clearInterval(TS.tick); TS.tick = 0; return; }
    const { order, sub } = setupSteps(TS);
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
    if (!TS.id || TS.named !== ns || TS.stage !== 'steps') return;
    if (!go) { sfx('back'); return tsDraw(); }
    if (go.ready) { TS.stage = 'ready'; TS.result = { text: go.ready }; sfx('select'); return tsDraw(); }
    if (go.kept) return tsBegin('', true);
    if (go.copy) return tsBegin(go.copy);
    Object.assign(TS, { stage: 'run', step: 'read', steps: {}, q: [], at: Date.now(), path: '', kept: false });
    tsDraw();
    try { await invoke('setup_inputs_run', { id }); } catch (e) { setupFailed(TS, e); tsDraw(); }
  }
  async function tsBegin(path, anyway) {
    if (prepBlocked(S.setup[TS.id])) { toast(prepReq()); TS.stage = 'steps'; return tsDraw(); }
    // As on the desktop (suBegin): pressed twice, or the screen closed while it looks at the copy.
    const ns = TS.named;
    if (ns.busy) return;
    ns.busy = true;
    await TS.optsSaving;
    let w = null;
    if (!anyway) {
      try { w = await invoke('copy_check', { id: TS.id, path }); } catch (e) { /* can't tell: go ahead */ }
    }
    ns.busy = false;
    if (!TS.id || TS.named !== ns) return;
    if (w) { Object.assign(TS, { stage: 'wrong', path, wrong: w }); return tsDraw(); }
    // setup_copy turns away a game with named inputs too: those set up with the copy instead.
    const named = ((S.setup[TS.id] || {}).inputs || []).length > 0;
    Object.assign(TS, { stage: 'run', path, kept: stepsFromKept(TS.id, path), step: 'read', steps: {}, q: [], at: Date.now(), extras: false });
    tsDraw();
    const run = named ? invoke('setup_inputs_run', { id: TS.id, copy: path || null }) : invoke('setup_copy', { id: TS.id, path });
    try { await run; } catch (e) { setupFailed(TS, e); tsDraw(); }
  }
  // Back to the steps, with the copy that didn't work taken out of its box.
  function tsAgain() {
    TS.stage = 'steps';
    TS.err = '';
    TS.named = stepsOtherCopy(TS.named, TS.path);
    setTimeout(tsDraw, 0);
  }
  // Big Picture is left without closing the screen first (F11, a controller gone): the plain copy
  // stops, or it would start the setup later. A setup that's running goes on.
  function tsLeft() {
    if (TS.id && ['plan', 'convert'].includes(TS.stage)) closeSheet();
  }
  // How far the plain copy is, for its bar and the line under it.
  function tsConvLine() {
    const { done, total } = TS.conv;
    return { pct: total ? Math.min(100, Math.round((done / total) * 100)) : 0, far: tf('{done} of {total}', { done: fmtB(done), total: fmtB(total) }) };
  }
  T.event.listen('convert', ({ payload: p }) => {
    if (!TV.on || !TS.id || TS.stage !== 'convert') return;
    TS.conv.done = p.done; TS.conv.total = p.total || TS.conv.total;
    const el = $('.tv-setup:not(.out)', stage() || document);
    if (!el) return;
    const { pct, far } = tsConvLine();
    $('.tk u', el).style.width = pct + '%';
    $('.tk b', el).textContent = far;
  });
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
        setupFailed(TS, ev);
        return tsDraw();
      }
      if (TS_ORDER.indexOf(ev.step) > TS_ORDER.indexOf(TS.step)) {
        // Not after an update, as on the desktop (suPump).
        const wait = TS.upd ? 0 : 750 - (Date.now() - TS.at);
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
  T.event.listen('setup', ({ payload: p }) => { if (TV.on && TS.id && setupShows(p.id) && TS.stage === 'run') { TS.q.push(p); tsPump(); } });
  window.tvSetup = tvSetup;
  window.tvSetupId = () => (TV.on ? TS.id : null);
  window.tvSetupShown = () => (TS.id ? { id: TS.id, runs: TS.stage === 'run', upd: TS.upd } : null);

  // Other versions: the desktop's Updates tab as a sheet. Releases with no build for this PC are left
  // out before the newest few are taken, so the ones there can all be picked. The list can take a while:
  // once the player is on another page, it and its messages stay away.
  async function versionsSheet(id) {
    const { view, arg } = TV, left = () => !TV.on || TV.view !== view || TV.arg !== arg;
    const g = S.library[id], a = libAppOf(id);
    if (relBusy(id)) return toast(t('Close the game and wait for its downloads first.'), true);
    await relsFor(a.repo).wait;
    if (!(S.updInfo || {})[id]) await askUpdInfo(id);
    // A newer release list that comes in meanwhile drops the answer: asked again, about that one.
    while (S.updInfo[id] == null && !left()) await askUpdInfo(id);
    if (left()) return;
    // The store doesn't have the game anymore, so none of its releases installs.
    if (S.updInfo[id].refused) return toast(t(S.updInfo[id].refused));
    const r = relsFor(a.repo);
    const list = r.list.filter((x) => relOffer(id, g, r.list, x).why !== 'nobuild');
    if (!list.length) return toast(r.error ? t(r.error) : onThis(t('No other versions for this PC.'), t('No other versions for this device.')), !!r.error);
    const on = relPickOn(id, list), latest = latestRel(a, list, g);
    const item = (x, i) => {
      const o = relOffer(id, g, r.list, x), have = o.why === 'have', name = x.name || x.tag_name;
      const words = [name === x.tag_name ? '' : x.tag_name, x.tag_name === latest ? t('Latest version') : '', x.prerelease ? t('Pre-release') : '', have ? t('Installed') : '', o.why === 'checking' ? t('Still being checked') : '', date(x.published_at)];
      return { label: name, sub: words.filter(Boolean).join(' · '), focus: i === 0, pill: scanTag(have && !g.local ? haveFile(g) : nextFile(id, x.tag_name)), run: () => {
        if (have) return null;
        // A download can have started since the sheet opened.
        if (relBusy(id)) return toast(t('Close the game and wait for its downloads first.'), true);
        // So can a newer update have come: this row still installs the release it names.
        const offered = o.why === 'update' && updateOf(id) === x.tag_name;
        return offered ? updateGame(id) : startInstall(id, undefined, x.tag_name);
      } };
    };
    const items = shownRels(list, 10, g.tag, on).map(item);
    // The same pick as the desktop's chips, drawn as what choosing it shows.
    if (relChipsNeeded(list)) items.unshift({ label: on ? t('All Versions') : t('Stable Only'), icon: 'filter', run: () => setStableOnly(id, !on).then(() => versionsSheet(id)) });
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
    const updates = (window.plugUpdates ? window.plugUpdates() : []).map((r) => {
      const more = r.more && ((r.more.permissions || []).length || (r.more.sites || []).length);
      const sub = more ? tf('Version {v} is out. It wants to do more than this one.', { v: r.plugin.version }) : tf('Version {v} is out.', { v: r.plugin.version });
      const line = window.programLine ? window.programLine(r.plugin.id, r.program, true) : '';
      return `<button type="button" class="tv-item" data-f data-key="pupd:${esc(r.plugin.id)}" data-plug-upd="${esc(r.plugin.id)}"><span class="k"><span>${esc(tf('Update {name}', { name: r.plugin.name }))}<i class="plug-dot"></i></span><small>${esc([sub, line].filter(Boolean).join(' '))}</small></span><span class="tv-pill on">${esc(busy(r.plugin.id) || t('Update'))}</span></button>`;
    }).join('');
    // Under its plugin's row: the program it brings, to add, update or open.
    const program = (id) => {
      const d = window.programDo ? window.programDo(id) : null;
      if (!d) return '';
      const act = d.act === 'open' ? ` data-tvact="openprogram" data-id="${esc(d.game)}"` : d.act ? ` data-tvact="plugprogram" data-id="${esc(id)}"` : ' aria-disabled="true"';
      return `<button type="button" class="tv-item" data-f data-key="pprog:${esc(id)}"${act}><span class="k">${esc(d.label)}${d.note ? `<small>${esc(d.note)}</small>` : ''}</span></button>`;
    };
    const have = (S.plugins.plugins || []).map((p) => {
      const m = p.manifest;
      const notes = [window.plugWho ? window.plugWho(m.version, m.author, p.ours, p.checked) : m.version];
      if (!p.here) notes.push(t('This plugin isn\'t made for this system.'));
      else if (p.pulled && !p.enabled) notes.push(t('Turned off: RecompLauncher pulled this version.') + ' ' + p.pulled);
      // The player's own choice, as the desktop draws it: under All Off a line at the top of Installed says why none runs.
      const on = !!p.enabled;
      return `<button type="button" class="tv-item" data-f data-key="pl:${esc(m.id)}" data-plug-on="${esc(m.id)}"${p.here ? '' : ' disabled'}><span class="k">${esc(m.name)}<small>${esc(notes.join(' · '))}</small></span><span class="switch" aria-checked="${on}"></span></button>${program(m.id)}`;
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
      const sub = [window.plugWho ? window.plugWho(r.plugin.version, r.plugin.by, r.ours, true) : r.plugin.version, window.programLine ? window.programLine(r.plugin.id, r.program, false) : '', r.plugin.description].filter(Boolean).join(' · ');
      const off = !canGet || r.needs_newer;
      const act = canGet ? `<span class="tv-pill on">${esc(pill(r))}</span>` : '';
      // One that can't install now still takes focus, so a controller can read down a long list;
      // it has nothing to do when chosen.
      const does = off ? ' aria-disabled="true"' : ` data-plug-get="${esc(r.plugin.id)}"`;
      return `<button type="button" class="tv-item${off ? ' off' : ''}" data-f data-key="pget:${esc(r.plugin.id)}"${does}><span class="k">${esc(r.plugin.name)}<small>${esc(sub)}</small></span>${act}</button>`;
    };
    // Under the same headings as on the desktop.
    const get = window.plugByKind ? window.plugByKind(notHad, getItem, (k, name) => `<h4 class="tv-kindh" data-key="pkind:${k}">${esc(name)}</h4>`) : notHad.map(getItem).join('');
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
  // `where.dir`: the folder the program it brings goes to, which the player can change here.
  function plugAskTV(r, update, where = {}) {
    const e = r.plugin;
    const lines = update ? window.plugMoreLines(r) : window.plugListedLines(e, r.program);
    const on = S.plugins.all_off ? t('Every plugin is turned off now, so it stays off until you turn them back on.') : t('It\'s turned on once it\'s installed.');
    const intro = update ? tf('Version {v} also wants to:', { v: e.version }) : t('It can:');
    const brings = window.programLine(e.id, r.program, update);
    const folder = !update && !programOf(e.id) && window.programWith(e.id, r.program, false);
    if (folder) where.dir = where.dir || S.settings.library_dir || '';
    const comes = brings ? `<p class="tv-sh-p"><b>${esc(brings)}</b></p>` : '';
    const foot = update ? '' : `<p class="tv-sh-p">${esc(window.plugWho(e.version, e.by, r.ours, true))}</p><p class="tv-sh-p">${esc(on)}</p>`;
    const head = `<h3>${esc(update ? tf('Update {name}?', { name: e.name }) : tf('Install {name}?', { name: e.name }))}</h3><p class="tv-sh-p">${esc(intro)}</p><ul class="tv-sh-p plug-perms">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${comes}${foot}`;
    // Closing runs before the picked item, so the answer is read once both are done.
    return new Promise((done) => {
      let yes = false, change = false;
      const answer = async () => {
        if (!change) return done(yes);
        await window.pickProgramFolder(where);
        done(plugAskTV(r, update, where));
      };
      sheet('', [
        { label: update ? t('Update') : t('Install'), icon: 'down', run: () => { yes = true; } },
        ...(folder ? [{ label: t('Where it goes'), sub: where.dir, icon: 'openfolder', run: () => { change = true; } }] : []),
        { label: update ? t('Not Now') : t('Cancel'), icon: 'close', run: () => {} },
      ], 'tv-ask', head);
      TV.sheet.onClose = () => setTimeout(answer, 0);
    });
  }
  const VIEWS = { home: pageHome, library: pageLibrary, achievements: pageAchTV, discover: pageDiscover, soon: pageSoonTV, downloads: pageDownloads, settings: pageSettings, custom: pageCustom, about: pageAbout, storage: pageStorage, saves: pageSavesAll, plugins: pagePlugins };
  // A new page comes in with its entrance (`anim`, one of the tvx- rules in tv.css), except where the
  // web view draws on the processor: there it's simply there. Each row, tile and line coming in
  // moves on a layer of its own, which the processor paints and puts together on every frame: going
  // back to the Library drew about 20 frames a second.
  function entranceOf(anim) {
    if (!anim || cpuDraw()) return '';
    return ' tvx-' + anim;
  }
  // A game's rows on Downloads that only open it: downloading, building, didn't finish, Recent.
  function dlOwnRows(id) {
    const past = pastOnes().find((h) => h.id === id);
    return ['d:' + id, 'b:' + id, 'r:' + id].concat(past ? pastKey(past) : []);
  }
  // The game (or plugin) whose row on Downloads has this key. On the tab: the game whose row went while focus was
  // on it, until Recent has it or the player moves on.
  function dlGame(key) {
    if (key === 'tab:downloads') return TV.dlGone;
    const row = $$('.tv-dlrow', stage()).find((e) => e.dataset.key === key);
    return row && (row.dataset.goGame || row.dataset.plug);
  }
  // Where focus on Downloads goes when what it's on (`key`) goes away, best first; that itself while
  // it's still there. With none of these on the page it's the section's tab, never the page's first
  // item: that can be an update, and A pressed to open a game that just finished would start it.
  function dlAfter(key) {
    const keys = $$('.tv-dlrow', stage()).map((e) => e.dataset.key);
    const updates = keys.filter((k) => k.startsWith('u:') && k !== 'u:@launcher');
    if (key === 'u:@all') return [key].concat(updates.map((k) => 'd:' + k.slice(2)));
    if (key === 'u:@launcher') return [key];
    const id = dlGame(key);
    if (!id) return [];
    if (key === 'tab:downloads') return dlOwnRows(id);
    // The ones after it on the page, then the ones before it, the nearest first.
    const around = (list) => { const at = list.indexOf(key); return at < 0 ? [] : list.slice(at + 1).concat(list.slice(0, at).reverse()); };
    // An update that starts: on to the next game's, else to the download it became. Never on to the
    // launcher's own: a second press of A would close the launcher in the middle of the downloads.
    if (key.startsWith('u:')) return [key].concat(around(updates), 'd:' + id);
    const moving = keys.filter((k) => /^[db]:/.test(k));
    return [key, 'd:' + id, 'b:' + id].concat(around(moving), dlOwnRows(id));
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
    if (keep && android() && inLeft > 0) { TV.inWait = setTimeout(() => draw(true), inLeft + 20); return; }
    if (!keep) TV.inUntil = android() && !calm() ? performance.now() + 600 : 0;
    const prevKey = keep ? (focused() || {}).dataset?.key : null;
    // Downloads: under a sheet, it's the row the sheet goes back to that may have gone.
    const dlOn = keep && TV.view === 'downloads' ? (TV.sheet ? TV.sheet.prev : prevKey) : null;
    const dlOnGame = dlOn ? dlGame(dlOn) : null, dlNext = dlOn ? dlAfter(dlOn) : [];
    const prevScroll = keep ? TV.scrollY || 0 : 0;
    const v = TV.view;
    const lastGrids = [...LAZY.keys()];
    TV.backTo = TV.sheet || TV.parked ? null : prevKey || TV.focusKey;
    const html = v === 'game' ? pageGame(TV.arg) : v === 'shots' ? pageShots(TV.arg) : v === 'mods' ? pageMods(TV.arg) : v === 'gsettings' ? pageGameSettings(TV.arg) : v === 'gsaves' ? pageGameSaves(TV.arg) : v === 'player' ? pagePlayerTV(TV.arg) : (VIEWS[v] || pageHome)();
    for (const id of lastGrids) LAZY.delete(id);
    const anim = keep ? '' : TV.enter || 'in';
    if (!keep) TV.panelKey = null;
    TV.enter = null;
    let fresh = document.createElement('div');
    fresh.className = 'tv-stage' + entranceOf(anim);
    const old = stage();
    // A phone or tablet patches the page that's up in place when something changes (a download, the
    // list, a count): its pictures stay decoded and on screen. Building the whole page again made
    // every cover blink while the new copies decoded.
    const patch = keep && old && android() && !old.classList.contains('leaving');
    const still = patch && !TV.swap ? $$('.tv-parts > .still', old) : [];
    if (!patch) fresh.innerHTML = html;
    // A screenshot or a sheet that's open stays open across a redraw, and so does the prompt of a
    // control waiting for its key (bindSheet): the next key is still taken for it.
    const keepers = keep && old ? $$(':scope > .tv-viewer, :scope > .tv-sheet, :scope > .tv-capture', old) : [];
    // A new page comes in over the old one, which fades out under it (its bar and hints go at
    // once, so the new ones are simply there).
    for (const x of $$('.tv-stage.leaving', root)) x.remove();
    ambient();
    if (patch) {
      // A sheet or a screenshot open on it is set aside while the page is patched, then put back.
      for (const k of keepers) k.remove();
      morph(old, html);
      for (const p of still) p.classList.add('still');
      fresh = old;
    } else if (old && !keep && android() && !calm()) {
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
    fit();
    fitAll(root, '.tv-parts');
    TV.swap = false;
    if (keep) setScroll(prevScroll, true);
    requestAnimationFrame(() => window.tvRails && window.tvRails());
    movePill();
    moveTabPill(!keep);
    if (!keep || TV.view !== 'home') setTone(GAMEVIEWS.includes(v) ? TV.arg : v === 'home' ? TV.hero : v === 'library' ? libTone() : null);
    const pick = (k) => k && $(`.tv-stage:not(.leaving) > :not(.tv-sheet) [data-key="${CSS.escape(k)}"]`, root);
    // Where focus goes: back where it was, else the page's main button, its first item, or the
    // section's tab. If the page was still loading when it got the tab, its first item once it's there.
    // (The team's notes on top of Home are never where it starts, nor Update All on Downloads, where a
    // press too many would start every update. In the Library it's the first game, not the tabs over it.)
    // Looked for on the new page only: the one going away is still under it for a moment (a phone or
    // tablet fades the new one in over it), and focus put there was gone with it, nothing lit.
    const first = $('.tv-region .tv-btn.main[data-f]:not([disabled])', fresh) || $('.tv-region [data-f]:not([disabled]):not([data-key^="note:"]):not([data-key="u:@all"]):not([data-libtab]):not([data-tvact="getmore"])', fresh);
    // The game you were last on in the Library's Cover Flow or List.
    const lastOn = (S.settings.ui || {}).tv_view === 'list' ? TV.listId : TV.flowId;
    const dlTo = dlNext.find(pick);
    TV.dlGone = dlNext.length && !dlTo ? dlOnGame : null;
    if (TV.sheet && dlNext.length) TV.sheet.prev = dlTo || 'tab:downloads';
    let want = (TV.sheet && topSheet() && ($('[data-f].f', topSheet()) || $('[data-f]', topSheet()))) || (TV.parked && first) || pick(dlTo) || pick(prevKey) || (/^sb:/.test(prevKey || '') && barFrom()) || pick(TV.focusKey) || (TV.view === 'library' && lastOn && pick('L:' + lastOn)) || (dlNext.length ? null : first);
    TV.parked = false;
    if (!want) { want = $('.tv-tab.on', fresh) || $('.tv-back', fresh) || $('[data-f]', fresh); TV.parked = !dlNext.length; }
    // Lit by the page itself, on its first item: the player hasn't picked anything yet.
    const unmoved = keep ? TV.unmoved : want === first && !TV.focusKey && !lastOn;
    TV.focusKey = null;
    if (want) focus(want, true);
    flowFront(fresh);
    for (const g of $$('.tv-parts', fresh)) fitAll(g);
    TV.unmoved = unmoved;
    // A banner from the website's list counts its view once it's on screen.
    if (v === 'home') sponsWatch();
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
  // The games were measured (app.js measureGames): the Library sorted by size puts itself in order.
  // A player who hasn't moved yet stays at the top, on the new first game, instead of following the old one down.
  window.tvMeasured = () => {
    if (!TV.on || TV.view !== 'library') return;
    if (TV.unmoved && !TV.flying && !TV.scrollY) {
      focused()?.classList.remove('f');
      TV.flowId = TV.listId = null;
    }
    draw(true);
  };
  // Drawn now, so a page that can't be drawn says so to whoever asked (refresh.js).
  window.tvRedraw = () => { if (!$('.tv-boot', root)) draw(true); };
  // A game moved to another id (one added by link, now on the official list): the page on and
  // the pages behind it follow.
  window.tvRemap = (from, to) => {
    if (TV.arg === from) TV.arg = to;
    if (TV.hero === from) TV.hero = to;
    for (const b of TV.back) if (b.arg === from) b.arg = to;
  };
  // The page of Big Picture for a page of the desktop's: the parts of a game's page and of Settings
  // that have a page of their own here open that one.
  const TAB_PAGES = { settings: 'gsettings', saves: 'gsaves', mods: 'mods' };
  const SETTINGS_PAGES = { account: 'settings', plugins: 'plugins' };
  function pageFor(view, tab) {
    if (view === 'game') return TAB_PAGES[tab] || view;
    if (view === 'settings' && tab) return SETTINGS_PAGES[tab];
    return VIEWS[view] || GAMEVIEWS.includes(view) || view === 'player' ? view : undefined;
  }
  // `tab`: the part of the game's page or of Settings that was asked for (app.js go, openSettings).
  window.tvGoto = async (view, id, tab) => {
    if (!TV.on) return;
    // Still starting up: it goes there once the first page is in.
    if (TV.booting) { TV.pendingGo = [view, id, tab]; return; }
    const page = pageFor(view, tab), arg = id || null;
    if (!page) return toast(t('That page is in the desktop view.'));
    if (page === 'shots') await loadAllShots();
    if (page === TV.view && arg === TV.arg) draw(true);
    else go(page, arg);
    if (view === 'game' && tab === 'updates') versionsSheet(id);
  };

  // The Library's colours: Cover Flow's and List's follow the game you're on, the grids' are the launcher's.
  const libTone = () => ({ flow: TV.flowId, list: TV.listId })[(S.settings.ui || {}).tv_view] || null;
  const focused = () => $('.tv-stage:not(.leaving) [data-f].f', root);
  const r0 = (e) => e.getBoundingClientRect();

  // The row the player came to the Save bar from: Up goes back to it, and so does Save, which takes
  // the bar away.
  const barFrom = () => (TV.barFrom && $(`.tv-stage:not(.leaving) > :not(.tv-sheet) [data-key="${CSS.escape(TV.barFrom)}"]`, root)) || null;
  function focus(el, instant) {
    if (!el) return;
    TV.unmoved = false;
    const old = focused();
    if (el.closest('.tv-setbar') && old && !old.closest('.tv-setbar')) TV.barFrom = old.dataset.key;
    if (old && old !== el) { old.classList.remove('f'); old.closest('.tv-cell')?.classList.remove('lit'); }
    el.classList.add('f');
    el.closest('.tv-cell')?.classList.add('lit');
    growGrid(el);
    edBar(el);
    if (TV.view === 'downloads' && !el.closest('.tv-sheet')) dlHintBar(el);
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
    // On the Save bar, the panel stays on the setting the player came from.
    if (TV.view === 'gsettings' || setView()) setPanel((el.closest('.tv-setbar') && barFrom()) || el);
    if (el.classList.contains('tv-fcase')) { flowLayout(el, instant); settle(el, libAppOf(el.dataset.hero), instant); return; }
    if (el.classList.contains('tv-lrow')) { listFollow(el); settle(el, libAppOf(el.dataset.hero), instant); }
    keepInView(el, instant);
    conTipSide(el);
  }
  // A game page's first chip: its console, or the line of a game in several editions or a pack on
  // several consoles, a focus stop whose list opens above it.
  function conChip(a) {
    const edLine = consoleLine(a, 'tv-con', '', { page: true, tv: true });
    if (edLine) return `<span class="k k1 tv-edchip" data-f data-key="g-consoles">${edLine}</span>`;
    const conName = consoleHTML(a, consolesOf(a));
    return conName ? `<span class="k k1" style="--c:${consoleColor(oneConsole(a))}">${conName}</span>` : '';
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
        const sl = o.slider, pct = Math.max(0, Math.min(100, ((slideAt(sl) - sl.min) / ((sl.max - sl.min) || 1)) * 100));
        html = `<span class="k">${esc(o.applies ? t('Setting') : t('Not used right now'))}</span><h3>${esc(o.label)}</h3>
          <div class="val">${svg('chevL', 34)}<b>${esc(sl.value)}</b>${svg('chevR', 34)}</div>
          <div class="tv-slbar"><i style="width:${pct.toFixed(1)}%"></i></div><p>${esc(o.help)}</p>`;
      } else
      html = `<span class="k">${esc(o.applies ? t('Setting') : t('Not used right now'))}</span><h3>${esc(o.label)}</h3>
        <div class="val">${svg('chevL', 34)}<b>${esc(optionValue(o))}</b>${svg('chevR', 34)}</div>
        <div class="dots">${o.choices.map((c, i) => `<i class="${o.own == null && i === o.current ? 'on' : ''}" title="${esc(c)}"></i>`).join('')}</div><p>${esc(optionHelp(o))}</p>`;
    } else if (el.dataset.key === 'gs:copy') {
      const gone = copyNotNeeded(TV.arg);
      html = `<span class="k">${esc(su.program ? t('Files') : t('Your copy'))}</span><h3>${esc((su.status ? su.status.ready : su.copy) ? t('Set up') : t('Not set up yet'))}</h3><p>${esc(su.copy || (gone ? copyGoneText(TV.arg) : su.program ? t('Choose the files it needs') : su.needs) || '')}</p>`;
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
      html = `<span class="k">${esc(t('Setting'))}</span><h3>${esc(kEl ? kEl.firstChild.textContent : '')}</h3>${segs.length ? `<div class="val">${svg('chevL', 34)}<b>${esc(val)}</b>${svg('chevR', 34)}</div><div class="dots">${segs.map((x) => `<i class="${x.classList.contains('on') ? 'on' : ''}"></i>`).join('')}</div>` : val ? `<div class="val solo"><b>${esc(val)}</b></div>` : ''}<p>${esc(($('small', el) || {}).textContent || '')}</p>${el.dataset.note ? aloneLine(el.dataset.note) : ''}`;
    } else {
      const kEl = $('.k', el);
      const what = el.dataset.key === 'gs:__look' ? t('Shader') : t('Button');
      html = `<span class="k">${esc(what)}</span><h3>${esc(kEl ? kEl.firstChild.textContent : '')}</h3><p>${esc(($('small', el) || {}).textContent || '')}</p>`;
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
        const w = Math.round(c.clientWidth * (window.devicePixelRatio || 1) * (TV.k || 1));
        if (c.width !== w) { c.width = w; c.height = Math.round(w * 9 / 16); }
        Looks.draw(c, img, li.look || '', li.amount, li.lines);
      });
    }
  }

  // The region scrolls up and down; rows slide sideways.
  // How far the page scrolls: to its end and 40 px past it, so its last row clears the bottom edge.
  // A page that fits doesn't scroll at all: Cover Flow is exactly as tall as the region, and the
  // 40 px added to it gave it a scroll and a rail with nothing to scroll to.
  const scrollMax = (sc, reg) => (sc.scrollHeight <= reg.clientHeight ? 0 : sc.scrollHeight - reg.clientHeight + 40);
  // A slim rail at the page's right edge: where you are in a long page (a controller can't drag
  // it, so it only shows the place). Not on Home, which moves row by row, nor on a page that fits.
  function rail(y) {
    const sc = $('.tv-stage:not(.leaving) #tv-scroll', root) || $('#tv-scroll', root);
    if (!sc) return;
    const reg = sc.parentElement, H = reg.clientHeight, max = scrollMax(sc, reg), total = H + max;
    let r = $(':scope > .tv-rail', reg);
    if (TV.view === 'home' || !max) { if (r) r.hidden = true; return; }
    if (!r) { r = document.createElement('div'); r.className = 'tv-rail'; r.setAttribute('aria-hidden', 'true'); r.innerHTML = '<i></i>'; reg.append(r); }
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
    const max = heldMax != null ? heldMax : scrollMax(sc, reg);
    y = Math.max(0, Math.min(max, y));
    TV.scrollY = y;
    if (heldMax != null) instant = false;
    if (instant) sc.style.transition = 'none';
    rail(y);
    keepNearbyCovers(sc, y, instant);
    sc.style.transform = `translateY(${-y}px)`;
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
    if (instant) requestAnimationFrame(() => { if (heldMax == null) sc.style.transition = ''; });
    const hero = $('#tv-hero', root);
    if (hero) hero.style.opacity = y > 60 ? '0' : '1';
    const down = $('.tv-down', root);
    if (down) down.style.opacity = y > 60 ? '0' : '';
  }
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
      if (instant) r.style.transition = 'none';
      r.style.transform = `translateX(${-x}px)`;
      if (instant) requestAnimationFrame(() => { r.style.transition = ''; });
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
    if (!TV.sheet) TV.dlGone = null;
    const cur = focused();
    const scope = (TV.sheet && topSheet()) || stage();
    const all = $$('[data-f]', scope).filter((e) => (!e.disabled || e === cur) && !e.closest('.tv-sheet.out'));
    if (!cur) { if (all[0]) focus(all[0]); return; }
    // Within a row, left and right go to the neighbour wherever it has slid to.
    if (dir === 'up' && cur.closest('.tv-setbar') && barFrom()) return focus(barFrom());
    const rowEl = cur.closest('.tv-row, .tv-acts, .tv-shots, .tv-nav, .tv-setbar');
    if (rowEl && (dir === 'left' || dir === 'right')) {
      const items = $$('[data-f]', rowEl).filter((e) => !e.disabled);
      const n = items[items.indexOf(cur) + (dir === 'right' ? 1 : -1)];
      if (n) return focus(n);
      if (rowEl.classList.contains('tv-row') || rowEl.classList.contains('tv-nav') || rowEl.classList.contains('tv-acts') || rowEl.classList.contains('tv-setbar')) return;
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
    // Downloads: up from a part's first row stops at its heading's button (Update All). It sits at the
    // right end, so the row above the heading could be the nearer one.
    const headed = dir === 'up' && !TV.sheet && cur.matches('.tv-dlrow:first-child');
    const headBtn = headed && $('[data-f]', cur.parentElement.previousElementSibling);
    if (headBtn) return focus(headBtn);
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
    // Into the Save bar: on Save, whichever of its buttons is nearer.
    if (best.closest('.tv-setbar') && !cur.closest('.tv-setbar')) best = $('[data-key="sb:save"]', best.parentElement);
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

  // The game a page is about: from the catalog, or an installed one the catalog no longer has.
  const pageApp = (id) => byId(id) || (S.library[id] ? libApp(S.library[id]) : null);
  function go(view, arg, opts = {}) {
    if (view === 'game' && isComing(arg)) return go('downloads');
    // One the catalog doesn't have (another player's showcase, an old unlock) has no page to open.
    if (view === 'game' && S.cat && !pageApp(arg)) return toast(t('This recomp isn\'t listed anymore.'), true);
    // A sheet left open doesn't follow to the next page.
    if (TV.sheet) { sheetGone(); for (const sh of $$('.tv-sheet', root)) sh.remove(); }
    TV.back.push({ view: TV.view, arg: TV.arg, key: (opts.fly && opts.fly.key) || (focused() || {}).dataset?.key, y: TV.scrollY, fly: opts.fly || null });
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
      const out = !android() || touchHere();
      return sheet(out ? t('Leave Big Picture mode') : t('Quit RecompLauncher'), [
        ...(out ? [{ label: t('Leave Big Picture mode'), sub: android() ? t('The phone layout, for playing with your fingers') : t('Back to the desktop view, for mouse and keyboard'), icon: 'chevL', run: () => leave() }] : []),
        { label: t('Quit RecompLauncher'), icon: 'close', run: () => invoke('quit_launcher').catch(fail) },
        { label: t('Cancel'), icon: 'check', run: () => {} },
      ]);
    }
    TV.view = b.view; TV.arg = b.arg; TV.focusKey = b.key;
    TV.enter = b.fly && !calm() ? 'thruback' : 'back';
    draw();
    if (b.y) { setScroll(b.y, true); const f = focused(); if (f) keepInView(f, true); }
    if (b.fly) requestAnimationFrame(() => flyBack(b.fly));
    // Back from signing in, say: the page stands as it was, and is read again.
    if (TV.view === 'gsaves') loadGameSaves(TV.arg);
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

  async function dropSavesFolder(id, template) {
    try { S.library[id] = await invoke('saves_remove_place', { id, template }); } catch (e) { return fail(e); }
    return loadGameSaves(id);
  }

  async function activate(el) {
    if (!el || el.disabled) return;
    // With a sheet open, only what's on it can be picked.
    if (TV.sheet && !el.closest('.tv-sheet')) return;
    if (el.dataset.sheet !== undefined) { const it = TV.sheet && TV.sheet.items[Number(el.dataset.sheet)]; if (!(TV.sheet && TV.sheet.keep)) closeSheet(); TV.calm = performance.now() + 300; if (it && it.run) { sfx('select'); await it.run(); } return; }
    if (el.dataset.tab) return switchTo(el.dataset.tab, 'in');
    if (el.dataset.libtab) {
      if (TV.libTab === el.dataset.libtab) return;
      sfx('select');
      TV.libTab = el.dataset.libtab; TV.focusKey = el.dataset.key;
      return draw(true);
    }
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
    if (el.dataset.toggle === 'share_usage' || el.dataset.toggle === 'share_stats') { sfx('select'); await turnSharing(el.dataset.toggle); draw(true); return; }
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
    if (MAIN_DO[act]) { sfx('select'); return MAIN_DO[act](id); }
    switch (act) {
      case 'selfupdate': sfx('select'); return selfUpdate();
      case 'dl-update': sfx('select'); return updateGame(id).then(() => draw(true));
      case 'dl-again': sfx('select'); return downloadAgain(id).then(() => draw(true));
      case 'dl-update-all': sfx('select'); updateAllGames(); return draw(true);
      case 'page': return go('game', id);
      case 'player': if (window.achTV && window.achTV.isMine(id)) return go('achievements'); return go('player', id);
      case 'pv-report': sfx('open'); return reportPlayerTV(id);
      case 'pv-again': window.achTV.again(id); return draw(true);
      case 'ach-hide': sfx('select'); return window.achTV.hideUnlocked(el.getAttribute('aria-checked') !== 'true');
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
          { label: t('Sign out'), sub: onThis(t('Your saves stay on this PC'), t('Your saves stay on this device')), icon: 'user', run: () => window.signOut && window.signOut() },
        ]);
      case 'versions': return pickVersion(id);
      case 'xfollow': { const f = window.followLink(byId(id)); if (f) { sfx('select'); invoke('open_url', { url: f }).catch(fail); } return; }
      case 'follow': { const d = devOf(byId(id)); if (d) { sfx('select'); await toggleFollow(d.slug); draw(true); } return; }
      case 'shots': await loadAllShots(); return go('shots', id);
      case 'mods': return go('mods', id);
      case 'gsettings': return go('gsettings', id);
      case 'notex': sfx('back'); return closeNote(el.dataset.n).then(() => draw(true));
      case 'noteurl': { const u = httpsOnly(el.dataset.url); return u ? invoke('open_url', { url: u }).catch(fail) : null; }
      // Home's info boxes and banners, from the website's list.
      case 'hbgo': return tvHomeBoxGo(id);
      case 'hbclose': return tvHomeBoxClose(id);
      case 'romadd': sfx('select'); await addRomFolder(); return draw(true);
      case 'spgo': { const n = Number(id); if (!n) return; sfx('select'); return invoke('open_url', { url: `${SITE}/api/spons.php?go=${n}` }).catch(fail); }
      case 'pick-copy': sfx('select'); return tvSetup(id);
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
      case 'bindreset': sfx('select'); return changeSetting(id, { kind: 'defaults', setting: el.dataset.k });
      case 'set-save': sfx('select'); return saveGameSettings(id);
      case 'set-discard': sfx('back'); return discardGameSettings(id);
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
      case 'plugprogram': sfx('select'); return window.getProgram(id);
      case 'openprogram': return go('game', id);
      // From the Library's tab of a kind: Get Plugins at that kind's heading.
      case 'getmore': {
        const row = (S.plugCat.plugins || []).find((r) => r.kind === el.dataset.k && r.plugin.version && !r.installed);
        TV.focusKey = row ? 'pget:' + row.plugin.id : 'pkind:' + el.dataset.k;
        if (window.plugLoadCatalog) window.plugLoadCatalog(true);
        return go('plugins');
      }
      case 'steamsync': sfx('select'); return window.steamSync && window.steamSync(false);
      // Redrawn after: Keep Steam in Sync may have turned off.
      case 'steamremove': sfx('select'); if (window.steamRemoveAll) await window.steamRemoveAll(); return draw(true);
      // Not Now takes the notice off the page; the other two go on to their own question or download.
      case 'notice': return noticeActTV(id, el.dataset.what, el.dataset.to);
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
          ...(canUninstall(id) ? [{ label: t('Uninstall'), sub: onThis(t('Take it off this PC'), t('Take it off this device')), icon: 'bin', cls: 'danger', run: () => tvUninstall(id) }] : []),
          ...folderItem(id),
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
        const spot = TV.saves[id].spots[Number(el.dataset.spot)], can = spotActs(spot, TV.saves[id]);
        const off = { label: t('Take Off the List'), icon: 'bin', run: () => dropSavesFolder(id, spot.template) };
        return sheet(t('Where it saves'), [can.open && open, can.change && change, can.remove && off].filter(Boolean));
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
        const del = { label: t('Delete from the cloud'), sub: onThis(t('Gone from your account for good. Copies on this PC stay.'), t('Gone from your account for good. Copies on this device stay.')), icon: 'bin', cls: 'danger', run: async () => { if (await deleteCloudSave(id, cv)) loadGameSaves(id); } };
        const head = `<h3>${esc(t('Restore this save?'))}</h3><p class="tv-sreq-p">${esc(t(RESTORE_HELP))}</p>`;
        return sheet('', [
          { label: t('Keep what\'s there'), sub: t('Nothing changes'), icon: 'chevL', run: () => {} },
          { label: t('Restore it'), icon: 'history', run: async () => { await restoreSave(id, name, v); loadGameSaves(id); } },
          ...(cv ? [del] : []),
        ], 'sreq', head);
      }
    }
    if (el.dataset.goGame) {
      // A tile grows into the page; buttons and list items just go there.
      if (!isComing(el.dataset.goGame) && el.matches('.tv-fcase, .tv-poster, .tv-card, .tv-dk')) return fly(el, el.dataset.goGame);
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
  // The text field the controller is on in a dialog, if it's on one that can be typed in.
  const TEXT_FIELD = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="password"]';
  function textIn(box) {
    const lit = $('.pad-focus', box) || document.activeElement;
    return lit && box.contains(lit) && lit.matches(TEXT_FIELD) && !lit.disabled && !lit.readOnly ? lit : null;
  }
  // A dialog from the desktop view (one without a sheet of its own): the desktop's own controller
  // handling moves the highlight between its buttons, switches and lists, so every choice in it
  // can be picked, not just its main button.
  function dialogTook(name) {
    const dlg = [...document.querySelectorAll('.scrim')].pop();
    if (dlg) dialogPad(dlg, name);
    return !!dlg;
  }
  window.dialogTook = dialogTook;
  function dialogPad(dlg, name) {
    // A list open over it (a drop-down's choices) has the controller first, and B closes only that.
    const list = $$('.menu', document).pop();
    const field = name === 'a' && textIn(list || dlg);
    // The phone layout has the phone's own keyboard.
    if (field) { if (TV.on) typeInto(field); else field.focus(); return; }
    if (list && window.deskPad) { window.deskPad(name); return; }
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
    if (window.osk.press(name)) return true;
    // A dialog on top (Restart Steam, Switch games): the d-pad moves between its choices, A picks,
    // B closes it. The newest one, when one opened another.
    if (dialogTook(name)) return true;
    if (startTook()) return true;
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
        // On Downloads, Y checks every game and RecompLauncher for updates.
        if (TV.view === 'downloads') { sfx('select'); checkAll(); break; }
        if (settingsBar()) { sfx('select'); saveGameSettings(TV.arg); break; }
        const id = cur && (cur.dataset.hero || cur.dataset.goGame || (cur.closest('.tv-hero') && TV.hero));
        if (id && TV.view !== 'game') {
          // From Home's big picture, the camera flies into that game's cover in the row below.
          const from = cur.matches('.tv-dk, .tv-poster, .tv-fcase, .tv-card') ? cur : $(`.tv-dk[data-dock="${CSS.escape(id)}"]`, stage());
          if (from && !isComing(id)) fly(from, id); else go('game', id);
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
    // The phone layout and its Big Picture ask with the desktop's dialogs too.
    if (!TV.on && window.phoneOn && window.phoneOn() && dialogTook(b)) return;
    const pb = !TV.on && phoneBp();
    if (pb && pb.on()) return void pb.pad(b, kind);
    // Android, the phone layout up: it asks whether to switch to the controller view, switches, or
    // keeps the phone view and moves around it with the controller (Settings, When a Controller Connects).
    if (!TV.on && android() && window.phonePad && window.phoneOn && window.phoneOn()) return void window.phonePad(b, kind);
    if (pb) {
      if (b !== 'menu-hold') pb.enter(true);
      return;
    }
    if (!TV.on) {
      // Android: a controller in use is Big Picture mode.
      if (android()) { enter(); return; }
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
  // The on-screen keyboard's two extras (pads.rs): a button held down, and LT let go.
  function padHeld(b) {
    if (!window.osk.isOpen()) return;
    if (window.stirred) window.stirred();
    window.osk.held(b);
  }
  // Only presses sent to this window (the quick menu over a game gets its own).
  const ownListen = ((w) => (w && typeof w.listen === 'function' ? w.listen.bind(w) : T.event.listen))(T.webviewWindow && T.webviewWindow.getCurrentWebviewWindow && T.webviewWindow.getCurrentWebviewWindow());
  ownListen('pad-held', ({ payload }) => padHeld(payload.b));
  ownListen('pad-up', ({ payload }) => window.osk.up(payload.b));
  ownListen('pad', ({ payload }) => {
    if (typeof payload === 'string') pad(payload); else pad(payload.b, payload.kind);
  });
  const STD = { 0: 'a', 1: 'b', 2: 'x', 3: 'y', 4: 'lb', 5: 'rb', 6: 'lt', 7: 'rt', 8: 'view', 9: 'menu', 10: 'ls', 11: 'rs', 12: 'up', 13: 'down', 14: 'left', 15: 'right', 16: 'guide' };
  const held = {};
  const menuAt = {};
  let menuMissed = false;
  let rep = { b: null, t: 0, n: 0 };
  // What repeats while it's held, as in the core (pads.rs): a direction, and for the on-screen keyboard
  // its delete and the two that move in the text.
  const DIRS = ['up', 'down', 'left', 'right'];
  const repeats = (b) => DIRS.includes(b) || (window.osk.isOpen() && window.osk.REPEATS.includes(b));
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
  let polling = false;
  function padsChanged() {
    if (polling || leaveToCore() !== false || !navigator.getGamepads) return;
    polling = true;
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
  function pollPads() {
    if (leaveToCore() !== false || !navigator.getGamepads) { polling = false; leftToCore(); return; }
    setTimeout(pollPads, document.hasFocus() && !S.away ? (TV.on ? 16 : 33) : 500);
    // A Menu hold counts only if it's watched whole, like the core's: while the window isn't reading
    // (no focus, minimized, a game reading the controller) it sees no press start or end, so it
    // starts over, and a Menu already down when it reads again isn't timed.
    if (!document.hasFocus() || S.away || (S.running.size && !padBack)) { for (const k in menuAt) delete menuAt[k]; menuMissed = true; return; }
    const seen = new Set();
    for (const gp of navigator.getGamepads()) {
      if (!gp) continue;
      seen.add(gp.index);
      const kind = /054c|sony|dualsense|playstation|wireless controller/i.test(gp.id) ? 'ps' : /057e|nintendo|pro controller|joy-con/i.test(gp.id) ? 'nintendo' : /28de|valve|steam/i.test(gp.id) || S.deck ? 'steam' : 'xbox';
      const now = {};
      // Buttons go by what's printed on them: on a Nintendo pad A is on the right, B at the bottom.
      const nin = kind === 'nintendo' ? { 0: 'b', 1: 'a', 2: 'y', 3: 'x' } : {};
      gp.buttons.forEach((bt, i) => { const k = nin[i] || STD[i]; if (k && bt.pressed) now[k] = 1; });
      const [ax, ay] = [gp.axes[0] || 0, gp.axes[1] || 0];
      // The stick counts once it has been seen resting near the middle (a wheel or a worn stick
      // that sits pushed all the way doesn't scroll on its own).
      const rk = gp.index + ':' + gp.id;
      if (Math.abs(ax) < 0.3 && Math.abs(ay) < 0.3) rested[rk] = true;
      if (S.settings.pad_stick !== false && rested[rk]) { if (ax < -0.6) now.left = 1; if (ax > 0.6) now.right = 1; if (ay < -0.6) now.up = 1; if (ay > 0.6) now.down = 1; }
      const k = gp.index;
      if (afresh) { held[k] = now; continue; }
      held[k] = held[k] || {};
      padAt = gp.timestamp || performance.now();
      for (const b of Object.keys(now)) if (!held[k][b]) { pad(b, kind); if (repeats(b)) rep = { b, t: performance.now(), n: 0 }; if (b === 'menu' && !menuMissed) menuAt[k] = performance.now(); }
      // Menu held for a second or two and let go switches the view, as in the core (pads::MenuHold):
      // not while it's held, since holding Start for 3 seconds turns some controllers off.
      if (!now.menu && k in menuAt) { const t = performance.now() - menuAt[k]; delete menuAt[k]; if (t > 900 && t < 2500) pad('menu-hold', kind); }
      if (rep.b && now[rep.b] && performance.now() - rep.t > 400 + rep.n * 120) { rep.n++; padAt = 0; if (DIRS.includes(rep.b)) pad(rep.b, kind); else padHeld(rep.b); }
      if (rep.b && !now[rep.b]) rep.b = null;
      if (held[k].lt && !now.lt) window.osk.up('lt');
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

  // Typing on a PC's keyboard in a field of a dialog: the keys are the field's own there, not Big Picture's
  // (X, Y, Q and E are buttons elsewhere). Up, down and Esc still move through the dialog and close it.
  const FIELD_KEYS = ['Backspace', 'Delete', 'Home', 'End', 'ArrowLeft', 'ArrowRight', 'Enter'];
  function typesInField(e) {
    if (!e.target.matches || !e.target.matches(TEXT_FIELD) || !e.target.closest('.scrim, .menu')) return false;
    // On Android a controller's buttons come as arrows and Enter too.
    return e.key.length === 1 || e.key === 'Backspace' || (!android() && FIELD_KEYS.includes(e.key));
  }
  // Android sends a controller's D-pad, A and B as keys too: those stay presses while the on-screen
  // keyboard is up, counted once (keyTwin below), or one press would move two keys.
  const PADS_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape'];
  const padsKey = (e) => android() && padHere() && PADS_KEYS.includes(e.key);
  // F11 switches between the desktop view and Big Picture mode.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'F11' || e.repeat || document.querySelector('.oob')) return;
    e.preventDefault();
    if (TV.on) leave(); else enter();
  }, true);
  // The keys last pressed on a page. One held down since before that (it opened Big Picture, or ended
  // the start scene) repeats without pressing anything, whatever else is pressed meanwhile.
  const pageKeys = new Set();
  document.addEventListener('keydown', (e) => {
    const onPage = TV.on && !starting();
    if (!e.repeat && onPage) pageKeys.add(e.key);
    if (!e.repeat && !onPage) pageKeys.delete(e.key);
    if (!TV.on) return;
    const stale = e.repeat && !pageKeys.has(e.key);
    if (stale && window.osk.isOpen()) { e.preventDefault(); e.stopPropagation(); return; }
    if (!padsKey(e) && window.osk.key(e)) return;
    if (typesInField(e)) return;
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', ' ': 'a', Escape: 'b', Backspace: 'b', q: 'lb', e: 'rb', PageUp: 'lb', PageDown: 'rb', x: 'x', y: 'y', F10: 'menu' };
    const n = map[e.key];
    if (!n) return;
    e.preventDefault();
    e.stopPropagation();
    if (stale) return;
    if (keyTwin(e, n)) return;
    root.classList.add('mouse-off');
    press(n);
  }, true);

  root.addEventListener('mousemove', () => root.classList.remove('mouse-off'));
  // Where the last press began (see the dimmed page beside a pop-up, below).
  root.addEventListener('pointerdown', (e) => { TV.pressedOn = e.target; }, true);
  root.addEventListener('click', (e) => {
    // The dimmed page beside a pop-up (Options, Sort, a list of choices): a click or tap there closes
    // it, just as B or Esc do, so a mouse or a finger alone can always get out of one, as on the
    // desktop. Only when pressed there too: a press on a choice, dragged off to call it off, isn't one.
    // And only beside a panel: the setup screen and the file browser fill the screen.
    const beside = TV.sheet && e.target === topSheet() && TV.pressedOn === e.target;
    if (beside && $(':scope > .tv-sheet-in', e.target)) { e.stopPropagation(); return press('b'); }
    const fk = e.target.closest('.tv-fake[data-hact]');
    if (fk) { e.stopPropagation(); const id = fk.dataset.id; if (fk.dataset.hact === 'page') { const d = $(`.tv-dk[data-dock="${CSS.escape(id)}"]`, stage()); return d ? fly(d, id) : go('game', id); } const m = mainItem(libAppOf(id)); return m ? m.run() : go('game', id); }
    const el = e.target.closest('[data-f]');
    if (!el) return;
    if (el.matches('.tv-fcase') && !el.classList.contains('f')) { e.stopPropagation(); return focus(el); }
    e.stopPropagation();
    if (!el.classList.contains('f')) focus(el);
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

  // A click or tap while Big Picture starts ends the start scene, as a button does.
  root.addEventListener('click', (e) => {
    if (!startTook()) return;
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
  function listenForPads() {
    if (window.__RL_OS__ !== 'android') return;
    addEventListener('gamepadconnected', () => {
      if (!android() || TV.on || !window.phoneOn || !window.phoneOn()) return;
      if (window.phonePadHello) return window.phonePadHello();
      if (phoneBp()) phoneBp().enter(true); else enter();
    });
    addEventListener('gamepaddisconnected', () => {
      if (!android() || padHere()) return;
      if (TV.on) leave();
      else if (phoneBp()) phoneBp().padGone();
    });
  }
  listenForPads();

  // Keep the pages current while things happen elsewhere.
  let redraw = 0;
  const soon = () => { if (!TV.on || TV.booting || $('.tv-boot', root)) return; clearTimeout(redraw); redraw = setTimeout(() => draw(true), 120); };
  window.tvSoon = soon;
  onInstall(({ payload: p }) => { if (['done', 'error', 'cancelled', 'prepare', 'queued', 'unpack', 'clone', 'verify', 'installing', 'backup', 'paused'].includes(p.phase) || (p.phase === 'download' && !TV.dl[p.id])) { TV.dl[p.id] = p.phase === 'download'; setTimeout(soon, 300); } });
  // A logo that doesn't load becomes the name, sized to fit.
  root.addEventListener('error', (e) => { if (e.target && e.target.classList && e.target.classList.contains('tv-logo')) setTimeout(fitAll, 0); }, true);
  T.event.listen('game', () => setTimeout(soon, 300));
  T.event.listen('screenshot', () => setTimeout(soon, 400));
  // A session's copy was made, or a save went up or came down, while a game's saves are open.
  T.event.listen('saves', () => { if (TV.on && TV.view === 'gsaves') loadGameSaves(TV.arg); });
  setInterval(() => { const c = $('#tv-clock', root); if (c) c.textContent = clock(); }, 20000);
})();
