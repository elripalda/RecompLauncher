// iPhone and iPad: games installed and played inside the launcher (src-tauri/src/ios_games.rs).
// What the phone layout and Big Picture share for it: whether games can be signed here, the set-up
// that gets the certificate, Play, and how the last game went. Each layout draws it its own way
// (phone.js, tv.js). On every other system this file does nothing.
//
// iOS only opens an app signed with the player's own Apple ID. AltStore or SideStore signed the
// launcher that way as it installed it, and hands its certificate over when the player says so.
// Whoever signed the launcher on a computer picks the certificate's file instead.
(() => {
  'use strict';
  if (window.__RL_OS__ !== 'ios') return;
  const T = window.__TAURI__;
  const STORES = { altstore: 'AltStore', sidestore: 'SideStore' };
  // The core's two answers that mean "set games up first" (ios_games.rs), and the one for a game
  // whose files didn't come back with the iPhone's backup.
  const FIRST = 'Set up games on this device first.';
  const AGAIN = 'Games need setting up again on this device.';
  const GONE = 'This game\'s files aren\'t on this device anymore. Get it again: your saves are still here.';
  const said = (e) => String((e && e.message) || e || '');
  const ask = (cmd, args) => T.core.invoke('ios_games', { cmd, args: args || {} });

  // at: '' (nothing going on), 'store' (the store was opened), 'test' (a certificate is being tried),
  // 'no' (it didn't work: why). how: what signed the launcher, picked by the player when it can't be
  // read ('' while they're asked, null before that: a store that's here on its own is taken for it).
  // want: the game to get or play once it's set up. again: the certificate it had stopped working.
  // redo: the player is setting it up once more, with one that works.
  const G = { st: null, at: '', why: '', how: null, want: null, again: false, redo: false, asked: 0 };
  // The game the player is coming back from ({ id, big: was it started in Big Picture }): the launcher
  // opens again where Play was pressed. Kept half a day, so one left for good isn't gone back to.
  const FROM = 'ios-from';
  const HALF_DAY = 12 * 3600e3;
  const from = { id: '', big: false };
  try {
    const f = JSON.parse(localStorage.getItem(FROM) || 'null');
    localStorage.removeItem(FROM);
    if (f && f.id && Date.now() - f.at < HALF_DAY) Object.assign(from, { id: String(f.id), big: !!f.big });
  } catch (e) { /* it opens on Home */ }
  // The phone layout and the big-screen Big Picture, each with its own way to show things: { up() (is it
  // the one on the screen), big() (is it Big Picture), open(), close(), paint() (the set-up), tell(what) (a
  // message with buttons), pick(id, tag) (which store installs, in an app without the games part),
  // resume(id) (back on a game's page) }.
  const layouts = [];
  const shown = () => layouts.find((l) => l.up());

  // ---------- what the layouts ask ----------
  // The store the player picked in Settings to install with. None: the launcher does it itself.
  const store = () => { const k = ((S.settings || {}).ui || {}).ios_get; return STORES[k] ? k : ''; };
  const noPart = () => !!G.st && G.st.part === false;
  // Get hands games to a store: picked in Settings, or an app built without the games part.
  const hands = () => !!store() || noPart();
  const ready = () => !!G.st && G.st.certificate === true && !G.again;
  // What signed the launcher, as far as it's known.
  const signer = () => { const st = G.st || {}; return STORES[st.store] ? st.store : G.how !== null ? G.how : STORES[st.guess] ? st.guess : ''; };

  function redraw() {
    const l = shown();
    if (l) l.paint();
  }

  // Whether the set-up is part way (waiting for the store, or saying what went wrong).
  const going = () => !!G.at || G.redo || !!G.how;

  async function look() {
    try { G.st = await ask('status'); } catch (e) { /* asked again the next time it matters */ }
    return G.st;
  }

  // ---------- the set-up ----------
  const WHY = {
    store: () => tf('{store} didn\'t open. Check that it\'s on this {device} and up to date, then try again.', { store: STORES[signer()] || 'AltStore', device: window.iosDevice }),
    password: () => t('That password doesn\'t open the certificate. Try again.'),
    team: () => t('That certificate belongs to another Apple ID than the one RecompLauncher was signed with. Use the same one.'),
    'bad-certificate': () => (signer() === 'own' || !signer() ? t('iOS doesn\'t accept that certificate for this app. Use the one RecompLauncher was signed with.')
      : tf('iOS doesn\'t accept that certificate. Refresh RecompLauncher in {store}, then connect it again.', { store: STORES[signer()] })),
    back: () => tf('{store} hasn\'t sent anything back yet. Open it again and press Export.', { store: STORES[signer()] || 'AltStore' }),
  };
  const until = () => (G.st && G.st.until ? new Date(G.st.until * 1000).toLocaleDateString(curLocale(), { year: 'numeric', month: 'long', day: 'numeric' }) : '');
  // One line for Settings.
  const line = () => (!G.st ? '' : !G.st.certificate ? t('Not set up yet') : G.again ? t('Needs setting up again') : until() ? tf('Ready until {date}', { date: until() }) : t('Ready'));

  // What the set-up shows now: { title, text, steps, wait, ok, no, acts: [[act, label, main]] }. `acts`
  // go to `act` below. A layout adds its own way out (Not Now, Later).
  function view() {
    const by = signer();
    const no = G.at === 'no' ? (WHY[G.why] || WHY['bad-certificate'])() : '';
    if (ready() && !G.redo && G.at !== 'no' && G.at !== 'test') {
      return { title: t('Games Install Right Here'), text: t('Every game you get goes inside RecompLauncher and opens from here. Get as many as you like.'),
        ok: line(), acts: [['check', t('Test It')], ['redo', t('Set Up Again')]] };
    }
    if (G.at === 'test') return { title: t('Testing…'), text: t('Signing something small to see that iOS takes it.'), wait: true, acts: [] };
    if (G.at === 'store') {
      return { title: tf('Waiting for {store}…', { store: STORES[by] }), text: tf('Press Export in {store} and you\'re brought right back here.', { store: STORES[by] }), wait: true, acts: [['store', tf('Open {store} Again', { store: STORES[by] })]] };
    }
    if (!by) {
      return { title: t('How Did You Install RecompLauncher?'), text: t('iOS only opens apps signed with your own Apple ID, so your games are signed the same way RecompLauncher was. This is asked once.'), no,
        acts: [['how:altstore', t('With AltStore'), true], ['how:sidestore', t('With SideStore')], ['how:own', t('With My Own Certificate')]] };
    }
    if (by === 'own') {
      return { title: t('Use Your Certificate'), text: tf('Pick the .p12 file RecompLauncher was signed with, then type its password. It stays on this {device} and signs your games here.', { device: window.iosDevice }), no,
        acts: [['pick', t('Choose the File'), true], ['how:', t('I Installed It Another Way')]] };
    }
    const s = STORES[by];
    return {
      title: G.again ? t('Set Up Games Again') : t('Let RecompLauncher Install Games'),
      text: G.again ? tf('The certificate your games were signed with stopped working. Refresh RecompLauncher in {store} first, then connect it again. Your games and saves stay.', { store: s })
        : tf('iOS only opens apps signed with your own Apple ID, and {store} did that for RecompLauncher. Connect it once and every game you get installs and opens right here.', { store: s }),
      no,
      steps: [tf('Press Connect {store}. It opens by itself.', { store: s }),
        by === 'altstore' ? t('It asks you to make up a password. Type anything: you won\'t need it again.') : t('It asks whether to export its certificate.'),
        t('Press Export. You\'re brought right back here.')],
      acts: [['store', tf('Connect {store}', { store: s }), true]].concat(G.st && G.st.store ? [] : [['how:', t('I Installed It Another Way')]]),
    };
  }

  function took(r) {
    G.at = r && r.ok ? '' : 'no';
    G.why = r && r.ok ? '' : (r || {}).why || '';
    if (r && r.ok) { G.again = false; G.redo = false; G.how = null; }
    return look().then(() => { redraw(); if (r && r.ok) carryOn(); });
  }
  // The game that was waiting for it, once the player has seen that it worked.
  function carryOn() {
    const w = G.want;
    if (!w) return;
    G.want = null;
    setTimeout(() => {
      const l = shown();
      if (l) l.close();
      if (w.play) play(w.id); else startInstall(w.id, undefined, w.tag || undefined);
    }, 1400);
  }

  async function act(k) {
    if (k.startsWith('how:')) { G.how = k.slice(4); G.at = ''; return redraw(); }
    if (k === 'redo') { G.redo = true; G.at = ''; return redraw(); }
    if (k === 'store') {
      G.at = 'store';
      G.asked = Date.now();
      redraw();
      const r = await ask('ask', { store: signer() }).catch(() => null);
      if (r && r.ok) return;
      G.at = 'no'; G.why = 'store';
      return redraw();
    }
    if (k === 'pick') {
      try {
        const words = { title: t('Certificate Password'), text: t('The one it was exported with.'), cancel: t('Cancel'), ok: t('Use Certificate') };
        return await took(await ask('pick', words));
      } catch (e) {
        if (!/cancel/i.test(said(e))) fail(e);
        return;
      }
    }
    if (k === 'check') {
      G.at = 'test';
      redraw();
      const r = await ask('check').catch(() => ({ ok: false }));
      if (!(r && r.ok)) G.again = true;
      await took(r);
      if (r && r.ok) toast(t('It works. Your games are ready to go.'));
    }
  }

  // Opens it over whichever layout is up. want: { id, tag, play } to go on with after.
  function setUp(want, again) {
    G.want = want || null;
    if (again) G.again = true;
    if (G.at !== 'store') G.at = '';
    look().then(redraw);
    const l = shown();
    if (l) l.open();
  }
  // Closed by the player: the game that waited for it isn't started later out of nowhere.
  function closed() {
    G.want = null;
    G.redo = false;
    if (G.at === 'store' || G.at === 'no') G.at = '';
  }

  // The store's answer: the core took the certificate from the link and tried it.
  T.event.listen('ios-certificate', ({ payload }) => { G.at = 'test'; took(payload || { ok: false }); });
  // Back from the store with nothing: it says so, once the answer has had its time to come in.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || G.at !== 'store') return;
    const at = G.asked;
    setTimeout(() => { if (G.at === 'store' && G.asked === at && !document.hidden) { G.at = 'no'; G.why = 'back'; redraw(); } }, 4000);
  });

  // ---------- Get ----------
  // Before a game is got (app.js startInstall): true to go on. With no certificate the set-up opens
  // and the game follows by itself.
  async function gate(id, tag) {
    if (!G.st) await look();
    if (store() || ready()) return true;
    if (!noPart()) { setUp({ id, tag }); return false; }
    // An app without the games part: a store installs them, asked for once.
    const l = shown();
    if (l) l.pick(id, tag);
    return false;
  }
  // An install or a start that stopped for want of a certificate opens the set-up, not a message.
  function needs(msg, want) {
    const m = said(msg);
    if (m !== FIRST && m !== AGAIN) return false;
    setUp(want, m === AGAIN);
    return true;
  }

  // ---------- Play ----------
  // The launcher closes and iOS opens it again as the game. Its cover stays on the screen until then,
  // so it reads as the game opening and not as the launcher going away.
  function cover(id) {
    const a = byId(id) || libApp(S.library[id]) || { name: id };
    const box = document.createElement('div');
    box.className = 'ios-start';
    const art = a.hero || a.cover ? `<img class="bg" src="${esc(media(a.hero || a.cover))}" alt="">` : '';
    const box2 = a.cover ? `<img class="cv" src="${esc(media(a.cover))}" alt="">` : '';
    box.innerHTML = `${art}<div class="in">${box2}<b dir="auto">${esc(a.name)}</b><span class="bar"><i></i></span><small>${esc(t('Starting…'))}</small></div>`;
    document.body.append(box);
    requestAnimationFrame(() => box.classList.add('on'));
    return () => { box.classList.remove('on'); setTimeout(() => box.remove(), 350); };
  }
  let starting = false;
  async function play(id) {
    if (starting || S.jobs[id]) return;
    starting = true;
    const off = cover(id);
    const l = shown();
    try { localStorage.setItem(FROM, JSON.stringify({ id, big: !!l && l.big(), at: Date.now() })); } catch (e) { /* it opens on Home */ }
    await words();
    try {
      await T.core.invoke('play', { id });
      // iOS closes the launcher in a moment. Should it not, the player isn't left on the cover.
      setTimeout(() => { off(); starting = false; }, 9000);
    } catch (e) {
      off();
      starting = false;
      try { localStorage.removeItem(FROM); } catch (e2) { /* nothing to take back */ }
      if (needs(e, { id, play: true })) return;
      if (said(e) === GONE) return tell({ id, title: t('Get It Again'), text: t(GONE), acts: [['get', t('Get Again'), true], ['', t('Not Now')]] });
      fail(e);
    }
  }

  // A message with its buttons: { id, title, text, more, acts: [[what, label, main]] }.
  function tell(what) {
    const l = shown();
    if (l) l.tell(what);
  }

  // ---------- after a game ----------
  // What a game says while it's on (the button back to the launcher, and how to get to it), kept
  // where the core finds it, in the player's language.
  function words() {
    const now = { back: t('Back to RecompLauncher'), hint: t('To come back to RecompLauncher, leave the game and open it again: a button takes you there.') };
    const had = ((S.settings || {}).ui || {}).ios_words || {};
    if (now.back !== had.back || now.hint !== had.hint) return saveUi({ ios_words: now }, true);
  }
  const TOO_SOON = 60;
  async function last() {
    let r = null;
    try { r = await ask('last'); } catch (e) { return; }
    if (!r || !r.game) return;
    try { await refreshState(); } catch (e) { /* the next look */ }
    render(true);
    redraw();
    if (r.how === 'ended') {
      if (r.secs >= 600 && window.askRun) setTimeout(() => window.askRun(r.game, r.secs), 1500);
      return;
    }
    const never = r.how === 'never';
    // The game's or iOS's own words, when there are any: they go under the launcher's.
    const text = never ? t('It closed before its first screen. Try it once more. If it does the same, get it again, or check its page for what it needs.')
      : r.secs < TOO_SOON ? t('It closed right after it started. It may be missing its game files: check its page for what it needs.')
        : t('It closed while you were playing. What you saved in the game is still there.');
    tell({ id: r.game, title: tf(never ? '{name} didn\'t start' : '{name} closed unexpectedly', { name: r.name || r.game }), text, more: r.error || '',
      acts: [['play', t('Play Again'), true], ...(never ? [['get', t('Get Again')]] : []), ['', t('OK')]] });
  }

  // ---------- a game's files ----------
  // The player's own copy, or anything else a game reads: picked in iOS's own file browser and put
  // in the game's folder. Answers whether any went in.
  async function addFiles(id) {
    try {
      const r = await ask('files', { game: id });
      const n = (r.names || []).length, name = (S.library[id] || {}).name || '';
      toast(n === 1 ? tf('{file} is with {name} now.', { file: r.names[0], name }) : tf('{n} files are with {name} now.', { n, name }));
      if (r.missed) toast(tn(r.missed, '1 file couldn\'t be copied.', '{n} files couldn\'t be copied.'), true);
      return n > 0;
    } catch (e) { if (!/cancel/i.test(said(e))) fail(e); }
    return false;
  }
  const showFiles = (id) => ask('show', { game: id }).then((r) => { if (!(r && r.ok)) toast(t('The Files app didn\'t open.'), true); }, fail);

  // Called once the launcher is up with its library read (app.js).
  async function start() {
    await look();
    render(true);
    redraw();
    const layout = await up();
    if (!layout) return;
    if (from.id && S.library[from.id]) layout.resume(from.id);
    setTimeout(last, 900);
  }
  // The layout on the screen once the start-up screen is over.
  async function up() {
    for (let i = 0; i < 150; i++) {
      const l = shown();
      if (l) return l;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    return null;
  }

  // The answers to iosTell's buttons.
  function told(k, id) {
    if (k === 'play') return play(id);
    if (k === 'get') return startInstall(id, undefined, (S.library[id] || {}).tag || undefined);
  }

  window.iosGames = { store, hands, ready, look, view, line, act, setUp, closed, gate, needs, play, told, addFiles, showFiles, start,
    noPart, going, from, layout: (l) => layouts.push(l) };
})();
