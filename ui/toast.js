'use strict';
// Achievement toasts over the game, top right. The core queues them (ach.rs) and pokes this window
// with `ach-toast`; they're shown one at a time, six seconds each, never stacked.
const T = window.__TAURI__;
const invoke = (c, a) => T.core.invoke(c, a);
const el = document.getElementById('toast');
const queue = [];
let busy = false;

async function lang() {
  try { const st = await invoke('get_state'); const l = ((st.settings || {}).ui || {}).lang; const want = l && l !== 'auto' ? l : systemLang(); if (want !== curLang()) await loadLang(want); } catch (e) { /* stays in English */ }
}
const ready = lang();

// A short two-note chime, made here (no sound file to ship).
function chime(big) {
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const notes = big ? [784, 988, 1319] : [880, 1319];
    notes.forEach((f, i) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t0 = ac.currentTime + i * 0.11;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.16, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.5);
      o.connect(g).connect(ac.destination);
      o.start(t0);
      o.stop(t0 + 0.55);
    });
    setTimeout(() => ac.close(), 1500);
  } catch (e) { /* no sound */ }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Leaderboard values read the same as on the site: score and value as plain numbers; frames and time
// in 1/60 s as m:ss.cc; millisecs m:ss.mmm; seconds m:ss; minutes h:mm. Hours go in front when there are any.
function fmtValue(v, format) {
  v = Math.trunc(Number(v) || 0);
  const neg = v < 0 ? '-' : '', a = Math.abs(v), p2 = (n) => String(n).padStart(2, '0');
  const clock = (secs, tail) => { const h = Math.floor(secs / 3600), m = Math.floor(secs / 60) % 60, s = secs % 60; return h > 0 ? `${neg}${h}:${p2(m)}:${p2(s)}${tail}` : `${neg}${m}:${p2(s)}${tail}`; };
  switch (format) {
    case 'frames': case 'time': return clock(Math.floor(a / 60), '.' + p2(Math.floor((a % 60) * 100 / 60)));
    case 'millisecs': return clock(Math.floor(a / 1000), '.' + String(a % 1000).padStart(3, '0'));
    case 'seconds': return clock(a, '');
    case 'minutes': return `${neg}${Math.floor(a / 60)}:${p2(a % 60)}`;
    default: return String(v);
  }
}
const TIMED = ['frames', 'time', 'millisecs', 'seconds', 'minutes'];

