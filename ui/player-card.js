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

  // Whether an animated ring may move. Not with Lighter Launcher (on by itself on handhelds, phones
  // and TV boxes) or the system asking for less motion (body.lighter, body.still: see applyLighter),
  // nor with the phone layout's Optimization Mode or Reduce Motion (.ph-lite, .ph-still). Then the
  // ring's still picture shows instead.
  function ringMoves() {
    const d = typeof document === 'undefined' ? null : document;
    const b = d && d.body && d.body.classList;
    if (b && (b.contains('lighter') || b.contains('still'))) return false;
    return !(d && typeof d.querySelector === 'function' && d.querySelector('.ph-lite, .ph-still'));
  }
  // Rings drawn this large or larger may move (a card, Customize, the leaderboard's top three).
  // Smaller ones (the side menu, list rows) always show the still picture: they're on screen the
  // whole time, often many at once, and too small for the movement to read.
  const RING_MOVES_AT = 64;

  // The player's picture inside their ring. The ring fills with their level (the one everyone
  // starts with), is one colour, two colours in quarters, or a picture frame around the face. A
  // picture frame can be animated (an animated WebP or PNG): it moves only where ringMoves allows.
  function pfAvatar(user, ring, level, size) {
    const u = user || {}, r = ring || { style: 'level' };
    const img = pic(u.avatar);
    const face = img ? `<img src="${esc(img)}" alt="" width="${size}" height="${size}">` : esc((u.username || '?').slice(0, 1).toUpperCase());
    const still = r.style === 'art' ? pic(r.art) : '';
    const anim = r.style === 'art' && Number(size) >= RING_MOVES_AT ? pic(r.anim) : '';
    const frame = (anim && ringMoves() ? anim : still) || '';
    // Both kept on the picture, so switching Lighter Launcher swaps them at once (pfRingsRefresh).
    const both = anim && still ? ` data-still="${esc(still)}" data-anim="${esc(anim)}"` : '';
    const cls = frame ? ' pf-art' : r.style === 'split' ? ' pf-split' : '';
    const p = r.style === 'level' ? (level && level.max ? 100 : Math.max(0, Math.min(100, Number(level && level.pct) || 0))) : 100;
    return `<span class="pf-av${cls}" style="--s:${size}px;--p:${p};--ring:${bdgColour(r.c1, GOLD)};--ring2:${bdgColour(r.c2, '#EEF3F9')}"><i>${face}</i>${frame ? `<img class="pf-av-frame" src="${esc(frame)}"${both} alt="">` : ''}</span>`;
  }
  // After Lighter Launcher, Reduce Motion or Optimization Mode changed: the animated rings already
  // on screen stop or start moving without the page being drawn again.
  function pfRingsRefresh() {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
    const go = ringMoves();
    document.querySelectorAll('img.pf-av-frame[data-anim]').forEach((img) => {
      const want = go ? img.dataset.anim : img.dataset.still;
      if (want && img.getAttribute('src') !== want) img.setAttribute('src', want);
    });
  }

  // The signed-in player's card, when it's theirs (the account can change under it).
  function myCard() {
    const u = S.account && S.account.signedIn && S.account.user;
    return u && u.username && P.me && P.of === String(u.username).toLowerCase() ? P.me : null;
  }

  // The top of a player's card: who they are at a glance, on their calling card. acts is a page's
  // own buttons for it (already HTML), shown at its end. size is how large their picture is (Big
  // Picture draws it larger).
  // Overdrive and Ultra supporters' names in their tier's colour, as on the website (the website
  // gives nameColor on cards and leaderboard rows: '', 'overdrive' or 'ultra').
  function pfNameCls(x) { return x === 'overdrive' || x === 'ultra' ? ` class="nc nc-${x}"` : ''; }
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
            <div class="pf-name"><b${pfNameCls(c.nameColor)}>${esc(u.username || '')}</b><span class="pf-lvl">${esc(tf('Level {n}', { n: Number(lv.level) || 1 }))}</span></div>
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
    const stat = (n, name, full) => `<div${full ? ` title="${esc(full)}"` : ''}><strong>${esc(n)}</strong><span>${esc(name)}</span></div>`;
    // The tile is narrow: whole hours once there's an hour ("9 hrs", as on the shared card), the
    // exact time when you point at it.
    const secs = st.played || 0;
    const played = !secs ? '0' : secs < 3600 ? fmtTimeShort(secs) : fmtTimeShort(Math.round(secs / 3600) * 3600);
    return `<div class="pf-card">
      ${pfHero(c)}
      <div class="pf-stats">${stat(fmtNum(st.points || 0), t('Points'))}${stat(fmtNum(st.score || 0), t('Score'))}${stat(fmtNum(st.unlocks || 0), t('Unlocks'))}${stat(fmtNum(st.mastered || 0), t('Mastered'))}${stat(fmtNum(st.beaten || 0), t('Beaten'))}${stat(played, t('Played'), secs >= 3600 ? fmtTime(secs) : '')}</div>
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

  // ---------- Settings > Account: Your Profile ----------
  // Their username and picture, changed here without the website. The website decides everything
  // (a name once every 45 days, which pictures it takes); this asks it and shows what it said.
  const NAME_OK = /^[A-Za-z0-9_]{3,20}$/;
  const PIC_MAX = 5 * 1024 * 1024;
  const PIC_KINDS = ['image/png', 'image/jpeg', 'image/webp'];
  const nameNow = () => { const u = S.account && S.account.signedIn && S.account.user; return u && u.username ? String(u.username) : ''; };
  const errOf = (e) => t(String(e && e.message ? e.message : e));
  // The account's spots, Settings > Account among them, drawn again.
  const again = () => renderAccountBits();

  // What the website says they can change right now: when the next name change opens, and whether
  // they have a picture of their own. Asked once per account, and again after a change.
  function mine() { return P.mine && P.mineOf === nameNow().toLowerCase() ? P.mine : null; }
  let mineFor = '';
  async function loadMine(fresh) {
    const of = nameNow().toLowerCase();
    if (!of || (mineFor === of && !fresh)) return;
    mineFor = of;
    try {
      const L = (await invoke('prof_locker')) || {};
      if (nameNow().toLowerCase() !== of) return;
      P.mine = { rename: L.rename || null, own: !!L.avatar }; P.mineOf = of;
      again();
    } catch (e) { /* the rows stand as they are; the website says no itself if a change can't be made */ }
  }

  // What they can change right now, for whichever layout draws it (asked for when not known yet):
  // null without a card (profiles off, hidden, or offline), else whether the name must wait, the
  // words under Username, and whether they have a picture of their own to remove.
  function pfMine() {
    const a = S.account || {};
    if (!myCard() || a.offline) return null;
    const m = mine();
    if (!m) loadMine();
    const rn = (m && m.rename) || {};
    const wait = !!(rn.can === false && rn.at);
    return { wait, own: !!(m && m.own), nameHelp: wait ? tf('You can change it again on {date}.', { date: date(rn.at * 1000) }) : tf('You can change your username once every {n} days.', { n: Number(rn.days) || 45 }) };
  }

  // The rows under the player's card. Nothing without a card.
  function pfSettings(group, row) {
    const m = pfMine();
    if (!m) return '';
    const { wait, nameHelp } = m;
    const nameBtn = `<button type="button" class="btn sm" data-act="pf-name"${wait ? ' disabled' : ''}>${esc(t('Change'))}</button>`;
    const picBtns = `<span class="acts">${m.own ? `<button type="button" class="btn sm" data-act="pf-pic-off">${esc(t('Remove'))}</button>` : ''}<button type="button" class="btn sm" data-act="pf-pic">${esc(t('Upload'))}</button></span>`;
    const look = `<button type="button" class="btn sm" data-act="pf-look">${esc(t('Customize'))}</button>`;
    return group(t('Your Profile'), row(t('Username'), nameHelp, nameBtn)
      + row(t('Your Picture'), t('A PNG, JPG or WebP image under 5 MB.'), picBtns)
      + row(t('Your Look'), t('Calling card, avatar ring, title, badges and links.'), look));
  }

  // After a change: the account (its name and picture), their card, and what can change next.
  async function changed() {
    await loadAccount(true);
    await loadMyCard();
    await loadMine(true);
    again();
  }

  // Asks the website for a new username. '' when it's theirs now (said, and everything drawn
  // again), else why not: the website's own words, or nothing to say for a name that is no change.
  async function rename(name) {
    const was = nameNow();
    if (!NAME_OK.test(name)) return t('3 to 20 letters, numbers or underscores.');
    if (name === was) return '';
    try { await invoke('prof_change', { what: 'name', body: { username: name } }); } catch (e) { return errOf(e); }
    toast(t('Username changed.'));
    changed();
    return '';
  }

  function nameModal() {
    const was = nameNow();
    const m = modal(`<h2>${esc(t('Change Username'))}</h2><p>${esc(tf('You can change your username once every {n} days.', { n: Number(((mine() || {}).rename || {}).days) || 45 }))}</p>
      <input class="field" id="pf-name" type="text" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(was)}" aria-label="${esc(t('Username'))}">
      <p class="muted pf-name-rule">${esc(t('3 to 20 letters, numbers or underscores.'))}</p>
      <p class="err" id="pf-name-err" hidden></p>
      <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes" disabled>${esc(t('Save'))}</button></div>`, async (x, close) => {
      if (x.dataset.x !== 'yes') return;
      const name = f.value.trim(), err = $('#pf-name-err', m);
      if (!NAME_OK.test(name) || name === was) return f.focus();
      x.disabled = true; err.hidden = true; m.dataset.busy = '1';
      const no = await rename(name);
      delete m.dataset.busy;
      if (!no) return close();
      err.textContent = no; err.hidden = false; x.disabled = false; f.focus();
    }, t('Change Username'));
    const f = $('#pf-name', m), yes = $('[data-x="yes"]', m);
    f.focus(); f.select();
    f.addEventListener('input', () => { const v = f.value.trim(); yes.disabled = !NAME_OK.test(v) || v === was; $('#pf-name-err', m).hidden = true; });
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !yes.disabled) yes.click(); });
  }

  // Why a chosen file can't be their picture, or '' when it can be sent.
  function picNo(file) {
    if (!file || !PIC_KINDS.includes(file.type)) return t('Use a PNG, JPG or WebP image.');
    if (file.size > PIC_MAX) return t('Use a picture under 5 MB.');
    return '';
  }
  const picData = (file) => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => no(new Error('Use a PNG, JPG or WebP image.'));
    r.readAsDataURL(file);
  });
  async function sendPic(file, btn) {
    const no = picNo(file);
    if (no) return toast(no, true);
    if (btn) btn.disabled = true;
    try {
      await invoke('prof_picture', { data: await picData(file) });
      toast(t('Picture changed.'));
      await changed();
    } catch (e) { toast(errOf(e), true); if (btn) btn.disabled = false; }
  }
  function pickPic(btn) {
    const f = document.createElement('input');
    f.type = 'file'; f.accept = PIC_KINDS.join(',');
    f.addEventListener('change', () => { if (f.files && f.files[0]) sendPic(f.files[0], btn); });
    f.click();
  }

  async function pfAct(act, el) {
    if (act === 'pf-name') return nameModal();
    if (act === 'pf-pic') return pickPic(el);
    if (act === 'pf-look') { if (S.ach) S.ach.ptab = 'cz'; return go('achievements'); }
    if (act === 'pf-pic-off') {
      el.disabled = true;
      try { await invoke('prof_change', { what: 'picture-off', body: {} }); toast(t('Picture removed.')); await changed(); }
      catch (e) { toast(errOf(e), true); el.disabled = false; }
    }
  }

  Object.assign(window, { pfNameCls, pfAvatar, pfRingsRefresh, pfPic: pic, pfHero, pfCard, myCard, loadMyCard, pfSettings, pfAct, pfPicNo: picNo, pfMine, pfRename: rename });
})();
