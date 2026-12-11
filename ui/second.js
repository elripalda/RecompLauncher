'use strict';
// A handheld's second, smaller screen (the AYN Thor's lower screen, the Ayaneo Pocket DS's). While the
// launcher is open on the big screen, the small one shows the player's card, Continue Playing and
// their games as covers. Tapping a game there opens its page up top, in Big Picture mode or the phone
// layout, whichever is on; Play on a game they have starts it.
//
// Android shows it in a plain web page of its own (SecondScreen.kt), which can't reach the launcher's
// files or its picture cache. So this builds that page whole (its look, its fonts, its script) and
// sends it once, then sends what it shows whenever that changes. Pictures come straight from the
// website. Android only, and only on a handheld with a controller built in: a phone sending its screen
// to a TV has a second screen too, and that one is never taken.
(function () {
  if (window.__RL_OS__ !== 'android') return;

  // screen: Android has a second screen we may use (null until it has said). page: it has our page.
  // tried: the page was sent, even if the answer never came back (so turning it off still reaches
  // Android). sent: what it shows now. busy: a send is on its way.
  const SS = { screen: null, page: false, tried: false, sent: '', busy: false, out: { on: false, off: false } };
  const ui = () => (S.settings && S.settings.ui) || {};
  const pad = () => !!(S.droidDev && S.droidDev.pad);
  const wanted = () => pad() && ui().second_screen !== 'off';

  // Pictures the launcher shows through its picture cache (rlimg) go to the website instead.
  const CACHED = /(?:https?:\/\/rlimg\.localhost\/|rlimg:\/\/localhost\/)([^"')\s]+)/g;
  function plain(html) {
    return String(html).replace(CACHED, (m, enc) => {
      try { return esc(decodeURIComponent(enc)); } catch (e) { return ''; }
    });
  }
  // A picture from the website at the size it shows. The player's own pictures (Bring Your Own
  // Recomps) live on the phone, out of the page's reach: the game's name shows instead.
  function webPic(u, css) {
    if (!u || String(u).startsWith('local:')) return '';
    return webUrl(sharpOf(u, css));
  }
  const pic = (u) => (u ? `<img src="${esc(u)}" alt="" loading="lazy" decoding="async" draggable="false" onerror="this.remove()">` : '');

  const ICON = {
    home: '<svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
    lib: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>',
    user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>',
  };

  // ---------- what it shows ----------
  // The player's games: the latest played first (then the newest), as the phone layout's Library.
  function mine() {
    const list = Object.values(S.library || {}).map((g) => ({ g, a: libApp(g) })).filter((x) => x.a);
    return list.sort((x, y) => (y.g.last_played || 0) - (x.g.last_played || 0) || (y.g.installed_at || 0) - (x.g.installed_at || 0));
  }
  // Their card: the website's, else their name, else a reminder to sign in.
  function meHTML() {
    const u = S.account && S.account.signedIn ? S.account.user : null;
    const c = u && window.myCard ? window.myCard() : null;
    if (c && window.pfHero) return `<div class="ss-me">${plain(window.pfHero(c, '', 52))}${statsHTML(c.stats || {})}</div>`;
    if (u) {
      const name = u.username || t('Player');
      return `<div class="ss-me ss-guest"><i>${esc(name.slice(0, 1).toUpperCase())}</i><span><b>${esc(name)}</b></span></div>`;
    }
    return `<div class="ss-me ss-guest"><i>${ICON.user}</i><span><b>${esc(t('Sign In'))}</b><small>${esc(t('Sign in to start unlocking achievements.'))}</small></span></div>`;
  }
  function statsHTML(st) {
    // Whole hours once there's an hour, as on the player's card in Settings.
    const secs = st.played || 0;
    const played = !secs ? '0' : secs < 3600 ? fmtTimeShort(secs) : fmtTimeShort(Math.round(secs / 3600) * 3600);
    const cells = [[fmtNum(st.points || 0), t('Points')], [fmtNum(st.unlocks || 0), t('Unlocks')], [fmtNum(st.mastered || 0), t('Mastered')], [played, t('Played')]];
    return `<div class="ss-st">${cells.map(([v, k]) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('')}</div>`;
  }
  // A game in Continue Playing: its wide art, how long it was played, and Play when it's ready to.
  function wideHTML({ g, a }) {
    const art = webPic(a.hero, 260) || webPic(a.cover, 160);
    const played = g.played_secs ? fmtTime(g.played_secs) : '';
    const ready = !(S.jobs || {})[a.id];
    const play = ready ? `<span class="ss-play" data-play="${esc(a.id)}" role="button" aria-label="${esc(t('Play'))}">${ICON.play}</span>` : '';
    return `<button type="button" class="ss-wide" data-open="${esc(a.id)}">${pic(art)}<span class="ft"><span class="nm"><b>${esc(a.name)}</b>${played ? `<small>${esc(played)}</small>` : ''}</span>${play}</span></button>`;
  }
  function homeHTML(list) {
    const rows = list.slice(0, 12).map(wideHTML).join('');
    const body = rows ? `<div class="ss-row">${rows}</div>` : `<div class="ss-empty">${esc(t('No games yet'))}</div>`;
    return `${meHTML()}<section class="ss-sec"><h2 class="ss-h">${esc(t('Continue Playing'))}</h2>${body}</section>`;
  }
  // A cover in the Library. The name sits under the picture, for a game without one.
  const tileHTML = ({ a }) => `<button type="button" class="ss-tile" data-open="${esc(a.id)}"><i>${esc(a.name)}</i>${pic(webPic(a.cover, 110))}</button>`;
  // The game whose page is open up top, in Big Picture or the phone layout, so its card shows lit.
  function topId() {
    if (document.body.classList.contains('tv-on')) {
      const w = window.tvWhere && window.tvWhere();
      return w && w.view === 'game' && w.arg != null ? String(w.arg) : '';
    }
    return (window.phoneTop && window.phoneTop()) || '';
  }
  // Everything the page shows, in one piece: sent again only when any of it changed.
  function bodyOf() {
    const list = mine();
    const ids = (l) => l.map((x) => x.a.id);
    const installed = [...list].sort((x, y) => (y.g.installed_at || 0) - (x.g.installed_at || 0));
    const az = [...list].sort((x, y) => x.a.name.localeCompare(y.a.name));
    const clock = ui().clock;
    return {
      lang: document.documentElement.lang || 'en',
      dir: document.documentElement.dir || 'ltr',
      oled: !!ui().oled,
      h12: clock === '12' ? true : clock === '24' ? false : null,
      words: { home: t('Home'), lib: t('Library'), recent: t('Recent'), installed: t('Installed'), az: t('Alphabetical'), none: t('No games yet') },
      home: homeHTML(list),
      tiles: list.map(tileHTML).join(''),
      order: { recent: ids(list), installed: ids(installed), az: ids(az) },
      top: topId(),
    };
  }

  // ---------- the page itself ----------
  // Its script, run inside that page (not here): the two tabs, the Library's order, sizing every list
  // to whole cards, the clock, and telling Android which game was tapped.
  function pageMain() {
    const $ = (s) => document.querySelector(s);
    const GAP = 8;
    let data = null, sort = 'recent';
    const tap = (what) => { try { if (window.RL) window.RL.tap(what); } catch (e) { /* the page is closing */ } };
    function clock() {
      if (!data) return;
      const opts = { hour: 'numeric', minute: '2-digit' };
      if (data.h12 !== null) opts.hour12 = data.h12;
      $('#clock').textContent = new Date().toLocaleTimeString(data.lang, opts);
    }
    // Continue Playing: as many whole cards as fit the room left, never one cut off at the edge.
    function fitRow() {
      const row = $('.ss-row');
      if (!row || !row.clientHeight) return;
      const h = row.clientHeight;
      const rows = Math.max(1, Math.floor((h + GAP) / (78 + GAP)));
      row.style.setProperty('--rows', String(rows));
      row.style.setProperty('--rh', ((h - (rows - 1) * GAP) / rows) + 'px');
    }
    // Covers: whole rows fill the height exactly (rows of about 3:4 covers 78 wide), then as many
    // columns as fit share the width. A cover a little off 3:4 is cropped to fill its tile.
    function fitGrid() {
      const grid = $('#grid');
      if (!grid || !grid.clientHeight) return;
      const w = grid.clientWidth, h = grid.clientHeight;
      const rows = Math.max(1, Math.round((h + GAP) / (78 * 4 / 3 + GAP)));
      const ch = (h - (rows - 1) * GAP) / rows;
      const cols = Math.max(3, Math.round((w + GAP) / (ch * 3 / 4 + GAP)));
      const cw = (w - (cols - 1) * GAP) / cols;
      grid.style.setProperty('--cols', String(cols));
      grid.style.setProperty('--cw', cw + 'px');
      grid.style.setProperty('--ch', ch + 'px');
    }
    function fit() { fitRow(); fitGrid(); }
    function lit(id) {
      document.querySelectorAll('.top').forEach((el) => el.classList.remove('top'));
      if (!id) return;
      document.querySelectorAll('[data-open]').forEach((el) => { if (el.dataset.open === id) el.classList.add('top'); });
    }
    function order() {
      const grid = $('#grid');
      const tiles = {};
      grid.querySelectorAll('.ss-tile').forEach((el) => { tiles[el.dataset.open] = el; });
      (data.order[sort] || []).forEach((id) => { if (tiles[id]) grid.appendChild(tiles[id]); });
    }
    function words() {
      const w = data.words;
      $('[data-tab="home"] span').textContent = w.home;
      $('[data-tab="lib"] span').textContent = w.lib;
      document.querySelectorAll('[data-sort]').forEach((el) => { el.textContent = w[el.dataset.sort]; });
    }
    // What to show, from the launcher: the lists are drawn again where the player left them.
    window.rlDraw = (json) => {
      let d;
      try { d = JSON.parse(json); } catch (e) { return; }
      data = d;
      document.documentElement.lang = d.lang;
      document.documentElement.dir = d.dir;
      document.body.classList.toggle('oled', d.oled);
      words();
      const row = $('.ss-row'), x = row ? row.scrollLeft : 0, y = row ? row.scrollTop : 0;
      $('#home').innerHTML = d.home;
      const row2 = $('.ss-row');
      fitRow();
      if (row2) { row2.scrollLeft = x; row2.scrollTop = y; }
      const grid = $('#grid'), gy = grid.scrollTop;
      grid.innerHTML = d.tiles;
      if (!d.tiles) { const none = document.createElement('div'); none.className = 'ss-empty'; none.textContent = d.words.none; grid.appendChild(none); }
      order();
      fitGrid();
      grid.scrollTop = gy;
      lit(d.top);
      clock();
    };
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-tab],[data-sort],[data-play],[data-open]');
      if (!el || !data) return;
      if (el.dataset.tab) {
        document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b === el));
        document.querySelectorAll('.ss-pane').forEach((p) => p.classList.toggle('on', p.id === el.dataset.tab));
        return fit();
      }
      if (el.dataset.sort) {
        sort = el.dataset.sort;
        document.querySelectorAll('[data-sort]').forEach((b) => b.classList.toggle('on', b === el));
        order();
        $('#grid').scrollTop = 0;
        return;
      }
      if (el.dataset.play) return tap('play:' + el.dataset.play);
      tap('open:' + el.dataset.open);
    });
    addEventListener('resize', fit);
    setInterval(clock, 15000);
  }
  const PAGE_BODY = `<div id="ss"><header class="ss-top"><div class="ss-tabs"><button type="button" data-tab="home" class="on">${ICON.home}<span></span></button><button type="button" data-tab="lib">${ICON.lib}<span></span></button></div><span class="ss-clock" id="clock"></span></header>
<main><section id="home" class="ss-pane on"></section><section id="lib" class="ss-pane"><div class="ss-chips"><button type="button" data-sort="recent" class="on"></button><button type="button" data-sort="installed"></button><button type="button" data-sort="az"></button></div><div class="ss-grid" id="grid"></div></section></main></div>`;

  // The launcher's fonts, carried in the page itself.
  const FONTS = [['Figtree', '500', 'fonts/figtree-500.woff2'], ['Figtree', '600', 'fonts/figtree-600.woff2'], ['Figtree', '700', 'fonts/figtree-700.woff2'], ['Archivo', '100 900', 'fonts/archivo-wdth.woff2']];
  const dataUrl = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
  async function fontCss() {
    const faces = await Promise.all(FONTS.map(async ([family, weight, file]) => {
      const src = await dataUrl(await (await fetch(file)).blob());
      const stretch = family === 'Archivo' ? 'font-stretch:62% 125%;' : '';
      return `@font-face{font-family:${family};font-weight:${weight};${stretch}src:url(${src}) format("woff2")}`;
    }));
    return faces.join('\n');
  }
  // The player card's own look (app.css), so it's the same card as everywhere else.
  function cardCss() {
    const out = [];
    for (const sheet of document.styleSheets) {
      if (!/\/app\.css$/.test(sheet.href || '')) continue;
      let rules = [];
      try { rules = [...sheet.cssRules]; } catch (e) { continue; }
      for (const r of rules) if (r.selectorText && r.selectorText.startsWith('.pf-')) out.push(r.cssText);
    }
    return out.join('\n');
  }
  async function pageHTML() {
    const [fonts, look] = await Promise.all([fontCss(), fetch('second.css').then((r) => r.text())]);
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>${fonts}\n${cardCss()}\n${look}</style></head><body>${PAGE_BODY}<script>(${pageMain.toString()})();</script></body></html>`;
  }

  // ---------- keeping it up to date ----------
  // What Android answered, or null when it didn't get there: nothing counts as done then, and the next
  // tick tries again.
  // An answer that never comes counts as not got there after a few seconds, so the next tick (turning it
  // off, say) is never held up behind it. One call at a time is out (Android may be slow to answer one),
  // but turning it off doesn't wait behind an update that's still out.
  function send(args) {
    const lane = args.off ? 'off' : 'on';
    if (SS.out[lane]) return Promise.resolve(null);
    SS.out[lane] = true;
    const call = invoke('android_second', args).then((r) => r || {}, () => null).finally(() => { SS.out[lane] = false; });
    return Promise.race([call, new Promise((ok) => setTimeout(() => ok(null), 8000))]);
  }
  // Every moment or so: the page goes up once there's a screen for it, and what it shows is sent
  // again when it changed. Turned off in Settings, it comes down. Whether there's a screen is asked
  // even while it's off, so Settings can offer turning it back on.
  async function tick() {
    if (SS.busy || document.hidden || !S.settings || !S.droidDev) return;
    SS.busy = true;
    try { await step(); } finally { SS.busy = false; }
  }
  async function step() {
    const on = wanted();
    if (!on && (SS.page || SS.tried)) {
      if (!(await send({ off: true }))) return;
      SS.page = SS.tried = false;
      SS.sent = '';
    }
    if (!pad()) return;
    if (SS.screen === null) {
      const r = await send({});
      if (!r) return;
      SS.screen = !!r.screen;
    }
    if (!on || !SS.screen) return;
    const body = JSON.stringify(bodyOf());
    if (SS.page && body === SS.sent) return;
    if (!SS.page) {
      const html = await pageHTML().catch(() => '');
      if (!html) return;
      SS.tried = true;
      if (!(await send({ html, body }))) return;
      SS.page = true;
    } else {
      const r = await send({ body });
      if (!r) return;
      // Android no longer has the page (the launcher's window was made again): it goes up again.
      if (r.page === false) { SS.page = false; SS.sent = ''; return; }
    }
    SS.sent = body;
  }
  setInterval(tick, 1500);

  // Android: a second screen came or went (the Thor's lower screen turned on or off).
  window.secondScreen = (has) => { SS.screen = !!has; tick(); };
  // A tap on the second screen: the game's page up top, or Play.
  window.secondTap = (what) => {
    const m = /^(open|play):(.+)$/.exec(String(what || ''));
    if (!m || !wanted()) return;
    const id = m[2];
    if (!byId(id) && !S.library[id]) return;
    const ready = S.library[id] && !(S.jobs || {})[id];
    if (m[1] === 'play' && ready && window.playGame) return window.playGame(id);
    if (document.body.classList.contains('tv-on') && window.tvGame) return window.tvGame(id);
    if (window.phoneBp && window.phoneBp.on()) return window.phoneBp.game(id);
    if (window.phoneOn && window.phoneOn() && window.phoneGame) window.phoneGame(id);
  };
  // For Settings: whether to offer turning it off.
  window.secondHere = () => !!(SS.screen && S.droidDev && S.droidDev.pad);
})();