// Text that came from a game or the website, safe to put in the page.
const esc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
// A colour from the website is used only when it is one (#RRGGBB); else the fallback.
const hex6 = (x, or) => (/^#[0-9a-f]{6}$/i.test(String(x || '')) ? String(x) : or);
const GOLD = '#FFC857', SILVER = '#C9D3DF';
// The badge every card wears: a plate with two outlines and a line icon, in one colour. The same
// drawing as a badge on a profile, so a popup and a profile look like one thing.
const HEX = ['M32 3.5 56.7 17.75v28.5L32 60.5 7.3 46.25v-28.5z', 'M32 9.5 51.5 20.75v22.5L32 54.5 12.5 43.25v-22.5z'];
const ICONS = {
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  crown: '<path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="m9 16 2 2 4-4"/>',
  award: '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/>',
};
function badge(frame, inner, colour, size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><path class="bdg-out" d="${esc(frame[0])}" pathLength="200" fill="#0a101c" stroke="${colour}" stroke-width="2" stroke-linejoin="round"/>`
    + `<path class="bdg-in" d="${esc(frame[1])}" fill="none" stroke="${colour}" stroke-opacity=".35" stroke-width="1" stroke-linejoin="round"/>`
    + `<g transform="translate(18 18) scale(1.1667)"><g class="bdg-ico" fill="none" stroke="${colour}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${inner}</g></g></svg>`;
}
// A badge from a profile, as the website sends it: its own plate, colour and icon shapes. Only the
// shapes and attributes a badge can have are drawn; anything else in it is left out.
const SHAPES = { path: ['d'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'] };
function itemBadge(b, size) {
  const frame = Array.isArray(b.frame) && b.frame.length === 2 ? b.frame : HEX;
  const inner = (Array.isArray(b.icon) ? b.icon : []).map((s) => {
    if (!Array.isArray(s) || !SHAPES[s[0]]) return '';
    const at = s[1] && typeof s[1] === 'object' ? s[1] : {};
    return `<${s[0]}${SHAPES[s[0]].map((k) => (at[k] != null ? ` ${k}="${esc(at[k])}"` : '')).join('')}/>`;
  }).join('');
  return badge(frame, inner, hex6(b.color, GOLD), size);
}
// How many players have it, when the website has said (rate is 0 to 1): "14% of players".
function rarity(rate) {
  const p = Number(rate) * 100;
  if (rate == null || !(p > 0)) return '';
  return tf('{pct}% of players', { pct: p < 0.1 ? '<0.1' : p < 1 ? p.toFixed(1) : String(Math.round(p)) });
}

// What each kind of reward is called.
const KINDS = { card: N_('Calling Card'), ring: N_('Avatar Ring'), title: N_('Player Title'), icon: N_('Profile Icon'), badge: N_('Badge') };
const kindName = (r) => t(KINDS[r.kind] || KINDS.badge);
// A reward's picture from the website, through the launcher's picture cache (so it shows offline too).
const picture = (u) => (!/^https:\/\//.test(u || '') ? '' : T.core.convertFileSrc ? T.core.convertFileSrc(u, 'rlimg') : u);
// The small picture of a reward: a calling card's art (or its two colours), a ring in its colour,
// a badge as drawn on a profile, a profile icon, or a title's medal in its own colour.
function rewardPic(r) {
  if (r.kind === 'badge') return { sq: true, html: itemBadge(r, 45) };
  if (r.kind === 'title') return { sq: true, html: badge(HEX, ICONS.award, hex6(r.color, GOLD), 45) };
  const src = picture(r.art_small || r.art);
  if (r.kind === 'ring') return { sq: true, html: src ? `<img src="${esc(src)}" alt="">` : `<span class="dot" style="--c:${hex6(r.c1, GOLD)}"></span>` };
  if (r.kind === 'icon') return { sq: true, html: src ? `<img src="${esc(src)}" alt="">` : '' };
  const tone = Array.isArray(r.tone) ? [hex6(r.tone[0], '#141f33'), hex6(r.tone[1], '#0a101c')] : ['#141f33', '#0a101c'];
  return { sq: false, back: `linear-gradient(135deg,${tone[0]},${tone[1]})`, html: src ? `<img src="${esc(src)}" alt="">` : '' };
}
// The row under a new level: the first reward it brought, and how many came with it.
function rewardRow(list) {
  const box = document.getElementById('reward');
  const r = list[0];
  box.classList.toggle('on', !!r);
  if (!r) return;
  const p = rewardPic(r), pic = document.getElementById('rw-pic');
  pic.className = 'rw-pic' + (p.sq ? ' sq' : '');
  pic.style.background = p.back || '';
  pic.innerHTML = p.html;
  // A picture that doesn't come leaves the card's own colours, not a broken picture.
  const img = pic.querySelector('img');
  if (img) img.addEventListener('error', () => img.remove());
  document.getElementById('rw-new').textContent = list.length > 1 ? tf('{n} New Rewards', { n: list.length }) : t('New Reward');
  document.getElementById('rw-name').textContent = r.name || '';
  document.getElementById('rw-kind').textContent = kindName(r);
}

// The ring around a level: `from` to `to` are how full it is (0 to 100) when it starts and ends.
function levelRing(from, to, was, now) {
  const off = (pct) => 200 - Math.max(0, Math.min(100, Number(pct) || 0)) * 2;
  return `<svg width="64" height="64" viewBox="0 0 76 76" aria-hidden="true"><circle cx="38" cy="38" r="34" fill="#0a101c" stroke="rgba(244,248,252,.16)" stroke-width="5"/>`
    + `<circle class="lvl-ring" cx="38" cy="38" r="34" fill="none" stroke="${GOLD}" stroke-width="5" stroke-linecap="round" pathLength="200" transform="rotate(-90 38 38)" style="--from:${off(from)};--to:${off(to)};stroke-dashoffset:${off(to)}"/></svg>`
    + (was ? `<span class="lvl-n old">${esc(was)}</span>` : '') + `<span class="lvl-n new">${esc(now)}</span>`;
}

// What a card shows, from what the core sent: {kicker, title, sub, pic, lvl, tone, rare, up, big,
// points, plain, best, rewards}. Only this decides the words and the badge; show() puts them on.
function cardOf(c) {
  const pts = c.points ? tf('{n} points', { n: c.points }) : '';
  const medal = (icon, colour) => badge(HEX, ICONS[icon], colour, 52);
  const rewards = Array.isArray(c.rewards) ? c.rewards.filter((r) => r && typeof r === 'object') : [];
  if (c.level_up || c.welcome) {
    const lv = c.level || {}, now = Number(lv.level) || 1, was = c.level_up ? Number(c.level_up.from) || 0 : 0;
    const left = Math.max(0, (Number(lv.need) || 0) - (Number(lv.into) || 0));
    return {
      kicker: c.level_up ? t('Level Up') : t('Your Profile'), title: tf('Level {n}', { n: now }),
      sub: lv.max ? t('Top level reached') : tf('{n} points to Level {level}', { n: left, level: now + 1 }),
      // A new level fills its ring and the number turns over; a first look shows how far along they are.
      pic: c.level_up ? levelRing(20, 100, was, now) : levelRing(0, lv.pct, 0, now),
      lvl: true, tone: 'gold', up: !!c.level_up, rewards: c.level_up ? rewards : [],
    };
  }
  if (rewards.length === 1) return { kicker: t('New Reward'), title: rewards[0].name || '', sub: kindName(rewards[0]), pic: rewards[0].kind === 'badge' ? itemBadge(rewards[0], 52) : medal('award', GOLD), tone: 'gold' };
  if (rewards.length) return { kicker: t('Your Profile'), title: tf('{n} New Rewards', { n: rewards.length }), sub: rewards.map((r) => r.name).filter(Boolean).join(' · '), pic: medal('award', GOLD), tone: 'gold' };
  if (c.mastered) return { kicker: t('Every Achievement'), title: c.title || '', sub: [t('Mastered'), pts].filter(Boolean).join(' · '), pic: medal('crown', GOLD), tone: 'gold', rare: true, big: true };
  if (c.beaten) return { kicker: t('Game Beaten'), title: c.title || '', sub: '', pic: medal('flag', SILVER), tone: 'silver', big: true };
  if (c.event) return { kicker: t('Event Complete'), title: c.title || '', sub: '', pic: medal('calendar', GOLD), tone: 'gold' };
  if (c.best) return { kicker: t('New Best'), title: c.title || '', best: { value: c.value || '', rank: c.rank || 0 }, pic: medal('award', GOLD), tone: 'gold' };
  // An unlock. Casual ones are on the profile but add no Ranked points: silver, and they say so.
  const rare = !!c.rare && !c.casual;
  return {
    kicker: c.many ? t('From Your Save') : rare ? t('Rare Unlock') : t('Achievement Unlocked'), title: c.title || '',
    sub: [c.game || '', c.casual ? t('Casual') : rarity(c.rate)].filter(Boolean).join(' · '),
    pic: medal(rare ? 'gem' : 'trophy', c.casual ? SILVER : GOLD), tone: rare ? 'gold' : c.casual ? 'silver' : '', rare, points: Number(c.points) || 0, plain: !!c.casual,
  };
}

async function show(c) {
  const k = cardOf(c);
  el.className = ['toast', k.tone, k.rare && 'rare', k.up && 'up', k.plain && 'plain'].filter(Boolean).join(' ');
  const pic = document.getElementById('pic');
  pic.className = 'pic' + (k.lvl ? ' lvl' : '');
  pic.innerHTML = k.pic;
  document.getElementById('kicker').textContent = k.kicker;
  document.getElementById('title').textContent = k.title;
  const sub = document.getElementById('sub');
  sub.textContent = k.sub || '';
  if (k.best) {
    const v = document.createElement('span');
    v.className = 'val';
    v.textContent = k.best.value;
    sub.append(v);
    if (k.best.rank) sub.append(` · #${k.best.rank}`);
  }
  document.getElementById('pts').classList.toggle('on', !!k.points);
  document.getElementById('pts-n').textContent = k.points ? `+${fmtNum(k.points)}` : '';
  document.getElementById('pts-l').textContent = k.points ? t('points') : '';
  rewardRow(k.rewards || []);
  void el.offsetWidth;
  el.classList.add('in');
  if (c.sound) chime(!!(k.big || k.up));
  // Six seconds; a new level stays a little longer, since what it brought only shows at the end.
  await wait(k.up ? 7500 : 6000);
  el.classList.remove('in');
  el.classList.add('out');
  await wait(320);
  el.classList.remove('out');
}

// The tracker: the board's title, and a running clock for time boards, while an attempt is on.
const trk = document.getElementById('trk');
let trkNow = null, trkTick = 0, noteTimer = 0;
function setTracker(v) {
  clearInterval(trkTick);
  trkNow = v && v.title ? v : null;
  if (!trkNow) { trk.classList.remove('on'); return; }
  document.getElementById('trk-t').textContent = trkNow.title;
  document.getElementById('trk-n').textContent = '';
  const val = document.getElementById('trk-v');
  val.textContent = '';
  const fmt = trkNow.format || 'score';
  if (TIMED.includes(fmt) && trkNow.started) {
    // The clock runs in the board's own units, from when the attempt started.
    const per = fmt === 'millisecs' ? 1 : fmt === 'seconds' ? 1000 : fmt === 'minutes' ? 60000 : 1000 / 60;
    const tick = () => { val.textContent = fmtValue(Math.max(0, Date.now() - trkNow.started) / per, fmt); };
    tick();
    trkTick = setInterval(tick, fmt === 'seconds' || fmt === 'minutes' ? 500 : 50);
  }
  trk.classList.add('on');
}
function trackerNote(kind) {
  if (!trkNow || kind !== 'not_best') return;
  const n = document.getElementById('trk-n');
  n.textContent = t('Not your best');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { n.textContent = ''; }, 3000);
}

async function pump() {
  if (busy) return;
  busy = true;
  await ready;
  for (;;) {
    if (!queue.length) {
      try { queue.push(...(await invoke('ach_toast_take'))); } catch (e) { /* none */ }
    }
    if (!queue.length) break;
    await show(queue.shift());
  }
  busy = false;
  invoke('ach_toast_done').catch(() => {});
}

T.event.listen('ach-toast', () => pump());
T.event.listen('ach-tracker', (e) => { ready.then(() => setTracker(e.payload)); });
T.event.listen('ach-notice', (e) => { ready.then(() => trackerNote((e.payload || {}).kind)); });
ready.then(() => invoke('ach_tracker_get')).then(setTracker).catch(() => {});
pump();
