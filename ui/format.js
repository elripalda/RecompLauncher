'use strict';
// How play time and leaderboard values are written: one place for the launcher's own window, the
// achievement popup and the quick menu over a game.

// Whole minutes first, then hours: 7190 seconds is 2 hours, never "1 hour 60 min".
const hoursAndMinutes = (secs) => { const all = Math.round(secs / 60); return [Math.floor(all / 60), all % 60]; };
const fmtTime = (s) => {
  if (!s) return t('Not yet');
  const [h, m] = hoursAndMinutes(s);
  if (!h) return tf('{n} min', { n: Math.max(1, m) });
  if (m && h < 10) return h === 1 ? tf('1 hour {m} min', { m }) : tf('{n} hours {m} min', { n: h, m });
  return tn(h, '1 hour', '{n} hours');
};
// A time in few letters, for tight spots: "2 hrs 8 min", "1 hr", "46 min". Other languages keep their
// own words (theirs are short already).
const fmtTimeShort = (s) => {
  if (!/^en\b/i.test(document.documentElement.lang || 'en')) return fmtTime(s);
  if (!s) return t('Not yet');
  const [h, m] = hoursAndMinutes(s);
  if (!h) return `${Math.max(1, m)} min`;
  const hs = h === 1 ? '1 hr' : `${fmtNum(h)} hrs`;
  return m && h < 100 ? `${hs} ${m} min` : hs;
};

// Leaderboard values read the same as on the site: score and value as numbers; frames and time in
// 1/60 s as m:ss.cc; millisecs m:ss.mmm; seconds m:ss; minutes h:mm. Hours go in front when there
// are any.
function fmtValue(v, format) {
  v = Math.trunc(Number(v) || 0);
  const neg = v < 0 ? '-' : '', a = Math.abs(v), p2 = (n) => String(n).padStart(2, '0');
  const clock = (secs, tail) => {
    const h = Math.floor(secs / 3600), m = Math.floor(secs / 60) % 60, s = secs % 60;
    return h > 0 ? `${neg}${h}:${p2(m)}:${p2(s)}${tail}` : `${neg}${m}:${p2(s)}${tail}`;
  };
  switch (format) {
    case 'frames': case 'time': return clock(Math.floor(a / 60), '.' + p2(Math.floor((a % 60) * 100 / 60)));
    case 'millisecs': return clock(Math.floor(a / 1000), '.' + String(a % 1000).padStart(3, '0'));
    case 'seconds': return clock(a, '');
    case 'minutes': return `${neg}${Math.floor(a / 60)}:${p2(a % 60)}`;
    default: return fmtNum(v);
  }
}
