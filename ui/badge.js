'use strict';
// A profile badge, drawn the way the website draws it: a plate with two outlines and a line icon,
// all in one colour. The popup over a game (toast.js) and the launcher's own pages (player-card.js)
// both draw with this, so a badge looks the same wherever it shows.
const BDG_HEX = ['M32 3.5 56.7 17.75v28.5L32 60.5 7.3 46.25v-28.5z', 'M32 9.5 51.5 20.75v22.5L32 54.5 12.5 43.25v-22.5z'];
// The shapes a badge's icon can be made of, and what each may carry.
const BDG_SHAPES = { path: ['d'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'] };
const bdgEsc = (x) => String(x == null ? '' : x).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
// A colour from the website is used only when it is one (#RRGGBB); else the fallback.
const bdgColour = (x, or) => (/^#[0-9a-f]{6}$/i.test(String(x || '')) ? String(x) : or);

// The line icons the launcher's own plates wear.
const BDG_ICONS = {
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  crown: '<path d="M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294z"/><path d="M5 21h14"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="m9 16 2 2 4-4"/>',
  award: '<path d="m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526"/><circle cx="12" cy="8" r="6"/>',
};

// The plate with an icon the launcher ships (inner is its own drawing, never the website's text).
function bdgDraw(frame, inner, colour, size, label) {
  return `<svg class="bdg" width="${size}" height="${size}" viewBox="0 0 64 64" ${label ? `role="img" aria-label="${bdgEsc(label)}"` : 'aria-hidden="true"'}><path class="bdg-out" d="${bdgEsc(frame[0])}" pathLength="200" fill="#0a101c" stroke="${colour}" stroke-width="2" stroke-linejoin="round"/>`
    + `<path class="bdg-in" d="${bdgEsc(frame[1])}" fill="none" stroke="${colour}" stroke-opacity=".35" stroke-width="1" stroke-linejoin="round"/>`
    + `<g transform="translate(18 18) scale(1.1667)"><g class="bdg-ico" fill="none" stroke="${colour}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${inner}</g></g></svg>`;
}

// A badge as the website sends it: its own plate, colour and icon shapes. Only the shapes and
// attributes a badge can have are drawn; anything else in it is left out.
function bdgItem(b, size, label) {
  const frame = Array.isArray(b.frame) && b.frame.length === 2 ? b.frame : BDG_HEX;
  const inner = (Array.isArray(b.icon) ? b.icon : []).map((s) => {
    if (!Array.isArray(s) || !BDG_SHAPES[s[0]]) return '';
    const at = s[1] && typeof s[1] === 'object' ? s[1] : {};
    return `<${s[0]}${BDG_SHAPES[s[0]].map((k) => (at[k] != null ? ` ${k}="${bdgEsc(at[k])}"` : '')).join('')}/>`;
  }).join('');
  return bdgDraw(frame, inner, bdgColour(b.color, '#FFC857'), size, label);
}
