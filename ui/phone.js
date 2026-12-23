// The phone app: the Android launcher without a controller. An app made for fingers, upright or
// sideways: tabs that swipe, a floating menu, a game's page that its cover flies into, sheets that
// pull down. With a controller it's Big Picture mode (tv.js): pressing a button on a controller
// switches to it, and when the last controller goes, it comes back here.
//
// How it's drawn: the frame (tabs, menu, layers) is built once. Each tab keeps its own page and
// its place; a change (a download ticking, a game installed) patches the pages in place with
// morph(), so covers stay, nothing blinks and nothing jumps under the finger. Everything is laid
// out at one design size and scaled to the screen (see fit()).
(function () {
  // Android and iOS only. On Windows, Linux and Mac nothing here runs: no listener, timer or event of
  // the phone layout is there to empty the desktop's Saves list or ask for achievements twice (droid.js).
  if (window.__RL_OS__ !== 'android' && window.__RL_OS__ !== 'ios') return;
  const IOS = window.__RL_OS__ === 'ios';
  const root = document.getElementById('phone');
  if (!root) return;
  // iOS: 'iPhone' or 'iPad', for words that name the device (Android's say "phone"). The launcher
  // says it's iOS; which of the two is the web view's to say: an iPhone's always says iPhone, an
  // iPad's says iPad or, asking for desktop pages, Mac.
  const DEVICE = !IOS ? '' : /iPhone|iPod/.test(navigator.userAgent) ? 'iPhone' : 'iPad';
  if (IOS) window.iosDevice = DEVICE;

  // iOS: games go inside the launcher, like on any other system (ios.js). `hands`: the player has
  // AltStore or SideStore install them instead, each an app of its own on the Home Screen. The
  // launcher can't see those: not their downloads, when they're played, or whether they're there.
  const hands = () => IOS && window.iosGames.hands();
  const inside = (id) => IOS && !!(S.library[id] || {}).inside;
  // What the launcher teaches there (ios-learn.js), while it's how games work on this device.
  const LEARN = IOS ? window.iosLearn : null;
  const teaches = () => !!LEARN && LEARN.on();

  // ---------- what the player chose (kept with the settings) ----------
  const TABS = { home: N_('Home'), catalog: N_('Catalog'), library: N_('Library'), downloads: N_('Downloads'), saves: N_('Saves'), ach: N_('Achievements'), soon: N_('Coming Soon'), settings: N_('Settings') };
  const TAB_SHORT = { soon: N_('Soon'), ach: N_('Trophies') };
  const PAD_MODES = ['ask', 'bp', 'phone'];
  const PAD_NAMES = { ask: N_('Ask'), bp: N_('Controller View'), phone: N_('Phone View') };
  // Catalog's order (Sort), in the phone layout and its Big Picture mode alike, kept for next time.
  const SORTS = [['popular', N_('Popular')], ['new', N_('Newest')], ['updated', N_('Recently Updated')], ['played', N_('Most Played')], ['az', N_('Alphabetical')]];
  const sortName = (k = pref.sort()) => t((SORTS.find((s) => s[0] === k) || SORTS[0])[1]);
  function sortList(list, k = pref.sort()) {
    const out = [...list];
    if (k === 'new') return out.sort(byNew);
    if (k === 'updated') return out.sort(byUpdated);
    if (k === 'played') return out.sort((x, y) => (Number(y.players) || 0) - (Number(x.players) || 0) || byDl(x, y));
    if (k === 'az') return out.sort((x, y) => x.name.localeCompare(y.name));
    return out.sort(byDl);
  }
  const TABS_FIRST = ['home', 'catalog', 'library', 'saves', 'settings'];
  // iOS: a game's saves aren't copied yet and its downloads are in the Library, so those two tabs
  // aren't offered there; Achievements takes the place of Saves.
  const IOS_TABS_FIRST = ['home', 'catalog', 'library', 'ach', 'settings'];
  if (IOS) { delete TABS.saves; delete TABS.downloads; }
  // Home and Settings can't be taken off the menu: one is the way in, the other the way to put tabs back.
  const TABS_FIXED = ['home', 'settings'];
  // A tab taken off the menu still opens from a link to it (Account's Saves and Achievements), as
  // a page over the tabs. The Library's panes swipe, so it isn't one.
  const TAB_PAGES = ['saves', 'ach'];
  const asPage = (k) => TAB_PAGES.includes(k) && !pref.tabs().includes(k);
  // Display size: a step either side of the design, named by how big it draws. A step further
  // (80% and 122%) was too small to use, or pushed the menu off the bottom of the screen: a size
  // saved as one of those is the nearest step.
  const SIZES = { s: 0.9, m: 1, l: 1.1 };
  const SIZE_KEYS = ['s', 'm', 'l'];
  const SIZE_LABELS = ['90%', '100%', '110%'];
  const sizeKey = (k, first = 'm') => (SIZES[k] ? k : k === 'xs' ? 's' : k === 'xl' ? 'l' : first);
  const THEMES = ['dark', 'oled', 'light'];
  const ui = () => (S.settings && S.settings.ui) || {};
  const pref = {
    tabs: () => { const t0 = (ui().phone_tabs || []).filter((k) => TABS[k]); return t0.length >= 3 ? Object.keys(TABS).filter((k) => t0.includes(k)) : IOS ? IOS_TABS_FIRST : TABS_FIRST; },
    labels: () => ui().phone_labels !== false,
    haptics: () => ui().phone_haptics !== false,
    // An iPhone starts a step smaller: at 100% everything drew too big on its screen.
    size: () => sizeKey(ui().phone_size, IOS ? 's' : 'm'),
    // Big Picture has its own size, and its own look: Phone (made for this screen) or Full (the
    // big-screen one tablets and PCs have). Unset, the device decides (app.js droidPhone).
    bpSize: () => sizeKey(ui().phone_bp_size),
    bpStyle: () => (ui().bp_style === 'full' ? 'full' : ui().bp_style === 'phone' ? 'phone' : window.droidPhone && !droidPhone() ? 'full' : 'phone'),
    bold: () => ui().phone_bold === true,
    solid: () => ui().phone_solid === true,
    theme: () => (ui().theme === 'light' ? 'light' : ui().oled ? 'oled' : 'dark'),
    // The Library's games: covers (grid), Grid art (wide) or a list. Home's rows: covers or Grid art.
    libview: () => (['list', 'wide'].includes(ui().phone_libview) ? ui().phone_libview : 'grid'),
    rows: () => (ui().phone_rows === 'wide' ? 'wide' : 'covers'),
    sort: () => (SORTS.some(([k]) => k === ui().phone_sort) ? ui().phone_sort : 'popular'),
    // A controller's first press in the phone layout: Ask (the default), switch to the controller
    // view (Big Picture), or keep the phone view and move around it with the controller.
    padMode: () => (ui().pad_tv === true ? 'bp' : ui().pad_tv === false ? 'phone' : 'ask'),
    // On or off when the player chose; never chosen, it's on by itself for an older phone (weakPhone).
    lite: () => (typeof ui().phone_lite === 'boolean' ? ui().phone_lite : weakPhone()),
    still: () => ui().phone_still === true,
    contrast: () => ui().phone_contrast === true,
  };
  // Optimization mode: flat (no blurs, glows or shadows) and no moving extras, for older phones.
  const lite = () => pref.lite();
  // An older or smaller phone, where blurs and moving extras cost more than they give: Android counts
  // it as low on memory, or it has under 5 GB or 4 cores or fewer (android_device). Elsewhere the
  // page's own guess at its memory. Phones like a Galaxy S24 (8 GB, 8 cores) aren't.
  function weakPhone() {
    // Every iPhone that runs iOS 17 has the power for the full look, and its web view hides its real
    // core count, so it's never counted as weak.
    if (IOS) return false;
    const d = S.droidDev || {};
    if (d.low === true) return true;
    const ram = Number(d.ram) || 0, cores = Number(d.cores) || Number(navigator.hardwareConcurrency) || 0;
    if (ram) return ram < 5000 || (cores > 0 && cores <= 4);
    const mem = Number(navigator.deviceMemory) || 0;
    return (mem > 0 && mem <= 2) || (cores > 0 && cores <= 4);
  }
  // Movement kept to the least: Optimization mode, Reduce motion, or the phone's own setting.
  const still = () => pref.lite() || pref.still() || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

  // P: where the player is. stack: game pages open (the last shows). subs: pages inside a tab.
  const ALL_STEP = 30;
  // Home's rows of a kind of game (Shooters, Racing…) come in a few at a time as it scrolls down.
  const HOME_STEP = 3;
  // The Library's last pane: with a store installing the games there's no Downloads pane.
  const libLast = () => (hands() ? 1 : 2);
  const P = { on: false, booted: false, tab: 'home', libi: 0, stack: [], subs: [], search: false, src: null, land: false, z: 1, allN: ALL_STEP, homeN: HOME_STEP, panes: 1, short: false, flex: false, rail: false, cols: false, fold: false, auto: false, quiet: '' };
  let el = {};
  // Big Picture mode, while it's open (its own section, further down).
  let bp = null;

  // ---------- small pieces ----------
  const ICON = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    catalog: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M21 16l-5-5-9 9"/>',
    wide: '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/>',
    library: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    downloads: '<path d="M12 3v12m0 0-5-5m5 5 5-5M4 21h16"/>',
    soon: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    more: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    file: '<path d="M14 3H6v18h12V7zM14 3v4h4"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    tv: '<rect x="2" y="5" width="20" height="13" rx="2.5"/><path d="M8 21h8"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    heart: '<path fill="currentColor" stroke="none" d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.5 1.2 4.4 2.6.9-1.4 2.3-2.6 4.4-2.6 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z"/>',
    chev: '<path d="m9 5 7 7-7 7"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
    discord: '<path fill="currentColor" stroke="none" d="M19.3 5.4A16.6 16.6 0 0 0 15.2 4l-.5 1a15.4 15.4 0 0 0-5.4 0l-.5-1a16.5 16.5 0 0 0-4.1 1.4C2.1 9.3 1.4 13.1 1.8 16.9a16.7 16.7 0 0 0 5 2.6l1.1-1.7a10.8 10.8 0 0 1-1.7-.8l.4-.3a11.9 11.9 0 0 0 10.8 0l.4.3c-.5.3-1.1.6-1.7.8l1.1 1.7a16.6 16.6 0 0 0 5-2.6c.5-4.4-.8-8.2-2.9-11.5zM8.7 14.6c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2z"/>',
    lang: '<path d="M4 5h9M8.5 3v2M6 5c.6 3.4 3 6 6 7.5M11 5c-.6 3.6-3.4 6.5-7 8"/><path d="m12 21 4.5-10 4.5 10M13.8 17h5.4"/>',
    bug: '<path d="M9 7.5a3 3 0 0 1 6 0M8 10h8v4a4 4 0 0 1-8 0zM12 10v8M4 9l4 2M20 9l-4 2M4 19l4-2.5M20 19l-4-2.5M3.5 14H8M16 14h4.5"/>',
    undo: '<path d="M4 9h11a5 5 0 0 1 0 10H8M4 9l4-4M4 9l4 4"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18"/>',
    box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
    shield: '<path d="M12 3 4.5 6v5.5c0 4.5 3.2 8.2 7.5 9.5 4.3-1.3 7.5-5 7.5-9.5V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2.2 2.2 0 0 0 4 0"/>',
    text: '<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>',
    eye: '<path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/>',
    saves: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7M7 3v4a1 1 0 0 0 1 1h7"/>',
    cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.6A3.8 3.8 0 0 1 17.5 18z"/>',
    up: '<path d="M12 20V9m0 0-4.5 4.5M12 9l4.5 4.5M5 4h14"/>',
    rowup: '<path d="m6 15 6-6 6 6"/>',
    rowdown: '<path d="m6 9 6 6 6-6"/>',
    phone: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9m-4 4 3 3"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4"/>',
    warn: '<path d="M10.3 4.3 2.9 17.4A2 2 0 0 0 4.6 20.4h14.8a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z"/><path d="M12 9.6v4.2M12 17.2h.01"/>',
    star: '<path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2 6.3 20.3l1.2-6.4-4.7-4.4 6.4-.8z"/>',
    trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/>',
    pen: '<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>',
    brush: '<path d="M14.5 4.5 19.5 9.5 11 18l-5-5zM6 13l-2 2c-1 1-1 3-1 5 2 0 4 0 5-1l2-2"/>',
    notes: '<path d="M5 4h14v16H5zM9 8h6M9 12h6M9 16h3"/>',
    sort: '<path d="M3 6h18M6 12h12M10 18h4"/>',
    pad: '<path d="M6 11h4M8 9v4M15 12h.01M18 10h.01"/><path d="M17.3 5H6.7a4 4 0 0 0-4 3.6l-.9 7.2a2.6 2.6 0 0 0 2.6 2.9c1 0 1.7-.5 2.3-1.3L8 15.5h8l1.3 1.9c.6.8 1.3 1.3 2.3 1.3a2.6 2.6 0 0 0 2.6-2.9l-.9-7.2a4 4 0 0 0-4-3.6z"/>',
  };
  ICON.ach = ICON.trophy;
  // Right to left (Arabic): the tabs and the Library's panes run the other way across the screen, so
  // each move along them is mirrored. 1, or -1 when the page reads right to left.
  const sx = () => (document.documentElement.dir === 'rtl' ? -1 : 1);
  // Arrows that point along the reading direction (back, and the chevron that opens a row) turn round
  // when the page reads right to left.
  const ic = (k, cls = '') => `<svg class="ph-ic ${cls}${k === 'back' || k === 'chev' ? ' ph-dir' : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
  const MARK = '<svg width="W" height="W" viewBox="0 0 256 256" role="img" aria-label="RecompLauncher"><defs><linearGradient id="ph-mg" x1="0" y1="38" x2="0" y2="218" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#34f2e8"/><stop offset="1" stop-color="#377bb6"/></linearGradient></defs><g fill="url(#ph-mg)" transform="translate(4 -2)"><path d="M40 40H88V168H116L64 220L12 168H40Z"/><path d="M104 40H172L216 84V116L180 152H104V116H164L180 100V92L164 76H104Z"/><path d="M132 168H184L236 220H184Z"/></g></svg>';
  const mark = (w) => MARK.replace(/W/g, w);
  const logo = () => `${mark(30)}<img class="ph-wm" src="img/${pref.theme() === 'light' ? 'wordmark-dark' : 'wordmark'}.svg" alt="RecompLauncher" draggable="false">`;
  // A pre-release (0.95.0-beta.2) says so beside the logo at the top, so players know it's an early
  // build. A stable version shows none.
  const preTag = () => /-(alpha|beta|rc)\b/i.test(String(S.version || ''));
  const betaTag = () => (preTag() ? `<span class="ph-betatag">${esc(t('Beta'))}</span>` : '');
  const RANK_COLORS = ['#f5c518', '#c0c8d4', '#d08a4e'];
  // Android and the web engine drawing this (Android System WebView), for telling what a phone has.
  const engine = () => {
    if (IOS) return [iosDev.system || DEVICE, iosDev.model].filter(Boolean).join(' · ');
    const u = navigator.userAgent, a = /Android ([\d.]+)/.exec(u), c = /Chrome\/(\d+)/.exec(u);
    return [a ? 'Android ' + a[1] : '', c ? tf('web engine {n}', { n: c[1] }) : ''].filter(Boolean).join(' · ');
  };
  // A light tick under the finger, when the player wants them.
  // In Big Picture each buzz in the hand comes with the sound the TV-style Big Picture makes for it
  // (tv.js sfx, under the same Sounds switch): a move, a section, opening something, going back,
  // picking. The phone's Big Picture made none.
  const BP_SFX = { tick: 'move', tab: 'tab', open: 'open', back: 'back', tap: 'select' };
  const bpSound = (n) => { if (bp && n && window.tvSfx) window.tvSfx(n); };
  // iOS's own haptics for the page's kinds of buzz (plugins/ios-frame).
  const IOS_HAPTIC = { ok: 'ok', err: 'err', tick: 'pick', tab: 'pick', open: 'tap', back: 'tap', tap: 'tap' };
  const buzz = (kind = 'tap') => {
    bpSound(BP_SFX[kind]);
    if (pref.haptics() && S.os === 'android') invoke('android_haptic', { kind }).catch(() => {});
    if (pref.haptics() && IOS) invoke('ios_frame', { cmd: 'haptic', args: { kind: IOS_HAPTIC[kind] || 'tap' } }).catch(() => {});
  };

  // A picture that has loaded before shows at once instead of fading in again.
  const SEEN = new Set();
  function img(url, cls = '', more = '') {
    if (!url) return '';
    const c = [cls, SEEN.has(url) ? 'ld' : ''].filter(Boolean).join(' ');
    return `<img src="${esc(url)}" alt=""${c ? ` class="${c}"` : ''} loading="lazy" decoding="async" draggable="false"${more ? ' ' + more : ''}>`;
  }
  const coverUrl = (a, css = 130) => (a && a.cover ? media(sharpOf(a.cover, css)) : '');
  // Art sized for how wide it shows, at this screen's sharpness (sharpOf). A backdrop fills the screen's long side when it's
  // cropped to fit, and a wide card is at most about 440 wide.
  // Kept until the screen turns or changes size: asked once for every game on a page, reading the
  // window's size made the phone lay the page out again each time (a long stall on every tab change).
  let scrW = 0;
  addEventListener('resize', () => { scrW = 0; });
  const screenW = () => scrW || (scrW = Math.max(window.innerWidth || 0, window.innerHeight || 0, 360));
  const cardW = () => Math.min(window.innerWidth || 440, 440);
  // Wide art, else the cover.
  const heroUrl = (a, css = screenW()) => (!a ? '' : a.hero ? media(sharpOf(a.hero, css)) : a.cover ? media(sharpOf(a.cover, Math.min(css, 300))) : '');
  // A page's backdrop: the wide art, or the cover blurred, where a small copy looks the same and decodes far quicker.
  // '' for a pack whose games' covers show there instead (app.js pageWall).
  const pageArt = (a) => (packWall(a, 'hero').length ? '' : heroUrl(a, a && a.hero ? screenW() : 60));
  // With Console Labels on Covers, the console's band across the top, as on a real game box. A band
  // the site marks to push the art down sits above the picture rather than over its top (app.js).
  // Grid art: the website's wide picture of a game (920x430, its title in it), for wide tiles. A game
  // without one shows its background with its name over it (not with Covers Only on).
  const gridUrl = (a, css = 240) => { const grid = a ? gridOf(a) : ''; return grid ? media(sharpOf(grid, css)) : ''; };
  // A pack's collage in place of its cover, asked for at this screen's sharpness like any picture here.
  const fourBox = (a, css, spot) => packFour(a, css * Math.min(window.devicePixelRatio || 1, 3), spot);
  const wideBox = (a, cls = '', css = 240) => { const four = fourBox(a, css, 'grid'), g = four ? '' : gridUrl(a, css); return `<span class="ph-cover wide ${cls}"><i>${esc(a.name)}</i>${four || img(g || heroUrl(a, css))}${g || ui().hide_names ? '' : `<b class="cap" dir="auto">${esc(a.name)}</b>`}${easyDot(a)}</span>`; };
  const coverBox = (a, cls = '', id = '', css = 130, url = coverUrl(a, css)) => `<span class="ph-cover ${cls}${coverLabelPush(a)}"${id ? ` id="${id}"` : ''}><i>${esc(a.name)}</i>${fourBox(a, css) || img(url)}${coverLabel(a)}${easyDot(a)}</span>`;
  // The green disc in a cover's corner: an Easy Setup game, one that takes the player's own copy and
  // gets it from the launcher (the same disc as the website and the PC launcher, without the words).
  // Not on an iPhone: Easy Setup isn't there, so the disc would promise what the game doesn't get.
  const easyDot = (a) => (!IOS && a && !a.pc_only && !a.soon && needsCopy(a) ? `<span class="ph-easy" role="img" aria-label="${esc(t(ROW_TITLE.easy))}">${DISC_S}</span>` : '');
  // A big cover that opens with a smaller copy already on screen (the one just tapped), so it never
  // shows empty, and takes the sharp one once that has loaded and decoded.
  const shownFirst = (sharp, ...smaller) => (SEEN.has(sharp) ? sharp : smaller.find((u) => u && SEEN.has(u)) || sharp);
  function sharpen(node, url) {
    if (!node || !url || node.getAttribute('src') === url) return;
    const i = new Image();
    i.decoding = 'async';
    i.src = url;
    (i.decode ? i.decode() : new Promise((ok, no) => { i.onload = ok; i.onerror = no; })).then(() => {
      SEEN.add(url);
      if (node.isConnected) node.src = url;
    }, () => {});
  }

  // ---------- the games ----------
  // Each game once, as on the desktop: a game with several versions (the website's Versions) shows
  // the one you play, else the recommended one; its page lists the others. Worked out again only
  // when the catalog, the library or what's hidden changes.
  let poolMemo = null;
  const pool = () => {
    const u = ui(), k = { idx: index(), hid: hiddenSet(), ai: !!S.settings.hide_ai, lib: Object.keys(S.library).join('|'), look: [u.game_names, u.game_media, u.names, S.arts].map((x) => (typeof x === 'object' ? x : String(!!x))) };
    const m = poolMemo;
    if (m && m.idx === k.idx && m.hid === k.hid && m.ai === k.ai && m.lib === k.lib && m.look.every((x, i) => x === k.look[i])) return m.list;
    // Each through byId, so the names and pictures the player picked (Show Game Names and Media,
    // Rename, Change Cover) are the ones shown.
    poolMemo = Object.assign(k, { list: oneEach(visible().filter((a) => forOS(a) && !a.soon)).map((a) => byId(a.id) || a) });
    return poolMemo.list;
  };
  // ---------- PC Discovery ----------
  // A switch in Settings: the Catalog gets a Phone | PC choice, and PC lists the recomps that play
  // on a computer, to look through, read about and save (a saved game follows the account to
  // RecompLauncher on the computer). They come from the PC list (pc_list in lib.rs), kept apart
  // from the phone's own, and are joined to the catalog here marked pc_only, so their pages,
  // search and Save work as any game's; nothing installs them. A game the phone has shows once,
  // as its phone version, and a PC game with several versions once, as the website's pick.
  // Switched off for now: a fuller PC mode (the PC's own library, its updates, installs sent to it)
  // takes its place later. Its switch stays out of Settings, and a phone that had it on goes back to
  // the phone's own games.
  const PC_DISCOVERY = false;
  const pcOn = () => PC_DISCOVERY && !!ui().pc_discovery;
  const pcView = () => pcOn() && !!P.pcCat;
  const PCX = { data: null, asked: false, failed: false };
  function pcLoad(force) {
    if (!pcOn() || (PCX.asked && !force)) return;
    PCX.asked = true;
    PCX.failed = false;
    invoke('pc_list', { force: !!force }).then((d) => { PCX.data = d; pcMix(); soon(); }, () => { PCX.asked = false; PCX.failed = !PCX.data; soon(); });
  }
  // The PC list joined to the catalog, or taken out again once switched off. The catalog is a new
  // object after each refresh, so it's joined again then.
  function pcMix() {
    const cat = S.cat;
    if (!cat) return;
    const want = pcOn() && PCX.data && Array.isArray(PCX.data.apps) ? PCX.data : null;
    const was = cat.pcMix;
    if ((was ? was.data : null) === want) return;
    if (was) { cat.apps = cat.apps.filter((a) => !a.pc_only); cat.developers = was.developers; cat.origins = was.origins; delete cat.pcMix; }
    if (!want) return;
    const have = new Set(cat.apps.map((a) => a.id));
    const add = want.apps.filter((a) => a && a.id && !have.has(a.id) && !a.soon && !a.custom).map((a) => Object.assign({}, a, { pc_only: true }));
    const mine = new Map(add.map((a) => [a.id, a]));
    for (const ti of want.titles || []) {
      const ids = ti.pc || [], vers = ids.map((id) => mine.get(id)).filter(Boolean);
      if (!vers.length) continue;
      const pick = String(ti.pick || '').replace(/^pc:/, '');
      const lead = ids.some((id) => have.has(id)) ? null : vers.find((a) => a.id === pick) || [...vers].sort(byDl)[0];
      for (const a of vers) if (a !== lead) a.pc_alt = true;
    }
    const devs = new Set((cat.developers || []).map((d) => d && d.slug)), cons = new Set((cat.origins || []).map((o) => o.id));
    cat.pcMix = { data: want, developers: cat.developers, origins: cat.origins };
    cat.developers = [...(cat.developers || []), ...(want.developers || []).filter((d) => d && d.slug && !devs.has(d.slug))];
    cat.origins = [...(cat.origins || []), ...(want.origins || []).filter((o) => o && o.id && !cons.has(o.id))];
    cat.apps = [...cat.apps, ...add];
  }
  let pcMemo = null;
  const pcPool = () => {
    pcMix();
    const k = { idx: index(), hid: hiddenSet(), ai: !!S.settings.hide_ai };
    if (pcMemo && pcMemo.idx === k.idx && pcMemo.hid === k.hid && pcMemo.ai === k.ai) return pcMemo.list;
    pcMemo = Object.assign(k, { list: visible().filter((a) => a.pc_only && !a.pc_alt && !a.soon).map((a) => byId(a.id) || a) });
    return pcMemo.list;
  };
  // The Catalog's games: the phone's, or the PC's with PC chosen.
  const catPool = () => (pcView() ? pcPool() : pool());
  // Where a PC game plays: Windows, Linux, Mac.
  const pcWhere = (a) => runsOn(a).map((k) => OS_NAME[k]).join(', ') || 'PC';
  const appOf = (id) => byId(id) || (S.library[id] ? libApp(S.library[id]) : null);
  // A game the player added from the phone's own apps (Bring Your Own Recomps), not from the list.
  const ownApp = (id) => String(id).startsWith('android:');
  const conColor = (k) => CONSOLE_COLORS[k] || CONSOLE_COLORS.other;
  const conDot = (k, big) => `<i class="ph-dot${big ? ' b' : ''}" style="--c:${conColor(k)}"></i>`;
  // What stands before a game's console: its dot, or a pack's several (games.js conDots).
  const conMark = (a) => (manyConsoles(a) ? conDots(shownConsoles(a).slice(0, CON_DOTS)) : oneConsole(a) ? conDot(oneConsole(a)) : '');
  // The phone's own build's size: the Android app's, or on iOS the iPhone app's (catalog.rs ios_view).
  const sizeOf = (a) => (IOS ? a.size : a.android_size) || '';
  const devName = (a) => (devOf(a) || {}).name || a.author || '';
  const stateOf = (a) => status(a);
  const isBusy = (a) => stateOf(a) === 'busy';
  const jobOf = (id) => S.jobs[id] || (S.paused || {})[id];
  // The consoles that have games here, the fullest first: [{ k, name, list }].
  function consoles(list = pool()) {
    const by = new Map();
    for (const a of list) {
      for (const k of shownConsoles(a)) {
        if (!by.has(k)) by.set(k, []);
        by.get(k).push(a);
      }
    }
    const out = [...by].map(([k, list]) => ({ k, name: originName(k), list: list.sort(byDl) }));
    return out.sort((x, y) => y.list.length - x.list.length || x.name.localeCompare(y.name));
  }
  // This week's chart, always ten: the chart's games on Android first, then the most played and
  // downloaded (the chart is made from every system, so fewer of its games may be here).
  const TOP = 10;
  function ranked() {
    const all = pool(), chart = trendList(all).map((x) => x.a).slice(0, TOP);
    if (chart.length >= TOP) return chart;
    const have = new Set(chart.map((a) => a.id));
    return chart.concat([...all].sort((x, y) => (Number(y.players) || 0) - (Number(x.players) || 0) || byDl(x, y)).filter((a) => !have.has(a.id)).slice(0, TOP - chart.length));
  }
  // The line under a game in the chart: its console, then how it moved since last week (what the
  // chart is ranked by, players this week). Ones that fill it up to ten: how many play them.
  function trendSub(a) {
    const e = (trendList(pool()).find((x) => x.a.id === a.id) || {}).e;
    if (!e) return listLine(a, 'players');
    const last = Number(e.last) || 0, rank = Number(e.rank) || 0;
    const move = S.trend && S.trend.first ? '' : e.move === 'up' && last > rank ? `▲ ${fmtNum(last - rank)}` : e.move === 'down' && last && rank > last ? `▼ ${fmtNum(rank - last)}` : e.move === 'new' ? t('New Entry') : e.move === 're' ? t('Re-entry') : t('Same as last week');
    return `${conMark(a)} ${[consoleHTML(a), esc(move)].filter(Boolean).join(' · ')}`.trim();
  }
  // The line under a game in a list: its console, then the number the list is ranked by:
  // downloads (Popular, and most rows), or how many play it (Most Played). Players under a list
  // ranked by downloads made the order look wrong.
  function listLine(a, by = pref.sort() === 'played' ? 'players' : 'dl') {
    const n = Number(a.players) || 0;
    const pl = n > 0 ? tn(n, '1 player', '{n} players') : '', dl = a.downloads ? tf('{n} downloads', { n: fmtN(a.downloads) }) : '';
    // On an iPhone the line is the console alone: with a count after it the line ran out of room
    // under a cover.
    const who = IOS ? '' : by === 'players' ? pl || dl : dl || pl;
    return `${conMark(a)} ${[consoleHTML(a), esc(who)].filter(Boolean).join(' · ')}`.trim();
  }
  // What a download is doing right now, in a few words.
  function jobText(id) {
    const j = jobOf(id);
    if (!j) return '';
    // Get hands the game to AltStore or SideStore, which downloads it: nothing downloads here.
    if (hands()) return tf('Sending to {store}…', { store: iosStoreName() });
    const [l, r] = progLabel(j);
    return [l, r].filter(Boolean).join(' · ');
  }
  const ring = (id, sz) => {
    const r = sz / 2 - 3, c = 2 * Math.PI * r, off = c * (1 - pct(jobOf(id)) / 100);
    return `<svg class="ph-ring" width="${sz}" height="${sz}" viewBox="0 0 ${sz} ${sz}"><circle class="tr" cx="${sz / 2}" cy="${sz / 2}" r="${r}"/><circle class="pr" data-pr="${esc(id)}" data-c="${c}" cx="${sz / 2}" cy="${sz / 2}" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${off}"/></svg>`;
  };

  const card = (a, sub, wide) => `<button type="button" class="ph-gcard ph-press${wide ? ' wide' : ''}" data-open="${esc(a.id)}" data-key="g:${esc(a.id)}">${wide ? wideBox(a) : coverBox(a)}<span class="ph-gname">${esc(a.name)}</span><span class="ph-gsub">${sub == null ? listLine(a) : sub}</span></button>`;
  // The small button beside a game in a list, as an app store has it: Get installs right there,
  // Open starts the game, and a download shows its ring (a tap cancels it).
  function getBtn(a) {
    const id = esc(a.id);
    const waiting = '<span class="ph-gb"><span class="ph-spin s"></span></span>';
    // The game is handed to the store in a moment, with no download here to show a ring for.
    if (hands() && isBusy(a)) return waiting;
    switch (stateOf(a)) {
      case 'busy': return `<button type="button" class="ph-gb" data-act="cancel" data-id="${id}" aria-label="${esc(t('Cancel'))}"><span class="ph-ringbox">${ring(a.id, 26)}</span></button>`;
      case 'paused': return `<button type="button" class="ph-gb op ph-press" data-act="resume" data-id="${id}">${esc(t('Resume'))}</button>`;
      case 'update': return `<button type="button" class="ph-gb op ph-press" data-act="update" data-id="${id}">${esc(t('Update'))}</button>`;
      case 'installed': case 'running': return `<button type="button" class="ph-gb op ph-press" data-act="play" data-id="${id}">${esc(t('Open'))}</button>`;
      case 'get': return `<button type="button" class="ph-gb ph-press" data-act="install" data-id="${id}">${esc(t('Get'))}</button>`;
      case 'uninstalling': case 'settingup': return waiting;
      case 'nobuild': return a.pc_only ? `<span class="ph-gb pc" title="${esc(pcWhere(a))}">${ic('tv', 's')}PC</span>` : '';
      default: return '';
    }
  }
  function lrow(a, opt = {}) {
    const rank = opt.rank ? `<span class="ph-rank"${RANK_COLORS[opt.rank - 1] ? ` style="color:${RANK_COLORS[opt.rank - 1]}"` : ''}>${opt.rank}</span>` : '';
    return `<div class="ph-lrow" data-key="r:${esc(a.id)}"><button type="button" class="ph-lmain ph-press" data-open="${esc(a.id)}">${rank}${coverBox(a)}<span class="ph-col ph-grow"><span class="ph-gname">${esc(a.name)}</span><span class="ph-gsub">${opt.sub == null ? listLine(a) : opt.sub}</span></span></button>${opt.right == null ? getBtn(a) : opt.right}</div>`;
  }
  const empty = (icon, html) => `<div class="ph-empty"><span class="ph-ei">${ic(icon)}</span>${html}</div>`;
  const secHead = (title, more) => `<div class="ph-sech"><h2>${esc(title)}</h2>${more || ''}</div>`;
  const sw = (key, on, off) => `<button type="button" class="ph-sw" role="switch" aria-checked="${on ? 'true' : 'false'}" data-sw="${esc(key)}"${off ? ' disabled' : ''}><i></i></button>`;
  const seg = (key, opts, i, big) => `<div class="ph-sg${big ? ' big' : ''}" data-sg="${key}" style="--n:${opts.length};--i:${i}"><span class="th"></span>${opts.map((o, n) => `<button type="button" class="${n === i ? 'on' : ''}" data-sgi="${n}">${o}</button>`).join('')}</div>`;

  // Android while it's for testers only: why the list is empty, and Sign In when that's the fix.
  function gate() {
    if (!S.listGate) return '';
    const signed = S.account && S.account.signedIn;
    return `<div class="ph-panel ph-box"><b>${esc(t('Android Games'))}</b><p>${esc(t(S.listGate))}</p>${signed ? '' : `<button type="button" class="ph-btn pri sm" data-act="signin">${esc(t('Sign In'))}</button>`}</div>`;
  }

  // ---------- Home ----------
  // The banner's games: the ones picked on the website, else the best known with a wide picture.
  function featured() {
    const all = pool();
    const picked = window.bannerApps && window.bannerApps();
    if (picked) return picked.slice(0, 6);
    const wide = all.filter((a) => a.hero).sort(byDl);
    const lead = all.filter((a) => a.featured && (a.hero || a.cover));
    return uniq([...lead, ...wide, ...[...all].sort(byDl)].map((a) => a.id)).map(byId).slice(0, 6);
  }
  function avatarBtn() {
    const u = S.account && S.account.signedIn ? S.account.user : null;
    // With a gamer profile: their picture in their ring (player-card.js).
    const c = u && window.myCard ? window.myCard() : null;
    if (c) return `<button type="button" class="ph-ibtn ph-avatar ph-ring ph-press" data-sub="account" aria-label="${esc(t('Account'))}">${window.pfAvatar(c.user, c.ring, c.level, 40)}</button>`;
    const inner = u && u.avatar ? img(u.avatar) : u ? esc((u.username || '?').slice(0, 1).toUpperCase()) : ic('user', 's');
    return `<button type="button" class="ph-ibtn ph-avatar ph-press" data-sub="account" aria-label="${esc(t('Account'))}">${inner}</button>`;
  }
  // The banner's main button says what a tap on the game's page would offer.
  function heroWord(a) {
    const st = stateOf(a);
    if (st === 'installed' || st === 'running') return ic('play', 's') + esc(t('Play'));
    if (st === 'update') return esc(t('Update'));
    return esc([t('Get'), sizeOf(a)].filter(Boolean).join(' · '));
  }
  function heroSlide(a) {
    const info = window.bannerInfo ? window.bannerInfo(a.id) : {};
    const k = window.bannerKick ? window.bannerKick(a.id) : { label: info.tag || '' };
    const kick = [k.label || (a.featured ? t('Featured') : t('Popular Right Now')), k.fact].filter(Boolean).map(esc).concat(consoleHTML(a) || []).join(' · ');
    const text = info.text || a.blurb || '';
    const title = logoOf(a) ? img(media(logoOf(a)), 'hl', 'data-logo') + `<span class="ph-disp ht" hidden>${esc(a.name)}</span>` : `<span class="ph-disp ht">${esc(a.name)}</span>`;
    return `<button type="button" data-open="${esc(a.id)}" data-soft="1" data-key="h:${esc(a.id)}">${pageWall(a) || img(heroUrl(a), 'bg')}<span class="tint"></span>
      <span class="info"><span class="ph-tag dark">${conMark(a)}<span>${kick}</span></span>${title}${text ? `<span class="hb" dir="auto">${esc(text)}</span>` : ''}
      <span class="acts"><span class="ph-btn pri">${heroWord(a)}</span><span class="ph-btn sec">${esc(t('Details'))}</span></span></span></button>`;
  }
  function continueRow() {
    const mine = Object.values(S.library).sort((x, y) => (y.last_played || 0) - (x.last_played || 0) || (y.installed_at || 0) - (x.installed_at || 0)).map(libApp).filter(Boolean).slice(0, 14);
    if (!mine.length) return '';
    // Games on the Home Screen open there, so the row has no Play on it (and is named Your Games).
    const dot = hands() ? '' : `<span class="ph-playdot">${ic('play', 's')}</span>`;
    const one = (a) => `<button type="button" class="ph-wide ph-press" data-open="${esc(a.id)}" data-soft="1" data-key="w:${esc(a.id)}">${fourBox(a, cardW(), 'hero') || img(heroUrl(a, cardW()), 'bg')}<span class="ph-shade"></span><span class="foot"><span class="ph-col ph-grow"><span class="ph-gname">${esc(a.name)}</span><span class="ph-gsub">${esc(mineLine(S.library[a.id]))}</span></span>${dot}</span></button>`;
    return `<section class="ph-sec" data-key="continue">${secHead(t(ROW_TITLE.continue), `<button type="button" data-tab="library">${esc(t('Library'))}</button>`)}<div class="ph-hs">${mine.map(one).join('')}</div></section>`;
  }
  function row(key, title, list, sub, more) {
    if (!list.length) return '';
    return `<section class="ph-sec" data-key="${key}">${secHead(title, more)}<div class="ph-hs">${list.slice(0, 14).map((a) => card(a, sub ? sub(a) : null, pref.rows() === 'wide')).join('')}</div></section>`;
  }
  // A row of Home and its See All page: its name, its games in order, and the line under each one.
  const verLine = (a) => esc(a.version ? verText(a.version) : '');
  function rowList(k) {
    const all = pool();
    if (k.startsWith('genre:')) { const g = k.slice(6); return { name: t(GENRES[g] || ''), list: all.filter((a) => a.genre === g).sort(byDl), sub: null }; }
    if (k === 'played') {
      // More like the game played longest on this phone: its kind of game, then its console.
      const top = mostPlayed();
      if (!top) return { name: '', list: [], sub: null };
      const like = (a) => a.id !== top.id && !haveAny(a);
      const same = all.filter((a) => like(a) && top.genre && a.genre === top.genre).sort(byDl);
      const cons = shownConsoles(top);
      const near = all.filter((a) => like(a) && shownConsoles(a).some((o) => cons.includes(o)) && !same.includes(a)).sort(byDl);
      return { name: tf('Because You Played {name}', { name: top.name }), list: same.concat(near), sub: null };
    }
    if (k === 'updated') return { name: t('Recently Updated'), list: recentlyUpdated(all), sub: verLine };
    // Every game Easy Setup works for on Android, so players can see which ones take their own copy.
    if (k === 'easy') return { name: t(ROW_TITLE.easy), list: all.filter((a) => needsCopy(a) && !a.soon).sort(byDl), sub: null };
    if (k === 'new') return { name: t('Just Added'), list: [...all].sort(byNew), sub: null };
    return { name: t(IOS ? 'Popular' : 'Popular on Android'), list: [...all].sort(byDl), sub: null };
  }
  // The game played longest on this phone.
  function mostPlayed() {
    const g = Object.values(S.library).filter((x) => (x.played_secs || 0) > 0).sort((x, y) => (y.played_secs || 0) - (x.played_secs || 0))[0];
    return g ? libApp(g) : null;
  }
  // Kinds of game with enough games for a row: the ones played most on this phone first, then the
  // biggest.
  function homeGenres() {
    const mine = {}, n = {};
    for (const g of Object.values(S.library)) { const a = libApp(g); if (a && a.genre) mine[a.genre] = (mine[a.genre] || 0) + (g.played_secs || 0); }
    for (const a of pool()) if (GENRES[a.genre]) n[a.genre] = (n[a.genre] || 0) + 1;
    return Object.keys(n).filter((g) => n[g] >= 4).sort((x, y) => (mine[y] || 0) - (mine[x] || 0) || n[y] - n[x]);
  }
  // Home Rows (Settings): which rows Home shows, and their order, for the phone layout's Home and for
  // Big Picture's, each its own ({ order, hide }, row keys). A row the player hasn't placed (new in
  // this version) keeps its place among the others they haven't placed, after theirs.
  const ROWS = { home: ['continue', 'trend', 'popular', 'easy', 'updated', 'new', 'played', 'genres'], bp: ['cont', 'trend', 'saved', 'upd', 'new', 'pop'] };
  // iOS: the games that take the player's own copy are named for that, as nothing here sets one up.
  // A game on the Home Screen can't be seen being played, so with those the first row is Your Games.
  const ROWS_KEY = { home: 'phone_home_rows', bp: 'phone_bp_rows' };
  const lately = () => (hands() ? N_('Your Games') : N_('Continue Playing'));
  const ROW_TITLE = { get continue() { return lately(); }, get cont() { return lately(); }, trend: N_('Trending This Week'), popular: IOS ? N_('Popular') : N_('Popular on Android'), pop: IOS ? N_('Popular') : N_('Popular on Android'), easy: IOS ? N_('Needs Your Own Copy') : N_('Easy Setup'), updated: N_('Recently Updated'), upd: N_('Recently Updated'), new: N_('Just Added'), played: N_('More Like What You Play'), genres: N_('Genre Rows'), saved: N_('Saved for Later') };
  function myRows(kind) {
    const m = ui()[ROWS_KEY[kind]] || {};
    return { order: Array.isArray(m.order) ? m.order.filter((k) => ROWS[kind].includes(k)) : [], hide: Array.isArray(m.hide) ? m.hide.filter((k) => ROWS[kind].includes(k)) : [] };
  }
  function rowOrder(kind) {
    const { order } = myRows(kind), ids = ROWS[kind];
    const rank = (k) => (order.includes(k) ? order.indexOf(k) : order.length + ids.indexOf(k));
    return [...ids].sort((p, q) => rank(p) - rank(q));
  }
  const shownRows = (kind) => { const { hide } = myRows(kind); return rowOrder(kind).filter((k) => !hide.includes(k)); };
  // The list of rows, each with a switch to show it and arrows to move it, and Reset to Default once
  // anything changed.
  function rowsSheet(kind, at) {
    const ids = rowOrder(kind), { order, hide } = myRows(kind);
    const line = (k, i) => {
      const off = hide.includes(k);
      const mv = (to, icon, label) => `<button type="button" class="ph-ibtn ph-press" data-act="row-move" data-kind="${kind}" data-k="${k}" data-to="${to}" data-key="rm:${k}:${icon}" aria-label="${esc(label)}"${to < 0 || to >= ids.length ? ' disabled' : ''}>${ic(icon, 's')}</button>`;
      return `<div class="ph-step ph-rowpick${off ? ' off' : ''}" data-key="rp:${k}"><span class="ph-col ph-grow"><b dir="auto">${esc(t(ROW_TITLE[k]))}</b><small>${esc(off ? t('Hidden') : t('On Home'))}</small></span>${mv(i - 1, 'rowup', t('Move Up'))}${mv(i + 1, 'rowdown', t('Move Down'))}${sw(`row:${kind}:${k}`, !off)}</div>`;
    };
    const reset = order.length || hide.length ? `<button type="button" class="ph-step ph-press" data-act="row-reset" data-kind="${kind}" data-key="rr"><span class="ph-col ph-grow"><b>${esc(t('Reset to Default'))}</b><small>${esc(t('The rows in the usual order, all shown'))}</small></span>${ic('undo', 's')}</button>` : '';
    sheet(`<p class="ph-eyebrow">${esc(t('Home Rows'))}</p><p class="ph-rowsub">${esc(t('Pick which rows Home shows, and their order'))}</p>${ids.map(line).join('')}${reset}`);
    // Back on the arrow or switch that was pressed, so a row can be moved several places in a row.
    const hit = at && $(`[data-key="${at}"]`, el.sheet);
    if (hit && bp) { bp.sf = at; bpLight(false); }
  }
  async function saveRows(kind, order, hide, at) {
    await save(ROWS_KEY[kind], order.length || hide.length ? { order, hide } : null);
    if (kind === 'bp') { if (bp) bpDraw(); } else drawView('home');
    rowsSheet(kind, at);
  }
  // iOS: Learn, offered on Home until it's opened or put away.
  function learnOffer() {
    if (!LEARN || !LEARN.offer()) return '';
    return `<section class="ph-sec ph-learnoffer" data-key="learn"><button type="button" class="ph-panel ph-note ph-press" data-sub="learn"><span class="ib">${ic('spark', 's')}</span><span class="ph-col ph-grow"><b>${esc(t('New Here?'))}</b><small>${esc(t('Short lessons: your first game, your own copies, controllers and more.'))}</small></span></button><button type="button" class="ph-ibtn ph-press" data-act="learn-away" aria-label="${esc(t('Not Now'))}">${ic('x', 's')}</button></section>`;
  }
  // The Learn page, and one lesson in a sheet.
  function learnHTML() {
    const row = (x) => `<button type="button" class="ph-panel ph-set link ph-press ph-lesson" data-act="lesson" data-k="${x.k}" data-key="ls:${x.k}"><span class="ib">${ic(x.icon)}</span><span class="ph-col ph-grow"><b>${esc(x.title)}</b><small>${esc(x.line)}</small></span>${x.read ? `<span class="ph-lessondone" role="img" aria-label="${esc(t('Done'))}">${ic('check', 's')}</span>` : `<span class="ph-mut">${ic('chev', 's')}</span>`}</button>`;
    return subHead(t('Learn'), t('Short lessons, about 20 seconds each.')) + `<div class="ph-in ph-lessons">${LEARN.lessons().map(row).join('')}</div>`;
  }
  function lessonSheet(k) {
    const x = LEARN.lessons().find((l) => l.k === k);
    if (!x) return;
    sheet(`<div class="ph-igsheet"><span class="ph-ei">${ic(x.icon)}</span><h2 class="ph-disp">${esc(x.title)}</h2><ol class="ph-igs">${x.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol><button type="button" class="ph-btn pri wide ph-press" data-close="1" style="margin-top:18px">${esc(t('Got It'))}</button></div>`);
    LEARN.read(k).then(soon);
  }
  // A tip under a game's main button: about its file while it's still to get, about the way back
  // once it can be played.
  function tipBox(a) {
    if (!LEARN) return '';
    const kind = inside(a.id) && !isBusy(a) ? 'back' : needsCopy(a) && stateOf(a) === 'get' ? 'copy' : '';
    const tip = kind && LEARN.tip(kind);
    if (!tip) return '';
    return `<div class="ph-tip" data-key="tip:${kind}"><b>${esc(tip.title)}</b><p>${esc(tip.text)}</p><div class="ph-row"><button type="button" class="ph-tipoff ph-press" data-act="tips-off">${esc(t('Don\'t Show Tips'))}</button><span class="ph-grow"></span><button type="button" class="ph-tipok ph-press" data-act="tip-got" data-k="${kind}">${esc(t('Got It'))}</button></div></div>`;
  }
  function viewHome() {
    const all = pool();
    if (!all.length) {
      const why = S.listGate ? gate() : empty('home', esc(S.offline ? t("Can't reach recomplauncher.com right now.") : t('Loading…')));
      return `<header class="ph-vhd" data-key="hd"><h1 class="ph-disp ph-vt">RecompLauncher${betaTag()}</h1></header>${why}${continueRow()}`;
    }
    const feats = featured(), top = ranked(), genres = homeGenres();
    // A small cover screen (a Flip's outside screen): no banner, which filled it and put the menu
    // over its buttons. The player's card and the games they play, then the rows.
    if (P.short) return `${hubHTML(true)}${continueRow()}${['popular', 'updated', 'new'].map((k) => { const L = rowList(k); return row(k, L.name, L.list, L.sub); }).join('')}`;
    // Each row's See All opens that row's whole list.
    const seeAll = (k) => `<button type="button" data-sub="list" data-k="${k}">${esc(t('See All'))}</button>`;
    const chart = top.slice(0, 10).map((a, i) => `<button type="button" class="ph-rk ph-press" data-open="${esc(a.id)}" data-key="k:${esc(a.id)}" aria-label="${esc(a.name)}"><span class="num">${i + 1}</span>${coverBox(a)}</button>`).join('');
    return `<div class="ph-hhd" data-key="hd"><div>${P.rail ? '' : logo() + betaTag()}<span class="ph-grow"></span>
      <button type="button" class="ph-ibtn glass ph-press" data-act="search" aria-label="${esc(t('Search'))}">${ic('search', 's')}</button>${avatarBtn()}</div></div>
      <div class="ph-hero" data-key="hero">${feats.map(heroSlide).join('')}</div>
      <div class="ph-dots" data-key="dots">${feats.map((a, i) => `<i class="${i === (P.slide || 0) ? 'on' : ''}"></i>`).join('')}</div>
      ${learnOffer()}
      ${shownRows('home').map((k) => {
        if (k === 'continue') return hubShown() ? '' : continueRow();
        if (k === 'trend') return `<section class="ph-sec" data-key="trend">${secHead(t('Trending This Week'), `<button type="button" data-sub="trend">${esc(tf('Top {n}', { n: top.length }))}</button>`)}<div class="ph-hs" style="gap:6px">${chart}</div></section>`;
        if (k === 'genres') return genres.slice(0, P.homeN).map((g) => { const L = rowList('genre:' + g); return row('g-' + g, L.name, L.list, null, seeAll('genre:' + g)); }).join('') + (P.homeN < genres.length ? '<div class="ph-gridmore" data-key="homemore"><span class="ph-spin"></span></div>' : '');
        const L = rowList(k);
        return row(k, L.name, L.list, L.sub, seeAll(k));
      }).join('')}`;
  }

  // ---------- Catalog ----------
  function conTile(c, wide) {
    const pics = c.list.slice(0, wide ? 3 : 1).map((a) => img(coverUrl(a, 60))).join('');
    const count = wide ? `<small>${esc(tn(c.list.length, '1 game', '{n} games'))}</small>` : '';
    return `<button type="button" class="ph-con ph-press" data-con="${esc(c.k)}" data-key="c:${esc(c.k)}" style="--c:${conColor(c.k)}"><span class="glow"></span>${pics}<span class="k">${conDot(c.k, true)}<b>${esc(c.name)}</b>${count}</span></button>`;
  }
  function viewCatalog() {
    const all = catPool(), cons = consoles(all), pc = pcView();
    const head = `<header class="ph-vhd" data-key="hd"><h1 class="ph-disp ph-vt">${esc(t('Catalog'))}</h1><p class="ph-vs">${esc(tf('{games} across {consoles}', { games: tn(all.length, '1 game', '{n} games'), consoles: tn(cons.length, '1 console', '{n} consoles') }))}</p></header>`;
    // With PC Discovery on: the phone's games or the PC's.
    const sys = pcOn() ? `<div class="ph-padx ph-catsys" data-key="sys"><div class="ph-pick">${seg('catsys', [`${ic('phone', 's')}${esc(t('Phone'))}`, `${ic('tv', 's')}PC`], pc ? 1 : 0, true)}</div></div>` : '';
    if (!all.length) {
      const why = pc ? empty('tv', esc(PCX.failed ? t("Can't reach recomplauncher.com right now.") : t('Loading…'))) : gate() || empty('catalog', esc(S.offline ? t("Can't reach recomplauncher.com right now.") : t('No games yet')));
      return head + sys + why;
    }
    const az = sortList(all);
    // All games come in a few rows at a time as the page scrolls down (moreGames), not all at once.
    const shown = az.slice(0, P.allN);
    const sortBtn = `<button type="button" class="ph-sortb ph-press" data-act="sort" data-key="sortb" aria-label="${esc(t('Sort'))}">${ic('sort', 's')}${esc(sortName())}</button>`;
    const tail = shown.length < az.length ? `<div class="ph-gridmore" data-key="allmore"><span class="ph-spin"></span></div>` : '';
    return `${head}${sys}
      ${pc ? `<div class="ph-padx" data-key="pcnote"><p class="ph-pcnote">${esc(t('These play on a computer. Save one and it\'s in your Library in RecompLauncher on your PC, signed in with the same account.'))}</p></div>` : ''}
      <div class="ph-padx" data-key="find" style="margin-top:6px"><button type="button" class="ph-sfield ph-press" data-act="search">${ic('search')}<span>${esc(t('Search games, consoles, developers'))}</span></button></div>
      <section class="ph-sec" data-key="cons">${secHead(t('Consoles'), `<button type="button" data-sub="cons">${esc(t('See All'))}</button>`)}<div class="ph-cons">${cons.slice(0, 4).map((c) => conTile(c)).join('')}</div></section>
      <section class="ph-sec" data-key="all">${secHead(t('All Games'), sortBtn)}<div class="ph-grid long">${shown.map((a) => card(a)).join('')}</div>${tail}</section>`;
  }

  // ---------- Library ----------
  // The player's games: installed ones, the latest played first, then ones still on their way.
  // The line under one of the player's games: how long it was played. One on an iPhone's Home Screen
  // can't be seen being played, so for those it's the version that went to the store.
  const mineLine = (g) => (IOS && !(g && g.inside) ? (g && g.version ? tf('Version {v}', { v: verText(g.version) }) : '') : playedFor(g));
  function mineList() {
    const have = Object.values(S.library).sort((x, y) => (y.last_played || 0) - (x.last_played || 0) || (y.installed_at || 0) - (x.installed_at || 0)).map(libApp).filter(Boolean);
    const coming = Object.keys(S.jobs).filter((id) => !S.library[id]).map(appOf).filter(Boolean);
    return [...coming, ...have];
  }
  // An empty Library. iOS: a game is got, not installed (the store installs it).
  const libNone = () => (IOS ? t('Your games show up here once you get one.') : t('Your games show up here once you install one.'));
  function libLine(a) {
    const st = stateOf(a);
    if (st === 'update') return `<i class="ph-dot" style="--c:#34F2E8"></i> ${esc(t('Update Ready'))}`;
    if (st === 'busy') return esc(hands() ? jobText(a.id) : S.library[a.id] ? t('Updating') : t('Downloading'));
    if (st === 'paused') return esc(t('Paused'));
    return esc(mineLine(S.library[a.id]));
  }
  function libOver(a) {
    // Handed to the store in a moment, so there's no download to show a ring for.
    if (isBusy(a)) return hands() ? '' : `<span class="ph-ringp">${ring(a.id, 46)}</span>`;
    if (stateOf(a) === 'update') return `<span class="ph-badge"><i class="ph-dot" style="--c:#34F2E8"></i>${esc(t('Update'))}</span>`;
    return '';
  }
  // How the store checked the file a game has, the one its update gets, or the one Install gets
  // (app.js scanPill, the desktop's own), as a plain label: rows here are pressed as a whole.
  // A game the player brought themselves has none. `installed`: the file they have, update or not.
  function scanOf(a, installed) {
    const g = S.library[a.id], up = g && !installed && S.updates[a.id];
    if (a.local || a.soon || a.pc_only || (g && g.local)) return '';
    const file = up ? nextFile(a.id, up, { update: true }) : g ? haveFile(g) : relFile(a);
    return scanPill(Object.assign(file, { plain: true }));
  }
  // The Safety row's own box, or nothing for a game with no label. It's about the file the game has,
  // as in the big-screen Big Picture; the update's own is on its row.
  const safetyFact = (a) => { const pill = scanOf(a, true); return pill ? `<div class="ph-safety"><span>${esc(t('Safety'))}</span>${pill}</div>` : ''; };
  function dlRow(a) {
    const j = jobOf(a.id), paused = stateOf(a) === 'paused';
    const right = paused ? `<button type="button" class="ph-gb op ph-press" data-act="resume" data-id="${esc(a.id)}">${esc(t('Resume'))}</button>` : `<button type="button" class="ph-ibtn solid ph-press" data-act="cancel" data-id="${esc(a.id)}" aria-label="${esc(t('Cancel'))}">${ic('x', 's')}</button>`;
    return `<div class="ph-lrow ph-dlrow" data-key="d:${esc(a.id)}"><button type="button" class="ph-lmain ph-press" data-open="${esc(a.id)}"><span class="pic">${coverBox(a, 'dim')}<span class="ph-ringp">${ring(a.id, 36)}</span></span><span class="ph-col ph-grow"><span class="ph-gname">${esc(a.name)}</span><span class="ph-bar"><i data-pw="${esc(a.id)}" style="width:${pct(j)}%"></i></span><span class="ph-gsub" data-pt="${esc(a.id)}">${esc(jobText(a.id))}</span>${S.library[a.id] ? scanOf(a) : ''}</span></button>${right}</div>`;
  }
  function paneDownloads() {
    const ids = uniq([...Object.keys(S.jobs), ...Object.keys(S.paused || {})]);
    const list = ids.map(appOf).filter(Boolean);
    if (!list.length) return empty('downloads', `${esc(t('Nothing is downloading.'))}<br>${esc(t('Downloads keep going while you browse.'))}`);
    return list.map(dlRow).join('');
  }
  function updatesList() {
    return Object.keys(S.library).map(appOf).filter((a) => a && stateOf(a) === 'update');
  }
  function paneUpdates() {
    const ups = updatesList();
    if (!ups.length) return empty('check', esc(t('Everything is up to date.')));
    const one = (a) => lrow(a, { sub: esc([a.version ? tf('Version {v}', { v: verText(a.version) }) : '', sizeOf(a)].filter(Boolean).join(' · ')) + scanOf(a), right: `<button type="button" class="ph-btn pri sm ph-press" data-act="update" data-id="${esc(a.id)}">${esc(t('Update'))}</button>` });
    // Each update opens the store on that game, so they go one at a time.
    const all = ups.length > 1 && !hands() ? `<button type="button" class="ph-btn sec sm ph-press" data-act="update-all">${esc(t('Update All'))}</button>` : '';
    return `<div class="ph-libh"><span class="ph-mut">${esc(tn(ups.length, '1 update ready', '{n} updates ready'))}</span>${all}</div>${ups.map(one).join('')}`;
  }
  // Saved games this device can get: the ones Saved for Later lists, and the number Account shows.
  // The saved list itself is the account's, from every system (a PC's saves too).
  const savedHere = () => savedItems().map((x) => x.a).filter((a) => a && !a.soon && forOS(a));
  function paneGames() {
    const mine = mineList();
    const savedList = savedHere();
    if (!mine.length && !savedList.length) return gate() + empty('library', esc(libNone()));
    const last = mine.find((a) => S.library[a.id] && S.library[a.id].last_played && a.hero && !isBusy(a));
    const jump = last ? `<button type="button" class="ph-jump ph-press" data-open="${esc(last.id)}" data-soft="1" data-key="jump">${fourBox(last, cardW(), 'hero') || img(heroUrl(last), 'bg')}<span class="ph-shade"></span><span class="foot"><span class="ph-col ph-grow"><span class="eye">${esc(t('Jump Back In'))}</span><span class="ph-disp">${esc(last.name)}</span><small>${esc(playedFor(S.library[last.id]))}</small></span><span class="ph-btn pri sm">${ic('play', 's')}${esc(t('Play'))}</span></span></button>` : '';
    const view = pref.libview(), grid = view !== 'list', wide = view === 'wide';
    const tile = (a) => `<button type="button" class="ph-gcard ph-press${wide ? ' wide' : ''}" data-open="${esc(a.id)}" data-key="g:${esc(a.id)}"><span style="position:relative;display:block">${wide ? wideBox(a, isBusy(a) ? 'dim' : '', 320) : coverBox(a, isBusy(a) ? 'dim' : '', '', 180)}${libOver(a)}</span><span class="ph-gname">${esc(a.name)}</span><span class="ph-gsub">${libLine(a)}</span></button>`;
    const line = (a) => lrow(a, { sub: libLine(a) });
    const games = mine.length ? `<div class="ph-libh" data-key="lh"><b>${esc(t('All Games'))} <span>${mine.length}</span></b><div class="ph-libv" data-key="lv" role="group" aria-label="${esc(t('Library View'))}">${[['grid', 'library', t('Covers')], ['wide', 'wide', t('Wide')], ['list', 'list', t('List')]].map(([k, icon, name]) => `<button type="button" class="ph-ibtn${k === view ? ' on' : ''} ph-press" data-act="libview" data-v="${k}" aria-label="${esc(name)}" aria-pressed="${k === view}">${ic(icon, 's')}</button>`).join('')}</div></div>${grid ? `<div class="ph-grid${wide ? ' wide' : ''}" data-key="lg">${mine.map(tile).join('')}</div>` : mine.map(line).join('')}` : '';
    const later = savedList.length ? `<div class="ph-libh" data-key="sh"><b>${esc(t('Saved for Later'))} <span>${savedList.length}</span></b></div>${savedList.map((a) => lrow(a)).join('')}` : '';
    return jump + games + later;
  }
  function viewLibrary() {
    const n = Object.keys(S.library).length;
    const bytes = Object.keys(S.library).map(appOf).reduce((sum, a) => sum + (a ? parseSize(sizeOf(a)) : 0), 0);
    // Games on the Home Screen are other apps the launcher can't see, so it can't say what they take.
    const sub = [tn(n, '1 game', '{n} games'), bytes && !hands() ? tf('{size} on this device', { size: fmtB(bytes) }) : ''].filter(Boolean).join(' · ');
    const dls = uniq([...Object.keys(S.jobs), ...Object.keys(S.paused || {})]).length, ups = updatesList().length;
    const count = (c) => (c ? `<span class="ph-cnt">${c}</span>` : '');
    return `<header class="ph-vhd" data-key="hd"><h1 class="ph-disp ph-vt">${esc(t('Library'))}</h1><p class="ph-vs">${esc(sub)}</p></header>
      <div class="ph-padx" data-key="seg" style="margin-top:6px">${seg('lib', [esc(t('Games')), ...(hands() ? [] : [esc(t('Downloads')) + count(dls)]), esc(t('Updates')) + count(ups)], P.libi, true)}</div>
      <div class="ph-lpw" data-key="panes"><div class="ph-lp" id="ph-lp" style="transform:translateX(${-P.libi * 100 * sx()}%)"><div>${paneGames()}</div>${hands() ? '' : `<div>${paneDownloads()}</div>`}<div>${paneUpdates()}</div></div></div>`;
  }

  // ---------- Coming Soon and Downloads, as tabs of their own ----------
  function viewSoon() {
    const list = visible().filter((a) => a.soon && forOS(a)).sort((x, y) => Number(isSaved(y.id)) - Number(isSaved(x.id)) || x.name.localeCompare(y.name));
    const head = `<header class="ph-vhd" data-key="hd"><h1 class="ph-disp ph-vt">${esc(t('Coming Soon'))}</h1><p class="ph-vs">${esc(t('Save a game and we\'ll let you know when it comes out.'))}</p></header>`;
    if (!list.length) return head + empty('soon', esc(t('Nothing is announced right now.')));
    const save = (a) => `<button type="button" class="ph-gb${isSaved(a.id) ? ' op' : ''} ph-press" data-act="save" data-id="${esc(a.id)}">${esc(isSaved(a.id) ? t('Saved') : t('Save'))}</button>`;
    return head + list.map((a) => lrow(a, { right: save(a) })).join('');
  }
  // ---------- Easy Setup: the player's own copies of their games ----------
  // Found anywhere on the phone (android_copies, phone_copies.rs) and offered in Android's file
  // picker under RecompLauncher (CopiesProvider.kt). The games are apps of their own that the
  // launcher can't set up from the inside, so a game that needs its file asks for it there and the
  // copy is a tap away. A game whose project sets up the player's copy on a PC (the website's
  // support.easy_setup) needs one, and its page says so until a copy is found.
  const CP = { files: null, access: null, looked: false, busy: false, asked: false };
  async function cpLoad(look) {
    if (CP.busy || S.os !== 'android') return;
    CP.busy = !!look;
    if (look) soon();
    try {
      const r = await invoke('android_copies', { look: !!look });
      Object.assign(CP, { files: Array.isArray(r && r.files) ? r.files : [], access: !!(r && r.access), looked: !!(r && r.looked) });
    } catch (e) { if (look) toast(String(e), true); }
    CP.busy = false;
    soon();
  }
  // A look through the phone the first time something wants one (a game that needs a copy, the
  // copies page), once a session; Look Again for the rest.
  const copyWant = () => { if (!CP.looked && !CP.asked && !CP.busy && CP.access !== false) { CP.asked = true; cpLoad(true); } };
  const copiesOf = (id) => (CP.files || []).filter((c) => Array.isArray(c.games) && c.games.includes(id));
  const needsCopy = (a) => !!(a && a.support && a.support.easy_setup);
  const copyBtn = () => CP.access === false
    ? `<button type="button" class="ph-btn sec sm ph-press" data-act="files" data-key="cpb">${esc(t('Allow Access'))}</button>`
    : `<button type="button" class="ph-btn sec sm ph-press" data-act="copy-look" data-key="cpb"${CP.busy ? ' disabled' : ''}>${CP.busy ? `<span class="ph-spin"></span>${esc(t('Looking…'))}` : esc(t('Look Again'))}</button>`;
  // On a game's page: the copy that's ready for it, or what it needs.
  function copyBox(a) {
    if (!a || a.pc_only || a.local || a.soon) return '';
    if (IOS) return iosCopyNote(a);
    const mine = copiesOf(a.id), id = esc(a.id);
    if (mine.length) {
      const c = mine[0];
      return `<div class="ph-panel ph-note ph-copy ok" data-key="copy:${id}"><span class="ib">${ic('check', 's')}</span><span class="ph-col ph-grow"><b>${esc(t('Your Copy Is Ready'))}</b><small dir="auto">${esc([c.name, c.folder || t('On this phone')].join(' · '))}</small><small>${esc(t('When the game asks for its file, open the menu in the file picker and choose RecompLauncher.'))}</small></span></div>`;
    }
    if (!needsCopy(a)) return '';
    const game = a.game || a.name;
    const line = CP.access === false
      ? tf('This game needs your own copy of {game}. Allow access to your files and the launcher looks for it on this phone.', { game })
      : tf('This game needs your own copy of {game}. Put it anywhere on this phone, then press Look Again.', { game });
    const what = copyWhat(a);
    return `<div class="ph-panel ph-note ph-copy" data-key="copy:${id}"><span class="ib">${ic('file', 's')}</span><span class="ph-col ph-grow"><b>${esc(t('Your Copy'))}</b><small>${esc(line)}</small>${what ? `<small class="ph-copywhat" dir="auto">${esc(what)}</small>` : ''}<span class="ph-row">${copyBtn()}</span></span></div>`;
  }
  // Which file it wants, as its profile asks for it ("Your Twilight Princess GameCube or Wii disc
  // image (.iso or .rvz)…").
  function copyWhat(a) {
    const said = ((a.launcher || {}).game || {}).label || '';
    return said && !/no game data/i.test(said) ? String(said) : '';
  }
  // Easy Setup on a phone: right after a game that needs the player's own copy is installed (not
  // updated), a sheet says what it needs and looks for it, the way a PC opens its Easy Setup
  // screen. The game is an app of its own, so the copy is handed over in its file picker: the sheet
  // says how, or what to put on the phone and Look Again. It follows the look as it goes (refresh).
  function easySheet(id) {
    const a = appOf(id);
    if (!a || !needsCopy(a)) return;
    if (IOS) return iosCopySheet(id);
    copyWant();
    P.easy = id;
    sheet(`<p class="ph-eyebrow">${esc(t('Easy Setup'))}</p>${sheetHead(a)}<div data-easy="${esc(a.id)}">${copyBox(a)}</div><div class="ph-row ph-easyacts"><button type="button" class="ph-btn pri wide ph-press" data-close="1" data-act="play" data-id="${esc(a.id)}">${ic('play', 's')}${esc(t('Play'))}</button><button type="button" class="ph-btn sec wide ph-press" data-close="1">${esc(t('Not Now'))}</button></div>`);
  }
  function easyPaint() {
    const box = P.easy && P.sheet && $('[data-easy]', el.sheet), a = box && appOf(P.easy);
    if (a) paint(box, copyBox(a));
  }
  // iOS: the player should know before Get that the game will ask for a copy of their own. Once it's
  // inside the launcher the copy can be put with it from here; a game on the Home Screen can't be
  // reached, so it asks for it itself.
  const iosCopyLine = (a, here = inside(a.id)) => {
    const words = { game: a.game || a.name, device: DEVICE };
    if (here) return tf('This game needs your own copy of {game}. Add it here, or pick it when the game asks.', words);
    if (hands() || S.library[a.id]) return tf('This game needs your own copy of {game}. Keep it in the Files app on this {device}: the game asks for it itself.', words);
    return tf('This game needs your own copy of {game}. Keep it in the Files app on this {device}: you add it once the game is here.', words);
  };
  function iosCopyNote(a) {
    if (!needsCopy(a)) return '';
    const what = copyWhat(a);
    const add = inside(a.id) && !isBusy(a) ? `<span class="ph-row">${addFilesBtn(a.id)}</span>` : '';
    return `<div class="ph-panel ph-note ph-copy" data-key="need:${esc(a.id)}"><span class="ib">${ic('file', 's')}</span><span class="ph-col ph-grow"><b>${esc(t('Your Copy'))}</b><small>${esc(iosCopyLine(a))}</small>${what ? `<small class="ph-copywhat" dir="auto">${esc(what)}</small>` : ''}${add}</span></div>`;
  }
  const addFilesBtn = (id) => `<button type="button" class="ph-btn sec sm ph-press" data-act="ios-files" data-id="${esc(id)}" data-key="cpf">${esc(t('Add Game Files'))}</button>`;
  // Right after a game that needs the player's own copy is installed for the first time. The library
  // hasn't been read again by then, so it's told that the game is here.
  function iosCopySheet(id) {
    const a = appOf(id), what = a && copyWhat(a);
    if (!a) return;
    sheet(`${sheetHead(a)}<h2 class="ph-disp" style="margin-top:14px">${esc(t('Add Your Copy'))}</h2><p class="ph-mut" style="margin:8px 0 18px">${esc(iosCopyLine(a, true))}</p>${what ? `<p class="ph-mut ph-copywhat" dir="auto" style="margin:-8px 0 18px">${esc(what)}</p>` : ''}
      <div class="ph-row ph-easyacts" data-addcopy><button type="button" class="ph-btn pri wide ph-press" data-act="ios-files" data-id="${esc(id)}">${ic('file', 's')}${esc(t('Add Game Files'))}</button><button type="button" class="ph-btn sec wide ph-press" data-close="1">${esc(t('Not Now'))}</button></div>`);
  }
  // The sheet above has done its part once a file is in.
  const addFiles = async (id) => { if (await window.iosGames.addFiles(id) && P.sheet && $('[data-addcopy]', el.sheet)) closeSheet(); };
  const copiesLine = () => (!CP.looked ? t('Your own copies of games, for the games that ask for them') : (CP.files || []).length ? tn(CP.files.length, '1 copy found on this phone', '{n} copies found on this phone') : t('None found on this phone yet'));
  // Settings > Your Game Copies: every copy found, and the games it's for.
  function copiesHTML() {
    const list = CP.files || [];
    const how = `<div class="ph-panel ph-note ph-copyhow"><span class="ib">${ic('file', 's')}</span><span class="ph-col ph-grow"><b>${esc(t('How It Works'))}</b><small>${esc(t('Some games need your own copy of the original game, like its ROM. Keep it anywhere on this phone: the launcher finds it, and when a game asks for its file, choose RecompLauncher in the file picker\'s menu.'))}</small></span></div>`;
    const row = (c) => {
      const games = (c.games || []).map(appOf).filter(Boolean), a = games[0];
      return `<div class="ph-srow" data-key="cp:${esc(c.path)}"><span class="thumb">${a ? img(coverUrl(a, 60)) : ''}</span><div class="t"><b dir="auto">${esc(c.name)}</b><span>${esc([c.folder || t('On this phone'), c.size ? fmtB(c.size) : ''].filter(Boolean).join(' · '))}</span>${games.length ? `<span>${esc(tf('For {games}', { games: games.map((g) => g.name).join(', ') }))}</span>` : ''}</div></div>`;
    };
    const empty = CP.access === false ? t('Allow access to your files and the launcher looks for your copies on this phone.')
      : CP.looked ? t('No copies of the Catalog\'s games on this phone yet.') : t('Press Look Again to look for your copies on this phone.');
    return subHead(t('Your Game Copies'), copiesLine()) + `<div class="ph-in" style="padding-bottom:40px"><div class="ph-padx">${how}<div class="ph-row ph-copyacts" data-key="cpacts">${copyBtn()}</div>${list.length ? '' : `<p class="ph-mut ph-copyempty" data-key="cpnone">${esc(empty)}</p>`}</div>${list.length ? `<div class="ph-panel ph-set" data-key="cplist">${list.map(row).join('')}</div>` : ''}</div>`;
  }

  // ---------- Saves: the copies kept after each game, and cloud saves ----------
  // Android keeps every app's own folders to itself: only games that keep their saves in the phone's
  // shared storage (the catalog's android_saves) can be copied, and only once the player allows All
  // files access. A phone's cloud copies are its own, apart from a PC's (cloud.rs, cloud_id).
  const savesLoad = () => { if (window.loadSavesAll) window.loadSavesAll().then(soon); };
  async function filesCheck() {
    if (S.os !== 'android') { P.files = true; return; }
    let now = P.files;
    try { const r = await invoke('android_files_access'); now = !!r.granted; if (r.device) P.model = r.device; } catch (e) { /* asked again next time */ }
    if (now !== P.files) { P.files = now; S.savesAll = null; soon(); }
    // Allowed just now, for Easy Setup: the look it was waiting for.
    if (now && CP.access === false) { CP.access = null; CP.asked = true; cpLoad(true); }
  }
  function svBadge(x) {
    if (x.state === 'conflict') return `<span class="ph-svb warn">${esc(t('Sync Now'))}</span>`;
    if (x.cloudOn === true && x.pending && (S.account || {}).signedIn) return `<span class="ph-svb">${esc(t('Going up'))}</span>`;
    if (x.cloudOn === true && (S.account || {}).signedIn) return `<span class="ph-svb ok">${ic('cloud', 'xs')}${esc(t('In the Cloud'))}</span>`;
    return `<span class="ph-svb">${esc(t('Only on This Phone'))}</span>`;
  }
  // A game in Saves with no copies yet. "Not played yet" only when it really hasn't been played: a game that
  // has been, but whose saves weren't found, says so, so it never reads as lost play time.
  function noSavesLine(x) {
    if (x.found) return t('Saves found, copied after you play');
    return (S.library[x.id] || {}).played_secs > 0 ? t('Played, but no saves found yet') : t('Not played yet');
  }
  const savesLine = () => t('After every session the launcher keeps a copy. Restore an older one any time.');
  // As a page (asPage), the page's own header takes the place of the tab's.
  function viewSaves(page) {
    const head = page ? '' : `<header class="ph-vhd" data-key="hd"><h1 class="ph-disp ph-vt">${esc(t('Saves'))}</h1><p class="ph-vs">${esc(savesLine())}</p></header>`;
    const o = S.savesAll;
    if (!o) { savesLoad(); return head + `<div class="ph-row ph-padx" style="gap:12px;padding-top:26px"><span class="ph-spin"></span><span class="ph-mut">${esc(t('Loading…'))}</span></div>`; }
    const acc = S.account || {};
    const games = (o.games || []).map((x) => ({ ...x, a: appOf(x.id) })).filter((x) => x.a);
    const known = games.filter((x) => x.known !== false);
    const out = games.length - known.length;
    const withSaves = known.filter((x) => x.copies).sort((x, y) => ((y.newest || {}).when || 0) - ((x.newest || {}).when || 0));
    const rest = known.filter((x) => !x.copies);
    const copies = withSaves.reduce((n, x) => n + x.copies, 0), size = withSaves.reduce((n, x) => n + x.size, 0);
    const inCloud = known.filter((x) => x.cloudOn === true).length;
    const used = acc.used || 0, quota = acc.quota || 150 * 1024 * 1024;
    const meter = (frac, cls) => { const on = frac > 0 ? Math.max(1, Math.round(Math.min(1, frac) * 16)) : 0; return `<div class="ph-meter ${cls}">${Array.from({ length: 16 }, (_, i) => `<i${i < on ? ' class="on"' : ''} style="animation-delay:${i * 25}ms"></i>`).join('')}</div>`; };
    const access = known.length && P.files === false
      ? `<div class="ph-panel ph-svacc" data-key="acc"><span class="ph-svi">${ic('key', 's')}</span><div class="ph-col ph-grow"><b>${esc(t('Allow All Files Access'))}</b><span class="ph-mut">${esc(t('Android asks first. Allow it once and the launcher can copy your games\' saves.'))}</span><button type="button" class="ph-btn pri sm ph-press" data-act="files">${esc(t('Open Settings'))}</button></div></div>` : '';
    const phoneCard = `<div class="ph-panel ph-svc"><div class="ph-row" style="gap:10px"><span class="ph-svi">${ic('phone', 's')}</span><div class="ph-col"><b>${esc(t('On This Phone'))}</b><small>${esc(tn(withSaves.length, '1 game with saves', '{n} games with saves'))}</small></div></div>${meter(known.length ? withSaves.length / known.length : 0, 'a')}<div class="ph-row ph-svn"><b>${esc(fmtB(size) || '0 KB')}</b><small>${esc(tn(copies, '1 copy kept', '{n} copies kept'))}</small></div></div>`;
    const cloudCard = acc.signedIn
      ? `<div class="ph-panel ph-svc"><div class="ph-row" style="gap:10px"><span class="ph-svi">${ic('cloud', 's')}</span><div class="ph-col"><b>${esc(t('Cloud Saves'))}</b><small>${esc(tn(inCloud, '1 game on this phone backs up', '{n} games on this phone back up'))}</small></div></div>${meter(used / quota, 'b')}<div class="ph-row ph-svn"><b class="ph-svq">${esc(tf('{used} of {quota} used', { used: fmtB(used) || '0 KB', quota: fmtB(quota) }))}</b></div></div>`
      : `<div class="ph-panel ph-svc"><div class="ph-row" style="gap:10px"><span class="ph-svi">${ic('cloud', 's')}</span><div class="ph-col"><b>${esc(t('Cloud Saves'))}</b><small>${esc(t('Sign in to keep your saves in the cloud.'))}</small></div></div><button type="button" class="ph-btn pri sm wide ph-press" data-act="signin" style="margin-top:14px">${esc(t('Sign In'))}</button></div>`;
    const auto = acc.signedIn ? `<div class="ph-panel ph-set" data-key="auto"><div class="ph-srow"><div class="t"><b>${esc(t('Back Up to the Cloud'))}</b><span>${esc(t('After you play, a copy goes to your account'))}</span></div>${sw('cloudall', ui().cloud_all === true)}</div></div>` : '';
    const row = (x) => { const n = x.newest || {}; return `<div class="ph-panel ph-svrow" data-key="sv:${esc(x.id)}"><button type="button" class="ph-press" data-act="copies" data-id="${esc(x.id)}">${coverBox(x.a)}<span class="ph-col ph-grow" style="gap:4px;min-width:0"><span class="ph-gname">${esc(x.a.name)}</span><span class="ph-gsub">${esc(tf('Last saved {when}', { when: ago(n.when) }))}</span>${svBadge(x)}</span><span class="ph-col ph-svm"><b>${esc(tn(x.copies, '1 copy', '{n} copies'))}</b><small>${esc(fmtB(x.size))}</small></span></button><button type="button" class="ph-ibtn solid ph-press" data-act="backup" data-id="${esc(x.id)}" aria-label="${esc(t('Back Up Now'))}"${S.running && S.running.has && S.running.has(x.id) ? ' disabled' : ''}>${ic('up', 's')}</button></div>`; };
    const quiet = (x) => `<div class="ph-lrow" data-key="sq:${esc(x.id)}"><button type="button" class="ph-lmain ph-press" data-open="${esc(x.id)}">${coverBox(x.a)}<span class="ph-col ph-grow"><span class="ph-gname">${esc(x.a.name)}</span><span class="ph-gsub">${esc(noSavesLine(x))}</span></span></button></div>`;
    const list = withSaves.length ? `<section class="ph-sec ph-svsec" data-key="svh">${secHead(t('Games'))}${withSaves.map(row).join('')}</section>` : '';
    const later = rest.length ? `<section class="ph-sec ph-svsec" data-key="svq">${secHead(t('No saves yet'))}${rest.map(quiet).join('')}</section>` : '';
    const none = !known.length ? empty('saves', esc(t('Games that keep their saves in the phone\'s shared storage show up here once you install one.'))) : '';
    // Which ones, a tap away: the count alone left the player guessing.
    const awayNames = games.filter((x) => x.known === false).map((x) => x.a.name).sort((x, y) => x.localeCompare(y));
    const away = out ? `<details class="ph-mut ph-padx ph-svout" data-key="out"><summary>${esc(tn(out, '1 game keeps its saves where Android doesn\'t let the launcher in.', '{n} games keep their saves where Android doesn\'t let the launcher in.'))}</summary><p>${esc(awayNames.join(', '))}</p></details>` : '';
    const cloud = acc.signedIn ? cloudSection() : '';
    return head + access + `<div class="ph-svcards ph-padx" data-key="cards">${phoneCard}${cloudCard}</div>` + auto + list + (known.length ? cloud + later : none + cloud) + away;
  }
  // ---------- Saves: what's in the cloud ----------
  // Everything the account keeps in cloud saves, from every device: this phone's games, and a PC's,
  // which the phone only shows (they go back on a PC, from RecompLauncher there). A phone's copies
  // are kept under `<id>.android`, apart from a PC's (cloud.rs, cloud_id). Asked for when Saves
  // shows, at most once a minute, and again after a copy goes up.
  const CL = { list: null, busy: false, at: 0, moved: false };
  function cloudLoad(force) {
    if (CL.busy || !(S.account || {}).signedIn) return;
    if (!force && CL.list && Date.now() - CL.at < 60e3) return;
    CL.busy = true;
    invoke('android_cloud_saves').then((r) => { CL.list = r && Array.isArray(r.games) ? r : { games: [] }; }, () => { if (!CL.list || CL.list.error) CL.list = { error: true }; })
      .finally(() => { CL.busy = false; CL.at = Date.now(); soon(); });
  }
  // The account's cloud games, one per game, newest first: its PC copies and its phone copies.
  function cloudGames(r) {
    const by = new Map();
    for (const g of r && Array.isArray(r.games) ? r.games : []) {
      if (!g || typeof g.game !== 'string' || !Array.isArray(g.versions) || !g.versions.length) continue;
      const phone = g.game.endsWith('.android'), id = phone ? g.game.slice(0, -8) : g.game;
      let e = by.get(id);
      if (!e) by.set(id, (e = { id, name: '', cover: '', pc: [], phone: [], newest: 0, size: 0 }));
      if (!e.name || !phone) e.name = String(g.name || '').replace(/ \(Android\)$/, '');
      if (!e.cover && typeof g.cover === 'string') e.cover = g.cover;
      for (const v of g.versions) {
        (phone ? e.phone : e.pc).push(v);
        e.newest = Math.max(e.newest, Number(v.made) || 0);
        e.size += Number(v.size) || 0;
      }
    }
    return [...by.values()].sort((x, y) => y.newest - x.newest);
  }
  const cloudName = (e) => { const a = appOf(e.id); return a ? a.name : e.name || e.id; };
  // The game's cover: this phone's listing, else the one the website gives for a PC game (its
  // catalog cover), else a cloud.
  const cloudArt = (e) => { const a = appOf(e.id) || (e.cover ? { id: e.id, name: cloudName(e), cover: e.cover } : null); return a ? coverBox(a) : `<span class="ph-clcov">${ic('cloud')}</span>`; };
  const cloudTags = (e) => (e.pc.length ? `<span class="ph-svb">${ic('pc', 'xs')}${esc(t('PC'))}</span>` : '') + (e.phone.length ? `<span class="ph-svb ok">${ic('phone', 'xs')}${esc(t('Phone'))}</span>` : '');
  function cloudSection() {
    cloudLoad(false);
    const r = CL.list, top = secHead(t('In Your Cloud'));
    if (!r) return `<section class="ph-sec ph-svsec" data-key="svc">${top}<div class="ph-row ph-padx ph-clload" data-key="svcload"><span class="ph-spin"></span><span class="ph-mut">${esc(t('Loading…'))}</span></div></section>`;
    const list = cloudGames(r);
    if (r.error && !list.length) return `<section class="ph-sec ph-svsec" data-key="svc">${top}<p class="ph-mut ph-padx">${esc(t('Can\'t be reached right now'))}</p></section>`;
    if (!list.length) return `<section class="ph-sec ph-svsec" data-key="svc">${top}<p class="ph-mut ph-padx">${esc(t('Nothing in the cloud yet'))}</p></section>`;
    const row = (e) => { const n = e.pc.length + e.phone.length; return `<div class="ph-panel ph-svrow" data-key="cl:${esc(e.id)}"><button type="button" class="ph-press" data-act="cloud-view" data-id="${esc(e.id)}">${cloudArt(e)}<span class="ph-col ph-grow" style="gap:4px;min-width:0"><span class="ph-gname" dir="auto">${esc(cloudName(e))}</span><span class="ph-gsub">${esc(tf('Last saved {when}', { when: ago(e.newest) }))}</span><span class="ph-row ph-cltags">${cloudTags(e)}</span></span><span class="ph-col ph-svm"><b>${esc(tn(n, '1 copy', '{n} copies'))}</b><small>${esc(fmtB(e.size))}</small></span></button></div>`; };
    return `<section class="ph-sec ph-svsec" data-key="svc">${top}${list.map(row).join('')}</section>`;
  }
  // One game's cloud copies. A PC's are only shown; this phone's go back like any copy (Restore),
  // when the game is on the phone.
  function cloudSheet(id) {
    const e = cloudGames(CL.list).find((x) => x.id === id);
    if (!e) return;
    const a = appOf(id), here = ((S.savesAll || {}).games || []).some((x) => x.id === id);
    const n = e.pc.length + e.phone.length;
    const headLine = esc([tn(n, '1 copy', '{n} copies'), fmtB(e.size)].filter(Boolean).join(' · '));
    const pic = a || (e.cover ? { cover: e.cover } : null);
    const head = `<div class="ph-shead"><span class="thumb">${pic ? img(coverUrl(pic, 60)) : `<span class="ph-clcov sm">${ic('cloud', 's')}</span>`}</span><div class="ph-col ph-grow"><b dir="auto">${esc(cloudName(e))}</b><small>${headLine}</small></div></div>`;
    const inner = (c, icon) => `${ic(icon, 's')}<span class="ph-col ph-grow" style="gap:2px"><b>${esc(agoCap(c.made))}</b><small class="ph-mut" dir="auto">${esc([c.device, fmtB(c.size)].filter(Boolean).join(' · '))}</small></span>`;
    const view = (c, icon) => `<div class="ph-step ph-clstep">${inner(c, icon)}</div>`;
    const take = (c) => `<button type="button" class="ph-step ph-press" data-act="restore" data-id="${esc(id)}" data-v="${esc(c.v)}">${inner(c, 'phone')}<span class="ph-mut" style="font-size:12.5px">${esc(t('Restore'))}</span></button>`;
    const pc = e.pc.length ? `<p class="ph-eyebrow ph-cleye">${ic('pc', 'xs')}${esc(t('PC'))}</p>${e.pc.map((c) => view(c, 'pc')).join('')}<p class="ph-mut ph-clnote">${esc(t('Put these back from RecompLauncher on your PC.'))}</p>` : '';
    const ph = e.phone.length ? `<p class="ph-eyebrow ph-cleye">${ic('phone', 'xs')}${esc(t('Phone'))}</p>${e.phone.map((c) => (here ? take(c) : view(c, 'phone'))).join('')}${here ? '' : `<p class="ph-mut ph-clnote">${esc(t('Install this game on the phone to put one back.'))}</p>`}` : '';
    sheet(head + ph + pc);
  }
  // A game's copies, on this phone and in the cloud; one tapped asks before it's put back.
  async function copiesSheet(id, pick) {
    const a = appOf(id);
    if (!a) return;
    P.copies = id;
    if (!pick) sheet(sheetHead(a) + `<div class="ph-row" style="gap:12px;padding:20px 0"><span class="ph-spin"></span><span class="ph-mut">${esc(t('Loading…'))}</span></div>`);
    let info;
    try { info = await invoke('saves_info', { id }); } catch (e) { closeSheet(); return fail(e); }
    if (P.copies !== id || !P.sheet) return;
    const line = (c, cloud) => `<button type="button" class="ph-step ph-press" data-act="restore" data-id="${esc(id)}" ${cloud ? `data-v="${esc(c.v)}"` : `data-name="${esc(c.name)}"`}>${ic(cloud ? 'cloud' : 'saves', 's')}<span class="ph-col ph-grow" style="gap:2px"><b>${esc(agoCap(cloud ? c.made : c.when))}</b><small class="ph-mut">${esc([c.device, fmtB(c.size)].filter(Boolean).join(' · '))}</small></span><span class="ph-mut" style="font-size:12.5px">${esc(t('Restore'))}</span></button>`;
    const local = info.local || [], cloud = (info.cloud || []).filter(() => (S.account || {}).signedIn);
    const body = (local.length ? `<p class="ph-eyebrow">${esc(t('On This Phone'))}</p>${local.map((c) => line(c, false)).join('')}` : '')
      + (cloud.length ? `<p class="ph-eyebrow" style="margin-top:14px">${esc(t('Cloud Saves'))}</p>${cloud.map((c) => line(c, true)).join('')}` : '')
      + (!local.length && !cloud.length ? `<p class="ph-mut">${esc(t('No copies yet. One is made after you play.'))}</p>` : '');
    paint(el.sheet, '<div class="ph-grab"></div>' + sheetHead(a) + body);
  }
  function restoreAsk(b) {
    const a = appOf(b.dataset.id);
    if (!a) return;
    const attr = b.dataset.v ? `data-v="${esc(b.dataset.v)}"` : `data-name="${esc(b.dataset.name)}"`;
    paint(el.sheet, `<div class="ph-grab"></div>${sheetHead(a)}<h2 class="ph-disp ph-svh">${esc(t('Restore this save?'))}</h2><p class="ph-mut ph-svp">${esc(t('The game goes back to this save. What\'s there now is kept as a copy first, so you can switch back.'))}</p>
      <button type="button" class="ph-btn pri wide ph-press" data-act="restore-go" data-id="${esc(a.id)}" ${attr} style="margin-top:16px">${esc(t('Restore'))}</button><button type="button" class="ph-btn sec wide ph-press" data-close="1" style="margin-top:10px">${esc(t('Cancel'))}</button>`);
  }

  const viewDownloads = () => `<header class="ph-vhd" data-key="hd"><h1 class="ph-disp ph-vt">${esc(t('Downloads'))}</h1><p class="ph-vs">${esc(t('Downloads keep going while you browse.'))}</p></header>${paneDownloads()}`;

  // ---------- Settings ----------
  // Optimization Mode's line says when it came on by itself, so a player who wonders why it's flat
  // knows; turning it off (or on) is theirs from then on.
  const liteLine = () => (IOS ? t('Flat and still: no blurs, glows or moving extras. Smoother on older devices.') : t('Flat and still: no blurs, glows or moving extras. Smoother on older phones.')) + (typeof ui().phone_lite !== 'boolean' && weakPhone() ? ' ' + t('On by itself on this phone.') : '');
  // Settings is a short list of groups, each opening its own page (as Android's own Settings does):
  // one long page of everything was hard to find your way around. The rows are the same as before.
  const SET_GROUPS = [
    { k: 'look', icon: 'pen', c: '#7c6cff', title: N_('Appearance'), line: N_('Theme, display size, vibration and the menu bar') },
    { k: 'covers', icon: 'layers', c: '#ff8a3d', title: N_('Covers and Names'), line: N_('Home rows, the Library view and how covers look') },
    { k: 'bp', icon: 'tv', c: '#2fb7ff', title: N_('Big Picture Mode'), line: N_('Controllers, the home screen and when it opens') },
    { k: 'cat', icon: 'catalog', c: '#23c483', title: N_('Catalog and Updates'), line: N_('The list of recomps, game updates and reviews') },
    { k: 'stor', icon: 'box', c: '#f5b928', title: N_('Storage'), line: IOS ? N_('The space your games take') : N_('Your game copies and the space your games take') },
    { k: 'ease', icon: 'eye', c: '#ff5c8a', title: N_('Accessibility'), line: N_('Bold text, contrast, motion and Optimization Mode') },
    { k: 'help', icon: 'shield', c: '#8a97a8', title: N_('Help and Privacy'), line: N_('Report a problem, logs and what\'s shared') },
    { k: 'about', icon: 'phone', c: '#5d7bff', title: N_('About'), line: N_('Language, Discord, the version and starting over') },
  ];
  const SET_SPLIT = [['look', 'covers', 'bp'], ['cat', 'stor'], ['ease', 'help', 'about']];
  // Games on an iPhone's Home Screen are other apps, whose space the launcher can't see.
  const setSplit = () => (hands() ? SET_SPLIT.map((ks) => ks.filter((k) => k !== 'stor')) : SET_SPLIT);
  // What the two sharing switches say they send. iOS can't see a game being played, nor what the
  // device is made of, so its lines leave those out.
  const usageLine = () => (IOS ? t('Which games you get, and what went wrong when one won\'t install. No names, no files.') : t('Your phone\'s model, which games you play and for how long, and what went wrong when one won\'t install. No names, no files.'));
  const statsLine = () => (IOS ? t('When the launcher is open, under a random ID that isn\'t linked to you or your account.') : t('When the launcher is open and which recomps are being played, under a random ID that isn\'t linked to you or your account.'));
  // What a reset leaves alone. A game on an iPhone's Home Screen has its saves in its own app.
  const resetLine = () => (hands() ? t('Every setting goes back to how it started. Your games stay.') : t('Every setting goes back to how it started. Your games and saves stay.'));
  function viewSettings() {
    const acc = S.account || {}, user = acc.signedIn && acc.user ? acc.user : null;
    const face = user && user.avatar ? img(user.avatar) : user ? esc((user.username || '?').slice(0, 1).toUpperCase()) : ic('user');
    const row = (g) => `<button type="button" class="ph-srow ph-press ph-setgo" data-sub="set" data-k="${g.k}" data-key="sg:${g.k}"><span class="ph-settile" style="--c:${g.c}">${ic(g.icon, 's')}</span><div class="t"><b>${esc(t(g.title))}</b><span>${esc(t(g.line))}</span></div><span class="ph-mut">${ic('chev', 's')}</span></button>`;
    const byK = Object.fromEntries(SET_GROUPS.map((g) => [g.k, g]));
    return `<header class="ph-vhd" data-key="hd"><h1 class="ph-disp ph-vt">${esc(t('Settings'))}</h1></header>
      <button type="button" class="ph-panel ph-set link ph-press" data-sub="account" data-key="acc"><span class="ph-ibtn ph-avatar big">${face}</span><span class="ph-col ph-grow"><b>${esc(user ? user.username : t('Sign In'))}</b><small>${esc(user ? t('Signed in. Your saved games follow you.') : t('Keep your saved games with your account.'))}</small></span><span class="ph-mut">${ic('chev', 's')}</span></button>
      ${teaches() ? `<button type="button" class="ph-panel ph-set link ph-press" data-sub="learn" data-key="learn"><span class="ph-settile" style="--c:#12b5c9">${ic('spark', 's')}</span><span class="ph-col ph-grow"><b>${esc(t('Learn'))}</b><small>${esc(t('Your first game, your own copies, controllers and more'))}</small></span><span class="ph-mut">${ic('chev', 's')}</span></button>` : ''}
      <div class="ph-setcols ph-setgroups" data-key="cols">${setSplit().map((ks, i) => `<div class="ph-panel ph-set" data-key="sgp${i}">${ks.map((k) => row(byK[k])).join('')}</div>`).join('')}</div>`;
  }
  // One group's page: its rows, in one panel or a few with their own headings.
  function setGroupHTML(k) {
    const g = SET_GROUPS.find((x) => x.k === k) || SET_GROUPS[0];
    const mine = Object.keys(S.library).map(appOf).filter(Boolean);
    const bytes = mine.map((a) => parseSize(sizeOf(a)));
    const total = bytes.reduce((x, y) => x + y, 0);
    const lang = (LANGS.find((l) => l[0] === ui().lang) || [])[1] || langAuto();
    const srow = (title, sub, right) => `<div class="ph-srow"><div class="t"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>${right || ''}</div>`;
    const link = (icon, title, sub, attr) => `<button type="button" class="ph-srow ph-press" ${attr}>${ic(icon, 's')}<div class="t"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div><span class="ph-mut">${ic('chev', 's')}</span></button>`;
    const tabs = pref.tabs();
    const tabRow = (k) => `<div class="ph-srow">${ic(k, 's')}<div class="t"><b>${esc(t(TABS[k]))}</b></div>${sw('tab:' + k, tabs.includes(k), TABS_FIXED.includes(k))}</div>`;
    // Before the first game: Android has the player's game copies to show there, an iPhone nothing else.
    const storNone = IOS ? empty('box', esc(libNone())) : '';
    const stor = (a, i) => `<div class="ph-srow" data-key="st:${esc(a.id)}"><span class="thumb">${img(coverUrl(a, 60))}</span><div class="t"><b>${esc(a.name)}</b><span>${esc(sizeOf(a))}</span></div><button type="button" class="ph-ibtn ph-press ph-mut" data-act="uninstall" data-id="${esc(a.id)}" aria-label="${esc(tf('Uninstall {name}', { name: a.name }))}">${ic('trash', 's')}</button></div>`;
    const panel = (key, title, body) => `<div class="ph-panel ph-set" data-key="${key}">${title ? `<h3>${esc(title)}</h3>` : ''}${body}</div>`;
    const P_ = {
      look: () => panel('look', '', `${srow(t('Theme'), t('OLED is pure black to save battery'), `<div class="ph-pick" style="width:188px">${seg('theme', [esc(t('Dark')), 'OLED', esc(tc('Light|theme'))], THEMES.indexOf(pref.theme()))}</div>`)}
        ${srow(t('Display Size'), t('Bigger or smaller text, buttons and covers'), `<div class="ph-pick" style="width:204px">${seg('size', SIZE_LABELS, SIZE_KEYS.indexOf(pref.size()))}</div>`)}
        ${IOS ? '' : srow(t('Menu Labels'), t('Show names under the menu icons'), sw('labels', pref.labels()))}
        ${srow(t('Vibrate on Taps'), '', sw('haptics', pref.haptics()))}
        ${window.secondHere && window.secondHere() ? srow(t('Second Screen'), t('The smaller screen shows your player card and your games. Tap a game there to open it here.'), sw('second', ui().second_screen !== 'off')) : ''}`) + panel('menu', t('Menu Bar'), `<div class="ph-srow" style="min-height:0;padding:8px 0 4px"><span class="ph-mut" style="font-size:12.5px">${esc(tf('Pick 3 to 5 tabs. {n} chosen.', { n: tabs.length }))}</span></div>
        ${Object.keys(TABS).map(tabRow).join('')}`),
      covers: () => panel('covers', '', `${srow(t('Home Rows'), t('Covers, or each game\'s wide Grid picture'), `<div class="ph-pick" style="width:150px">${seg('rows', [esc(t('Covers')), esc(t('Wide'))], pref.rows() === 'wide' ? 1 : 0)}</div>`)}
        ${link('home', t('Show and Order Rows'), t('Pick which rows Home shows, and their order'), 'data-act="rows" data-kind="home"')}
        ${srow(t('Library View'), t('Covers, wide Grid pictures, or a list'), `<div class="ph-pick" style="width:204px">${seg('libview', [esc(t('Covers')), esc(t('Wide')), esc(t('List'))], ['grid', 'wide', 'list'].indexOf(pref.libview()))}</div>`)}
        ${srow(t('Covers Only'), t('Hide the names under game covers.'), sw('bare', !!ui().hide_names))}
        ${srow(t('Console Labels on Covers'), t('A strip across the top of each cover with its console, like the band on a real game box.'), sw('cvl', !!ui().cover_labels))}
        ${srow(t('Show Game Names'), t('Name every recomp after its game, like Tears of the Kingdom instead of TotK Recomp. Names you gave games yourself stay.'), sw('gnames', !!ui().game_names))}
        ${srow(t('Show Game Media'), t('Every version of a game shows the same cover, background and logo: the recommended version\'s.'), sw('gmedia', !!ui().game_media))}`),
      bp: () => panel('bp', '', `${srow(t('Big Picture Style'), t('Phone is made for this screen. Full is the big-screen one tablets and PCs have.'), `<div class="ph-pick" style="width:150px">${seg('bpstyle', [esc(t('Phone')), esc(t('Full'))], pref.bpStyle() === 'full' ? 1 : 0)}</div>`)}
        ${pref.bpStyle() === 'phone' ? srow(t('Big Picture Size'), t('Bigger or smaller text, buttons and covers in Big Picture'), `<div class="ph-pick" style="width:204px">${seg('bpsize', SIZE_LABELS, SIZE_KEYS.indexOf(pref.bpSize()))}</div>`) : ''}
        ${srow(t('Start in Big Picture Mode'), t('Opens full screen, ready for a controller. Good for a TV or a handheld.'), sw('bpstart', !!S.settings.start_in_tv))}
        ${srow(t('When a Controller Connects'), t('Ask each time, switch to the controller view, or keep the phone view and use the controller in it.'), `<div class="ph-pick" style="width:230px">${seg('padmode', [esc(t('Ask')), esc(t('Controller')), esc(t('Phone'))], PAD_MODES.indexOf(pref.padMode()))}</div>`)}
        <div class="ph-srow"><button type="button" class="ph-btn sec wide ph-press" data-act="tv">${ic('tv', 's')}${esc(t('Open Big Picture Now'))}</button></div>`),
      cat: () => panel('cat', '', `${srow(t('Hide AI-assisted Recomps'), t('Recomps whose developers used AI tools for code, art, writing or voice won\'t show in the Catalog.'), sw('hideai', !!S.settings.hide_ai))}
        ${PC_DISCOVERY ? srow(t('PC Discovery'), t('Look through the recomps that play on a computer too, in the Catalog and search, and save them for your PC.'), sw('pcdisc', pcOn())) : ''}
        ${iosRows((icon, title, sub, attr) => link(icon, title, sub, attr))}
        ${link('refresh', t('Refresh Catalog'), t('Get the newest list of recomps, their releases and their art now'), 'data-act="refresh-cat"')}
        ${link('downloads', t('Check for Game Updates'), updatesList().length ? tn(updatesList().length, '1 update ready', '{n} updates ready') : t('Looks for new releases of your games now'), 'data-act="check-upd"')}
        ${link('phone', IOS ? t('Launcher Updates') : t('Check for Launcher Updates'), tf('You have {v}', { v: S.version || '' }), 'data-act="self-upd"')}
        ${IOS ? '' : link('box', t('Bring Your Own Recomps'), t('Adds recomps and other games on this phone to your Library'), 'data-act="find-recomps"')}`) + panel('rev', t('Reviews'), `${hands() ? '' : srow(t('Ask After Playing'), t('After you play a game for a while, the launcher asks how it ran. Never again for a game you\'ve reviewed.'), sw('revask', window.reviewAskOn ? window.reviewAskOn() : true))}
        ${link('star', t('Your Reviews'), t('Every review you wrote, with any answer from its developer'), 'data-act="my-revs"')}`),
      stor: () => (S.os === 'android' ? panel('ezs', t('Easy Setup'), `${link('file', t('Your Game Copies'), copiesLine(), 'data-sub="copies"')}`) : '') + (mine.length ? panel('stor', '', `<div class="ph-storh"><b>${esc(total ? fmtB(total) : '')}</b><span>${esc(tn(mine.length, '1 game', '{n} games'))}</span></div>
        ${total ? `<div class="ph-stor">${mine.map((a, i) => `<i style="flex:${(bytes[i] || 0) / total};--c:${conColor(oneConsole(a))};animation-delay:${i * 60}ms"></i>`).join('')}</div>` : ''}${mine.map(stor).join('')}`) : storNone),
      ease: () => panel('ease', '', `${srow(t('Bold Text'), t('Heavier letters everywhere, easier to read'), sw('bold', pref.bold()))}
        ${srow(t('High Contrast'), t('Stronger text and edges'), sw('contrast', pref.contrast()))}
        ${srow(t('Reduce Transparency'), t('Solid menus and buttons instead of see-through ones'), sw('solid', pref.solid()))}
        ${srow(t('Reduce Motion'), t('Pages change without sliding or zooming'), sw('still', pref.still() || pref.lite(), pref.lite()))}
        ${srow(t('Optimization Mode'), liteLine(), sw('lite', pref.lite()))}`),
      help: () => panel('help', '', `${link('bug', t('Report a Problem'), t('Something broke, an idea, or what you think so far. It goes straight to the developer.'), 'data-act="report"')}
        ${link('notes', t('Copy Logs'), t('What the launcher did lately, to paste for the developer when something goes wrong'), 'data-act="copy-logs"')}
        ${teaches() ? srow(t('Show Tips'), t('A short hint the first time something comes up'), sw('tips', LEARN.tipsOn())) : ''}
        ${srow(t('Share Usage and Diagnostics'), usageLine(), sw('usage', !!S.settings.share_usage))}
        ${srow(t('Share Anonymous Usage Stats'), statsLine(), sw('stats', !!S.settings.share_stats))}`),
      about: () => panel('about', '', `${link('lang', t('Language'), lang, 'data-act="lang"')}
        ${link('discord', 'Discord', t('Help, news and other players'), 'data-act="discord"')}
        ${link('heart', t('Support Us'), t('Help keep it running and growing'), 'data-act="support"')}
        ${link('globe', 'recomplauncher.com', '', 'data-act="site"')}
        ${IOS ? link('box', 'LiveContainer', t('Runs the games inside the launcher. Open source, under the AGPL 3.0.'), 'data-act="url" data-url="https://github.com/LiveContainer/LiveContainer"') : ''}
        ${srow(tf('RecompLauncher {v}', { v: S.version || '' }), engine(), '')}`) + panel('over', t('Start Over'), `${link('undo', t('Reset Settings'), resetLine(), 'data-act="reset-set"')}
        ${link('spark', t('Run First-Time Setup Again'), t('Nothing is deleted.'), 'data-act="reset-setup"')}`),
    };
    return subHead(t(g.title), t(g.line)) + `<div class="ph-in ph-setpage" style="padding-bottom:40px" data-key="sgpage:${g.k}"><div class="ph-setcols">${P_[g.k]()}</div></div>`;
  }
  // A setting that changes other rows: Settings and the group's page open on it are drawn again.
  function drawSettings() {
    // A setting can finish saving after the big-screen Big Picture has taken over: nothing of this
    // layout is there to draw then.
    if (!P.on) return;
    drawView('settings');
    const s = P.subs[P.subs.length - 1];
    if (s && s.t === 'set') { const y = el.sp.scrollTop; paint(el.sp, subHTML(s)); el.sp.scrollTop = y; }
  }

  // Achievements as a tab of its own, when it's picked for the menu (Settings, Menu Bar).
  const viewAch = () => `<header class="ph-vhd" data-key="hd"><h1 class="ph-disp ph-vt">${esc(t('Achievements'))}</h1></header><div class="ph-in" data-key="ach">${achHTML()}</div>`;
  const VIEW = { home: viewHome, catalog: viewCatalog, library: viewLibrary, downloads: viewDownloads, saves: viewSaves, ach: viewAch, soon: viewSoon, settings: viewSettings };

  // ---------- a game's page ----------
  // What the button that gets a game says. iOS: Get, as its lists say, since the launcher only hands
  // the game to the store that installs it.
  const getWord = () => (IOS ? t('Get') : t('Install'));
  // The main button for a game: Install, the download's progress, Update, Play.
  function ctaHTML(a) {
    const id = esc(a.id), st = stateOf(a), j = jobOf(a.id);
    const more = `<button type="button" class="ph-ibtn solid ph-press" data-menu="${id}" aria-label="${esc(t('More Options'))}">${ic('more')}</button>`;
    const saveBtn = `<button type="button" class="ph-ibtn solid ph-press${isSaved(a.id) ? ' on' : ''}" data-act="save" data-id="${id}" aria-label="${esc(isSaved(a.id) ? t('Saved') : t('Save for Later'))}">${ic('bookmark')}</button>`;
    if (st === 'busy' && j && j.phase === 'download' && j.total) return `<div class="ph-dl"><i data-pw="${id}" style="width:${pct(j)}%"></i><span>${esc(t('Downloading'))}</span><span data-pt="${id}">${esc(jobText(a.id))}</span></div><button type="button" class="ph-rbtn ph-press" data-act="cancel" data-id="${id}" aria-label="${esc(t('Cancel'))}">${ring(a.id, 50)}${ic('x', 's')}</button>`;
    if (st === 'busy') return `<div class="ph-dl mid"><span class="ph-spin"></span><span data-pt="${id}">${esc(jobText(a.id) || t('Getting ready'))}</span></div><button type="button" class="ph-ibtn solid ph-press" data-act="cancel" data-id="${id}" aria-label="${esc(t('Cancel'))}">${ic('x', 's')}</button>`;
    if (st === 'paused') return `<button type="button" class="ph-btn pri ph-press" data-act="resume" data-id="${id}">${ic('downloads', 's')}${esc(t('Resume'))}</button><button type="button" class="ph-ibtn solid ph-press" data-act="cancel" data-id="${id}" aria-label="${esc(t('Cancel'))}">${ic('x', 's')}</button>`;
    if (st === 'installed' || st === 'running') return `<button type="button" class="ph-btn pri ph-press${P.just === a.id ? ' ph-burst' : ''}" data-act="play" data-id="${id}">${ic('play', 's')}${esc(t('Play'))}</button>${more}`;
    if (st === 'update') return `<button type="button" class="ph-btn pri ph-press" data-act="update" data-id="${id}">${ic('downloads', 's')}${esc(t('Update'))}</button><button type="button" class="ph-btn sec ph-press" data-act="play" data-id="${id}">${ic('play', 's')}${esc(t('Play'))}</button>`;
    if (st === 'uninstalling') return `<div class="ph-dl mid"><span class="ph-spin"></span><span>${esc(IOS && !inside(a.id) ? t('Removing…') : t('Uninstalling…'))}</span></div>`;
    if (st === 'soon') return `<button type="button" class="ph-btn pri" disabled>${esc(t('Coming Soon'))}</button>${saveBtn}`;
    if (st === 'get') return `<button type="button" class="ph-btn pri ph-press" data-act="install" data-id="${id}">${ic('downloads', 's')}${esc([getWord(), sizeOf(a)].filter(Boolean).join(' · '))}</button>${saveBtn}`;
    if (a.pc_only) return `<div class="ph-onpc">${ic('tv', 's')}<span class="ph-col"><b>${esc(t('Plays on PC'))}</b><small>${esc(pcWhere(a))}</small></span></div>${saveBtn}`;
    return `<button type="button" class="ph-btn pri" disabled>${esc(noBuildText(a))}</button>`;
  }
  function gameHTML(a) {
    const id = esc(a.id), wide = !!a.hero;
    // With room for two columns: the game and Play in one, everything to read in the other.
    const part = (cls) => (P.cols ? `<div class="${cls}">` : ''), end = P.cols ? '</div>' : '', next = (cls) => end + part(cls);
    const stats = [
      // "1 Player", not "1 Players", under a game only one person has played yet.
      [Number(a.players) > 0 ? fmtN(Number(a.players)) : '', Number(a.players) === 1 ? t('Player') : t('Players')],
      [sizeOf(a), t('Size')],
      [a.downloads ? fmtN(a.downloads) : '', t('Downloads')],
      [a.version ? String(verText(a.version)) : '', t('Version')],
    ].filter(([v]) => v);
    const tags = tagsOf(a);
    const facts = [[t('Developer'), devName(a)], [t('Console'), consoleWords(a), consoleHTML(a)], [t('Genre'), GENRES[a.genre] ? t(GENRES[a.genre]) : ''], [t('Latest Release'), a.released ? date(a.released) : '']].filter(([, v]) => v);
    const more = moreLike(a, 8);
    const based = a.game ? htmlFill(t('Based on {game}'), { game: esc(a.game) }) : '';
    const by = devName(a) ? htmlFill(t('by {who}'), { who: `<b>${esc(devName(a))}</b>` }) : '';
    return `<div class="ph-ptop"><button type="button" class="ph-ibtn glass ph-press" data-act="back" aria-label="${esc(t('Back'))}">${ic('back')}</button><button type="button" class="ph-ibtn glass ph-press" data-menu="${id}" aria-label="${esc(t('More Options'))}">${ic('more', 's')}</button></div>
      <div class="ph-gph">${pageWall(a) || img(pageArt(a), wide ? '' : 'blur', 'id="ph-gphimg"')}<div class="tint"></div></div>
      <div class="ph-gpb">
        ${part('ph-gpl')}<div class="ph-gpt full">${coverBox(a, '', 'ph-gpcover', 180, shownFirst(coverUrl(a, 180), coverUrl(a), coverUrl(a, 60)))}<div class="ph-col ph-grow"><div class="tags">${conMark(a) ? `<span class="ph-tag">${conMark(a)}${consoleHTML(a)}</span>` : ''}${GENRES[a.genre] ? `<span class="ph-tag">${esc(t(GENRES[a.genre]))}</span>` : ''}</div><h1 class="ph-disp" dir="auto">${esc(a.name)}</h1><p>${[based, by].filter(Boolean).join(' · ')}</p>${verPillPh(a)}</div></div>
        ${stats.length ? `<div class="ph-stats ph-gstats">${stats.map(([v, k]) => `<div><b class="${v.length > 7 ? 'long' : ''}" dir="auto">${esc(v)}</b><span>${esc(k)}</span></div>`).join('')}</div>` : ''}
        <div class="ph-cta" data-cta="${id}">${ctaHTML(a)}</div>
        ${LEARN ? `<div class="ph-tipbox" data-tipbox="${id}">${tipBox(a)}</div>` : ''}
        ${a.soon ? `<p class="ph-mut" style="font-size:13px;line-height:1.45">${esc(soonNoteText(a))}</p>` : ''}
        ${a.pc_only ? `<p class="ph-mut" style="font-size:13px;line-height:1.45">${esc(S.account && S.account.signedIn ? t('Save it and it\'s in your Library in RecompLauncher on your PC, signed in with the same account.') : t('Sign in, then save it, and it\'s in your Library in RecompLauncher on your PC.'))}</p>` : ''}
        <div class="ph-copybox" data-copy="${id}">${copyBox(a)}</div>
        <div class="ph-playbox" data-playbox="${id}">${playBox(a)}</div>
        <div class="ph-achbox" data-achbox="${id}">${achBox(a)}</div>${next('ph-gpr')}
        ${gameAbout(a)}
        ${tags.length ? `<div class="ph-win"><h2>${esc(t('What\'s In It'))}</h2><div class="ph-chips">${tags.map((x) => `<span class="ph-chip">${window.FeatIcons ? window.FeatIcons.svg(window.FeatIcons.feat(x), 17) : ''}<span>${esc(x)}</span></span>`).join('')}</div></div>` : ''}
        <div class="ph-revbox" data-rev="${id}">${revSection(a)}</div>
        ${pageRows(a)}
        ${facts.length ? `<div class="ph-panel ph-facts aside">${facts.map(([k, v, html]) => `<div><span>${esc(k)}</span><b>${html || esc(v)}</b></div>`).join('')}${safetyFact(a)}</div>` : ''}${end}
        ${more.length ? `<div class="ph-more full">${secHead(t('More Like This'))}<div class="ph-hs">${more.map((x) => card(x)).join('')}</div></div>` : ''}
      </div>`;
  }

  // Where a rectangle sits in the design's own pixels (the frame is scaled).
  // How many screen pixels a design pixel takes, as this web engine reports boxes (older engines report
  // a zoomed page's boxes in its own pixels, newer ones in the screen's).
  const zk = () => (el.ui.getBoundingClientRect().width / el.ui.offsetWidth) || 1;
  function rin(node) {
    const r = node.getBoundingClientRect(), u = el.ui.getBoundingClientRect(), k = zk();
    return { x: (r.left - u.left) / k, y: (r.top - u.top) / k, w: r.width / k, h: r.height / k };
  }
  // ---------- side by side, and the player's own corner ----------
  // The game whose page is open beside the list, marked in the list.
  function picked() {
    if (!el.ui) return;
    const id = P.panes > 1 ? P.stack[P.stack.length - 1] : '';
    for (const n of el.ui.querySelectorAll('.ph-base [data-open].on-pick')) if (n.dataset.open !== id) n.classList.remove('on-pick');
    if (id) for (const n of el.ui.querySelectorAll(`.ph-base [data-open="${CSS.escape(id)}"]`)) n.classList.add('on-pick');
  }
  // With nothing tapped yet, the page beside the list shows the game played last (or the first one
  // featured), so the space is never empty.
  function paneFill() {
    // Not before the list has come in: a game known only from the Library has no art yet.
    if (P.panes < 2 || P.stack.length || bp || !el.gp || !pool().length) return;
    const a = mineList().find((x) => appOf(x.id) && appOf(x.id).cover) || featured()[0] || pool()[0];
    if (!a) return;
    openGame(a.id, null, true);
  }
  // The player's own card at the top of the corner: their gamer card, just their name, or Sign In.
  function hubWho(c, u, compact) {
    if (c) return `<button type="button" class="ph-pf ph-hubpf ph-press" data-sub="account">${window.pfHero(c, '', compact ? 44 : 60)}</button>`;
    if (u) return `<button type="button" class="ph-panel ph-hubme ph-press" data-sub="account"><span class="ph-ibtn ph-avatar">${u.avatar ? img(u.avatar) : esc((u.username || '?').slice(0, 1).toUpperCase())}</span><b>${esc(u.username || t('Player'))}</b></button>`;
    return `<button type="button" class="ph-panel ph-hubme ph-press" data-sub="account"><span class="ph-ibtn ph-avatar">${ic('user', 's')}</span><span class="ph-col"><b>${esc(t('Sign In'))}</b><small class="ph-mut">${esc(t('Keep your saved games with your account.'))}</small></span></button>`;
  }
  // The player's card, how they're doing, what they play and what's coming down: the left panel of
  // a TriFold opened all the way, the lower half of a phone stood half-open, and (compact)
  // the top of Home on a small cover screen.
  function hubHTML(compact) {
    const u = S.account && S.account.signedIn ? S.account.user : null;
    const c = u && window.myCard ? window.myCard() : null;
    const st = (c && c.stats) || {};
    const who = hubWho(c, u, compact);
    if (compact) return `<div class="ph-hub-c" data-key="hubc">${who}</div>`;
    const played = st.played ? (st.played < 3600 ? fmtTimeShort(st.played) : fmtTimeShort(Math.round(st.played / 3600) * 3600)) : '';
    const stats = c ? `<div class="ph-hubst">${[[fmtNum(st.points || 0), t('Points')], [fmtNum(st.unlocks || 0), t('Unlocks')], [fmtNum(st.mastered || 0), t('Mastered')], [played || '0', t('Played')]].map(([v, k]) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('')}</div>` : '';
    const dl = hands() ? [] : dlIds().map(appOf).filter(Boolean).slice(0, 3);
    const downloads = dl.length ? `<section class="ph-sec" data-key="hubdl">${secHead(t('Downloads'), `<button type="button" data-tab="downloads">${esc(t('See All'))}</button>`)}<div class="ph-hubdl">${dl.map((a) => `<button type="button" class="ph-panel ph-press" data-open="${esc(a.id)}">${img(coverUrl(a, 60))}<span class="ph-col ph-grow"><b class="ph-gname">${esc(a.name)}</b><small data-pt="${esc(a.id)}">${esc(jobText(a.id))}</small><span class="ph-bar"><i data-pw="${esc(a.id)}" style="width:${pct(jobOf(a.id))}%"></i></span></span></button>`).join('')}</div></section>` : '';
    return `<div class="ph-hubtop" data-key="hubtop">${who}${stats}</div>${continueRow()}${downloads}`;
  }
  // The corner shows Continue Playing, so Home beside it doesn't again.
  const hubShown = () => P.panes > 2 || P.flex;
  function drawHub() {
    const on = hubShown();
    root.classList.toggle('ph-hubon', on);
    if (!on) { if (el.hub.childNodes.length) el.hub.innerHTML = ''; return; }
    paint(el.hub, hubHTML(false));
  }
  // An iPad, and an iPhone Duo opened: one page over the whole screen, with the menu standing down
  // the left edge. Never two pages at once there. A window an iPad shares with another app can be as
  // narrow as a phone, and gets the phone's layout. Sizes are in iOS's points.
  const RAIL_FROM = 600, RAIL_NAMES = 1080, RAIL_COLS = 900;
  const railFits = (w, h) => IOS && !bp && Math.min(w, h) >= RAIL_FROM;
  // The Duo folds down its middle when it's held sideways: nothing to read or press sits there.
  const foldFits = (w, h) => railFits(w, h) && DEVICE === 'iPhone' && w > h;
  // How many pages fit side by side.
  function paneCount(w, h) {
    if (IOS || bp || P.flex || h < 540) return 1;
    if (w >= 1180 && edges.folds >= 2) return 3;
    if (w >= 740) return 2;
    return 1;
  }
  // Which layout the screen gets: one page (a phone), the player's corner at the top on a small cover
  // screen, two pages side by side (an open Fold, a tablet), three on a TriFold opened all the way
  // (two folds: a tablet stays at two), or split at the fold when a phone stands half-open (Flex mode).
  function layout(w = innerWidth, h = innerHeight) {
    const said = () => [P.panes, P.flex, P.short, P.rail, P.cols, P.fold].join();
    const was = said();
    P.rail = railFits(w, h);
    P.cols = P.rail && w >= RAIL_COLS;
    P.fold = foldFits(w, h);
    P.flex = !bp && edges.foldTop > 0 && edges.foldBottom >= edges.foldTop && h > 600;
    P.panes = paneCount(w, h);
    P.short = !bp && !P.flex && P.panes === 1 && w < 480 && h < 480;
    return was !== said();
  }
  // After the layout changed: the page beside the list comes or goes, and the corner is drawn.
  function relayout() {
    if (!el.ui) return;
    for (const k of pref.tabs()) stale.add(k);
    if (P.panes < 2 && P.auto && P.stack.length) closeGame(true, true);
    if (P.panes > 1) { if (P.stack.length > 1) P.stack = [P.stack[P.stack.length - 1]]; depth(); covered(false); paneFill(); }
    drawView(P.tab);
    drawHub();
    picked();
    // An open game's page has its reading beside it or under it, by the room there is.
    if (IOS && !bp && P.stack.length) el.gp.innerHTML = gameHTML(appOf(P.stack[P.stack.length - 1]));
    // A game's page that was beside the tabs is over them now, or the other way round.
    frameSync();
  }
  function depth() {
    el.ui.classList.toggle('ph-deep', P.stack.length > 0);
    el.ui.classList.toggle('ph-side', P.subs.length > 0 && !P.stack.length);
    hideUnder();
    frameSync();
  }
  // Only what's on screen can be reached: the tabs beside the one showing, and whatever lies under
  // the page on top (a game's page, the search, a page inside a tab), are inert. TalkBack listed
  // Home's buttons, at their places on screen, while Catalog or a game's page was showing, and a
  // swipe could land on them. Big Picture makes the whole phone layout inert on its own (under).
  function hideUnder() {
    if (!el || !el.pager || bp) return;
    const top = topPage(), layers = [el.sp, el.so, el.gp], at = layers.indexOf(top);
    for (const v of el.pager.children) v.inert = !!top || v.id.slice(5) !== P.tab;
    // Side by side, the game's page is beside the list, not over the others.
    layers.forEach((x, i) => { if (x) x.inert = i < at && !(P.panes > 1 && x === el.gp); });
  }
  // A cover flies from where it was tapped to its place on the game's page (and back).
  function fly(src, a, b, rad, done) {
    if (still()) { if (done) done(); return; }
    const f = document.createElement('img');
    f.src = src;
    f.className = 'ph-fly';
    f.style.width = a.w + 'px';
    f.style.height = a.h + 'px';
    f.style.borderRadius = rad + 'px';
    el.ui.appendChild(f);
    const frames = [{ transform: `translate(${a.x}px,${a.y}px) scale(1)` }, { transform: `translate(${b.x}px,${b.y}px) scale(${b.w / a.w},${b.h / a.h})` }];
    const an = f.animate(frames, { duration: 560, easing: 'cubic-bezier(.3,1.2,.4,1)', fill: 'forwards' });
    an.onfinish = () => { if (done) done(); f.remove(); };
  }
  // Once a game's page fully covers the tabs, they're left out of layout and painting until it closes.
  let coverT = 0;
  function covered(on) {
    clearTimeout(coverT);
    if (!on) return el.pager.classList.remove('covered');
    coverT = setTimeout(() => { if (P.stack.length) el.pager.classList.add('covered'); }, 700);
  }
  function rise(gp) {
    covered(true);
    if (still()) { gp.style.opacity = '1'; gp.style.transform = 'none'; return; }
    gp.style.transform = 'translateY(46px) scale(.97)';
    void gp.offsetWidth;
    gp.style.transition = 'opacity 300ms ease,transform 600ms var(--soft)';
    gp.style.opacity = '1';
    gp.style.transform = 'none';
  }
  // A game's page is in: its README is asked for, its reviews again when they're old (retryReviews),
  // and its cover sharpened (see shownFirst).
  function pageReady(a) {
    if (asked(a)) { loadReadme(a); retryReviews(a.id); }
    if (!packWall(a).length) sharpen($('#ph-gpcover img', el.gp), coverUrl(a, 180));
  }
  // auto: the page shown by itself beside the list (paneFill). Until the player picks that game it
  // doesn't look through the phone for their copies, or ask for its README, its reviews or their
  // achievements in it: it shows what's already here. That holds for as long as its page is on
  // screen, while it slides away too, and ends only when the player opens that game themselves.
  function asked(a) { return a.id !== P.quiet; }
  function openGame(id, from, auto) {
    const a = appOf(id);
    if (!a) return toast(t('This recomp isn\'t listed anymore.'), true);
    if (!auto && needsCopy(a) && !a.pc_only) copyWant();
    if (!auto) buzz('open');
    if (auto) P.quiet = id;
    else if (P.quiet === id) P.quiet = '';
    // Side by side, the page beside the list shows the game that was tapped in place of the last.
    if (P.panes > 1 && P.stack.length) {
      const wasAuto = P.auto;
      P.auto = false;
      if (P.stack[P.stack.length - 1] === id) { if (wasAuto) { loadReadme(a); retryReviews(id); soon(); } return; }
      // The page sliding away keeps quiet (see asked); the one coming in is the player's pick.
      P.stack = [id];
      picked();
      return swapGame(a, 1);
    }
    if (P.stack.length) { P.stack.push(id); return swapGame(a, 1); }
    const gp = el.gp;
    P.stack = [id];
    P.auto = !!auto;
    picked();
    // Where the tapped cover sits is read first, while the screen is still laid out, and the page is
    // built and laid out once after that.
    const soft = from && from.dataset.soft;
    const srcCover = from && !soft && !$('.pack-four', from) ? $('.ph-cover img.ld', from) : null;
    const from0 = srcCover ? rin(srcCover.parentNode) : null;
    gp.innerHTML = gameHTML(a);
    gp.classList.add('on');
    gp.style.cssText = 'transition:none;opacity:0;transform:none';
    depth();
    // A game's page always opens at its top (set once it's on screen: a hidden page can't scroll).
    gp.scrollTop = 0;
    pageReady(a);
    const target = $('#ph-gpcover', gp);
    P.src = null;
    if (srcCover) {
      const srcBox = srcCover.parentNode;
      const to = rin(target);
      P.src = { layer: from.closest('.ph-view,.ph-sp,.ph-so'), id };
      target.style.visibility = 'hidden';
      srcBox.style.visibility = 'hidden';
      rise(gp);
      return fly(srcCover.currentSrc || srcCover.src, from0, to, 14, () => { target.style.visibility = ''; srcBox.style.visibility = ''; });
    }
    rise(gp);
    if (!still()) target.animate([{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 640, delay: 70, easing: 'cubic-bezier(.34,1.56,.64,1)', fill: 'backwards' });
  }
  // From one game's page to another (More like this), and back again.
  function swapGame(a, dir) {
    const gp = el.gp;
    if (still()) { gp.innerHTML = gameHTML(a); gp.scrollTop = 0; pageReady(a); return; }
    const out = gp.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-60 * dir}px) scale(.97)` }], { duration: 200, easing: 'ease-in' });
    out.onfinish = () => {
      gp.innerHTML = gameHTML(a);
      gp.scrollTop = 0;
      pageReady(a);
      gp.animate([{ opacity: 0, transform: `translateX(${90 * dir}px)` }, { opacity: 1, transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.3,1.2,.4,1)' });
    };
  }
  function backGame() {
    if (P.stack.length > 1) { P.stack.pop(); return swapGame(appOf(P.stack[P.stack.length - 1]), -1); }
    closeGame();
  }
  // The cover it came from, if that's still on screen to fly back to.
  function flyBackTarget() {
    if (!P.src || !P.src.layer || !P.src.layer.isConnected) return null;
    const node = [...P.src.layer.querySelectorAll('[data-open]:not([data-soft]) .ph-cover')].find((c) => c.closest('[data-open]').dataset.open === P.src.id);
    if (!node) return null;
    const r = rin(node);
    const off = r.y < 0 || r.y + r.h > el.ui.offsetHeight || r.x < -10 || r.x + r.w > el.ui.offsetWidth + 10;
    return off ? null : node;
  }
  function closeGame(slide, force) {
    if (!P.stack.length) return;
    // Side by side, the game's page stays beside the list: only a change of layout closes it.
    if (P.panes > 1 && !force) return;
    const gp = el.gp, a = appOf(P.stack[0]);
    P.stack = [];
    covered(false);
    depth();
    const src = slide ? null : flyBackTarget(), cover = $('#ph-gpcover', gp), pic = cover && !$('.pack-four', cover) && $('img.ld', cover);
    if (src && pic && gp.scrollTop < 200) {
      const from = rin(cover), to = rin(src);
      cover.style.visibility = 'hidden';
      src.style.visibility = 'hidden';
      fly(pic.currentSrc || pic.src, from, to, 16, () => { src.style.visibility = ''; });
    }
    if (slide) {
      gp.style.transition = 'transform 460ms var(--ease),border-radius 300ms';
      gp.style.transform = 'translateX(105%)';
      gp.style.borderRadius = '34px';
    } else {
      gp.style.transition = 'opacity 280ms ease,transform 460ms var(--ease)';
      gp.style.opacity = '0';
      gp.style.transform = 'translateY(40px) scale(.97)';
    }
    setTimeout(() => {
      if (P.stack.length) return;
      gp.classList.remove('on'); gp.style.cssText = ''; gp.innerHTML = '';
      // The page shown by itself is gone: that game asks as usual from now on (see asked).
      if (a && P.quiet === a.id) P.quiet = '';
    }, 470);
    // The tab it uncovers is drawn again once the page has gone, and only if something changed
    // meanwhile (it's marked stale then; the pages over it were kept up to date all along). Once, and
    // never while the page slides away: drawing it twice, once mid-slide, made closing stutter.
    setTimeout(() => { if (!P.stack.length) { fresh(P.tab); drawLater(); paneFill(); } }, 480);
  }

  // ---------- pages inside a tab: a console, all consoles, the chart, the account ----------
  const subHead = (title, sub, dotKey) => `<div class="ph-ptop"><button type="button" class="ph-ibtn glass ph-press" data-act="subback" aria-label="${esc(t('Back'))}">${ic('back')}</button><b class="ph-ptt" aria-hidden="true">${esc(title)}</b></div><header class="ph-sbh"><div class="ph-col ph-grow"><h1 class="ph-disp">${dotKey ? conDot(dotKey, true) : ''}${esc(title)}</h1>${sub ? `<small>${esc(sub)}</small>` : ''}</div></header>`;
  // Achievements on the phone: the same as Big Picture's tab (the player's profile, Beaten and
  // Mastered games, recent unlocks, the leaderboard; what it is for everyone else), drawn for the
  // phone. Before, only Big Picture had it.
  // What the Achievements page says to a player who isn't in yet. While they're open to everyone
  // (the website's ach_open, the usual), signing in is all it takes; signed out, the website can't
  // say, so that's assumed. Closed, testers sign up on the PC's Achievements page.
  function achLine(signed, st, pending) {
    if (!signed) return t('Sign in to start unlocking achievements.');
    if (pending) return t('You\'re on the list. We approve testers in waves, and this page unlocks on its own once you\'re in.');
    return st.open === false ? t('Sign up as a tester on the Achievements page on your PC.') : t('Loading…');
  }
  // A row of the leaderboard: anyone else's opens their profile; the player's own row is just there.
  const lbRow = (u) => (r) => {
    const inner = `<span>${esc(String(r.rank || ''))}</span><b>${esc(r.username || '')}</b><em>${esc(fmtN(r.points || 0))}</em>`;
    if (!r.username || r.username === u.username) return `<div class="${r.username ? 'you' : ''}">${inner}</div>`;
    return `<button type="button" class="ph-press" data-sub="player" data-k="${esc(r.username)}" data-key="lb:${esc(r.username)}">${inner}${ic('chev', 's')}</button>`;
  };
  // Another player's profile, opened from the leaderboard: their card and numbers as on the
  // player's own Achievements page, then what they show off, and Report This Profile.
  function playerHTML(name) {
    const AT = window.achTV;
    const o = AT ? AT.player(name) : null;
    const c = o && o.card;
    const head = subHead(t('Player Profile'), '');
    if (!c) {
      const line = !o || o.asking ? t('Loading the profile…') : o.gone ? `${t('This profile isn\'t available.')} ${t('The player may have changed their name or hidden their profile.')}` : t("Can't reach recomplauncher.com right now. Try again in a bit.");
      return head + `<div class="ph-in"><p class="ph-mut ph-achlead">${esc(line)}</p>${o && o.err ? `<button type="button" class="ph-btn sec wide ph-press ph-achsign" data-act="pv-again" data-id="${esc(name)}">${esc(t('Try Again'))}</button>` : ''}</div>`;
    }
    const st = c.stats || {}, who = (c.user || {}).username || name, star = ic('star', 's');
    const box = (v, k) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`;
    const web = (id) => `data-act="url" data-url="${esc(SITE + '/game/' + encodeURIComponent(id))}"`;
    const gm = (g) => {
      const a = appOf(g.id);
      if (a) return card(a, esc(t('Mastered')));
      const b = { id: g.id, name: g.name || g.id, cover: g.cover };
      return `<button type="button" class="ph-gcard ph-press" ${web(g.id)} data-key="g:${esc(g.id)}">${coverBox(b)}<span class="ph-gname">${esc(b.name)}</span><span class="ph-gsub">${esc(t('Mastered'))}</span></button>`;
    };
    const shown = (c.showcase || []).slice(0, 3), worn = (c.badges || []).slice(0, 6), acts = (c.activity || []).slice(0, 8);
    const nameOf = (id, label) => (appOf(id) || {}).name || label || id;
    const WORD = { mastered: t('Mastered'), beaten: t('Beaten') };
    const actRow = (a) => {
      const game = nameOf(a.game, a.label);
      const big = a.kind === 'unlock' ? (a.title || game) : `${WORD[a.kind] || ''}: ${game}`;
      const small = [a.kind === 'unlock' ? game : '', a.ranked == null ? '' : a.ranked ? t('Ranked') : t('Casual')].filter(Boolean).join(' · ');
      return `<button type="button" class="ph-srow ph-press ph-achf" ${appOf(a.game) ? `data-open="${esc(a.game)}"` : web(a.game)}>${star}<div class="t"><b>${esc(big)}</b><span>${esc(small)}</span></div></button>`;
    };
    return head + `<div class="ph-in"><div class="ph-panel ph-acct ph-achme has-card"><div class="ph-pf">${window.pfHero(c, '', 64)}</div>
        <div class="ph-stats">${box(fmtN(st.points || 0), t('Points'))}${box(fmtN(st.score || 0), t('Score'))}${box(fmtN(st.beaten || 0), t('Beaten'))}${box(fmtN(st.mastered || 0), t('Mastered'))}</div></div>
      ${shown.length ? `<section class="ph-sec">${secHead(t('Trophy Showcase'))}<div class="ph-hs">${shown.map(gm).join('')}</div></section>` : ''}
      ${worn.length ? `<section class="ph-sec">${secHead(t('Badges'))}<div class="ph-panel ph-pvbadges">${worn.map((b) => `<div>${bdgItem(b, 44)}<span>${esc(b.name || '')}</span></div>`).join('')}</div></section>` : ''}
      ${acts.length ? `<section class="ph-sec">${secHead(t('Recent Activity'))}<div class="ph-panel ph-set">${acts.map(actRow).join('')}</div></section>` : ''}
      <button type="button" class="ph-btn sec wide ph-press ph-achsign ph-pvrep" data-act="pv-report" data-id="${esc(who)}">${esc(t('Report This Profile'))}</button></div>`;
  }
  // The website's reasons for a report, as a sheet; one tap sends it.
  function reportPlayerSheet(name) {
    if (!(S.account && S.account.signedIn)) return toast(t('Sign in to report a profile.'));
    const AT = window.achTV;
    const rows = AT.WHY.map(([k, l]) => `<button type="button" class="ph-step ph-press" data-close="1" data-act="pv-why" data-id="${esc(name)}" data-k="${k}"><b>${esc(t(l))}</b></button>`).join('');
    sheet(`<h2 class="ph-disp">${esc(t('Report This Profile'))}</h2><p class="ph-mut" style="margin:6px 0 14px">${esc(tf('Our team looks at every report. {name} isn\'t told who sent it.', { name }))}</p>${rows}`);
  }
  function achHTML() {
    const AT = window.achTV, pg = AT ? AT.page() : { tester: false };
    const signed = !!(S.account && S.account.signedIn), star = ic('star', 's');
    if (!pg.tester) {
      const st = pg.status || {}, app = st.application, pending = signed && app && app.status === 'pending';
      const feats = [[t('Unlocks While You Play'), t('Achievements pop up in the corner the moment you earn them, right over your recomp.')], [t('Your Profile and Rating'), t('Every achievement adds to your points and rank, on every PC you play on.')], [t('Leaderboards'), t('See how you stack up against other players, overall and game by game. Only Ranked unlocks count.')]];
      const line = achLine(signed, st, pending);
      return `<p class="ph-mut ph-achlead">${esc(t('Earn achievements in your recomps, track them on your profile and climb the leaderboards.'))}</p>
        <div class="ph-panel ph-set">${feats.map(([h, d]) => `<div class="ph-srow ph-achf">${star}<div class="t"><b>${esc(h)}</b><span>${esc(d)}</span></div></div>`).join('')}</div>
        <p class="ph-mut ph-achlead">${esc(line)}</p>${signed ? '' : `<button type="button" class="ph-btn pri wide ph-press ph-achsign" data-act="signin">${esc(t('Sign In'))}</button>`}`;
    }
    const p = pg.profile || {}, u = (S.account && S.account.user) || {};
    const box = (v, k) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`;
    const ms = (p.mastered || []).map((m) => Object.assign({ kind: 'm' }, m));
    const done = ms.concat((p.beaten || []).filter((b) => !ms.some((m) => m.id === b.id)).map((b) => Object.assign({ kind: 'b' }, b)));
    const recent = (p.recent || []).slice(0, 8), rows = (pg.board || []).slice(0, 10);
    // A game played on a PC that this phone's list doesn't have opens its page on the website.
    const web = (id) => `data-act="url" data-url="${esc(SITE + '/game/' + encodeURIComponent(id))}"`;
    const gm = (m) => {
      const a = appOf(m.id), sub = esc(m.kind === 'm' ? t('Mastered') : t('Beaten'));
      if (a) return card(a, sub);
      const b = { id: m.id, name: m.name || m.id, cover: m.cover };
      return `<button type="button" class="ph-gcard ph-press" ${web(m.id)} data-key="g:${esc(m.id)}">${coverBox(b)}<span class="ph-gname">${esc(b.name)}</span><span class="ph-gsub">${sub}</span></button>`;
    };
    // With a gamer profile, their card stands over their numbers in place of the plain name.
    const gc = window.myCard ? window.myCard() : null;
    return `<div class="ph-panel ph-acct ph-achme${gc ? ' has-card' : ''}">${gc ? `<div class="ph-pf">${window.pfHero(gc, '', 64)}</div>` : `<b>${esc(u.username || t('Player'))}</b>`}
        <div class="ph-stats">${box(fmtN(p.points || 0), t('Points'))}${box(fmtN(p.score || 0), t('Score'))}${box(fmtN(p.beaten_count || (p.beaten || []).length || 0), t('Beaten'))}${box(fmtN(p.mastered_count || 0), t('Mastered'))}</div></div>
      <p class="ph-mut ph-achnote">${esc(t('Score is Points weighted by how rare each achievement is. Only Ranked unlocks count.'))}</p>
      <section class="ph-sec">${secHead(t('Beaten and Mastered'))}${done.length ? `<div class="ph-hs">${done.map(gm).join('')}</div>` : `<p class="ph-mut ph-achlead">${esc(t('Beat a game and it lands here; unlock every achievement and it\'s Mastered.'))}</p>`}</section>
      <section class="ph-sec">${secHead(t('Recent Unlocks'))}${recent.length ? `<div class="ph-panel ph-set">${recent.map((r) => `<button type="button" class="ph-srow ph-press ph-achf" ${appOf(r.game) ? `data-open="${esc(r.game)}"` : web(r.game)}>${star}<div class="t"><b>${esc(r.title || tf('Achievement {n}', { n: r.id }))}</b><span>${esc([r.name || (appOf(r.game) || {}).name || '', r.rarity != null && AT ? AT.rarityText(r.rarity) : ''].filter(Boolean).join(' · '))}</span></div></button>`).join('')}</div>` : `<p class="ph-mut ph-achlead">${esc(t('Your unlocks show here the moment you earn them.'))}</p>`}</section>
      ${rows.length ? `<section class="ph-sec">${secHead(t('Leaderboard'))}<div class="ph-panel ph-achlb">${rows.map(lbRow(u)).join('')}</div></section>` : ''}`;
  }
  function accountHTML() {
    const acc = S.account || {}, user = acc.signedIn && acc.user ? acc.user : null;
    if (!user) {
      return subHead(t('Account'), t('Not signed in.')) + `<div class="ph-in"><div class="ph-padx"><div class="ph-panel ph-acct"><span class="ph-ibtn ph-avatar huge">${ic('user')}</span><b>${esc(t('Your RecompStore Account'))}</b><span class="ph-mut" style="font-size:13px;line-height:1.45;padding-bottom:14px">${esc(t('Sign in to keep your saved games with your account, on every device.'))}</span></div>
        <button type="button" class="ph-btn pri wide ph-press" data-act="signin" style="margin-top:14px">${esc(t('Sign In'))}</button>
        <button type="button" class="ph-btn sec wide ph-press" data-act="signup" style="margin-top:10px">${esc(t('Create Your Account'))}</button></div></div>`;
    }
    const face = user.avatar ? img(user.avatar) : esc((user.username || '?').slice(0, 1).toUpperCase());
    const mr = S.myReports, reviews = mr && Array.isArray(mr.list) ? mr.list.length : Array.isArray(mr) ? mr.length : 0;
    // Each number opens what it counts.
    const stats = [[Object.keys(S.library).length, t('games'), 'data-tab="library"'], [savedHere().length, t('saved'), 'data-tab="library"'], [reviews, t('reviews'), 'data-act="my-revs"']];
    const used = acc.used || 0, quota = acc.quota || 150 * 1024 * 1024, pct = Math.min(100, Math.round((used / quota) * 100));
    const all = ui().cloud_all === true;
    const link = (icon, title, sub, attr) => `<button type="button" class="ph-srow ph-press" ${attr}>${ic(icon, 's')}<div class="t"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div><span class="ph-mut">${ic('chev', 's')}</span></button>`;
    // With a gamer profile: their card on top, and their name and picture changed right here.
    const gc = window.myCard ? window.myCard() : null, mine = gc && window.pfMine ? window.pfMine() : null;
    const who = gc ? `<div class="ph-pf">${window.pfHero(gc, '', 64)}</div>` : `<span class="ph-ibtn ph-avatar huge">${face}</span><b>${esc(user.username)}</b>`;
    const prof = mine ? `<div class="ph-panel ph-set" data-key="prof"><h3>${esc(t('Your Profile'))}</h3>
      <div class="ph-srow ph-devname"><div class="t"><b>${esc(t('Username'))}</b><span>${esc(mine.nameHelp)}</span></div></div>
      <div class="ph-devin"><input id="ph-uname" type="text" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(user.username)}" aria-label="${esc(t('Username'))}"${mine.wait ? ' disabled' : ''}><button type="button" class="ph-btn sec ph-press" data-act="pf-name-save"${mine.wait ? ' disabled' : ''}>${esc(t('Save'))}</button></div>
      <div class="ph-srow ph-devname"><div class="t"><b>${esc(t('Your Picture'))}</b><span>${esc(t('A PNG, JPG or WebP image under 5 MB.'))}</span></div></div>
      <div class="ph-devin ph-picacts">${mine.own ? `<button type="button" class="ph-btn sec ph-press" data-act="pf-pic-off">${esc(t('Remove'))}</button>` : ''}<button type="button" class="ph-btn sec ph-press" data-act="pf-pic">${esc(t('Upload'))}</button></div>
      ${link('globe', t('Customize'), t('Calling card, avatar ring, title, badges and links.'), `data-act="url" data-url="${esc(SITE + '/achievements/customize')}"`)}</div>` : '';
    const me = `<div class="ph-panel ph-acct${gc ? ' has-card' : ''}">${who}<small class="ph-mut">${esc(acc.offline ? t('Signed in. The website can\'t be reached right now.') : IOS ? tf('Signed in on this {device}', { device: DEVICE }) : t('Signed in on this phone'))}</small>
      <div class="ph-stats">${stats.map(([v, k, attr]) => `<button type="button" class="ph-press" ${attr}><b>${fmtNum(v)}</b><span>${esc(k)}</span></button>`).join('')}</div></div>`;
    const cloud = IOS ? '' : `<div class="ph-panel ph-set"><h3>${esc(t('Cloud Saves'))}</h3>
      <div class="ph-space"><div class="ph-bar"><i style="width:${pct}%"></i></div><span>${esc(tf('{used} of {quota} used', { used: fmtB(used) || '0 KB', quota: fmtB(quota) }))}</span></div>
      <div class="ph-srow"><div class="t"><b>${esc(t('Back Up Every Game'))}</b><span>${esc(all ? t('After you play, a copy goes to your account') : t('Off. Saves stay on this phone.'))}</span></div>${sw('cloudall', all)}</div>
      <div class="ph-srow ph-devname"><div class="t"><b>${esc(t('This Phone\'s Name'))}</b><span>${esc(t('Shown next to the saves this phone makes, so you can tell your devices apart. Leave it empty to use the phone\'s own name.'))}</span></div></div>
      <div class="ph-devin"><input id="ph-devname" type="text" maxlength="40" autocomplete="off" spellcheck="false" value="${esc(ui().device_name || '')}" placeholder="${esc(P.model || t('Phone Name'))}" aria-label="${esc(t('This Phone\'s Name'))}"><button type="button" class="ph-btn sec ph-press" data-act="dev-save">${esc(t('Save'))}</button></div></div>`;
    const more = `<div class="ph-panel ph-set"><h3>${esc(t('Shortcuts'))}</h3>
      ${link('trophy', t('Achievements'), t('Your profile, recent unlocks and the leaderboard'), 'data-sub="ach"')}
      ${link('star', t('Your Reviews'), t('Every review you wrote, with any answer from its developer'), 'data-act="my-revs"')}
      ${IOS ? '' : link('saves', t('Saves'), t('Back them up, or restore an older one'), 'data-tab="saves"')}
      ${link('bug', t('Report a Problem'), t('Something broke, an idea, or what you think so far. It goes straight to the developer.'), 'data-act="report"')}
      ${link('globe', t('Manage Account on the Website'), t('Opens recomplauncher.com in your browser'), 'data-act="account-site"')}</div>`;
    return subHead(t('Account'), '') + `<div class="ph-in"><div class="ph-accgrid"><div class="ph-accside">${me}</div><div class="ph-accmain">${prof}${cloud}${more}</div><div class="ph-accout"><button type="button" class="ph-btn wide red ph-press" data-act="signout">${esc(t('Sign Out'))}</button></div></div></div>`;
  }
  function subHTML(s) {
    if (s.t === 'con') {
      const c = consoles(s.pc ? pcPool() : pool()).find((x) => x.k === s.k) || { k: s.k, name: originName(s.k), list: [] };
      return `<span class="ph-spglow" style="--c:${conColor(c.k)}"></span>${subHead(c.name, tn(c.list.length, '1 game', '{n} games'), c.k)}<div class="ph-in"><div class="ph-grid long" style="padding-top:8px;padding-bottom:40px">${c.list.map((a) => card(a, listLine(a, 'dl'))).join('')}</div></div>`;
    }
    if (s.t === 'cons') {
      const cons = consoles(s.pc ? pcPool() : pool());
      return subHead(t('Consoles'), tn(cons.length, '1 console', '{n} consoles')) + `<div class="ph-in"><div class="ph-cons list">${cons.map((c) => conTile(c, true)).join('')}</div></div>`;
    }
    if (s.t === 'list') {
      // A row's whole list, a few rows at a time as the page scrolls down (moreList).
      const L = rowList(s.k), shown = L.list.slice(0, s.n || ALL_STEP);
      const tail = shown.length < L.list.length ? '<div class="ph-gridmore" data-key="more"><span class="ph-spin"></span></div>' : '';
      return subHead(L.name, tn(L.list.length, '1 game', '{n} games')) + `<div class="ph-in"><div class="ph-grid long" style="padding-top:8px;padding-bottom:40px" data-key="list">${shown.map((a) => card(a, L.sub ? L.sub(a) : null)).join('')}</div>${tail}</div>`;
    }
    if (s.t === 'account') return accountHTML();
    if (s.t === 'copies') return copiesHTML();
    if (s.t === 'set') return setGroupHTML(s.k);
    if (s.t === 'learn') return learnHTML();
    if (s.t === 'ach') return subHead(t('Achievements'), '') + `<div class="ph-in">${achHTML()}</div>`;
    if (s.t === 'player') return playerHTML(s.k);
    if (s.t === 'saves') return subHead(t('Saves'), savesLine()) + `<div class="ph-in" style="padding-bottom:40px">${viewSaves(true)}</div>`;
    const top = ranked();
    return subHead(t('Trending This Week'), t('Ranked by players')) + `<div class="ph-in"><div style="padding:2px 0 40px">${top.map((a, i) => lrow(a, { rank: i + 1, sub: trendSub(a) })).join('')}</div></div>`;
  }
  // All consoles: the row nearest the middle stands out, with a light tick as each one passes.
  function consFlow(tick) {
    const list = $('.ph-cons.list', el.sp);
    if (!list) return;
    const box = el.sp.getBoundingClientRect();
    let best = -1, bestD = 9;
    [...list.children].forEach((row0, i) => {
      const r = row0.getBoundingClientRect();
      const d = ((r.top + r.height / 2) - (box.top + box.height * 0.46)) / box.height;
      const far = Math.min(1, Math.abs(d) * 1.7);
      row0.style.transform = `scale(${(1 - far * 0.1).toFixed(3)})`;
      row0.style.opacity = (1 - far * 0.4).toFixed(2);
      if (Math.abs(d) < bestD) { bestD = Math.abs(d); best = i; }
    });
    if (tick && best !== consFlow.i) buzz('tick');
    consFlow.i = best;
  }
  // A page that slid in from the side: its pictures on screen load now. They were off to the side
  // when it was drawn, and the WebView doesn't look at lazy pictures again until the page scrolls,
  // so the first screen of Consoles showed empty tiles until a scroll away and back.
  function wakePics(box) {
    const h = window.innerHeight, w = window.innerWidth;
    for (const i of box.querySelectorAll('img[loading="lazy"]')) {
      const r = i.getBoundingClientRect();
      if (r.width && r.bottom > 0 && r.top < h * 1.5 && r.right > 0 && r.left < w) i.loading = 'eager';
    }
  }
  // One page inside a tab pushes the next straight in (or pops back): a copy of the page that's
  // leaving slides away while the new one slides over, so the tab underneath never shows through.
  // Scrolled down a page, a solid bar with the page's name comes in behind the back button, so the list
  // never runs under the button.
  function subBar() { el.sp.classList.toggle('up', el.sp.scrollTop > 40); }
  function subSwap(dir) {
    const sp = el.sp, s = P.subs[P.subs.length - 1], y = sp.scrollTop, E = 'cubic-bezier(.22,1,.36,1)';
    if (still()) { sp.innerHTML = subHTML(s); sp.scrollTop = dir > 0 ? 0 : (s.y || 0); subBar(); requestAnimationFrame(() => { consFlow(); wakePics(sp); }); return; }
    const ghost = sp.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.style.cssText = 'pointer-events:none;transform:none;z-index:' + (dir > 0 ? 30 : 31);
    if (dir > 0) sp.before(ghost); else sp.after(ghost);
    ghost.scrollTop = y;
    sp.innerHTML = subHTML(s);
    sp.scrollTop = dir > 0 ? 0 : (s.y || 0);
    subBar();
    requestAnimationFrame(() => consFlow());
    setTimeout(() => wakePics(sp), dir > 0 ? 560 : 480);
    if (dir > 0) {
      sp.animate([{ transform: 'translateX(100%)' }, { transform: 'none' }], { duration: 540, easing: E });
      ghost.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateX(-22%)', opacity: 0.4 }], { duration: 540, easing: E, fill: 'forwards' }).onfinish = () => ghost.remove();
      return;
    }
    sp.animate([{ transform: 'translateX(-22%)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 460, easing: E });
    ghost.animate([{ transform: 'none' }, { transform: 'translateX(105%)' }], { duration: 440, easing: E, fill: 'forwards' }).onfinish = () => ghost.remove();
  }
  function openSub(s) {
    const sp = el.sp;
    buzz();
    // A console's games, from the Catalog with PC chosen (or a page opened from there): its PC games.
    if ((s.t === 'con' || s.t === 'cons') && s.pc == null) s.pc = P.subs.length ? !!P.subs[P.subs.length - 1].pc : P.tab === 'catalog' && !P.search && pcView();
    if (P.subs.length) {
      P.subs[P.subs.length - 1].y = sp.scrollTop;
      P.subs.push(s);
      return subSwap(1);
    }
    P.subs = [s];
    sp.innerHTML = subHTML(s);
    sp.classList.add('on');
    sp.style.cssText = 'transition:none;transform:translateX(100%)';
    sp.scrollTop = 0;
    subBar();
    void sp.offsetWidth;
    sp.style.transition = 'transform 560ms var(--soft)';
    sp.style.transform = 'none';
    depth();
    setTimeout(() => { consFlow(); wakePics(sp); moreList(); }, 580);
  }
  function closeSub(all) {
    const sp = el.sp;
    if (!P.subs.length) return;
    if (!all && P.subs.length > 1) { P.subs.pop(); return subSwap(-1); }
    P.subs = [];
    depth();
    sp.style.transition = 'transform 420ms var(--ease)';
    sp.style.transform = 'translateX(105%)';
    setTimeout(() => { if (!P.subs.length) { sp.classList.remove('on'); sp.innerHTML = ''; } }, 430);
  }

  // ---------- search ----------
  function searchResults(q) {
    if (!q.trim()) {
      // Consoles are one row here (their own page has them all), not a wall of chips.
      const cons = consoles();
      const browse = cons.length ? `<div class="ph-in"><button type="button" class="ph-panel ph-note ph-press ph-socons" data-act="search-cons"><span class="ib">${ic('library', 's')}</span><span class="ph-col ph-grow"><b>${esc(t('Consoles'))}</b><small>${esc(cons.slice(0, 4).map((c) => c.name).join(' · '))}</small></span><span class="ph-mut">${ic('chev', 's')}</span></button></div>` : '';
      return `${browse}<h2>${esc(t('People Are Playing'))}</h2><div class="ph-in">${ranked().slice(0, 6).map((a) => lrow(a, { right: '' })).join('')}</div>`;
    }
    const hay = (a) => `${a.name} ${a.game || ''} ${devName(a)} ${shownConsoles(a).map(originName).join(' ')} ${GENRES[a.genre] || ''}`;
    // Every version, not only the one each game opens on, so a recomp is found by its own name; a
    // game's versions stay side by side.
    const found = sideBySide(visible().filter((a) => forOS(a) && !a.soon).map((a) => byId(a.id) || a).filter((a) => sMatch(hay(a), q)).sort(byDl));
    const onPc = pcOn() ? pcPool().filter((a) => sMatch(hay(a), q)).sort(byDl) : [];
    if (!found.length && !onPc.length) return `<div class="ph-in">${empty('search', esc(t('Nothing matches that. Try a game, a console or a developer.')))}</div>`;
    const pcPart = onPc.length ? `<h2>${esc(t('On PC'))}</h2><div class="ph-in">${onPc.slice(0, 30).map((a) => lrow(a)).join('')}</div>` : '';
    return `<p class="n">${esc(tn(found.length + onPc.length, '1 result', '{n} results'))}</p>${found.length ? `<div class="ph-in">${found.slice(0, 60).map((a) => lrow(a)).join('')}</div>` : ''}${pcPart}`;
  }
  function openSearch() {
    const so = el.so;
    P.search = true;
    so.innerHTML = `<div class="ph-sobar"><label class="ph-sfield live ph-grow">${ic('search')}<input id="ph-q" type="search" placeholder="${esc(t('Search games, consoles, developers'))}" autocomplete="off" enterkeyhint="search"${IOS ? ' autocorrect="off" autocapitalize="off" spellcheck="false"' : ''}></label><button type="button" data-act="search-close">${esc(t('Cancel'))}</button></div><div class="ph-sores" id="ph-sores">${searchResults('')}</div>`;
    // The bar is new this very moment, so it has nowhere to settle in from unless it's laid out once
    // before the search shows: without that it was simply there. (Android is left as it was.)
    if (IOS) void so.offsetWidth;
    so.classList.add('on');
    so.scrollTop = 0;
    hideUnder();
    frameSync();
    // An iPhone raises its keyboard only for a box picked while the tap is still being handled: picked
    // a moment later, the box is ready to type in with no keyboard to type on. Android waits until the
    // search has faded in, so its keyboard doesn't open over the fade.
    if (IOS) $('#ph-q', so).focus({ preventScroll: true });
    else setTimeout(() => { const q = $('#ph-q', so); if (q && P.search) q.focus({ preventScroll: true }); }, 260);
    buzz();
  }
  function closeSearch() {
    const q = $('#ph-q', el.so);
    P.search = false;
    el.so.classList.remove('on');
    hideUnder();
    frameSync();
    if (q) q.blur();
    // Once it has faded out, the old results go, so they never flash up the next time search opens.
    setTimeout(() => { if (!P.search) el.so.innerHTML = ''; }, 300);
  }

  // ---------- sheets ----------
  // iPhone: what the launcher says goes above an open sheet, whose buttons are at the bottom.
  const sayAbove = (on) => { if (IOS) document.getElementById('toasts').classList.toggle('ph-up', on); };
  function sheet(html) {
    P.igs = false;
    el.sheet.innerHTML = '<div class="ph-grab"></div>' + html;
    el.sheet.style.transform = '';
    el.sheet.scrollTop = 0;
    el.scrim.classList.add('on');
    P.sheet = true;
    sayAbove(true);
    P.sheetN = (P.sheetN || 0) + 1;
    requestAnimationFrame(() => el.sheet.classList.add('on'));
    frameSync();
    // In Big Picture mode a controller moves around the sheet, from its first button.
    if (bp) { bp.sf = ''; bpLight(false); }
  }
  function closeSheet() {
    if (P.igs) { P.igs = false; window.iosGames.closed(); }
    P.sheet = false;
    sayAbove(false);
    P.asking = false;
    P.easy = '';
    P.rv = P.rvAll = null;
    el.sheet.classList.remove('on', 'drag', 'ph-rvsheet');
    if (bp && !bp.busy) bpLight(false);
    el.sheet.style.transform = '';
    el.scrim.classList.remove('on');
    frameSync();
  }
  // iOS: what installs the games. The launcher itself, unless the player picks AltStore or SideStore
  // in Settings, or this app was built without the part that runs games (iosGames.noPart): then one
  // of the two is asked for once, before the first game.
  const IOS_STORES = [['altstore', 'AltStore'], ['sidestore', 'SideStore']];
  const iosStore = () => (IOS ? window.iosGames.store() : '');
  const iosStoreName = () => (IOS_STORES.find((s) => s[0] === iosStore()) || IOS_STORES[0])[1];
  const iosStoreWhy = () => tf('An {device} doesn\'t let one app install another. Pick the app that installs your games: it signs each one with your own Apple ID. You can change this in Settings.', { device: DEVICE });
  // tag: the release picked in Updates, kept for once the store is chosen.
  const iosStoreBtns = (id, tag) => IOS_STORES.map((s) => `<button type="button" class="ph-btn ${s[0] === 'altstore' ? 'pri' : 'sec'} wide ph-press" data-act="ios-store" data-store="${s[0]}" data-id="${esc(id || '')}" data-tag="${esc(tag || '')}">${esc(s[1])}</button>`).join('');
  function iosStoreSheet(id, tag) {
    sheet(`<span class="ph-ei" style="margin:10px 0 6px">${ic('downloads')}</span><h2 class="ph-disp">${esc(t('Install With'))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(iosStoreWhy())}</p>
      <div class="ph-col" style="gap:10px">${iosStoreBtns(id, tag)}<button type="button" class="ph-btn sec wide ph-press" data-close="1">${esc(t('Not Now'))}</button></div>`);
  }
  // Settings' rows about it, for the phone layout (`link`) and its Big Picture (`go`).
  function iosRows(line) {
    if (!IOS) return '';
    const G = window.iosGames, name = iosStore() ? iosStoreName() : 'RecompLauncher';
    const pick = G.noPart() ? '' : line('downloads', t('Install With'), name, 'data-act="ios-with" data-key="s-store"');
    const sign = hands() ? '' : line('key', t('Game Signing'), G.line(), 'data-act="ios-setup" data-key="s-sign"');
    return pick + sign;
  }
  function iosWithSheet() {
    const cur = iosStore();
    const one = (k, name, sub) => `<button type="button" class="ph-step ph-press${k === cur ? ' on' : ''}" data-close="1" data-act="ios-get" data-k="${k}"><span class="ph-col ph-grow" style="text-align:left"><b>${esc(name)}</b><small class="ph-mut">${esc(sub)}</small></span>${k === cur ? ic('check', 's') : ''}</button>`;
    const there = tf('Each game is an app of its own on your Home Screen, and counts against the apps your Apple ID can have on this {device}.', { device: DEVICE });
    sheet(`<p class="ph-eyebrow">${esc(t('Install With'))}</p>${one('', 'RecompLauncher', t('Games go inside the launcher and open from here. Recommended.'))}${IOS_STORES.map(([k, name]) => one(k, name, there)).join('')}`);
  }
  // Setting games up (ios.js): the certificate that signs them, asked for once. `v` is what it shows
  // now, drawn here for its sheet and for first-time setup alike.
  function iosSetHTML(v, title) {
    const steps = v.steps ? `<ol class="ph-igs">${v.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : '';
    const no = v.no ? `<p class="ph-ftsok">${ic('warn', 's')}<span>${esc(v.no)}</span></p>` : '';
    const ok = v.ok ? `<p class="ph-ftsok on">${ic('check', 's')}<span>${esc(v.ok)}</span></p>` : '';
    const wait = v.wait ? `<p class="ph-ftsok"><span class="ph-spin s"></span></p>` : '';
    const facts = v.facts ? `<dl class="ph-igq">${v.facts.map(([q, a]) => `<dt>${esc(q)}</dt><dd>${esc(a)}</dd>`).join('')}</dl>` : '';
    return `<span class="ph-ei">${ic(v.ok ? 'check' : 'shield')}</span>${title(v.title)}${v.text ? `<p class="ph-igt">${esc(v.text)}</p>` : ''}${steps}${facts}${no}${ok}${wait}`;
  }
  const iosSetBtns = (v) => v.acts.map(([k, label, main]) => `<button type="button" class="ph-btn ${main ? 'pri' : 'sec'} wide ph-press" data-act="ios-set" data-k="${esc(k)}" data-key="igs:${esc(k)}">${esc(label)}</button>`).join('');
  const iosSetInner = () => {
    const v = window.iosGames.view();
    const done = v.ok ? `<button type="button" class="ph-btn pri wide ph-press" data-close="1">${esc(t('Done'))}</button>` : '';
    const out = v.ok || v.facts ? '' : `<button type="button" class="ph-btn sec wide ph-press" data-close="1">${esc(t('Not Now'))}</button>`;
    return `${iosSetHTML(v, (x) => `<h2 class="ph-disp">${esc(x)}</h2>`)}<div class="ph-col" style="gap:10px;margin-top:16px">${done}${iosSetBtns(v)}${out}</div>`;
  };
  function iosSetSheet() {
    sheet(`<div class="ph-igsheet" data-igs>${iosSetInner()}</div>`);
    P.igs = true;
  }
  function iosSetPaint() {
    if (P.fts != null && FTS[P.fts] === 'games') return ftsDraw();
    const box = P.igs && P.sheet && $('[data-igs]', el.sheet);
    if (!box) return soon();
    paint(box, iosSetInner());
    if (bp) bpLight(false);
    soon();
  }
  // A game that needs a word (ios.js): it didn't start, closed by itself, or its files are gone.
  function iosTell(m) {
    const a = appOf(m.id);
    const more = m.more ? `<pre class="ph-igmore" dir="ltr">${esc(m.more)}</pre>` : '';
    const btn = ([k, label, main]) => `<button type="button" class="ph-btn ${main ? 'pri' : 'sec'} wide ph-press" data-close="1" ${k ? `data-act="ios-told" data-k="${k}" data-id="${esc(m.id)}"` : ''}>${esc(label)}</button>`;
    sheet(`${a ? sheetHead(a) : ''}<h2 class="ph-disp" style="margin-top:14px">${esc(m.title)}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 16px">${esc(m.text)}</p>${more}<div class="ph-col" style="gap:10px">${m.acts.map(btn).join('')}</div>`);
  }
  // Uninstall for a game inside the launcher: its saves are only in it, so whether they go too is asked.
  function iosUninstallSheet(id) {
    const a = appOf(id), g = S.library[id];
    if (!a || !g) return;
    const btn = (keep, label, cls) => `<button type="button" class="ph-btn ${cls} wide ph-press" data-close="1" data-act="ios-uninstall" data-id="${esc(id)}" data-keep="${keep}">${esc(label)}</button>`;
    sheet(`${sheetHead(a)}<h2 class="ph-disp" style="margin-top:14px">${esc(tf('Uninstall {name}?', { name: a.name }))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(tf('Its saves and the files you added can stay on this {device}. They\'re there again if you get it back.', { device: DEVICE }))}</p>
      <div class="ph-col" style="gap:10px">${btn(1, t('Uninstall, Keep Saves'), 'pri')}${btn(0, t('Uninstall and Delete Saves'), 'sec red')}<button type="button" class="ph-btn sec wide ph-press" data-close="1">${esc(t('Cancel'))}</button></div>`);
  }
  async function iosUninstall(id, keep) {
    const name = (appOf(id) || {}).name || '';
    S.uninstalling.add(id);
    refresh();
    try { await invoke('uninstall', { id, deleteFiles: true, keepSaves: keep }); } catch (e) { fail(e); }
    S.uninstalling.delete(id);
    try { await refreshState(); } catch (e) { /* the next look */ }
    refresh();
    if (S.library[id]) return;
    if (window.usageUninstall) window.usageUninstall(id);
    toast(tf('{name} is uninstalled.', { name }));
  }
  // Back from a game: the launcher opens where Play was pressed.
  function iosResume(id) {
    if (P.stack.length || P.fts != null || !appOf(id)) return;
    if (bp) return bpGame(id);
    openGame(id, null, true);
    P.quiet = '';
  }
  if (IOS) window.iosGames.layout({ up: () => P.on && P.booted, big: () => !!bp, open: iosSetSheet, close: closeSheet, paint: iosSetPaint, tell: iosTell, pick: iosStoreSheet, resume: iosResume });
  // iOS: Play couldn't open the game (app.js iosPlay). It lives on the Home Screen, where it's
  // opened, unless the store hasn't finished installing it.
  function iosHomeSheet(id) {
    const a = appOf(id);
    if (!a) return;
    sheet(`${sheetHead(a)}<h2 class="ph-disp" style="margin-top:14px">${esc(t('Open It from Your Home Screen'))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(t('The launcher couldn\'t open it from here. If the game isn\'t on your Home Screen yet, finish installing it in AltStore or SideStore, or get it again.'))}</p>
      <div class="ph-row" style="gap:10px"><button type="button" class="ph-btn sec ph-press" data-close="1" data-act="ios-again" data-id="${esc(id)}" data-tag="${esc((S.library[id] || {}).tag || '')}">${ic('downloads', 's')}${esc(t('Get Again'))}</button><button type="button" class="ph-btn pri ph-press" data-close="1">${esc(t('OK'))}</button></div>`);
    // Big Picture: the controller starts on OK, so a second press of the button that pressed Play
    // closes this instead of sending the game to the store again.
    if (bp) { bp.sf = bpKey($('.ph-btn.pri', el.sheet)); bpLight(false); }
  }
  // iOS: Get has handed the game to the store, and that's all the launcher can know: the store
  // installs it (or doesn't) on its own. The first time a game is sent, a sheet says where it went
  // and where the game turns up; sent again (an update, Get Again), a line does.
  function iosSent(id, first) {
    const a = appOf(id), store = iosStoreName();
    if (!a || !first || P.sheet) return toast(tf('Sent to {store}. It installs the game from here.', { store }));
    const copy = needsCopy(a) ? `<p class="ph-mut" style="line-height:1.5;margin:0 0 18px">${esc(iosCopyLine(a))}</p>` : '';
    sheet(`${sheetHead(a)}<h2 class="ph-disp" style="margin-top:14px">${esc(tf('Sent to {store}', { store }))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(tf('{store} installs it from here. Once it\'s done, the game is on your Home Screen, and that\'s where you open it.', { store }))}</p>${copy}
      <button type="button" class="ph-btn pri wide ph-press" data-close="1">${esc(t('OK'))}</button>`);
  }
  const sheetHead = (a) => `<div class="ph-shead"><span class="thumb">${img(coverUrl(a, 60))}</span><div class="ph-col ph-grow"><b>${esc(a.name)}</b><small>${esc([a.version ? verText(a.version) : '', sizeOf(a)].filter(Boolean).join(' · '))}</small></div></div>`;
  // iOS: a game's page on the website, handed to the share sheet (Messages, AirDrop, Copy).
  const canShare = (a) => IOS && !a.local && !a.custom;
  function shareGame(id) {
    const a = appOf(id);
    if (a) iosShare({ title: a.name, url: `${SITE}/game/${encodeURIComponent(a.id)}` });
  }
  // A game's quick menu: from its page's dots, or a long press on its cover anywhere.
  function menuSheet(id) {
    const a = appOf(id);
    if (!a) return;
    const st = stateOf(a), eid = esc(a.id);
    const item = (icon, label, attr, cls = '') => `<button type="button" class="ph-step ph-press ${cls}" data-close="1" ${attr}>${ic(icon, 's')}<b>${esc(label)}</b></button>`;
    const rows = [];
    if (st === 'installed' || st === 'running') rows.push(item('play', t('Play'), `data-act="play" data-id="${eid}"`));
    if (st === 'update') rows.push(item('downloads', t('Update'), `data-act="update" data-id="${eid}"`), item('play', t('Play'), `data-act="play" data-id="${eid}"`));
    if (st === 'get') rows.push(item('downloads', getWord(), `data-act="install" data-id="${eid}"`));
    // The store may not have finished it, so the version in the Library can be sent again.
    if (IOS && S.library[a.id] && !inside(a.id) && st === 'installed') rows.push(item('downloads', t('Get Again'), `data-act="ios-again" data-id="${eid}" data-tag="${esc(S.library[a.id].tag || '')}"`));
    if (!P.stack.includes(a.id)) rows.push(item('chev', t('Details'), `data-open="${eid}"`));
    if (!S.library[a.id] && !a.custom) rows.push(item('bookmark', isSaved(a.id) ? t('Remove from Saved') : t('Save for Later'), `data-act="save" data-id="${eid}"`, isSaved(a.id) ? 'on' : ''));
    if (a.repo && !a.local) rows.push(item('globe', t('Open the Project Page'), `data-act="project" data-id="${eid}"`));
    if (canShare(a)) rows.push(item('up', t('Share'), `data-act="share" data-id="${eid}"`));
    if (inside(a.id) && !isBusy(a)) rows.push(item('file', t('Add Game Files'), `data-act="ios-files" data-id="${eid}"`), item('box', t('Show in Files'), `data-act="ios-show" data-id="${eid}"`));
    // A game on an iPhone's Home Screen can only leave the Library here: its app is deleted there.
    if (S.library[a.id] && st !== 'busy' && st !== 'uninstalling') rows.push(item('trash', (IOS && !inside(a.id)) || ownApp(a.id) ? t('Remove From Library') : t('Uninstall'), `data-act="uninstall" data-id="${eid}"`, 'red'));
    sheet(sheetHead(a) + rows.join(''));
  }
  // The README, asked for as the game's page opens (the launcher keeps a copy for a day).
  function loadReadme(a) {
    if (!a.repo || a.local || S.readme[a.repo] !== undefined) return;
    S.readme[a.repo] = 'loading';
    const done = (text) => { S.readme[a.repo] = text || null; if (P.readme === a.id) readmeSheet(a.id); };
    invoke('repo_readme', { repo: a.repo }).then(done).catch(() => done(null));
  }
  function readmeSheet(id) {
    const a = appOf(id);
    if (!a) return;
    loadReadme(a);
    const r = S.readme[a.repo];
    P.readme = id;
    const body = r === 'loading' || r === undefined ? `<div class="ph-row" style="gap:12px;padding:26px 0"><span class="ph-spin"></span><span class="ph-mut">${esc(t('Loading…'))}</span></div>` : r ? `<div class="ph-md md">${md(r)}</div>` : `<p class="ph-mut" style="margin-top:12px;line-height:1.5">${esc(t('This project has no README to show.'))}</p>`;
    sheet(`<p class="ph-eyebrow">${esc(['README', devName(a)].filter(Boolean).join(' · '))}</p><h2 class="ph-disp">${esc(a.name)}</h2>${body}<button type="button" class="ph-btn sec wide ph-press" data-close="1" data-act="project" data-id="${esc(a.id)}" style="margin-top:18px">${ic('globe', 's')}${esc(t('Open the Project Page'))}</button>`);
  }
  // Catalog's Sort: the orders to pick from, the one in use ticked.
  function sortSheet() {
    const cur = pref.sort();
    const item = ([k, name]) => `<button type="button" class="ph-step ph-press${k === cur ? ' on' : ''}" data-close="1" data-act="sort-pick" data-k="${k}"><b class="ph-grow">${esc(t(name))}</b>${k === cur ? ic('check', 's') : ''}</button>`;
    sheet(`<p class="ph-eyebrow">${esc(t('Sort'))}</p>${SORTS.map(item).join('')}`);
  }
  function langSheet() {
    const cur = ui().lang || 'auto';
    const item = (code, name) => `<button type="button" class="ph-step ph-press${code === cur ? ' on' : ''}" data-close="1" data-lang="${esc(code)}"><b class="ph-grow">${esc(name)}</b>${code === cur ? ic('check', 's') : ''}</button>`;
    sheet(`<p class="ph-eyebrow">${esc(t('Language'))}</p>${item('auto', langAuto())}${LANGS.map(([c, n]) => item(c, n)).join('')}`);
  }
  // The language the device itself is set to, as the pick is named.
  const langAuto = () => (IOS ? tf('Same as Your {device}', { device: DEVICE }) : t('Same as Your Phone'));

  // ---------- the frame ----------
  // ---------- what players say: reviews, on a game's page and in Big Picture mode ----------
  // The same reviews as the desktop's (the website's, newest 60), each with its answer, where it was
  // played, the version, the player's words and any answer from the developer. Writing one needs an
  // account; names never show with them.
  const RV_SYS = { windows: 'Windows', linux: 'Linux', macos: 'Mac', deck: 'Steam Deck', android: 'Android' };
  // A review written on an iPhone or iPad says so there.
  if (IOS) RV_SYS.ios = 'iOS';
  // ---------- a game's achievements ----------
  // Every game with a list on the website shows it on its page: how many are the player's, the first
  // few, and all of them in a sheet. Signed out (or not in yet), how many there are and how to start.
  // The list and the unlocks come from the core (ach_game) and are kept in the achievements window's
  // own copy (achTV.A), so the PC-style pages and this one never disagree.
  const ACH_FIRST = 4;
  const achAT = () => window.achTV || null;
  // The website's entry for a game with achievements: how many, and their points.
  const achSet = (id) => { const AT = achAT(); return AT ? (AT.A.list || []).find((g) => g && g.id === id) || null : null; };
  function achData(id) {
    const AT = achAT();
    if (!AT || !AT.A.allowed) return null;
    const A = AT.A;
    if (A.games[id] === undefined) {
      A.games[id] = null;
      invoke('ach_game', { id, fresh: true }).then((r) => { A.games[id] = r; soon(); }, () => { A.games[id] = { allowed: false }; });
    }
    const d = A.games[id];
    return d && d.allowed !== false ? d : null;
  }
  // A game's achievements as the page shows them: the counted ones (bonus ones after), and a list
  // that came without names (an Xbox 360 game's own) by the numbers unlocked.
  function achParts(d) {
    const AT = achAT();
    const list = d.list && Array.isArray(d.list.achievements) ? d.list.achievements : [];
    const main = list.filter((x) => !AT.isBonus(x)), bonus = list.filter((x) => AT.isBonus(x));
    const have = new Set((d.unlocked || []).map(Number));
    const rows = main.length ? main : (d.unlocks || []).map((u) => ({ id: u.id, title: '', points: 0 }));
    const of = main.length || Math.max(rows.length, Number(d.count) || 0);
    const got = main.length ? main.filter((x) => have.has(Number(x.id))).length : have.size;
    // Mastered is the core's own count against today's list, not the website's award, which stays
    // once given even after a list grows: one achievement unlocked of a list that has more since
    // isn't Mastered here.
    const mine = d.mine || {}, mastered = !!d.mastered;
    return { rows, bonus, have, of, got, mastered, beaten: !mastered && !!mine.beaten, pct: of ? Math.round((got / of) * 100) : 0 };
  }
  function achRow(x, d, have, full) {
    const AT = achAT(), id = Number(x.id), got = have.has(id), pts = Number(x.points) || 0;
    const pr = !got && (d.progress || {})[id];
    const bar = pr && pr.target ? `<span class="ph-achpr"><i style="width:${Math.min(100, (pr.value / pr.target) * 100)}%"></i></span><small>${esc(tf('{n} of {total}', { n: fmtN(pr.value), total: fmtN(pr.target) }))}</small>` : '';
    const rate = full ? (((d.mine || {}).rarity || {})[id] || {}).rate : null;
    const rare = rate != null ? AT.rarityText(rate) : '';
    return `<div class="ph-achrow${got ? ' got' : ''}">${ic('star', 's')}<span class="ph-col ph-grow"><b dir="auto">${esc(x.title || tf('Achievement {n}', { n: id }))}</b>${x.description ? `<small dir="auto">${esc(x.description)}</small>` : ''}${bar}${rare ? `<small>${esc(rare)}</small>` : ''}</span>${pts ? `<em>${esc(tf('{n} pts', { n: fmtN(pts) }))}</em>` : ''}</div>`;
  }
  function achSum(p, d) {
    return `<div class="ph-achsum"><b>${esc(tf('{n} of {total}', { n: p.got, total: p.of }))}</b>${d.total ? `<small>${esc(tf('{n} of {total} points', { n: fmtN(d.points || 0), total: fmtN(d.total) }))}</small>` : ''}</div><div class="ph-achbar${p.mastered ? ' gold' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.pct}"><i style="width:${p.pct}%"></i></div>`;
  }
  const achWin = (p) => (p.mastered || p.beaten ? `<div class="ph-achwin${p.mastered ? ' gold' : ''}">${ic('trophy', 's')}<span class="ph-col"><b>${esc(p.mastered ? t('Mastered') : t('Beaten'))}</b><small>${esc(p.mastered ? t('Every achievement in this game is yours.') : t('You\'ve beaten this game. Mastered is every achievement.'))}</small></span></div>` : '');
  function achBox(a) {
    const AT = achAT();
    if (!AT || !a || a.pc_only || a.soon) return '';
    if (!asked(a) && AT.A.allowed && AT.A.games[a.id] === undefined) return '';
    const set = achSet(a.id), d = achData(a.id), id = esc(a.id);
    const head = `<h2>${esc(t('Achievements'))}</h2>`;
    if (!d) {
      if (!set) return '';
      const signed = !!(S.account && S.account.signedIn), st = AT.A.status || {};
      const pending = signed && st.application && st.application.status === 'pending';
      const count = `<p class="ph-achn">${esc(tf('{n} achievements · {pts} pts', { n: fmtN(Number(set.achievements) || 0), pts: fmtN(Number(set.points) || 0) }))}</p>`;
      const line = AT.A.allowed ? t('Loading…') : achLine(signed, st, pending);
      return `<div class="ph-panel ph-ach" data-key="ach:${id}">${head}${count}<p class="ph-mut">${esc(line)}</p>${signed ? '' : `<div class="ph-row acts"><button type="button" class="ph-btn sec ph-press" data-act="signin">${esc(t('Sign In'))}</button></div>`}</div>`;
    }
    const p = achParts(d);
    if (!p.of && !set) return '';
    const more = p.rows.length + p.bonus.length > ACH_FIRST ? `<div class="ph-row acts"><button type="button" class="ph-btn sec ph-press" data-act="ach-all" data-id="${id}">${esc(t('See All'))}</button></div>` : '';
    return `<div class="ph-panel ph-ach" data-key="ach:${id}">${head}${achWin(p)}${achSum(p, d)}<div class="ph-achl">${p.rows.slice(0, ACH_FIRST).map((x) => achRow(x, d, p.have, false)).join('')}</div>${more}</div>`;
  }
  // Every achievement of a game, with how rare each one is.
  function achAllSheet(id) {
    const a = appOf(id), d = achData(id);
    if (!a || !d) return;
    const p = achParts(d);
    const bonus = p.bonus.length ? `<p class="ph-eyebrow" style="margin-top:18px">${esc(t('Bonus'))}</p><div class="ph-achl">${p.bonus.map((x) => achRow(x, d, p.have, true)).join('')}</div>` : '';
    sheet(`<p class="ph-eyebrow">${esc(t('Achievements'))}</p><h2 class="ph-disp">${esc(a.name)}</h2>${achWin(p)}${achSum(p, d)}
      <div class="ph-achl">${p.rows.map((x) => achRow(x, d, p.have, true)).join('')}</div>${bonus}
      <button type="button" class="ph-btn sec wide ph-press" data-close="1" data-act="url" data-url="${esc(SITE + '/achievements/' + encodeURIComponent(id))}" style="margin-top:14px">${ic('globe', 's')}${esc(t('View on the Web'))}</button>`);
  }
  // How a review says the game ran, in the phone's title case (the desktop keeps its own wording).
  const RV_WORD = { runs: N_('Plays Great'), issues: N_('Has Problems'), broken: N_('Won\'t Run') };
  const rvPill = (v) => `<span class="ph-rv v-${esc(v)}"><i></i>${esc(t(RV_WORD[v] || ''))}</span>`;
  // Games the website lists: one the player added from the phone's own apps has no reviews there.
  const reviewable = (a) => !!a && !a.soon && !a.custom && !ownApp(a.id) && !(S.library[a.id] && S.library[a.id].local);
  function revLoad(a) {
    if (!reviewable(a)) return;
    // The score comes with every game's (once an hour at most), as on the desktop's game page.
    wantCounts();
    if (S.reports[a.id] !== undefined) return;
    loadReports(a.id);
  }
  // Reviews with words in them first, each kept in the order they came in: from PCs like this one,
  // then the newest.
  const written = (list) => [...list.filter((x) => x.note && String(x.note).trim()), ...list.filter((x) => !(x.note && String(x.note).trim()))];
  function revItem(x) {
    const when = x.when ? ago(Date.parse(x.when) / 1000 || x.when) : '';
    const meta = [RV_SYS[x.sys] || '', x.version || '', when].filter(Boolean).join(' · ');
    const dev = (x.replies || []).filter((r) => r.dev).map((r) => `<div class="dev"><b>${esc(r.name || t('Developer'))}</b><span class="ph-tag">${esc(t('Developer'))}</span><p dir="auto">${esc(r.text)}</p></div>`).join('');
    // One from a PC like this one says so (the core puts those first).
    const like = x.like_this_pc ? `<span class="ph-tag acc">${esc(t('PC Like Yours'))}</span>` : '';
    return `<div class="ph-revi"><div class="top">${rvPill(x.verdict)}${like}<small>${esc(meta)}</small></div>${x.note ? `<p dir="auto">${esc(x.note)}</p>` : ''}${x.specs ? `<p class="pc">${esc(x.specs)}</p>` : ''}${dev}</div>`;
  }
  // The site's player score as the game page on a PC has it (scoreNow): what it's from, the other
  // score beside it and where it's heading.
  function revScore(id) {
    const s = scoreNow(id);
    if (!s) return '';
    const r = runTally(s.verdicts);
    const bar = ['runs', 'issues', 'broken'].map((k) => (r[k] ? `<i class="v-${k}" style="flex:${r[k]}"></i>` : '')).join('');
    const notes = [scoreSub(s), scoreTrend(s)].filter(Boolean).join(' · ');
    return `<div class="ph-revs" title="${esc(scoreTip(s))}"><b class="${scoreTone(s.score)}">${scoreOf100(s)}</b><div class="ph-col ph-grow"><span>${esc(scoreFrom(s))}</span>${notes ? `<small>${esc(notes)}</small>` : ''}</div></div><div class="ph-revbar">${bar}</div><p class="ph-mut ph-revhow">${esc(t(SCORE_HOW))}</p>`;
  }
  function revSay(a) {
    if (!S.library[a.id]) return '';
    const mine = myReviewOf(a.id);
    return `<button type="button" class="ph-btn sec ph-press" data-act="rev-say" data-id="${esc(a.id)}" data-key="rsay:${esc(a.id)}">${ic('pen', 's')}${esc(mine ? t('Edit Your Review') : t('Write a Review'))}</button>`;
  }
  function revSection(a) {
    if (!reviewable(a) || (!asked(a) && S.reports[a.id] === undefined)) return '';
    const rep = S.reports[a.id];
    revLoad(a);
    const id = esc(a.id), say = revSay(a), mine = myReviewOf(a.id);
    const head = `<h2>${esc(t('Reviews'))}</h2>`;
    if (!rep || rep === 'loading') return `<div class="ph-panel ph-rev" data-key="rev:${id}" data-f>${head}<div class="ph-row" style="gap:10px"><span class="ph-spin"></span><span class="ph-mut">${esc(t('Loading…'))}</span></div></div>`;
    const all = runTally(rep.counts), items = written(rep.items || []);
    const own = mine ? `<div class="ph-revi mine"><div class="top"><b>${esc(t('Your Review'))}</b>${rvPill(mine.verdict)}<small>${esc(mine.version || '')}</small></div>${mine.note ? `<p dir="auto">${esc(mine.note)}</p>` : ''}</div>` : '';
    if (!all.n) {
      // The website answers no for a game it doesn't take reviews for yet (an Android build while
      // Android is still hidden there): that's no reviews, not a lost connection.
      const why = rep.error && S.offline ? t('Can\'t be reached right now') : S.library[a.id] ? t('Be the first: after you play, say how it ran.') : t('Nobody has said how it runs yet. Players who try it can say so from the launcher.');
      return `<div class="ph-panel ph-rev" data-key="rev:${id}" data-f>${head}${own}<p class="ph-mut">${esc(why)}</p>${say ? `<div class="ph-row acts">${say}</div>` : ''}</div>`;
    }
    const more = items.length > 3 ? `<button type="button" class="ph-btn sec ph-press" data-act="rev-all" data-id="${id}" data-key="rall:${id}">${esc(tf('All {n} reviews', { n: fmtNum(all.n) }))}</button>` : '';
    return `<div class="ph-panel ph-rev" data-key="rev:${id}" data-f>${head}${revScore(a.id)}${own}${items.slice(0, 3).map(revItem).join('')}${say || more ? `<div class="ph-row acts">${say}${more}</div>` : ''}</div>`;
  }
  // Every review, narrowed to one answer by its chip.
  function revAllSheet(id, v) {
    const a = appOf(id), rep = S.reports[id];
    if (!a || !rep || rep === 'loading') return;
    P.rvAll = { id, v: v || '' };
    const items = written((rep.items || []).filter((x) => !P.rvAll.v || x.verdict === P.rvAll.v));
    const r = runTally(rep.counts);
    const chip = (k, label, n) => `<button type="button" class="ph-chip ph-press${P.rvAll.v === k ? ' on' : ''}" data-act="rev-v" data-id="${esc(id)}" data-v="${k}"${n || !k ? '' : ' disabled'}>${esc(label)}${k ? ` · ${fmtNum(n)}` : ''}</button>`;
    const chips = chip('', t('All'), r.n) + chip('runs', t('Plays Great'), r.runs) + chip('issues', t('Has Problems'), r.issues) + chip('broken', t('Won\'t Run'), r.broken);
    const rest = r.n > (rep.items || []).length ? `<p class="ph-mut" style="font-size:12.5px">${esc(tf('The newest {n} are here. The rest are on recomplauncher.com.', { n: fmtNum((rep.items || []).length) }))}</p>` : '';
    sheet(`<p class="ph-eyebrow">${esc(tn(r.n, '1 review', '{n} reviews'))}</p><h2 class="ph-disp">${esc(a._name || a.name)}</h2>${revScore(id)}<div class="ph-chips ph-rvchips">${chips}</div>
      <div class="ph-revl">${items.length ? items.map(revItem).join('') : `<p class="ph-mut">${esc(t('No reviews yet'))}</p>`}</div>${rest}
      ${revSay(a)}<button type="button" class="ph-btn sec wide ph-press" data-close="1" data-act="url" data-url="${esc(SITE + '/game/' + encodeURIComponent(id))}" style="margin-top:10px">${ic('globe', 's')}${esc(t('On recomplauncher.com'))}</button>`);
  }
  // "How did it run?": the three answers as big buttons, a few words (needed for a problem), and
  // what goes with it. Asked after a long session too, with Don't Ask Me Again. From more.js askRun.
  function reviewSheet(o) {
    const a = appOf(o.id) || { id: o.id, name: o.name };
    P.rv = { o, verdict: o.prev ? o.prev.verdict : '', busy: false, del: false };
    const pick = (k, n) => `<button type="button" class="ph-rvpick ph-press v-${k}" data-act="rv-v" data-v="${k}" role="radio" aria-checked="false"><span class="ic">${ic(k === 'runs' ? 'check' : k === 'issues' ? 'warn' : 'x')}</span><span class="ph-col"><b>${esc(t(RV_WORD[k] || n))}</b><small>${esc(t(window.VERDICT_SUB[k]))}</small></span></button>`;
    const when = o.secs >= 60 ? tf('{time} this session', { time: fmtTime(o.secs) }) : o.prev ? t('Edit Your Review') : t('Write a Review');
    const extra = [o.specsLine ? `${t('This goes with your review')}: ${o.specsLine}` : '', t('Your name isn\'t shown with your review.')].filter(Boolean);
    sheet(`<div class="ph-shead"><span class="thumb">${img(coverUrl(a, 60))}</span><div class="ph-col ph-grow"><small>${esc(when)}</small><b>${esc(tf('How did {name} run?', { name: o.name || a.name }))}</b></div></div>
      <div class="ph-rvpicks" role="radiogroup">${window.VERDICT.map(([k, n]) => pick(k, n)).join('')}</div>
      <div class="ph-rvw" hidden><b class="ph-rvq"></b><textarea class="ph-rvta" rows="4" maxlength="1000"></textarea><small class="ph-rvcount"></small></div>
      ${extra.map((x) => `<p class="ph-mut ph-rvnote">${esc(x)}</p>`).join('')}
      <p class="ph-rverr" hidden></p>
      <div class="ph-row ph-rvacts"><button type="button" class="ph-btn sec ph-press" data-act="rv-cancel">${esc(o.auto ? t('Not Now') : t('Cancel'))}</button><button type="button" class="ph-btn pri ph-press" data-act="rv-send" disabled>${esc(o.prev ? t('Update Review') : t('Send'))}</button></div>
      ${o.auto ? `<div class="ph-srow"><div class="t"><b>${esc(t('Don\'t Ask Me Again'))}</b><span>${esc(t('Turn it back on in Settings, Reviews.'))}</span></div>${sw('revnever', false)}</div>` : ''}
      ${o.prev ? `<button type="button" class="ph-btn sec wide ph-press red" data-act="rv-del">${ic('trash', 's')}${esc(t('Delete Review'))}</button>` : ''}`);
    el.sheet.classList.add('ph-rvsheet');
    if (o.prev && o.prev.note) $('.ph-rvta', el.sheet).value = o.prev.note;
    if (P.rv.verdict) rvPickIt(P.rv.verdict, true);
    return true;
  }
  const rvBad = (v) => !!v && v !== 'runs';
  function rvCheck() {
    const box = el.sheet, ta = $('.ph-rvta', box), go = $('[data-act="rv-send"]', box);
    if (!ta || !go || !P.rv) return;
    const v = P.rv.verdict, need = rvBad(v) ? Math.max(0, 15 - [...ta.value.trim()].length) : 0;
    go.disabled = !v || need > 0 || P.rv.busy;
    $('.ph-rvcount', box).textContent = !v ? t('Pick an answer first') : need ? tf('{n} more letters', { n: need }) : '';
  }
  function rvPickIt(v, quiet) {
    const box = el.sheet;
    P.rv.verdict = v;
    for (const p of box.querySelectorAll('.ph-rvpick')) { const on = p.dataset.v === v; p.classList.toggle('on', on); p.setAttribute('aria-checked', String(on)); }
    const w = $('.ph-rvw', box), ta = $('.ph-rvta', box);
    w.hidden = false;
    $('.ph-rvq', box).textContent = rvBad(v) ? t('What happened?') : t('Anything others should know?');
    ta.placeholder = rvBad(v) ? t('What happened, and when? (For example: crashes after the intro on the first level.)') : t('What works, what doesn\'t, settings that helped');
    rvCheck();
    // With fingers, the keyboard comes up for a problem's words; a controller stays on the buttons.
    if (!quiet && rvBad(v) && !(bp && bp.pad)) ta.focus();
  }
  async function rvSend() {
    const r = P.rv, box = el.sheet;
    if (!r || r.busy || !r.verdict) return;
    const note = $('.ph-rvta', box).value.trim();
    if (rvBad(r.verdict) && [...note].length < 15) return;
    r.busy = true;
    rvCheck();
    try {
      await r.o.send(r.verdict, note, false);
      buzz('ok');
      P.rv = null;
      closeSheet();
    } catch (e) {
      r.busy = false;
      const need = window.needSignIn(e);
      if (need != null) { closeSheet(); return phoneSignInAsk(need || t('Sign in to your RecompLauncher account to write a review. Your name isn\'t shown with it.')); }
      const err = $('.ph-rverr', box);
      err.textContent = String(e && e.message ? e.message : e);
      err.hidden = false;
      rvCheck();
    }
  }
  async function rvDelete(b) {
    const r = P.rv;
    if (!r || r.busy) return;
    // Asked once more, on the same button.
    if (!r.del) { r.del = true; b.lastChild.textContent = t('Delete your review? This can\'t be undone.'); return; }
    r.busy = true;
    try { await window.deleteReview(r.o.id); P.rv = null; closeSheet(); soon(); } catch (e) { r.busy = false; fail(e); }
  }
  function phoneSignInAsk(msg) {
    sheet(`<span class="ph-ei" style="margin:10px 0 6px">${ic('user')}</span><h2 class="ph-disp">${esc(t('Sign In to Write Reviews'))}</h2><p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(msg)}</p>
      <div class="ph-row" style="gap:10px"><button type="button" class="ph-btn sec ph-press" data-close="1">${esc(t('Not Now'))}</button><button type="button" class="ph-btn pri ph-press" data-close="1" data-act="signin">${esc(t('Sign In'))}</button></div>`);
  }
  window.phoneReview = reviewSheet;
  window.phoneSignInAsk = phoneSignInAsk;
  // The versions of its game: another developer's take, a port, a build with extras. Opens one.
  // The tag on a version the player has. iOS can't see whether the store really installed it, so it
  // says what the launcher does know.
  const haveTag = (id) => `<span class="ph-tag">${esc(IOS && !inside(id) ? t('In Your Library') : t('Installed'))}</span>`;
  const verPillPh = (a) => {
    const g = verGroup(a);
    return g ? `<button type="button" class="ph-verpill ph-press" data-act="vers" data-id="${esc(a.id)}" data-key="vers:${esc(a.id)}">${ic('layers', 's')}<span>${esc(tn(g.list.length, '1 version', '{n} versions'))}</span>${ic('chev', 's')}</button>` : '';
  };
  function versSheet(id) {
    const a = appOf(id), g = verGroup(a);
    if (!g) return;
    const row = (v) => {
      const tags = [v.id === g.pick ? `<span class="ph-tag acc">${esc(t('Recommended'))}</span>` : '', S.library[v.id] ? haveTag(v.id) : ''].join('');
      const line = [devName(v), v.adds || '', v.downloads ? `${fmtN(v.downloads)} ${t('Downloads')}` : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="ph-lmain ph-press ph-verrow${v.id === a.id ? ' on' : ''}" data-close="1" ${v.id === a.id ? '' : `data-open="${esc(v.id)}"`} data-key="v:${esc(v.id)}">${coverBox(v)}<span class="ph-col ph-grow"><span class="ph-gname">${esc(recompName(v))}</span><span class="ph-vtags">${tags}</span><span class="ph-gsub">${esc(line)}</span></span>${v.id === a.id ? ic('check', 's') : ic('chev', 's')}</button>`;
    };
    sheet(`<p class="ph-eyebrow">${esc(tn(g.list.length, '1 version', '{n} versions'))}</p><h2 class="ph-disp">${esc(g.name)}</h2>${pickWhy(g) ? `<p class="ph-mut" style="font-size:13px;margin:4px 0 10px">${esc(pickWhy(g))}</p>` : ''}<div class="ph-verlist">${g.list.map(row).join('')}</div>`);
  }
  // What the developer wrote about it, and who helped make it.
  function notesSheet(id) {
    const a = appOf(id);
    if (!a) return;
    const body = [a.description ? `<div class="ph-md md">${md(a.description)}</div>` : '', a.credits ? `<h3 class="ph-sh3">${esc(t('Credits'))}</h3><div class="ph-md md">${md(a.credits)}</div>` : ''].join('');
    sheet(`<p class="ph-eyebrow">${esc(t('From the Developer'))}</p><h2 class="ph-disp">${esc(a.name)}</h2>${body || `<p class="ph-mut">${esc(t('Nothing here yet.'))}</p>`}`);
  }
  // Its releases, newest first, each folded to its name until it's opened (the newest starts open),
  // as the desktop's Updates tab has them. One with an Android app in it can be installed from here:
  // that's how a player goes back to an older version when a new one broke something.
  const sameTag = (x, y) => String(x || '').trim().replace(/^v/i, '').toLowerCase() === String(y || '').trim().replace(/^v/i, '').toLowerCase();
  const wildRe = (pat) => new RegExp('^' + String(pat).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');
  const ipaIn = (x, a) => { const pat = (a.assets || {}).ios; const re = pat ? wildRe(pat) : null; return (x.assets || []).some((f) => /\.ipa$/i.test(f.name || '') && (!re || re.test(f.name))); };
  const apkIn = (x, a) => { const pat = (a.assets || {}).android; const re = pat ? wildRe(pat) : null; return (x.assets || []).some((f) => /\.apk$/i.test(f.name || '') && (!re || re.test(f.name))); };
  function relsSheet(id) {
    const a = appOf(id);
    if (!a || !a.repo) return;
    P.rels = id;
    const r = relsFor(a.repo);
    const lib = S.library[id];
    const on = relPickOn(id, r && r.list);
    // While a newer list is read, the one it had stays.
    const list = !r.loading || r.list.length ? shownRels(r.list, 15, lib && lib.tag, on) : null;
    const row = (x, n) => {
      const latest = a.tag ? sameTag(x.tag_name, a.tag) : n === 0;
      const have = !!lib && !!lib.tag && sameTag(x.tag_name, lib.tag);
      const tags = [latest ? `<span class="ph-tag acc">${esc(t('Latest Version'))}</span>` : '', have ? haveTag(id) : '', x.prerelease ? `<span class="ph-tag">${esc(t('Pre-release'))}</span>` : ''].join('');
      const can = !have && !a.local && (IOS ? ipaIn(x, a) : apkIn(x, a));
      const file = a.local || (lib && lib.local) ? '' : have ? scanPill(Object.assign(haveFile(lib), { plain: true })) : can ? scanPill(nextFile(id, x.tag_name, { plain: true })) : '';
      const pick = can ? `<button type="button" class="ph-btn sec wide ph-press" data-act="rel-pick" data-id="${esc(id)}" data-tag="${esc(x.tag_name)}">${ic('downloads', 's')}${esc(lib && !latest ? t('Go Back to This Version') : IOS ? t('Get This Version') : t('Install This Version'))}</button>` : '';
      return `<div class="ph-relx${n ? '' : ' open'}"><button type="button" class="ph-relh ph-press" data-act="rel-t" aria-expanded="${n ? 'false' : 'true'}"><span class="ph-col ph-grow"><b dir="auto">${esc(x.name || x.tag_name)}</b><span class="ph-vtags">${tags}${file}</span><small class="ph-mut">${esc([x.name && x.name !== x.tag_name ? x.tag_name : '', date(x.published_at)].filter(Boolean).join(' · '))}</small></span>${ic('chev', 's chv')}</button>
        <div class="ph-relb">${x.body ? `<div class="ph-md md">${md(x.body)}</div>` : `<p class="ph-mut">${esc(t('No notes for this one.'))}</p>`}${pick}</div></div>`;
    };
    const body = !list ? `<div class="ph-row" style="gap:12px;padding:26px 0"><span class="ph-spin"></span><span class="ph-mut">${esc(t('Loading the releases…'))}</span></div>`
      : !list.length ? `<p class="ph-mut">${esc(r.error ? t(r.error) : t('No releases yet.'))}</p>`
      : `${r.error ? `<p class="ph-mut">${esc(t(r.error))}</p>` : ''}<div class="ph-rels">${list.map(row).join('')}</div>`;
    // The same pick as the desktop's Updates tab, as phone chips.
    const chips = relChipsNeeded(r && r.list) ? `<div class="ph-row" style="gap:8px;margin:2px 0 14px">
      <button type="button" class="ph-chip ph-press${on ? '' : ' on'}" data-act="rel-channel" data-id="${esc(id)}" data-on="">${esc(t('All Versions'))}</button>
      <button type="button" class="ph-chip ph-press${on ? ' on' : ''}" data-act="rel-channel" data-id="${esc(id)}" data-on="1">${esc(t('Stable Only'))}</button></div>` : '';
    sheet(`<p class="ph-eyebrow">${esc(t('Updates'))}</p><h2 class="ph-disp">${esc(a.name)}</h2>${chips}${body}`);
    P.relsN = P.sheetN;
    if (r.loading) redrawRelsWhenRead(id, r.wait);
  }
  // Whether the Updates sheet of `id` is the sheet showing: not after it closed, nor once another
  // sheet opened over it (a review being written), which a redraw would wipe.
  const relsShowing = (id) => P.sheet && P.sheetN === P.relsN && P.rels === id;
  // The Updates sheet drawn again once a read of its releases is in, while it's still showing.
  function redrawRelsWhenRead(id, wait) {
    wait.then(() => { if (relsShowing(id)) relsSheet(id); });
  }
  // A newer list of its releases came in the background while the sheet is open: read and shown.
  // After app.js' own listener, which marks the copy it had as out of date (relsKey).
  T.event.listen('releases-fresh', ({ payload }) => setTimeout(() => {
    const a = relsShowing(P.rels) ? appOf(P.rels) : null;
    if (!a || !payload || a.repo !== payload.repo) return;
    // The read app.js started may already be in by now: then the sheet is drawn with it at once.
    const r = relsFor(a.repo);
    if (r.loading) redrawRelsWhenRead(P.rels, r.wait);
    else relsSheet(P.rels);
  }, 0));
  // A release picked from Updates. Newer than the one installed (or nothing installed): installed
  // over it. Older: Android won't put an older app over a newer one, so it's uninstalled first.
  function relPick(id, tag) {
    const a = appOf(id), lib = S.library[id], r = a && S.rels[a.repo];
    if (!a || !tag) return;
    buzz();
    const list = (r && r.list) || [];
    const at = (t0) => list.findIndex((x) => sameTag(x.tag_name, t0));
    const older = !!lib && !!lib.tag && at(tag) > at(lib.tag) && at(lib.tag) >= 0;
    if (S.os !== 'android' || !older) { closeSheet(); return startInstall(id, undefined, tag).then(refresh); }
    sheet(`<span class="ph-ei" style="margin:10px 0 6px">${ic('undo')}</span><h2 class="ph-disp">${esc(tf('Go back to {v}?', { v: tag }))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(t('Android only puts an older version on after the newer one is uninstalled. The game\'s own data on this phone goes with it, so back up its saves first if it keeps them in the app.'))}</p>
      <div class="ph-row" style="gap:10px"><button type="button" class="ph-btn sec ph-press" data-close="1">${esc(t('Cancel'))}</button><button type="button" class="ph-btn pri ph-press" data-close="1" data-act="down-go" data-id="${esc(id)}" data-tag="${esc(tag)}">${esc(t('Uninstall, then install'))}</button></div>`);
  }
  // Android's uninstall question first; once the player comes back with it gone, the older one installs.
  async function downGo(id, tag) {
    P.down = { id, tag, at: Date.now() };
    try { await invoke('uninstall', { id, deleteFiles: false }); } catch (e) { P.down = null; return fail(e); }
  }
  async function downBack() {
    const d = P.down;
    if (!d) return;
    P.down = null;
    await androidSync();
    try { await refreshState(); } catch (e) { /* the next look */ }
    if (S.library[d.id]) { refresh(); return toast(t('It\'s still installed, so nothing changed.')); }
    toast(tf('Installing {v}…', { v: d.tag }));
    await startInstall(d.id, undefined, d.tag);
    refresh();
  }


  // ---------- first-time setup, made for a phone ----------
  // No language (the phone's own) and no "how will you play" (fingers here, a controller opens Big
  // Picture): installing games, saves, recomps already on the phone, what's shared, the account.
  // iOS has none of Android's permissions to ask for and can't see other apps: its steps are
  // what signs its games (or the store that installs them), what's shared and the account.
  // iOS: it ends on three cards that show how games are got, set up and left (ios-learn.js).
  let FTS = IOS ? ['hello', 'games', 'share', 'account', 'done'] : ['hello', 'installs', 'saves', 'found', 'share', 'account', 'done'];
  function ftsOpen() {
    if (P.fts != null || bp) return;
    const box = document.createElement('div');
    box.className = 'ph-fts';
    el.ui.appendChild(box);
    el.fts = box;
    P.fts = 0;
    P.ftsInfo = { installs: null, files: null, found: null };
    frameSync();
    ftsDraw();
  }
  async function ftsLook() {
    const i = P.ftsInfo;
    if (!i) return;
    try { i.installs = await invoke('android_install_allowed', { ask: false }); } catch (e) { i.installs = true; }
    try { i.files = !!(await invoke('android_files_access')).granted; } catch (e) { i.files = false; }
  }
  // Who is signed in, as first-time setup last drew it.
  const ftsWho = () => ((S.account || {}).signedIn && S.account.user ? S.account.user.username : '');
  // A step on or back in first-time setup.
  function ftsStep(by) {
    P.fts = Math.max(0, Math.min(FTS.length - 1, P.fts + by));
    return ftsDraw();
  }
  const ftsCard = (k) => teaches() && LEARN.cards.includes(k);
  async function ftsDraw() {
    const box = el.fts;
    if (!box || P.fts == null) return;
    if (teaches()) FTS = ['hello', 'games', 'share', 'account', ...LEARN.cards];
    const k = FTS[P.fts], info = P.ftsInfo;
    if (k === 'installs' || k === 'saves') await ftsLook();
    if (k === 'found' && info.found == null) {
      const before = new Set(Object.keys(S.library));
      info.found = -1;
      androidSync().then(() => { info.found = Object.keys(S.library).filter((x) => !before.has(x)).length + before.size; if (FTS[P.fts] === 'found') ftsDraw(); });
    }
    if (el.fts !== box || FTS[P.fts] !== k) return;
    P.ftsWho = ftsWho();
    const ok = (on, yes, no) => `<p class="ph-ftsok${on ? ' on' : ''}">${ic(on ? 'check' : 'warn', 's')}${esc(on ? yes : no)}</p>`;
    const nav = (main, mainAct, skip) => `<div class="ph-ftsacts">${main ? `<button type="button" class="ph-btn pri wide ph-press" data-act="${mainAct}">${esc(main)}</button>` : ''}${skip ? `<button type="button" class="ph-btn sec wide ph-press" data-act="fts-next">${esc(skip)}</button>` : ''}</div>`;
    const swr = (key, title, sub, on) => `<div class="ph-srow"><div class="t"><b>${esc(title)}</b><span>${esc(sub)}</span></div>${sw(key, on)}</div>`;
    let body = '';
    if (k === 'hello') body = `<div class="ph-ftsmark">${mark(92)}</div><h1 class="ph-disp">${esc(t('Welcome to RecompLauncher'))}</h1><p>${esc(IOS ? tf('Recompiled games, running natively on your {device}. A few things to get ready first. It takes a minute.', { device: DEVICE }) : t('Recompiled games, running natively on your phone. A few things to get ready first. It takes a minute.'))}</p>${nav(t('Get Started'), 'fts-next')}`;
    else if (k === 'games') body = window.iosGames.noPart() ? ftsStore(ok) : ftsGames();
    else if (k === 'installs') body = `<span class="ph-ei">${ic('shield')}</span><h1 class="ph-disp">${esc(t('Let RecompLauncher Install Games'))}</h1><p>${esc(t('Each game is its own app. Android asks once before RecompLauncher can install them: turn on Allow from this source, then come back here.'))}</p>${ok(info.installs, t('Allowed. Games install with one tap.'), t('Not allowed yet'))}${info.installs ? nav(t('Continue'), 'fts-next') : nav(t('Allow Installing Games'), 'perm-ask', t('Later'))}`;
    else if (k === 'saves') body = `<span class="ph-ei">${ic('saves')}</span><h1 class="ph-disp">${esc(t('Back Up Your Saves'))}</h1><p>${esc(t('Some games keep their saves in your phone\'s shared folders. With file access, the launcher copies them after you play, and keeps them with your account when cloud saves are on.'))}</p>${ok(info.files, t('File access is on.'), t('File access is off'))}${info.files ? nav(t('Continue'), 'fts-next') : nav(t('Allow File Access'), 'files', t('Later'))}`;
    else if (k === 'found') body = `<span class="ph-ei">${ic('box')}</span><h1 class="ph-disp">${esc(t('Games Already on This Phone'))}</h1><p>${esc(t('Recomps you installed some other way show up in your Library by themselves, and get updates like any other.'))}</p>${info.found < 0 ? `<p class="ph-ftsok"><span class="ph-spin s"></span>${esc(t('Looking…'))}</p>` : ok(info.found > 0, tn(info.found, '1 recomp is in your Library.', '{n} recomps are in your Library.'), t('None yet. Install one from the Catalog.'))}${nav(t('Continue'), 'fts-next')}`;
    else if (k === 'share') body = `<span class="ph-ei">${ic('bug')}</span><h1 class="ph-disp">${esc(t('Help improve RecompLauncher?'))}</h1><p>${esc(t('Both are off unless you turn them on, and you can change this any time in Settings.'))}</p>
      <div class="ph-panel ph-set">${swr('usage', t('Share Usage and Diagnostics'), usageLine(), !!S.settings.share_usage)}${swr('stats', t('Share Anonymous Usage Stats'), statsLine(), !!S.settings.share_stats)}</div>${nav(t('Continue'), 'fts-next')}`;
    else if (k === 'account') {
      const user = (S.account || {}).signedIn && S.account.user;
      body = `<span class="ph-ei">${ic('user')}</span><h1 class="ph-disp">${esc(user ? tf('Signed in as {name}', { name: user.username }) : t('Create an Account'))}</h1><p>${esc(IOS ? t('Your saved games and reviews follow you. It opens in your browser.') : t('Your saved games and reviews follow you, and cloud saves keep your progress. It opens in your browser.'))}</p>${user ? nav(t('Continue'), 'fts-next') : nav(t('Sign In or Create an Account'), 'signin', t('Maybe Later'))}`;
    } else if (ftsCard(k)) body = learnCard(k);
    else body = `<span class="ph-ei">${ic('check')}</span><h1 class="ph-disp">${esc(t('You\'re all set'))}</h1><p>${esc(t('Everything here can be changed in Settings, and first-time setup can run again from there.'))}</p>${nav(t('Start Playing'), 'fts-done')}`;
    const dots = FTS.map((_, n) => `<i class="${n === P.fts ? 'on' : n < P.fts ? 'done' : ''}"></i>`).join('');
    box.innerHTML = `<div class="ph-ftstop">${P.fts ? `<button type="button" class="ph-ibtn ph-press" data-act="fts-back" aria-label="${esc(t('Back'))}">${ic('back')}</button>` : '<span></span>'}<div class="ph-ftsdots">${dots}</div><span></span></div><div class="ph-ftsbody" data-step="${k}">${body}</div>`;
  }
  // One of the cards: its picture, its words, and the way on.
  function learnCard(k) {
    const c = LEARN.card(k), last = k === LEARN.cards[LEARN.cards.length - 1];
    const go = last ? `<button type="button" class="ph-btn pri wide ph-press" data-act="fts-done">${esc(t('Start Playing'))}</button>`
      : `<button type="button" class="ph-btn pri wide ph-press" data-act="fts-next">${esc(t('Next'))}</button><button type="button" class="ph-btn sec wide ph-press" data-act="fts-done">${esc(t('Skip'))}</button>`;
    return `<div class="ph-ltart ${c.art}" aria-hidden="true">${learnArt(c.art)}</div><h1 class="ph-disp">${esc(c.title)}</h1><p>${esc(c.text)}</p><div class="ph-ftsacts">${go}</div>`;
  }
  function learnArt(art) {
    if (art === 'back') {
      const row = (icon, word, on) => `<span class="r${on ? ' on' : ''}">${ic(icon, 's')}${esc(word)}</span>`;
      return `<span class="lt-pad">${ic('pad')}<i></i></span><span class="lt-menu">${row('play', t('Resume'), true)}${row('image', t('Take a Screenshot'))}${row('x', t('Quit Game'))}</span>`;
    }
    const a = featured().find((x) => x.cover) || ranked()[0];
    const cover = a ? coverBox(a) : `<span class="ph-cover">${ic('library')}</span>`;
    if (art === 'copy') return `<span class="lt-file">${ic('file')}</span><span class="lt-to">${ic('chev')}</span>${cover}`;
    return `${cover}<span class="lt-acts"><span class="lt-get">${esc(t('Get'))}</span>${ic('chev', 's')}<span class="lt-play">${ic('play', 's')}${esc(t('Play'))}</span></span>`;
  }
  // iOS: setting games up. It can wait for the first Get.
  function ftsGames() {
    const v = window.iosGames.view();
    const next = (label, cls) => `<button type="button" class="ph-btn ${cls} wide ph-press" data-act="fts-next">${esc(label)}</button>`;
    return `${iosSetHTML(v, (x) => `<h1 class="ph-disp">${esc(x)}</h1>`)}<div class="ph-ftsacts">${v.ok ? next(t('Continue'), 'pri') : iosSetBtns(v) + (v.facts ? '' : next(t('Later'), 'sec'))}</div>`;
  }
  // An app built without the games part: the store that installs the games, picked here or left for
  // the first Get. Once picked, the step says which and it can still be changed.
  function ftsStore(ok) {
    const head = `<span class="ph-ei">${ic('downloads')}</span><h1 class="ph-disp">${esc(t('Install With'))}</h1><p>${esc(iosStoreWhy())}</p>`;
    const next = (label, cls) => `<button type="button" class="ph-btn ${cls} wide ph-press" data-act="fts-next">${esc(label)}</button>`;
    if (!iosStore()) return `${head}<div class="ph-ftsacts">${iosStoreBtns()}${next(t('Later'), 'sec')}</div>`;
    const change = `<div class="ph-pick">${seg('iosstore', IOS_STORES.map((s) => esc(s[1])), iosStore() === 'sidestore' ? 1 : 0, true)}</div>`;
    return `${head}${change}${ok(true, tf('Your games install with {store}.', { store: iosStoreName() }), '')}<div class="ph-ftsacts">${next(t('Continue'), 'pri')}</div>`;
  }
  async function ftsDone() {
    buzz('ok');
    await saveSettings({ setup_done: true, data_asked: true }, true);
    const box = el.fts;
    P.fts = null;
    el.fts = null;
    frameSync();
    if (!box) return;
    box.classList.add('out');
    setTimeout(() => box.remove(), 420);
    refresh();
  }
  // ---------- Settings' own pages ----------
  // iOS: AltStore or SideStore installed the launcher, like the games, and only they can put a newer
  // one over it. Nothing here can look for one, so the sheet says where a new version comes from.
  function iosUpdSheet() {
    sheet(`<p class="ph-eyebrow">${esc(t('Launcher Updates'))}</p><h2 class="ph-disp" data-raw>${esc(tf('RecompLauncher {v}', { v: S.version || '' }))}</h2>
      <p class="ph-mut" style="margin:12px 0;line-height:1.5">${esc(t('A new version installs the way this one did: get it from recomplauncher.com and open it with AltStore or SideStore. Your games and settings stay.'))}</p>
      <button type="button" class="ph-btn pri wide ph-press" data-close="1" data-act="url" data-url="${esc(SITE + '/download')}">${ic('globe', 's')}recomplauncher.com</button>`);
  }
  // The launcher's own update: Android installs the downloaded APK over this one.
  async function selfUpd() {
    buzz();
    if (IOS) return iosUpdSheet();
    toast(t('Checking for updates…'));
    let v = null, bad = false;
    try { v = await invoke('launcher_update', { force: true }); } catch (e) { bad = true; }
    if (!v) return toast(bad ? t('Couldn\'t check for updates right now.') : t('You have the newest RecompLauncher.'), bad);
    sheet(`<p class="ph-eyebrow">${esc(t('Update'))}</p><h2 class="ph-disp">${esc(tf('RecompLauncher {v}', { v: v.version || '' }))}</h2>${v.notes ? `<div class="ph-md md">${md(String(v.notes))}</div>` : ''}
      <p class="ph-mut" style="margin:12px 0;line-height:1.5">${esc(t('It downloads in your browser. Open the file when it\'s done and Android installs it over this one. Your games and settings stay.'))}</p>
      <button type="button" class="ph-btn pri wide ph-press" data-close="1" data-act="url" data-url="${esc(v.url || '')}">${ic('downloads', 's')}${esc(t('Download the Update'))}</button>`);
  }
  // Bring Your Own Recomps. Recomps the store lists that were installed some other way (a download,
  // another app) join the Library, and any other app on the phone can be added as a game: it opens
  // from the launcher, its play time is counted, and its cover is drawn from its icon.
  async function findRecomps() {
    buzz();
    const before = new Set(Object.keys(S.library));
    P.byo = null;
    P.byoFound = [];
    P.byoAll = false;
    sheet(byoHTML());
    await androidSync();
    P.byoFound = Object.keys(S.library).filter((k) => !before.has(k));
    let apps = [];
    try { apps = await invoke('android_apps'); } catch (e) { apps = []; }
    // The store's own games are found above; the rest, by name.
    const listed = new Set(pool().map((a) => a.android_package).filter(Boolean));
    P.byo = (Array.isArray(apps) ? apps : []).filter((x) => x && x.pkg && !listed.has(x.pkg)).sort((x, y) => String(x.name).localeCompare(String(y.name)));
    if (P.sheet && $('.ph-byo', el.sheet)) paint(el.sheet, '<div class="ph-grab"></div>' + byoHTML());
    refresh();
  }
  function byoHTML() {
    const found = (P.byoFound || []).map(appOf).filter(Boolean);
    const recomps = found.length ? `<p class="ph-byoh">${esc(tn(found.length, 'Found 1 recomp', 'Found {n} recomps'))}</p><p class="ph-mut ph-byop">${esc(t('They\'re in your Library now, and get updates like any other.'))}</p>
      <div class="ph-verlist" data-key="found">${found.map((a) => `<button type="button" class="ph-lmain ph-press ph-verrow" data-close="1" data-open="${esc(a.id)}" data-key="f:${esc(a.id)}">${coverBox(a)}<span class="ph-col ph-grow"><span class="ph-gname">${esc(a.name)}</span><span class="ph-gsub">${consoleHTML(a)}</span></span>${ic('chev', 's')}</button>`).join('')}</div>` : '';
    const row = (x) => {
      const have = !!S.library['android:' + x.pkg];
      const pic = x.icon ? `<img src="data:image/png;base64,${esc(x.icon)}" alt="" draggable="false">` : '';
      return `<div class="ph-srow ph-byorow" data-key="b:${esc(x.pkg)}"><span class="thumb">${pic}</span><div class="t"><b dir="auto">${esc(x.name || x.pkg)}</b><span>${esc(x.pkg)}</span></div>${have ? `<span class="ph-byoin">${ic('check', 's')}${esc(t('Added'))}</span>` : `<button type="button" class="ph-gb ph-press" data-act="byo-add" data-pkg="${esc(x.pkg)}">${esc(t('Add'))}</button>`}</div>`;
    };
    // Games first (the apps that tell Android they're games); the phone's other apps only when asked
    // for, since some games don't say so.
    const games = (P.byo || []).filter((x) => x.game), rest = (P.byo || []).filter((x) => !x.game);
    const panel = (l, key) => `<div class="ph-panel ph-set ph-byolist" data-key="${key}">${l.map(row).join('')}</div>`;
    const more = !rest.length ? '' : P.byoAll || !games.length
      ? `${games.length ? `<p class="ph-byoh ph-byoother">${esc(t('Other Apps'))}</p>` : ''}${panel(rest, 'rest')}`
      : `<button type="button" class="ph-btn sec wide ph-press ph-byomore" data-act="byo-all" data-key="more">${esc(tf('Show Other Apps ({n})', { n: rest.length }))}</button>`;
    const list = P.byo == null ? '<div class="ph-byowait"><span class="ph-spin"></span></div>' : P.byo.length ? `${games.length ? panel(games, 'apps') : ''}${more}` : `<p class="ph-mut ph-byop">${esc(t('No other apps found on this phone.'))}</p>`;
    return `<div class="ph-byo"><p class="ph-eyebrow">${esc(t('Bring Your Own Recomps'))}</p>${recomps}
      <p class="ph-byoh">${esc(t('Add Another Game'))}</p><p class="ph-mut ph-byop">${esc(t('Any game on this phone can be in your Library: it opens from here and its play time is counted.'))}</p>${list}</div>`;
  }
  async function byoAdd(b) {
    const pkg = b.dataset.pkg;
    b.disabled = true;
    buzz();
    let id = '';
    try { id = await invoke('android_add_app', { pkg }); } catch (e) { b.disabled = false; return toast(String((e && e.message) || e), true); }
    try { await refreshState(); } catch (e) { /* the next look */ }
    toast(tf('{name} is in your Library now.', { name: (appOf(id) || {}).name || pkg }));
    if (P.sheet && $('.ph-byo', el.sheet)) paint(el.sheet, '<div class="ph-grab"></div>' + byoHTML());
    refresh();
  }
  // Your Reviews: every review the account wrote, newest answers first, each opening its game.
  function myRevsSheet() {
    const acc = S.account || {};
    if (!acc.signedIn) return phoneSignInAsk(t('Sign in to your RecompLauncher account to see your reviews.'));
    const m = S.myReports;
    if (!m || (!m.list && !m.error)) {
      if (!m || !m.loading) window.loadMyReports && window.loadMyReports();
      // Drawn again once they're in (for a little while: a slow answer is shown next time).
      const from = Date.now();
      P.myRevs = from;
      const again = () => { if (P.myRevs !== from || !P.sheet) return; const n = S.myReports; if (n && (n.list || n.error) && !n.loading) return myRevsSheet(); if (Date.now() - from < 15000) setTimeout(again, 500); };
      setTimeout(again, 500);
      return sheet(`<p class="ph-eyebrow">${esc(t('Your Reviews'))}</p><div class="ph-row" style="gap:12px;padding:26px 0"><span class="ph-spin"></span><span class="ph-mut">${esc(t('Loading…'))}</span></div>`);
    }
    P.myRevs = 0;
    const list = m.list || [];
    const item = (r) => {
      const a = appOf(r.app), name = (a && a.name) || r.name || r.app;
      const dev = (r.replies || []).filter((x) => x.dev).map((x) => `<div class="dev"><b>${esc(x.name || t('Developer'))}</b><span class="ph-tag">${esc(t('Developer'))}</span><p dir="auto">${esc(x.text)}</p></div>`).join('');
      const when = r.when ? ago(Date.parse(r.when) / 1000 || r.when) : '';
      return `<div class="ph-revi ph-myrev"><button type="button" class="ph-lmain ph-press" ${a ? `data-close="1" data-open="${esc(a.id)}"` : 'disabled'}>${a ? coverBox(a) : ''}<span class="ph-col ph-grow"><b class="ph-gname">${esc(name)}</b><span class="top">${rvPill(r.verdict)}<small>${esc([r.version || '', when].filter(Boolean).join(' · '))}</small></span></span></button>${r.note ? `<p dir="auto">${esc(r.note)}</p>` : ''}${dev}
        ${S.library[r.app] ? `<div class="ph-row acts"><button type="button" class="ph-btn sec sm ph-press" data-close="1" data-act="rev-say" data-id="${esc(r.app)}">${ic('pen', 's')}${esc(t('Edit'))}</button></div>` : ''}</div>`;
    };
    sheet(`<p class="ph-eyebrow">${esc(tn(list.length, '1 review', '{n} reviews'))}</p><h2 class="ph-disp">${esc(t('Your Reviews'))}</h2>
      ${m.error && !list.length ? `<p class="ph-mut">${esc(t('Your reviews couldn\'t be loaded'))}</p>` : !list.length ? `<p class="ph-mut" style="line-height:1.5">${esc(t('When you review a project, it shows here with any answer from its developer.'))}</p>` : `<div class="ph-revl">${list.map(item).join('')}</div>`}`);
  }
  // Report a Problem: what kind, which game (its log goes along), and a few words. Marked as from
  // Android, or from an iPhone or iPad (whose games are other apps: nothing of theirs goes along).
  const REP_KINDS = [['bug', N_('Something Broke')], ['install', N_('Won\'t Install')], ['idea', N_('An Idea')], ['other', N_('Something Else')]];
  function reportSheet(game) {
    P.rep = { kind: 'bug', game: game && S.library[game] ? game : '' };
    const r = P.rep;
    const mine = Object.keys(S.library).map(appOf).filter(Boolean);
    const chip = (act, k, label, on) => `<button type="button" class="ph-chip ph-press${on ? ' on' : ''}" data-act="${act}" ${act === 'rep-k' ? 'data-k' : 'data-g'}="${esc(k)}">${esc(label)}</button>`;
    sheet(`<span class="ph-ei" style="margin:10px 0 6px">${ic('bug')}</span><h2 class="ph-disp">${esc(t('Report a Problem'))}</h2><p class="ph-mut" style="line-height:1.5;margin:6px 0 14px">${esc(IOS ? t('It goes straight to the developer. Pick the game if it\'s about one.') : t('It goes straight to the developer. Pick the game if it\'s about one: its last log and how the launcher started it go along.'))}</p>
      <div class="ph-chips ph-repk">${REP_KINDS.map(([k, n]) => chip('rep-k', k, t(n), r.kind === k)).join('')}</div>
      ${mine.length ? `<b class="ph-reph">${esc(t('Which game?'))}</b><div class="ph-chips ph-repk">${chip('rep-g', '', t('Not About a Game'), !r.game)}${mine.map((a) => chip('rep-g', a.id, a.name, r.game === a.id)).join('')}</div>` : ''}
      <b class="ph-reph">${esc(t('Tell Us About It'))}</b><textarea class="ph-rvta ph-repta" rows="5" maxlength="1800" placeholder="${esc(t('What you did and what happened'))}"></textarea>
      <p class="ph-rverr" hidden></p>
      <div class="ph-row ph-rvacts"><button type="button" class="ph-btn sec ph-press" data-close="1">${esc(t('Cancel'))}</button><button type="button" class="ph-btn pri ph-press" data-act="rep-send">${esc(t('Send It'))}</button></div>`);
  }
  async function reportSend() {
    const r = P.rep, ta = el.sheet && $('.ph-repta', el.sheet), go = el.sheet && $('[data-act="rep-send"]', el.sheet), err = el.sheet && $('.ph-rverr', el.sheet);
    if (!r || !ta || r.busy) return;
    const text = ta.value.trim();
    if (text.replace(/\s/g, '').length < (r.kind === 'bug' ? 12 : 3)) { err.textContent = t('Tell us a little more: what you did and what happened.'); err.hidden = false; return ta.focus(); }
    const u = S.account && S.account.signedIn && S.account.user;
    r.busy = true;
    go.disabled = true;
    go.textContent = t('Sending…');
    try {
      await invoke('beta_feedback', { kind: r.kind, area: IOS ? DEVICE : 'Android', mood: null, message: text, contact: u ? `account: ${u.username}` : null, attach: !!S.settings.share_usage, game: r.game || null });
      P.rep = null;
      closeSheet();
      buzz('ok');
      toast(t('Sent. Thanks for telling us.'));
    } catch (e) {
      r.busy = false;
      go.disabled = false;
      go.textContent = t('Send It');
      err.textContent = t(String(e && e.message ? e.message : e));
      err.hidden = false;
    }
  }
  // iOS: the log is read, and kept for Copy or Share (to Mail, Messages or Discord as it is).
  function logSheet(text) {
    P.log = text;
    const share = `<button type="button" class="ph-btn sec ph-press" data-close="1" data-act="log-share">${ic('up', 's')}${esc(t('Share'))}</button>`;
    sheet(`<span class="ph-ei" style="margin:10px 0 6px">${ic('notes')}</span><h2 class="ph-disp">${esc(t('Copy Logs'))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(t('What the launcher did lately, to paste for the developer when something goes wrong'))}</p>
      <div class="ph-row" style="gap:10px">${share}<button type="button" class="ph-btn pri ph-press" data-close="1" data-act="log-copy">${esc(t('Copy'))}</button></div>`);
  }
  // Reset settings, or first-time setup again: asked once.
  function resetAsk(setup) {
    sheet(`<span class="ph-ei" style="margin:10px 0 6px">${ic(setup ? 'spark' : 'undo')}</span><h2 class="ph-disp">${esc(setup ? t('Run first-time setup again?') : t('Reset settings?'))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(setup ? (IOS ? t('The launcher starts over in first-time setup. Your games and settings stay as they are.') : t('The launcher starts over in first-time setup. Your games, saves and settings stay as they are.')) : resetLine())}</p>
      <div class="ph-row" style="gap:10px"><button type="button" class="ph-btn sec ph-press" data-close="1">${esc(t('Cancel'))}</button><button type="button" class="ph-btn pri ph-press" data-close="1" data-act="reset-go" data-k="${setup ? 'setup' : 'settings'}">${esc(setup ? t('Run It Again') : t('Reset Settings'))}</button></div>`);
  }
  async function resetGo(setup) {
    try {
      S.settings = await invoke('reset_settings', { what: setup ? 'setup' : 'settings' });
    } catch (e) { return fail(e); }
    if (setup) return location.reload();
    poolMemo = null;
    paintTheme();
    applyLook();
    fit();
    buildPager();
    drawNav();
    toast(t('Settings are back to how they started.'));
  }
  // Android installs games only once the launcher is allowed to: asked before anything downloads,
  // with Android's page a tap away, and the install carries on by itself once it's allowed.
  let permWait = null;
  function permSheet() {
    sheet(`<span class="ph-ei" style="margin:10px 0 6px">${ic('shield')}</span><h2 class="ph-disp">${esc(t('Allow Installing Games'))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(t('Android asks once before an app can install other apps. Turn on Allow from this source for RecompLauncher, then come back: the install carries on by itself.'))}</p>
      <div class="ph-row" style="gap:10px"><button type="button" class="ph-btn sec ph-press" data-close="1">${esc(t('Not Now'))}</button><button type="button" class="ph-btn pri ph-press" data-act="perm-ask">${esc(t('Open Settings'))}</button></div>`);
    el.sheet.classList.add('ph-perm');
  }
  window.droidInstallGate = async (resume) => {
    let ok = true;
    try { ok = await invoke('android_install_allowed', { ask: false }); } catch (e) { return true; }
    if (ok) return true;
    permWait = resume;
    if (P.on && !document.body.classList.contains('tv-on')) permSheet();
    else { invoke('android_install_allowed', { ask: true }).catch(() => {}); toast(t('Allow RecompLauncher to install apps, then come back. The install carries on by itself.')); }
    return false;
  };
  window.droidInstallOk = () => invoke('android_install_allowed', { ask: false }).catch(() => true);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return;
    if (P.down) downBack();
    // Back from Android's settings or the browser during first-time setup: the step shows what changed.
    if (P.fts != null) setTimeout(ftsDraw, 300);
    if (!permWait) return;
    let ok = false;
    try { ok = await invoke('android_install_allowed', { ask: false }); } catch (e) { /* asked again next time */ }
    if (!ok) return;
    const go = permWait;
    permWait = null;
    if (P.sheet && el.sheet.classList.contains('ph-perm')) closeSheet();
    toast(t('Thanks. Installing now.'));
    go();
  });

  // A row on the game's page that opens one of those.
  const pageRow = (icon, title, sub, attr) => `<button type="button" class="ph-panel ph-note ph-press" ${attr}><span class="ib">${ic(icon, 's')}</span><span class="ph-col ph-grow"><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="ph-mut">${ic('chev', 's')}</span></button>`;
  function pageRows(a) {
    const id = esc(a.id);
    return [
      a.repo && !a.local ? pageRow('file', t('Read the README'), t('Notes, controls and known issues from the developer'), `data-readme="${id}" data-key="readme:${id}"`) : '',
      a.description || a.credits ? pageRow('notes', t('From the Developer'), t('What it is, what it needs, and who made it'), `data-act="notes" data-id="${id}" data-key="notes:${id}"`) : '',
      a.repo && !a.local ? pageRow('up', t('Updates'), a.released ? tf('Latest release {when}', { when: date(a.released) }) : t('Every release and what changed'), `data-act="rels" data-id="${id}" data-key="rels:${id}"`) : '',
    ].join('');
  }
  // About the game itself (IGDB or LaunchBox): what it is and the facts, as the desktop has them.
  // Your play time on this phone, as the desktop's card has it (without its chart): all of it, this
  // week, this month, how many sessions and the longest. Only once it's been played.
  function playBox(a) {
    const g = S.library[a.id];
    if (!g || !g.last_played) return '';
    const { recent, count, longest } = playStats(a.id, g.sessions);
    const now = Date.now() / 1000, sum = (from) => recent.filter((x) => x[0] >= from).reduce((n, x) => n + x[1], 0);
    const played = [PT_IC.all, t('Played'), g.played_secs >= 60 ? fmtTimeShort(g.played_secs) : t('Under a minute')];
    // No session it could count yet (a launch too short to keep, or one from before sessions were
    // kept): just the time played, not "Sessions 0" and "Not yet" beside it. The desktop's card
    // stays hidden then too.
    const nums = !count ? [played] : [
      played,
      [PT_IC.week, t('This Week'), fmtTimeShort(sum(now - 7 * 86400))],
      [PT_IC.month, t('This Month'), fmtTimeShort(sum(now - 30 * 86400))],
      [PT_IC.ses, t('Sessions'), fmtNum(count)],
      [PT_IC.long, t('Longest'), fmtTimeShort(longest)],
    ];
    return `<div class="ph-play${nums.length === 1 ? ' one' : ''}" data-key="play:${esc(a.id)}">${nums.map(([icon, k, v]) => `<div><span>${icon}${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
  }
  // About the original game, from IGDB as the desktop shows it (the whole summary in Big Picture, its
  // first part on a phone), or from Wikipedia when the catalog has nothing on it.
  function gameAbout(a, full) {
    const ab = a.about && (a.about.summary || aboutFacts(a.about).length) ? a.about : null;
    const own = [a.blurb || notesLine(a.description)].filter(Boolean);
    let wiki = null;
    // A pack's Wikipedia article would be one of its games': a pack shows only the About set for it on the site.
    if (!ab && !isPackPage(a) && !a.local && !a.custom) {
      if (S.info[a.id] === undefined && asked(a)) loadInfo(a.id).then(soon);
      wiki = S.info[a.id] && S.info[a.id] !== 'loading' && S.info[a.id].text ? S.info[a.id] : null;
    }
    if (!ab && !wiki && !own.length) return '';
    const facts = ab ? aboutFacts(ab).slice(0, full ? 9 : 6) : [];
    const src = ab ? aboutSource(ab) : wiki ? { label: t('From Wikipedia, under CC BY-SA.') } : null;
    const paras = (txt) => { const all = String(txt).split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean); return full ? all : all.slice(0, 1); };
    const said = ab && ab.summary ? paras(ab.summary) : wiki ? paras(wiki.text) : [];
    const score = ab && ab.rating !== null && ab.rating !== '' && Number.isFinite(Number(ab.rating)) ? Math.round(Number(ab.rating)) : null;
    return `<div class="ph-about" data-key="about:${esc(a.id)}" data-f><h2>${esc(t('About'))}${score !== null ? `<span class="ph-score" title="${esc(t('Critic and Player Score'))}"><b>${score}</b>${esc(t('Critic and Player Score'))}</span>` : ''}</h2>${own.map((p) => `<p dir="auto">${esc(p)}</p>`).join('')}${said.map((p) => `<p dir="auto">${esc(p)}</p>`).join('')}
      ${facts.length ? `<div class="ph-panel ph-facts">${facts.map(([k, v]) => `<div><span>${esc(k)}</span><b dir="auto">${esc(v)}</b></div>`).join('')}</div>` : ''}${src ? `<p class="ph-src">${esc(src.label)}</p>` : ''}
      ${isAI(a) ? `<p class="ph-mut ph-ainote"><span class="ph-tag">${esc(t('AI-assisted'))}</span> ${esc(a.ai.by === 'developer' ? tf('Its developer says AI tools helped with its {uses}.', { uses: aiUses(a) }) : tf('Its project on GitHub shows AI tools helped with its {uses}.', { uses: aiUses(a) }))}</p>` : ''}</div>`;
  }
  const idx = () => Math.max(0, pref.tabs().indexOf(P.tab));
  const viewEl = (k) => document.getElementById('ph-v-' + k);
  // A page is patched in place once it has been drawn: covers stay and its place is kept.
  function paint(node, html) {
    if (!node) return;
    if (node.childNodes.length) morph(node, html); else node.innerHTML = html;
    watchMore(node);
  }
  // The spinner at the end of a long list (more rows coming) turns only while it's on screen. It sits
  // below the fold of Catalog's All games, and the tabs either side of the one showing are kept drawn,
  // so on Home, Catalog and Library it turned out of sight all the time: a quarter of a core with the
  // phone untouched, until the launcher went idle a minute later.
  // (Kept on the element too: a redraw puts its class back as the page's HTML has it.)
  const moreIO = typeof IntersectionObserver === 'function' ? new IntersectionObserver((ents) => { for (const e of ents) { e.target.phNear = e.isIntersecting; e.target.classList.toggle('near', e.isIntersecting); } }) : null;
  const moreSeen = new Set();
  function watchMore(node) {
    for (const x of moreSeen) if (!x.isConnected) { moreSeen.delete(x); if (moreIO) moreIO.unobserve(x); }
    for (const x of node.querySelectorAll('.ph-gridmore')) {
      if (!moreSeen.has(x)) { moreSeen.add(x); if (moreIO) moreIO.observe(x); else x.phNear = true; }
      x.classList.toggle('near', !!x.phNear);
    }
  }
  // Tabs off screen aren't drawn again on every change: they're marked, and drawn when they're about to
  // show (the tab's neighbours too, so a swipe never uncovers an old page), or when the phone is idle.
  const stale = new Set();
  let idleDraw = 0;
  const whenIdle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 900 }) : (f) => setTimeout(f, 200);
  function drawLater() {
    if (idleDraw || !stale.size) return;
    idleDraw = whenIdle(() => {
      idleDraw = 0;
      // The tabs out of sight wait for the wall to be gone too (endBoot).
      if (!P.on || bp || P.fading) return;
      // Only the tab showing and its neighbours: the others are drawn when they come near (go, setPager),
      // so a tab never visited holds no pictures.
      const near = [P.tab, ...neighbours()].find((k) => stale.has(k));
      if (!near) return;
      drawView(near);
      drawLater();
    });
  }
  const neighbours = () => { const t = pref.tabs(), i = t.indexOf(P.tab); return [t[i - 1], t[i + 1]].filter(Boolean); };
  function fresh(k) { if (stale.has(k)) drawView(k); }
  function drawView(k) {
    const v = viewEl(k);
    if (!v) return;
    pcMix();
    stale.delete(k);
    paint(v, (VIEW[k] || viewHome)());
    if (P.panes > 1) picked();
    // Emptied while it was out of sight (letGo): back where it was.
    if (v.dataset.y) { v.scrollTop = Number(v.dataset.y); delete v.dataset.y; }
    // A tall screen shows the end of All games without a scroll: the next rows come in right away.
    if (k === 'catalog') requestAnimationFrame(() => moreGames(v));
  }
  function buildPager() {
    const tabs = pref.tabs();
    el.pager.innerHTML = tabs.map((k) => `<section class="ph-view" id="ph-v-${k}"></section>`).join('');
    if (!tabs.includes(P.tab)) P.tab = 'home';
    for (const k of tabs) stale.add(k);
    drawView(P.tab);
    drawLater();
    setPager(false);
  }
  function placeInd(at) {
    const b = $('button', el.nav), ind = $('.ph-ind', el.nav);
    if (!b || !ind) return;
    ind.style.transform = P.land || P.rail ? `translateY(${at * b.offsetHeight}px)` : `translateX(${at * b.offsetWidth * sx()}px)`;
  }
  // A tab out of sight for a minute or more (more than one swipe away, or under Big Picture) lets go
  // of its page and its pictures: kept, every tab the player opened held all its covers for good, and
  // the phone's memory climbed by the minute. It's drawn again, at the same place, when it comes near.
  const AWAY = 60000, away = {};
  function letGo() {
    const now = Date.now(), near = bp ? new Set() : new Set([P.tab, ...neighbours()]);
    for (const v of el.pager.children) {
      const k = v.id.slice(5);
      if (near.has(k)) { delete away[k]; continue; }
      if (!away[k]) { away[k] = now; continue; }
      if (now - away[k] < AWAY || !v.childNodes.length) continue;
      if (v.scrollTop) v.dataset.y = String(v.scrollTop);
      v.innerHTML = '';
      stale.add(k);
    }
  }
  setInterval(() => { if (P.on && el && el.pager) letGo(); }, 20000);
  function setPager(anim) {
    // Tabs further than one swipe away skip being laid out and painted until they come near.
    const near = new Set([P.tab, ...neighbours()]);
    for (const v of el.pager.children) v.classList.toggle('far', !near.has(v.id.slice(5)));
    for (const k of near) if (stale.has(k)) drawLater();
    el.pager.classList.toggle('anim', !!anim);
    el.pager.style.transform = `translateX(${-idx() * 100 * sx()}%)`;
    placeInd(idx());
    hideUnder();
  }
  // The menu down the side (P.rail): the logo, the tabs, then the player and Big Picture.
  function railHTML(tabs) {
    return `<span class="ph-raillogo">${logo()}</span>
      <div class="ph-railtabs"><span class="ph-ind"></span>${tabs}</div><div class="ph-railend">${railEnd()}</div>`;
  }
  function railEnd() {
    const u = S.account && S.account.signedIn ? S.account.user : null;
    const face = u && u.avatar ? `<span class="ph-railme">${img(u.avatar)}</span>` : ic('user');
    const line = (what, icon, word) => `<button type="button" ${what} aria-label="${esc(word)}">${icon}<span>${esc(word)}</span></button>`;
    return line('data-sub="account"', face, u ? u.username || t('Player') : t('Sign In')) + line('data-act="tv"', ic('tv'), t('Big Picture'));
  }
  // That menu is there over every page, so a game's page or the search closes when something else is
  // picked in it (the pages inside a tab close with the tab). Whether anything was over the tabs.
  function railClear() {
    const over = P.search || P.stack.length > 0 || P.subs.length > 0;
    if (P.search) closeSearch();
    closeGame(true);
    return over;
  }
  const tabBtn = (k) => `<button type="button" class="${P.tab === k ? 'on' : ''}" data-tab="${k}" aria-label="${esc(t(TABS[k]))}">${ic(k)}<span>${esc(t(P.rail ? TABS[k] : TAB_SHORT[k] || TABS[k]))}</span></button>`;
  function drawNav() {
    el.nav.classList.toggle('nolab', !P.rail && !pref.labels());
    const tabs = pref.tabs().map(tabBtn).join('');
    el.nav.innerHTML = P.rail ? railHTML(tabs) : '<span class="ph-ind"></span>' + tabs;
    placeInd(idx());
    frameTabs();
  }

  // ---------- iPhone: the native frame ----------
  // An iPhone's tab bar is iOS's own (plugins/ios-frame), so it's Liquid Glass on iOS 26. It sits
  // above the page, so it steps aside whenever something covers the tabs: a game's page, a settings
  // page, search, a sheet or Big Picture. A tap on it comes back as window.iosFrameTab.
  const FRAME_ICON = { home: 'house.fill', catalog: 'square.grid.2x2.fill', library: 'books.vertical.fill', ach: 'trophy.fill', settings: 'gearshape.fill', soon: 'clock.fill' };
  // h: how much of the screen's bottom the bar covers when it's up, in points, as iOS last said.
  // hold: Big Picture is on its way in or out, and the bar waits for it (bpEnter, bpLeave).
  const iosBar = { shown: null, sig: '', h: 0, hold: false };
  const frameCall = (cmd, args) => invoke('ios_frame', { cmd, args }).catch(() => null);
  // The bar's usual height on an iPhone (49 points above the Home indicator), until iOS has answered.
  const BAR_PT = 49;
  // The room the bar takes at the bottom of the tabs' pages, in the page's pixels. The pages keep it
  // while the bar is away too (under a game's page they'd jump as it came and went).
  // With the menu down the side there's no bar: only the Home indicator's room.
  const barRoom = () => (P.rail ? edges.bottom : iosBar.h ? pt(iosBar.h) : pt(BAR_PT) + edges.bottom);
  // iOS's answer to `tabs` and `show`: the bar's height. Hidden, it answers 0, which says nothing
  // about the room it takes when it's up.
  function barIs(room) {
    const h = Number(room && room.height) || 0;
    if (h <= 0 || h === iosBar.h) return;
    iosBar.h = h;
    if (P.on) fit();
  }
  // The bar is told again whether it's up, and answers with its height: once it has its tabs, and
  // when the phone has turned (the bar is another height then).
  function barAsk() {
    iosBar.shown = null;
    frameSync();
  }
  // Leaving for the big-screen Big Picture, which has no use for the bar: it goes, and gets its tabs
  // afresh on the way back.
  function barDrop() {
    Object.assign(iosBar, { shown: false, sig: '' });
    frameCall('show', { visible: false });
  }
  // A colour as the page's styles give it, as "#RRGGBB" for iOS. The accent is a colour the styles
  // know as one (tv.css @property --acc), so it's read back as "rgb(52, 242, 232)" however it was written.
  const hex6 = (v) => {
    const c = String(v || '').trim();
    if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + c.slice(1).replace(/./g, '$&$&');
    if (/^#[0-9a-f]{6}$/i.test(c)) return c;
    const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*1(?:\.0+)?\s*)?\)$/i.exec(c);
    return rgb ? '#' + rgb.slice(1).map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('') : undefined;
  };
  // The theme's accent as "#RRGGBB", nothing where the page can't say.
  function accentHex() {
    try { return hex6(getComputedStyle(root).getPropertyValue('--acc')); } catch (e) { return undefined; }
  }
  function frameTabs() {
    if (!IOS) return;
    const tabs = pref.tabs().map((k) => ({ key: k, title: t(TAB_SHORT[k] || TABS[k]), icon: FRAME_ICON[k] || 'circle.fill' }));
    // The theme is part of it: the tab that's on takes the theme's colour.
    const sig = JSON.stringify(tabs) + ((root.dataset || {}).theme || '');
    if (sig === iosBar.sig) return;
    iosBar.sig = sig;
    frameCall('tabs', { tabs, selected: P.tab, tint: accentHex() }).then(barIs);
    // A bar iOS has just made doesn't know yet whether it's wanted (not under the start-up screen).
    barAsk();
  }
  function frameSync() {
    if (!IOS) return;
    // Side by side the game's page sits beside the tabs, not over them, so the bar stays.
    const over = P.stack.length > 0 && P.panes < 2;
    // The start-up screen covers the tabs until it starts to fade.
    const starting = () => !P.booted || (!el.boot.hidden && !el.boot.classList.contains('out'));
    // First-time setup covers the tabs too, from before it opens until it's done, and so does a
    // window of the launcher's own over the page (signing in).
    const covered = P.fts != null || P.ftsDue || !!document.querySelector('body > .scrim');
    // Hidden too once this layout has closed for the big-screen Big Picture (leave), which has no
    // bar of its own to step aside.
    const shown = P.on && !P.rail && !starting() && !covered && !bp && !iosBar.hold && !P.sheet && !P.search && !over && !P.subs.length;
    if (shown === iosBar.shown) return;
    iosBar.shown = shown;
    frameCall('show', { visible: shown }).then(barIs);
  }
  if (IOS) window.iosFrameTab = (k) => { if (P.on && !bp && pref.tabs().includes(k)) go(k); };
  // The bar's height when it changes without being asked (the phone turned).
  if (IOS) window.iosFrameRoom = (h) => barIs({ height: h });
  // The parts iOS draws itself (the clock at the top, the tab bar, the keyboard) take the theme's
  // colours: dark words up there on the light theme, and the launcher's own accent on the tab that's on.
  function iosLook(theme) {
    const css = getComputedStyle(root);
    frameCall('look', { light: theme === 'light', tint: hex6(css.getPropertyValue('--acc')), back: hex6(css.getPropertyValue('--bg')) });
  }
  // iOS's own clipboard and share sheet. WebKit lets a page copy or share only in the very moment
  // of a tap (the moment has passed once the launcher has been asked for what to copy), and not at
  // all where it doesn't count the page as a secure one. Every Copy button in the launcher goes
  // through navigator.clipboard, so on an iPhone that one door leads to the frame; the page's own
  // way is kept for a frame that doesn't answer.
  if (IOS) {
    const own = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText.bind(navigator.clipboard) : null;
    const writeText = async (text) => {
      const r = await frameCall('clip', { text: String(text) });
      if (r && r.ok) return;
      if (!own) throw new Error('no clipboard');
      await own(text);
    };
    if (navigator.clipboard) navigator.clipboard.writeText = writeText;
    else Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  }
  // what: { title, text, url }. Closing the sheet without picking anything isn't a failure.
  async function iosShare(what) {
    const r = await frameCall('share', { text: what.text || '', url: what.url || '' });
    if (r && r.ok) return;
    if (navigator.share) navigator.share(what).catch(() => {});
  }
  // iPhone: the frame turns the screen, as android_orientation does on Android: sideways for Big
  // Picture, and as the player holds it again after. A frame that doesn't know how answers nothing,
  // and the screen stays as it is.
  // Big Picture has no clock over it either, and the Home bar dims (bars).
  const iosTurn = (landscape) => { if (IOS) frameCall('orient', { mode: landscape ? 'landscape' : 'any', bars: !landscape }); };
  window.iosTurn = iosTurn;
  // Such a window comes and goes on its own (app.js modal), so the page is watched for it.
  if (IOS) new MutationObserver(frameSync).observe(document.body, { childList: true });
  // The system and the model as iOS itself gives them (`device`: { system, model }), for About and
  // the top of a copied log. The web view can't say: it names an iPad a Mac and freezes the version.
  // Until the answer is in, or from a frame that has none, About says just what the device is.
  const iosDev = { system: '', model: '' };
  if (IOS) frameCall('device').then((d) => { if (d) Object.assign(iosDev, { system: String(d.system || ''), model: String(d.model || '') }); });

  function go(k, anim = true) {
    if (asPage(k)) return openSub({ t: k });
    // Downloads without a tab of its own lives in the Library.
    if (!pref.tabs().includes(k)) {
      if (k !== 'downloads' || hands()) return;
      P.libi = 1;
      k = 'library';
      drawView('library');
    }
    const changed = P.tab !== k;
    P.tab = k;
    fresh(k);
    // With the menu down the side a page comes in where it is, as on a computer: pages that slide
    // past sideways belong to a bar of tabs under them.
    setPager(anim && !P.rail);
    drawLater();
    for (const b of el.nav.querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === k);
    if (IOS && changed) frameCall('select', { key: k });
    if (!changed) return;
    const v = viewEl(k);
    v.classList.remove('enter');
    void v.offsetWidth;
    v.classList.add('enter');
    buzz();
  }
  // The download in progress, floating above the menu.
  function drawMini() {
    const id = hands() ? '' : Object.keys(S.jobs)[0], a = id ? appOf(id) : null;
    if (!a) { el.mini.classList.remove('on'); return; }
    paint(el.mini, `<span class="pic">${img(coverUrl(a, 60))}<span class="ph-ringp">${ring(id, 40)}</span></span><span class="ph-col ph-grow"><b class="ph-gname">${esc(a.name)}</b><small data-pt="${esc(id)}">${esc(jobText(id))}</small></span>`);
    el.mini.classList.add('on');
  }
  // Everything on screen, brought up to date in place.
  function refresh() {
    if (!P.on) return;
    if (P.fading) { P.held = true; return; }
    // iOS: a sign-in that came through while first-time setup asks for one shows on its step.
    if (IOS && P.fts != null && FTS[P.fts] === 'account' && ftsWho() !== P.ftsWho) ftsDraw();
    pcMix();
    // Big Picture mode covers the phone layout: only it is drawn again, the rest once it closes.
    if (bp) return bpDraw();
    // Only what's on screen now: the tab showing (none while a game's page covers the tabs).
    for (const k of pref.tabs()) stale.add(k);
    // Side by side the tabs are always in sight.
    if (!P.stack.length || P.panes > 1) drawView(P.tab);
    drawLater();
    if (el.hub && el.hub.childNodes.length) paint(el.hub, hubHTML(false));
    paneFill();
    const s = P.subs[P.subs.length - 1];
    if (s) { const y = el.sp.scrollTop; paint(el.sp, subHTML(s)); el.sp.scrollTop = y; consFlow(); }
    for (const box of root.querySelectorAll('[data-cta]')) { const a = appOf(box.dataset.cta); if (a) paint(box, ctaHTML(a)); }
    for (const box of root.querySelectorAll('[data-tipbox]')) { const a = appOf(box.dataset.tipbox); if (a) paint(box, tipBox(a)); }
    for (const box of root.querySelectorAll('[data-rev]')) { const a = appOf(box.dataset.rev); if (a) paint(box, revSection(a)); }
    for (const box of root.querySelectorAll('[data-copy]')) { const a = appOf(box.dataset.copy); if (a) paint(box, copyBox(a)); }
    // Back from a game, or after an uninstall: the time played is another, or gone.
    for (const box of root.querySelectorAll('[data-playbox]')) { const a = appOf(box.dataset.playbox); if (a) paint(box, playBox(a)); }
    for (const box of root.querySelectorAll('[data-achbox]')) { const a = appOf(box.dataset.achbox); if (a) paint(box, achBox(a)); }
    if (P.search) { const q = $('#ph-q', el.so); paint($('#ph-sores', el.so), searchResults(q ? q.value : '')); }
    easyPaint();
    drawMini();
    if (P.rail) paint($('.ph-railend', el.nav), railEnd());
    applyLook();
  }
  let later = 0;
  const soon = () => { if (!P.on) return; clearTimeout(later); later = setTimeout(refresh, 120); };
  // A download ticking: only its bars, rings and words change, nothing is drawn again.
  function tick(id) {
    const j = jobOf(id), p = pct(j), text = jobText(id);
    for (const n of root.querySelectorAll(`[data-pw="${CSS.escape(id)}"]`)) n.style.width = p + '%';
    for (const n of root.querySelectorAll(`[data-pt="${CSS.escape(id)}"]`)) n.textContent = text;
    for (const n of root.querySelectorAll(`[data-pr="${CSS.escape(id)}"]`)) n.setAttribute('stroke-dashoffset', n.dataset.c * (1 - p / 100));
  }

  // ---------- the screen: its size, its edges, which way it's held ----------
  let edges = { top: 0, right: 0, bottom: 0, left: 0, foldTop: 0, foldBottom: 0, folds: 0 };
  // iPhone: how the page is scaled. iOS draws the whole page at one scale (droid.js iosScale), so the
  // layout itself is never zoomed there and one pixel of the page is one pixel of the design. k: that
  // scale, iOS points to a pixel of the page. w, h: the screen in points. cw, ch: the page's own size
  // that goes with them.
  const PAGE = { k: 1, w: 0, h: 0, cw: 0, ch: 0 };
  // The screen's size as the layout counts it: the page's own pixels, or on an iPhone its points.
  // iOS lays the page out screen / scale wide, so the screen is the page's size times the scale. The
  // same page size under the same scale is the same screen: it's worked out again only when the page's
  // size changed, so rounding never makes it drift.
  function screenSize() {
    if (!IOS) return { w: innerWidth, h: innerHeight };
    const d = document.documentElement;
    if (d.clientWidth !== PAGE.cw || d.clientHeight !== PAGE.ch) Object.assign(PAGE, { cw: d.clientWidth, ch: d.clientHeight }, points(d.clientWidth * PAGE.k, d.clientHeight * PAGE.k));
    return PAGE;
  }
  // A size worked back from the page's whole pixels can come out a point off. The app nearly always
  // fills the screen (always on an iPhone), and the screen's own size is exact: iOS gives it as held
  // upright, so either way round counts. A window that shares an iPad's screen is rounded.
  function points(w, h) {
    const near = (a, b) => Math.abs(a - b) < 1.5, a = screen.width, b = screen.height;
    if (near(w, a) && near(h, b)) return { w: a, h: b };
    if (near(w, b) && near(h, a)) return { w: b, h: a };
    return { w: Math.round(w), h: Math.round(h) };
  }
  // iPhone: the page drawn z times its own size. The page comes out a whole number of pixels wide
  // (no part of a pixel left over at the edge), and the scale is a millionth under what gives that
  // width, so a web engine that rounds the width down and one that rounds it to the nearest agree.
  // A page as wide as the screen is drawn as it is.
  function iosZoom(z) {
    const scr = screenSize(), wide = Math.max(1, Math.round(scr.w / z));
    const k = wide === scr.w ? 1 : Math.floor(scr.w / wide * 1e6 - 1) / 1e6;
    if (k === PAGE.k) return;
    window.iosScale(k);
    // The page's new size belongs to the same screen (see screenSize).
    const d = document.documentElement;
    Object.assign(PAGE, { k, cw: d.clientWidth, ch: d.clientHeight });
    // What isn't part of Big Picture's stage keeps its size by it: messages, windows (tv.css).
    document.body.style.setProperty('--ipt', (1 / k).toFixed(5));
  }
  // iOS points (the safe area, the tab bar's height) in the page's pixels.
  const pt = (v) => v / PAGE.k;
  // The big-screen Big Picture (tv.js iosPage): the page as big as its stage, `w` by `h` at least.
  // k: what one of the page's pixels comes out at, in points. moved: that's new.
  if (IOS) window.iosPoints = screenSize;
  if (IOS) window.iosStage = (w, h) => {
    const was = PAGE.k, scr = screenSize();
    iosZoom(Math.min(scr.w / w, scr.h / h));
    return { k: PAGE.k, moved: PAGE.k !== was };
  };
  // The design is drawn 433 wide on a phone held upright. A narrower phone scales it down to fit, a
  // tablet keeps it at full size and shows more of everything; S and L are a step either side.
  function fit() {
    // The design is drawn for a phone about 400 px across. A tablet (or a big phone held sideways in
    // a window) is drawn bigger in proportion, as if it were a large phone, so words, buttons and
    // covers keep their size against the screen instead of turning into a sea of small things.
    const scr = screenSize();
    const changed = layout(scr.w, scr.h);
    // Side by side each page is drawn at a phone's size for its own width; split at the fold, each
    // half is as wide as the phone.
    const short = P.panes > 1 ? scr.w / P.panes : Math.min(scr.w, scr.h);
    // An iPad and an open Duo have the room to show more, not only bigger.
    const base = P.rail ? Math.max(1, Math.min(1.25, short / 620)) : short <= 433 ? short / 433 : short < 560 ? 1 : Math.min(P.panes > 1 ? 1.3 : 1.7, short / 560);
    const z = base * SIZES[bp ? pref.bpSize() : pref.size()];
    // Android zooms the layout; an iPhone scales the page, so its layout stays at the design's size.
    if (IOS) iosZoom(z);
    P.z = IOS ? 1 : z;
    P.land = P.panes === 1 && !P.flex && !P.rail && scr.w > scr.h;
    if (IOS) edges = Object.assign({}, edges, iosInsets());
    const px = (v) => (v / P.z).toFixed(2) + 'px';
    // Big Picture mode hides the system's bars. It draws under the camera hole like the phone layout
    // (no black strip down that side): its art runs to the edge and its words and buttons keep clear.
    const insets = bp ? { top: 0, right: edges.right, bottom: 0, left: edges.left } : edges;
    // An iPhone's clock, camera and Home bar stay on screen in Big Picture, so it keeps clear of
    // them above and below too.
    if (bp && IOS) Object.assign(insets, { top: edges.top, bottom: edges.bottom });
    const side = Math.max(insets.left, insets.right);
    root.style.setProperty('--z', P.z.toFixed(4));
    // Under the announcement bar (announce.js) the bar covers the status bar instead, so the page
    // needs no room of its own up there.
    document.body.style.setProperty('--anb-pt', insets.top + 'px');
    root.style.setProperty('--pt', px(document.body.classList.contains('anb-fixed') ? 0 : insets.top));
    root.style.setProperty('--sb', px(insets.bottom));
    root.style.setProperty('--pnl', px(insets.left));
    root.style.setProperty('--pnr', px(insets.right));
    root.classList.toggle('ph-land', P.land);
    root.classList.toggle('ph-two', P.panes === 2);
    root.classList.toggle('ph-panes', P.panes > 1);
    root.classList.toggle('ph-three', P.panes === 3);
    root.classList.toggle('ph-short', P.short);
    root.classList.toggle('ph-flex', P.flex);
    root.classList.toggle('ph-rail', P.rail);
    root.classList.toggle('ph-rail-names', P.rail && scr.w >= RAIL_NAMES);
    root.classList.toggle('ph-cols', P.cols);
    root.classList.toggle('ph-folds', P.fold);
    // The middle of the screen, where the Duo folds.
    if (P.fold) root.style.setProperty('--mid', px(pt(scr.w / 2)));
    // Where the fold runs, in the design's pixels: the half above it and the half below.
    root.style.setProperty('--fold', P.flex ? px(edges.foldTop) : '0px');
    root.style.setProperty('--foldb', P.flex ? px(innerHeight - edges.foldBottom) : '0px');
    // The menu goes down the side away from the camera.
    root.classList.toggle('ph-flip', P.land && insets.right > insets.left);
    root.classList.toggle('ph-cam', side > 0);
    // The launcher's own short messages sit above the menu.
    document.body.style.setProperty('--ph-toast', String(Math.round(IOS ? barRoom() + 12 : insets.bottom + (P.land ? 20 : 104 * P.z))));
    // iPhone: the room iOS's tab bar takes at the bottom of the tabs' pages (phone.css).
    if (IOS) root.style.setProperty('--bar', px(barRoom()));
    // One iOS point in the page's pixels, for what must match a size iOS drew (the start-up mark).
    if (IOS) root.style.setProperty('--ipt', pt(1).toFixed(5));
    if (el.pager) { setPager(false); drawNav(); }
    if (changed && el.pager) relayout();
  }
  async function syncInsets() {
    // An iPhone's edges are read as part of fit: they're in the page's pixels, which fit decides.
    if (IOS) return fit();
    if (S.os !== 'android') return fit();
    try { edges = Object.assign({ top: 0, right: 0, bottom: 0, left: 0, foldTop: 0, foldBottom: 0, folds: 0 }, await invoke('android_insets')); } catch (e) { /* the last known sizes stay */ }
    fit();
  }
  window.phoneInsets = () => { if (P.on) syncInsets(); };
  // iOS: the room the clock, the camera and the Home bar take, from the web view's safe area (the
  // page is laid out under them, viewport-fit=cover in droid.js). iOS gives them in points whatever
  // the page's scale. They're read off one hidden box that stays in the page, so a change that comes
  // without the screen changing size (the app's first moments, a call's green bar) is seen too.
  // The web view's own word can be a step behind iOS (nothing yet in the app's first moments, the
  // upright edges for a while after the phone has turned), so the frame says what iOS itself has:
  // when asked as the layout starts, and by itself on every change (window.iosSafe). Its answer is
  // what counts once there is one; the page's own reading is for a frame that doesn't answer.
  let safeBox = null, safeTold = null;
  function iosInsets() {
    if (safeTold) return { top: pt(safeTold.top), right: pt(safeTold.right), bottom: pt(safeTold.bottom), left: pt(safeTold.left) };
    if (!safeBox) safeBox = safeWatch();
    const cs = getComputedStyle(safeBox), n = (v) => pt(parseFloat(v) || 0);
    return { top: n(cs.paddingTop), right: n(cs.paddingRight), bottom: n(cs.paddingBottom), left: n(cs.paddingLeft) };
  }
  const SIDES = ['top', 'right', 'bottom', 'left'];
  function iosSafe(e) {
    if (!e || !SIDES.every((k) => Number.isFinite(e[k]))) return;
    const same = !!safeTold && SIDES.every((k) => safeTold[k] === e[k]);
    safeTold = { top: e.top, right: e.right, bottom: e.bottom, left: e.left };
    if (!same && P.on) fit();
    if (!same && window.tvInsets) window.tvInsets();
  }
  if (IOS) window.iosSafe = iosSafe;
  // An answer can come after what iOS said by itself meanwhile, and be older than it: as Big Picture
  // closes the clock comes back, and Home's top stayed under it.
  function safeAsk() {
    const told = safeTold;
    frameCall('edges').then((e) => { if (safeTold === told) iosSafe(e); });
  }
  function safeWatch() {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(box);
    // The box is as big as the edges are wide: it changes size when they do. Its first report isn't
    // told apart from a change (a box that starts with no size gives none), so each one is checked
    // against the edges the layout was last fitted to.
    const moved = () => { const now = iosInsets(); return SIDES.some((k) => Math.abs(now[k] - edges[k]) > 0.01); };
    if (window.ResizeObserver) new ResizeObserver(() => { if (P.on && safeBox && moved()) fit(); }).observe(box, { box: 'border-box' });
    return box;
  }
  // The big-screen Big Picture keeps clear of them too (tv.js readCut).
  if (IOS) window.iosEdges = iosInsets;
  // The announcement bar's button, for a game the launcher has (announce.js), and a tap on a handheld's
  // second screen (second.js): a sheet open over the page goes first.
  window.phoneGame = (id) => { if (!P.on) return; if (P.sheet) closeSheet(); openGame(id); };
  // The game whose page is open, here or in the phone's own Big Picture, for a handheld's second
  // screen (second.js).
  window.phoneTop = () => (!P.on ? '' : bp ? bp.game || '' : P.stack.length ? P.stack[P.stack.length - 1] : '');
  // A Fold opened or closed, or a window resized: the device is asked again what it is (a phone or a
  // tablet picks which Big Picture mode it gets, app.js droidPhone), and the layout follows.
  addEventListener('resize', () => {
    if (!P.on) return;
    fit();
    // An iPhone's edges were read in fit. Its tab bar is another height once the phone has turned.
    if (IOS) return barAsk();
    syncInsets();
    devAsk();
  });
  function devAsk() {
    if (S.os === 'android') invoke('android_device').then((d) => { if (d) devNow(d); }).catch(() => {});
  }
  // What the device is decides which Big Picture mode a controller gets (app.js droidPhone, tv.js
  // phoneBp). While the phone's own Big Picture is up it stays what it was, so the controller keeps
  // going to the mode on screen; the new answer counts once that mode closes (bpLeave).
  let devLater = null;
  function devNow(d) {
    if (bp) { devLater = d; return; }
    S.droidDev = d;
  }
  // The phone's Big Picture closed (back to the phone layout, or over to the big-screen one).
  function bpDone() {
    bp = null;
    frameSync();
    if (devLater) S.droidDev = devLater;
    devLater = null;
  }
  function applyLook() {
    const theme = pref.theme();
    root.classList.toggle('ph-lite', lite());
    root.classList.toggle('ph-still', still());
    root.classList.toggle('ph-hc', pref.contrast());
    root.classList.toggle('ph-bold', pref.bold());
    root.classList.toggle('ph-solid', pref.solid());
    // Covers Only: the covers without their names under them (Settings, as on the desktop).
    root.classList.toggle('ph-bare', !!ui().hide_names);
    // Animated avatar rings stop or start moving with Optimization Mode and Reduce Motion.
    if (window.pfRingsRefresh) window.pfRingsRefresh();
    if (root.dataset.theme === theme) return;
    root.dataset.theme = theme;
    if (S.os === 'android') invoke('android_edges', { phone: true, light: theme === 'light' }).catch(() => {});
    if (IOS) iosLook(theme);
    if (P.booted && P.rail) drawNav();
  }

  // ---------- starting up ----------
  // The logo over a wall of covers sliding up and down, while the list comes in. Each column starts
  // part way through its loop, so the wall is already moving on the first frame. Shown once, when the app opens.
  function boot() {
    const b = el.boot;
    b.hidden = false;
    b.innerHTML = `<div class="ph-wall"></div><div class="veil"></div><div class="glow"></div><div class="mid">${mark(112)}<p class="ph-disp w">RecompLauncher</p></div><div class="ph-bootbar"><i></i></div><p class="ph-bootsay">${esc(t('Loading…'))}</p>`;
    let t0 = performance.now();
    // iPhone: the app holds the launch screen's mark over the page until this screen is really
    // drawn (two frames on), and the logo's moment is counted from then: a page that was slow to
    // its first frame would otherwise be gone before it was seen.
    let drawn = !IOS;
    if (IOS) requestAnimationFrame(() => requestAnimationFrame(() => { drawn = true; t0 = performance.now(); frameCall('ready'); }));
    // The covers of the last start, kept on the phone: they come from the web engine's cache, so the
    // wall is there from the first frame instead of after the list and its pictures have come in.
    let last = [];
    try { last = JSON.parse(localStorage.getItem('ph-wall') || '[]'); } catch (e) { last = []; }
    const wall = (urls) => {
      if (urls.length < 6 || $('.c', b)) return;
      let cols = '';
      for (let c = 0; c < 7; c++) {
        const set = [];
        for (let i = 0; i < 5; i++) set.push(urls[(c * 3 + i * 4) % urls.length]);
        const pics = set.concat(set).map((u) => `<img src="${esc(u)}" alt="" draggable="false" decoding="async">`).join('');
        cols += `<div class="c" style="animation-duration:${11 + (c % 3) * 2.5}s;animation-delay:-${(c * 2.7).toFixed(1)}s">${pics}</div>`;
      }
      const w = $('.ph-wall', b);
      w.innerHTML = cols;
      // Shown once its first covers have decoded (or after a moment at most), so it never fades in
      // as empty boxes and is already moving when it does.
      const first = [...w.querySelectorAll('img')].slice(0, 12).map((i) => (i.decode ? i.decode().catch(() => {}) : Promise.resolve()));
      Promise.race([Promise.all(first), wait(350)]).then(() => requestAnimationFrame(() => w.classList.add('on')));
    };
    const fresh = () => pool().filter((a) => a.cover).sort(byDl).slice(0, 20).map((a) => coverUrl(a, 60));
    if (Array.isArray(last) && !lite()) wall(last.filter((u) => typeof u === 'string'));
    // Gone once the games are in and the logo has had its moment; never kept waiting long offline.
    const check = () => {
      const now = fresh();
      if (now.length >= 6) { if (!lite()) wall(now); try { localStorage.setItem('ph-wall', JSON.stringify(now)); } catch (e) { /* kept next time */ } }
      const age = drawn ? performance.now() - t0 : 0, ready = !!S.cat && (pool().length > 0 || !!S.listGate || S.offline);
      // Back from a game (iPhone): the launcher was only just here, so the logo has no moment to have.
      if ((ready && age > (IOS && window.iosGames.from.id ? 400 : 1900)) || age > 7000) return endBoot();
      setTimeout(check, 150);
    };
    check();
  }
  // The wall goes once Home is drawn with the games and the pictures on its first screen are in (or
  // after a moment at most), so Home is there whole as the wall fades, not filling in a section at a time.
  function endBoot() {
    if (P.booted) return;
    P.booted = true;
    const b = el.boot;
    fresh(P.tab);
    const v = viewEl(P.tab), pics = v ? firstScreen(v) : [];
    Promise.race([Promise.all(pics.map(pictureIn)), wait(1200)]).then(() => requestAnimationFrame(() => {
      // The first time on this phone (or Run first-time setup again): a few steps before Home.
      // (ftsDue: an iPhone's own tab bar stays away for the moment before the steps open.)
      if (!S.settings.setup_done && !bp) { P.ftsDue = true; setTimeout(() => { P.ftsDue = false; ftsOpen(); frameSync(); }, 450); }
      // On an iPhone the first page settles into place as the wall lifts off it, the way iOS opens its
      // own apps. Still whole, and one picture that only grows: nothing in it is drawn again.
      if (IOS && v && v.animate && !still()) v.animate([{ transform: 'scale(.955)' }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.22,1,.36,1)' });
      // While the wall fades, nothing is drawn again: what came in meanwhile (the trending list, the
      // saves, the achievements) redrew Home under the fade, and on a phone that was the stutter
      // as the wall gave way. It's drawn once, after.
      P.fading = true;
      b.classList.add('out');
      frameSync();
      setTimeout(() => {
        b.hidden = true;
        b.innerHTML = '';
        P.fading = false;
        if (P.held) { P.held = false; refresh(); }
        drawLater();
      }, 700);
    }));
  }
  // The pictures a page shows on the screen right now.
  function firstScreen(v) {
    const h = window.innerHeight, w = window.innerWidth;
    return [...v.querySelectorAll('img')].filter((i) => { const r = i.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < h && r.right > 0 && r.left < w; });
  }
  // Settles once a picture has loaded and decoded, or couldn't be fetched.
  function pictureIn(i) {
    i.loading = 'eager';
    const decoded = () => (i.decode ? i.decode().catch(() => {}) : Promise.resolve());
    if (i.complete) return decoded();
    return new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }).then(decoded);
  }

  // ---------- taps ----------
  async function save(key, value) {
    await saveUi({ [key]: value }, true);
  }
  async function act(b) {
    const id = b.dataset.id;
    switch (b.dataset.act) {
      case 'back': return backGame();
      case 'subback': return closeSub();
      case 'pv-report': return reportPlayerSheet(id);
      case 'pv-why': try { await invoke('prof_report', { name: id, why: b.dataset.k, note: '' }); toast(t('Thanks. Your report is in.')); } catch (e) { toast(String((e && e.message) || e), true); } return;
      case 'pv-again': window.achTV.again(id); return refresh();
      case 'search': return openSearch();
      case 'search-close': return closeSearch();
      case 'search-cons': closeSearch(); return openSub({ t: 'cons', pc: false });
      case 'install': buzz(); await startInstall(id); return refresh();
      // The version that was sent last, again: AltStore or SideStore may not have finished it.
      case 'ios-again': buzz(); await startInstall(id, undefined, b.dataset.tag || undefined); return refresh();
      case 'ios-store':
        buzz();
        closeSheet();
        await save('ios_get', b.dataset.store);
        // Picked in first-time setup: on to its next step.
        if (P.fts != null) return ftsStep(1);
        if (id) await startInstall(id, undefined, b.dataset.tag || undefined);
        return refresh();
      case 'ios-with': return iosWithSheet();
      case 'ios-get': buzz(); await save('ios_get', b.dataset.k || null); return bp ? bpDraw() : drawSettings();
      case 'ios-setup': buzz(); return window.iosGames.setUp();
      case 'ios-set': buzz(); return window.iosGames.act(b.dataset.k);
      case 'ios-told': buzz(); return window.iosGames.told(b.dataset.k, id);
      case 'ios-files': buzz(); return addFiles(id);
      case 'ios-show': return window.iosGames.showFiles(id);
      case 'ios-uninstall': buzz(); return iosUninstall(id, b.dataset.keep === '1');
      case 'share': return shareGame(id);
      case 'update': buzz(); await updateGame(id); return refresh();
      case 'update-all': buzz(); for (const a of updatesList()) await updateGame(a.id); return refresh();
      case 'play': buzz('ok'); if (IOS) return iosPlay(id, iosHomeSheet); return playGame(id);
      case 'cancel': await cancelDownload(id); return soon();
      case 'resume': resumeDl(id); return refresh();
      case 'uninstall': {
        if (inside(id)) return iosUninstallSheet(id);
        const name = (appOf(id) || {}).name || '';
        try { await invoke('uninstall', { id, deleteFiles: false }); } catch (err) { return fail(err); }
        try { await refreshState(); } catch (err) { /* the next look */ }
        // iOS: only the Library entry went. The app is the player's to delete, where iOS lets them.
        if (IOS && !S.library[id]) toast(tf('{name} is out of your Library. Its app stays on your Home Screen until you delete it there.', { name }));
        return refresh();
      }
      case 'save': buzz(); if (isSaved(id)) await removeFromLibrary(id); else await addToLibrary(id); return refresh();
      case 'project': { const a = appOf(id); return a && a.repo ? invoke('open_url', { url: repoHome(a.repo) }).catch(fail) : null; }
      case 'sort': return sortSheet();
      case 'rows': return rowsSheet(b.dataset.kind || 'home');
      case 'row-move': {
        const kind = b.dataset.kind, k = b.dataset.k, to = Number(b.dataset.to), ids = rowOrder(kind).filter((x) => x !== k);
        if (!(to >= 0 && to <= ids.length)) return;
        ids.splice(to, 0, k);
        buzz('tick');
        return saveRows(kind, ids, myRows(kind).hide, `rm:${k}:${b.dataset.key.split(':').pop()}`);
      }
      case 'row-reset': buzz(); return saveRows(b.dataset.kind, [], [], '');
      case 'sort-pick': await save('phone_sort', b.dataset.k); P.allN = ALL_STEP; return drawView('catalog');
      case 'libview': { const v = b.dataset.v; if (!v || v === pref.libview()) return; buzz(); await save('phone_libview', v === 'grid' ? null : v); return drawView('library'); }
      case 'signin': return window.signIn && window.signIn(false);
      case 'signup': return window.signIn && window.signIn(true);
      case 'signout': if (typeof signOut === 'function') await signOut(); return refresh();
      case 'account-site': return invoke('open_url', { url: SITE + '/account' }).catch(fail);
      // Your Profile on the account page (player-card.js does the asking and the saying).
      case 'pf-name-save': {
        const f = root.querySelector('#ph-uname');
        b.disabled = true;
        const no = await window.pfRename(((f || {}).value || '').trim());
        b.disabled = false;
        if (no) return toast(no, true);
        return buzz('ok');
      }
      case 'pf-pic': case 'pf-pic-off': return window.pfAct(b.dataset.act, b);
      case 'dev-save': {
        const v = ((root.querySelector('#ph-devname') || {}).value || '').trim();
        await saveUi({ device_name: v }, true);
        buzz('ok');
        return toast(v ? t('Saved. New saves from this phone carry that name.') : t('Back to the phone\'s own name.'));
      }
      case 'discord': return invoke('open_url', { url: discordUrl() }).catch(fail);
      case 'site': return invoke('open_url', { url: SITE }).catch(fail);
      case 'support': return invoke('open_url', { url: SUPPORT }).catch(fail);
      case 'copy-logs': {
        let log = '';
        try { log = await invoke('android_log'); } catch (e) { return fail(e); }
        if (!log) return toast(t('Nothing logged yet.'));
        const head = `RecompLauncher ${S.version || ''} · ${engine()}\n\n`;
        // iOS copies or shares only on a tap of its own, and the one that asked is spent once the
        // log is read: a sheet with the two buttons takes the next.
        if (IOS) return logSheet(head + log);
        try { await navigator.clipboard.writeText(head + log); buzz('ok'); toast(t('Copied.')); } catch (e) { toast(t('Couldn\'t copy.'), true); }
        return;
      }
      case 'log-copy':
        try { await navigator.clipboard.writeText(P.log || ''); buzz('ok'); toast(t('Copied.')); } catch (e) { toast(t('Couldn\'t copy.'), true); }
        return;
      case 'log-share': return iosShare({ title: t('RecompLauncher Log'), text: P.log || '' });
      case 'lang': return langSheet();
      case 'bpsize-roll': { const k = SIZE_KEYS[(SIZE_KEYS.indexOf(pref.bpSize()) + 1) % SIZE_KEYS.length]; buzz(); await save('phone_bp_size', k); fit(); return bp ? bpDraw() : null; }
      case 'bpstyle-roll': return bpStyleSwap();
      case 'padmode-roll': { const k = PAD_MODES[(PAD_MODES.indexOf(pref.padMode()) + 1) % PAD_MODES.length]; buzz(); P.padChoice = ''; await save('pad_tv', k === 'ask' ? null : k === 'bp'); return bp ? bpDraw() : null; }
      // The controller prompt's answers, kept for next time when the player asks.
      case 'pad-bp': case 'pad-phone': {
        const k = b.dataset.act === 'pad-bp' ? 'bp' : 'phone';
        P.padChoice = k;
        P.asking = false;
        if (P.padKeep) await save('pad_tv', k === 'bp');
        if (k === 'bp') return toTV();
        return padNav('start');
      }
      case 'learn-away': buzz(); return LEARN.seen().then(() => drawView('home'));
      case 'lesson': buzz(); return lessonSheet(b.dataset.k);
      case 'tip-got': buzz(); return LEARN.got(b.dataset.k).then(refresh);
      case 'tips-off': buzz(); return LEARN.setTips(false).then(() => { refresh(); toast(t('Tips are off. Settings > Help and Privacy turns them on again.')); });
      case 'fts-next': buzz(); return ftsStep(1);
      case 'fts-back': buzz(); return ftsStep(-1);
      case 'fts-done': return ftsDone();
      case 'self-upd': return selfUpd();
      case 'find-recomps': return findRecomps();
      case 'copy-look': CP.asked = true; return cpLoad(true);
      case 'byo-all': P.byoAll = true; buzz(); if (P.sheet && $('.ph-byo', el.sheet)) paint(el.sheet, '<div class="ph-grab"></div>' + byoHTML()); return;
      case 'byo-add': return byoAdd(b);
      case 'my-revs': return myRevsSheet();
      case 'report': return reportSheet(id);
      case 'rep-k': case 'rep-g':
        if (!P.rep) return;
        if (b.dataset.act === 'rep-k') P.rep.kind = b.dataset.k; else P.rep.game = b.dataset.g;
        b.parentNode.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        return buzz();
      case 'rep-send': return reportSend();
      case 'reset-set': return resetAsk(false);
      case 'reset-setup': return resetAsk(true);
      case 'reset-go': return resetGo(b.dataset.k === 'setup');
      case 'perm-ask': buzz(); return invoke('android_install_allowed', { ask: true }).catch(fail);
      case 'rel-t': { const box = b.closest('.ph-relx'); if (box) { box.classList.toggle('open'); b.setAttribute('aria-expanded', String(box.classList.contains('open'))); } return buzz(); }
      case 'rel-channel': buzz(); await setStableOnly(id, !!b.dataset.on); return relsSheet(id);
      case 'rel-pick': return relPick(id, b.dataset.tag);
      case 'down-go': return downGo(id, b.dataset.tag);
      case 'url': return invoke('open_url', { url: b.dataset.url }).catch(fail);
      case 'ach-all': return achAllSheet(id);
      case 'notes': return notesSheet(id);
      case 'vers': return versSheet(id);
      case 'rels': return relsSheet(id);
      case 'rev-say': buzz(); return window.askRun && window.askRun(id, (S.library[id] || {}).played_secs || 0, true);
      case 'rev-all': return revAllSheet(id);
      case 'rev-v': { const y = el.sheet.scrollTop; revAllSheet(id, b.dataset.v); el.sheet.scrollTop = y; return; }
      case 'rv-v': buzz(); return rvPickIt(b.dataset.v);
      case 'rv-send': return rvSend();
      case 'rv-del': return rvDelete(b);
      case 'rv-cancel': P.rv = null; return closeSheet();
      case 'refresh-cat': {
        buzz();
        // Once a minute at most: the list is the same a moment later.
        if (Date.now() - (S.refreshedAt || 0) < 60e3) return toast(t('The Catalog is up to date.'));
        S.refreshedAt = Date.now();
        toast(t('Getting the newest list…'));
        await loadCatalog(true);
        if (pcOn()) pcLoad(true);
        if (typeof androidSync === 'function') await androidSync();
        S.rels = {};
        toast(offNow() ? t('Can\'t reach recomplauncher.com right now. Try again in a bit.') : t('The Catalog is up to date.'));
        return refresh();
      }
      case 'check-upd': {
        buzz();
        b.disabled = true;
        const fresh = Date.now() - (S.updCheckedAt || 0) >= 60e3;
        if (fresh) S.updCheckedAt = Date.now();
        if (fresh) { await loadCatalog(true); if (typeof androidSync === 'function') await androidSync(); }
        const ok = await checkUpdates(fresh);
        b.disabled = false;
        // iOS: a check that couldn't be made doesn't end on "up to date". One that asked afresh
        // has said why already.
        if (IOS && ok === false) { if (!fresh) toast(t('Couldn\'t check for updates right now.'), true); return refresh(); }
        const n = updatesList().length;
        toast(n ? tn(n, '1 update ready', '{n} updates ready') : ok === true && offNow() ? t('Can\'t reach recomplauncher.com right now. Try again in a bit.') : t('Everything is up to date.'));
        return refresh();
      }
      case 'tv': return toTV();
      case 'files': buzz(); try { await invoke('android_ask_files_access'); } catch (err) { fail(err); } return filesCheck();
      case 'copies': return copiesSheet(id);
      case 'cloud-view': return cloudSheet(id);
      case 'restore': return restoreAsk(b);
      case 'restore-go':
        buzz('ok');
        closeSheet();
        await restoreSave(id, b.dataset.name || null, b.dataset.v || null);
        S.savesAll = null;
        return refresh();
      case 'backup':
        buzz();
        b.disabled = true;
        try { const c = await invoke('saves_backup', { id }); toast(c ? t('Backed up.') : t('Nothing changed since the last copy.')); } catch (err) { fail(err); }
        S.savesAll = null;
        return refresh();
    }
  }
  // A switch flips at once under the finger; what it changes follows.
  async function flip(b) {
    const key = b.dataset.sw, on = b.getAttribute('aria-checked') !== 'true';
    if (key.startsWith('row:')) {
      const [, kind, k] = key.split(':'), { order, hide } = myRows(kind);
      buzz();
      return saveRows(kind, order, on ? hide.filter((x) => x !== k) : [...hide, k], `rp:${k}`);
    }
    if (key.startsWith('tab:')) {
      const k = key.slice(4), tabs = pref.tabs();
      if (!on && tabs.length <= 3) return toast(t('Keep at least 3 tabs.'));
      if (on && tabs.length >= 5) return toast(t('5 tabs is the most that fits.'));
      b.setAttribute('aria-checked', String(on));
      buzz();
      await save('phone_tabs', on ? [...tabs, k] : tabs.filter((x) => x !== k));
      const y = viewEl('settings').scrollTop;
      buildPager();
      drawNav();
      viewEl('settings').scrollTop = y;
      return drawSettings();
    }
    b.setAttribute('aria-checked', String(on));
    buzz(on ? 'on' : 'off');
    if (key === 'labels') { await save('phone_labels', on); return drawNav(); }
    if (key === 'haptics') return save('phone_haptics', on);
    if (key === 'sounds') return saveSettings({ sounds: on }, true);
    if (key === 'tips') return LEARN.setTips(on);
    // A handheld's second screen (second.js): on unless turned off.
    if (key === 'second') return saveUi({ second_screen: on ? '' : 'off' }, true);
    if (key === 'padtv') return save('pad_tv', on);
    if (key === 'padkeep') { P.padKeep = on; b.setAttribute('aria-checked', String(on)); return; }
    if (key === 'padstick') return saveSettings({ pad_stick: on }, true);
    if (key === 'bpstart') return saveSettings({ start_in_tv: on }, true);
    if (key === 'lite' || key === 'still' || key === 'contrast') {
      await save({ lite: 'phone_lite', still: 'phone_still', contrast: 'phone_contrast' }[key], on);
      applyLook();
      if (bp) bpDraw();
      return drawSettings();
    }
    if (key === 'bold' || key === 'solid') { await save(key === 'bold' ? 'phone_bold' : 'phone_solid', on); applyLook(); if (bp) bpDraw(); return; }
    // The desktop's own settings, so a PC and this phone agree on them.
    if (key === 'bare') { await saveUi({ hide_names: on }, true); applyLook(); return; }
    if (key === 'cvl' || key === 'gnames' || key === 'gmedia') { await saveUi({ [{ cvl: 'cover_labels', gnames: 'game_names', gmedia: 'game_media' }[key]]: on }, true); return refresh(); }
    if (key === 'usage' || key === 'stats') return saveSettings({ [key === 'usage' ? 'share_usage' : 'share_stats']: on, data_asked: true }, true);
    if (key === 'hideai') { await saveSettings({ hide_ai: on }, true); return refresh(); }
    if (key === 'pcdisc') {
      await saveUi({ pc_discovery: on }, true);
      if (on) pcLoad(); else P.pcCat = false;
      pcMix();
      for (const k of pref.tabs()) stale.add(k);
      return refresh();
    }
    if (key === 'revask') return window.setReviewAsk && window.setReviewAsk(on);
    if (key === 'revnever') return window.setReviewAsk && window.setReviewAsk(!on);
    if (key === 'cloudall') { await setCloudAll(on); return refresh(); }
  }
  async function pick(b) {
    const box = b.parentNode, key = box.dataset.sg, i = Number(b.dataset.sgi);
    box.style.setProperty('--i', i);
    box.querySelectorAll('button').forEach((x, n) => x.classList.toggle('on', n === i));
    buzz();
    if (key === 'lib') {
      const lp = $('#ph-lp', root);
      P.libi = i;
      lp.classList.add('anim');
      lp.style.transform = `translateX(${-i * 100 * sx()}%)`;
      return;
    }
    if (key === 'padmode') { P.padChoice = ''; return save('pad_tv', i === 0 ? null : i === 1); }
    // Shown at once, saved after: the setting is the window's as soon as it's set, and waiting for
    // the save first left the old layout up for a few seconds, under taps meant for the new one.
    if (key === 'theme') {
      const saving = saveUi({ theme: THEMES[i] === 'light' ? 'light' : 'dark', oled: THEMES[i] === 'oled' }, true);
      paintTheme();
      applyLook();
      return saving;
    }
    if (key === 'catsys') {
      P.pcCat = i === 1;
      P.allN = ALL_STEP;
      if (P.pcCat) pcLoad();
      const v = viewEl('catalog');
      drawView('catalog');
      if (v) { v.scrollTop = 0; wakePics(v); }
      return;
    }
    if (key === 'size') { const saving = save('phone_size', SIZE_KEYS[i]); fit(); return saving; }
    if (key === 'bpsize') { const saving = save('phone_bp_size', SIZE_KEYS[i]); fit(); return saving; }
    if (key === 'bpstyle') { await save('bp_style', i ? 'full' : 'phone'); drawSettings(); }
    if (key === 'iosstore') { await save('ios_get', IOS_STORES[i][0]); drawSettings(); if (P.fts != null) ftsDraw(); }
    if (key === 'rows') { await save('phone_rows', i ? 'wide' : null); return drawView('home'); }
    if (key === 'libview') { await save('phone_libview', [null, 'wide', 'list'][i] || null); return drawView('library'); }
  }

  let dragged = false, pressed = false, hold = 0;
  root.addEventListener('click', (e) => {
    // A swipe or a long press already did its own thing: the tap that ends it does nothing.
    if (dragged || pressed) { dragged = false; pressed = false; e.preventDefault(); return; }
    if (e.target === el.scrim) return closeSheet();
    // A link in a README opens in the browser.
    const link = e.target.closest('.ph-md [data-url]');
    if (link) { e.preventDefault(); return invoke('open_url', { url: link.dataset.url }).catch(fail); }
    const b = e.target.closest('button');
    // (The page Big Picture is leaving takes no more taps: bpSwap.)
    if (!b || !root.contains(b) || b.disabled || b.closest('.ph-bpgone')) return;
    const d = b.dataset;
    // iPhone: the controller prompt closes here and Big Picture opens a moment later (toTV). Its own
    // tab bar stays away from the first of the two, rather than coming back in between.
    if (d.act === 'pad-bp') iosBar.hold = true;
    if (d.close) closeSheet();
    const over = P.rail && el.nav.contains(b) && railClear();
    if (d.bp) return bpAct(b);
    // A row of Big Picture's game menu closes it as it does its thing.
    if (d.bpm && bp) { Object.assign(bp, { menu: '', f: bp.mback || '' }); bpDraw(); }
    if (d.act) return act(b);
    if (d.sw) return flip(b);
    if (d.sgi !== undefined) return pick(b);
    if (d.menu) return bp ? bpMenu(d.menu) : menuSheet(d.menu);
    if (d.readme) return readmeSheet(d.readme);
    if (d.lang) return setLanguage(d.lang).then(() => { buildPager(); drawNav(); });
    if (d.sub) {
      if (P.stack.length) closeGame(true);
      if (d.sub === 'copies') copyWant();
      if (d.sub === 'learn') { LEARN.seen(); stale.add('home'); }
      // (Picked again in the menu down the side while its page is open.)
      if (over && P.subs.length && P.subs[P.subs.length - 1].t === d.sub) return;
      return openSub(d.k ? { t: d.sub, k: d.k } : { t: d.sub });
    }
    if (d.con) { closeSearch(); return openSub({ t: 'con', k: d.con }); }
    if (d.open) return bp ? bpGame(d.open) : openGame(d.open, b);
    if (b === el.mini) { if (P.stack.length) closeGame(true); closeSub(true); return go('downloads'); }
    if (d.tab) {
      if (P.stack.length) closeGame(true);
      // Off the menu: a page over the one it was opened from, so Back goes there.
      if (asPage(d.tab)) return openSub({ t: d.tab });
      closeSub(true);
      if (over && d.tab === P.tab) return;
      // The tab already showing: back to its top, as phone apps do.
      if (d.tab === P.tab) { const v = viewEl(P.tab); if (v) v.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      return go(d.tab);
    }
  });
  root.addEventListener('input', (e) => {
    if (e.target.id === 'ph-q') $('#ph-sores', el.so).innerHTML = searchResults(e.target.value);
    if (e.target.classList.contains('ph-rvta')) rvCheck();
    // Big Picture's Catalog narrows as the player types.
    if (bp && e.target.closest('.ph-bpq')) { bp.q = e.target.value; bp.n = BP_STEP; bpDraw(); }
  });
  if (IOS) {
    // The keyboard lies over the lower half of what the search found, and with no form around the box
    // its Search key does nothing. It's put away the way iOS's own lists do it: by Search (not while a
    // word is still being put together, in Japanese say), and by dragging what was found.
    const kbDown = () => { const q = document.activeElement; if (q && q.id === 'ph-q') q.blur(); };
    root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) kbDown(); });
    root.addEventListener('touchmove', (e) => { if (e.target.closest && e.target.closest('.ph-sores')) kbDown(); }, { passive: true });
    // iOS slides the whole page up to keep the box being typed in above the keyboard, and doesn't
    // always slide it back when the keyboard goes. The page itself never scrolls: back to its top.
    root.addEventListener('focusout', (e) => {
      if (!e.target.matches || !e.target.matches('input,textarea')) return;
      setTimeout(() => { const f = document.activeElement; if (!f || !f.matches('input,textarea')) scrollTo(0, 0); }, 80);
    });
  }
  // A cover shows once it has loaded; one that can't be fetched leaves the game's name. A banner's
  // logo that can't be fetched leaves its written title.
  root.addEventListener('load', (e) => {
    if (e.target.tagName !== 'IMG') return;
    SEEN.add(e.target.getAttribute('src'));
    e.target.classList.add('ld');
  }, true);
  // Pictures a fast swipe is about to reach are asked for ahead of time: lazy loading on its own
  // waits until they're close, and a quick fling outruns it and shows empty boxes. About a screen
  // ahead down the page and along rows that scroll sideways (scrollMargin, where the engine has it).
  const ahead = window.IntersectionObserver ? new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { ahead.unobserve(e.target); e.target.loading = 'eager'; }
  }, { rootMargin: '900px 500px', scrollMargin: '900px 700px' }) : null;
  const imgsIn = (n, f) => { if (n.nodeType !== 1) return; if (n.tagName === 'IMG') f(n); else for (const i of n.getElementsByTagName('img')) f(i); };
  if (ahead) new MutationObserver((ms) => {
    for (const m of ms) {
      for (const n of m.removedNodes) imgsIn(n, (i) => ahead.unobserve(i));
      for (const n of m.addedNodes) imgsIn(n, (i) => { if (i.loading === 'lazy') ahead.observe(i); });
    }
  }).observe(root, { childList: true, subtree: true });
  root.addEventListener('error', (e) => {
    const n = e.target;
    if (n.tagName !== 'IMG') return;
    if (n.hasAttribute('data-logo') && n.nextElementSibling) n.nextElementSibling.hidden = false;
    n.remove();
  }, true);
  // Scrolling: the banner's dots follow it, pictures drift a little slower than the page, and the
  // consoles list lifts the row in the middle. Once a frame at most.
  let frame = 0;
  root.addEventListener('scroll', (e) => {
    const n = e.target;
    if (frame || !n.classList) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (n.classList.contains('ph-hero')) {
        P.slide = Math.round(n.scrollLeft / n.clientWidth);
        n.parentNode.querySelectorAll('.ph-dots i').forEach((d, i) => d.classList.toggle('on', i === P.slide));
        return;
      }
      if (n.id === 'ph-v-catalog') return moreGames(n);
      if (n.closest('.ph-bpgone')) return;
      if (n.classList.contains('ph-bpscroll')) { if (bp) bpScrolled(n); return bpMore(n); }
      if (n === el.sp) { subBar(); moreList(); }
      if (n.id === 'ph-v-home') moreRows(n);
      if (still()) return;
      // Pulled past its top (an iPhone's list stretches there) a page reads as above 0: the pictures
      // stay as they are at the top, instead of shrinking away from their edges.
      if (n.id === 'ph-v-home') {
        const y = Math.max(0, Math.min(n.scrollTop, 500));
        for (const pic of n.querySelectorAll('.ph-hero img.bg')) pic.style.transform = `translateY(${y * 0.35}px) scale(${1 + y / 2400})`;
        return;
      }
      if (n === el.gp) {
        const pic = $('#ph-gphimg', n);
        if (!pic || pic.classList.contains('blur')) return;
        const y = Math.max(0, Math.min(n.scrollTop, 400));
        pic.style.transform = `translateY(${y * 0.4}px) scale(${1 + y / 2000})`;
        return;
      }
      if (n === el.sp) consFlow(true);
    });
  }, true);

  // The next rows of All games, once the page is near its end. A screenful stays ready below.
  function moreGames(n) {
    if (P.allN >= catPool().length || n.scrollTop + n.clientHeight < n.scrollHeight - n.clientHeight * 1.5) return;
    P.allN += ALL_STEP;
    drawView('catalog');
  }

  // Home's next rows, once it's scrolled near its end.
  function moreRows(n) {
    if (P.homeN >= homeGenres().length || n.scrollTop + n.clientHeight < n.scrollHeight - n.clientHeight * 1.2) return;
    P.homeN += HOME_STEP;
    drawView('home');
  }
  // The next rows of a See All list, once its page is near the end.
  function moreList() {
    const s = P.subs[P.subs.length - 1], n = el.sp;
    if (!s || s.t !== 'list' || (s.n || ALL_STEP) >= rowList(s.k).list.length || n.scrollTop + n.clientHeight < n.scrollHeight - n.clientHeight * 1.5) return;
    s.n = (s.n || ALL_STEP) + ALL_STEP;
    const y = n.scrollTop;
    paint(n, subHTML(s));
    n.scrollTop = y;
  }

  // ---------- swipes: between tabs, back from the edge, a sheet pulled down, a long press ----------
  let G = null;
  // A game's big picture starts loading as the finger lands on its cover, so its page opens with it.
  const warmed = new Set();
  function warm(id) {
    const a = appOf(id), u = a && pageArt(a);
    if (!u || warmed.has(u) || SEEN.has(u)) return;
    warmed.add(u);
    const i = new Image();
    i.decoding = 'async';
    i.src = u;
  }
  root.addEventListener('pointerdown', (e) => {
    const o = e.target.closest && e.target.closest('[data-open]');
    if (o) warm(o.dataset.open);
    dragged = false; pressed = false;
    clearTimeout(hold);
    // Big Picture mode: fingers tap and scroll; the controller's highlight steps aside.
    if (bp) { G = null; if (bp.pad) { bp.pad = false; bpDraw(); } return; }
    if (!P.on || e.target.closest('input')) return;
    // The phone layout too: a ring left on a button by a controller or keyboard went once the finger
    // tapped another button, but stayed through swipes and scrolls.
    const f = document.activeElement;
    if (f && f.matches('button') && root.contains(f)) f.blur();
    const t0 = e.target, u = el.ui.getBoundingClientRect();
    G = { x: e.clientX, y: e.clientY, at: performance.now(), ax: null, hs: t0.closest('.ph-hs,.ph-hero'), sheet: t0.closest('.ph-sheet'), grab: !!t0.closest('.ph-grab'), layer: t0.closest('.ph-gp,.ph-sp'), inPager: !!t0.closest('.ph-pager'), inLib: !!t0.closest('.ph-lp') };
    if (G.layer) G.edge = (e.clientX - u.left) / P.z - parseFloat(getComputedStyle(root).getPropertyValue('--pnl')) < 32;
    const c = t0.closest('[data-open]');
    if (c && !G.edge && !t0.closest('.ph-sheet')) hold = setTimeout(() => { pressed = true; buzz(); menuSheet(c.dataset.open); }, 520);
  });
  addEventListener('pointermove', (e) => {
    if (!G) return;
    const dx = (e.clientX - G.x) / P.z, dy = (e.clientY - G.y) / P.z;
    // Along the tabs and panes: positive is back toward the first one, whichever way the page reads.
    const lx = dx * sx();
    if (!G.ax) {
      if (Math.hypot(dx, dy) < 7) return;
      clearTimeout(hold);
      const flat = Math.abs(dx) > Math.abs(dy);
      if (G.edge && flat && dx > 0) { G.ax = 'back'; G.layer.style.transition = 'none'; el.edge.style.transition = 'none'; }
      else if (G.sheet && !flat && dy > 0 && (G.sheet.scrollTop <= 0 || G.grab)) { G.ax = 'sheet'; G.sheet.classList.add('drag'); }
      else if (flat && !G.hs && G.inPager && !P.sheet) {
        const to = P.libi - Math.sign(lx);
        // Inside the Library, a swipe moves between its panes first, then on to the next tab.
        if (G.inLib && to >= 0 && to <= libLast()) { G.ax = 'lib'; $('#ph-lp', root).classList.remove('anim'); }
        else if (P.rail) G.ax = 'none';
        else { G.ax = 'pager'; neighbours().forEach(fresh); el.pager.classList.remove('anim'); el.nav.classList.add('drag'); }
      } else G.ax = 'none';
      dragged = G.ax !== 'none';
    }
    const W = el.ui.offsetWidth, n = pref.tabs().length;
    if (G.ax === 'pager') {
      const i = idx(), atEnd = (i === 0 && lx > 0) || (i === n - 1 && lx < 0), off = atEnd ? lx * 0.28 : lx, pw = el.pager.clientWidth;
      G.off = off;
      el.pager.style.transform = `translateX(${(-i * pw + off) * sx()}px)`;
      placeInd(Math.max(-0.15, Math.min(n - 0.85, i - off / pw)));
    } else if (G.ax === 'lib') {
      const lp = $('#ph-lp', root);
      G.off = lx;
      lp.style.transform = `translateX(${(-P.libi * lp.clientWidth + lx) * sx()}px)`;
    } else if (G.ax === 'back') {
      const d = Math.max(0, dx);
      G.d = d;
      G.layer.style.transform = `translateX(${d * 0.6}px) scale(${1 - Math.min(d / W, 0.5) * 0.2})`;
      G.layer.style.borderRadius = Math.min(34, d / 3) + 'px';
      el.edge.style.opacity = Math.min(1, d / 60);
      el.edge.style.transform = `translateX(${Math.min(0, -40 + d * 0.5)}px) scale(${Math.min(1.15, 0.8 + d / 260)})`;
    } else if (G.ax === 'sheet') {
      G.d = Math.max(0, dy);
      G.sheet.style.transform = `translateY(${G.d}px)`;
    }
  }, { passive: true });
  function endSwipe() {
    clearTimeout(hold);
    if (!G) return;
    const g = G, fast = performance.now() - g.at < 260, n = pref.tabs().length;
    G = null;
    if (g.ax === 'pager') {
      const pw = el.pager.clientWidth, o = g.off || 0;
      let i = idx();
      el.nav.classList.remove('drag');
      if (Math.abs(o) > pw * 0.2 || (fast && Math.abs(o) > 30)) i = Math.max(0, Math.min(n - 1, i - Math.sign(o)));
      if (pref.tabs()[i] !== P.tab) go(pref.tabs()[i]); else setPager(true);
    }
    if (g.ax === 'lib') {
      const lp = $('#ph-lp', root), o = g.off || 0, box = $('[data-sg="lib"]', root);
      if (Math.abs(o) > lp.clientWidth * 0.2 || (fast && Math.abs(o) > 30)) P.libi = Math.max(0, Math.min(libLast(), P.libi - Math.sign(o)));
      lp.classList.add('anim');
      lp.style.transform = `translateX(${-P.libi * 100 * sx()}%)`;
      box.style.setProperty('--i', P.libi);
      box.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === P.libi));
      buzz();
    }
    if (g.ax === 'back') {
      const far = (g.d || 0) > 90 || (fast && g.d > 40);
      el.edge.style.transition = 'opacity 200ms,transform 200ms';
      el.edge.style.opacity = 0;
      el.edge.style.transform = 'translateX(-100%)';
      if (!far) {
        g.layer.style.transition = 'transform 460ms var(--spring),border-radius 200ms';
        g.layer.style.transform = 'none';
        g.layer.style.borderRadius = '0';
        return;
      }
      buzz();
      const deeper = g.layer === el.gp ? P.stack.length > 1 : P.subs.length > 1;
      if (deeper) {
        g.layer.style.transition = 'transform 300ms var(--soft),border-radius 200ms';
        g.layer.style.transform = 'none';
        g.layer.style.borderRadius = '0';
      }
      if (g.layer !== el.gp) return closeSub();
      if (deeper) return backGame();
      closeGame(true);
    }
    if (g.ax === 'sheet') {
      g.sheet.classList.remove('drag');
      if ((g.d || 0) > 80 || (fast && g.d > 30)) closeSheet(); else g.sheet.style.transform = '';
    }
  }
  addEventListener('pointerup', endSwipe);
  addEventListener('pointercancel', endSwipe);

  // Rubber band: a list pulled past its top or end gives a little and springs back, instead of
  // stopping dead. Touch events are only listened to (never held up), so scrolling stays the phone's own.
  const BAND = '.ph-view,.ph-gp,.ph-sp,.ph-so,.ph-bpscroll';
  let R = null;
  root.addEventListener('touchstart', (e) => {
    // An iPhone's lists stretch and spring back by themselves: a second pull on top of iOS's own
    // would move the list twice.
    if (IOS) return;
    const n = e.touches.length === 1 && e.target.closest && e.target.closest(BAND);
    R = n && !still() && !e.target.closest('.ph-sheet,input,textarea') ? { n, y: e.touches[0].clientY, x: e.touches[0].clientX, edge: null, d: 0 } : null;
  }, { passive: true, capture: true });
  root.addEventListener('touchmove', (e) => {
    if (!R || dragged) return;
    const { n } = R, y = e.touches[0].clientY;
    if (R.edge === null) {
      if (Math.abs(e.touches[0].clientX - R.x) > Math.abs(y - R.y) + 4) { R = null; return; }
      const top = n.scrollTop <= 0, end = n.scrollTop + n.clientHeight >= n.scrollHeight - 1;
      if (top && y > R.y + 2) R.edge = 1;
      else if (end && y < R.y - 2) R.edge = -1;
      else { if (!top && !end) R.y = y; return; }
      R.y = y;
    }
    const pull = Math.max(0, (y - R.y) * R.edge) / P.z, h = n.clientHeight || 600;
    // Harder to pull the further it goes, never more than a tenth of the screen.
    R.d = R.edge * (1 - 1 / (pull * 0.5 / h + 1)) * h * 0.22;
    bandTo(n, R.d);
  }, { passive: true, capture: true });
  // Big Picture's pages are see-through over the art: moving the page's box would open a dark strip
  // under its far edge, so what's inside it moves instead (phone.css, --band).
  const inner = (n) => n.classList.contains('ph-bpscroll');
  function bandTo(n, d) {
    if (!inner(n)) { n.style.translate = d ? `0 ${d.toFixed(1)}px` : ''; return; }
    // A class and not a rule that reads the style itself (see tv.js, .tilt).
    n.classList.add('banded');
    n.style.setProperty('--band', d.toFixed(1) + 'px');
  }
  const unband = () => {
    if (!R) return;
    const { n, d } = R;
    R = null;
    if (!d) return;
    if (!inner(n)) {
      n.style.translate = '';
      if (n.animate) n.animate([{ translate: `0 ${d.toFixed(1)}px` }, { translate: '0 0' }], { duration: 520, easing: 'cubic-bezier(.3,1.35,.5,1)' });
      return;
    }
    // Sprung back over half a second, the same curve as the rest.
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / 460), e = 1 - Math.pow(1 - k, 3);
      bandTo(n, d * (1 - e));
      if (k < 1 && n.isConnected) requestAnimationFrame(step);
      else { n.classList.remove('banded'); n.style.removeProperty('--band'); }
    };
    requestAnimationFrame(step);
  };
  root.addEventListener('touchend', unband, { passive: true, capture: true });
  root.addEventListener('touchcancel', unband, { passive: true, capture: true });

  // The page on top, in the order they stack: a game's page over the search (a game opened from its
  // results), the search over a console's page, that over the tabs.
  // Side by side, the game's page isn't over anything: search and pages inside a tab are, over the list.
  const topPage = () => (P.panes > 1 ? (P.search ? el.so : P.subs.length ? el.sp : null) : P.stack.length ? el.gp : P.search ? el.so : P.subs.length ? el.sp : null);
  // Android's Back: the nearest thing closes, then Home, then out of the app (false). A game opened
  // from search goes back to the results, which close on the next press.
  function back() {
    if (P.sheet) { closeSheet(); return true; }
    const top = topPage();
    if (top === el.gp) { backGame(); return true; }
    if (top === el.so) { closeSearch(); return true; }
    if (top === el.sp) { closeSub(); return true; }
    if (P.tab !== 'home') { go('home'); return true; }
    return false;
  }

  // ---------- Big Picture mode ----------
  // Full screen and sideways on a phone, for a controller and for fingers alike (a tablet, a handheld
  // and a TV have the big-screen one, tv.js). The same sections as that one: Home (the focused game's
  // art over a shelf of covers, and rows under it), Library, Catalog, Downloads, Achievements and
  // Settings, a game's full page (reviews, what it is, its README, notes and updates) and its menu.
  // Drawn over the phone layout, which waits underneath as it was.
  const BP_TABS = [['home', N_('Home')], ['library', N_('Library')], ['catalog', N_('Catalog')], ['downloads', N_('Downloads')], ['saves', N_('Saves')], ['ach', N_('Achievements')], ['settings', N_('Settings')]];
  const BP_ICON = { home: 'home', library: 'library', catalog: 'catalog', downloads: 'downloads', saves: 'saves', ach: 'trophy', settings: 'settings' };
  const BP_STEP = 36;
  const GLYPHS = [['', N_('Automatic')], ['xbox', 'Xbox'], ['ps', 'PlayStation'], ['nintendo', 'Nintendo'], ['steam', 'Steam']];
  const bpTabKey = () => BP_TABS[bp.tab][0];
  const bpTabOf = (k) => BP_TABS.findIndex(([x]) => x === k);
  // An iPhone copies no saves yet, so Saves is left out, as in the phone layout. With a store
  // downloading the games, Downloads is the updates alone.
  if (IOS) BP_TABS.splice(bpTabOf('saves'), 1);
  const bpTabName = (key, name) => t(key === 'downloads' && hands() ? 'Updates' : name);
  const dlIds = () => uniq([...Object.keys(S.jobs), ...Object.keys(S.paused || {})]);
  // Home's shelf: the player's own games first, then the week's top 10.
  function bpShelf() {
    const mine = mineList(), have = new Set(mine.map((a) => a.id));
    return mine.concat(ranked().filter((a) => !have.has(a.id))).slice(0, 24);
  }
  function bpPool() {
    let list = sortList(pool());
    if (bp.con) list = list.filter((a) => shownConsoles(a).includes(bp.con));
    const q = (bp.q || '').trim().toLowerCase();
    if (q) list = list.filter((a) => [a.name, a.game, ...shownConsoles(a).map(originName), devName(a)].join(' ').toLowerCase().includes(q));
    return list;
  }
  const bpGrid = () => (bpTabKey() === 'library' ? mineList() : bpPool());
  // The controller's own button pictures (Xbox letters, PlayStation shapes), as in tv.js.
  const glyph = (n) => {
    if (!window.padArt) return '';
    const p = padArt(ui().tv_glyphs || (typeof padKind === 'function' ? padKind() : S.padKind) || 'xbox', n);
    return `<i class="glyph" style="--m:url(${p.url})" role="img" aria-label="${esc(t(p.name))}"></i>`;
  };
  // Big Picture's Home Row and Library View, shared with the full Big Picture mode: Wide shows each
  // game's Grid art.
  const bpDockWide = () => ui().tv_dock === 'wide';
  const BP_VIEWS = ['', 'wide', 'list', 'flow'];
  const bpView = () => (BP_VIEWS.includes(ui().tv_view) ? ui().tv_view || '' : '');
  const BP_VIEW_NAME = { '': N_('Covers'), wide: N_('Wide'), list: N_('List'), flow: N_('Cover Flow') };
  const BP_VIEW_ICON = { '': 'library', wide: 'wide', list: 'list', flow: 'layers' };
  // How wide a cover in the shelf, a row or the grid is asked for: they show about 100 wide, so the
  // phone layout's own size does (the copy it has already fetched), with under half the pixels to
  // decode of the 180 they were asked at.
  const BP_COVER = 130;
  const bpCover = (a, key, sub, wide) => `<button type="button" class="ph-bpc ph-press${wide ? ' wide' : ''}" data-bp="game" data-id="${esc(a.id)}" data-key="${esc(key)}" aria-label="${esc(a.name)}">${wide ? wideBox(a, isBusy(a) ? 'dim' : '', 300) : coverBox(a, isBusy(a) ? 'dim' : '', '', BP_COVER)}${isBusy(a) ? `<span class="ph-ringp">${ring(a.id, 40)}</span>` : ''}${sub == null ? '' : `<span class="ph-gname" dir="auto">${esc(a.name)}</span><span class="ph-gsub">${sub}</span>`}</button>`;
  function bpInfo(a, full) {
    const id = esc(a.id), lib = S.library[a.id];
    const tags = (conMark(a) ? `<span class="ph-tag lt">${consoleHTML(a)}</span>` : '') + (GENRES[a.genre] ? `<span class="ph-tag dark">${esc(t(GENRES[a.genre]))}</span>` : '') + (stateOf(a) === 'update' ? `<span class="ph-tag acc">${esc(t('Update Ready'))}</span>` : '');
    const title = logoOf(a) ? img(media(logoOf(a)), 'logo', 'data-logo') + `<h1 class="ph-disp" dir="auto" hidden>${esc(a.name)}</h1>` : `<h1 class="ph-disp" dir="auto">${esc(a.name)}</h1>`;
    const by = devName(a) ? tf('by {who}', { who: devName(a) }) : '';
    // On its page: what it's based on and who made it, with the play time in its own boxes below.
    const line = full ? [logoOf(a) ? a.name : '', a.game ? tf('Based on {game}', { game: a.game }) : '', by].filter(Boolean).join(' · ')
      : [logoOf(a) ? a.name : '', lib ? mineLine(lib) : by, lib ? '' : sizeOf(a)].filter(Boolean).join(' · ');
    // The player score on Home and on its page, as the desktop shows it (scoreNow).
    const s = scoreNow(a.id);
    const score = s ? `<span class="ph-bpscore ${scoreTone(s.score)}" title="${esc(scoreTip(s))}">${esc([`${s.score}/100`, scoreFrom(s), scoreTrend(s)].filter(Boolean).join(' · '))}</span>` : '';
    return `<div class="ph-bpinfo${full ? ' full' : ''}" data-key="i:${id}"><div class="tags">${tags}</div>${title}${line ? `<p class="line" dir="auto">${esc(line)}</p>` : ''}${score}${full ? playBox(a) : ''}
      <div class="ph-row ph-bpacts"><div class="ph-cta" data-cta="${id}">${ctaHTML(a)}</div>${full ? '' : `<button type="button" class="ph-btn sec ph-press" data-bp="game" data-id="${id}">${esc(t('Details'))}</button>`}</div>
      ${a.soon && full ? `<p class="ph-bpab" dir="auto">${esc(soonNoteText(a))}</p>` : ''}</div>`;
  }
  function bpSide(a) {
    const facts = [[t('Console'), consoleWords(a), consoleHTML(a)], [t('Developer'), devName(a)], [t('Version'), a.version ? String(verText(a.version)) : ''], [t('Size'), sizeOf(a)], [t('Players'), Number(a.players) > 0 ? fmtN(Number(a.players)) : ''], [t('Downloads'), a.downloads ? fmtN(a.downloads) : ''], [t('Latest Release'), a.released ? date(a.released) : ''], [t('Genre'), GENRES[a.genre] ? t(GENRES[a.genre]) : '']].filter(([, v]) => v);
    if (!facts.length) return '';
    return `<div class="ph-bpside" data-key="side:${esc(a.id)}">${facts.map(([k, v, html]) => `<div><span>${esc(k)}</span><b dir="auto">${html || esc(v)}</b></div>`).join('')}${safetyFact(a)}</div>`;
  }
  // Home: the shelf and the focused game, and the rows a press of down away.
  function bpRows() {
    const all = pool();
    // With games on the Home Screen, which can't be seen being played, it's every game (Your Games).
    const played = mineList().filter((a) => S.library[a.id] && (hands() || S.library[a.id].last_played));
    const saved = savedItems().map((x) => x.a).filter((a) => a && forOS(a));
    const rows = [
      ['cont', t(ROW_TITLE.cont), played, (a) => esc(mineLine(S.library[a.id]))],
      ['trend', t('Trending This Week'), ranked(), null],
      ['saved', t('Saved for Later'), saved, null],
      ['upd', t('Recently Updated'), recentlyUpdated(all), (a) => esc(a.version ? verText(a.version) : '')],
      ['new', t('Just Added'), [...all].sort(byNew), null],
      ['pop', t(IOS ? 'Popular' : 'Popular on Android'), [...all].sort(byDl), null],
    ];
    const mine = shownRows('bp');
    return rows.filter((r) => mine.includes(r[0]) && r[2].length).sort((p, q) => mine.indexOf(p[0]) - mine.indexOf(q[0])).map(([k, title, list, sub]) => `<section class="ph-bpsec" data-key="row:${k}"><h3>${esc(title)}</h3><div class="ph-bpline" data-key="line:${k}">${list.slice(0, 14).map((a, i) => bpCover(a, `${k}:${a.id}`, sub ? sub(a) : k === 'trend' ? `#${i + 1}` : listLine(a), bpDockWide())).join('')}</div></section>`).join('');
  }
  function bpHome() {
    const sh = bpShelf();
    if (!sh.length) return `<div class="ph-bpnone" data-key="none">${S.listGate ? gate() : `<span class="ph-spin"></span><span>${esc(S.offline ? t("Can't reach recomplauncher.com right now.") : t('Loading…'))}</span>`}</div>`;
    if (!sh.some((a) => a.id === bp.focus)) bp.focus = sh[0].id;
    const wide = bpDockWide();
    const shelf = sh.map((a) => `<button type="button" class="ph-press${a.id === bp.focus ? ' f' : ''}" data-bp="focus" data-id="${esc(a.id)}" data-key="s:${esc(a.id)}" aria-label="${esc(a.name)}">${wide ? wideBox(a, '', 300) : coverBox(a, '', '', BP_COVER)}</button>`).join('');
    return `<div class="ph-bpscroll home" data-key="home"><section class="ph-bphero" data-key="hero">${bpInfo(appOf(bp.focus))}<div class="ph-bpshelf${wide ? ' wide' : ''}" data-key="shelf">${shelf}</div></section><div class="ph-bprows" data-key="rows">${bpRows()}</div></div>`;
  }
  // Home's shelf moved to another game: the game above the shelf, the shelf's ring and the art
  // change. The rows under them stay as they are, so a run along the shelf never draws the page again.
  function bpHomeTo(id) {
    const hero = el.bpin && $('.ph-bphero', el.bpin), a = appOf(id);
    if (!hero || !a) return bpDraw();
    bp.focus = id;
    shelfTo($('.ph-bpshelf', hero), id);
    $('.ph-bpinfo', hero).outerHTML = bpInfo(a);
    bpBg(a);
    bpLight(false);
  }
  // The shelf's cover in focus grows and the last one shrinks back. On an iPhone they're laid out as
  // they end up at once, and drawn from where they were: only moved and scaled, which the graphics chip
  // does by itself. Their width changing bit by bit (phone.css) laid the shelf out and painted all of
  // it again on every frame.
  function shelfTo(shelf, id) {
    const all = [...shelf.children], glide = IOS && !still() && !!shelf.animate;
    const was = glide ? all.map((b) => b.getBoundingClientRect()) : [];
    if (glide) for (const b of all) for (const x of b.getAnimations()) x.cancel();
    for (const b of all) b.classList.toggle('f', b.dataset.id === id);
    if (!glide) return;
    all.map((b) => b.getBoundingClientRect()).forEach((r, i) => {
      const w = was[i], dx = w.left - r.left;
      if (!r.width || (Math.abs(dx) < 0.5 && Math.abs(w.width - r.width) < 0.5)) return;
      all[i].animate([{ transform: `translateX(${dx}px) scale(${w.width / r.width})` }, { transform: 'none' }], { duration: 460, easing: 'cubic-bezier(.3,1.22,.4,1)' });
    });
  }
  // Library and Catalog: covers in a grid, a few rows at a time. The Catalog narrows by console or
  // by a search.
  function bpGridHTML() {
    const lib = bpTabKey() === 'library';
    const list = bpGrid(), shown = list.slice(0, bp.n);
    let head = '';
    if (lib) {
      const n = Object.keys(S.library).length, flow = flowOn(), v = bpView();
      const view = `<button type="button" class="ph-chip ph-press ph-bpview" data-bp="libview" data-key="lv" aria-label="${esc(t('Library View'))}">${ic(BP_VIEW_ICON[v], 's')}${esc(t(BP_VIEW_NAME[v]))}</button>`;
      head = `<div class="ph-bphead" data-key="lh"><h2>${esc(t('Library'))}</h2><span class="ph-mut">${esc(tn(n, '1 game', '{n} games'))}</span>${list.length ? `<span class="ph-grow"></span>${view}` : ''}</div>`;
      if (flow && list.length) return bpFlowHTML(list, head);
      if (v === 'list' && list.length) return bpListHTML(list, head);
    } else {
      const cons = consoles();
      const chip = (k, name) => `<button type="button" class="ph-chip ph-press${(bp.con || '') === k ? ' on' : ''}" data-bp="con" data-k="${esc(k)}" data-key="con:${esc(k)}">${k ? conDot(k) : ''}${esc(name)}</button>`;
      head = `<div class="ph-bphead" data-key="ch"><h2>${esc(t('Catalog'))}</h2><span class="ph-mut">${esc(tn(list.length, '1 game', '{n} games'))}</span><span class="ph-grow"></span><label class="ph-bpq">${ic('search', 's')}<input type="search" enterkeyhint="search" data-key="q" placeholder="${esc(t('Search games, consoles, developers'))}" value="${esc(bp.q || '')}"></label></div>
        <div class="ph-bpchips2" data-key="cons"><button type="button" class="ph-chip ph-press ph-bpsort" data-bp="sort" data-key="sort" aria-label="${esc(tf('Sort: {how}', { how: sortName() }))}">${ic('sort', 's')}${esc(sortName())}</button><span class="ph-bpbar"></span>${chip('', t('All'))}${cons.map((c) => chip(c.k, c.name)).join('')}</div>`;
    }
    const none = lib ? libNone() : pool().length ? t('Nothing matches that.') : t('Loading…');
    const saved = lib ? savedItems().map((x) => x.a).filter((a) => a && forOS(a) && !a.soon) : [];
    const later = saved.length ? `<div class="ph-bphead" data-key="sv"><h2>${esc(t('Saved for Later'))}</h2></div><div class="ph-bpgrid" data-key="svg">${saved.map((a) => bpCover(a, 'sv:' + a.id, listLine(a))).join('')}</div>` : '';
    const wide = lib && bpView() === 'wide';
    return `<div class="ph-bpscroll" data-key="grid:${bp.tab}">${head}${shown.length ? `<div class="ph-bpgrid${wide ? ' wide' : ''}" data-key="gg">${shown.map((a) => bpCover(a, 'g:' + a.id, lib ? libLine(a) : listLine(a), wide)).join('')}</div>${shown.length < list.length ? '<div class="ph-gridmore" data-key="more"><span class="ph-spin"></span></div>' : ''}` : `<div class="ph-bpnone">${esc(none)}</div>`}${later}</div>`;
  }
  // Library as a List (Library View, shared with the full Big Picture mode): a row per game with its
  // Grid picture, and beside the rows the game in focus: its art and logo, when it was played, what
  // it's based on, its version, time played and size. Moving down the rows changes it.
  function bpListAt(list) { const i = list.findIndex((a) => a.id === bp.lv); return i < 0 ? 0 : i; }
  function bpListPanel(a) {
    const lib = S.library[a.id] || {};
    const four = fourBox(a, 560, 'hero');
    const art = four || (a.hero ? img(heroUrl(a, 560), 'bg') : a.cover ? img(coverUrl(a, 200), 'bg blur') : '');
    const title = logoOf(a) ? img(media(logoOf(a)), 'logo', 'data-logo') + `<b class="nm" dir="auto" hidden>${esc(a.name)}</b>` : `<b class="nm" dir="auto">${esc(a.name)}</b>`;
    const when = lib.last_played ? tf('Played {when}', { when: ago(lib.last_played) }) : '';
    const based = [a.game && a.game !== a.name ? esc(tf('Based on {game}', { game: a.game })) : '', consoleHTML(a)].filter(Boolean).join(' · ');
    const facts = [[t('Version'), a.version ? String(verText(a.version)) : lib.version ? String(verText(lib.version)) : ''], [t('Played'), lib.played_secs ? playedFor(lib) : ''], [t('Size'), sizeOf(a)]].filter(([, v]) => v);
    return `<div class="art">${art}<span class="ph-shade"></span><div class="tt">${title}</div></div>
      <div class="in">${when ? `<span class="eye">${esc(when)}</span>` : ''}${based ? `<p dir="auto">${based}</p>` : ''}
      ${facts.length ? `<div class="facts">${facts.map(([k, v]) => `<div><span>${esc(k)}</span><b dir="auto">${esc(v)}</b></div>`).join('')}</div>` : ''}</div>`;
  }
  function bpListHTML(list, head) {
    const shown = list.slice(0, bp.n), at = bpListAt(list);
    bp.lv = list[at].id;
    const row = (a) => `<button type="button" class="ph-bplr ph-press" data-bp="game" data-id="${esc(a.id)}" data-lv="${esc(a.id)}" data-key="l:${esc(a.id)}" aria-label="${esc(a.name)}">${wideBox(a, isBusy(a) ? 'dim' : '', 200)}<span class="ph-col ph-grow"><span class="ph-gname" dir="auto">${esc(a.name)}</span><span class="ph-gsub">${libLine(a)}</span></span>${isBusy(a) ? `<span class="ph-ringp">${ring(a.id, 30)}</span>` : ''}</button>`;
    return `<div class="ph-bpscroll ph-bplistv" data-key="list:${bp.tab}">${head}<div class="ph-bplv"><div class="rows" data-key="lvr">${shown.map(row).join('')}${shown.length < list.length ? '<div class="ph-gridmore" data-key="more"><span class="ph-spin"></span></div>' : ''}</div><aside class="ph-bplvp" data-key="lvp">${bpListPanel(list[at])}</aside></div></div>`;
  }
  // The row in focus: the panel beside the rows shows its game, and the art behind follows it.
  function bpListTo(id) {
    const a = appOf(id), box = el.bpin && $('.ph-bplvp', el.bpin);
    if (!a || !box || bp.lv === id) return;
    bp.lv = id;
    box.innerHTML = bpListPanel(a);
    bpBg(a);
  }
  // Library as Cover Flow (Library View, shared with the full Big Picture mode): the covers in a row
  // turned toward the one in the middle, its name under it and its art behind. Only transforms move.
  const flowOn = () => ui().tv_view === 'flow';
  function bpFlowAt(list) { const i = list.findIndex((a) => a.id === bp.flow); return i < 0 ? 0 : i; }
  // Where a cover stands, d places from the one in front, for each Cover Flow Layout (Settings,
  // shared with the full Big Picture mode, with its numbers: px for a 346 px case, so here a share of
  // the cover's width, --fw). t is how far d is into its first step (0 to 1), al fades a cover out
  // before the edge, dim darkens it.
  // - Open, the default: the one in front faces you; every cover on the left turns the same way
  //   toward the middle, every cover on the right the other way, at one depth and one even spacing.
  // - Flat: no turn, the covers either side a little smaller and darker, evenly spaced.
  // - Arc: fanned out along a gentle curve, like cards held in a hand.
  const FLOW_LAY = {
    '': (a, sg, t) => ({ x: sg * (t * 314 + Math.max(0, a - 1) * 162), z: -t * 162, ry: -sg * t * 42, al: 1 - (a - 5.5), dim: Math.min(0.35, t * 0.12 + Math.max(0, a - 1) * 0.05) }),
    flat: (a, sg, t) => ({ x: sg * (t * 350 + Math.max(0, a - 1) * 309), s: 1 - 0.2 * t, al: 1 - (a - 3.4), dim: Math.min(0.5, t * 0.3 + Math.max(0, a - 1) * 0.06) }),
    arc: (a, sg) => ({ x: sg * a * 249, y: Math.min(a, 4) ** 2 * 15, z: -a * 43, rz: sg * Math.min(a, 5) * 5, s: 1 - Math.min(a, 4) * 0.07, al: 1 - (a - 3.8), dim: Math.min(0.4, a * 0.1) }),
  };
  const flowLayKey = () => (FLOW_LAY[ui().tv_flow] ? ui().tv_flow || '' : '');
  // How the row moves to the game you go to (Cover Flow Motion): Spring, the default, overshoots a
  // touch and settles; Snap is fast and crisp; Ease is an eased move of about a third of a second.
  const flowMotion = () => ({ snap: 'snap', ease: 'ease' })[ui().tv_motion] || '';
  // The line under the cover in front (Cover Flow Details): each fact after its icon, or (Pill) all
  // of them in one soft strip.
  const flowDet = () => (ui().tv_details === 'pill' ? 'pill' : '');
  const FLOW_NAMES = { lay: { '': N_('Open|layout'), flat: N_('Flat|layout'), arc: N_('Arc|layout') }, mot: { '': N_('Spring|motion'), snap: N_('Snap|motion'), ease: N_('Ease|motion') }, det: { '': N_('Icons|details'), pill: N_('Pill|details') } };
  function flowPose(d) {
    const a = Math.abs(d), sg = Math.sign(d), g = FLOW_LAY[flowLayKey()](a, sg, Math.min(a, 1));
    const u = (v) => `calc(var(--fw) * ${((v || 0) / 346).toFixed(4)})`;
    const s = g.s || 1, al = Math.max(0, Math.min(1, g.al)), dim = Math.max(0, g.dim || 0);
    return `transform:translate3d(${u(g.x)},${u(g.y)},${u(g.z)}) rotateY(${(g.ry || 0).toFixed(2)}deg)${g.rz ? ` rotateZ(${g.rz.toFixed(2)}deg)` : ''}${s !== 1 ? ` scale(${s.toFixed(3)})` : ''};z-index:${Math.round(200 - a * 10)};--al:${al.toFixed(3)};--dim:${dim.toFixed(3)}${al <= 0 ? ';visibility:hidden' : ''}`;
  }
  // The row moves under a frame-by-frame step, so the three motions feel the same as the full
  // Big Picture's. Only transforms change.
  // drawn: where the row stood when its covers were last placed.
  const PF = { pos: 0, target: 0, vel: 0, raf: 0, last: 0, tw: null, drawn: 0 };
  // Further than this from the front a cover is hidden in every layout (FLOW_LAY's al).
  const FLOW_REACH = 7;
  // Only the covers in sight before the step or after it are placed again: the rest of a long
  // Library is hidden and stays so, and placing every cover on every frame made the row stutter.
  function flowPaint() {
    const row = el.bpin && $('.ph-flowrow', el.bpin);
    if (!row) return false;
    const kids = row.children;
    const from = Math.max(0, Math.floor(Math.min(PF.drawn, PF.pos)) - FLOW_REACH);
    const to = Math.min(kids.length - 1, Math.ceil(Math.max(PF.drawn, PF.pos)) + FLOW_REACH);
    for (let i = from; i <= to; i++) kids[i].setAttribute('style', flowPose(i - PF.pos));
    PF.drawn = PF.pos;
    return true;
  }
  function flowStop() { if (PF.raf) cancelAnimationFrame(PF.raf); PF.raf = 0; PF.last = 0; PF.vel = 0; PF.tw = null; }
  function flowTick(now) {
    const dt = PF.last ? Math.min(0.05, (now - PF.last) / 1000) : 1 / 60;
    PF.last = now;
    const diff = PF.target - PF.pos, m = flowMotion();
    if (m === 'ease') {
      // A new move from wherever the row is whenever the target moves, so a quick run never jumps.
      if (!PF.tw || PF.tw.to !== PF.target) PF.tw = { from: PF.pos, to: PF.target, t0: now - dt * 1000, dur: 330 * Math.min(2.4, Math.sqrt(Math.max(1, Math.abs(diff)))) };
      const k = Math.min(1, (now - PF.tw.t0) / PF.tw.dur);
      PF.pos = PF.tw.from + (PF.tw.to - PF.tw.from) * (1 - (1 - k) ** 3);
    } else if (m === 'snap') {
      PF.pos += diff * (1 - Math.exp(-dt * 26));
    } else {
      // A spring a little under its critical damping (0.55 of it), stepped once a frame.
      PF.vel += (diff * 190 - PF.vel * 15.2) * dt;
      PF.pos += PF.vel * dt;
    }
    if ((Math.abs(PF.target - PF.pos) < 0.002 && Math.abs(PF.vel) < 0.02) || !flowPaint()) { PF.pos = PF.target; flowPaint(); PF.raf = 0; PF.last = 0; PF.vel = 0; PF.tw = null; return; }
    PF.raf = requestAnimationFrame(flowTick);
  }
  function flowTo(j) {
    PF.target = j;
    if (still()) { flowStop(); PF.pos = j; flowPaint(); return; }
    if (!PF.raf) PF.raf = requestAnimationFrame(flowTick);
  }
  const FACT_ICON = {
    last: 'M2.5 12a9.5 9.5 0 1 0 19 0a9.5 9.5 0 1 0-19 0zM11.1 7.1h1.8v4.55l3.05 1.8-.9 1.55-3.95-2.3zM11.3 3.6h1.4v2.1h-1.4zM11.3 18.3h1.4v2.1h-1.4zM18.3 11.3h2.1v1.4h-2.1zM3.6 11.3h2.1v1.4H3.6z',
    time: 'M7.2 5.2h9.6c2.5 0 4.3 1.5 4.9 4l1.3 5.9c.5 2.4-1 4.4-3.1 4.4-1.2 0-2.2-.6-2.9-1.6l-1.2-1.8c-.4-.6-1-.9-1.7-.9H9.9c-.7 0-1.3.3-1.7.9L7 17.9c-.7 1-1.7 1.6-2.9 1.6-2.1 0-3.6-2-3.1-4.4l1.3-5.9c.6-2.5 2.4-4 4.9-4zM6.45 7.5h1.5v1.65H9.6v1.5H7.95v1.65h-1.5v-1.65H4.8v-1.5h1.65zM16.05 8.3a.85.85 0 1 0 1.7 0a.85.85 0 1 0-1.7 0zM17.7 9.9a.85.85 0 1 0 1.7 0a.85.85 0 1 0-1.7 0zM16.05 11.5a.85.85 0 1 0 1.7 0a.85.85 0 1 0-1.7 0zM14.4 9.9a.85.85 0 1 0 1.7 0a.85.85 0 1 0-1.7 0zM8.15 13.3a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0zM13.35 13.3a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0z',
    ach: 'M6.5 3h11v1.6h2.6c.5 0 .9.4.9.9v1.3c0 2.6-1.9 4.6-4.4 4.9-.9 1.6-2.4 2.7-4.1 3V17h2.4c.6 0 1 .4 1 1v1.5H18v1.9H6v-1.9h2.1V18c0-.6.4-1 1-1h2.4v-2.3c-1.7-.3-3.2-1.4-4.1-3C4.9 11.4 3 9.4 3 6.8V5.5c0-.5.4-.9.9-.9h2.6zM4.6 6.2v.6c0 1.5.9 2.8 2.2 3.3-.2-.6-.3-1.3-.3-2V6.2zM19.4 6.2v.6c0 1.5-.9 2.8-2.2 3.3.2-.6.3-1.3.3-2V6.2zM12 5.2l.95 1.95 2.15.3-1.55 1.5.37 2.13L12 10.07l-1.92 1.01.37-2.13-1.55-1.5 2.15-.3z',
    size: 'M6.5 2.5h11a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM6.9 9.6a5.1 5.1 0 1 0 10.2 0a5.1 5.1 0 1 0-10.2 0zM10.75 9.6a1.25 1.25 0 1 0 2.5 0a1.25 1.25 0 1 0-2.5 0zM6.3 19a.7.7 0 1 0 1.4 0a.7.7 0 1 0-1.4 0zM16.3 19a.7.7 0 1 0 1.4 0a.7.7 0 1 0-1.4 0zM16.6 18.3l-3.2-5.4 1.05-.6 3.2 5.4z',
  };
  // Solid shapes with their details cut out (a clock, a gamepad, a trophy, a storage card).
  const factIcon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${FACT_ICON[k]}"/></svg>`;
  // When you last played the game, for how long, your achievements in it and the room it takes.
  // Anything not known yet is left out. A game on its way shows how its download is going instead.
  function flowFacts(a) {
    const g = S.library[a.id];
    if (!g || isBusy(a)) return [];
    // A game on an iPhone's Home Screen can't be seen being played: no "Not played yet" to say.
    const out = IOS && !g.inside ? [] : [['last', g.last_played ? agoCap(g.last_played) : t('Not played yet')]];
    if (g.last_played) out.push(['time', playedFor(g)]);
    const ach = window.achTV && window.achTV.count && window.achTV.count(a.id);
    if (ach && ach.total) out.push(['ach', tf('{n} of {total}', { n: fmtN(ach.got), total: fmtN(ach.total) })]);
    if (sizeOf(a)) out.push(['size', sizeOf(a)]);
    return out;
  }
  function flowCap(a) {
    const facts = flowFacts(a).map(([k, v]) => `<span>${factIcon(k)}${esc(v)}</span>`);
    return `<b dir="auto">${esc(a.name)}</b>${facts.length ? `<div class="ph-flowdet${flowDet() ? ' pill' : ''}">${facts.join(flowDet() ? '<i></i>' : '')}</div>` : `<small>${libLine(a)}</small>`}`;
  }
  function bpFlowHTML(list, head) {
    const at = bpFlowAt(list);
    bp.flow = list[at].id;
    flowStop();
    PF.pos = PF.target = PF.drawn = at;
    const box = (a, i) => `<button type="button" class="ph-fc${i === at ? ' f' : ''}" data-bp="flow" data-id="${esc(a.id)}" data-i="${i}" data-key="f:${esc(a.id)}" aria-label="${esc(a.name)}" style="${flowPose(i - at)}">${coverBox(a, isBusy(a) ? 'dim' : '', '', 240)}${isBusy(a) ? `<span class="ph-ringp">${ring(a.id, 40)}</span>` : ''}</button>`;
    return `<div class="ph-bpscroll ph-bpflow" data-key="flow:${bp.tab}">${head}<div class="ph-flow lay-${flowLayKey() || 'open'}" data-key="fl"><div class="ph-flowrow">${list.map(box).join('')}</div></div><div class="ph-flowcap" data-key="cap">${flowCap(list[at])}</div></div>`;
  }
  // To the i-th cover: the row turns to it, its name and art come up.
  function bpFlowGo(i) {
    const list = mineList();
    if (!list.length) return;
    const j = Math.max(0, Math.min(list.length - 1, i));
    if (list[j].id === bp.flow) return buzz('bump');
    bp.flow = list[j].id;
    bp.f = 'f:' + bp.flow;
    const row = el.bpin && $('.ph-flowrow', el.bpin);
    if (row) for (const b of row.children) b.classList.toggle('f', Number(b.dataset.i) === j);
    flowTo(j);
    const cap = el.bpin && $('.ph-flowcap', el.bpin);
    if (cap) cap.innerHTML = flowCap(list[j]);
    buzz('tick');
    bpBg(list[j]);
    bpLight(false);
  }
  // A swipe across Cover Flow turns through the covers, about half a cover's width a step.
  function bpFlowDown(e) {
    const flow = bp && e.target.closest && e.target.closest('.ph-flow');
    if (!flow) return;
    const x0 = e.clientX, at0 = bpFlowAt(mineList()), w = (($('.ph-fc.f', flow) || {}).offsetWidth || 120) * 0.5;
    let moved = false;
    const move = (ev) => {
      const n = Math.round((x0 - ev.clientX) / w);
      if (!n && !moved) return;
      moved = true;
      bp.swiped = performance.now();
      const list = mineList(), j = Math.max(0, Math.min(list.length - 1, at0 + n));
      if (list[j] && list[j].id !== bp.flow) bpFlowGo(j);
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (moved && bp) bp.swiped = performance.now(); };
    addEventListener('pointermove', move, { passive: true });
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }
  // Downloads: what's coming down now, then the updates ready for the player's games.
  function bpDownloads() {
    const dls = dlIds().map(appOf).filter(Boolean), ups = updatesList();
    const up = (a) => lrow(a, { sub: esc([a.version ? tf('Version {v}', { v: verText(a.version) }) : '', sizeOf(a)].filter(Boolean).join(' · ')) + scanOf(a), right: `<button type="button" class="ph-btn pri sm ph-press" data-act="update" data-id="${esc(a.id)}">${esc(t('Update'))}</button>` });
    const coming = hands() ? '' : `<div class="ph-bphead" data-key="dh"><h2>${esc(t('Downloads'))}</h2><span class="ph-mut">${esc(t('Downloads keep going while you browse.'))}</span></div>
      ${dls.length ? dls.map(dlRow).join('') : `<div class="ph-bpempty" data-f data-key="dnone">${ic('downloads')}<span>${esc(t('Nothing is downloading.'))}</span></div>`}`;
    return `<div class="ph-bpscroll" data-key="dl"><div class="ph-bplist">
      ${coming}
      <div class="ph-bphead" data-key="uh"><h2>${esc(t('Updates'))}</h2>${ups.length > 1 && !hands() ? `<button type="button" class="ph-btn sec sm ph-press" data-act="update-all">${esc(t('Update All'))}</button>` : ''}</div>
      ${ups.length ? ups.map(up).join('') : `<button type="button" class="ph-bpempty ph-press" data-act="check-upd" data-key="unone">${ic('check')}<span>${esc(t('Everything is up to date.'))}<small>${esc(t('Check for Game Updates'))}</small></span></button>`}
    </div></div>`;
  }
  // Achievements: the player's profile, Beaten and Mastered games, recent unlocks and the
  // leaderboard for testers; what it is and how to join for everyone else.
  // Saves: the copies kept after each session and cloud saves, as the phone layout's Saves tab has them.
  // A game opens its copies (restore one); the arrow backs it up now.
  function bpSaves() {
    const o = S.savesAll, acc = S.account || {};
    const head = `<div class="ph-bphead" data-key="svh"><h2>${esc(t('Saves'))}</h2><span class="ph-mut">${esc(t('After every session the launcher keeps a copy. Restore an older one any time.'))}</span></div>`;
    if (!o) { savesLoad(); return `<div class="ph-bpscroll" data-key="sv"><div class="ph-bplist">${head}<div class="ph-bpempty" data-f data-key="svload"><span class="ph-spin"></span><span>${esc(t('Loading…'))}</span></div></div></div>`; }
    const known = (o.games || []).map((x) => ({ ...x, a: appOf(x.id) })).filter((x) => x.a && x.known !== false);
    const withSaves = known.filter((x) => x.copies).sort((x, y) => ((y.newest || {}).when || 0) - ((x.newest || {}).when || 0));
    const rest = known.filter((x) => !x.copies);
    const used = acc.used || 0, quota = acc.quota || 150 * 1024 * 1024;
    const access = known.length && P.files === false ? `<button type="button" class="ph-bprow ph-press" data-act="files" data-key="sv-acc">${ic('key', 's')}<span class="ph-col ph-grow"><span>${esc(t('Allow All Files Access'))}</span><small>${esc(t('Android asks first. Allow it once and the launcher can copy your games\' saves.'))}</small></span></button>` : '';
    const cloud = acc.signedIn
      ? `<div class="ph-bprow set"><span class="ph-col ph-grow"><span>${esc(t('Back Up to the Cloud'))}</span><small>${esc(tf('{used} of {quota} used', { used: fmtB(used) || '0 KB', quota: fmtB(quota) }))}</small></span>${sw('cloudall', ui().cloud_all === true)}</div>`
      : `<button type="button" class="ph-bprow ph-press" data-act="signin" data-key="sv-in">${ic('cloud', 's')}<span class="ph-col ph-grow"><span>${esc(t('Cloud Saves'))}</span><small>${esc(t('Sign in to keep your saves in the cloud.'))}</small></span><b class="val">${esc(t('Sign In'))}</b></button>`;
    const busy = (id) => !!(S.running && S.running.has && S.running.has(id));
    const row = (x) => lrow(x.a, {
      sub: `${esc([tf('Last saved {when}', { when: ago((x.newest || {}).when) }), tn(x.copies, '1 copy', '{n} copies'), fmtB(x.size)].filter(Boolean).join(' · '))} ${svBadge(x)}`,
      right: `<button type="button" class="ph-ibtn solid ph-press" data-act="backup" data-id="${esc(x.id)}" data-key="svb:${esc(x.id)}" aria-label="${esc(t('Back Up Now'))}"${busy(x.id) ? ' disabled' : ''}>${ic('up', 's')}</button>`,
    }).replace(`data-open="${esc(x.id)}"`, `data-act="copies" data-id="${esc(x.id)}"`);
    const quiet = (x) => lrow(x.a, { sub: esc(noSavesLine(x)), right: '' });
    const list = withSaves.length ? `<div class="ph-bphead" data-key="svg"><h2>${esc(t('Games'))}</h2><span class="ph-mut">${esc(tn(withSaves.length, '1 game with saves', '{n} games with saves'))}</span></div>${withSaves.map(row).join('')}` : '';
    const later = rest.length ? `<div class="ph-bphead" data-key="svq"><h2>${esc(t('No saves yet'))}</h2></div>${rest.map(quiet).join('')}` : '';
    const none = !known.length ? `<div class="ph-bpempty" data-f data-key="svnone">${ic('saves')}<span>${esc(t('Games that keep their saves in the phone\'s shared storage show up here once you install one.'))}</span></div>` : '';
    const inCloud = acc.signedIn ? bpCloud() : '';
    // In the same order as the phone layout's Saves (viewSaves).
    return `<div class="ph-bpscroll" data-key="sv"><div class="ph-bplist">${head}${access}${cloud}${list}${known.length ? inCloud + later : none + inCloud}</div></div>`;
  }
  // What's in the cloud (cloudSection), as Big Picture's rows. A row opens the same sheet: a PC's
  // copies only shown, a phone's with Restore when the game is here.
  function bpCloud() {
    cloudLoad(false);
    const r = CL.list, list = r ? cloudGames(r) : [];
    const head = `<div class="ph-bphead" data-key="svc"><h2>${esc(t('In Your Cloud'))}</h2>${list.length ? `<span class="ph-mut">${esc(tn(list.length, '1 game', '{n} games'))}</span>` : ''}</div>`;
    const note = (html) => `<div class="ph-bpempty" data-f data-key="svcnote">${html}</div>`;
    if (!r) return head + note(`<span class="ph-spin"></span><span>${esc(t('Loading…'))}</span>`);
    if (!list.length) return head + note(`${ic('cloud')}<span>${esc(r.error ? t('Can\'t be reached right now') : t('Nothing in the cloud yet'))}</span>`);
    const row = (e) => {
      const n = e.pc.length + e.phone.length;
      const sub = esc([tf('Last saved {when}', { when: ago(e.newest) }), tn(n, '1 copy', '{n} copies'), fmtB(e.size)].filter(Boolean).join(' · '));
      return `<div class="ph-lrow" data-key="cl:${esc(e.id)}"><button type="button" class="ph-lmain ph-press" data-act="cloud-view" data-id="${esc(e.id)}">${cloudArt(e)}<span class="ph-col ph-grow" style="gap:4px"><span class="ph-gname" dir="auto">${esc(cloudName(e))}</span><span class="ph-gsub">${sub}</span><span class="ph-row ph-cltags">${cloudTags(e)}</span></span></button></div>`;
    };
    return head + list.map(row).join('');
  }
  function bpAch() {
    const AT = window.achTV, pg = AT ? AT.page() : { tester: false };
    const signed = !!(S.account && S.account.signedIn);
    const star = ic('star');
    if (!pg.tester) {
      const st = pg.status || {}, app = st.application, pending = signed && app && app.status === 'pending';
      const feats = [[t('Unlocks While You Play'), t('Achievements pop up in the corner the moment you earn them, right over your recomp.')], [t('Your Profile and Rating'), t('Every achievement adds to your points and rank, on every PC you play on.')], [t('Leaderboards'), t('See how you stack up against other players, overall and game by game. Only Ranked unlocks count.')]];
      const line = achLine(signed, st, pending);
      return `<div class="ph-bpscroll" data-key="ach"><div class="ph-bplist">
        <div class="ph-bphead" data-key="ah"><h2>${esc(t('Achievements'))}</h2><span class="ph-tag acc">${esc(pending ? t('On the List') : st.open === false ? t('Alpha') : t('Beta'))}</span></div>
        <p class="ph-mut ph-bplead">${esc(t('Earn achievements in your recomps, track them on your profile and climb the leaderboards.'))}</p>
        <div class="ph-bpfeats">${feats.map(([h, d], i) => `<div class="ph-panel" data-f data-key="af:${i}">${star}<b>${esc(h)}</b><p>${esc(d)}</p></div>`).join('')}</div>
        <p class="ph-bpnote" data-f data-key="aline">${esc(line)}</p>
        ${signed ? '' : `<button type="button" class="ph-btn pri ph-press" data-act="signin" data-key="ain">${esc(t('Sign In'))}</button>`}</div></div>`;
    }
    const p = pg.profile || {}, u = (S.account && S.account.user) || {};
    const box = (v, k) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`;
    const ms = (p.mastered || []).map((m) => Object.assign({ kind: 'm' }, m));
    const done = ms.concat((p.beaten || []).filter((b) => !ms.some((m) => m.id === b.id)).map((b) => Object.assign({ kind: 'b' }, b)));
    const recent = (p.recent || []).slice(0, 6), rows = (pg.board || []).slice(0, 10);
    const gm = (m) => { const a = appOf(m.id) || { id: m.id, name: m.name || m.id, cover: m.cover }; return bpCover(a, 'ad:' + m.id, esc(m.kind === 'm' ? t('Mastered') : t('Beaten'))); };
    return `<div class="ph-bpscroll" data-key="ach"><div class="ph-bplist">
      <div class="ph-bphead" data-key="ah"><h2>${esc(u.username || t('Player'))}</h2></div>
      <div class="ph-panel ph-bpstats" data-f data-key="aprof">${box(fmtN(p.points || 0), t('Points'))}${box(fmtN(p.score || 0), t('Score'))}${box(fmtN(p.beaten_count || (p.beaten || []).length || 0), t('Beaten'))}${box(fmtN(p.mastered_count || 0), t('Mastered'))}</div>
      <p class="ph-bpnote" data-f data-key="anote">${esc(t('Score is Points weighted by how rare each achievement is. Only Ranked unlocks count.'))}</p>
      <div class="ph-bphead" data-key="adh"><h2>${esc(t('Beaten and Mastered'))}</h2></div>
      ${done.length ? `<div class="ph-bpline" data-key="adl">${done.map(gm).join('')}</div>` : `<p class="ph-bpnote" data-f data-key="adn">${esc(t('Beat a game and it lands here; unlock every achievement and it\'s Mastered.'))}</p>`}
      <div class="ph-bphead" data-key="arh"><h2>${esc(t('Recent Unlocks'))}</h2></div>
      ${recent.length ? recent.map((r, i) => `<button type="button" class="ph-bprow ph-press" data-bp="game" data-id="${esc(r.game)}" data-key="ar:${i}">${star}<span class="ph-col ph-grow"><span>${esc(r.title || tf('Achievement {n}', { n: r.id }))}</span><small>${esc([r.name || (appOf(r.game) || {}).name || '', r.rarity != null && AT ? AT.rarityText(r.rarity) : ''].filter(Boolean).join(' · '))}</small></span></button>`).join('') : `<p class="ph-bpnote" data-f data-key="arn">${esc(t('Your unlocks show here the moment you earn them.'))}</p>`}
      ${rows.length ? `<div class="ph-bphead" data-key="alh"><h2>${esc(t('Leaderboard'))}</h2></div><div class="ph-panel ph-bplb">${rows.map((r) => (r.username && r.username !== u.username
        ? `<button type="button" class="ph-press" data-bp="player" data-id="${esc(r.username)}" data-f data-key="alb:${esc(r.username)}"><span>${esc(String(r.rank || ''))}</span><b>${esc(r.username)}</b><em>${esc(fmtN(r.points || 0))}</em></button>`
        : `<div class="${r.username ? 'you' : ''}"><span>${esc(String(r.rank || ''))}</span><b>${esc(r.username || '')}</b><em>${esc(fmtN(r.points || 0))}</em></div>`)).join('')}</div>` : ''}
    </div></div>`;
  }
  // Another player's profile in Big Picture: their card, numbers, showcase and recent activity, and
  // Report This Profile (the same sheet as the phone layout's).
  function bpPlayerHTML(name) {
    const AT = window.achTV;
    const o = AT ? AT.player(name) : null;
    const c = o && o.card;
    const head = `<div class="ph-bphead" data-key="pvh"><h2>${esc(t('Player Profile'))}</h2></div>`;
    if (!c) {
      const line = !o || o.asking ? t('Loading the profile…') : o.gone ? `${t('This profile isn\'t available.')} ${t('The player may have changed their name or hidden their profile.')}` : t("Can't reach recomplauncher.com right now. Try again in a bit.");
      return `<div class="ph-bpscroll" data-key="pv"><div class="ph-bplist">${head}<p class="ph-bpnote" data-f data-key="pvl">${esc(line)}</p>${o && o.err ? `<button type="button" class="ph-btn sec ph-press" data-act="pv-again" data-id="${esc(name)}" data-f data-key="pva">${esc(t('Try Again'))}</button>` : ''}</div></div>`;
    }
    const st = c.stats || {}, who = (c.user || {}).username || name, star = ic('star');
    const box = (v, k) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`;
    const shown = (c.showcase || []).slice(0, 3), acts = (c.activity || []).slice(0, 6);
    const nameOf = (id, label) => (appOf(id) || {}).name || label || id;
    const gm = (g) => { const a = appOf(g.id) || { id: g.id, name: g.name || g.id, cover: g.cover }; return bpCover(a, 'pvg:' + g.id, esc(t('Mastered'))); };
    const WORD = { mastered: t('Mastered'), beaten: t('Beaten') };
    const row = (a, i) => {
      const game = nameOf(a.game, a.label);
      const big = a.kind === 'unlock' ? (a.title || game) : `${WORD[a.kind] || ''}: ${game}`;
      return `<button type="button" class="ph-bprow ph-press" data-bp="game" data-id="${esc(a.game)}" data-key="pvr:${i}">${star}<span class="ph-col ph-grow"><span>${esc(big)}</span><small>${esc(a.kind === 'unlock' ? game : '')}</small></span></button>`;
    };
    return `<div class="ph-bpscroll" data-key="pv"><div class="ph-bplist">${head}
      <div class="ph-pf ph-bppf" data-f data-key="pvc">${window.pfHero(c, '', 72)}</div>
      <div class="ph-panel ph-bpstats" data-key="pvs">${box(fmtN(st.points || 0), t('Points'))}${box(fmtN(st.score || 0), t('Score'))}${box(fmtN(st.beaten || 0), t('Beaten'))}${box(fmtN(st.mastered || 0), t('Mastered'))}</div>
      ${shown.length ? `<div class="ph-bphead" data-key="pvsh"><h2>${esc(t('Trophy Showcase'))}</h2></div><div class="ph-bpline" data-key="pvsl">${shown.map(gm).join('')}</div>` : ''}
      ${acts.length ? `<div class="ph-bphead" data-key="pvah"><h2>${esc(t('Recent Activity'))}</h2></div>${acts.map(row).join('')}` : ''}
      <button type="button" class="ph-btn sec ph-press ph-bppvrep" data-act="pv-report" data-id="${esc(who)}" data-key="pvrep">${esc(t('Report This Profile'))}</button>
    </div></div>`;
  }
  // A game's achievements, on its page: how far the player is and the list (testers only).
  function bpAchGame(a) {
    const AT = window.achTV, d = AT && achData(a.id);
    const list = d && d.allowed !== false && d.list && Array.isArray(d.list.achievements) ? d.list.achievements.filter((x) => !AT.isBonus(x)) : [];
    if (!list.length) return '';
    const have = new Set((d.unlocked || []).map(Number)), got = list.filter((x) => have.has(Number(x.id))).length;
    return `<div class="ph-panel ph-bpachg" data-f data-key="ag:${esc(a.id)}"><h2>${esc(t('Achievements'))}</h2><p class="ph-mut">${esc(tf('{n} of {all} unlocked', { n: got, all: list.length }))}</p><div class="ph-revbar"><i style="flex:${got}"></i><i class="v-none" style="flex:${list.length - got}"></i></div>
      ${list.slice(0, 6).map((x) => `<div class="row${have.has(Number(x.id)) ? ' got' : ''}">${ic('star', 's')}<span class="ph-col"><b>${esc(x.title || '')}</b><small>${esc(x.description || '')}</small></span></div>`).join('')}</div>`;
  }
  // A game's own page: everything the phone layout's page has, laid out for a sideways screen.
  function bpGameHTML(a) {
    const id = esc(a.id), more = moreLike(a, 12), tags = tagsOf(a);
    const g = verGroup(a);
    const vers = g ? pageRow('layers', tn(g.list.length, '1 version', '{n} versions'), pickWhy(g) || g.name, `data-act="vers" data-id="${id}" data-key="vers:${id}"`) : '';
    const right = `${vers}${pageRows(a)}${bpAchGame(a)}${tags.length ? `<div class="ph-chips ph-bpchips" data-key="tags">${tags.map((x) => `<span class="ph-chip">${esc(x)}</span>`).join('')}</div>` : ''}`;
    return `<div class="ph-bpscroll game" data-key="gp:${id}">
      <section class="ph-bpgtop" data-key="gtop">${bpInfo(a, true)}${bpSide(a)}</section>
      <div class="ph-bpgbody" data-key="gbody"><div class="ph-col" data-key="gl">${gameAbout(a, true)}<div class="ph-revbox" data-rev="${id}">${revSection(a)}</div></div><div class="ph-col" data-key="gr">${right}</div></div>
      ${more.length ? `<section class="ph-bpsec" data-key="row:like"><h3>${esc(t('More Like This'))}</h3><div class="ph-bpline" data-key="line:like">${more.map((x) => bpCover(x, 'like:' + x.id, listLine(x))).join('')}</div></section>` : ''}
    </div>`;
  }
  function bpMenuHTML(a) {
    const st = stateOf(a), id = esc(a.id), lib = S.library[a.id];
    const row = (icon, label, attr, cls = '') => `<button type="button" class="ph-bprow ph-press ${cls}" data-bpm="1" ${attr}>${ic(icon, 's')}<span>${esc(label)}</span></button>`;
    const rows = [];
    if (st === 'installed' || st === 'running') rows.push(row('play', t('Play'), `data-act="play" data-id="${id}"`));
    if (st === 'update') rows.push(row('downloads', t('Update'), `data-act="update" data-id="${id}"`), row('play', t('Play'), `data-act="play" data-id="${id}"`));
    if (st === 'get') rows.push(row('downloads', getWord(), `data-act="install" data-id="${id}"`));
    // The store may not have finished it, so the version in the Library can be sent again.
    if (IOS && lib && !lib.inside && st === 'installed') rows.push(row('downloads', t('Get Again'), `data-act="ios-again" data-id="${id}" data-tag="${esc(lib.tag || '')}"`));
    if (st === 'paused') rows.push(row('downloads', t('Resume'), `data-act="resume" data-id="${id}"`));
    if (st === 'busy' || st === 'paused') rows.push(row('x', t('Cancel'), `data-act="cancel" data-id="${id}"`));
    if (bp.game !== a.id) rows.push(`<button type="button" class="ph-bprow ph-press" data-bp="game" data-id="${id}">${ic('chev', 's')}<span>${esc(t('Details'))}</span></button>`);
    if (lib && reviewable(a)) rows.push(row('pen', myReviewOf(a.id) ? t('Edit Your Review') : t('Write a Review'), `data-act="rev-say" data-id="${id}"`));
    if (reviewable(a) && S.reports[a.id] && (S.reports[a.id].items || []).length) rows.push(row('star', t('Reviews'), `data-act="rev-all" data-id="${id}"`));
    if (a.repo && !a.local) rows.push(row('file', t('Read the README'), `data-readme="${id}"`), row('up', t('Updates'), `data-act="rels" data-id="${id}"`));
    if (!lib && !a.custom) rows.push(row('bookmark', isSaved(a.id) ? t('Remove from Saved') : t('Save for Later'), `data-act="save" data-id="${id}"`));
    if (a.repo && !a.local) rows.push(row('globe', t('Open the Project Page'), `data-act="project" data-id="${id}"`));
    if (inside(a.id) && !isBusy(a)) rows.push(row('file', t('Add Game Files'), `data-act="ios-files" data-id="${id}"`));
    if (lib && st !== 'busy' && st !== 'uninstalling') rows.push(row('trash', (IOS && !lib.inside) || ownApp(a.id) ? t('Remove From Library') : t('Uninstall'), `data-act="uninstall" data-id="${id}"`, 'red'));
    revLoad(a);
    return `<div class="ph-bpmenu" data-key="m:${id}"><div class="ph-bpwho">${coverBox(a)}<b dir="auto">${esc(a.name)}</b><small>${esc([a.version ? verText(a.version) : '', sizeOf(a)].filter(Boolean).join(' · '))}</small></div><div class="rows">${rows.join('')}</div></div>`;
  }
  // Settings: the phone layout's, and the big-screen Big Picture mode's, that matter on a phone.
  function bpSettings(custom) {
    const acc = S.account || {}, user = acc.signedIn && acc.user ? acc.user : null;
    const head = (k, title) => `<h3 class="ph-bph3" data-key="sh:${k}">${esc(title)}</h3>`;
    const row = (title, sub, key, on, off) => `<div class="ph-bprow set"><span class="ph-col ph-grow"><span>${esc(title)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${sw(key, on, off)}</div>`;
    const go = (icon, title, sub, attr, val = '') => `<button type="button" class="ph-bprow ph-press" ${attr}>${ic(icon, 's')}<span class="ph-col ph-grow"><span>${esc(title)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${val ? `<b class="val">${esc(val)}</b>` : ''}</button>`;
    const g = GLYPHS.find(([k]) => k === (ui().tv_glyphs || '')) || GLYPHS[0];
    const lang = (LANGS.find((l) => l[0] === ui().lang) || [])[1] || langAuto();
    const ups = updatesList().length;
    // Customization: how Big Picture looks, on a page of its own (Back returns to Settings).
    if (custom) return `<div class="ph-bpscroll" data-key="setc"><div class="ph-bpset">
      ${head('look', t('Look'))}
      ${go('text', t('Big Picture Size'), t('Bigger or smaller text, buttons and covers in Big Picture'), 'data-act="bpsize-roll" data-key="s-size"', SIZE_LABELS[SIZE_KEYS.indexOf(pref.bpSize())])}
      ${head('covers', t('Covers and Names'))}
      ${go('library', t('Library View'), t('How your games are laid out in the Library'), 'data-bp="libview" data-key="s-lv"', t(BP_VIEW_NAME[bpView()]))}
      ${flowOn() ? `${go('layers', t('Cover Flow Layout'), t('How the games either side of the one in front are laid out'), 'data-bp="flowlay" data-key="s-flay"', tc(FLOW_NAMES.lay[flowLayKey()]))}
      ${go('layers', t('Cover Flow Motion'), t('How the row moves when you go to another game'), 'data-bp="flowmot" data-key="s-fmot"', tc(FLOW_NAMES.mot[flowMotion()]))}
      ${go('layers', t('Cover Flow Details'), t('How your play time, achievements and size show under the game in front'), 'data-bp="flowdet" data-key="s-fdet"', tc(FLOW_NAMES.det[flowDet()]))}` : ''}
      ${go('spark', t('Accent Color'), t('The color of buttons and highlights. Game Art takes it from the game you\'re on.'), 'data-bp="accent" data-key="s-acc2"', t(ACCENT_NAME[accentKey()]))}
      ${go('home', t('Home Rows'), t('Pick which rows Home shows, and their order'), 'data-act="rows" data-kind="bp" data-key="s-rows"')}
      ${go('image', t('Screensaver'), t('Your games\' art in 4K when nothing\'s been pressed for a while'), 'data-bp="saver" data-key="s-saver"', psMins() ? tf('{n} min', { n: psMins() }) : t('Off'))}
      ${go('wide', t('Home Row'), t('Covers, or each game\'s wide Grid picture'), 'data-bp="dockview" data-key="s-dock"', bpDockWide() ? t('Wide') : t('Covers'))}
      ${row(t('Covers Only'), t('Hide the names under game covers.'), 'bare', !!ui().hide_names)}
      ${row(t('Console Labels on Covers'), t('A strip across the top of each cover with its console, like the band on a real game box.'), 'cvl', !!ui().cover_labels)}
      ${row(t('Show Game Names'), t('Name every recomp after its game, like Tears of the Kingdom instead of TotK Recomp. Names you gave games yourself stay.'), 'gnames', !!ui().game_names)}
      ${row(t('Show Game Media'), t('Every version of a game shows the same cover, background and logo: the recommended version\'s.'), 'gmedia', !!ui().game_media)}
    </div></div>`;
    return `<div class="ph-bpscroll" data-key="set"><div class="ph-bpset">
      ${head('acc', t('Account'))}
      ${user ? go('user', tf('Signed in as {name}', { name: user.username }), t('Your saved games and reviews follow you.'), 'data-act="account-site" data-key="s-acc"') : go('user', t('Sign In'), t('Keep your saved games with your account, and write reviews.'), 'data-act="signin" data-key="s-acc"')}
      ${head('bp', t('Big Picture Mode'))}
      ${go('tv', t('Big Picture Style'), t('Phone is made for this screen. Full is the big-screen one tablets and PCs have.'), 'data-act="bpstyle-roll" data-key="s-style"', pref.bpStyle() === 'full' ? t('Full') : t('Phone'))}
      ${go('brush', t('Customization'), t('How Big Picture mode looks'), 'data-bp="custom" data-key="s-custom"')}
      ${row(t('Start in Big Picture Mode'), t('Opens full screen, ready for a controller. Good for a TV or a handheld.'), 'bpstart', !!S.settings.start_in_tv)}
      ${go('pad', t('When a Controller Connects'), t('In the phone view: ask, switch to this view, or keep the phone view.'), 'data-act="padmode-roll" data-key="s-pad"', t(PAD_NAMES[pref.padMode()]))}
      ${go('pad', t('Button Icons'), t('Which controller\'s buttons are shown. Automatic follows the one you use.'), 'data-bp="glyphs" data-key="s-gl"', t(g[1]))}
      ${go('pad', t('Controller Test'), t('The last buttons you pressed, and any press that came in twice'), 'data-bp="padtest" data-key="s-padtest"')}
      ${row(t('Move with the left stick'), t('Turn it off if your stick drifts. The d-pad still works.'), 'padstick', S.settings.pad_stick !== false)}
      ${row(t('Vibrate on Taps'), '', 'haptics', pref.haptics())}
      ${S.noSound ? '' : row(t('Sounds'), t('The start-up sound and a soft click as you move around'), 'sounds', S.settings.sounds !== false)}
      ${window.secondHere && window.secondHere() ? row(t('Second Screen'), t('The smaller screen shows your player card and your games. Tap a game there to open it here.'), 'second', ui().second_screen !== 'off') : ''}
      ${head('cat', t('Catalog and Updates'))}
      ${row(t('Hide AI-assisted Recomps'), t('They won\'t show in the Catalog'), 'hideai', !!S.settings.hide_ai)}
      ${go('refresh', t('Refresh Catalog'), t('Get the newest list of recomps, their releases and their art now'), 'data-act="refresh-cat" data-key="s-ref"')}
      ${go('downloads', t('Check for Game Updates'), ups ? tn(ups, '1 update ready', '{n} updates ready') : t('Looks for new releases of your games now'), 'data-act="check-upd" data-key="s-upd"')}
      ${iosRows((icon, title, sub, attr) => go(icon, title, sub, attr))}
      ${IOS ? '' : go('phone', t('Check for Launcher Updates'), tf('You have {v}', { v: S.version || '' }), 'data-act="self-upd" data-key="s-self"')}
      ${IOS ? '' : go('box', t('Bring Your Own Recomps'), t('Adds recomps and other games on this phone to your Library'), 'data-act="find-recomps" data-key="s-find"')}
      ${head('rev', t('Reviews'))}
      ${hands() ? '' : row(t('Ask After Playing'), t('After you play a game for a while, the launcher asks how it ran. Never again for a game you\'ve reviewed.'), 'revask', window.reviewAskOn ? window.reviewAskOn() : true)}
      ${go('star', t('Your Reviews'), t('Every review you wrote, with any answer from its developer'), 'data-act="my-revs" data-key="s-myrev"')}
      ${head('ease', t('Accessibility'))}
      ${row(t('Bold Text'), t('Heavier letters everywhere, easier to read'), 'bold', pref.bold())}
      ${row(t('High Contrast'), t('Stronger text and edges'), 'contrast', pref.contrast())}
      ${row(t('Reduce Transparency'), t('Solid menus and buttons instead of see-through ones'), 'solid', pref.solid())}
      ${row(t('Reduce Motion'), t('Pages change without sliding or zooming'), 'still', pref.still() || pref.lite(), pref.lite())}
      ${row(t('Optimization Mode'), liteLine(), 'lite', pref.lite())}
      ${head('help', t('Help and Privacy'))}
      ${go('bug', t('Report a Problem'), t('Something broke, an idea, or what you think so far. It goes straight to the developer.'), 'data-act="report" data-key="s-rep"')}
      ${row(t('Share Usage and Diagnostics'), usageLine(), 'usage', !!S.settings.share_usage)}
      ${row(t('Share Anonymous Usage Stats'), statsLine(), 'stats', !!S.settings.share_stats)}
      ${head('over', t('Start Over'))}
      ${go('undo', t('Reset Settings'), resetLine(), 'data-act="reset-set" data-key="s-reset"')}
      ${go('spark', t('Run First-Time Setup Again'), t('Nothing is deleted.'), 'data-act="reset-setup" data-key="s-setup"')}
      ${head('about', t('About'))}
      ${go('lang', t('Language'), '', 'data-act="lang" data-key="s-lang"', lang)}
      ${go('discord', 'Discord', t('Help, news and other players'), 'data-act="discord" data-key="s-dc"')}
      ${go('heart', t('Support Us'), t('Help keep it running and growing'), 'data-act="support" data-key="s-support"')}
      ${go('globe', 'recomplauncher.com', '', 'data-act="site" data-key="s-site"')}
      <div class="ph-bprow set" data-f data-key="s-ver"><span class="ph-col ph-grow"><span>${esc(tf('RecompLauncher {v}', { v: S.version || '' }))}</span><small>${esc(engine())}</small></span></div>
      <button type="button" class="ph-bprow ph-press" data-bp="exit" data-key="exitrow">${ic('phone', 's')}<span>${esc(t('Leave Big Picture Mode'))}</span></button></div></div>`;
  }
  function bpHTML() {
    const pad = bp.pad, k = bpTabKey();
    const back = `<button type="button" class="ph-btn sec sm ph-press ph-bpback" data-bp="back" data-key="back">${pad ? glyph('b') : ic('back', 's')}${esc(t('Back'))}</button>`;
    const n = dlIds().length;
    const tabs = `<div class="ph-bptabs" data-key="tabs">${pad ? glyph('lb') : ''}<div class="in"><span class="th"></span>${BP_TABS.map(([key, name], i) => `<button type="button" class="${i === bp.tab ? 'on' : ''}" data-bp="tab" data-i="${i}" data-key="t:${i}" aria-label="${esc(bpTabName(key, name))}">${ic(BP_ICON[key], 's')}<span>${esc(bpTabName(key, name))}</span>${key === 'downloads' && n ? `<em>${n}</em>` : ''}</button>`).join('')}</div>${pad ? glyph('rb') : ''}</div>`;
    const hints = pad ? `<div class="ph-bphints" data-key="hints">${[['a', t('Select')], ['b', t('Back')], ['y', t('Options')]].map(([g, l]) => `<span>${glyph(g)}${esc(l)}</span>`).join('')}</div>` : '';
    const top = `<div class="ph-bpshade" data-key="shade"></div><div class="ph-bptop" data-key="top">${bp.menu || bp.game || bp.player || bp.sub ? back : tabs}<span class="ph-grow"></span>${hints}<button type="button" class="ph-ibtn glass ph-press" data-bp="exit" data-key="exit" aria-label="${esc(t('Leave Big Picture Mode'))}">${ic('x', 's')}</button></div>`;
    let body;
    if (bp.player) body = bpPlayerHTML(bp.player);
    else if (bp.menu && appOf(bp.menu)) body = bpMenuHTML(appOf(bp.menu));
    else if (bp.game && appOf(bp.game)) body = bpGameHTML(appOf(bp.game));
    else if (k === 'home') body = bpHome();
    else if (k === 'downloads') body = bpDownloads();
    else if (k === 'ach') body = bpAch();
    else if (k === 'saves') body = bpSaves();
    else if (k === 'settings') body = bpSettings(bp.sub === 'custom');
    else body = bpGridHTML();
    return top + body;
  }
  // The focused game's art fades in over the last one.
  // Accent Color (Settings, shared with the full Big Picture mode): Game Art, the default, takes the
  // colour of the game in view from its cover (the full one's own reading of it); Teal is the
  // launcher's own; Purple, Orange and Pink stay put. It colours the focus rings, the main button
  // and the small highlights.
  const ACCENTS = { purple: { h: 268, s: 80 }, orange: { h: 28, s: 90 }, pink: { h: 330, s: 80 } };
  const ACCENT_KEYS = ['', 'teal', 'purple', 'orange', 'pink'];
  const ACCENT_NAME = { '': N_('Game Art'), teal: N_('Teal'), purple: N_('Purple'), orange: N_('Orange'), pink: N_('Pink') };
  const accentKey = () => (ACCENT_KEYS.includes(ui().tv_accent) ? ui().tv_accent || '' : '');
  function bpTone(a) {
    const box = el.bp, want = a ? a.id : '';
    if (!box) return;
    box.dataset.tone = want;
    const paint = (tn) => {
      if (!bp || box.dataset.tone !== want) return;
      box.classList.toggle('tone', !!tn);
      if (!tn) { box.style.removeProperty('--acc'); box.style.removeProperty('--accg'); return; }
      box.style.setProperty('--acc', `hsl(${tn.h} ${tn.s}% 64%)`);
      box.style.setProperty('--accg', `hsl(${tn.h} ${tn.s}% 64% / .55)`);
    };
    const k = accentKey();
    if (k === 'teal') return paint(null);
    if (ACCENTS[k]) return paint(ACCENTS[k]);
    if (!a || !window.tvToneOf) return paint(null);
    window.tvToneOf(a).then((tn) => paint(tn && !tn.grey ? tn : null), () => paint(null));
  }
  function bpBg(a) {
    bpTone(a);
    const wall = a ? wallKey(a) : '';
    const box = el.bpbg, u = wall || (a ? pageArt(a) : '');
    if (!box || box.dataset.u === u) return;
    box.dataset.u = u;
    if (!u) return;
    // The backdrop that's in stays under the new one until that's in too. One still loading was passed over.
    for (const old of $$('img:not(.ld)', box)) old.remove();
    while (box.children.length > 1) box.firstChild.remove();
    if (wall) {
      const html = pageWall(a);
      wallReady(a).then(() => { if (box.dataset.u === u) box.innerHTML = html; });
      return;
    }
    const pic = document.createElement('img');
    pic.alt = '';
    pic.decoding = 'async';
    if (!a.hero) pic.className = 'blur';
    pic.src = u;
    box.appendChild(pic);
  }
  // The section pill's light slides to the section picked, whatever its width.
  function bpThumb() {
    const tabs = $('.ph-bptabs .in', el.bpin), on = tabs && $('button.on', tabs), th = tabs && $('.th', tabs);
    if (!on || !th) return;
    th.style.transform = `translateX(${on.offsetLeft - 4}px)`;
    th.style.width = on.offsetWidth + 'px';
  }
  function bpDraw() {
    if (!bp || !el.bpin || bp.busy) return;
    // What players say about each game (once an hour at most), for the score under its name.
    wantCounts();
    paint(el.bpin, bpHTML());
    // Read once the page is drawn: Home, Cover Flow and the List pick their game in focus as they draw.
    const k = bpTabKey(), art = bp.menu || bp.game || (k === 'home' ? bp.focus : k === 'library' && flowOn() ? bp.flow : k === 'library' && bpView() === 'list' ? bp.lv : '');
    // A plain yes or no: left undefined (nothing scrolled yet), toggle would flip the class each draw.
    el.bp.classList.toggle('dim', !art || !!bp.menu || !!bp.low);
    el.bp.classList.toggle('pad', bp.pad);
    root.classList.toggle('ph-bppad', bp.pad);
    bpBg(appOf(art) || appOf(bp.focus));
    bpThumb();
    bpLight(false);
  }
  // Scrolled down Home or a game's page: the art behind dims, so the rows and words read. Anything
  // scrolled under the top bar goes behind its shade, which darkens once the page has moved.
  function bpScrolled(n) {
    el.bp.classList.toggle('sct', n.scrollTop > 6);
    const low = n.scrollTop > n.clientHeight * (n.classList.contains('home') ? 0.35 : 0.25);
    if (low === !!bp.low) return;
    bp.low = low;
    el.bp.classList.toggle('dim', low || !!bp.menu || !(bp.game || bpTabKey() === 'home'));
  }
  // ---------- moving around with a controller ----------
  // In the sheet when one is up (a README, the reviews, writing one), else on Big Picture's page.
  const bpScope = () => (P.sheet ? el.sheet : el.bpin);
  const bpItems = () => { const sc = bpScope(); return sc ? [...sc.querySelectorAll('button:not(:disabled),input,[data-f]')].filter((b) => b.offsetParent && !b.closest('[hidden]')) : []; };
  const bpKey = (b) => b.dataset.key || [b.dataset.act || b.dataset.bp || (b.dataset.menu ? 'menu' : '') || (b.dataset.sw ? 'sw' : '') || (b.dataset.readme ? 'readme' : ''), b.dataset.id || b.dataset.menu || b.dataset.sw || b.dataset.i || b.dataset.v || b.dataset.readme || ''].join(':');
  function bpFirst(all) {
    const pick = (sel) => all.find((b) => b.matches(sel));
    if (P.sheet) return pick('.ph-rvpick') || pick('button');
    if (bp.menu) return pick('.ph-bprow');
    if (bp.game) return pick('.ph-cta button');
    const k = bpTabKey();
    if (k === 'home') return pick('.ph-bpshelf .f') || pick('.ph-cta button');
    if (k === 'catalog') return pick('.ph-bpgrid button') || pick('.ph-bpchips2 .on');
    return pick('.ph-fc.f,.ph-bpgrid button,.ph-bpset .ph-bprow button,.ph-bpset button.ph-bprow,.ph-bplist button,.ph-bplist [data-f]') || pick('.ph-bptabs .on');
  }
  function bpLight(scroll) {
    const all = bpItems(), sheetOn = !!P.sheet;
    const want = sheetOn ? bp.sf : bp.f;
    let f = all.find((b) => bpKey(b) === want);
    // A game's buttons change under the highlight (Install becomes the download's Cancel): it stays on them.
    if (!f && !sheetOn && bp.cta) f = all.find((b) => b.closest('.ph-cta'));
    if (!f) f = bpFirst(all);
    if (sheetOn) bp.sf = f ? bpKey(f) : '';
    else { bp.f = f ? bpKey(f) : ''; bp.cta = !!(f && f.closest('.ph-cta')); }
    for (const b of root.querySelectorAll('.ph-bpon')) if (b !== f) b.classList.remove('ph-bpon');
    if (f) f.classList.add('ph-bpon');
    if (scroll && f) bpShow(f);
  }
  function bpShow(b) {
    const how = still() ? 'auto' : 'smooth';
    const line = b.closest('.ph-bpshelf,.ph-bpline');
    if (line) line.scrollTo({ left: b.offsetLeft - (line.clientWidth - b.offsetWidth) / 2, behavior: how });
    const sc = b.closest('.ph-bpscroll');
    if (sc && b.closest('.ph-bphero')) return sc.scrollTo({ top: 0, behavior: how });
    if (sc && b.closest('.ph-bpgtop')) return sc.scrollTo({ top: 0, behavior: how });
    const sec = b.closest('.ph-bpsec');
    if (sec) return sec.scrollIntoView({ block: 'center', behavior: how });
    if (!line) b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: how });
  }
  function bpFocus(b) {
    if (P.sheet) bp.sf = bpKey(b); else bp.f = bpKey(b);
    // On Home, the shelf's cover in focus is the game shown above it.
    if (!P.sheet && b.dataset.bp === 'focus' && b.dataset.id !== bp.focus) bpHomeTo(b.dataset.id);
    else { if (!P.sheet && b.dataset.lv) bpListTo(b.dataset.lv); bpLight(false); }
    bpShow(b);
  }
  // The nearest thing that way. Coming into a row or the tabs lands on the one picked there. With
  // nothing more that way, a long page (a README, a game's page) scrolls instead.
  function bpMove(dir) {
    const all = bpItems(), cur = all.find((b) => b.classList.contains('ph-bpon'));
    if (!cur) return bpLight(true);
    const r = cur.getBoundingClientRect();
    const flat = dir === 'left' || dir === 'right';
    // Up from the page stays on it while there's more of it above: the bar over it (the tabs, Back)
    // comes once the page has nothing more that way, even with the page scrolled up under the bar.
    const bar = (b) => !!b.closest('.ph-bptop');
    let best = dir === 'up' && !bar(cur) ? bpNext(all.filter((b) => !bar(b)), cur, r, dir) : null;
    if (!best) best = bpNext(all, cur, r, dir);
    // Further than a screen away, or nothing at all: a long page scrolls a step first.
    const sc = cur.closest('.ph-bpscroll,.ph-sheet,.rows');
    const far = best && sc && !flat && Math.abs(best.getBoundingClientRect().top - r.top) > sc.getBoundingClientRect().height * 0.9;
    if ((!best || far) && sc && !flat && sc.scrollHeight > sc.clientHeight + 2) {
      const before = sc.scrollTop;
      sc.scrollBy({ top: (dir === 'down' ? 1 : -1) * sc.clientHeight * 0.6, behavior: still() ? 'auto' : 'smooth' });
      if (sc.scrollTop !== before || !still()) { if (!best || (dir === 'down' ? sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2 : sc.scrollTop > 2)) return; }
    }
    // Nothing more that way: a soft bump in the hand, as a console's menus have.
    if (!best) return buzz('bump');
    for (const sel of ['.ph-bpshelf', '.ph-bptabs', '.ph-bpline', '.ph-bpchips2', '.ph-sg', '.ph-flowrow']) {
      const box = best.closest(sel);
      if (box && !cur.closest(sel)) best = $(sel === '.ph-bpshelf' || sel === '.ph-bpline' || sel === '.ph-flowrow' ? '.f' : '.on', box) || best;
    }
    buzz('tick');
    bpFocus(best);
  }
  // The next thing from `cur` (its box `r`) that way, out of `list`.
  function bpNext(list, cur, r, dir) {
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2, flat = dir === 'left' || dir === 'right';
    let best = null, score = Infinity, bestGap = 0, lined = null, near = Infinity, wide = 0;
    for (const b of list) {
      if (b === cur) continue;
      const q = b.getBoundingClientRect();
      const dx = q.left + q.width / 2 - cx, dy = q.top + q.height / 2 - cy;
      const ahead = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
      if (ahead <= 4) continue;
      // In line with the one in focus (under or over it, or beside it in its row): the closest of
      // those is next, edge to edge, so a list never skips a row because its switch sits off to the
      // side while the full-width row after it lines up better.
      const across = flat ? Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) : Math.min(r.right, q.right) - Math.max(r.left, q.left);
      const gap = Math.max(0, dir === 'down' ? q.top - r.bottom : dir === 'up' ? r.top - q.bottom : dir === 'right' ? q.left - r.right : r.left - q.right);
      // About as close: the one more in line with it (a wide box over a small button beside it).
      if (across > 1 && (gap < near - 16 || (Math.abs(gap - near) <= 16 && across > wide))) { near = gap; wide = across; lined = b; }
      // Otherwise a row's neighbours come before anything further off to the side.
      const off = flat ? Math.max(0, Math.abs(dy) - (q.height + r.height) / 4) : Math.max(0, Math.abs(dx) - (q.width + r.width) / 4);
      const s = ahead + off * 3;
      if (s < score) { score = s; best = b; bestGap = gap; }
    }
    // Unless it's much further than the nearest thing that way (a page's Back, high above a panel beside it).
    return lined && near <= bestGap + 24 ? lined : best;
  }
  // ---------- the sections and pages ----------
  // From one page to the next: a still copy of the page that's going stays where it was and fades,
  // while the new one rises in under it (deeper), settles back from a little closer (back) or slides
  // in from the side (another section). Only opacity and transform move, which the phone's graphics
  // chip does on its own: nothing is laid out or painted again on the way, so it never stutters.
  const BP_IN = {
    deep: [{ opacity: 0, transform: 'translateY(18px) scale(.985)' }, { opacity: 1, transform: 'none' }],
    back: [{ opacity: 0, transform: 'scale(1.02)' }, { opacity: 1, transform: 'none' }],
    left: [{ opacity: 0, transform: 'translateX(-28px)' }, { opacity: 1, transform: 'none' }],
    right: [{ opacity: 0, transform: 'translateX(28px)' }, { opacity: 1, transform: 'none' }],
  };
  const BP_OUT = { deep: 'scale(.985)', back: 'translateY(14px)', left: 'translateX(22px)', right: 'translateX(-22px)' };
  function bpTurn(how, draw) {
    const page = el.bpin && $('.ph-bpscroll,.ph-bpmenu', el.bpin);
    if (still() || !page || !page.animate) { draw(); return; }
    if (IOS) return bpSwap(how, page, draw);
    const ghost = page.cloneNode(true);
    ghost.classList.add('ph-bpghost');
    for (const n of [ghost, ...ghost.querySelectorAll('[data-key],[id]')]) { n.removeAttribute('data-key'); n.removeAttribute('id'); }
    // Beside the page's box, not in it: the next draw patches that box and would take the copy apart.
    el.bp.appendChild(ghost);
    // A copy starts at its top and its rows at their start: put back where the player was.
    ghost.scrollTop = page.scrollTop;
    const rows = page.querySelectorAll('.ph-bpline,.ph-bpshelf,.ph-bpchips2'), copies = ghost.querySelectorAll('.ph-bpline,.ph-bpshelf,.ph-bpchips2');
    rows.forEach((r, i) => { if (copies[i]) copies[i].scrollLeft = r.scrollLeft; });
    draw();
    bpCross(how, ghost, page);
  }
  // The page that goes (`gone`) fades and leaves, and the one drawn since comes in.
  function bpCross(how, gone, page) {
    const fresh = $('.ph-bpscroll,.ph-bpmenu', el.bpin);
    // An iPhone's goes before the new one shows, so the two are never seen through each other.
    gone.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: BP_OUT[how] }], { duration: IOS ? 100 : 150, easing: IOS ? 'ease-out' : 'ease-in', fill: 'forwards' }).onfinish = () => gone.remove();
    if (fresh && fresh !== page) fresh.animate(BP_IN[how], { duration: 380, delay: 90, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
  }
  // An iPhone: the page that goes is the page itself, left where it is, with the next one drawn into
  // a box of its own under it. Its copy (above) was laid out and painted all over again, pictures and
  // all, in the same moment as the new page: the change waited for both. The top bar moves over to
  // the new box, and the light behind the section picked slides on from where it was.
  function bpSwap(how, page, draw) {
    const old = el.bpin, box = document.createElement('div'), th = $('.ph-bptabs .th', old);
    const from = th ? { transform: th.style.transform, width: th.style.width } : null;
    box.className = 'ph-bpin';
    box.style.animation = 'none';
    box.append(...[...old.children].filter((x) => x !== page));
    old.before(box);
    // Only a name: any style on it would have the whole page worked out again just to leave.
    old.classList.add('ph-bpgone');
    el.bpin = box;
    draw();
    const now = from && $('.ph-bptabs .th', box);
    if (now && now.style.transform !== from.transform) now.animate([from, { transform: now.style.transform, width: now.style.width }], { duration: 460, easing: 'cubic-bezier(.3,1.22,.4,1)' });
    bpCross(how, old, page);
  }
  function bpTab(i) {
    if (i === bp.tab && !bp.game && !bp.menu) return;
    const how = bp.game || bp.menu ? 'back' : i > bp.tab ? 'right' : 'left';
    buzz('tab');
    bpTurn(how, () => {
      Object.assign(bp, { tab: i, game: '', menu: '', sub: '', f: '', n: BP_STEP, low: false });
      bpDraw();
      const sc = $('.ph-bpscroll', el.bpin);
      if (sc) sc.scrollTop = 0;
    });
  }
  function bpGame(id) {
    if (!appOf(id)) return;
    // Picked by the player, so it asks for its reviews and achievements (see asked).
    if (P.quiet === id) P.quiet = '';
    const sc = $('.ph-bpscroll', el.bpin);
    bp.back = { f: bp.menu ? bp.mback : bp.f, y: sc && !bp.game ? sc.scrollTop : 0, game: bp.game };
    buzz('open');
    retryReviews(id);
    bpTurn('deep', () => {
      Object.assign(bp, { game: id, menu: '', f: '', low: false });
      bpDraw();
      const g = $('.ph-bpscroll', el.bpin);
      if (g) g.scrollTop = 0;
    });
  }
  function bpMenu(id) {
    if (!appOf(id)) return;
    bp.mback = bp.f;
    buzz('open');
    bpTurn('deep', () => {
      Object.assign(bp, { menu: id, f: '' });
      bpDraw();
    });
  }
  // Back a step: a sheet, the menu, then a game's page, then to Home. False on Home itself.
  function bpBack() {
    if (!bp) return false;
    if (P.sheet) { closeSheet(); return true; }
    if (document.activeElement && document.activeElement.matches && document.activeElement.matches('input,textarea')) { document.activeElement.blur(); return true; }
    if (bp.player) { buzz('back'); bpTurn('back', () => { Object.assign(bp, { player: '', f: bp.pback || '' }); bpDraw(); }); return true; }
    if (bp.menu) { buzz('back'); bpTurn('back', () => { Object.assign(bp, { menu: '', f: bp.mback || '' }); bpDraw(); }); return true; }
    if (bp.sub && !bp.game) { buzz('back'); bpTurn('back', () => { Object.assign(bp, { sub: '', f: bp.subback || '' }); bpDraw(); }); return true; }
    if (bp.game) {
      const b = bp.back || {};
      buzz('back');
      bpTurn('back', () => {
        Object.assign(bp, { game: b.game || '', f: b.f || '', low: false, back: null });
        bpDraw();
        const sc = $('.ph-bpscroll', el.bpin);
        if (sc && b.y) sc.scrollTop = b.y;
      });
      return true;
    }
    if (bp.tab !== 0) { bpTab(0); return true; }
    return false;
  }
  async function bpAct(b) {
    const d = b.dataset;
    switch (d.bp) {
      case 'tab': return bpTab(Number(d.i));
      case 'exit': return bpLeave();
      case 'back': return bpBack();
      case 'custom':
        bp.subback = bp.f;
        buzz('open');
        return bpTurn('deep', () => {
          Object.assign(bp, { sub: 'custom', f: '' });
          bpDraw();
          const sc = $('.ph-bpscroll', el.bpin);
          if (sc) sc.scrollTop = 0;
        });
      case 'game': bp.player = ''; return bpGame(d.id);
      case 'player': if (window.achTV && window.achTV.isMine(d.id)) return; buzz(); bp.pback = bp.f; bp.player = d.id; bp.f = ''; return bpDraw();
      // Cover Flow: a cover at the side comes to the middle; the one in the middle opens.
      case 'flow': if (performance.now() - (bp.swiped || 0) < 350) return; return d.id === bp.flow ? bpGame(d.id) : bpFlowGo(Number(d.i));
      case 'libview': { buzz('tab'); const v = BP_VIEWS[(BP_VIEWS.indexOf(bpView()) + 1) % BP_VIEWS.length]; await save('tv_view', v || null); return bpDraw(); }
      case 'flowlay': { buzz('tab'); const k = ['', 'flat', 'arc']; await save('tv_flow', k[(k.indexOf(flowLayKey()) + 1) % k.length] || null); return bpDraw(); }
      case 'flowmot': { buzz('tab'); const k = ['', 'snap', 'ease']; await save('tv_motion', k[(k.indexOf(flowMotion()) + 1) % k.length] || null); return bpDraw(); }
      case 'flowdet': buzz('tab'); await save('tv_details', flowDet() ? null : 'pill'); return bpDraw();
      case 'accent': { buzz('tab'); await save('tv_accent', ACCENT_KEYS[(ACCENT_KEYS.indexOf(accentKey()) + 1) % ACCENT_KEYS.length] || null); return bpDraw(); }
      case 'saver': { buzz('tab'); const k = ['', '5', '10', '30']; await save('tv_saver', k[(k.indexOf(String(psMins() || '')) + 1) % k.length] || null); return bpDraw(); }
      case 'dockview': buzz('tab'); await save('tv_dock', bpDockWide() ? null : 'wide'); return bpDraw();
      case 'con': bp.con = d.k || ''; bp.n = BP_STEP; buzz(); return bpDraw();
      // Sort: each press moves to the next order (a controller has no list to drop down).
      case 'sort': {
        const i = SORTS.findIndex(([k]) => k === pref.sort());
        buzz('tab');
        await save('phone_sort', SORTS[(i + 1) % SORTS.length][0]);
        bp.n = BP_STEP;
        return bpDraw();
      }
      case 'padtest': {
        // The last presses, newest first (tv.js padLog): the road each came by, and the second
        // arrivals of a press that were left out. Refresh shows the presses made since.
        const log = window.padLog ? window.padLog().reverse().slice(0, 14) : [];
        const rows = log.map((x, i) => `<div class="ph-bprow set"><span class="ph-col ph-grow"><span>${esc(x.b.toUpperCase())} · ${esc(x.from)}</span><small>${esc([log[i + 1] ? `+${x.at - log[i + 1].at} ms` : '', x.twin ? t('Same press, left out') : ''].filter(Boolean).join(' · '))}</small></span></div>`).join('');
        sheet(`<p class="ph-eyebrow">${esc(t('Controller Test'))}</p><button type="button" class="ph-bprow ph-press" data-bp="padtest">${ic('refresh', 's')}<span class="ph-grow">${esc(t('Refresh'))}</span></button>${rows || `<p>${esc(t('Nothing pressed yet'))}</p>`}`);
        return;
      }
      case 'glyphs': {
        const i = GLYPHS.findIndex(([k]) => k === (ui().tv_glyphs || ''));
        buzz();
        await saveUi({ tv_glyphs: GLYPHS[(i + 1) % GLYPHS.length][0] || null }, true);
        return bpDraw();
      }
      // A cover on the shelf: the first tap shows it, the next opens its page.
      case 'focus': if (d.id === bp.focus) return bpGame(d.id); bp.f = bpKey(b); buzz(); bpHomeTo(d.id); return bpShow(b);
    }
  }
  // A controller's button (from tv.js) or a key. True: Big Picture took it.
  function bpPad(b, kind) {
    if (!bp) return false;
    if (psStir()) return true; // the screensaver up: any button only wakes it
    if (bp.busy) return true;
    const was = bp.pad, k = S.padKind;
    bp.pad = true;
    if (!was || (kind && kind !== bp.kind)) { bp.kind = kind || k; bpDraw(); }
    const cur = bpItems().find((x) => x.classList.contains('ph-bpon'));
    switch (b) {
      case 'left': case 'right':
        // Cover Flow turns a cover at a time, and bumps at either end.
        if (cur && cur.classList.contains('ph-fc') && !P.sheet) { bpFlowGo(Number(cur.dataset.i) + (b === 'right' ? 1 : -1)); break; }
        bpMove(b);
        break;
      case 'up': case 'down': bpMove(b); break;
      case 'a':
        if (!cur) { bpLight(true); break; }
        if (cur.matches('input')) { cur.focus(); break; }
        cur.click();
        break;
      case 'b': bpBack(); break;
      case 'x': case 'y': {
        if (P.sheet) break;
        const id = bp.menu ? '' : (cur && cur.dataset.id && (cur.dataset.bp === 'focus' || cur.dataset.bp === 'game') ? cur.dataset.id : bp.game || (bpTabKey() === 'home' ? bp.focus : ''));
        if (bp.menu) bpBack(); else if (id) bpMenu(id);
        break;
      }
      case 'lb': case 'rb': if (!bp.game && !bp.menu && !P.sheet) bpTab((bp.tab + (b === 'rb' ? 1 : BP_TABS.length - 1)) % BP_TABS.length); break;
      case 'menu': if (P.sheet) closeSheet(); bpTab(bpTabOf('settings')); break;
    }
    return true;
  }
  // The next covers of a long grid, once it's scrolled near its end.
  function bpMore(n) {
    if (!bp || n.scrollTop + n.clientHeight < n.scrollHeight - n.clientHeight) return;
    const k = bpTabKey();
    if (bp.game || (k !== 'library' && k !== 'catalog') || bp.n >= bpGrid().length) return;
    bp.n += BP_STEP;
    bpDraw();
  }
  // ---------- in and out ----------
  // Turning the screen happens behind a dark cover: it fades in, the window turns (or a moment passes
  // with nothing to turn) and settles at its new size, and only then is the next layout drawn and
  // shown. Nothing is ever seen half-turned or drawn for the wrong shape.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function settle(landscape, idle) {
    return new Promise((done) => {
      const t0 = performance.now();
      let w = innerWidth, h = innerHeight, moved = 0;
      const right = () => landscape == null || (landscape ? innerWidth > innerHeight : innerWidth <= innerHeight);
      const step = (now) => {
        if (innerWidth !== w || innerHeight !== h) { w = innerWidth; h = innerHeight; moved = now; }
        // After a turn, a short quiet (the bars can still come or go); with no turn, a little longer.
        const quiet = now - (moved || t0) > (moved ? 160 : idle);
        if ((quiet && right()) || now - t0 > 1600) return done();
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }
  window.screenSettle = settle;
  // While Big Picture is open, the phone layout under it is out of reach: no focus, no taps, and
  // screen readers don't list its menu and pages as if they were on screen.
  // On an iPhone it's taken off the page too: its hundred covers stayed decoded and its layers stayed
  // with the graphics chip the whole time Big Picture covered them. Where each tab was scrolled to is
  // put back by hand.
  const underAt = new Map();
  function under(on) {
    for (const x of [$('.ph-base', el.ui), el.mini, el.nav, el.sp, el.so, el.gp, el.edge]) if (x) x.inert = on;
    if (IOS) {
      if (on) for (const v of $$('.ph-view', el.pager)) underAt.set(v, v.scrollTop);
      root.classList.toggle('ph-under', on);
      if (!on) { for (const [v, y] of underAt) v.scrollTop = y; underAt.clear(); }
    }
    // Back from Big Picture: what's under the page on top stays out of reach.
    if (!on) hideUnder();
  }
  async function bpEnter(byPad) {
    if (bp) return;
    // iPhone: its own tab bar stays away while the pages under Big Picture close.
    iosBar.hold = true;
    if (!P.on) enter();
    if (P.sheet) closeSheet();
    if (P.search) closeSearch();
    if (P.stack.length) closeGame(true);
    closeSub(true);
    bp = { tab: 0, focus: '', game: '', menu: '', f: '', sf: '', con: '', q: '', n: BP_STEP, pad: !!byPad || padHere(), byPad: !!byPad, kind: S.padKind, busy: 'in' };
    iosBar.hold = false;
    frameSync();
    const box = document.createElement('div');
    box.className = 'ph-bp cover';
    box.innerHTML = '<div class="ph-bpbg"></div><i class="sc1"></i><i class="sc2"></i><div class="ph-bpin"></div>';
    box.addEventListener('pointerdown', bpFlowDown, { passive: true });
    // Under the start-up screen, when it's still up.
    el.ui.insertBefore(box, el.boot);
    Object.assign(el, { bp: box, bpbg: box.firstChild, bpin: box.lastChild });
    // Coming in plays the start-up sound, as the TV-style Big Picture does, not a pick.
    bpSound('boot');
    if (pref.haptics() && S.os === 'android') invoke('android_haptic', { kind: 'tap' }).catch(() => {});
    if (!still()) await wait(200);
    if (!bp || el.bp !== box) return;
    root.classList.add('ph-bpon');
    under(true);
    // Sideways, with the system's bars hidden, behind the cover. The window still reaches under the
    // camera hole (phone: true), as the phone layout's does, so no black strip runs down that side.
    invoke('android_orientation', { landscape: true }).catch(() => {});
    invoke('android_edges', { phone: true, light: false }).catch(() => {});
    iosTurn(true);
    if (S.os === 'android' || IOS) await settle(true, 220);
    if (!bp || el.bp !== box) return;
    await syncInsets();
    bp.busy = '';
    box.classList.remove('cover');
    bpDraw();
    psWatch(true);
  }
  async function bpLeave() {
    if (!bp || bp.busy === 'out') return;
    const box = el.bp;
    bp.busy = 'out';
    psWatch(false);
    if (P.sheet) closeSheet();
    // Big Picture's own things fade first; the dark stays while the phone turns back.
    box.classList.add('cover', 'out');
    if (!still()) await wait(190);
    // iPhone: its own tab bar comes back once the screen has turned, not over the dark cover.
    iosBar.hold = true;
    bpDone();
    el.bp = el.bpbg = el.bpin = null;
    box.lastChild.innerHTML = '';
    invoke('android_orientation', { landscape: false }).catch(() => {});
    iosTurn(false);
    // The bars back as the phone layout has them (applyLook sets them when the theme is new to it).
    delete root.dataset.theme;
    applyLook();
    if (S.os === 'android' || IOS) await settle(null, 480);
    iosBar.hold = false;
    frameSync();
    await syncInsets();
    under(false);
    refresh();
    root.classList.remove('ph-bpon');
    if (still() || !box.animate) return box.remove();
    box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-out', fill: 'forwards' }).onfinish = () => box.remove();
  }
  // Big Picture style changed from here: Phone stays; Full (the big-screen one, tv.js) comes up over
  // this one, which then goes without turning the phone back first.
  async function bpStyleSwap() {
    const full = pref.bpStyle() !== 'full';
    buzz();
    await save('bp_style', full ? 'full' : 'phone');
    if (!bp || !full) return bp ? bpDraw() : drawSettings();
    const box = el.bp;
    bp.busy = 'out';
    psWatch(false);
    await toTV();
    bpDone();
    el.bp = el.bpbg = el.bpin = null;
    if (box) box.remove();
    under(false);
    root.classList.remove('ph-bpon');
  }
  // The last controller gone: back to the phone layout, if a controller is what opened it.
  function bpPadGone() {
    if (bp && bp.byPad && !S.settings.start_in_tv) bpLeave();
  }
  // Android's Back: a step back, and from Home out of Big Picture (or, when it's how the launcher
  // opens, out of the way like any app).
  function bpSysBack() {
    if (psStir()) return;
    if (bpBack()) return;
    if (S.settings.start_in_tv) invoke('android_to_back').catch(() => {});
    else bpLeave();
  }
  // ---------- the screensaver ----------
  // Settings, Screensaver (ui.tv_saver, shared with the full Big Picture mode: '' off, or '5', '10' or
  // '30' minutes). After that long with nothing pressed or touched, the phone's Big Picture shows the
  // art of the player's games full screen, one after another, with its logo, when it was last played
  // and the time. Any button, key or touch brings back the page as it was, and does nothing else.
  // Only 4K pictures (at least 3840 wide, checked as each loads), as in the full one: the website's 4K
  // copies, or a background the player set themselves. Never while a game runs or a sheet is up. Still,
  // and without fades, in Optimization Mode or where motion is reduced.
  const PS = { el: null, list: [], i: -1, run: 0, timer: 0, tick: 0, check: 0, at: Date.now(), tried: -1 };
  const PS_MIN = 3840, PS_MAX = 12, PS_EACH = 20000;
  const psMins = () => (['5', '10', '30'].includes(ui().tv_saver) ? Number(ui().tv_saver) : 0);
  const psPic = (a) => (!a ? '' : /^local:/.test(a.hero || '') ? a.hero : a.project_hero_4k || a.hero_4k || '');
  // The player's games, last played first, then popular ones from the Catalog in a new order each
  // time, 12 in all. [{ a, lib, pic }]
  function psList(rand = Math.random) {
    const out = [], seen = new Set();
    const libs = Object.values(S.library).sort((x, y) => (y.last_played || 0) - (x.last_played || 0) || (y.installed_at || 0) - (x.installed_at || 0));
    for (const g of libs) {
      const a = appOf(g.id) || libApp(g), pic = psPic(a);
      if (a && pic && !seen.has(a.id)) { seen.add(a.id); out.push({ a, lib: g, pic }); }
    }
    const more = pool().filter((a) => !seen.has(a.id) && !S.library[a.id] && psPic(a)).sort((x, y) => (y.downloads || 0) - (x.downloads || 0)).slice(0, 30);
    for (let i = more.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [more[i], more[j]] = [more[j], more[i]]; }
    for (const a of more) out.push({ a, lib: null, pic: psPic(a) });
    return out.slice(0, PS_MAX);
  }
  const psRunning = () => !!(S.running && S.running.size);
  const psMay = () => !!bp && !bp.busy && psMins() > 0 && !psRunning() && !P.sheet && !document.hidden && !document.querySelector('.scrim');
  // A picture loaded and decoded, or null when it doesn't load or is under 3840 wide.
  function psLoad(pic) {
    return new Promise((done) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => (im.decode ? im.decode() : Promise.resolve()).catch(() => {}).then(() => done(im.naturalWidth >= PS_MIN ? im : null));
      im.onerror = () => done(null);
      im.src = media(pic);
    });
  }
  // The next one that loads, taking out the ones that don't. -> { item, im } or null.
  async function psPick(run) {
    while (PS.list.length) {
      const k = (PS.i + 1) % PS.list.length, item = PS.list[k];
      const im = await psLoad(item.pic);
      if (run !== PS.run) return null;
      if (im) { PS.i = k; return { item, im }; }
      PS.list.splice(k, 1);
      if (k <= PS.i) PS.i--;
    }
    return null;
  }
  const psClock = () => new Date().toLocaleTimeString(document.documentElement.lang || undefined, { hour: 'numeric', minute: '2-digit' });
  function psShow(item, im) {
    const box = PS.el, calm = still();
    const pics = box.querySelector('.ps-pics');
    im.className = 'ps-pic' + (calm ? '' : PS.i % 2 ? ' drift r' : ' drift');
    im.alt = '';
    const old = [...pics.children];
    pics.append(im);
    if (calm) old.forEach((x) => x.remove());
    else setTimeout(() => old.forEach((x) => x.remove()), 1300);
    const a = item.a, info = box.querySelector('.ps-info');
    const when = item.lib && item.lib.last_played ? tf('Played {when}', { when: ago(item.lib.last_played) }) : '';
    const line = when ? esc(when) : consoleHTML(a);
    const fill = () => {
      info.innerHTML = `${logoOf(a) ? `<img class="ps-logo" src="${esc(media(logoOf(a)))}" alt="">` : `<b class="nm" dir="auto">${esc(a.name)}</b>`}${line ? `<p dir="auto">${line}</p>` : ''}`;
      const logo = info.querySelector('.ps-logo');
      if (logo) logo.onerror = () => logo.replaceWith(Object.assign(document.createElement('b'), { className: 'nm', textContent: a.name }));
      info.classList.remove('swap');
    };
    if (calm || !info.childElementCount) fill(); else { info.classList.add('swap'); setTimeout(() => { if (PS.el === box) fill(); }, 450); }
    box.querySelector('.ps-dots').innerHTML = PS.list.length > 1 ? PS.list.map((x, k) => `<i class="${k === PS.i ? 'on' : ''}"></i>`).join('') : '';
  }
  async function psOpen() {
    if (PS.el || !psMay()) return false;
    const run = ++PS.run;
    PS.list = psList();
    PS.i = -1;
    const first = await psPick(run);
    if (!first || run !== PS.run || !psMay()) return false;
    const box = document.createElement('div');
    box.className = 'ph-saver' + (still() ? '' : ' in');
    box.setAttribute('role', 'presentation');
    box.innerHTML = `<div class="ps-pics"></div><div class="ps-shade"></div><div class="ps-clock"></div><div class="ps-info"></div><div class="ps-wake">${bp.pad ? glyph('a') : ''}<span>${esc(t('Press any button'))}</span></div><div class="ps-dots"></div>`;
    PS.el = box;
    el.bp.append(box);
    psShow(first.item, first.im);
    const clk = box.querySelector('.ps-clock');
    clk.textContent = psClock();
    PS.tick = setInterval(() => { clk.textContent = psClock(); }, 15000);
    if (box.classList.contains('in')) requestAnimationFrame(() => requestAnimationFrame(() => box.classList.remove('in')));
    const step = async () => {
      if (run !== PS.run) return;
      if (document.hidden) { PS.timer = setTimeout(step, 5000); return; }
      const next = await psPick(run);
      if (run !== PS.run) return;
      if (next) psShow(next.item, next.im);
      PS.timer = setTimeout(step, PS_EACH);
    };
    PS.timer = setTimeout(step, PS_EACH);
    return true;
  }
  // -> whether it was up.
  function psClose() {
    PS.run++;
    clearTimeout(PS.timer);
    clearInterval(PS.tick);
    const box = PS.el;
    if (!box) return false;
    PS.el = null;
    PS.list = [];
    if (still() || !box.animate) box.remove();
    else box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-out', fill: 'forwards' }).onfinish = () => box.remove();
    return true;
  }
  // Anything the player does counts: a button (bpPad), a key, a touch.
  function psStir() {
    PS.at = Date.now();
    return psClose();
  }
  // Every 10 seconds while the phone's Big Picture is up: up once nothing has been pressed for the time
  // picked (once each time it's left alone), down when a game starts or a sheet opens.
  function psWatch(on) {
    clearInterval(PS.check);
    PS.check = 0;
    PS.at = Date.now();
    if (!on) { psClose(); return; }
    PS.check = setInterval(() => {
      if (PS.el) { if (!bp || psRunning() || P.sheet) psClose(); return; }
      if (!psMay() || PS.at === PS.tried || Date.now() - PS.at < psMins() * 60000) return;
      PS.tried = PS.at;
      psOpen();
    }, 10000);
  }
  // A touch or key while it's up only wakes it (nothing under it is pressed).
  for (const type of ['pointerdown', 'keydown', 'wheel']) {
    document.addEventListener(type, (e) => {
      if (!bp) return;
      if (PS.el && !(type === 'keydown' && e.key === 'F11')) { e.preventDefault(); e.stopImmediatePropagation(); }
      psStir();
    }, { capture: true, passive: false });
  }
  window.phoneSaver = { open: psOpen, close: psClose, list: psList };

  window.phoneBp = { enter: bpEnter, leave: bpLeave, on: () => !!bp, pad: bpPad, padGone: bpPadGone, back: bpSysBack };
  // A game's page, from a handheld's second screen (second.js).
  // A tap on the second screen. A sheet open goes first. Its own page with a menu or a profile over it:
  // take those off, with no new step back.
  window.phoneBp.game = (id) => {
    if (!bp || bp.busy) return;
    if (P.sheet) closeSheet();
    if (bp.game !== id) { bp.player = ''; return bpGame(id); }
    if (!bp.menu && !bp.player) return;
    buzz('back');
    bpTurn('back', () => { Object.assign(bp, { player: '', menu: '', f: '' }); bpDraw(); });
  };
  // A keyboard works as a controller: arrows, Enter, Escape, Q and E for the sections.
  addEventListener('keydown', (e) => {
    if (!bp || e.ctrlKey || e.altKey || e.metaKey || (e.target.closest && e.target.closest('input,textarea'))) return;
    const n = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', ' ': 'a', Escape: 'b', Backspace: 'b', q: 'lb', e: 'rb', PageUp: 'lb', PageDown: 'rb', x: 'x', y: 'y' }[e.key];
    if (!n) return;
    e.preventDefault();
    e.stopPropagation();
    // The D-pad's second arrival as an arrow key (tv.js padKeyTwin).
    if (window.padKeyTwin && window.padKeyTwin(e, n)) return;
    bpPad(n);
  }, true);

  // ---------- in and out ----------
  function enter() {
    if (P.on) return;
    P.on = true;
    document.body.classList.add('phone-on');
    root.hidden = false;
    root.innerHTML = `<div class="ph-ui"><div class="ph-base"><div class="ph-pager"></div></div>
      <button type="button" class="ph-mini ph-glassy ph-press"></button><nav class="ph-nav ph-glassy" aria-label="${esc(t('Sections'))}"></nav>
      <div class="ph-hub"></div><div class="ph-sp"></div><div class="ph-so"></div><div class="ph-gp"></div>
      <div class="ph-edgehint">${ic('back', 's')}</div><div class="ph-scrim"></div><div class="ph-sheet"></div>
      <div class="ph-safe-t"></div><div class="ph-safe-s"></div><div class="ph-boot" hidden></div></div>`;
    const q = (s) => $(s, root);
    el = { ui: q('.ph-ui'), pager: q('.ph-pager'), nav: q('.ph-nav'), mini: q('.ph-mini'), sp: q('.ph-sp'), so: q('.ph-so'), gp: q('.ph-gp'), hub: q('.ph-hub'), edge: q('.ph-edgehint'), scrim: q('.ph-scrim'), sheet: q('.ph-sheet'), boot: q('.ph-boot') };
    Object.assign(P, { stack: [], subs: [], search: false, sheet: false, src: null });
    invoke('android_orientation', { landscape: false }).catch(() => {});
    iosTurn(false);
    if (IOS) safeAsk();
    applyLook();
    // The frame gets the theme's colours each time the layout opens: applyLook only tells it of a
    // theme that's new to the page, and the page can already be marked with it by then.
    if (IOS) iosLook(pref.theme());
    fit();
    syncInsets();
    // Back from the big-screen Big Picture: a Fold closed while it was up is a phone again.
    devAsk();
    if (window.hookAndroidBack) window.hookAndroidBack();
    buildPager();
    drawNav();
    // iPhone: its own tab bar is back with the layout (it stepped aside for the big-screen Big Picture).
    iosBar.hold = false;
    frameSync();
    drawMini();
    drawHub();
    paneFill();
    filesCheck();
    // Easy Setup's last look, for the game pages (a new look waits until something needs one).
    if (CP.files === null) setTimeout(() => cpLoad(false), 3000);
    if (!P.booted) boot();
    if (pcOn()) setTimeout(() => pcLoad(), 4000);
  }
  function leave() {
    P.on = false;
    iosBar.hold = false;
    bpDone();
    // What comes next (the big-screen Big Picture) sizes itself to the page as it finds it. The page
    // keeps its scale: one changed in the same moment the screen turns left the old scale drawn over
    // the new page's size on an iPhone, and Big Picture stopped short of the right and bottom edges.
    if (IOS) barDrop();
    document.body.classList.remove('phone-on');
    document.body.style.removeProperty('--ph-toast');
    root.hidden = true;
    root.innerHTML = '';
    delete root.dataset.theme;
    el = {};
    // Big Picture mode is full screen and keeps clear of the camera hole.
    if (S.os === 'android') invoke('android_edges', { phone: false, light: false }).catch(() => {});
  }
  // Big Picture mode, for a controller (or picked in Settings). It closes this layout as it opens.
  // iPhone: its own tab bar stays away from this moment on. The prompt closing would bring it
  // back for the moment the big-screen one takes to come up.
  const toTV = () => { iosBar.hold = true; frameSync(); return window.startTV && window.startTV(); };
  window.startPhone = enter;
  window.phoneLeave = leave;
  window.phoneOn = () => P.on;
  window.phoneBack = back;
  // Whether a controller's button press should switch to Big Picture mode (Settings, here).
  window.phonePadTv = () => pref.padMode() === 'bp';

  // ---------- a controller in the phone layout ----------
  // A controller's press while the phone layout is up (tv.js). Ask: a prompt to switch to the
  // controller view or keep this one. Controller View: Big Picture. Phone View: the controller moves a
  // highlight around this layout, as in Big Picture (the d-pad, A, B, LB and RB for the tabs).
  const padWant = () => P.padChoice || pref.padMode();
  function phonePad(b) {
    if (!P.on) return false;
    if (P.asking) return padNav(b);
    const want = padWant();
    if (b === 'menu-hold' && want !== 'bp') return true;
    if (want === 'bp') { toTV(); return true; }
    if (want === 'ask') { padAsk(); return true; }
    return padNav(b);
  }
  // Android tells the page about a controller once a button on it is pressed. An iPhone does the
  // same for one that was on before the launcher opened, and tells of one turned on later at once.
  function phonePadHello() {
    if (!P.on || P.asking) return;
    // iPhone: Big Picture opened by hand is already the controller's view, so there's nothing to ask.
    if (IOS && bp) return;
    const want = padWant();
    if (want === 'bp') toTV();
    else if (want === 'ask') padAsk();
  }
  function padAsk() {
    if (P.asking) return;
    P.asking = true;
    P.padKeep = false;
    buzz('open');
    sheet(`<span class="ph-ei" style="margin:10px 0 6px">${ic('pad')}</span><h2 class="ph-disp">${esc(t('Controller Connected'))}</h2>
      <p class="ph-mut" style="line-height:1.5;margin:8px 0 18px">${esc(t('Switch to the controller view, made for playing from the couch, or keep the phone view and move around it with your controller.'))}</p>
      <button type="button" class="ph-btn pri wide ph-press" data-close="1" data-act="pad-bp">${ic('tv', 's')}${esc(t('Switch to Controller View'))}</button>
      <button type="button" class="ph-btn sec wide ph-press" data-close="1" data-act="pad-phone" style="margin-top:10px">${ic('phone', 's')}${esc(t('Keep Phone View'))}</button>
      <div class="ph-srow" style="margin-top:14px"><span class="ph-col ph-grow"><b>${esc(t('Remember My Choice'))}</b><small>${esc(t('You can change it in Settings.'))}</small></span>${sw('padkeep', false)}</div>`);
    // The controller moves around the prompt from its first button.
    requestAnimationFrame(() => padNav('start'));
  }
  // Where the controller is now: the sheet when one is up, else the page on top, and the tabs.
  // LB and RB change tabs while the tabs are what's on screen. Side by side, a game's page sits beside
  // them, so they still change.
  function padTabs() { return !P.sheet && !(P.panes < 2 && P.stack.length) && !P.subs.length && !P.search; }
  function padScope() {
    if (P.sheet) return [el.sheet];
    const page = topPage() || $('#ph-v-' + P.tab, root);
    // Pages side by side: the game's page beside the list, and the player's corner, are on screen too.
    const side = P.panes > 1 && P.stack.length ? el.gp : null;
    const hub = hubShown() ? el.hub : null;
    return [page, side, hub, el.nav, el.mini].filter(Boolean);
  }
  // On screen and can be seen (the Back button on a page beside the list is kept in place, hidden).
  const padSeen = (b) => b.offsetParent && !b.closest('[hidden]') && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden';
  const padItems = () => padScope().flatMap((sc) => [...sc.querySelectorAll('button:not(:disabled),input,[data-open],a[href]')]).filter(padSeen);
  function padLight(b) {
    for (const x of root.querySelectorAll('.ph-padon')) if (x !== b) x.classList.remove('ph-padon');
    if (!b) return;
    b.classList.add('ph-padon');
    padShow(b);
  }
  // Into view: each row or page around it that scrolls (and only those, never the pages side by
  // side), clear of the bars over the page.
  function padShow(b) {
    const how = still() ? 'auto' : 'smooth', r = b.getBoundingClientRect();
    for (let n = b.parentElement; n && n !== root; n = n.parentElement) {
      const cs = getComputedStyle(n), box = n.getBoundingClientRect();
      if (/auto|scroll/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 2) {
        const dx = r.left < box.left + 16 ? r.left - box.left - 16 : r.right > box.right - 16 ? r.right - box.right + 16 : 0;
        if (dx) n.scrollBy({ left: dx, behavior: how });
      }
      if (/auto|scroll/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 2) {
        const top = box.top + 96, bottom = box.bottom - 120;
        const dy = r.top < top ? r.top - top : r.bottom > bottom ? Math.min(r.bottom - bottom, r.top - top) : 0;
        if (dy) n.scrollBy({ top: dy, behavior: how });
        break;
      }
    }
  }
  function padNav(b) {
    root.classList.add('ph-padnav');
    const all = padItems(), cur = all.find((x) => x.classList.contains('ph-padon'));
    if (b === 'start' || !cur) {
      if (b !== 'start' && !['up', 'down', 'left', 'right'].includes(b)) return true;
      padLight(all.find((x) => !x.closest('.ph-nav')) || all[0]);
      return true;
    }
    switch (b) {
      case 'up': case 'down': case 'left': case 'right': {
        // The page first, then the tabs once the page has nothing more that way (they float over it).
        const side = (x) => !!x.closest('.ph-nav,.ph-mini'), r = cur.getBoundingClientRect();
        const next = (!side(cur) && bpNext(all.filter((x) => !side(x)), cur, r, b)) || bpNext(all, cur, r, b);
        if (next) { buzz('tick'); padLight(next); break; }
        // Nothing more that way: a long page scrolls a step, else a soft bump.
        const sc = cur.closest('.ph-view,.ph-gp,.ph-sp,.ph-so,.ph-sheet');
        if (sc && (b === 'up' || b === 'down') && sc.scrollHeight > sc.clientHeight + 2) sc.scrollBy({ top: (b === 'down' ? 1 : -1) * sc.clientHeight * 0.6, behavior: still() ? 'auto' : 'smooth' });
        else buzz('bump');
        break;
      }
      case 'a': if (cur.matches('input')) cur.focus(); else cur.click(); setTimeout(() => padLight(padItems().find((x) => x.classList.contains('ph-padon')) || null), 0); break;
      case 'b': if (P.asking) { closeSheet(); P.asking = false; P.padChoice = P.padChoice || 'phone'; } else back(); requestAnimationFrame(() => padNav('start')); break;
      case 'x': case 'y': { const id = cur.dataset.open || cur.dataset.id; if (id && appOf(id) && !P.sheet) menuSheet(id); requestAnimationFrame(() => padNav('start')); break; }
      case 'lb': case 'rb': {
        if (!padTabs()) break;
        const tabs = pref.tabs(), i = tabs.indexOf(P.tab);
        buzz('tab');
        go(tabs[(i + (b === 'rb' ? 1 : tabs.length - 1)) % tabs.length]);
        requestAnimationFrame(() => padNav('start'));
        break;
      }
      // Menu: straight to the controller view.
      case 'menu': toTV(); break;
    }
    return true;
  }
  window.phonePad = phonePad;
  window.phonePadHello = phonePadHello;

  // iOS: whether a game was in the Library before it was sent, noted as its job starts: the core
  // adds it the moment the store opens, so by the end the Library can't tell a first Get from an
  // update or Get Again.
  const iosHad = {};
  function iosJob(p) {
    if (!(p.id in iosHad)) iosHad[p.id] = !!S.library[p.id];
    if (!['done', 'error', 'cancelled'].includes(p.phase)) return;
    const first = !iosHad[p.id];
    delete iosHad[p.id];
    if (p.phase === 'done') { buzz('ok'); iosSent(p.id, first); }
  }
  // Keep the pages current while things happen elsewhere.
  const phases = {};
  onInstall(({ payload: p }) => {
    if (!P.on || !p) return;
    const same = phases[p.id] === p.phase;
    phases[p.id] = p.phase;
    // Sent to the store, which is all that's known: said so, with nothing lit up as installed.
    if (hands()) iosJob(p);
    else if (p.phase === 'done') {
      P.just = p.id; buzz('ok'); setTimeout(() => { P.just = ''; }, 2000);
      // The library isn't read again yet: a game missing from it was installed for the first time.
      if (!S.library[p.id] && !P.sheet) easySheet(p.id);
    }
    // The launcher's own listener (app.js) updates the numbers first.
    if (same && p.phase === 'download') return setTimeout(() => tick(p.id), 0);
    soon();
  });
  T.event.listen('game', () => soon());
  // New unlocks or a new list for a game whose achievements are showing.
  T.event.listen('ach-changed', ({ payload }) => {
    const id = payload && idOnPage(payload.game), AT = achAT();
    if (!id || !AT || AT.A.games[id] === undefined) return;
    invoke('ach_game', { id, fresh: false }).then((r) => { AT.A.games[id] = r; soon(); }, () => {});
  });
  // A copy made or sent after a game: the Saves tab reads the numbers again.
  for (const ev of ['saves', 'save-sync']) T.event.listen(ev, () => { S.savesAll = null; soon(); });
  // A copy went up or came down: what's in the cloud is asked for again.
  T.event.listen('save-sync', ({ payload }) => {
    const ph = payload && payload.phase;
    if (ph === 'up' || ph === 'down') CL.moved = true;
    else if (ph === 'idle' && CL.moved && CL.list) { CL.moved = false; CL.at = 0; soon(); }
  });
  // Back from Android's settings page: All files access may have just been allowed.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && P.on) filesCheck(); });
  // iOS stops the page while another app is in front (the store installing a game, the browser at
  // sign-in), and the frame says when the launcher is back (plugins/ios-frame calls this). What
  // may have changed meanwhile is read again and painted over what's there, so nothing blinks.
  const IOS_LOOK_EVERY = 10 * 60e3;
  async function iosResumed() {
    if (!P.on) return;
    // A sign-in waiting on the browser is asked about now, not at its next turn (account.js).
    if (window.signInAskNow) window.signInAskNow();
    if (P.fts != null) ftsDraw();
    periodicSync();
    try { await refreshState(); } catch (e) { /* the next look */ }
    soon();
    // The list and the games' updates, once they've had time to change. Quietly: the Library's
    // Updates count says what was found.
    if (Date.now() - (S.updLookedAt || 0) < IOS_LOOK_EVERY) return;
    S.updLookedAt = Date.now();
    await loadCatalog(false);
    await checkUpdates(false, true);
    soon();
  }
  if (IOS) window.iosResumed = iosResumed;
  window.phoneRefresh = soon;
})();
