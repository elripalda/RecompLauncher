'use strict';
// Recomp Achievements: the game page's Achievements tab, with its dev tools. Only for accounts the
// website lets in (test accounts for now): the tab doesn't show for anyone else. The core does the
// channel, the toasts, the local store and the syncing (ach.rs).
(() => {
  const A = (S.ach = S.ach || { allowed: false, games: {}, log: {}, mem: {}, rule: {}, devOpen: false });
  A.discMsg = A.discMsg || {};
  A.folderMsg = A.folderMsg || {};
  const STAR = (on) => `<svg class="ach-star${on ? ' on' : ''}" viewBox="0 0 64 64" width="40" height="40" aria-hidden="true"><path d="M32 5.5l7.9 16.1 17.7 2.6-12.8 12.5 3 17.6L32 46l-15.8 8.3 3-17.6L6.4 24.2l17.7-2.6z"/></svg>`;
  const onTab = (id) => S.view === 'game' && S.arg === id && S.tab === 'ach';
  const REASONS = {
    earlier: N_('Unlocked before this session'),
    save_loaded: N_('Came back with a loaded save'),
  };
  const why = (r) => {
    if (!r) return '';
    if (REASONS[r]) return t(REASONS[r]);
    if (r.startsWith('casual:')) return tf('The game said: {reason}', { reason: r.slice(7) });
    if (r.startsWith('voids:')) return tf('A setting that voids unlocks was on: {keys}', { keys: r.slice(6) });
    return r;
  };

  async function access(fresh) {
    try { A.allowed = !!(await invoke('ach_access', { fresh: !!fresh })).allowed; } catch (e) { A.allowed = false; }
    if (S.view === 'game') refreshGame();
  }
  async function load(id, fresh) {
    try { A.games[id] = await invoke('ach_game', { id, fresh: !!fresh }); } catch (e) { A.games[id] = { allowed: false }; }
    if (A.games[id] && A.games[id].allowed === false) A.allowed = false;
    if (onTab(id) || offeredOnTab(id)) refreshGame();
    if (window.tvRefresh) window.tvRefresh();
  }
  // The player's level, boards and games, asked again (refresh.js).
  window.achStatusAgain = () => {
    loadStatus(true);
    // The players' leaderboard: the one picked is asked for again, the others when they're picked.
    const key = pkey(), picked = A.pboards[key];
    A.pboards = picked ? { [key]: picked } : {};
    if (picked) loadPlayers(true);
    // The achievements and boards of the games on screen, the page's picked one too. The others are
    // read again when they open, which the strip on a game's page does once per game (stripAsk).
    const shown = uniq([...gamesOnScreen(), A.bgame].filter(Boolean));
    forgetGames(shown, [A.games, A.web]);
    stripAsk.clear();
    for (const id of shown) {
      if (A.games[id]) load(id, true);
      if (A.web[id]) loadWeb(id);
    }
  };
  // Asked again for a game whose achievements were read before (it's played in another edition now).
  window.achAgain = (id) => { if (A.games[id]) load(id, true); };
  let logTimer = 0;
  async function loadLog(id) {
    try { A.log[id] = await invoke('ach_log', { id }); } catch (e) { A.log[id] = []; }
    const box = $('#ach-log');
    if (box && onTab(id)) { const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 8; box.innerHTML = logLines(id); if (end) box.scrollTop = box.scrollHeight; }
  }

  window.achTabs = (id) => (A.allowed && (byId(id) || S.library[id]) ? [['ach', t('Achievements'), '']] : []);

  const WEB_A = 'https://recomplauncher.com/achievements';
  const TYPES = { win: N_('Win'), progression: N_('Progression'), missable: N_('Missable') };
  const WARN = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/></svg>';
  const FLAG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 22V4M4 4h13l-2 4 2 4H4"/></svg>';
  const KINDS = [['didnt_unlock', N_('Didn\'t unlock')], ['too_early', N_('Unlocked by itself or too early')], ['wrong_text', N_('Wrong name or description')], ['other', N_('Something else')]];
  // Unlocks saved on this PC that haven't reached the profile yet: how many, and Send Now. The
  // launcher also sends them by itself (when it opens, and again after a hiccup).
  const waitingRow = (id, d) => {
    const w = d.waiting || {};
    const n = Number(w.n) || 0;
    if (!n) return '';
    const held = Number(w.held) || 0;
    const msg = held >= n
      ? tn(n, '1 unlock is saved on this PC, but the website doesn\'t know this game yet, so it isn\'t on your profile.', '{n} unlocks are saved on this PC, but the website doesn\'t know this game yet, so they aren\'t on your profile.')
      : tn(n, '1 unlock is saved on this PC and waiting to reach your profile.', '{n} unlocks are saved on this PC and waiting to reach your profile.');
    return `<div class="set-row" style="margin-top:12px"><div class="k"><b>${esc(t('Waiting to Send'))}</b><span>${esc(msg)}</span></div><button type="button" class="btn sm" data-ach="send-now" data-id="${esc(id)}">${esc(t('Send Now'))}</button></div>`;
  };
  // How many players have it: "12% of players", or "Nobody yet". rate is 0 to 1.
  const rarityText = (rate) => {
    if (rate == null || rate === '') return '';
    // A fraction (0.125), or a percentage already (12.5) from older answers.
    const p = Number(rate) > 1 ? Number(rate) : Number(rate) * 100;
    if (!(p > 0)) return t('Nobody yet');
    return tf('{pct}% of players', { pct: p < 0.1 ? '<0.1' : p < 1 ? p.toFixed(1) : String(Math.round(p)) });
  };
  // One achievement's, in `mine` (what the website knows of the game). Only with a rate for it: no
  // entry means not counted yet, not "nobody has it".
  const rarityOf = (mine, id) => rarityText(((mine.rarity || {})[id] || {}).rate);
  // The same share on its own, written the way the player's language writes a percentage: "0.4%".
  const rarityPct = (rate) => {
    const r = Number(rate) || 0;
    const pct = (x, digits) => new Intl.NumberFormat(curLocale(), { style: 'percent', maximumFractionDigits: digits }).format(x);
    return r < 0.001 ? '<' + pct(0.001, 1) : r < 0.01 ? pct(r, 1) : pct(r, 0);
  };
  const isBonus = (a) => a && (a.bonus === true || a.bonus === 1 || a.bonus === 'true');
  A.web = A.web || {};
  A.reportedNow = A.reportedNow || {};
  async function loadWeb(game) {
    try { const v = await invoke('ach_game_web', { game }); if (!same(v, A.web[game])) { A.web[game] = v || {}; if (onTab(game)) refreshGame(); redraw(); } } catch (e) { A.web[game] = A.web[game] || {}; }
  }
  // A board's top players, whatever the website calls the list.
  const topOf = (b) => (b && (b.top || b.entries || b.rows || b.players)) || [];
  const nameIn = (r) => r.username || r.user || r.name || '';
  const profileUrl = (name) => `${WEB_A}/u/${encodeURIComponent(name)}`;

  // The player's best on a leaderboard, with its rank when it's in the website's top list: what this PC
  // kept, else their row in that list. Null when there is neither.
  function myBest(kept, web) {
    const me = (S.account && S.account.user && S.account.user.username) || '';
    const row = me ? topOf(web).find((r) => nameIn(r) === me) : null;
    if (!kept && !row) return null;
    return { rank: row && row.rank, ...(kept || { value: row.value }) };
  }
  // The recomp and version a leaderboard result was made in: recomps of one game can share a board.
  // '' while the website doesn't say.
  function madeIn(r) {
    const recomp = r.recomp ? byId(r.recomp) : null;
    return [recomp && recompName(recomp), r.version && verText(r.version)].filter(Boolean).join(' ');
  }
  // The pages a core event about a game's achievements is for: its own, and those of the recomps
  // sharing them, as the event names the game they're shared with.
  function pagesFor(game) {
    const sharing = Object.keys(A.games).filter((id) => A.games[id] && A.games[id].goes_by === game);
    return uniq([idOnPage(game), ...sharing]);
  }
  // Says whose achievements these are when they're another recomp's.
  function sharedLine(d) {
    if (!d.shared) return '';
    const other = byId(d.goes_by);
    const name = other ? recompName(other) : d.shared_name || d.goes_by;
    return tf('Shared with {name}: an unlock in one counts in both.', { name });
  }
  // A game without a list shows the one another recomp of the same game has (the core's `offer`):
  // whether that game's achievements are on the page this way, and the line that says so.
  const offeredOnTab = (id) => S.view === 'game' && S.tab === 'ach' && ((A.games[S.arg] || {}).offer || {}).id === id;
  const offerLine = () => t('There is an existing list of achievements for this title. The developer may add support so they can be unlocked with this recomp.');
  // That list without the player's own progress, which they made in the other recomp.
  const asOffered = (d) => ({ ...d, unlocks: [], unlocked: [], progress: {}, broken: {}, mastered: false, mine: { rarity: (d.mine || {}).rarity } });
  function offerCount(d) {
    const { main } = partsOf(d);
    const pts = main.reduce((sum, x) => sum + (Number(x.points) || 0), 0);
    return tf('{n} achievements · {pts} pts', { n: fmtN(main.length), pts: fmtN(pts) });
  }
  function offerCards(d) {
    const { id, name } = d.offer;
    if (A.games[id] === undefined) { A.games[id] = null; load(id, true); }
    const theirs = A.games[id];
    if (theirs) theirs.id = id;
    const d2 = theirs ? asOffered(theirs) : null;
    const { shown, main, bonus } = partsOf(d2 || {});
    const rows = (list) => `<div class="card ach-list">${list.map((x) => row(x, d2, true)).join('')}</div>`;
    return `<div class="card"><p style="margin:0">${esc(offerLine())}</p>${shown.length ? `<p class="muted" style="margin:6px 0 0">${esc(offerCount(d2))}</p>` : ''}<div style="margin-top:12px"><button type="button" class="btn sm" data-act="open" data-id="${esc(id)}">${esc(tf('Open {name}', { name }))}</button></div></div>
      ${main.length ? rows(main) : ''}${bonus.length ? `<section class="ach-sec"><div class="ach-sec-h"><h3>${esc(t('Bonus'))}</h3></div>${rows(bonus)}</section>` : ''}`;
  }
  // One leaderboard: its title, the player's best and the top 10.
  function lbCard(game, b, kept) {
    const web = ((A.web[game] || {}).leaderboards || []).find((x) => String(x.id) === String(b.id)) || {};
    const fmt = b.format || web.format || 'score';
    const me = (S.account && S.account.user && S.account.user.username) || '';
    const top = topOf(web).slice(0, 10);
    const mineBest = myBest(kept, web);
    const best = mineBest ? `<b>${esc(fmtValue(mineBest.value, fmt))}</b>${mineBest.rank ? `<em>#${esc(String(mineBest.rank))}</em>` : ''}${mineBest.ranked === false ? `<small>${esc(t('Casual'))}</small>` : ''}` : `<span class="muted">${esc(t('No entry yet'))}</span>`;
    const rows = top.length
      ? `<ol class="ach-lb-top">${top.map((r, i) => `<li class="${nameIn(r) === me ? 'you' : ''}"><span>${esc(String(r.rank || i + 1))}</span><button type="button" class="ach-lb-name" data-player="${esc(nameIn(r))}">${esc(nameIn(r))}</button><b>${esc(r.display || fmtValue(r.value, fmt))}</b>${madeIn(r) ? `<small>${esc(madeIn(r))}</small>` : ''}</li>`).join('')}</ol>`
      : `<p class="muted ach-lb-none">${esc(A.web[game] ? t('Nobody has an entry yet.') : t('Loading…'))}</p>`;
    return `<div class="card ach-lb"><div class="ach-lb-h"><b>${esc(b.title || web.title || t('Leaderboard'))}</b>${b.description || web.description ? `<span>${esc(b.description || web.description)}</span>` : ''}</div><div class="ach-lb-me"><span>${esc(t('Your Best'))}</span>${best}</div>${rows}</div>`;
  }
  // Even rows: two per row, a last odd one full width (the CSS does that part).
  const lbGrid = (cards) => `<div class="ach-lbs">${cards.join('')}</div>`;

  // `offered`: a row of a list this recomp doesn't have (offerCards), with nothing to unlock or report.
  function row(a, d, offered = false) {
    const id = Number(a.id);
    const mine = d.mine || {};
    const u = (d.unlocks || []).find((x) => x.id === id);
    const fromSite = !u && (d.unlocked || []).includes(id);
    const got = !!u || fromSite;
    const pr = (d.progress || {})[id];
    const broken = (d.broken || {})[id];
    const pts = Number(a.points) || 0;
    const ranked = u ? (u.ranked != null ? u.ranked : !u.casual) : fromSite;
    const tag = got
      ? `<span class="tag ${ranked ? 'ok' : ''}" title="${esc(u ? why(u.server_reason || u.reason) : '')}">${esc(ranked ? t('Ranked') : t('Casual'))}</span>`
      : offered ? '' : `<span class="tag">${esc(t('Locked'))}</span>`;
    const type = TYPES[String(a.type || '').toLowerCase()] ? String(a.type).toLowerCase() : '';
    const typeTag = type ? `<span class="ach-type t-${type}">${type === 'missable' ? WARN : ''}${esc(t(TYPES[type]))}</span>` : '';
    const rare = rarityOf(mine, id);
    const rep = A.reportedNow[`${d.id}:${id}`] || (mine.reported || {})[id];
    const repTag = rep === 'open' ? `<span class="ach-rep">${esc(t('Reported'))}</span>` : rep === 'fixed' ? `<span class="ach-rep fixed">${esc(t('Fixed'))}</span>` : '';
    const bar = !got && pr && pr.target ? `<div class="ach-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${pr.target}" aria-valuenow="${pr.value}"><i style="width:${Math.min(100, (pr.value / pr.target) * 100)}%"></i></div><span class="ach-pr">${esc(tf('{n} of {total}', { n: fmtN(pr.value), total: fmtN(pr.target) }))}</span>` : '';
    const when = u ? `<span class="ach-when">${esc(date(u.at * 1000))}${u.casual && !u.ranked ? ' · ' + esc(why(u.server_reason || u.reason)) : ''}</span>` : '';
    const miss = type === 'missable' && !got ? `<span class="ach-miss">${WARN}${esc(t('Can be missed. Read the description before playing on.'))}</span>` : '';
    const meta = [rare ? `<span class="ach-rare">${esc(rare)}</span>` : '', repTag].filter(Boolean).join('');
    return `<div class="ach-row${got ? ' got' : ''}">${achIcon(a.icon, 40, !got) || STAR(got)}<div class="ach-k"><div class="ach-t"><b>${esc(a.title || tf('Achievement {n}', { n: id }))}</b>${typeTag}</div><span>${esc(a.description || '')}</span>${miss}${bar}${when}${broken ? `<span class="ach-broken">${esc(tf('This rule can\'t be checked in this version: {why}', { why: broken }))}</span>` : ''}${meta ? `<div class="ach-meta">${meta}</div>` : ''}</div><div class="ach-side"><span class="ach-pts">${pts ? esc(tf('{n} pts', { n: pts })) : ''}</span>${tag}${offered ? '' : `<button type="button" class="ach-flag" data-ach="report" data-id="${esc(d.id)}" data-aid="${id}" title="${esc(t('Report a Problem'))}" aria-label="${esc(t('Report a Problem'))}">${FLAG}</button>`}</div></div>`;
  }

  function logLines(id) {
    const l = A.log[id] || [];
    if (!l.length) return `<p class="muted" style="margin:0">${esc(t('Nothing yet. Start the game from here: its messages show as they come.'))}</p>`;
    return l.slice(-250).map((x) => `<div class="ach-ln d${x.dir === '<' ? 'in' : x.dir === '>' ? 'out' : x.dir === '!' ? 'bad' : 'note'}"><span>${esc(new Date(x.at * 1000).toLocaleTimeString(curLocale(), timeOpts({})))}</span><b>${esc(x.dir)}</b><code>${esc(x.line)}</code></div>`).join('');
  }

  function hexDump(base, hex) {
    const b = (hex.match(/../g) || []);
    const rows = [];
    for (let i = 0; i < b.length; i += 8) {
      const chunk = b.slice(i, i + 8);
      const ascii = chunk.map((h) => { const c = parseInt(h, 16); return c >= 32 && c < 127 ? String.fromCharCode(c) : '.'; }).join('');
      rows.push(`<div><span>${(base + i).toString(16).padStart(8, '0')}</span><code>${chunk.join(' ')}</code><i>${esc(ascii)}</i></div>`);
    }
    return rows.join('') || `<p class="muted" style="margin:0">${esc(t('The game sent nothing back for that address.'))}</p>`;
  }

  function ruleResult(r) {
    if (!r) return '';
    if (r.error) return `<p class="ach-bad">${esc(r.error)}</p>`;
    const g = (r.groups || []).map((x, i) => `<div class="ach-grp"><b>${esc(i === 0 ? t('Core') : tf('Alternative {n}', { n: i }))}: ${esc(x.true ? t('true') : t('false'))}</b>${(x.parts || []).map((p) => `<code class="${p.true === true ? 'yes' : p.true === false ? 'no' : ''}">${esc(p.text)}${p.left != null ? ` → ${esc(String(p.left))} vs ${esc(String(p.right))}` : p.value != null ? ` → ${esc(String(p.value))}` : ''}</code>`).join('')}</div>`).join('');
    return `<p class="ach-verdict ${r.true ? 'yes' : 'no'}">${esc(r.true ? t('True right now') : t('Not true right now'))}</p>${g}${(r.notes || []).map((n) => `<p class="muted" style="margin:6px 0 0">${esc(n)}</p>`).join('')}`;
  }

  function devTools(id, d) {
    const m = A.mem[id] || { addr: '0', size: 64 };
    const r = A.rule[id] || { text: '' };
    const live = d.live ? (d.connected ? t('Connected') : t('Running, not connected')) : t('Not running');
    return `<div class="card ach-dev"><div class="card-h"><h3>${esc(t('Developer Tools'))}</h3><span class="tag">${esc(live)}</span></div>
      <p class="muted" style="margin:6px 0 14px">${esc(d.session ? tf('Session {id}', { id: d.session }) : t('A session starts when you press Play.'))}${d.hello ? ' · ' + esc(tf('SDK {sdk}, {console}', { sdk: d.hello.sdk, console: originName(d.hello.console) || '—' })) : ''}${d.found ? ' · ' + esc(tf('ReXGlue unlock file: {folder}', { folder: d.found })) : ''}</p>
      <div class="ach-two">
        <div class="ach-tool"><b>${esc(t('Channel Log'))}</b><div class="ach-log" id="ach-log">${logLines(id)}</div></div>
        <div class="ach-tool"><b>${esc(t('Memory Viewer'))}</b>
          <div class="ach-inline"><input class="field" id="ach-addr" value="${esc(m.addr)}" spellcheck="false" aria-label="${esc(t('Address (hex)'))}" placeholder="${esc(t('Address (hex)'))}"><select class="sel" id="ach-size" aria-label="${esc(t('Bytes'))}">${[16, 32, 64, 128, 256].map((n) => `<option${Number(m.size) === n ? ' selected' : ''}>${n}</option>`).join('')}</select><button type="button" class="btn" data-ach="peek" data-id="${esc(id)}"${d.connected ? '' : ' disabled'}>${esc(t('Read'))}</button></div>
          <div class="ach-hex">${m.hex != null ? hexDump(m.base || 0, m.hex) : m.error ? `<p class="ach-bad">${esc(m.error)}</p>` : `<p class="muted" style="margin:0">${esc(t('Reads the running game\'s memory through its channel.'))}</p>`}</div>
        </div>
      </div>
      <div class="ach-tool" style="margin-top:14px"><b>${esc(t('Rule Tester'))}</b>
        <div class="ach-inline"><input class="field ach-mono" id="ach-rule" value="${esc(r.text)}" spellcheck="false" placeholder="0xH0019=2_0xH0010>5" aria-label="${esc(t('Rule'))}"><button type="button" class="btn" data-ach="rule" data-id="${esc(id)}"${d.connected ? '' : ' disabled'}>${esc(t('Test'))}</button></div>
        <div class="ach-rule-out">${ruleResult(r.result)}</div>
      </div>
      <div class="ach-acts"><button type="button" class="btn" data-ach="toast" data-id="${esc(id)}">${esc(t('Show Test Toast'))}</button><button type="button" class="btn" data-ach="toast-m" data-id="${esc(id)}">${esc(t('Show Mastered Toast'))}</button><button type="button" class="btn danger" data-ach="reset" data-id="${esc(id)}">${esc(t('Reset This Game\'s Unlocks'))}</button></div>
    </div>`;
  }

  // Start Over: a player takes a game's achievements off their profile to earn them again (the core
  // does the work, ach_reset_game). Only once there's something to reset, and not while a maker
  // tests a draft (those unlocks clear by themselves).
  const resetRow = (id, d) => {
    if (d.testing || !(d.unlocked || []).length) return '';
    return `<div class="set-row" style="margin-top:12px"><div class="k"><b>${esc(t('Start Over'))}</b><span>${esc(t('Take this game\'s achievements off your profile and earn them again.'))}</span></div><button type="button" class="btn sm danger" data-ach="reset-game" data-id="${esc(id)}">${esc(t('Reset Achievements'))}</button></div>`;
  };
  function resetGame(id) {
    const name = (byId(id) || S.library[id] || {}).name || id;
    const g = (S.library && S.library[id]) || {};
    // An Xbox 360 game keeps its own achievement file, which the reset moves aside.
    const ownFile = !!(A.games[id] || {}).found;
    const what = ownFile
      ? t('Every achievement in this game comes off your profile and this PC, so you can earn them all again as Ranked. The game\'s own achievement file is moved aside too (it stays next to the old one), so the game shows them as locked again.')
      : t('Every achievement in this game comes off your profile and this PC, so you can earn them all again as Ranked.');
    modal(`<h2>${esc(tf('Reset achievements for {name}?', { name }))}</h2><p>${esc(what)}</p><p class="muted">${esc(t('Your points and Mastered for this game go too. This can\'t be undone.'))}</p><div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Keep Them'))}</button><button type="button" class="btn danger" data-x="yes">${esc(t('Reset'))}</button></div>`, async (x, close) => {
      if (x.dataset.x !== 'yes') return;
      close();
      let r = {};
      try { r = await invoke('ach_reset_game', { id, install: g.path || null }); } catch (err) { r = { error: 'offline' }; }
      if (r.error === 'running') toast(t('Close the game first, then reset.'), true);
      else if (r.error) toast(t('The website couldn\'t be reached, so nothing was reset. Try again in a moment.'), true);
      else if (r.file_error) toast(t('Reset done, but the game\'s own achievement file couldn\'t be moved, so the game still shows them. Close anything using it and reset again.'), true);
      else if (r.file_unsure) toast(t('Reset done, but the game\'s own achievement file couldn\'t be found, so old achievements may come back the next time you play.'), true);
      else toast(tf('Achievements for {name} were reset.', { name }));
      load(id, true);
    }, t('Reset achievements'));
  }

  // Whether the player has Mastered or Beaten a game, as its page says it on every screen.
  // Mastered is the core's own count against today's list, not the website's award, which stays
  // once given even after a list grows: one achievement unlocked of a list that has more since
  // isn't Mastered here.
  function standing(d) {
    const mastered = !!d.mastered;
    return { mastered, beaten: !mastered && !!(d.mine || {}).beaten };
  }
  // What a game's page shows of its achievements, on the desktop and in Big Picture.
  function partsOf(d) {
    const list = d.list && Array.isArray(d.list.achievements) ? d.list.achievements : [];
    // A native list (Xbox 360) can come without titles: its unlocks show by number.
    const shown = list.length ? list : (d.unlocks || []).map((u) => ({ id: u.id, title: '', points: 0 }));
    const main = shown.filter((x) => !isBonus(x)), bonus = shown.filter(isBonus);
    const has = (x) => (d.unlocked || []).map(Number).includes(Number(x.id));
    const got = main.filter(has).length;
    // (Hide Unlocked) The player's choice, kept for every game: only the achievements still to get.
    // Not for a list without names, which has only the unlocked ones to show.
    const canHide = list.length > 0 && got > 0;
    const hideGot = canHide && !!((S.settings.ui || {}).ach_hide_got);
    const need = hideGot ? main.filter((x) => !has(x)) : main;
    // A native list with only a "total" (no names yet) counts against that.
    const of = list.length ? main.length : Math.max(shown.length, Number(d.count) || 0);
    return { list, shown, main, bonus, has, got, canHide, hideGot, need, of };
  }
  async function hideUnlocked(on) {
    await saveUi({ ach_hide_got: on }, true);
    render(true);
    if (window.tvRefresh) window.tvRefresh();
  }

  window.achBody = (a) => {
    const id = a.id;
    const d = A.games[id];
    if (!d) { load(id, true); return `<div class="stack"><div class="card"><p class="muted" style="margin:0">${esc(t('Loading achievements…'))}</p></div></div>`; }
    d.id = id;
    if (!A.loaded || A.loaded !== id) { A.loaded = id; load(id, true); loadLog(id); }
    const mine = d.mine || {};
    const { list, shown, main, bonus, has, got, canHide, hideGot, need, of } = partsOf(d);
    const boards = d.list && Array.isArray(d.list.leaderboards) ? d.list.leaderboards : [];
    if (boards.length && A.web[id] === undefined) { A.web[id] = null; loadWeb(id); }
    const pct = of ? Math.round((got / of) * 100) : 0;
    const { mastered, beaten } = standing(d);
    // A ReXGlue game is watched through its own unlock file, not the library's channel.
    const live = d.rex === true ? t('Watching the game\'s unlock file: unlocks show as the game saves them.') : d.rex === false ? t('Waiting for the game\'s first unlock.') : d.connected ? t('The game is connected: unlocks show as they happen.') : t('The game is running. It hasn\'t connected (it may not have achievements built in yet).');
    const testing = d.testing ? t('You\'re testing your draft list from the List Builder. Unlocks here don\'t count toward your points, and they clear when testing ends.') : '';
    const status = [testing, d.paused ? tf('Its list is paused for this version: {why}.', { why: d.paused }) : d.live ? live : ''].filter(Boolean).join(' ');
    const banner = mastered || beaten ? `<div class="ach-banner ${mastered ? 'gold' : 'silver'}">${STAR(true)}<div><b>${esc(mastered ? t('Mastered') : t('Beaten'))}</b><span>${esc(mastered ? t('Every achievement in this game is yours.') : t('You\'ve beaten this game. Mastered is every achievement.'))}</span></div></div>` : '';
    const players = Number(mine.players) || 0;
    const head = `<div class="card ach-head">${banner}<div class="ach-sum"><div><span class="ach-big">${esc(tf('{n} of {total}', { n: got, total: of }))}</span><span class="muted">${esc([d.total ? tf('{n} of {total} points', { n: d.points, total: d.total }) : t('Achievements'), players ? tn(players, '1 player', '{n} players') : ''].filter(Boolean).join(' · '))}</span></div><button type="button" class="btn sm" data-act="url" data-url="${esc(WEB_A + '/' + encodeURIComponent(d.goes_by || id))}">${esc(t('View on the Web'))}</button></div>
      <div class="ach-bar big${mastered ? ' gold' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
      ${status ? `<p class="muted" style="margin:12px 0 0">${esc(status)}</p>` : ''}
      ${sharedLine(d) ? `<p class="muted" style="margin:12px 0 0">${esc(sharedLine(d))}</p>` : ''}
      ${waitingRow(id, d)}
      ${canHide ? `<div class="set-row" style="margin-top:12px"><div class="k"><b>${esc(t('Hide Unlocked'))}</b><span>${esc(t('Show only the achievements you still need.'))}</span></div><button type="button" class="switch" role="switch" aria-checked="${hideGot}" aria-label="${esc(t('Hide Unlocked'))}" data-ach="hide-got" data-id="${esc(id)}"></button></div>` : ''}
      <div class="set-row" style="margin-top:12px"><div class="k"><b>${esc(t('Unlock Sound'))}</b><span>${esc(t('A short chime with each toast over the game.'))}</span></div><button type="button" class="switch" role="switch" aria-checked="${!!d.sound}" aria-label="${esc(t('Unlock Sound'))}" data-ach="sound" data-id="${esc(id)}"></button></div>${resetRow(id, d)}</div>`;
    let body = shown.length
      ? (need.length || !main.length ? `<div class="card ach-list">${need.map((x) => row(x, d)).join('')}</div>` : `<div class="card"><p class="muted" style="margin:0">${esc(t('You have every achievement here. Turn off Hide Unlocked to see them.'))}</p></div>`)
      : d.offer ? offerCards(d) : `<div class="card"><p style="margin:0">${esc(t('No achievements for this game yet.'))}</p><p class="muted" style="margin:6px 0 0">${esc(t('A list for it shows here once there is one. For testing, put one in the achievements\\dev-lists folder as <game id>.json.'))}</p></div>`;
    if (bonus.length) body += `<section class="ach-sec"><div class="ach-sec-h"><h3>${esc(t('Bonus'))}</h3><span class="muted">${esc(tf('{n} of {total}', { n: bonus.filter(has).length, total: bonus.length }))}</span></div><p class="muted ach-sec-p">${esc(t('Bonus achievements don\'t count for Beaten or Mastered.'))}</p><div class="card ach-list">${bonus.map((x) => row(x, d)).join('')}</div></section>`;
    if (boards.length) body += `<section class="ach-sec"><div class="ach-sec-h"><h3>${esc(t('Leaderboards'))}</h3></div>${lbGrid(boards.map((b) => lbCard(id, b, (mine.boards || []).find((x) => String(x.id) === String(b.id)))))}</section>`;
    // An Xbox 360 recomp whose disc the launcher hasn't found yet (it looks while the game runs):
    // the player can point to it.
    const disc = a.origin === 'x360' && !d.native_known && !list.length
      ? `<div class="card"><p style="margin:0"><b>${esc(t('Show This Game\'s Achievements'))}</b></p><p class="muted" style="margin:6px 0 12px">${esc(A.discMsg[id] || t('Point RecompLauncher to your game files to show this game\'s achievements.'))}</p><div class="ach-acts"><button type="button" class="btn" data-ach="disc-file" data-id="${esc(id)}">${esc(t('Choose Disc Image'))}</button><button type="button" class="btn" data-ach="disc-folder" data-id="${esc(id)}">${esc(t('Choose Game Folder'))}</button></div></div>`
      : '';
    // Its unlock file wasn't found in a long session: the player can show the save folder.
    const folder = a.origin === 'x360' && d.missing_file
      ? `<div class="card"><p style="margin:0">${esc(A.folderMsg[id] || t('RecompLauncher can\'t find this game\'s unlocks yet. If you\'ve unlocked something, show it the game\'s save folder.'))}</p><div class="ach-acts" style="margin-top:12px"><button type="button" class="btn" data-ach="unlock-folder" data-id="${esc(id)}">${esc(t('Show Me the Folder'))}</button></div></div>`
      : '';
    // Another recomp's list is only shown: this one has no count or settings of its own yet.
    const offered = !shown.length && d.offer;
    return `<div class="stack">${offered ? '' : head}${folder}${disc}${body}${d.dev || (typeof devOn === 'function' && devOn()) ? devTools(id, d) : ''}</div>`;
  };

  // Report a problem with one achievement: what's wrong, and an optional note.
  function report(game, aid) {
    const d = A.games[game] || {};
    const a = ((d.list || {}).achievements || []).find((x) => Number(x.id) === aid) || {};
    const s = modal(`<h2>${esc(t('Report a Problem'))}</h2><p class="muted">${esc(a.title || tf('Achievement {n}', { n: aid }))}</p>
      <div class="ach-kinds" role="radiogroup" aria-label="${esc(t('What\'s Wrong'))}">${KINDS.map(([k, l], i) => `<label class="ach-kind"><input type="radio" name="ach-kind" value="${k}"${i === 0 ? ' checked' : ''}><span>${esc(t(l))}</span></label>`).join('')}</div>
      <label class="ach-note">${esc(t('Note (Optional)'))}<textarea class="field" id="ach-rnote" maxlength="600" rows="3" placeholder="${esc(t('What happened, and where in the game'))}"></textarea></label>
      <p class="ach-rerr" role="alert"></p>
      <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Send Report'))}</button></div>`, async (x, close) => {
      if (x.dataset.x !== 'yes' || s.dataset.busy) return;
      const kind = (($('input[name="ach-kind"]:checked', s) || {}).value) || 'other';
      const note = ($('#ach-rnote', s) || {}).value || '';
      const err = $('.ach-rerr', s);
      s.dataset.busy = '1'; x.disabled = true; x.textContent = t('Sending…');
      let r;
      try { r = await invoke('ach_report', { game, id: aid, kind, note }); } catch (e) { r = { error: String((e && e.message) || e) }; }
      delete s.dataset.busy; x.disabled = false; x.textContent = t('Send Report');
      if (r && r.error) { err.textContent = t(String(r.error)); return; }
      close();
      A.reportedNow[`${game}:${aid}`] = 'open';
      toast(t('Thanks. Your report is in.'));
      if (onTab(game)) refreshGame();
    }, t('Report a Problem'));
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest && e.target.closest('[data-ach]');
    if (!b) return;
    const id = b.dataset.id, k = b.dataset.ach;
    if (k === 'report') {
      report(id, Number(b.dataset.aid));
    } else if (k === 'disc-file' || k === 'disc-folder') {
      const folder = k === 'disc-folder';
      let path = null;
      try {
        path = typeof pickFile === 'function'
          ? await pickFile(folder ? { title: t('Your Game Folder'), directory: true } : { title: t('Your Disc Image'), filters: [{ name: t('Xbox 360 Disc Image'), extensions: ['iso', 'xiso', 'xex'] }] })
          : null;
      } catch (err) { path = null; }
      if (!path) return;
      let r = {};
      try { r = await invoke('ach_set_disc', { id, path: String(path) }); } catch (err) { r = { ok: false }; }
      A.discMsg[id] = r.ok ? tf('Found {n} achievements.', { n: r.count }) : t('No Xbox 360 game was found there. Pick the disc image (.iso), or the folder with default.xex in it.');
      load(id, true);
    } else if (k === 'unlock-folder') {
      let path = null;
      try { path = typeof pickFile === 'function' ? await pickFile({ title: t('The Game\'s Save Folder'), directory: true }) : null; } catch (err) { path = null; }
      if (!path) return;
      let r = {};
      const g = (typeof S !== 'undefined' && S.library && S.library[id]) || {};
      try { r = await invoke('ach_set_folder', { id, path: String(path), install: g.path || null }); } catch (err) { r = { ok: false }; }
      A.folderMsg[id] = r.ok ? tf('Found it, with {count} unlocks so far.', { count: r.count }) : r.several ? t('That folder has several games\' unlocks. Pick this game\'s own folder inside it.') : t('No unlocks were found there. Pick the folder the game keeps its saves in.');
      load(id, true);
    } else if (k === 'send-now') {
      b.disabled = true;
      try { await invoke('ach_send_now'); } catch (err) { /* it tries again by itself */ }
      load(id, true);
    } else if (k === 'hide-got') {
      await hideUnlocked(b.getAttribute('aria-checked') !== 'true');
    } else if (k === 'sound') {
      const on = b.getAttribute('aria-checked') !== 'true';
      b.setAttribute('aria-checked', String(on));
      if (A.games[id]) A.games[id].sound = on;
      invoke('ach_sound', { on }).catch(() => {});
    } else if (k === 'peek') {
      const addrText = ($('#ach-addr') || {}).value || '0';
      const size = Number(($('#ach-size') || {}).value || 64);
      const base = parseInt(addrText.replace(/^0x/i, ''), 16);
      A.mem[id] = { addr: addrText, size };
      if (!Number.isFinite(base)) { A.mem[id].error = t('That address isn\'t a hex number.'); return refreshGame(); }
      try { A.mem[id].hex = await invoke('ach_peek', { id, address: base, size }); A.mem[id].base = base; } catch (err) { A.mem[id].error = String(err && err.message || err); }
      refreshGame();
    } else if (k === 'rule') {
      const text = ($('#ach-rule') || {}).value || '';
      A.rule[id] = { text };
      try { A.rule[id].result = await invoke('ach_rule', { id, rule: text }); } catch (err) { A.rule[id].result = { error: String(err && err.message || err) }; }
      refreshGame();
    } else if (k === 'toast' || k === 'toast-m') {
      invoke('ach_test_toast', { id, mastered: k === 'toast-m' }).catch(() => {});
    } else if (k === 'reset-game') {
      resetGame(id);
    } else if (k === 'reset') {
      const name = (byId(id) || S.library[id] || {}).name || id;
      modal(`<h2>${esc(tf('Reset achievements for {name}?', { name }))}</h2><p>${esc(t('Its unlocks on this PC go, so they can be earned again. What the website has stays.'))}</p><div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Keep Them'))}</button><button type="button" class="btn danger" data-x="yes">${esc(t('Reset'))}</button></div>`, async (x, close) => {
        if (x.dataset.x !== 'yes') return;
        close();
        await invoke('ach_reset', { id }).catch(() => {});
        load(id);
      }, t('Reset achievements'));
    }
  });
  // Enter in the dev tools' fields.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target || !e.target.id) return;
    const btn = e.target.id === 'ach-rule' ? $('[data-ach="rule"]') : e.target.id === 'ach-addr' ? $('[data-ach="peek"]') : null;
    if (btn && !btn.disabled) { e.preventDefault(); btn.click(); }
  });


  // ---------- the Achievements page ----------
  // Players the website lets in get their profile, games and the leaderboard. In the open beta that's
  // everyone signed in. Everyone else gets the intro page: what it is and Sign In (or, if the website
  // closes it to new players again, the tester sign-up and where their application stands).
  const WEB = 'https://recomplauncher.com/achievements';
  const STARP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2 6.3 20.3l1.2-6.4-4.7-4.4 6.4-.8z"/></svg>';
  // Trophy-case icons for the profile's numbers: what each one is worth at a glance.
  const TROPHY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v4a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 13v4M8.5 20h7M9.5 17h5v3h-5z"/></svg>';
  const SPARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/></svg>';
  const FLAGP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>';
  const CROWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>';
  const EXT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';
  const SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>';
  const LINK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
  const TERMS = `Recomp Achievements is in beta. Things will change, and unlocks or points may be reset while we work on it.
What we collect:
- Your username, and the achievements you unlock: the game, which achievement, and when.
- Your play sessions: when a game starts and stops, its version, and whether a save was loaded. This is how Ranked tells real play from copied saves.
- The achievement list read from your own copy of a game: names, descriptions and points only. Never your game files.
- Your system (Windows, Linux, Mac or Steam Deck), your RecompLauncher version, and the reports you choose to send us.
We use it only to run and improve Recomp Achievements and its anti-cheat. We don't sell it or share it.
Your username, points, unlocks and Mastered games show on the leaderboards and the achievement pages.
Play fair. Unlocks that look copied or cheated count as Casual, and players who abuse the system can be removed.
You can stop at any time. Ask us on Discord and we'll clear your achievement data.
Your account's Terms and Privacy still apply.`;
  Object.assign(A, { status: null, profile: null, list: null, boards: {}, ptab: 'ov', gfilter: 'all', bgame: '', by: 'points', form: null, onPage: false,
    // The players' leaderboard from their gamer profiles: where it's for, each answer by its key
    // (pkey), the website's regions and countries, and how many rows are showing.
    region: '', country: '', pboards: {}, places: null, prows: 50 });
  const redraw = () => { if (S.view === 'achievements') render(true); if (window.tvRefresh) window.tvRefresh(); if (window.phoneRefresh) window.phoneRefresh(); };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  async function loadStatus(fresh) {
    try {
      const s = await invoke('ach_status', { fresh: !!fresh });
      const changed = !same(s, A.status);
      A.status = s;
      A.allowed = !!s.tester;
      if (changed) { redraw(); if (S.view === 'game') refreshGame(); }
      if (s.tester) { loadProfile(); loadBoard(A.bgame); }
      loadList();
    } catch (e) { /* stays as it was */ }
  }
  async function loadProfile() {
    try { const r = await invoke('ach_profile'); if (r.tester === false) return loadStatus(false); if (!same(r.profile, A.profile)) { A.profile = r.profile || null; redraw(); achSide(); } } catch (e) { /* offline */ }
  }
  async function loadList() {
    try { const r = await invoke('ach_games'); const l = Array.isArray(r.games) ? r.games : []; if (!same(l, A.list)) { A.list = l; redraw(); } } catch (e) { /* offline */ }
  }
  // The players' leaderboard (every game together): by points or score, for everyone or one place.
  const pkey = () => `${A.by}|${A.region}|${A.country}`;
  // An answer is kept and shown while a newer one is on its way (again: ask anyway), and a newer
  // answer that failed doesn't take a board off the page.
  const pAsking = new Set();
  // The regions and countries to pick from. When they don't come, the next look at the players or the
  // profile asks again.
  async function loadPlaces() {
    if (A.places || pAsking.has('places')) return;
    pAsking.add('places');
    let got = null;
    try { got = await invoke('prof_places'); } catch (e) { /* offline */ }
    pAsking.delete('places');
    if (!got) return;
    A.places = got;
    redraw();
  }
  async function loadPlayers(again) {
    const key = pkey();
    loadPlaces();
    const had = A.pboards[key];
    if (pAsking.has(key) || (had && !again)) return;
    pAsking.add(key);
    if (had && had.error) { delete A.pboards[key]; redraw(); }
    let got;
    try { got = await invoke('prof_board', { by: A.by, region: A.region, country: A.country }); } catch (e) { got = null; }
    pAsking.delete(key);
    got = got || { error: true };
    if (got.error && had && !had.error) return;
    if (same(got, A.pboards[key])) return;
    A.pboards[key] = got;
    redraw();
  }
  async function loadBoard(game, by = A.by) {
    const key = `${game || ''}|${by}`;
    if (game && A.web[game] === undefined) { A.web[game] = null; loadWeb(game); }
    try { const r = await invoke('ach_board', { game: game || null, by }); if (Array.isArray(r.board) && !same(r.board, A.boards[key])) { A.boards[key] = r.board; redraw(); } } catch (e) { /* offline */ }
  }

  // The sidebar's Achievements has no number on it (players found the points count noisy).
  function achSide() {
    const old = document.querySelector('.side .nav[data-go="achievements"] .ach-side-n');
    if (old) old.remove();
    // Opening the page asks the website again, so an approval switches it over by itself.
    const on = S.view === 'achievements';
    if (on && !A.onPage) loadStatus(true);
    A.onPage = on;
  }
  window.achSide = achSide;
  // (Beta 67) The game page's stats strip: this game's achievements for its Achievements box, or null
  // when the account doesn't have them (or they haven't come yet: asked for once, in the background).
  // -> { of, got, pct, points }
  const stripAsk = new Set();
  window.achStrip = (id) => {
    if (!A.allowed) return null;
    const d = A.games[id];
    if (!d) {
      if (!stripAsk.has(id)) {
        stripAsk.add(id);
        invoke('ach_game', { id, fresh: false }).then((r) => { if (!A.games[id]) A.games[id] = r; if (S.view === 'game' && S.arg === id) refreshGame(); }).catch(() => {});
      }
      return null;
    }
    if (d.allowed === false) return null;
    const list = d.list && Array.isArray(d.list.achievements) ? d.list.achievements : [];
    const main = list.filter((x) => !isBonus(x));
    const ids = new Set((d.unlocked || []).map(Number));
    const of = list.length ? main.length : Number(d.count) || 0;
    const got = list.length ? main.filter((x) => ids.has(Number(x.id))).length : Math.min(ids.size, of);
    return { of, got, pct: of ? Math.round((got / of) * 100) : 0, points: Number(d.total) || 0 };
  };

  const user = () => (S.account && S.account.signedIn && S.account.user) || null;
  const cat = (id) => byId(id) || null;
  const coverOf = (g) => { const a = cat(g.id); return (a && a.cover) || g.cover || ''; };
  const nameOf = (g) => { const a = cat(g.id); return (a && a.name) || g.name || g.id; };
  const COVERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const cov = (g, cls = '') => { const c = coverOf(g); const k = COVERS[[...String(g.id)].reduce((n, ch) => n + ch.charCodeAt(0), 0) % COVERS.length]; return `<div class="achp-cov ph-${k} ${cls}"><span>${esc(nameOf(g))}</span>${c ? pic(thumbOf(c, cls === 'wide' ? 640 : 400), '', `loading="lazy" data-orig="${esc(media(c))}"`) : ''}</div>`; };
  const bar = (n, of, gold) => `<div class="achp-bar${gold ? ' gold' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="${of || 0}" aria-valuenow="${n || 0}"><i style="width:${of ? Math.min(100, Math.round((n / of) * 100)) : 0}%"></i></div>`;
  const agoShort = (ts) => {
    if (!ts) return '';
    const s = Math.max(0, Date.now() / 1000 - ts);
    if (s < 3600) return tf('{n}m ago', { n: Math.max(1, Math.floor(s / 60)) });
    if (s < 86400) return tf('{n}h ago', { n: Math.floor(s / 3600) });
    if (s < 86400 * 7) return tf('{n}d ago', { n: Math.floor(s / 86400) });
    return new Date(ts * 1000).toLocaleDateString(curLocale(), { month: 'short', day: 'numeric' });
  };
  const chip = (ranked) => `<span class="achp-chip ${ranked ? 'rk' : 'cs'}">${esc(ranked ? t('Ranked') : t('Casual'))}</span>`;
  // The team's pinned note from a=status (a title, its text and a button), above everything else.
  const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/></svg>';
  function noteCard() {
    const n = A.status && A.status.note;
    if (!n || typeof n !== 'object' || !(n.title || n.text)) return '';
    const url = typeof n.url === 'string' && /^https:\/\//i.test(n.url) ? n.url : '';
    return `<section class="card achp-pin" role="note"><span class="achp-pin-ic">${PIN}</span><div class="achp-pin-k">${n.title ? `<strong>${esc(n.title)}</strong>` : ''}${String(n.text || '').split(/\n+/).filter(Boolean).map((l) => `<p>${esc(l)}</p>`).join('')}</div>${url ? `<button type="button" class="btn sm main" data-act="url" data-url="${esc(url)}">${EXT}${esc(n.button || t('Open'))}</button>` : ''}</section>`;
  }
  const head = (sub, btn) => `<div class="head achp-head"><div><div class="achp-h"><h1>${esc(t('Achievements'))}</h1><span class="achp-pill">${esc(t('Beta'))}</span></div><p class="achp-sub">${esc(sub)}</p></div>${btn}</div>`;
  const webBtn = (label) => `<button type="button" class="btn" data-act="url" data-url="${WEB}">${EXT}${esc(label)}</button>`;
  // Making achievements happens on the website (the makers' community): the launcher only points there.
  const makeBtn = () => `<button type="button" class="btn" data-act="url" data-url="${WEB}/make">${EXT}${esc(t('Make Achievements'))}</button>`;
  // As many columns as there are cards (up to `max`), so a row never has a lone leftover.
  const cols = (n, max) => (n <= max ? n : n % max === 0 ? max : n % (max - 1) === 0 ? max - 1 : max);
  // Columns for a grid that can't change its count (a list of games): full rows when they divide
  // evenly, else the count whose last row is fullest, never one card alone on it.
  const evenCols = (n, max) => {
    if (n <= max) return Math.max(1, n);
    for (let c = max; c >= 2; c--) if (n % c === 0) return c;
    let best = 2, fill = -1;
    for (let c = max; c >= 2; c--) { const r = n % c; if (r !== 1 && r / c > fill) { fill = r / c; best = c; } }
    return best;
  };

  // Every game with a list, with this player's progress on it.
  function games() {
    const mine = new Map(((A.profile && A.profile.games) || []).map((g) => [g.id, g]));
    // The list is every game with achievements; whether it's Beaten or Mastered is the player's own
    // (their profile), never the list's (its counts are other players').
    const out = (A.list || []).map((g) => {
      const base = Object.assign({}, g);
      delete base.mastered; delete base.beaten;
      return Object.assign({ unlocked: 0, points: 0, points_total: g.points, achievements: g.achievements }, base, mine.get(g.id) || {});
    });
    for (const g of mine.values()) if (!out.some((x) => x.id === g.id)) out.push(g);
    return out;
  }
  const beatenIds = () => new Set(((A.profile && A.profile.beaten) || []).map((b) => b.id));
  const isBeaten = (g, set) => !g.mastered && !!(g.beaten || (set || beatenIds()).has(g.id));
  const isPlaying = (g) => { const pl = A.profile && A.profile.playing; return Array.isArray(pl) ? pl.some((x) => (x && x.id ? x.id : x) === g.id) : g.unlocked > 0 && !g.mastered; };
  // The gold Mastered or silver Beaten tag on a cover.
  const badge = (k) => `<span class="achp-mbadge${k === 'b' ? ' silver' : ''}">${STARP}${esc(k === 'b' ? t('Beaten') : t('Mastered'))}</span>`;

  function pageTester() {
    const p = A.profile || {};
    const u = user() || {};
    const recent = p.recent || [];
    const last = recent[0];
    const line = [p.rank ? tf('Rank #{rank} of {players} players', { rank: fmtN(p.rank), players: fmtN(p.players || 0) }) : t('No Ranked points yet'), last ? tf('Last unlock: {title}, {when}', { title: last.title, when: agoShort(last.at) }) : ''].filter(Boolean).join(' · ');
    const stat = (v, k, small, info, icon, tone) => `<div class="achp-stat ${tone}"><span class="achp-stat-ic">${icon}</span><b>${v}${small ? `<small>${esc(small)}</small>` : ''}</b><span>${esc(k)}${info ? ` <i class="achp-i" title="${esc(info)}" aria-label="${esc(info)}">i</i>` : ''}</span></div>`;
    const rk = (n) => (n ? '#' + fmtN(n) : '');
    const SCORE_NOTE = t('Points weighted by how rare each achievement is.');
    const profBtn = u.username ? `<button type="button" class="btn sm" data-act="url" data-url="${esc(profileUrl(u.username))}">${EXT}${esc(t('View Your Profile on the Web'))}</button>` : '';
    // With a gamer profile, the top of the page is their card as the website shows it.
    const card = myCard();
    const top = card
      ? pfHero(card, `<button type="button" class="btn sm" data-ach="share">${SHARE}${esc(t('Share My Card'))}</button>${profBtn}`)
      : `${typeof avatar === 'function' ? avatar(u, 64) : ''}<div class="achp-prof-n"><h2>${esc(u.username || t('Player'))}</h2><span>${esc(line)}</span></div>${profBtn}`;
    const prof = `<section class="card achp-prof${card ? ' has-card' : ''}">${top}
      <div class="achp-stats">${stat(fmtN(p.points || 0), t('Points'), rk(p.rank), '', TROPHY, 'gold')}${stat(fmtN(p.score || 0), t('Score'), rk(p.score_rank), SCORE_NOTE, SPARK, 'cyan')}${stat(fmtN(p.beaten_count || (p.beaten || []).length || 0), t('Beaten'), '', '', FLAGP, 'silver')}${stat(fmtN(p.mastered_count || 0), t('Mastered'), '', '', CROWN, 'gold')}</div>
      <p class="achp-note"><i class="achp-i" aria-hidden="true">i</i><span><b>${esc(t('Score'))}</b> · ${esc(SCORE_NOTE)}</span></p></section>`;
    const tabs = [['ov', t('Overview')], ['games', t('Games')], ['lb', t('Leaderboard')]].concat(card ? [['cz', t('Customize')]] : []);
    const tabBar = `<nav class="achp-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${A.ptab === k}" class="${A.ptab === k ? 'on' : ''}" data-ach="ptab" data-k="${k}">${esc(l)}</button>`).join('')}</nav>`;
    const body = A.ptab === 'games' ? paneGames() : A.ptab === 'lb' ? paneBoard() : A.ptab === 'cz' && card ? paneCz() : paneOverview();
    return `<div class="page achp">${head(t('Your Recomp Achievements across every game. Report anything odd on Discord.'), `<div class="achp-head-btns">${makeBtn()}${webBtn(t('Leaderboards on the Web'))}</div>`)}${noteCard()}${prof}${tabBar}${body}</div>`;
  }

  function progCard(g) {
    return `<button type="button" class="card achp-prog" data-ach="open-game" data-id="${esc(g.id)}">${cov(g)}<div><strong>${esc(nameOf(g))}</strong>${bar(g.unlocked, g.achievements, g.mastered)}<div class="achp-row">${g.achievements ? `<span>${esc(tf('{n} of {total}', { n: fmtN(g.unlocked || 0), total: fmtN(g.achievements) }))}</span><span>${esc(tf('{n} / {total} pts', { n: fmtN(g.points || 0), total: fmtN(g.points_total || 0) }))}</span>` : `<span>${esc(tf('{n} pts', { n: fmtN(g.points || 0) }))}</span>`}</div></div></button>`;
  }

  // From their gamer profile, as the website shows them: the mastered games they put on show, the
  // badges they wear and their rarest unlocks. sec(heading, inside, note) wraps one section.
  function profSecs(card, sec) {
    const note = (text) => `<span class="achp-sec-n">${esc(text)}</span>`;
    const shown = (card.showcase || []).slice(0, 3);
    const show = shown.length ? sec(t('Trophy Showcase'), `<div class="achp-grid" style="--c:${shown.length}">${shown.map((g) => `<button type="button" class="card achp-prog achp-show" data-ach="open-game" data-id="${esc(g.id)}">${cov(g)}<div><strong>${esc(nameOf(g))}</strong><span class="achp-show-m">${TROPHY}${esc(g.mastered_at ? tf('Mastered {d}', { d: date(g.mastered_at * 1000) }) : t('Mastered'))}</span><small>${esc([tf('{n} of {total}', { n: fmtN(g.unlocked || 0), total: fmtN(g.achievements || 0) }), tf('{n} pts', { n: fmtN(g.points || 0) }), g.played >= 60 ? fmtTime(g.played) : ''].filter(Boolean).join(' · '))}</small></div></button>`).join('')}</div>`, note(t('Mastered games on show'))) : '';
    const worn = card.badges || [];
    const bdgs = worn.length ? sec(t('Badges'), `<div class="card achp-list achp-rares">${worn.map((b) => `<div class="achp-un">${bdgItem(b, 36)}<div><strong>${esc(b.name || '')}</strong><small>${esc(b.how || '')}</small></div></div>`).join('')}</div>`, note(tf('{n} of {total}', { n: fmtN(worn.length), total: fmtN(Math.max(worn.length, Number(card.badges_total) || 0)) }))) : '';
    const rares = (card.rarest || []).filter((r) => r.rarity != null && r.title).slice(0, 4);
    const rare = rares.length ? sec(t('Rarest Unlocks'), `<div class="card achp-list achp-rares">${rares.map((r) => `<button type="button" class="achp-un" data-ach="open-game" data-id="${esc(r.game)}">${bdgDraw(BDG_HEX, BDG_ICONS.gem, '#FFC857', 36)}<div><strong>${esc(r.title)}</strong><small>${esc(nameOf({ id: r.game, name: r.label || r.name }))}</small></div><span class="achp-pts">${esc(rarityPct(r.rarity))}</span></button>`).join('')}</div>`, note(t('Share of players who have it'))) : '';
    const pair = bdgs && rare ? `<div class="achp-two">${bdgs}${rare}</div>` : bdgs || rare;
    return { show, pair };
  }

  function paneOverview() {
    const p = A.profile || {};
    // The same entries as the Games tab, so a game whose list size comes from the website's list
    // (not the player's profile) reads "1 of 54" here too, not just its points.
    const all = new Map(games().map((g) => [g.id, g]));
    const playing = ((p.games) || []).filter((g) => g.last).sort((a, b) => (b.last || 0) - (a.last || 0)).slice(0, 3).map((g) => all.get(g.id) || g);
    const keep = playing.length
      ? `<div class="achp-grid" style="--c:${playing.length}">${playing.map(progCard).join('')}</div>`
      : `<div class="card achp-empty">${STARP}<div><strong>${esc(t('Nothing Started Yet'))}</strong><span>${esc(t('Start a game with achievements and your progress shows here.'))}</span></div><button type="button" class="btn sm" data-ach="ptab" data-k="games">${esc(t('See the Games'))}</button></div>`;
    const recent = (p.recent || []).slice(0, 8);
    const rec = recent.length
      ? `<div class="card achp-list">${recent.map((r) => `<button type="button" class="achp-un" data-ach="open-game" data-id="${esc(r.game)}">${achIcon(r.icon, 40) || `<span class="achp-star">${STARP}</span>`}<div><strong>${esc(r.title || tf('Achievement {n}', { n: r.id }))}</strong><small>${esc([r.name || nameOf({ id: r.game }), r.description, r.rarity != null ? rarityText(r.rarity) : ''].filter(Boolean).join(' · '))}</small></div><span class="achp-pts">${esc(tf('{n} pts', { n: fmtN(r.points || 0) }))}</span>${chip(r.ranked)}<span class="achp-when">${esc(agoShort(r.at))}</span></button>`).join('')}</div>`
      : `<div class="card achp-empty">${STARP}<div><strong>${esc(t('No Unlocks Yet'))}</strong><span>${esc(t('Your unlocks show here the moment you earn them.'))}</span></div></div>`;
    // Beaten and Mastered together: Mastered first, and a game that's both shows only Mastered.
    const ms = (p.mastered || []).map((m) => Object.assign({ kind: 'm' }, m));
    const bs = (p.beaten || []).filter((b) => !ms.some((m) => m.id === b.id)).map((b) => Object.assign({ kind: 'b' }, b));
    const done = ms.concat(bs);
    const shortest = games().filter((g) => g.achievements > 0).sort((a, b) => a.achievements - b.achievements)[0];
    const mast = done.length
      ? `<div class="achp-grid" style="--c:${done.length % 2 === 0 ? 2 : 1}">${done.map((m) => `<button type="button" class="card achp-mcard" data-ach="open-game" data-id="${esc(m.id)}">${cov(m, 'wide')}${badge(m.kind === 'm' ? 'm' : 'b')}<strong>${esc(nameOf(m))}</strong><small>${esc([m.at ? date(m.at * 1000) : '', m.ranked == null ? '' : m.ranked ? t('Ranked') : t('Casual')].filter(Boolean).join(' · '))}</small></button>`).join('')}</div>`
      : `<div class="card achp-empty gold">${STARP}<div><strong>${esc(t('Nothing Beaten Yet'))}</strong><span>${esc(shortest ? tf('Beat a game and it lands here; unlock every achievement and it\'s Mastered. {name} is the shortest list ({n}).', { name: nameOf(shortest), n: shortest.achievements }) : t('Beat a game and it lands here; unlock every achievement and it\'s Mastered.'))}</span></div></div>`;
    const evs = p.events || [];
    const evHtml = evs.length ? `<div class="achp-grid" style="--c:${cols(evs.length, 3)}">${evs.map((e) => `<div class="card achp-ev${e.won ? ' won' : ''}"><span class="achp-ev-ic">${STARP}</span><div><strong>${esc(e.title || '')}</strong>${e.won ? `<span class="achp-ev-done">${esc(t('Finished'))}</span>` : `${bar(Number(e.have) || 0, Number(e.goal) || 0, true)}<small>${esc(tf('{n} of {total}', { n: fmtN(Number(e.have) || 0), total: fmtN(Number(e.goal) || 0) }))}</small>`}</div></div>`).join('')}</div>` : '';
    const sec = (h, inner, link) => `<section class="achp-sec"><div class="achp-sec-h"><h3>${esc(h)}</h3>${link || ''}</div>${inner}</section>`;
    const { show, pair } = profSecs(myCard() || {}, sec);
    return `<div class="achp-pane">${evHtml ? sec(t('Events'), evHtml) : ''}${sec(t('Keep Going'), keep, `<button type="button" class="achp-link" data-ach="ptab" data-k="games">${esc(t('All Games'))}</button>`)}${sec(t('Recent Unlocks'), rec)}${show}${pair}${sec(t('Beaten and Mastered'), mast)}${askCard()}</div>`;
  }
  const askCard = () => `<section class="card achp-ask"><div><strong>${esc(t('Don\'t See a Game You Want?'))}</strong><span>${esc(t('Ask its developer to add Recomp Achievements. It\'s free, and most developers are happy to hear a game is wanted.'))}</span></div><button type="button" class="btn sm" data-act="url" data-url="${WEB}">${esc(t('How Developers Add It'))}</button></section>`;

  function paneGames() {
    const all = games();
    const bset = beatenIds();
    const f = { all: () => true, playing: isPlaying, beaten: (g) => isBeaten(g, bset), mastered: (g) => !!g.mastered, none: (g) => !g.unlocked };
    const counts = Object.fromEntries(Object.keys(f).map((k) => [k, all.filter(f[k]).length]));
    const labels = { all: t('All'), playing: t('Playing'), beaten: t('Beaten'), mastered: t('Mastered'), none: t('Not Started') };
    const list = all.filter(f[A.gfilter] || f.all).sort((a, b) => (b.last || 0) - (a.last || 0) || nameOf(a).localeCompare(nameOf(b)));
    const card = (g) => {
      const inst = !!S.library[g.id], inCat = !!cat(g.id);
      const btn = inst ? `<button type="button" class="btn sm main starts" data-act="play" data-id="${esc(g.id)}"${startingAttrs(g.id)}>${playInside('', t('Play'))}</button>` : inCat ? `<button type="button" class="btn sm" data-act="install" data-id="${esc(g.id)}">${esc(t('Install'))}</button>` : '';
      const info = g.mastered ? tf('{n} of {total} · {kind}', { n: fmtN(g.unlocked), total: fmtN(g.achievements), kind: g.mastered === 'ranked' ? t('Ranked') : t('Casual') }) : g.achievements ? tf('{n} of {total} · {pts} pts', { n: fmtN(g.unlocked || 0), total: fmtN(g.achievements), pts: fmtN(g.points || 0) }) : tf('{n} pts', { n: fmtN(g.points || 0) });
      return `<div class="achp-gcard" data-ach="open-game" data-id="${esc(g.id)}" role="button" tabindex="0"><div class="achp-cwrap">${cov(g)}${inst ? `<span class="achp-pill c achp-tagm">${esc(t('Installed'))}</span>` : ''}${g.mastered ? badge('m') : isBeaten(g, bset) ? badge('b') : ''}</div><strong>${esc(nameOf(g))}</strong>${bar(g.unlocked, g.achievements, g.mastered)}<div class="achp-row"><span>${esc(info)}</span>${btn}</div></div>`;
    };
    return `<div class="achp-pane"><p class="muted achp-sec-p">${esc(t('Every Xbox 360 game is open: the first time someone plays one, its achievements are added for everyone.'))}</p><div class="achp-top"><div class="chips">${Object.keys(f).map((k) => `<button type="button" class="chip${A.gfilter === k ? ' on' : ''}" data-ach="gfilter" data-k="${k}">${esc(labels[k])} ${fmtN(counts[k])}</button>`).join('')}</div></div>
      ${list.length ? `<div class="achp-games" style="--c:${evenCols(list.length, 5)};--cn:${evenCols(list.length, 4)}">${list.map(card).join('')}</div>` : `<div class="card achp-empty">${STARP}<div><strong>${esc(t('Nothing Here'))}</strong><span>${esc(all.length ? t('No games match this filter yet.') : t('Xbox 360 games appear here as players play them.'))}</span></div></div>`}</div>`;
  }

  // The controls both leaderboards share: Points or Score, and which game.
  function boardTools() {
    const opts = [['', t('All Games')], ...games().map((g) => [g.id, nameOf(g)])];
    const picker = `<select class="sel" data-ach="bgame" aria-label="${esc(t('Game'))}">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === A.bgame ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const sw = `<div class="seg achp-seg" role="tablist" aria-label="${esc(t('Rank By'))}">${[['points', t('Points')], ['score', t('Score')]].map(([k, l]) => `<button type="button" role="tab" aria-selected="${A.by === k}" class="${A.by === k ? 'on' : ''}" data-ach="by" data-k="${k}">${esc(l)}</button>`).join('')}</div>`;
    return { sw, picker };
  }
  function panePlayers(pb) {
    if (!pb) loadPlayers();
    const { sw, picker } = boardTools();
    const mine = myCard();
    const { sub, places, body } = playersBoard(pb, { by: A.by, region: A.region, country: A.country, rows: A.prows, places: A.places, mine, me: (user() || {}).username });
    return `<div class="achp-pane achp-players"><div class="achp-pl-top"><div class="achp-tools">${places}</div><div class="achp-tools">${sw}${picker}</div></div>
      ${sub ? `<p class="muted achp-sec-p">${esc(sub)}</p>` : ''}${body}
      <p class="achp-pl-note">${esc(t('A player\'s region comes from the country they pick on their profile. Players who don\'t pick one show on Worldwide only.'))}${mine && !mine.country ? ` <button type="button" class="achp-pl-a" data-act="url" data-url="${esc(WEB_A + '/customize')}">${esc(t('Pick Your Country'))}</button>` : ''}</p></div>`;
  }

  // The players' leaderboard as the website shows it: the top three on their calling cards, then
  // the rows. pb is the core's answer (prof_board) or nothing while it's on its way; st is what's
  // picked (by, region, country, rows showing), the website's places, and the viewer (their name
  // and card). Gives back the line under the controls, the place controls and the board itself.
  function playersBoard(pb, st) {
    const P = st.places || { regions: {}, countries: [] };
    const regions = P.regions || {}, countries = Array.isArray(P.countries) ? P.countries : [];
    const mine = st.mine || null, myName = String(st.me || '').toLowerCase();
    const score = st.by === 'score';
    const isMe = (r) => !!myName && String(r.username || '').toLowerCase() === myName;
    const cname = (code) => { const c = countries.find((x) => x.code === code); return c ? c.name : code; };
    const where = st.country ? cname(st.country) : st.region ? regions[st.region] || '' : '';
    const cur = st.country ? 'c:' + st.country : st.region ? 'r:' + st.region : '';
    // Worldwide, then the viewer's own region and country; every other place is in the list
    // (regions, then countries A to Z).
    const home = mine && mine.country;
    const tabs = [['', t('Worldwide')]];
    if (home && home.code && regions[home.region]) tabs.push(['r:' + home.region, regions[home.region]], ['c:' + home.code, home.name || home.code]);
    const other = !tabs.some((x) => x[0] === cur);
    const opt = (v, n) => `<option value="${esc(v)}"${v === cur && other ? ' selected' : ''}>${esc(n)}</option>`;
    const places = `<div class="seg achp-seg" role="tablist" aria-label="${esc(t('Where'))}">${tabs.map(([v, n]) => `<button type="button" role="tab" aria-selected="${v === cur}" class="${v === cur ? 'on' : ''}" data-ach="in" data-v="${esc(v)}">${esc(n)}</button>`).join('')}</div>${Object.keys(regions).length || countries.length ? `<select class="sel achp-pl-pick${other ? ' on' : ''}" data-ach="place" aria-label="${esc(t('Another Place'))}"><option value="">${esc(tabs.length > 1 ? t('Another Place') : t('Pick a Place'))}</option>${Object.keys(regions).map((k) => opt('r:' + k, regions[k])).join('')}${countries.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).map((c) => opt('c:' + c.code, c.name)).join('')}</select>` : ''}`;
    const empty = (h, p, btn) => `<div class="card achp-pl-empty"><strong>${esc(h)}</strong><span>${esc(p)}</span>${btn || ''}</div>`;
    if (!pb) return { sub: '', places, body: `<p class="muted achp-pl-wait">${esc(t('Loading the leaderboard…'))}</p>` };
    if (pb.error) return { sub: '', places, body: empty(t('That Didn\'t Load'), t("Can't reach recomplauncher.com right now. Try again in a bit."), `<button type="button" class="btn sm" data-ach="pagain">${esc(t('Try Again'))}</button>`) };

    const rows = Array.isArray(pb.board) ? pb.board : [];
    const total = Math.max(Number(pb.total) || 0, rows.length);
    // The count goes in as a number, so languages with more than one plural pick the right word.
    const count = where ? (total === 1 ? tf('{place}: {n} player.', { n: total, place: where }) : tf('{place}: {n} players.', { n: total, place: where }))
      : total === 1 ? tf('{n} player worldwide.', { n: total }) : tf('{n} players worldwide.', { n: total });
    const sub = count + (total ? ' ' + (score ? t('Ranked by score, where rarer unlocks count for more.') : t('Ranked by points from Ranked unlocks.')) : '');
    if (!rows.length) {
      return { sub, places, body: where
        ? empty(t('No Players Here Yet'), tf('Players show under {place} once they pick their country on their profile and unlock a Ranked achievement.', { place: where }), `<button type="button" class="btn sm" data-ach="in" data-v="">${esc(t('See Worldwide'))}</button>`)
        : empty(t('No Players Yet'), t('Play a game that has achievements in RecompLauncher. Your Ranked unlocks put you on the board.'), `<button type="button" class="btn sm" data-ach="ptab" data-k="games">${esc(t('See the Games'))}</button>`) };
    }

    const val = (r) => fmtNum((score ? r.score : r.points) || 0);
    const av = (r, size) => pfAvatar(r, r.ring, { pct: r.pct, max: r.max }, size);
    const ttl = (x) => (x && x.name ? `<b class="achp-pl-ttl" style="--c:${bdgColour(x.color, '#C9D3DF')}">${esc(x.name)}</b>` : '');
    const open = (r) => `data-player="${esc(r.username)}"`;
    const lvl = (r) => tf('Level {n}', { n: Number(r.level) || 1 });
    // Players level on the number share a place, so two cards can both say 2nd.
    const SPOT = [[t('1st'), '#FFC857'], [t('2nd'), '#C9D3DF'], [t('3rd'), '#D99A6C']];
    const card = (r) => {
      const art = r.card ? pfPic(r.card.art_small) : '';
      const tone = r.card && Array.isArray(r.card.tone) ? r.card.tone : [];
      const spot = SPOT[Math.max(0, Math.min(SPOT.length, Number(r.rank) || 1) - 1)];
      return `<button type="button" class="card achp-pod-card${isMe(r) ? ' you' : ''}" ${open(r)}>
        <span class="achp-pod-art" style="background-color:${bdgColour(tone[1], '#141f33')}${art ? `;background-image:url('${esc(art)}')` : ''}"><b style="color:${spot[1]}">${esc(spot[0])}</b>${r.country && r.country.name ? `<em>${esc(r.country.name)}</em>` : ''}</span>
        <span class="achp-pod-body">${av(r, 64)}<span class="achp-pod-id"><span><strong>${esc(r.username)}</strong><strong class="achp-pod-val">${val(r)}</strong></span><span><span class="achp-pod-under">${[ttl(r.title), `<span>${esc(lvl(r))}</span>`].filter(Boolean).join('<i></i>')}</span><small>${esc(score ? t('score') : t('points'))}</small></span></span></span></button>`;
    };
    const line = (r, rank) => `<button type="button" class="achp-pl-row${isMe(r) ? ' you' : ''}" ${open(r)}>
        <span class="achp-pl-rank">${fmtNum(rank)}</span>
        <span class="achp-pl-who">${av(r, 36)}<span class="achp-pl-name"><span><strong>${esc(r.username)}</strong>${isMe(r) ? `<em>${esc(t('You'))}</em>` : ''}</span>${r.country && r.country.name ? `<small>${esc(r.country.name)}</small>` : ''}</span></span>
        <span class="achp-pl-t">${ttl(r.title)}</span>
        <span class="achp-pl-n">${Number(r.level) || 1}</span>
        <span class="achp-pl-n">${fmtNum(r.mastered || 0)}</span>
        <strong class="achp-pl-n achp-pl-val">${val(r)}</strong></button>`;

    const pod = rows.length >= 3 ? rows.slice(0, 3) : [];
    const upto = Math.max(pod.length, Number(st.rows) || 50);
    const shown = rows.slice(pod.length, upto);
    // The viewer's own place under the rows, when it's further down than what's showing.
    let you = '';
    if (myName && !rows.slice(0, upto).some(isMe)) {
      const far = rows.find(isMe);
      const ms = (mine && mine.stats) || {};
      const rank = far ? far.rank : !cur && mine ? (score ? ms.score_rank : ms.rank) : 0;
      const r = far || (rank && mine ? { username: (mine.user || {}).username, avatar: (mine.user || {}).avatar, ring: mine.ring, pct: (mine.level || {}).pct, max: (mine.level || {}).max, level: (mine.level || {}).level,
        title: mine.title, country: mine.country, mastered: ms.mastered, points: ms.points, score: ms.score } : null);
      if (r && rank) you = line(r, rank);
    }
    const all = upto >= rows.length;
    const body = `${pod.length ? `<div class="achp-pod">${pod.map(card).join('')}</div>` : ''}
      ${shown.length || you ? `<div class="card achp-pl">
        <div class="achp-pl-row hd" aria-hidden="true"><span>${esc(t('Rank'))}</span><span>${esc(t('Player'))}</span><span class="achp-pl-t">${esc(t('Player Title'))}</span><span class="achp-pl-n">${esc(t('Level'))}</span><span class="achp-pl-n">${esc(t('Mastered'))}</span><span class="achp-pl-n">${esc(score ? t('Score') : t('Points'))}</span></div>
        ${shown.map((r) => line(r, r.rank)).join('')}${you}</div>` : ''}
      ${all ? (total > rows.length ? `<p class="achp-pl-end">${esc(tf('These are the top {n} of {total} players.', { n: rows.length, total: fmtNum(total) }))}</p>` : '')
        : `<div class="achp-pl-more"><button type="button" class="btn sm" data-ach="pmore">${esc(t('Show More'))}</button></div>`}`;
    return { sub, places, body };
  }

  function paneBoard() {
    // Every game together: the players' board from their gamer profiles. A game's own top players,
    // and every game together while profiles are switched off on the website, is the board from before.
    const pb = A.bgame ? null : A.pboards[pkey()];
    if (!A.bgame && !(pb && pb.off)) return panePlayers(pb);
    const rows = A.boards[`${A.bgame}|${A.by}`] || null;
    const me = (user() || {}).username;
    const score = A.by === 'score';
    const { sw, picker } = boardTools();
    const name = (r, you) => r.username ? `<button type="button" class="achp-pname" data-player="${esc(r.username)}">${esc(r.username)}</button>${you ? ` <em>· ${esc(t('You'))}</em>` : ''}` : '';
    // The top three wear gold, silver and bronze.
    const medal = (rank) => (rank >= 1 && rank <= 3 ? ` m${rank}` : '');
    const row = (r, you) => `<div class="achp-lr${you ? ' you' : ''}${medal(r.rank)}"><span class="achp-rk">${esc(String(r.rank || '—'))}</span>${typeof avatar === 'function' ? avatar({ username: r.username, avatar: r.avatar }, 30) : ''}<strong>${name(r, you)}</strong><span class="achp-num">${fmtN((score ? r.score : r.points) || 0)}</span><span class="achp-num">${fmtN(r.unlocks || 0)}</span><span class="achp-num">${fmtN(r.mastered || 0)}</span></div>`;
    let body;
    if (!rows) body = `<p class="muted" style="margin:12px">${esc(t('Loading the leaderboard…'))}</p>`;
    else if (!rows.length) body = `<p class="muted" style="margin:12px">${esc(t('Nobody has Ranked points here yet.'))}</p>`;
    else {
      body = rows.map((r) => row(r, me && r.username === me)).join('');
      const p = A.profile || {};
      const myRank = score ? p.score_rank : p.rank;
      if (me && !A.bgame && !rows.some((r) => r.username === me) && myRank) body += `<div class="achp-lr gap"><span>⋯</span></div>` + row({ rank: myRank, username: me, avatar: (user() || {}).avatar, points: p.points, score: p.score, unlocks: p.unlocks, mastered: p.mastered_count }, true);
    }
    // A game's own leaderboards, under its top players.
    let gameBoards = '';
    if (A.bgame) {
      const web = A.web[A.bgame];
      const list = (web && Array.isArray(web.leaderboards)) ? web.leaderboards : [];
      const mineB = ((A.games[A.bgame] || {}).mine || {}).boards || [];
      if (list.length) gameBoards = `<section class="achp-sec"><div class="achp-sec-h"><h3>${esc(t('Leaderboards'))}</h3></div>${lbGrid(list.map((b) => lbCard(A.bgame, b, mineB.find((x) => String(x.id) === String(b.id)))))}</section>`;
    }
    return `<div class="achp-pane"><div class="achp-top"><span class="muted">${esc(score ? t('Score is Points weighted by how rare each achievement is. Only Ranked unlocks count.') : t('Only Ranked points count.'))}</span><div class="achp-tools">${sw}${picker}</div></div>
      <div class="card achp-lb"><div class="achp-lr hd"><span>#</span><span></span><span>${esc(t('Player'))}</span><span class="achp-num">${esc(score ? t('Score') : t('Points'))}</span><span class="achp-num">${esc(t('Unlocks'))}</span><span class="achp-num">${esc(t('Mastered'))}</span></div>${body}</div>${gameBoards}</div>`;
  }

  // ---- Customize: what the player wears on their profile, as on the website -----------------------
  // The website decides what they have and checks every change; this only shows it and sends what
  // changed. cz = { L: the website's answer (prof_locker), S: what's picked now, was: what's saved }.
  const CZ_KINDS = [['card', t('Calling Cards'), t('Calling Card')], ['ring', t('Avatar Rings'), t('Avatar Ring')], ['title', t('Titles'), t('Player Title')], ['icon', t('Profile Icons'), t('Profile Icon')]];
  const CZ_SHOW = 3, CZ_BADGES = 6, CZ_LINKS = 5;
  const czId = (x) => Number(x && x.id) || 0;
  // What's saved on the website, in the shape of what can be picked.
  function czWas(L) {
    const w = L.wearing || {};
    return { card: czId(w.card), ring: czId(w.ring), title: czId(w.title), icon: czId(w.icon),
      showcase: (Array.isArray(L.showcase) ? L.showcase : []).map(String), badges: (Array.isArray(L.badges_shown) ? L.badges_shown : []).map(Number),
      country: String(L.country || ''), socials: Object.assign({}, L.socials && typeof L.socials === 'object' && !Array.isArray(L.socials) ? L.socials : {}) };
  }
  const czLinks = (socials) => { const out = {}; Object.keys(socials || {}).forEach((k) => { const v = String(socials[k] || '').trim(); if (v) out[k] = v; }); return out; };
  // The changes to send, one for each thing that differs from what's saved, in the website's words.
  function czCalls(S, was) {
    const calls = [];
    ['card', 'ring', 'title', 'icon'].forEach((k) => { if (S[k] !== was[k]) calls.push(['equip', { slot: k, id: S[k] }]); });
    if (!same(S.showcase, was.showcase)) calls.push(['showcase', { games: S.showcase.slice() }]);
    if (!same(S.badges, was.badges)) calls.push(['badges', { ids: S.badges.slice() }]);
    const links = czLinks(S.socials);
    if (S.country !== was.country || !same(links, czLinks(was.socials))) calls.push(['about', { country: S.country, socials: links }]);
    return calls;
  }
  // A pick in a list with a most: picked again it comes off, and a full list takes no more.
  const czToggle = (arr, id, most) => { const i = arr.indexOf(id); if (i >= 0) arr.splice(i, 1); else if (arr.length < most) arr.push(id); };

  function czHtml(cz, me, places) {
    const { L, S, was } = cz;
    const items = L.items || {};
    const DEF = { ring: { id: 0, name: t('Level'), how: t('Fills as You Level'), style: 'level', c1: '#FFC857', c2: '#EEF3F9', owned: true },
      card: { id: 0, name: t('No Card'), how: t('Plain'), owned: true }, title: { id: 0, name: t('No Title'), how: t('Plain'), owned: true },
      icon: { id: 0, name: t('Your Picture'), how: '', owned: true } };
    const list = (k) => [DEF[k]].concat(Array.isArray(items[k]) ? items[k] : []);
    const cur = (k) => list(k).find((i) => czId(i) === S[k]) || DEF[k];
    const lv = L.level || { level: 1, pct: 0 };
    const face = (ic) => ({ username: me.username, avatar: czId(ic) ? ic.art : L.avatar || me.avatar });
    const none = '<span class="cz-none" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></span>';
    const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';

    // Their card as others will see it with what's picked.
    const card = cur('card'), title = cur('title');
    const preview = pfHero({ user: face(cur('icon')), level: lv, ring: cur('ring'), card: czId(card) ? card : null, title: czId(title) ? title : null,
      stats: {} });
    const again = L.rename && !L.rename.can && L.rename.at ? tf('Can change again {d}', { d: date(L.rename.at * 1000) }) : '';
    const wear = CZ_KINDS.map(([k, , one]) => `<div class="cz-wear"><span>${esc(one)}</span><strong>${esc(cur(k).name)}</strong></div>`).join('')
      + `<div class="cz-wear"><span>${esc(t('Player Name'))}</span><span class="cz-wear-r">${again ? `<small>${esc(again)}</small>` : ''}<strong>${esc(me.username)}</strong></span></div>`;

    const tile = (k, it) => {
      const id = czId(it), on = S[k] === id, locked = !it.owned;
      let inner;
      if (k === 'card') { const art = id ? pfPic(it.art_small || it.art) : ''; inner = art ? `<img src="${esc(art)}" alt="" loading="lazy">` : none; }
      else if (k === 'ring') inner = pfAvatar(face(cur('icon')), it, lv, 72);
      else if (k === 'title') inner = id ? `<b class="cz-tt" style="color:${bdgColour(it.color, '#FFC857')}">${esc(it.name)}</b>` : none;
      else inner = pfAvatar(face(it), { style: 'solid', c1: '#3a4658' }, lv, 72);
      const p = locked && it.progress && it.progress.need > 0 ? it.progress : null;
      const bar = p ? `<i class="cz-bar"><i style="width:${Math.round(Math.min(1, p.have / p.need) * 100)}%"></i></i>` : '';
      const how = [it.how || '', p ? tf('{have} of {need}', { have: fmtNum(p.have), need: fmtNum(p.need) }) : ''].filter(Boolean).join(' · ');
      return `<div class="cz-tile${k === 'card' ? ' wide' : ''}${locked ? ' locked' : ''}">
        <button type="button" class="cz-pic" data-ach="cz-pick" data-id="${id}" aria-pressed="${on}"${locked ? ' aria-disabled="true"' : ''} aria-label="${esc(it.name + (locked ? '. ' + t('Locked') + '. ' + (it.how || '') : ''))}">${inner}${it.new ? `<em>${esc(t('New'))}</em>` : ''}${bar}</button>
        <div class="cz-cap"><strong>${esc(it.name)}</strong><span title="${esc(how)}">${locked ? LOCK : ''}${esc(how)}</span></div></div>`;
    };
    const kindItems = Array.isArray(items[S.tab]) ? items[S.tab] : [];
    const grid = `<div class="cz-bar-top"><div class="seg achp-seg" role="tablist">${CZ_KINDS.map(([k, many]) => `<button type="button" role="tab" aria-selected="${S.tab === k}" class="${S.tab === k ? 'on' : ''}" data-ach="cz-tab" data-k="${k}">${esc(many)}</button>`).join('')}</div>
        <span class="achp-sec-n">${esc(tf('{n} of {t} unlocked', { n: fmtNum(kindItems.filter((i) => i.owned).length), t: fmtNum(kindItems.length) }))}</span></div>
      <div class="cz-grid${S.tab === 'card' ? ' wide' : ''}" role="tabpanel">${list(S.tab).map((it) => tile(S.tab, it)).join('')}</div>`;

    const order = (arr, id) => { const i = arr.indexOf(id); return i < 0 ? '' : `<em>${i + 1}</em>`; };
    const head = (h, n) => `<div class="achp-sec-h"><h3>${esc(h)}</h3>${n ? `<span class="achp-sec-n">${esc(n)}</span>` : ''}</div>`;
    const can = Array.isArray(L.can_showcase) ? L.can_showcase : [];
    const show = can.length ? `<section class="achp-sec">${head(t('Trophy Showcase'), tf('Up to {n} games you\'ve Mastered', { n: CZ_SHOW }))}
      <div class="cz-picks">${can.map((g) => `<button type="button" class="cz-pickrow" data-ach="cz-show" data-id="${esc(g.id)}" aria-pressed="${S.showcase.includes(String(g.id))}">${cov(g)}<strong>${esc(nameOf(g))}</strong>${order(S.showcase, String(g.id))}</button>`).join('')}</div></section>` : '';
    const mine = (Array.isArray(items.badge) ? items.badge : []).filter((b) => b.owned);
    const bdg = mine.length > 1 ? `<section class="achp-sec">${head(t('Badges Shown First'), tf('Up to {n}, in the order you pick them', { n: CZ_BADGES }))}
      <div class="cz-picks badges">${mine.map((b) => `<button type="button" class="cz-pickrow" data-ach="cz-badge" data-id="${czId(b)}" aria-pressed="${S.badges.includes(czId(b))}">${bdgItem(b, 36)}<strong>${esc(b.name)}</strong>${order(S.badges, czId(b))}</button>`).join('')}</div></section>` : '';
    const countries = (places && Array.isArray(places.countries) ? places.countries : []).slice().sort((x, y) => String(x.name).localeCompare(String(y.name)));
    const about = `<section class="achp-sec">${head(t('About You'))}
      <div class="card cz-about">
        <label class="cz-field"><span>${esc(t('Country'))}</span><select class="sel" data-cz="country"><option value="">${esc(t('Not Shown'))}</option>${countries.map((c) => `<option value="${esc(c.code)}"${c.code === S.country ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          <small>${esc(t('Puts you on your country\'s and region\'s leaderboards. Nobody\'s place is guessed.'))}</small></label>
        <div class="cz-field"><span>${esc(tf('Links (up to {n})', { n: CZ_LINKS }))}</span>
          <div class="cz-links">${(Array.isArray(L.social_places) ? L.social_places : []).map((p) => `<label><i>${esc(p.name)}</i><input class="field" type="text" data-cz="soc" data-k="${esc(p.key)}" value="${esc(S.socials[p.key] || '')}" placeholder="${esc(tf('{place} name', { place: p.name }))}" aria-label="${esc(p.name)}" maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false"></label>`).join('')}</div>
          <small>${esc(t('Only your name on each one. We build the link, so it always goes to the real site.'))}</small></div>
      </div></section>`;

    const dirty = czCalls(S, was).length > 0;
    return `<div class="achp-pane cz">${L.hidden ? `<p class="cz-banner">${esc(t('Our team has hidden your profile for now. You can still change it here.'))}</p>` : ''}
      <div class="cz-cols">
        <div class="cz-left">
          <div class="cz-pv">${preview}</div>
          <div class="card cz-wears">${wear}</div>
          ${cz.err ? `<p class="achp-err" role="alert">${esc(t(cz.err))}</p>` : ''}
          <div class="acts grid2"><button type="button" class="btn" data-ach="cz-undo"${dirty && !cz.busy ? '' : ' disabled'}>${esc(t('Reset'))}</button><button type="button" class="btn main" data-ach="cz-save"${dirty && !cz.busy ? '' : ' disabled'}>${esc(cz.busy ? t('Saving…') : t('Save'))}</button></div>
          <p class="muted cz-hint">${esc(t('Changes show everywhere once you save.'))}</p>
        </div>
        <div class="cz-right"><section class="achp-sec">${grid}</section>${show}${bdg}${about}</div>
      </div></div>`;
  }

  async function loadCz(again) {
    if (A.czAsking || (A.cz && A.cz.L && !again)) return;
    A.czAsking = true;
    loadPlaces();
    try {
      const L = await invoke('prof_locker');
      const was = czWas(L);
      A.cz = { L, was, S: Object.assign({ tab: (A.cz && A.cz.S && A.cz.S.tab) || 'card' }, JSON.parse(JSON.stringify(was))), err: '', busy: false };
      // Their new rewards have now been shown to them.
      if (Object.values(L.items || {}).some((l) => Array.isArray(l) && l.some((i) => i.new))) invoke('prof_change', { what: 'seen', body: {} }).catch(() => {});
    } catch (e) { A.cz = { L: null, loadErr: String((e && e.message) || e || '') }; }
    A.czAsking = false;
    redraw();
  }
  function paneCz() {
    const cz = A.cz, u = user() || {};
    const empty = (h, p, btn) => `<div class="achp-pane"><div class="card achp-pl-empty"><strong>${esc(h)}</strong><span>${esc(p)}</span>${btn || ''}</div></div>`;
    if (!u.username) return empty(t('Pick a Username First'), t('Your profile goes by your username. Pick one on your account page, then come back.'));
    if (!cz) { loadCz(); return `<div class="achp-pane"><p class="muted achp-pl-wait">${esc(t('Loading…'))}</p></div>`; }
    if (!cz.L) return empty(t('That Didn\'t Load'), t(cz.loadErr) || t('Can\'t reach recomplauncher.com right now. Try again in a bit.'), `<button type="button" class="btn sm" data-ach="cz-again">${esc(t('Try Again'))}</button>`);
    return czHtml(cz, u, A.places);
  }
  // Sends what changed, one after the other; what went through isn't sent again if a later one is refused.
  async function saveCz() {
    const cz = A.cz;
    if (!cz || !cz.L || cz.busy) return;
    const calls = czCalls(cz.S, cz.was);
    if (!calls.length) return;
    if (Object.keys(czLinks(cz.S.socials)).length > CZ_LINKS) { cz.err = tf('Add up to {n} links.', { n: CZ_LINKS }); return redraw(); }
    cz.busy = true; cz.err = ''; redraw();
    for (const [what, body] of calls) {
      try { await invoke('prof_change', { what, body }); }
      catch (e) { cz.err = String((e && e.message) || e || t('Something went wrong. Try again in a bit.')); break; }
      if (what === 'equip') cz.was[body.slot] = body.id;
      else if (what === 'showcase') cz.was.showcase = body.games.slice();
      else if (what === 'badges') cz.was.badges = body.ids.slice();
      else { cz.was.country = body.country; cz.was.socials = Object.assign({}, body.socials); }
    }
    cz.busy = false;
    if (!cz.err) toast(t('Saved.'));
    redraw();
    loadMyCard();
  }

  // Where a card can be shared with one click, as on the website: each opens that site's own "new
  // post" page in the browser with the profile's address in it (u, already encoded) and a line to
  // go with it (said). The site shows the card's picture from the address by itself; nothing is
  // posted for the player. Each has its mark (one path on a 24 by 24 grid).
  const SHARE_ON = [
    ['X', (u, said) => `https://x.com/intent/post?text=${said}&url=${u}`, 'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z'],
    ['Facebook', (u) => `https://www.facebook.com/sharer/sharer.php?u=${u}`, 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z'],
    ['Reddit', (u, said) => `https://www.reddit.com/submit?url=${u}&title=${said}`, 'M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z'],
    ['WhatsApp', (u, said) => `https://wa.me/?text=${said}%20${u}`, 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z'],
    ['Telegram', (u, said) => `https://t.me/share/url?url=${u}&text=${said}`, 'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z'],
    ['Bluesky', (u, said) => `https://bsky.app/intent/compose?text=${said}%20${u}`, 'M12 10.8c-1.087-2.114-4.046-6.053-6.798-7.995C2.566.944 1.561 1.266.902 1.565.139 1.908 0 3.08 0 3.768c0 .69.378 5.65.624 6.479.815 2.736 3.713 3.66 6.383 3.364.136-.02.275-.039.415-.056-.138.022-.276.04-.415.056-3.912.58-7.387 2.005-2.83 7.078 5.013 5.19 6.87-1.113 7.823-4.308.953 3.195 2.05 9.271 7.733 4.308 4.267-4.308 1.172-6.498-2.74-7.078a8.741 8.741 0 0 1-.415-.056c.14.017.279.036.415.056 2.67.297 5.568-.628 6.383-3.364.246-.828.624-5.79.624-6.478 0-.69-.139-1.861-.902-2.206-.659-.298-1.664-.62-4.3 1.24C16.046 4.748 13.087 8.687 12 10.8Z'],
  ];
  const shareRow = (url, said) => `<div class="achp-share-on">${SHARE_ON.map(([where, to, mark]) => `<button type="button" class="btn" data-act="url" data-url="${esc(to(encodeURIComponent(url), encodeURIComponent(said)))}" title="${esc(tf('Share on {where}', { where }))}" aria-label="${esc(tf('Share on {where}', { where }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${mark}"/></svg></button>`).join('')}</div>`;

  // Share My Card: their card as a picture (what a link to their profile shows wherever it's
  // pasted; the website draws it) and their short address to copy.
  function shareCard() {
    const u = user();
    if (!u || !u.username) return;
    const name = encodeURIComponent(u.username);
    const url = `https://recomplauncher.com/u/${name}`;
    // Their card as it is now (the one a link shows can be a few minutes behind).
    const src = webUrl(`/og/u/${name}.jpg?fresh=1&t=${Date.now()}`);
    const m = modal(`<h2>${esc(t('Share My Card'))}</h2><p>${esc(t('This is what people see when you share your link.'))}</p>
      <div class="achp-share-pic"><img src="${esc(src)}" width="1200" height="630" alt="${esc(tf('{name} on RecompLauncher', { name: u.username }))}"></div>
      <div class="achp-share-url">${esc(url.replace(/^https:\/\//, ''))}</div>
      ${shareRow(url, tf('{name} on RecompLauncher', { name: u.username }))}
      <div class="acts grid2"><button type="button" class="btn" data-x="no">${esc(t('Close'))}</button><button type="button" class="btn main" data-x="copy">${LINK}${esc(t('Copy Link'))}</button></div>`, async (x) => {
      if (x.dataset.x !== 'copy') return;
      try { await navigator.clipboard.writeText(url); toast(t('Copied.')); } catch (e) { toast(t('Couldn\'t copy.'), true); }
    }, t('Share My Card'));
    m.classList.add('achp-share');
    // The picture's place is held (and shimmers) until the website has drawn it.
    const img = $('.achp-share-pic img', m);
    img.addEventListener('load', () => img.parentNode.classList.add('on'));
  }

  // ---------- the intro page (signed out) ----------
  function pageAlpha() {
    const s = A.status || {};
    const signed = !!(S.account && S.account.signedIn);
    const app = s.application || null;
    const pending = signed && app && app.status === 'pending';
    const state = !signed ? 'out' : pending ? 'pending' : s.needs_name ? 'name' : s.apply_open === false ? 'closed' : 'apply';
    const cta = state === 'out' ? `<button type="button" class="btn main" data-act="acc-btn">${esc(t('Sign In to Play'))}</button>`
      : state === 'pending' ? `<span class="achp-pill">${esc(t('Applied · You\'re on the List'))}</span>`
      : state === 'apply' ? `<button type="button" class="btn main" data-ach="to-apply">${esc(t('Apply to Be a Tester'))}</button>` : '';
    const hero = `<section class="card achp-hero"><div><span class="achp-pill ghost">${esc(t('Open Beta'))}</span><h2>${esc(t('Recomp Achievements Is Here, in Beta'))}</h2>
      <p>${esc(t('Recomp Achievements is now open to everyone. Achievements pop up the moment you earn them, every game you finish becomes Mastered, and your points put you on the leaderboards.'))}</p>
      <div class="achp-cta">${cta}<button type="button" class="btn" data-act="url" data-url="${WEB}">${esc(t('Learn More'))}</button></div></div>
      <div class="achp-demo" aria-hidden="true"><div class="achp-toast"><i>${STARP}</i><div><b>${esc(t('Achievement Unlocked'))}</b><strong>Taste of Power</strong><small>${esc(tf('{n} points', { n: 10 }))}</small></div></div></div></section>`;
    const feats = [
      [t('Unlocks While You Play'), t('Achievements pop up in the corner the moment you earn them, right over your recomp.'), '<path d="M12 3l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16l-5.1 2.6 1-5.6-4.1-4 5.7-.8z"/>'],
      [t('Your Profile and Rating'), t('Every achievement adds to your points and rank, on every PC you play on.'), '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>'],
      [t('Leaderboards'), t('See how you stack up against other players, overall and game by game. Only Ranked unlocks count.'), '<path d="M6 20V11M12 20V4M18 20v-7"/>'],
    ];
    const featHtml = `<div class="achp-grid" style="--c:3">${feats.map(([h, d, ic]) => `<div class="card achp-feat"><i><svg viewBox="0 0 24 24">${ic}</svg></i><strong>${esc(h)}</strong><span>${esc(d)}</span></div>`).join('')}</div>`;
    const wait = (ic, h, p, btn, cls = '') => `<section class="card achp-wait ${cls}"><span class="achp-ring">${ic}</span><div><h3>${esc(h)}</h3><p>${esc(p)}</p></div>${btn}</section>`;
    const CLOCK = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    const PERSON = '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/></svg>';
    const block = state === 'out' ? wait(PERSON, t('Sign In to Play'), t('Achievements are tied to your RecompLauncher account, so they follow you to every PC you play on.'), `<button type="button" class="btn main" data-act="acc-btn">${esc(t('Sign In'))}</button>`, 'cy')
      : state === 'pending' ? wait(CLOCK, t('You\'re on the List'), (app.applied ? tf('Applied {date}.', { date: date(Number(app.applied) * 1000 || app.applied) }) + ' ' : '') + t('We approve testers in waves, and this page unlocks on its own once you\'re in. No need to apply again.'), `<button type="button" class="btn" data-act="url" data-url="${esc(discordUrl())}">${esc(t('Join the Discord'))}</button>`)
      : state === 'name' ? wait(PERSON, t('Pick a Username First'), t('Testers show on the leaderboards by their username. Pick one on your account page, then come back here to apply.'), `<button type="button" class="btn main" data-act="acc-btn">${esc(t('Go to Your Account'))}</button>`, 'cy')
      : state === 'closed' ? wait(CLOCK, t('Sign-Ups Are Closed'), t('Tester sign-ups are closed right now. Check back soon.'), `<button type="button" class="btn" data-act="url" data-url="${esc(discordUrl())}">${esc(t('Join the Discord'))}</button>`)
      : applyForm(app && app.status === 'declined');
    const list = (A.list || []).slice(0, 3);
    const mini = (g) => `<div class="achp-mini">${cov(g)}<strong>${esc(nameOf(g))}</strong><small>${esc(tf('{n} achievements · {pts} pts', { n: fmtN(g.achievements || 0), pts: fmtN(g.points || 0) }))}</small></div>`;
    const gamesSec = `<section class="achp-sec"><div class="achp-sec-h"><h3>${esc(t('Games with Achievements'))}</h3></div><p class="muted achp-sec-p">${esc(t('Every Xbox 360 game is open: the first time someone plays one, its achievements are added for everyone.'))}</p>
      ${list.length ? `<div class="achp-grid" style="--c:${list.length + 1}">${list.map(mini).join('')}<div class="achp-mini"><div class="achp-cov dash"><span>${esc(t('Your Game?'))}</span></div><strong>${esc(t('Don\'t See a Game?'))}</strong><small>${esc(t('Ask its developer to add it. It\'s free.'))}</small></div></div>` : `<div class="card achp-empty">${STARP}<div><span>${esc(t('Xbox 360 games appear here as players play them.'))}</span></div></div>`}</section>`;
    return `<div class="page achp">${head(t('Earn achievements in your recomps, track them on your profile and climb the leaderboards.'), webBtn(t('Learn More')))}${noteCard()}${hero}${featHtml}${block}${gamesSec}</div>`;
  }

  function applyForm(declined) {
    const s = A.status || {};
    if (!A.form) {
      A.form = { os: s.os || 'windows', discord: '', picks: new Set(), other: '', why: '', agree: false, terms: false, busy: false, error: '' };
    }
    const f = A.form;
    const mine = Object.values(S.library || {}).filter((g) => g && g.name && g.tag !== 'own').map((g) => g.name).sort((a, b) => a.localeCompare(b)).slice(0, 24);
    const osOpts = [['windows', 'Windows'], ['linux', 'Linux'], ['mac', 'Mac'], ['steamdeck', 'Steam Deck']];
    const step = (n, h, p) => `<li><b>${n}</b><div><strong>${esc(h)}</strong><span>${esc(p)}</span></div></li>`;
    return `<section class="card achp-apply" id="achp-apply"><div><h3>${esc(t('Become a Tester'))}</h3><p class="achp-lead">${esc(declined ? t('Your last application wasn\'t approved this time. You\'re welcome to apply again.') : t('It takes a minute. We approve testers in waves, and the page unlocks on its own once you\'re in.'))}</p>
      <ol class="achp-steps">${step(1, t('Apply Here'), t('Tell us what you play and accept the tester terms.'))}${step(2, t('Get Approved'), t('No email to wait for. This page switches over by itself.'))}${step(3, t('Play'), t('Start any game from the list and earn achievements as you go.'))}</ol></div>
      <div class="achp-form">
        <label>${esc(t('You Play On'))}<select class="sel" data-af="os">${osOpts.map(([v, l]) => `<option value="${v}"${f.os === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>${esc(t('Discord Username (Optional)'))}<input class="field" data-af="discord" maxlength="60" value="${esc(f.discord)}" placeholder="${esc(t('So we can reach you about bugs'))}"></label>
        <div class="full achp-lbl">${esc(t('Recomps You Play'))}<div class="achp-picks">${mine.map((n) => `<button type="button" class="${f.picks.has(n) ? 'on' : ''}" data-ach="pick" data-n="${esc(n)}" aria-pressed="${f.picks.has(n)}">${esc(n)}</button>`).join('')}</div><input class="field" data-af="other" maxlength="300" value="${esc(f.other)}" placeholder="${esc(mine.length ? t('Others, separated by commas') : t('The recomps you play, separated by commas'))}"></div>
        <label class="full">${esc(t('Why You Want to Test (Optional)'))}<textarea class="field" data-af="why" maxlength="600" rows="3" placeholder="${esc(t('Anything you\'d like us to know'))}">${esc(f.why)}</textarea></label>
        <details class="full achp-terms"${f.terms ? ' open' : ''}><summary>${esc(t('Tester Terms'))}</summary><div>${TERMS.split('\n').map((l) => `<p>${esc(l)}</p>`).join('')}</div></details>
        <label class="full achp-check sw-row"><span>${esc(t('I\'ve read the tester terms and agree to them.'))}</span><input type="checkbox" class="sw" role="switch" data-af="agree"${f.agree ? ' checked' : ''}></label>
        <div class="full achp-send"><button type="button" class="btn main" data-ach="apply"${f.agree && !f.busy ? '' : ' disabled'}>${esc(f.busy ? t('Sending…') : t('Apply'))}</button>${f.error ? `<span class="achp-err" role="alert">${esc(t(f.error))}</span>` : ''}</div>
      </div></section>`;
  }

  window.achPage = () => {
    if (!A.onPage) { A.onPage = true; loadStatus(true); }
    if (!A.status && !(S.account && S.account.signedIn)) A.status = { signed_in: false };
    if (A.status && A.status.tester && A.allowed) return pageTester();
    return pageAlpha();
  };

  function plays() {
    const f = A.form;
    return [...f.picks, ...String(f.other || '').split(',').map((x) => x.trim()).filter(Boolean)].join(', ').slice(0, 300);
  }
  document.addEventListener('input', (e) => {
    const k = e.target && e.target.dataset && e.target.dataset.af;
    if (!k || !A.form) return;
    if (k === 'agree') { A.form.agree = e.target.checked; const b = $('[data-ach="apply"]'); if (b) b.disabled = !A.form.agree || A.form.busy; return; }
    A.form[k] = e.target.value;
  });
  document.addEventListener('toggle', (e) => { if (e.target && e.target.classList && e.target.classList.contains('achp-terms') && A.form) A.form.terms = e.target.open; }, true);
  // A new place for the players' leaderboard ("r:eu", "c:ES", or nothing for everyone): back to the first rows.
  function setPlace(v) {
    v = String(v || '');
    const to = v.slice(0, 2) === 'c:' ? { region: '', country: v.slice(2) } : v.slice(0, 2) === 'r:' ? { region: v.slice(2), country: '' } : { region: '', country: '' };
    if (to.region === A.region && to.country === A.country) return;
    Object.assign(A, to, { prows: 50 });
    redraw();
    loadPlayers();
  }
  // Customize's country and links: kept as they're typed (the page isn't drawn again under the
  // player's typing), and Save and Undo wake up when something differs from what's saved.
  document.addEventListener('input', (e) => {
    const el = e.target.closest && e.target.closest('.achp [data-cz]');
    const cz = A.cz;
    if (!el || !cz || !cz.L) return;
    if (el.dataset.cz === 'country') cz.S.country = el.value;
    else cz.S.socials[el.dataset.k] = el.value;
    const dirty = czCalls(cz.S, cz.was).length > 0 && !cz.busy;
    document.querySelectorAll('[data-ach="cz-undo"],[data-ach="cz-save"]').forEach((b) => { b.disabled = !dirty; });
  });
  document.addEventListener('change', (e) => {
    const sel = e.target.closest && e.target.closest('[data-ach="bgame"]');
    if (sel) { A.bgame = sel.value; redraw(); loadBoard(A.bgame); }
    const pl = e.target.closest && e.target.closest('[data-ach="place"]');
    if (pl) setPlace(pl.value);
  });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest && e.target.closest('[data-ach]');
    if (!b || !b.closest('.achp')) return;
    if (e.target.closest('[data-act]') && b.dataset.ach === 'open-game') return;
    const k = b.dataset.ach;
    if (k === 'ptab') { A.ptab = b.dataset.k; redraw(); if (A.ptab === 'lb') { loadBoard(A.bgame); if (!A.bgame) loadPlayers(true); } else if (A.ptab === 'cz') loadCz(true); }
    else if (k === 'in') setPlace(b.dataset.v);
    else if (k.slice(0, 3) === 'cz-') {
      const cz = A.cz;
      if (k === 'cz-again') { A.cz = null; return redraw(); }
      if (!cz || !cz.L || cz.busy) return;
      const S = cz.S;
      if (k === 'cz-tab') S.tab = b.dataset.k;
      else if (k === 'cz-pick') { if (b.getAttribute('aria-disabled') === 'true') return; S[S.tab] = Number(b.dataset.id) || 0; }
      else if (k === 'cz-show') czToggle(S.showcase, String(b.dataset.id), CZ_SHOW);
      else if (k === 'cz-badge') czToggle(S.badges, Number(b.dataset.id), CZ_BADGES);
      else if (k === 'cz-undo') { cz.S = Object.assign({ tab: S.tab }, JSON.parse(JSON.stringify(cz.was))); cz.err = ''; }
      else if (k === 'cz-save') return saveCz();
      redraw();
    }
    else if (k === 'pmore') { A.prows += 50; redraw(); }
    else if (k === 'pagain') loadPlayers(true);
    else if (k === 'gfilter') { A.gfilter = b.dataset.k; redraw(); }
    else if (k === 'share') shareCard();
    else if (k === 'pv-report') reportPlayer(b.dataset.name);
    else if (k === 'pv-again') loadOther(b.dataset.name);
    else if (k === 'pv-copy') { try { await navigator.clipboard.writeText(b.dataset.v); toast(t('Copied.')); } catch (err) { /* nothing to copy to */ } }
    else if (k === 'by') { A.by = b.dataset.k === 'score' ? 'score' : 'points'; A.prows = 50; redraw(); loadBoard(A.bgame); }
    else if (k === 'open-game') { const id = b.dataset.id; if (!id || !(byId(id) || S.library[id])) return; S.nextTab = A.allowed ? 'ach' : 'overview'; go('game', id); }
    else if (k === 'to-apply') { const f = $('#achp-apply'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    else if (k === 'pick') { const n = b.dataset.n; if (A.form.picks.has(n)) A.form.picks.delete(n); else A.form.picks.add(n); b.classList.toggle('on'); b.setAttribute('aria-pressed', String(A.form.picks.has(n))); }
    else if (k === 'apply') {
      const f = A.form;
      if (!f || !f.agree || f.busy) return;
      if (!plays()) { f.error = t('Tell us at least one recomp you play.'); return redraw(); }
      f.busy = true; f.error = ''; redraw();
      try {
        const r = await invoke('ach_apply', { form: { agree: true, os: f.os, plays: plays(), why: f.why, discord: f.discord } });
        f.busy = false;
        if (r && r.error) { f.error = String(r.error); return redraw(); }
        A.status = r; A.allowed = !!r.tester; A.form = null; redraw();
      } catch (err) { f.busy = false; f.error = String((err && err.message) || err || t('Something went wrong. Try again in a bit.')); redraw(); }
    }
  });
  // A player's name anywhere in the window (a leaderboard, a game's top players) opens their profile.
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-player]');
    if (!b || !b.dataset.player || b.closest('#tv, #phone')) return;
    e.preventDefault();
    window.openPlayer(b.dataset.player);
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.classList && e.target.classList.contains('achp-gcard')) { e.preventDefault(); e.target.click(); }
  });
  T.event.listen('ach-profile', () => { if (A.allowed) loadProfile(); });
  setTimeout(() => loadStatus(true), 1500);
  // While the page is open, the status is asked again every few minutes (the core only goes to the
  // website when its copy is old), so a note the team posts turns up without a restart.
  setInterval(() => { if (S.view === 'achievements' && !document.hidden) loadStatus(false); }, 4 * 60 * 1000);

  T.event.listen('ach-access', ({ payload }) => { A.allowed = !!(payload && payload.allowed); if (S.view === 'game') refreshGame(); loadStatus(false); });
  T.event.listen('ach-changed', ({ payload }) => { if (!payload) return; for (const id of pagesFor(payload.game)) if (A.games[id] || onTab(id)) load(id); });
  T.event.listen('ach-log', ({ payload }) => { const id = payload && pagesFor(payload.game).find(onTab); if (!id) return; clearTimeout(logTimer); logTimer = setTimeout(() => loadLog(id), 250); });
  T.event.listen('account', () => setTimeout(() => { A.profile = null; A.form = null; loadStatus(true); }, 800));
  T.event.listen('game', ({ payload }) => { const id = payload && payload.id; if (id && A.allowed) setTimeout(() => load(id), payload.state === 'running' ? 1500 : 300); });

  // ---------- Another player's profile ----------
  // Opened from a leaderboard (or anywhere a player's name is shown): their card as the website
  // gives it (prof_card, the same open call the website's profile page makes), drawn here with the
  // same parts as the player's own page. The website decides everything on it; nothing is counted
  // here. Their own name opens their own Achievements page instead.
  A.others = A.others || {};
  const keyOf = (name) => String(name || '').toLowerCase();
  const isMine = (name) => { const u = user(); return !!(u && u.username && keyOf(u.username) === keyOf(name)); };
  async function loadOther(name) {
    const k = keyOf(name);
    const had = A.others[k];
    if (had && had.asking) return;
    A.others[k] = Object.assign({}, had || {}, { asking: true });
    let got;
    try { got = await invoke('prof_card', { name }); } catch (e) { got = null; }
    const card = (got && got.card) || null;
    A.others[k] = { card, offline: !!(got && got.offline), gone: !!got && !card && !got.offline, err: !got, at: Date.now() };
    redraw();
  }
  // Asked again when it's older than a minute (the website keeps its answer that long anyway).
  function other(name) {
    const o = A.others[keyOf(name)];
    if (!o || (!o.asking && Date.now() - (o.at || 0) > 60 * 1000)) loadOther(name);
    return o || null;
  }
  window.openPlayer = (name) => {
    if (!name) return;
    if (isMine(name)) { A.ptab = 'ov'; return go('achievements'); }
    loadOther(name);
    go('player', String(name));
  };

  // The signed-in player's own Customize tab, with what a new tier just unlocked. Changes there that
  // aren't saved yet are kept.
  window.openCustomize = () => {
    A.ptab = 'cz';
    const unsaved = A.cz && A.cz.L && czCalls(A.cz.S, A.cz.was).length > 0;
    loadCz(!unsaved);
    go('achievements');
  };

  // One line of a player's recent activity on the phone and in Big Picture: what they did, and under
  // it the game and whether it was Ranked.
  function activityLine(a, game) {
    const unlock = a.kind === 'unlock';
    const word = { mastered: t('Mastered'), beaten: t('Beaten') }[a.kind] || '';
    const ranked = a.ranked == null ? '' : a.ranked ? t('Ranked') : t('Casual');
    return { big: unlock ? a.title || game : `${word}: ${game}`, small: [unlock ? game : '', ranked].filter(Boolean).join(' · ') };
  }

  function activity(c) {
    const list = (c.activity || []).slice(0, 8);
    if (!list.length) return '';
    return `<div class="card achp-list">${list.map((a) => {
      const game = nameOf({ id: a.game, name: a.label });
      const big = a.kind === 'unlock' ? (a.title || tf('Unlocked an achievement in {game}', { game })) : a.kind === 'mastered' ? tf('Mastered {game}', { game }) : tf('Beat {game}', { game });
      const icon = a.kind === 'mastered' ? `<span class="achp-star gold">${CROWN}</span>` : a.kind === 'beaten' ? `<span class="achp-star">${FLAGP}</span>` : `<span class="achp-star">${STARP}</span>`;
      return `<button type="button" class="achp-un" data-ach="open-game" data-id="${esc(a.game)}">${icon}<div><strong>${esc(big)}</strong><small>${esc(a.kind === 'unlock' ? game : a.kind === 'mastered' ? t('Every achievement unlocked') : t('Beaten'))}</small></div>${a.ranked == null ? '' : chip(a.ranked)}<span class="achp-when">${esc(agoShort(a.at))}</span></button>`;
    }).join('')}</div>`;
  }
  function links(c) {
    const ls = (c.socials || []).filter((s) => s && s.handle);
    if (!ls.length) return '';
    return `<div class="achp-pv-links">${ls.map((s) => (/^https:\/\//i.test(String(s.url || ''))
      ? `<button type="button" class="btn sm" data-act="url" data-url="${esc(s.url)}">${EXT}<span><b>${esc(s.name)}</b> ${esc(s.handle)}</span></button>`
      : `<button type="button" class="btn sm" data-ach="pv-copy" data-v="${esc(s.handle)}"><span><b>${esc(s.name)}</b> ${esc(s.handle)}</span></button>`)).join('')}</div>`;
  }
  const MORE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>';
  const FLAGR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>';

  function playerStats(c) {
    const st = c.stats || {};
    const stat = (v, k, small, icon, tone) => `<div class="achp-stat ${tone}"><span class="achp-stat-ic">${icon}</span><b>${v}${small ? `<small>${esc(small)}</small>` : ''}</b><span>${esc(k)}</span></div>`;
    const rk = (n) => (n ? '#' + fmtN(n) : '');
    return `<div class="achp-stats">${stat(fmtN(st.points || 0), t('Points'), rk(st.rank), TROPHY, 'gold')}${stat(fmtN(st.score || 0), t('Score'), rk(st.score_rank), SPARK, 'cyan')}${stat(fmtN(st.beaten || 0), t('Beaten'), '', FLAGP, 'silver')}${stat(fmtN(st.mastered || 0), t('Mastered'), '', CROWN, 'gold')}</div>`;
  }
  function pagePlayer(name) {
    const o = other(name);
    const c = o && o.card;
    const backTo = `<div class="achp-pv-top"><button type="button" class="btn sm" data-act="back">${CHEV_L}${esc(t('Back'))}</button><span>${esc(t('Player Profile'))}</span></div>`;
    if (!c) {
      const msg = !o || o.asking ? `<p class="muted achp-pl-wait">${esc(t('Loading the profile…'))}</p>`
        : o.gone ? `<div class="card achp-pl-empty"><strong>${esc(t('This Profile Isn\'t Available'))}</strong><span>${esc(t('The player may have changed their name or hidden their profile.'))}</span></div>`
          : `<div class="card achp-pl-empty"><strong>${esc(t('That Didn\'t Load'))}</strong><span>${esc(t("Can't reach recomplauncher.com right now. Try again in a bit."))}</span><button type="button" class="btn sm" data-ach="pv-again" data-name="${esc(name)}">${esc(t('Try Again'))}</button></div>`;
      return `<div class="page achp achp-pv">${backTo}${msg}</div>`;
    }
    const u = c.user || {};
    const acts = `<button type="button" class="btn sm" data-act="url" data-url="${esc(profileUrl(u.username || name))}">${EXT}${esc(t('Open on the Web'))}</button><button type="button" class="btn sm achp-pv-rep" data-ach="pv-report" data-name="${esc(u.username || name)}">${FLAGR}${esc(t('Report'))}</button>`;
    const sec = (h, inner, link) => `<section class="achp-sec"><div class="achp-sec-h"><h3>${esc(h)}</h3>${link || ''}</div>${inner}</section>`;
    const { show, pair } = profSecs(c, sec);
    const top = (c.top_games || []).slice(0, 4);
    const topHtml = top.length ? sec(t('Top Games'), `<div class="achp-grid" style="--c:${Math.min(2, top.length)}">${top.map(progCard).join('')}</div>`) : '';
    const act = activity(c);
    const since = u.since ? tf('Playing since {date}', { date: date(u.since) }) : '';
    const lk = links(c);
    const side = lk || since ? `<span class="achp-pv-since">${esc(since)}</span>${lk}` : '';
    const prof = `<section class="card achp-prof has-card">${pfHero(c, acts)}${playerStats(c)}${side ? `<div class="achp-pv-foot">${side}</div>` : ''}</section>`;
    const offline = o.offline ? `<p class="achp-note"><i class="achp-i" aria-hidden="true">i</i><span>${esc(t('Offline. This is the profile as it was the last time it loaded.'))}</span></p>` : '';
    return `<div class="page achp achp-pv">${backTo}${offline}${prof}<div class="achp-pane">${show}${topHtml}${act ? sec(t('Recent Activity'), act) : ''}${pair}</div></div>`;
  }
  window.playerPage = pagePlayer;

  // Report a profile: what's wrong with it, and an optional note. The website keeps one report per
  // pair of players a week and decides what counts; the player reported is never told who sent it.
  const WHY = [['name', N_('Their Username')], ['picture', N_('Their Picture')], ['links', N_('Their Links')], ['cheating', N_('Cheating')], ['other', N_('Something Else')]];
  function reportPlayer(name) {
    if (!user()) { toast(t('Sign in to report a profile.')); return; }
    const s = modal(`<h2>${esc(t('Report This Profile'))}</h2><p class="muted">${esc(tf('Our team looks at every report. {name} isn\'t told who sent it.', { name }))}</p>
      <div class="ach-kinds" role="radiogroup" aria-label="${esc(t('What\'s Wrong'))}">${WHY.map(([k, l], i) => `<label class="ach-kind"><input type="radio" name="pv-why" value="${k}"${i === 0 ? ' checked' : ''}><span>${esc(t(l))}</span></label>`).join('')}</div>
      <label class="ach-note">${esc(t('Note (Optional)'))}<textarea class="field" id="pv-rnote" maxlength="500" rows="3" placeholder="${esc(t('Anything our team should know'))}"></textarea></label>
      <p class="ach-rerr" role="alert"></p>
      <div class="acts"><button type="button" class="btn" data-x="no">${esc(t('Cancel'))}</button><button type="button" class="btn main" data-x="yes">${esc(t('Send Report'))}</button></div>`, async (x, close) => {
      if (x.dataset.x !== 'yes' || s.dataset.busy) return;
      const why = (s.querySelector('input[name="pv-why"]:checked') || {}).value || 'other';
      const note = s.querySelector('#pv-rnote').value.trim();
      s.dataset.busy = '1'; x.disabled = true; x.textContent = t('Sending…');
      let r;
      try { r = await invoke('prof_report', { name, why, note }); } catch (e) { r = { error: String((e && e.message) || e) }; }
      delete s.dataset.busy; x.disabled = false; x.textContent = t('Send Report');
      if (r && r.error) { s.querySelector('.ach-rerr').textContent = t(String(r.error)); return; }
      close();
      toast(t('Thanks. Your report is in.'));
    }, t('Report This Profile'));
  }
  window.reportPlayer = reportPlayer;

  // What Big Picture mode shows (tv.js draws it, sized for the TV; reporting stays here).
  window.achTV = {
    A,
    fmtValue,
    rarityText,
    rarityOf,
    partsOf,
    standing,
    hideUnlocked,
    isBonus,
    topOf,
    nameIn,
    myBest,
    madeIn,
    pagesFor,
    sharedLine,
    offerLine,
    offerCount,
    asOffered,
    // One game's count for the line under its cover in Cover Flow, from what's here already (asks for nothing).
    count(id) { if (!A.allowed) return null; const g = games().find((x) => x.id === id); return g && g.achievements ? { got: g.unlocked || 0, total: g.achievements } : null; },
    game(id) { if (!A.allowed) return null; if (A.games[id] === undefined) { A.games[id] = null; load(id, true); } const d = A.games[id]; if (d) { d.id = id; const b = d.list && Array.isArray(d.list.leaderboards) ? d.list.leaderboards : []; if (b.length && A.web[id] === undefined) { A.web[id] = null; loadWeb(id); } } return d; },
    page() { if (!A.tvAsked) { A.tvAsked = true; loadStatus(true); if (A.allowed) loadBoard('', 'points'); } return { status: A.status, tester: !!(A.status && A.status.tester && A.allowed), profile: A.profile, board: A.boards['|points'] || null, games: games() }; },
    left() { A.tvAsked = false; },
    // Another player's card for Big Picture and the phone layout: null while it's on its way.
    player(name) { return other(name); },
    again(name) { loadOther(name); },
    isMine,
    activityLine,
    WHY,
  };
})();
