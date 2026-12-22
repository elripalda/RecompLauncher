// The announcement bar: a message the website's admin puts across the top of the launcher
// (Launcher > Announcement bar), for outages, a new feature or a new version. It comes from the
// site's /announce.json (the `announce` command), asked at start, every 5 minutes while the window
// is in front, and on coming back to it. A small static file, so asking often costs the site nothing.
//
// Where it goes: on the desktop across the top of the page, beside the window buttons (in the
// page's flow, so nothing is covered); in Big Picture and the phone layout, a strip over the whole
// screen that moves the view down. The admin picks the places: `app` (the desktop view), `tv` (Big
// Picture on a computer), `android` (the Android app, phone layout and Big Picture alike), `ios` (the
// iPhone and iPad app).
(function () {
  const ICONS = {
    megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
    alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    sparkle: '<path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5l-8.4 8.4a2.1 2.1 0 0 1-3-3l8.4-8.4a4 4 0 0 0-2-2z"/><path d="M14.7 6.3 17 4l3 3-2.3 2.3"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
  };
  const LOOKS = ['solid', 'tint', 'tag'];
  const EVERY = 5 * 60e3;
  let bar = null; // the last good answer's bar (null: nothing to show)
  let askedAt = 0;
  const el = document.createElement('div');
  el.id = 'anbar';
  el.setAttribute('role', 'region');
  el.hidden = true;

  // Which view is on screen, and which of the admin's places that is.
  const mode = () => (document.body.classList.contains('tv-on') ? 'tv' : document.body.classList.contains('phone-on') ? 'phone' : 'desk');
  // iOS is a place of its own (`ios`), like Android: a message written for a computer (a new
  // Windows build, a feature the iPhone app doesn't have) isn't shown on an iPhone by being ticked there.
  const placeOf = (m) => (S.os === 'ios' ? 'ios' : S.os === 'android' ? 'android' : m === 'tv' ? 'tv' : 'app');
  const closedId = () => String(((S.settings || {}).ui || {}).an_closed || '');

  // Whether this bar shows here and now.
  function shows(b, m) {
    if (!b || typeof b.msg !== 'string' || !b.msg.trim() || !Array.isArray(b.where)) return false;
    if (!b.where.includes(placeOf(m))) return false;
    if (b.ends && Date.parse(b.ends) <= Date.now()) return false;
    return !(b.close && closedId() === String(b.id));
  }

  function html(b, m) {
    const hex = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#34F2E8';
    const ink = b.ink === '#FFFFFF' ? '#FFFFFF' : '#0B1220';
    const look = LOOKS.includes(b.look) ? b.look : 'solid';
    const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
    el.className = `anb-${look} anb-${m}`;
    el.style.setProperty('--anb', hex);
    el.style.setProperty('--anb-ink', ink);
    el.style.setProperty('--anb-tint', `rgba(${rgb},.16)`);
    // The window buttons over a Solid Flag take its words' colour (app.css, body.anb-desk).
    if (look === 'solid') document.body.style.setProperty('--anb-win', ink); else document.body.style.removeProperty('--anb-win');
    const ic = ICONS[b.icon] ? `<svg class="anb-ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[b.icon]}</svg>` : '';
    const msg = homeWord(b, 'msg');
    const link = httpsOnly(b.link);
    const label = homeWord(b, 'btn') || t('Learn More');
    return `<div class="anb-in">${ic}${look === 'tag' && b.tag ? `<span class="anb-tag">${esc(homeWord(b, 'tag'))}</span>` : ''}<span class="anb-msg" dir="auto" title="${esc(msg)}">${esc(msg)}</span>`
      + (link ? `<button type="button" class="anb-btn" data-anb="go">${esc(label)}${look === 'tag' ? ' <span aria-hidden="true">&rarr;</span>' : ''}</button>` : '')
      + (b.close ? `<button type="button" class="anb-x" data-anb="x" aria-label="${esc(t('Close'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>` : '')
      + '</div>';
  }

  // The bar where this view wants it, or taken away. Called on each answer and when the view changes.
  let drawn = '';
  function place() {
    const m = mode();
    const on = shows(bar, m);
    const key = on ? JSON.stringify([bar, m, curLang(), closedId()]) : '';
    if (key === drawn) { if (on && m === 'desk') reserve(); return; }
    drawn = key;
    const wasFixed = document.body.classList.contains('anb-fixed');
    if (!on) {
      el.hidden = true;
      document.body.classList.remove('anb-fixed', 'anb-desk');
      document.body.style.removeProperty('--anh');
    } else {
      el.innerHTML = html(bar, m);
      el.setAttribute('aria-label', t('Announcement'));
      el.hidden = false;
      if (m === 'desk') {
        const wrap = document.querySelector('.mainwrap');
        const main = document.getElementById('main');
        if (wrap && main && el.parentNode !== wrap) wrap.insertBefore(el, main);
        document.body.classList.remove('anb-fixed');
        document.body.classList.add('anb-desk');
        reserve();
      } else {
        if (el.parentNode !== document.body) document.body.appendChild(el);
        document.body.classList.remove('anb-desk');
        document.body.classList.add('anb-fixed');
        measure();
      }
    }
    // Big Picture and the phone layout size themselves to the space left under it.
    if (wasFixed !== document.body.classList.contains('anb-fixed') || document.body.classList.contains('anb-fixed')) dispatchEvent(new Event('resize'));
  }
  // The room it takes over Big Picture and the phone layout. An iPhone's Big Picture changes how the
  // page is scaled, and the bar's height with it (tv.js iosPage).
  function measure() {
    if (document.body.classList.contains('anb-fixed')) document.body.style.setProperty('--anh', el.offsetHeight + 'px');
  }
  window.announceFit = measure;
  // On the desktop the window's own buttons (and the Offline or Update pills beside them) sit over
  // the bar's right end: it keeps that much room free.
  function reserve() {
    const tb = document.querySelector('.topbar');
    if (!tb) return;
    let left = tb.clientWidth;
    for (const c of tb.children) if (!c.hidden && c.offsetWidth) left = Math.min(left, c.offsetLeft);
    el.style.setProperty('--anb-room', Math.max(0, tb.clientWidth - left + 8) + 'px');
  }

  async function ask() {
    askedAt = Date.now();
    let v = null;
    try { v = await invoke('announce'); } catch (e) { return; }
    if (!v || typeof v !== 'object') return; // the site couldn't be reached: what's shown stays
    bar = v.bar && typeof v.bar === 'object' ? v.bar : null;
    place();
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-anb]');
    if (!b || !bar) return;
    if (b.dataset.anb === 'x') {
      const id = String(bar.id);
      await saveUi({ an_closed: id }, true);
      drawn = '';
      return place();
    }
    const id = typeof bar.game === 'string' ? bar.game : '';
    if (id && byId(id)) {
      const m = mode();
      if (m === 'tv' && window.tvGame) return window.tvGame(id);
      if (m === 'phone' && window.phoneGame) return window.phoneGame(id);
      if (m === 'desk') return go('game', id);
    }
    const url = httpsOnly(bar.link);
    if (url) invoke('open_url', { url }).catch(fail);
  });

  // The view changing (Big Picture, the phone layout), the language, or a window button appearing.
  new MutationObserver(() => place()).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', () => { if (document.body.classList.contains('anb-desk')) reserve(); });
  setInterval(() => { if (windowInFront() && Date.now() - askedAt >= EVERY) ask(); else if (bar && bar.ends) place(); }, 60e3);
  addEventListener('focus', () => { if (Date.now() - askedAt >= 2 * 60e3) ask(); });
  window.announceAsk = ask;
  window.announceRedraw = () => { drawn = ''; place(); };
  ask();
})();
