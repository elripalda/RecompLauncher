'use strict';
// Gamer profiles in the launcher: the player's picture in their ring, and their card (level, title,
// calling card, numbers). The website decides all of it; the core asks it (prof.rs, prof_card) and
// this file only draws the answer. Desktop, Big Picture and the phone layout all draw with these.
(() => {
  // The signed-in player's own card: null until the website has answered (or when it has none to
  // show: profiles switched off, or a hidden profile).
  const P = S.prof = { me: null, of: '' };
  const GOLD = '#FFC857';
  // A picture from the website: only out of its own media folder, through the picture cache.
  const pic = (u) => (/^(https:\/\/(www\.)?recomp(store|launcher)\.com)?\/media\/[A-Za-z0-9._\/%-]+$/.test(String(u || '')) ? media(String(u)) : '');

  // The player's picture inside their ring. The ring fills with their level (the one everyone
  // starts with), is one colour, two colours in quarters, or a picture frame around the face.
  function pfAvatar(user, ring, level, size) {
    const u = user || {}, r = ring || { style: 'level' };
    const img = pic(u.avatar);
    const face = img ? `<img src="${esc(img)}" alt="" width="${size}" height="${size}">` : esc((u.username || '?').slice(0, 1).toUpperCase());
    const frame = r.style === 'art' ? pic(r.art) : '';
    const cls = frame ? ' pf-art' : r.style === 'split' ? ' pf-split' : '';
    const p = r.style === 'level' ? (level && level.max ? 100 : Math.max(0, Math.min(100, Number(level && level.pct) || 0))) : 100;
    return `<span class="pf-av${cls}" style="--s:${size}px;--p:${p};--ring:${bdgColour(r.c1, GOLD)};--ring2:${bdgColour(r.c2, '#EEF3F9')}"><i>${face}</i>${frame ? `<img class="pf-av-frame" src="${esc(frame)}" alt="">` : ''}</span>`;
  }

  // The signed-in player's card, when it's theirs (the account can change under it).
  function myCard() {
    const u = S.account && S.account.signedIn && S.account.user;
    return u && u.username && P.me && P.of === String(u.username).toLowerCase() ? P.me : null;
  }

  // The top of a player's card: who they are at a glance, on their calling card. acts is a page's
  // own buttons for it (already HTML), shown at its end. size is how large their picture is (Big
  // Picture draws it larger).
  function pfHero(c, acts, size) {
    const u = c.user || {}, lv = c.level || {}, st = c.stats || {};
    const art = c.card ? pic(c.card.art) : '';
    const tone = c.card && Array.isArray(c.card.tone) ? c.card.tone : [];
    const pos = { top: 'center 20%', center: 'center 46%', bottom: 'center 72%' }[(c.card && c.card.pos) || 'center'] || 'center 46%';
    const meta = [
      c.title && c.title.name ? `<b style="color:${bdgColour(c.title.color, GOLD)}">${esc(c.title.name)}</b>` : '',
      st.rank ? `<span>${esc(tf('Rank #{rank} of {players} players', { rank: fmtNum(st.rank), players: fmtNum(st.players || 0) }))}</span>` : '',
      c.country && c.country.name ? `<span>${esc(c.country.name)}</span>` : '',
    ].filter(Boolean).join('<i></i>');
    const next = c.next && Array.isArray(c.next.items) && c.next.items.length ? tf('Next reward at Level {n}: {what}', { n: c.next.level, what: c.next.items[0].name }) : '';
    const left = Math.max(0, (Number(lv.need) || 0) - (Number(lv.into) || 0));
    const pct = lv.max ? 100 : Math.max(0, Math.min(100, Number(lv.pct) || 0));
    return `<div class="pf-hero" style="--t1:${bdgColour(tone[0], '#16233a')};--t2:${bdgColour(tone[1], '#0f1829')}">
        ${art ? `<div class="pf-hero-art" style="background-image:url('${esc(art)}');background-position:${pos}"></div>` : ''}
        <div class="pf-hero-in">
          ${pfAvatar(u, c.ring, lv, Number(size) || 84)}
          <div class="pf-id">
            <div class="pf-name"><b>${esc(u.username || '')}</b><span class="pf-lvl">${esc(tf('Level {n}', { n: Number(lv.level) || 1 }))}</span></div>
            ${meta ? `<div class="pf-meta">${meta}</div>` : ''}
            <div class="pf-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${esc(tf('Level {n}', { n: Number(lv.level) || 1 }))}"><i style="width:${pct}%"></i></div>
            <div class="pf-prog-t"><span>${esc(lv.max ? t('Top level reached') : tf('{n} points to Level {level}', { n: left, level: (Number(lv.level) || 1) + 1 }))}</span>${next ? `<span>${esc(next)}</span>` : ''}</div>
          </div>
          ${acts ? `<div class="pf-acts">${acts}</div>` : ''}
        </div>
      </div>`;
  }

  // The card at the top of Settings > Account: the hero, and their numbers under it.
  function pfCard(c) {
    const st = c.stats || {};
    const stat = (n, name) => `<div><strong>${esc(n)}</strong><span>${esc(name)}</span></div>`;
    return `<div class="pf-card">
      ${pfHero(c)}
      <div class="pf-stats">${stat(fmtNum(st.points || 0), t('Points'))}${stat(fmtNum(st.score || 0), t('Score'))}${stat(fmtNum(st.unlocks || 0), t('Unlocks'))}${stat(fmtNum(st.mastered || 0), t('Mastered'))}${stat(fmtNum(st.beaten || 0), t('Beaten'))}${stat(st.played ? fmtTime(st.played) : '0', t('Played'))}</div>
    </div>`;
  }

  // Asks for the signed-in player's card, and has the account's spots drawn again when it changed.
  // Signed out, or an account with no name yet: there is no card.
  let asking = 0;
  async function loadMyCard() {
    const u = S.account && S.account.signedIn && S.account.user;
    const name = u && u.username ? String(u.username) : '';
    const turn = ++asking;
    let card = null;
    if (name) {
      try { card = ((await invoke('prof_card', { name })) || {}).card || null; } catch (e) { return; }
    }
    // An answer for an account that has since changed, or an older question's answer, is dropped.
    if (turn !== asking) return;
    const of = name.toLowerCase();
    if (P.of === of && JSON.stringify(P.me) === JSON.stringify(card)) return;
    P.me = card; P.of = of;
    renderAccountBits();
  }
  // New unlocks reached the account: the level or what they wear may have changed.
  T.event.listen('ach-profile', () => loadMyCard());

  Object.assign(window, { pfAvatar, pfHero, pfCard, myCard, loadMyCard });
})();
