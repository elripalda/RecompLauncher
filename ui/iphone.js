'use strict';
// Settings > iPhone and iPad: puts RecompLauncher on the player's iPhone over the cable, signed with
// their own Apple ID, ready to play, and sends their own copies of games into the games on it. One
// page from start to end: which iPhone there is, its games and their files, signing in to Apple, and
// how far it is. Once this computer has met an iPhone with RecompLauncher on it, the same page is in
// the menu too, as My iPhone. The work is a program of its own (tools/iphone-install, iphone.rs).
(() => {
  const LOOK_MS = 2000;
  const st = () => (S.iphone = S.iphone || { phone: undefined, email: '', keep: true, busy: false, step: '', pct: 0, ask: null, done: null, error: '',
    games: undefined, gamesOf: '', again: false, queue: [], sending: null, asks: [], why: {} });
  const showing = () => S.view === 'iphone' || (S.view === 'settings' && S.setTab === 'iphone');
  window.iphoneMine = () => !!((S.settings || {}).ui || {}).iphone_mine;
  function mine() {
    if (window.iphoneMine()) return;
    saveUi({ iphone_mine: true }, true);
    renderSide();
  }
  // An order that couldn't be given: said on the page, which stops asking until Try Again.
  const order = (o) => invoke('iphone_order', { order: o }).catch((e) => { Object.assign(st(), { busy: false, ask: null, broken: t(String(e && e.message ? e.message : e)) }); draw(); });

  // What stopped it, as something the player can do about it.
  const WHY = {
    password: N_('Apple says the email or password isn\'t right. Check them and try again.'),
    'account-locked': N_('Apple has locked this Apple Account. Unlock it at iforgot.apple.com, then try again.'),
    'sign-in-again': N_('Sign in again to renew it.'),
    'too-many-ids': N_('Apple lets a free account set up ten new apps a week, and this one has used them. Try again in a few days.'),
    'too-many-apps': N_('Apple lets a free account keep three apps installed this way. Remove one from your iPhone, then try again.'),
    certificates: N_('This Apple Account has no room for another certificate. Try again and pick one to replace.'),
    busy: N_('Apple\'s servers are turning sign-ins away right now. Wait a few minutes, then try again.'),
    helper: N_('The servers that help with signing in to Apple aren\'t answering right now. It isn\'t your password. Try again in a few minutes.'),
    'no-phone': N_('Your iPhone went away. Plug it in, unlock it, then try again.'),
    certificate: N_('RecompLauncher is on your iPhone, but its games aren\'t set up yet. Open it there and follow its one set-up page.'),
    'sign-in': N_('Signing in to Apple didn\'t work. Check your internet, then try again.'),
    sign: N_('Apple didn\'t let the app be signed for your iPhone. Try again in a few minutes.'),
    install: N_('It couldn\'t be copied to your iPhone. Keep it plugged in and unlocked, then try again.'),
    space: N_('Your iPhone is full. Make some room on it, then try again.'),
    read: N_('The file couldn\'t be read. Check that it\'s still where it was, then try again.'),
    'no-app': N_('RecompLauncher isn\'t on this iPhone anymore. Install it again here.'),
    send: N_('It couldn\'t be sent. Keep your iPhone nearby and unlocked, then try again.'),
  };
  const STEPS = [['get', N_('Getting it ready')], ['sign-in', N_('Signing in to Apple')], ['sign', N_('Signing it for your iPhone')], ['install', N_('Copying it to your iPhone')], ['finish', N_('Setting up games')]];

  const TICK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const PHONE = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.8"/><path d="M10.7 5.2h2.6"/></svg>';

  // The first thing on the page: what's on the cable, and what it's waiting for.
  function plugged(p) {
    if (p === undefined) return [t('Looking for your iPhone…'), '', 'wait'];
    if (!p) return [t('Plug In Your iPhone'), t('Use the cable it charges with, and unlock it.'), 'wait'];
    if (p.ready === 'no-driver') return [t('Get Apple Devices First'), t('It\'s Apple\'s free app that lets this PC talk to an iPhone. Open it once, then come back.'), 'driver'];
    const name = p.name || t('Your iPhone');
    if (p.ready === 'locked') return [name, t('Unlock it to go on.'), 'wait'];
    if (p.ready === 'trust') return [name, t('Tap Trust on its screen and type its passcode.'), 'wait'];
    if (p.ready === 'refused') return [name, t('It was told not to trust this computer. Unplug it, plug it in again and tap Trust.'), 'wait'];
    return [name, tf(p.cable === false ? 'iOS {version}, on your Wi-Fi' : 'iOS {version}, ready', { version: p.ios }), 'yes'];
  }
  const DRIVER = 'https://apps.microsoft.com/detail/9np83lwlpz9k';

  function phoneRow() {
    const [title, note, how] = plugged(st().phone);
    const side = how === 'yes' ? `<span class="ip-ok">${TICK}</span>` : how === 'driver' && S.os === 'windows' ? `<button type="button" class="btn sm main" data-act="url" data-url="${DRIVER}">${esc(t('Get Apple Devices'))}</button>` : '<span class="spinr" aria-hidden="true"></span>';
    return `<div class="ip-phone${how === 'yes' ? ' on' : ''}"><span class="ip-ic">${PHONE}</span><div class="k" role="status"><b>${esc(title)}</b><span>${esc(note)}</span></div>${side}</div>`;
  }

  function signIn(s, ready) {
    return `<form class="ip-form" data-ip="form">
      <label class="ip-f"><span>${esc(t('Apple Account Email'))}</span><input class="field" name="email" type="email" autocomplete="off" spellcheck="false" value="${esc(s.email)}"></label>
      <label class="ip-f"><span>${esc(t('Password'))}</span><input class="field" name="password" type="password" autocomplete="off"></label>
      <p class="ip-note">${esc(t('Your password goes to Apple and is never kept. A free Apple Account is all you need.'))}</p>
      <div class="ip-keep"><span>${esc(t('Stay signed in, so the launcher can renew it for you'))}</span><button type="button" class="switch" role="switch" aria-checked="${!!s.keep}" aria-label="${esc(t('Stay signed in, so the launcher can renew it for you'))}" data-ip="keep"></button></div>
      <button type="submit" class="btn main ip-go"${ready ? '' : ' disabled'}>${esc(t('Install on iPhone'))}</button>
    </form>`;
  }

  // The code Apple shows on the player's own devices, or texts them.
  function codeBox(a) {
    const say = a.wrong ? t('That code didn\'t work. Type the newest one.') : a.texted ? t('Type the code Apple texted you.') : t('Tap Allow on your iPhone and type the code it shows.');
    const text = a.texted ? '' : a.numbers.map((n) => `<button type="button" class="btn sm" data-ip="text-me" data-n="${n.id}">${esc(tf('Text the Number Ending in {digits}', { digits: n.last }))}</button>`).join('');
    const box = a.pick ? '' : `<input class="field ip-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" aria-label="${esc(t('Code from Apple'))}"><button type="submit" class="btn main">${esc(t('Continue'))}</button>`;
    return `<form class="ip-ask" data-ip="code"><b>${esc(a.pick ? t('How Should Apple Send Your Code?') : t('Code from Apple'))}</b><p>${esc(a.pick ? t('Pick one, then type the code here.') : say)}</p><div class="ip-line">${box}</div>
      <div class="ip-line">${text}<button type="button" class="btn sm" data-ip="send-again">${esc(a.pick ? t('Send It to My Devices') : t('Send a New Code'))}</button></div></form>`;
  }
  function replaceBox(a) {
    return `<div class="ip-ask"><b>${esc(t('Replace a Certificate?'))}</b><p>${esc(t('Your Apple Account has no room for another one. What the one you pick had signed stops opening until it\'s signed again there. If you use AltStore, that\'s its apps.'))}</p>
      ${a.certificates.map((c) => `<div class="ip-cert"><span>${esc(c.name || t('No name'))}</span><button type="button" class="btn sm" data-ip="replace" data-n="${esc(c.id)}">${esc(t('Replace'))}</button></div>`).join('')}
      <div class="ip-line"><button type="button" class="btn sm" data-ip="keep-all">${esc(t('Keep Them All'))}</button></div></div>`;
  }

  function working(s) {
    const at = STEPS.findIndex(([k]) => k === s.step);
    const list = STEPS.map(([, name], i) => {
      const how = i < at ? 'did' : i === at ? 'now' : '';
      const pct = i === at && s.pct > 0 ? `<em>${s.pct}%</em>` : '';
      return `<li class="${how}"><span class="ip-dot">${i < at ? TICK : i === at ? '<span class="spinr" aria-hidden="true"></span>' : ''}</span><span>${esc(t(name))}</span>${pct}</li>`;
    }).join('');
    const ask = !s.ask ? '' : s.ask.ask === 'code' ? codeBox(s.ask) : replaceBox(s.ask);
    return `<ol class="ip-steps">${list}</ol>${ask}<div class="ip-foot"><span>${esc(t('Keep your iPhone plugged in and unlocked.'))}</span><button type="button" class="btn sm" data-ip="stop">${esc(t('Cancel'))}</button></div>`;
  }

  const dayOf = (secs) => new Date(secs * 1000).toLocaleDateString(curLocale(), { weekday: 'long', month: 'long', day: 'numeric' });

  // What's left on the iPhone itself: only what it still asks for.
  function finished(d) {
    const left = [
      !d.developer_mode && [t('Turn On Developer Mode'), t('On your iPhone: Settings → Privacy & Security → Developer Mode. It restarts once.')],
      !d.trusted && [t('Trust the App'), t('On your iPhone: Settings → General → VPN & Device Management → your email → Trust.')],
      [t('Open RecompLauncher'), t('Your games are ready to install. There\'s nothing else to set up.')],
    ].filter(Boolean);
    const day = dayOf(d.until);
    const until = d.wifi ? tf('It opens until {day}. Before then it renews itself when this launcher is open and your iPhone is on the same Wi-Fi, or plugged in. Your games and saves stay.', { day })
      : st().keep ? tf('It opens until {day}. Before then, plug your iPhone in with this launcher open and it renews itself. Your games and saves stay.', { day })
      : tf('It opens until {day}. Before then, plug your iPhone in and install it again here. Your games and saves stay.', { day });
    return `<div class="ip-done"><span class="ip-ok big">${TICK}</span><b>${esc(t('RecompLauncher Is on Your iPhone'))}</b></div>
      <ol class="ip-left">${left.map(([b, s]) => `<li><div class="k"><b>${esc(b)}</b><span>${esc(s)}</span></div></li>`).join('')}</ol>
      <p class="ip-note">${esc(until)}</p>
      <div class="ip-foot"><span></span><button type="button" class="btn sm" data-ip="again">${esc(t('Done'))}</button></div>`;
  }

  const broken = (why) => `<p class="ip-why" role="alert">${esc(why)}</p><div class="ip-foot"><span></span><button type="button" class="btn sm main" data-ip="again">${esc(t('Try Again'))}</button></div>`;

  // ---------- game files ----------
  const FILE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M13.5 3v5h5"/></svg>';
  const nameOf = (path) => String(path).split(/[\\/]/).filter(Boolean).pop() || '';
  // Nothing a game writes by itself is as large: with a file like that, its copy is there.
  const A_COPY = 1024 * 1024;

  // A game on the iPhone as the page shows it: its entry in the launcher's list, the copy found on
  // this computer (Settings > Game Folders), and the file of it that's on the iPhone already.
  function about(g) {
    const a = byId(g.id) || {}, own = (S.owned || {})[g.id];
    const needs = !!(a.support && a.support.easy_setup);
    const files = g.files.filter((f) => !f.folder);
    const same = own && g.files.find((f) => f.name === nameOf(own.path) && (f.folder || f.size === own.size));
    const large = files.filter((f) => f.size >= A_COPY).sort((x, y) => y.size - x.size)[0];
    const there = same || (needs && large) || null;
    return { id: g.id, name: a.name || g.name || g.id, game: a.game || a.name || g.name || g.id, cover: a.cover || '', needs, there, own: own && !there ? own.path : '' };
  }
  const listed = () => (Array.isArray(st().games) ? st().games.map(about) : []).sort((x, y) => Number(y.needs) - Number(x.needs) || x.name.localeCompare(y.name));

  function gameRow(g) {
    const s = st(), id = esc(g.id), on = s.sending && s.sending.id === g.id, waits = s.queue.some((q) => q.id === g.id), why = s.why[g.id];
    const b = (act, label, main) => `<button type="button" class="btn sm${main ? ' main' : ''}" data-ip="${act}" data-n="${id}">${esc(label)}</button>`;
    const [line, side] = on ? [tf('Sending {file}', { file: s.sending.file }), `<em>${s.sending.pct}%</em>${b('stop', t('Cancel'))}`]
      : waits ? [t('Next in line'), '<span class="spinr" aria-hidden="true"></span>']
        : why ? [t(WHY[why] || WHY.send), b('retry', t('Try Again'), true)]
          : g.there ? [tf('{file} is with it', { file: g.there.name }), `<span class="ip-ok">${TICK}</span>`]
            : g.own ? [tf('{file} is on this computer', { file: nameOf(g.own) }), b('send', t('Send'), true)]
              : g.needs ? [tf('Needs your own copy of {game}', { game: g.game }), b('choose', t('Choose File'), true)]
                : [t('Send its files here, if it asks for any'), b('choose', t('Choose File'))];
    const art = g.cover ? `<img src="${esc(media(g.cover))}" alt="" loading="lazy">` : FILE;
    return `<li class="ip-game${why && !on && !waits ? ' bad' : ''}"><span class="ip-art">${art}</span><div class="k"><b dir="auto">${esc(g.name)}</b><span dir="auto">${esc(line)}</span>${on ? `<i class="ip-bar" style="--p:${s.sending.pct}%"></i>` : ''}</div>${side}</li>`;
  }
  // A file that could be for more than one game, or that no game on the iPhone is known to take.
  // (`asks` holds one question per file, shown one at a time.)
  function pickBox(p) {
    const games = listed().filter((g) => !p.ids.length || p.ids.includes(g.id));
    return `<div class="ip-ask"><b>${esc(tf('Which Game Is {file} For?', { file: nameOf(p.path) }))}</b><div class="ip-line">${games.map((g) => `<button type="button" class="btn sm" data-ip="for" data-n="${esc(g.id)}">${esc(g.name)}</button>`).join('')}<button type="button" class="btn sm" data-ip="skip">${esc(t('Cancel'))}</button></div></div>`;
  }
  function wrongBox(w) {
    return `<div class="ip-ask"><b>${esc(t('This Looks Like Another Copy'))}</b><p>${esc(tf('Your copy reads as {found}. This recomp is made for {want}.', { found: w.found || '', want: w.want.join(', ') }))} ${esc(t('Another region or version of the game may not work with it.'))}</p>
      <div class="ip-line"><button type="button" class="btn sm main" data-ip="other" data-n="${esc(w.id)}">${esc(t('Choose Another'))}</button><button type="button" class="btn sm" data-ip="anyway">${esc(t('Send It Anyway'))}</button><button type="button" class="btn sm" data-ip="skip">${esc(t('Cancel'))}</button></div></div>`;
  }
  function filesCard(s) {
    const games = listed(), ready = games.filter((g) => g.own && !s.why[g.id] && !s.queue.some((q) => q.id === g.id) && !(s.sending && s.sending.id === g.id));
    const all = ready.length > 1 ? `<button type="button" class="btn sm main" data-ip="send-all">${esc(tf('Send All {n}', { n: ready.length }))}</button>` : '';
    const box = !s.asks.length ? '' : s.asks[0].want ? wrongBox(s.asks[0]) : pickBox(s.asks[0]);
    const drop = `<div class="ip-drop"><span class="ip-ic">${FILE}</span><div class="k"><b>${esc(t('Drop a File Here'))}</b><span>${esc(t('It goes into the game it belongs to.'))}</span></div></div>`;
    const inside = games.length ? `${drop}<ul class="ip-games">${games.map(gameRow).join('')}</ul>`
      : `<p class="ip-note">${esc(t('No games on it yet. Open RecompLauncher on your iPhone and press Get: they show up here, ready for your files.'))}</p>`;
    return `<section class="set-group"><div class="set-gh"><h3>${esc(t('Games on Your iPhone'))}</h3>${all}</div>
      <p class="set-tip">${esc(t('Send your own copies straight into them. What\'s already on this computer is found for you.'))}</p>
      <div class="card ip" data-ip-files>${box}${inside}</div></section>`;
  }

  // Sent one after another: the cable carries one at a time.
  function pump() {
    const s = st();
    if (s.sending || s.busy || !s.queue.length) return;
    const { id, files } = s.queue.shift();
    s.sending = { id, files, file: nameOf(files[0]), pct: 0 };
    order({ do: 'send', phone: s.gamesOf, game: id, files });
  }
  function push(id, files) {
    const s = st();
    delete s.why[id];
    // More for a game that's still in line goes along with what's there (a disc image is often two files).
    const waits = s.queue.find((q) => q.id === id);
    if (waits) waits.files = [...new Set([...waits.files, ...files])];
    else s.queue.push({ id, files });
    pump();
    draw();
  }
  // The launcher knows many games' copies by what's inside them: one that reads as another game or
  // region is asked about first, as Easy Setup does.
  async function give(id, files) {
    const w = files.length === 1 ? await invoke('copy_check', { id, path: files[0] }).catch(() => null) : null;
    if (!w) return push(id, files);
    st().asks.push({ id, files, found: w.found, want: w.want || [] });
    draw();
  }
  async function choose(id) {
    const g = listed().find((x) => x.id === id);
    const file = await pickFile({ title: tf('Your Copy of {game}', { game: g ? g.game : '' }), filters: [{ name: t('All files'), extensions: ['*'] }] });
    if (file) give(id, [String(file)]);
  }
  async function dropped(files) {
    const s = st(), here = listed().map((g) => g.id);
    if (!files.length || !here.length) return;
    const lists = await Promise.all(files.map((path) => invoke('games_of_file', { path }).catch(() => [])));
    files.forEach((path, i) => {
      const ids = lists[i].filter((id) => here.includes(id));
      const only = ids.length === 1 ? ids[0] : here.length === 1 && !ids.length ? here[0] : '';
      if (only) give(only, [path]);
      else s.asks.push({ path, ids });
    });
    draw();
  }

  // The iPhone has the launcher already: its games come first, and installing it again is a press away.
  const installed = (s) => Array.isArray(s.games) && !s.again;
  // What Apple or the iPhone really said, small, under a reason that doesn't name the cause: it's in
  // the picture a player sends along when they ask for help.
  const UNNAMED = ['sign-in', 'sign', 'install'];
  const really = (s) => (s.said && UNNAMED.includes(s.error) ? `<small>${esc(s.said.slice(-300))}</small>` : '');

  window.iphoneSection = () => {
    const s = st();
    look();
    const ready = !!s.phone && s.phone.ready === 'yes';
    const why = s.error ? `<p class="ip-why" role="alert">${esc(t(WHY[s.error] || WHY.install))}${really(s)}</p>` : '';
    const has = ready && installed(s) && !s.busy && !s.done && !s.broken;
    const again = `<div class="ip-foot"><span>${esc(t('RecompLauncher is on it.'))}</span><button type="button" class="btn sm" data-ip="install-again">${esc(t('Install or Renew It'))}</button></div>`;
    const inside = s.broken ? broken(s.broken) : s.done ? finished(s.done) : s.busy ? phoneRow() + working(s) : phoneRow() + why + (has ? again : signIn(s, ready && !s.sending));
    // My iPhone says so in its own title.
    const [head, tip] = has ? [S.view === 'iphone' ? '' : t('Your iPhone'), ''] : [t('Put RecompLauncher on Your iPhone'), `<p class="set-tip">${esc(t('Installs it with everything set up, so you only press Get and Play. Works for iPad too.'))}</p>`];
    return `<div class="ip-all" data-ip-page><section class="set-group">${head ? `<div class="set-gh"><h3>${esc(head)}</h3></div>` : ''}${tip}<div class="card ip">${inside}</div></section>${has ? filesCard(s) : ''}</div>`;
  };

  window.iphonePage = () => `<div class="page"><div class="head"><div><h1>${esc(t('My iPhone'))}</h1><p>${esc(t('Send it your game files, and keep RecompLauncher on it up to date.'))}</p></div></div><div class="set-body">${window.iphoneSection()}</div></div>`;

  // Drawn in place, keeping what's typed: the page looks for the iPhone every two seconds.
  function draw() {
    const page = document.querySelector('[data-ip-page]');
    if (!page || !showing()) return;
    const typed = {}, was = document.activeElement && page.contains(document.activeElement) ? document.activeElement : null;
    page.querySelectorAll('input').forEach((i) => { typed[i.name] = i.value; });
    const at = was && was.name ? `[name="${was.name}"]` : was && was.dataset.ip ? `[data-ip="${was.dataset.ip}"]${was.dataset.n ? `[data-n="${was.dataset.n}"]` : ''}` : '';
    const box = document.createElement('div');
    box.innerHTML = window.iphoneSection();
    page.replaceChildren(...box.querySelector('[data-ip-page]').childNodes);
    page.querySelectorAll('input').forEach((i) => { if (typed[i.name]) i.value = typed[i.name]; });
    const back = page.querySelector(at || '[name="code"]');
    if (back) back.focus();
  }

  let looking = 0;
  const ask = () => { const s = st(); if (!s.busy && !s.done && !s.broken) order({ do: 'look' }); };
  // Its games, once it's there and lets this computer in: when the page opens, when another iPhone
  // takes its place, and after a send that was cut short (which clears what it left).
  function askGames() {
    const s = st(), p = s.phone;
    if (!p || p.ready !== 'yes' || s.gamesOf === p.id || s.busy || s.sending) return;
    if (s.gamesOf) s.games = undefined;
    s.gamesOf = p.id;
    order({ do: 'games', phone: p.id });
  }
  function look() {
    if (looking) return;
    looking = setInterval(() => {
      if (!showing()) { clearInterval(looking); looking = 0; return; }
      if (!document.hidden) ask();
    }, LOOK_MS);
    st().gamesOf = '';
    ask();
  }

  // Renewed before Apple's last day for it, while the player does something else: from three days
  // before, once their iPhone is on the cable (or on the same Wi-Fi, where the computer sees it).
  const DAY = 86400, SOON = 3 * DAY, RENEW_MS = 10 * 60 * 1000;
  const kept = () => ((S.settings || {}).ui || {}).iphone || {};
  const due = () => kept().until && kept().until - Date.now() / 1000 < SOON;
  let renewing = false;
  function renewSoon() {
    if (!due() || st().busy || st().sending || showing()) return;
    renewing = true;
    invoke('iphone_order', { order: { do: 'look', phone: kept().phone } }).catch(() => { renewing = false; });
  }
  // What the program says while it renews: nothing on the screen until it's done. Signed out, or a
  // question only the player can answer: they're shown the page's way instead, once.
  function heardRenewing(m) {
    if ('phone' in m) {
      if (m.phone && m.phone.ready === 'yes' && m.email) return invoke('iphone_order', { order: { do: 'renew', phone: kept().phone } }).catch(() => { renewing = false; });
      renewing = false;
      return;
    }
    if (m.done) { renewing = false; keepDay(m.done); toast(tf('RecompLauncher on your iPhone is renewed until {day}.', { day: dayOf(m.done.until) })); return; }
    if (m.ask) invoke('iphone_order', { order: { do: 'stop' } }).catch(() => {});
    if (!m.error && !m.ask && !m.ended) return;
    renewing = false;
    if (m.error === 'no-phone' || kept().said) return;
    saveUi({ iphone: Object.assign({}, kept(), { said: true }) });
    toast(t('RecompLauncher on your iPhone needs renewing. It\'s in Settings → iPhone and iPad.'));
  }
  const keepDay = (d) => saveUi({ iphone: { until: d.until, phone: d.phone } });
  setInterval(renewSoon, RENEW_MS);
  setTimeout(renewSoon, 60 * 1000);

  function heard(m) {
    if (renewing) return heardRenewing(m);
    const s = st(), seen = () => JSON.stringify([s.phone, s.step, s.pct, s.ask, s.error, s.done, s.games, s.sending, s.queue, s.why]), was = seen();
    if ('phone' in m) { s.phone = m.phone; if (m.email && !s.email) s.email = m.email; askGames(); }
    if ('games' in m) s.games = m.games;
    if (Array.isArray(m.games) || m.done) mine();
    if (s.sending) heardSending(s, m);
    if (m.step) Object.assign(s, { step: m.step, pct: m.pct || 0, ask: null });
    if (m.ask) s.ask = m;
    if (m.done) { Object.assign(s, { busy: false, ask: null, done: m.done }); if (s.keep) keepDay(m.done); else saveUi({ iphone: null }); }
    // The program closed in the middle of an install (it was stopped by the computer, say).
    if (m.ended && s.busy) m = { error: 'install' };
    if (m.error && s.busy) Object.assign(s, { busy: false, ask: null, error: m.error === 'stopped' ? '' : m.error, said: m.detail || '' });
    if (seen() !== was) draw();
  }
  function heardSending(s, m) {
    const { id, file } = s.sending;
    if (m.sending === id) { s.sending.pct = m.pct || 0; return; }
    if (!m.sent && !m.error && !m.ended) return;
    const failed = !m.sent && s.sending.files;
    s.sending = null;
    if (failed && m.error !== 'stopped') Object.assign(s.why, { [id]: m.error || 'send' });
    s.last = failed ? Object.assign({}, s.last, { [id]: failed }) : s.last;
    if (failed) s.gamesOf = '';
    const g = m.sent && (s.games || []).find((x) => x.id === id);
    if (g) g.files = m.sent.files;
    if (g && !showing()) toast(tf('{file} is on your iPhone now, with {name}.', { file, name: about(g).name }));
    pump();
  }
  T.event.listen('iphone', ({ payload }) => heard(payload));
  // A file dropped on the window, unless another window over the page takes it.
  T.event.listen('tauri://drag-drop', ({ payload }) => {
    if (showing() && installed(st()) && !document.querySelector('.scrim')) dropped((payload && payload.paths) || []);
  });

  // The buttons of the game files. Answers whether it was one of them.
  function files(s, act, id) {
    const own = (g) => push(g.id, [g.own]);
    if (act === 'send') listed().filter((g) => g.id === id && g.own).forEach(own);
    else if (act === 'send-all') listed().filter((g) => g.own && !s.why[g.id]).forEach(own);
    else if (act === 'retry') push(id, s.last[id]);
    else if (act === 'choose') choose(id);
    else if (act === 'other') { s.asks.shift(); choose(id); }
    else if (act === 'anyway') { const w = s.asks.shift(); push(w.id, w.files); }
    else if (act === 'for') give(id, [s.asks.shift().path]);
    else if (act === 'skip') s.asks.shift();
    else return false;
    return true;
  }

  document.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-ip]');
    if (!f) return;
    e.preventDefault();
    const s = st(), v = (n) => (f.elements[n] || {}).value || '';
    if (f.dataset.ip === 'code') {
      if (v('code').replace(/\D/g, '').length < 6) return;
      s.ask = null;
      order({ do: 'code', value: v('code') });
      return draw();
    }
    if (!v('email').trim() || !v('password')) return;
    Object.assign(s, { email: v('email').trim(), busy: true, step: 'get', pct: 0, error: '', ask: null });
    order({ do: 'install', phone: (s.phone || {}).id, email: s.email, password: v('password'), keep: s.keep });
    draw();
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ip]');
    if (!b) return;
    const s = st(), act = b.dataset.ip;
    if (act === 'keep') { s.keep = !s.keep; b.setAttribute('aria-checked', String(s.keep)); if (!s.keep) order({ do: 'forget' }); return; }
    if (act === 'again') { S.iphone = null; return draw(); }
    if (act === 'stop') return order({ do: 'stop' });
    if (act === 'install-again') { s.again = true; return draw(); }
    if (files(s, act, b.dataset.n)) return draw();
    s.ask = null;
    if (act === 'text-me') order({ do: 'text-me', id: Number(b.dataset.n) });
    if (act === 'send-again') order({ do: 'send-again' });
    if (act === 'replace') order({ do: 'replace', id: b.dataset.n });
    if (act === 'keep-all') order({ do: 'keep' });
    draw();
  });
})();
