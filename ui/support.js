'use strict';
// The Support Us page: the four Patreon tiers, Ko-fi, and the Thank You wall. The links and names
// come from the website's own support page (the core's `supporters`), so a new supporter or Ko-fi
// tip shows here by itself, and a name hidden there is hidden here.
(() => {
  // In step with the tiers on recomplauncher.com/support (SUP_TIERS in the website's site.js).
  // Tier names stay as they are in every language.
  const TIERS = [
    { id: 'spark', name: 'Spark', usd: 3, perks: [N_('Spark Badge on Your Profile'), N_('Spark Role on Our Discord'), N_('Your Name on the Thank You Wall')] },
    { id: 'boost', name: 'Boost', usd: 5, perks: [N_('2x Cloud Save Storage'), N_('Animated Avatar Ring'), N_('Boost Profile Title')] },
    { id: 'overdrive', name: 'Overdrive', usd: 10, perks: [N_('4x Cloud Save Storage'), N_('A Calling Card Every Quarter'), N_('Supporter Name Color')] },
    { id: 'ultra', name: 'Ultra', usd: 25, perks: [N_('8x Cloud Save Storage'), N_('Your Name in the Launcher Credits'), N_('A New Shirt Every Quarter (US and Canada)')] },
  ];
  // The website keeps its answer about this long, so asking sooner brings the same names.
  const FRESH = 60 * 1000;
  // wall: the last good answer. failed: the last try got none.
  const W = { wall: null, at: 0, asking: false, failed: false };

  const PATREON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="14.6" cy="9.6" r="6.6" fill="currentColor"/><rect x="3" y="3" width="3.6" height="18" rx=".6" fill="currentColor"/></svg>';
  const KOFI = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h12.5v6.5a4.5 4.5 0 0 1-4.5 4.5H8.5A4.5 4.5 0 0 1 4 13.5z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16.5 8.5h1.3a2.7 2.7 0 0 1 0 5.4h-1.3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8.6 10.4c.6-.7 1.6-.7 2.1 0 .5-.7 1.5-.7 2.1 0 .6.8.2 1.7-.5 2.3l-1.6 1.4-1.6-1.4c-.7-.6-1.1-1.5-.5-2.3z" fill="#FF5E5B"/></svg>';
  // Lucide's heart, link and sparkles, drawn like every other line icon in the launcher.
  const line = (paths) => `<svg class="spt-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const HEART_P = '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z"/>';
  const LINK_P = '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.8 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>';
  const SPARK_P = '<path d="M9.9 15.5A2 2 0 0 0 8.5 14.1l-6.1-1.6a.5.5 0 0 1 0-1L8.5 9.9A2 2 0 0 0 9.9 8.5l1.6-6.1a.5.5 0 0 1 1 0l1.6 6.1a2 2 0 0 0 1.4 1.4l6.1 1.6a.5.5 0 0 1 0 1l-6.1 1.6a2 2 0 0 0-1.4 1.4l-1.6 6.1a.5.5 0 0 1-1 0z"/><path d="M20 3v4M22 5h-4"/>';
  const TICK_S = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4l3 3 6.6-6.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // Where it shows: its own page, its section in Settings, and its page in the phone's Settings.
  const showing = () => (window.phoneSupport && window.phoneSupport()) || S.view === 'support' || (S.view === 'settings' && S.setTab === 'support');
  const redraw = () => { if (showing()) render(true); };
  // The tier the signed-in player supports at now, or null.
  function myTier() {
    const u = S.account && S.account.signedIn && S.account.user;
    const id = u && u.supporter && u.supporter.tier;
    return TIERS.find((x) => x.id === id) || null;
  }

  async function loadWall(again) {
    const fresh = W.wall && Date.now() - W.at < FRESH;
    if (W.asking || (fresh && !again)) return;
    W.asking = true;
    try {
      W.wall = await invoke('supporters');
      W.at = Date.now();
      W.failed = false;
    } catch (e) { W.failed = true; }
    W.asking = false;
    redraw();
  }
  // Opening the page, and coming back to it from the browser: a tier joined or changed there shows.
  function supportOpen() {
    loadWall();
    if (S.account && S.account.signedIn) loadAccount(true).then(redraw);
  }

  const link = (url, cls, label, icon) => `<button type="button" class="btn ${cls}" data-act="url" data-url="${esc(url)}">${icon || ''}${esc(label)}</button>`;

  // `short`: one word each, for the narrow cards in Settings.
  function tierButton(tier, mine, patreon, short) {
    if (!mine) return link(patreon, '', short ? t('Join') : tf('Join {tier}', { tier: tier.name }));
    if (tier === mine) return link(patreon, '', short ? t('Manage') : t('Manage on Patreon'));
    const step = TIERS.indexOf(tier) - TIERS.indexOf(mine);
    if (step < 0) return `<button type="button" class="btn" disabled>${esc(t('Included'))}</button>`;
    return link(patreon, step === 1 ? 'pt-go' : '', short ? t('Upgrade') : tf('Upgrade to {tier}', { tier: tier.name }), step === 1 && !short ? PATREON : '');
  }
  // `short` leaves the perks out (Settings).
  function tierCard(tier, i, mine, patreon, short) {
    const below = i ? `<li class="spt-plus">${esc(tf('Everything in {tier}, Plus:', { tier: TIERS[i - 1].name }))}</li>` : '';
    const perks = tier.perks.map((p) => `<li>${TICK_S}<span>${esc(t(p))}</span></li>`).join('');
    return `<section class="spt-tier${tier === mine ? ' mine' : ''}" data-tier="${tier.id}"><img src="img/support/${tier.id}-card.webp" alt="">
      <div class="spt-body"><div class="spt-name"><h3>${tier.name}</h3><b>${esc(tf('${price} a month', { price: tier.usd }))}</b></div>
      ${short ? '' : `<ul>${below}${perks}</ul>`}${tierButton(tier, mine, patreon, short)}</div></section>`;
  }

  // One name on the wall. With a gamer profile, it opens there.
  function person(p) {
    const name = String(p.name || '');
    const face = p.avatar ? `<img src="${esc(media(p.avatar))}" alt="" loading="lazy">` : esc([...name][0] || '?').toUpperCase();
    const inner = `<i aria-hidden="true">${face}</i><span dir="auto">${esc(name)}</span>`;
    return p.profile ? `<button type="button" class="spt-who" data-act="spt-player" data-id="${esc(p.profile)}">${inner}</button>` : `<span class="spt-who">${inner}</span>`;
  }
  function wallRow(id, label, icon, names) {
    if (!names.length) return '';
    return `<div class="spt-row" data-tier="${id}"><h3>${icon}${esc(label)}</h3><div class="spt-names">${names.map(person).join('')}</div></div>`;
  }
  function wallRows() {
    if (!W.wall && W.failed) return `<div class="spt-none"><p class="muted">${esc(t('The names couldn\'t be loaded.'))}</p><button type="button" class="btn sm" data-act="spt-again">${esc(t('Try Again'))}</button></div>`;
    if (!W.wall) return `<p class="muted">${esc(t('Loading…'))}</p>`;
    const tiers = W.wall.tiers || {};
    const rows = [...TIERS].reverse().map((x) => wallRow(x.id, x.name, `<img src="img/support/${x.id}.webp" alt="">`, tiers[x.id] || []));
    rows.push(wallRow('kofi', t('Ko-fi Tips'), KOFI, W.wall.kofiNames || []));
    return rows.join('') || `<p class="muted">${esc(t('Be the first name here.'))}</p>`;
  }

  // What the website says about the account's Patreon: {linked, until, last}. Missing from older
  // answers, so whether it's linked isn't known then.
  const myPatreon = () => (S.account && S.account.signedIn && S.account.user && S.account.user.patreon) || null;
  const signInButton = () => `<button type="button" class="btn" data-act="acc-signin">${esc(t('Sign in'))}</button>`;
  const customButton = () => `<button type="button" class="btn" data-act="spt-custom">${esc(t('Customize Your Profile'))}</button>`;
  // Linking and unlinking happen on the website's Account page, where the player signs in to Patreon.
  const linkButton = () => link(`${SITE}/account`, '', (myPatreon() || {}).linked || myTier() ? t('Manage') : t('Link Patreon'));

  function howItWorks(patreon) {
    const signedIn = S.account && S.account.signedIn;
    const step = (icon, title, text, button) => `<div>${icon}<b>${esc(title)}</b><span>${esc(text)}</span>${button}</div>`;
    return `<section class="spt-sec"><h2>${esc(t('How It Works'))}</h2><div class="card spt-how">
      ${step(line(HEART_P), t('1. Pick a Tier'), t('Join on Patreon in your browser. Change or cancel any time.'), link(patreon, '', t('Join on Patreon')))}
      ${step(line(LINK_P), t('2. Link Patreon'), t('Connect it to your RecompLauncher account once, on your Account page.'), linkButton())}
      ${step(line(SPARK_P), t('3. Your Perks Turn On'), t('Here and on the website, right away.'), signedIn ? customButton() : signInButton())}</div></section>`;
  }

  // What the Patreon link needs, and what a membership that ended leaves, in words.
  function connection() {
    const my = myPatreon() || {}, mine = myTier();
    if (!S.account || !S.account.signedIn) return t('Sign in to link your Patreon and see your tier here.');
    if (my.linked) return mine ? t('Linked to your account. Change or remove it on the website.') : t('Your Patreon is linked. Join a tier and its perks turn on by themselves.');
    if (my.linked === false && !mine) return t('Link it once to your RecompLauncher account, and your perks turn on by themselves.');
    return t('Link, change or remove it on your Account page.');
  }
  const ended = (until) => tf('Your Patreon membership has ended. You keep {space} of cloud saves until {date}, so there\'s time to renew or make room. Your saves aren\'t deleted.', { space: fmtB(S.account.quota), date: date(until * 1000) });

  // ---- Settings > Support Us ----
  // The tiers without their perks, the membership and the Patreon link, and the way to hide it all.
  // `group`, `row` and `sw` are the Settings page's own.
  function supportSettings(group, row, sw) {
    const patreon = W.wall ? W.wall.patreon : SUPPORT;
    const mine = myTier(), my = myPatreon() || {}, signedIn = S.account && S.account.signedIn;
    const full = `<button type="button" class="btn sm" data-go="support">${esc(t('See the Full Page'))}</button>`;
    const top = `<p class="muted spt-set-lead">${esc(t('The Patreon tiers, Ko-fi, and everyone who helps keep it running.'))}</p>`;
    const tiers = patreon ? `<div class="spt-tiers">${TIERS.map((x, i) => tierCard(x, i, mine, patreon, true)).join('')}</div>` : '';
    let rows = '';
    if (patreon) {
      if (mine) rows += row(tf('{tier} Supporter', { tier: mine.name }), t('Thank you! Your perks are on, here and on the website.'), link(patreon, '', t('Manage Membership')));
      else if (my.until) rows += row(t('Your Membership'), ended(my.until), link(patreon, '', t('Renew On Patreon')));
      rows += row(t('Patreon Connection'), connection(), signedIn ? linkButton() : signInButton());
    }
    rows += row(t('Tip on Ko-fi'), t('Any amount, once, no account needed. Leave your name and it shows on the Thank You wall.'), link((W.wall && W.wall.kofi) || SUPPORT, '', 'Ko-fi', KOFI));
    const hidden = !!(S.settings.ui || {}).hide_support, label = t('Show Support Us in the Sidebar');
    return `<div class="spt-set">${group(t('Support Us'), top + tiers, full)}${group(t('Your Membership'), rows)}${group(t('Sidebar'), row(label, t('Off: it stays out of the sidebar, and the launcher never brings it up. You can still open it here.'), sw('hide_support', !hidden, label, 'ui-toggle')))}</div>`;
  }

  function pageSupport() {
    // Until the website has answered, the buttons go to its support page, which has both ways.
    const patreon = W.wall ? W.wall.patreon : SUPPORT;
    const kofi = (W.wall && W.wall.kofi) || SUPPORT;
    const mine = myTier();
    // Patreon switched off on the website: only Ko-fi and its names, as on the support page there.
    const tiers = patreon ? `<div class="spt-tiers">${TIERS.map((x, i) => tierCard(x, i, mine, patreon)).join('')}</div>
      <p class="spt-note">${esc(mine ? t('Upgrades happen on Patreon. Your new perks turn on here by themselves.') : t('Every game and feature stays open to everyone. Tiers add extras on top and never give an edge on achievements or leaderboards.'))}</p>` : '';
    const me = mine && patreon ? `<div class="card spt-me" data-tier="${mine.id}"><img src="img/support/${mine.id}.webp" alt=""><div class="k"><h2>${esc(tf('{tier} Supporter', { tier: mine.name }))}</h2><p>${esc(t('Thank you! Your perks are on, here and on the website.'))}</p></div>${customButton()}</div>` : '';
    const join = patreon && !mine ? link(patreon, 'pt-go', t('Join on Patreon'), PATREON) : '';
    return `<div class="page spt-page"><div class="spt-head"><div><h1>${esc(t('Support Us'))}</h1>
      <p>${esc(t('RecompLauncher is made by a small team. Support pays for the servers, cloud saves, code signing and test hardware, and gives us more time to build what players ask for.'))}</p></div>
      <div class="acts">${join}${link(kofi, '', t('Tip on Ko-fi'), KOFI)}</div></div>
      ${me}${tiers}${patreon && !mine ? howItWorks(patreon) : ''}
      <section class="spt-sec"><h2>${esc(t('Thank You'))}</h2><p class="spt-lead">${esc(t('Everyone here helps keep RecompLauncher going.'))}</p><div class="card spt-wall">${wallRows()}</div>
      ${patreon ? `<p class="spt-note">${esc(t('Supporting us and don\'t see your name? Link Patreon on your Account page. You choose there whether your name shows, and you can hide it any time.'))}</p>` : ''}</section></div>`;
  }

  // ---- Support Us in the phone's Settings (phone.js) ----
  // The tiers with their perks in one line each, the membership and the Patreon link, and the names.
  // `panel` and `go` (a row that leads somewhere) are the phone Settings' own.
  function supportPhone(panel, go) {
    const patreon = W.wall ? W.wall.patreon : SUPPORT, mine = myTier(), my = myPatreon() || {};
    const signedIn = S.account && S.account.signedIn;
    const tier = (x) => {
      const step = mine ? TIERS.indexOf(x) - TIERS.indexOf(mine) : 1;
      const label = !mine ? t('Join') : step < 0 ? t('Included') : step ? t('Upgrade') : t('Manage');
      return `<div class="ph-srow ph-sptier" data-tier="${x.id}" data-key="spt:${x.id}"><img src="img/support/${x.id}.webp" alt=""><div class="t"><b><i>${x.name}</i> ${esc(tf('${price} a month', { price: x.usd }))}</b><span>${x.perks.map((p) => esc(t(p))).join(' · ')}</span></div><button type="button" class="ph-btn sec sm ph-press" data-act="url" data-url="${esc(patreon)}"${step < 0 ? ' disabled' : ''}>${esc(label)}</button></div>`;
    };
    const names = (id, label, icon, list) => (list.length ? `<div class="ph-spwall" data-tier="${id}" data-key="spw:${id}"><h4>${icon}${esc(label)}</h4><p dir="auto">${list.map((p) => `<span>${esc(p.name)}</span>`).join(' · ')}</p></div>` : '');
    const tiers = (W.wall && W.wall.tiers) || {};
    const wall = [...TIERS].reverse().map((x) => names(x.id, x.name, `<img src="img/support/${x.id}.webp" alt="">`, tiers[x.id] || [])).join('') + names('kofi', t('Ko-fi Tips'), KOFI, (W.wall && W.wall.kofiNames) || []);
    const none = `<p class="ph-mut ph-spnone">${esc(W.wall ? t('Be the first name here.') : W.failed ? t('The names couldn\'t be loaded.') : t('Loading…'))}</p>`;
    const url = (u) => `data-act="url" data-url="${esc(u)}"`;
    return (patreon ? panel('sptiers', '', TIERS.map(tier).join('')) : '')
      + panel('spmine', t('Your Membership'), (patreon ? (mine ? go('heart', tf('{tier} Supporter', { tier: mine.name }), t('Thank you! Your perks are on, here and on the website.'), url(patreon)) : my.until ? go('heart', t('Renew On Patreon'), ended(my.until), url(patreon)) : '')
        + go('user', t('Patreon Connection'), connection(), `data-act="${signedIn ? 'account-site' : 'signin'}"`) : '')
        + go('heart', t('Tip on Ko-fi'), t('Any amount, once, no account needed. Leave your name and it shows on the Thank You wall.'), url((W.wall && W.wall.kofi) || SUPPORT)))
      + panel('spwall', t('Thank You'), wall || none);
  }

  // ---- the pop-up, after a long game ----
  // Rare on purpose: only once a long session ends, at most every three months, and for about one
  // player in three (picked once, and kept). Never for supporters, or with Support Us hidden.
  const LONG_SESSION = 2 * 3600;
  const PLAYED_ENOUGH = 5 * 3600;
  const ASK_EVERY = 90 * 86400;
  const now = () => Math.floor(Date.now() / 1000);
  const playedInAll = () => Object.values(S.library || {}).reduce((n, g) => n + (Number(g.played_secs) || 0), 0);
  // Nothing in the way: no game running, no window open, and the desktop view (the page isn't in
  // Big Picture or on a phone).
  const quiet = () => S.os !== 'android' && !S.running.size && !document.body.classList.contains('tv-on') && !document.querySelector('.scrim');
  function askDue(secs) {
    const ui = S.settings.ui || {};
    if (secs < LONG_SESSION || playedInAll() < PLAYED_ENOUGH) return false;
    if (ui.hide_support || ui.support_pick === false || myTier()) return false;
    return now() - (Number(ui.support_asked) || 0) >= ASK_EVERY && quiet();
  }
  // -> whether it was shown.
  async function supportPrompt(id, secs) {
    if (!askDue(Number(secs) || 0)) return false;
    if ((S.settings.ui || {}).support_pick === undefined) await saveUi({ support_pick: Math.random() < 1 / 3 }, true).catch(() => {});
    await loadWall();
    // Without an answer, or with Patreon switched off on the website, there is nothing to show. The
    // rest is looked at again: a game may have started meanwhile.
    if (!W.wall || !W.wall.patreon || !askDue(secs)) return false;
    const game = (S.library[id] || {}).name || 'RecompLauncher';
    const four = TIERS.map((x) => `<div data-tier="${x.id}"><img src="img/support/${x.id}.webp" alt=""><b>${x.name}</b><span>${esc(tf('${price} a month', { price: x.usd }))}</span></div>`).join('');
    const title = t('Help Build What\'s Next');
    modal(`<div class="spt-ask"><div class="spt-four">${four}</div><h2>${esc(title)}</h2>
      <p>${esc(tf('Hope you had a good time in {game}. Supporters keep RecompLauncher growing and get extras for their profile, from ${price} a month.', { game, price: TIERS[0].usd }))}</p>
      <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Maybe Later'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('See the Tiers'))}</button></div>
      <small>${esc(t('You can turn this off in Settings → Support Us.'))}</small></div>`, (x, close) => { close(); go('support'); }, title);
    // Saved once it's up: waiting for it first would leave time for a game or a window to open.
    saveUi({ support_asked: now() }, true).catch(() => {});
    return true;
  }

  addEventListener('focus', () => { if (showing()) supportOpen(); });
  Object.assign(window, { pageSupport, supportSettings, supportPhone, supportOpen, supportPrompt, supportAgain: () => { W.failed = false; loadWall(true); redraw(); } });
})();
