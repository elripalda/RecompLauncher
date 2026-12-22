'use strict';
// Settings > iPhone and iPad: puts RecompLauncher on the player's iPhone over the cable, signed with
// their own Apple ID, ready to play. One page from start to end: what's plugged in, signing in to
// Apple, and how far it is. The work is a program of its own (tools/iphone-install, iphone.rs).
(() => {
  const LOOK_MS = 2000;
  const st = () => (S.iphone = S.iphone || { phone: undefined, email: '', keep: true, busy: false, step: '', pct: 0, ask: null, done: null, error: '' });
  const showing = () => S.view === 'settings' && S.setTab === 'iphone';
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
    'no-phone': N_('Your iPhone went away. Plug it in, unlock it, then try again.'),
    certificate: N_('RecompLauncher is on your iPhone, but its games aren\'t set up yet. Open it there and follow its one set-up page.'),
    'sign-in': N_('Signing in to Apple didn\'t work. Check your internet, then try again.'),
    sign: N_('Apple didn\'t let the app be signed for your iPhone. Try again in a few minutes.'),
    install: N_('It couldn\'t be copied to your iPhone. Keep it plugged in and unlocked, then try again.'),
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
    return [name, tf('iOS {version}, ready', { version: p.ios }), 'yes'];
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
    const until = st().keep ? tf('It opens until {day}. Before then, plug your iPhone in with this launcher open and it renews itself. Your games and saves stay.', { day })
      : tf('It opens until {day}. Before then, plug your iPhone in and install it again here. Your games and saves stay.', { day });
    return `<div class="ip-done"><span class="ip-ok big">${TICK}</span><b>${esc(t('RecompLauncher Is on Your iPhone'))}</b></div>
      <ol class="ip-left">${left.map(([b, s]) => `<li><div class="k"><b>${esc(b)}</b><span>${esc(s)}</span></div></li>`).join('')}</ol>
      <p class="ip-note">${esc(until)}</p>
      <div class="ip-foot"><span></span><button type="button" class="btn sm" data-ip="again">${esc(t('Done'))}</button></div>`;
  }

  const broken = (why) => `<p class="ip-why" role="alert">${esc(why)}</p><div class="ip-foot"><span></span><button type="button" class="btn sm main" data-ip="again">${esc(t('Try Again'))}</button></div>`;

  window.iphoneSection = () => {
    const s = st();
    look();
    const ready = !!s.phone && s.phone.ready === 'yes';
    const why = s.error ? `<p class="ip-why" role="alert">${esc(t(WHY[s.error] || WHY.install))}</p>` : '';
    const inside = s.broken ? broken(s.broken) : s.done ? finished(s.done) : s.busy ? phoneRow() + working(s) : phoneRow() + why + signIn(s, ready);
    return `<section class="set-group"><div class="set-gh"><h3>${esc(t('Put RecompLauncher on Your iPhone'))}</h3></div>
      <p class="set-tip">${esc(t('Installs it with everything set up, so you only press Get and Play. Works for iPad too.'))}</p>
      <div class="card ip" data-ip-page>${inside}</div></section>`;
  };

  // Drawn in place, keeping what's typed: the page looks for the iPhone every two seconds.
  function draw() {
    const page = document.querySelector('[data-ip-page]');
    if (!page || !showing()) return;
    const typed = {}, at = document.activeElement && page.contains(document.activeElement) ? document.activeElement.name : '';
    page.querySelectorAll('input').forEach((i) => { typed[i.name] = i.value; });
    const box = document.createElement('div');
    box.innerHTML = window.iphoneSection();
    page.replaceChildren(...box.querySelector('[data-ip-page]').childNodes);
    page.querySelectorAll('input').forEach((i) => { if (typed[i.name]) i.value = typed[i.name]; });
    const back = page.querySelector(at ? `[name="${at}"]` : '[name="code"]');
    if (back) back.focus();
  }

  let looking = 0;
  const ask = () => { const s = st(); if (!s.busy && !s.done && !s.broken) order({ do: 'look' }); };
  function look() {
    if (looking) return;
    looking = setInterval(() => {
      if (!showing()) { clearInterval(looking); looking = 0; return; }
      if (!document.hidden) ask();
    }, LOOK_MS);
    ask();
  }

  // Renewed before Apple's last day for it, while the player does something else: from three days
  // before, once their iPhone is on the cable (or on the same Wi-Fi, where the computer sees it).
  const DAY = 86400, SOON = 3 * DAY, RENEW_MS = 10 * 60 * 1000;
  const kept = () => ((S.settings || {}).ui || {}).iphone || {};
  const due = () => kept().until && kept().until - Date.now() / 1000 < SOON;
  let renewing = false;
  function renewSoon() {
    if (!due() || st().busy || showing()) return;
    renewing = true;
    invoke('iphone_order', { order: { do: 'look', wifi: true } }).catch(() => { renewing = false; });
  }
  // What the program says while it renews: nothing on the screen until it's done. Signed out, or a
  // question only the player can answer: they're shown the page's way instead, once.
  function heardRenewing(m) {
    if ('phone' in m) {
      if (m.phone && m.phone.ready === 'yes' && m.email) return invoke('iphone_order', { order: { do: 'renew' } }).catch(() => { renewing = false; });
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
  const keepDay = (d) => saveUi({ iphone: { until: d.until } });
  setInterval(renewSoon, RENEW_MS);
  setTimeout(renewSoon, 60 * 1000);

  function heard(m) {
    if (renewing) return heardRenewing(m);
    const s = st(), was = JSON.stringify([s.phone, s.step, s.pct, s.ask, s.error, s.done]);
    if ('phone' in m) { s.phone = m.phone; if (m.email && !s.email) s.email = m.email; }
    if (m.step) Object.assign(s, { step: m.step, pct: m.pct || 0, ask: null });
    if (m.ask) s.ask = m;
    if (m.done) { Object.assign(s, { busy: false, ask: null, done: m.done }); if (s.keep) keepDay(m.done); else saveUi({ iphone: null }); }
    // The program closed in the middle of an install (it was stopped by the computer, say).
    if (m.ended && s.busy) m = { error: 'install' };
    if (m.error) Object.assign(s, { busy: false, ask: null, error: m.error === 'stopped' ? '' : m.error });
    if (JSON.stringify([s.phone, s.step, s.pct, s.ask, s.error, s.done]) !== was) draw();
  }
  T.event.listen('iphone', ({ payload }) => heard(payload));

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
    order({ do: 'install', email: s.email, password: v('password'), keep: s.keep });
    draw();
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ip]');
    if (!b) return;
    const s = st(), act = b.dataset.ip;
    if (act === 'keep') { s.keep = !s.keep; b.setAttribute('aria-checked', String(s.keep)); if (!s.keep) order({ do: 'forget' }); return; }
    if (act === 'again') { S.iphone = null; return draw(); }
    if (act === 'stop') return order({ do: 'stop' });
    s.ask = null;
    if (act === 'text-me') order({ do: 'text-me', id: Number(b.dataset.n) });
    if (act === 'send-again') order({ do: 'send-again' });
    if (act === 'replace') order({ do: 'replace', id: b.dataset.n });
    if (act === 'keep-all') order({ do: 'keep' });
    draw();
  });
})();
