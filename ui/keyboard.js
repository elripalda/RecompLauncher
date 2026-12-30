// Big Picture's on-screen keyboard: one for everything that types there (tv.js opens it). What's asked
// and the text stand high up, the keys lie along the bottom in the order of a PC keyboard, each with the
// controller button that does the same. The text is a real field, so a keyboard on the PC, pasting, a
// mouse, a finger and a screen reader work on it as anywhere else.
(() => {
  'use strict';
  const one = (sel, el) => el.querySelector(sel);
  const all = (sel, el) => [...el.querySelectorAll(sel)];

  // ---------- the letters ----------
  // A key is what it types, then what it types with Shift; a letter alone gets its own capital. An
  // accent that joins the letter before it is written by its code (\u0301), typed after that letter.
  // Four rows: digits, then the three of letters, as many keys in each as on a PC keyboard.
  const US = ['`~ 1! 2@ 3# 4$ 5% 6^ 7& 8* 9( 0) -_ =+', 'q w e r t y u i o p [{ ]} \\|', 'a s d f g h j k l ;: \'"', 'z x c v b n m ,< .> /?'];
  const LETTERS = {
    en: US,
    es: ['ºª 1! 2" 3· 4$ 5% 6& 7/ 8( 9) 0= \'? ¡¿', 'q w e r t y u i o p \u0300\u0302 +* ç', 'a s d f g h j k l ñ \u0301\u0308', 'z x c v b n m ,; .: -_'],
    'es-419': ['|° 1! 2" 3# 4$ 5% 6& 7/ 8( 9) 0= \'? ¿¡', 'q w e r t y u i o p \u0301\u0308 +* }]', 'a s d f g h j k l ñ {[', 'z x c v b n m ,; .: -_'],
    fr: ['²~ &1 é2 "3 \'4 (5 -6 è7 _8 ç9 à0 )° =+', 'a z e r t y u i o p \u0302\u0308 $£ *µ', 'q s d f g h j k l m ù%', 'w x c v b n ,? ;. :/ !§'],
    'fr-CA': ['/\\ 1! 2@ 3# 4$ 5% 6? 7& 8* 9( 0) -_ =+', 'q w e r t y u i o p \u0302\u0308 ç à', 'a s d f g h j k l ;: è', 'z x c v b n m ,\' ." é'],
    pt: ['\\| 1! 2" 3# 4$ 5% 6& 7/ 8( 9) 0= \'? «»', 'q w e r t y u i o p +* \u0301\u0300 \u0303\u0302', 'a s d f g h j k l ç ºª', 'z x c v b n m ,; .: -_'],
    'pt-BR': ['\'" 1! 2@ 3# 4$ 5% 6¨ 7& 8* 9( 0) -_ =+', 'q w e r t y u i o p \u0301\u0300 [{ ]}', 'a s d f g h j k l ç \u0303\u0302', 'z x c v b n m ,. ;: /?'],
    it: ['\\| 1! 2" 3£ 4$ 5% 6& 7/ 8( 9) 0= \'? ì^', 'q w e r t y u i o p èé +* ù§', 'a s d f g h j k l òç à°', 'z x c v b n m ,; .: -_'],
    de: ['^° 1! 2" 3§ 4$ 5% 6& 7/ 8( 9) 0= ß? \u0301\u0300', 'q w e r t z u i o p ü +* #\'', 'a s d f g h j k l ö ä', 'y x c v b n m ,; .: -_'],
    tr: ['"é 1! 2\' 3^ 4+ 5% 6& 7/ 8( 9) 0= *? -_', 'q w e r t y u ı o p ğ ü ,;', 'a s d f g h j k l ş i', 'z x c v b n m ö ç .:'],
    vi: ['\u0323\u0306 1! 2@ 3# 4$ 5% 6^ 7& 8* 9( 0) -_ \u0302+', 'q w e r t y u i o p ư ơ đ', 'a s d f g h j k l \u0301\u0303 \u0300\u0309', 'z x c v b n m ,; .: /?'],
    el: ['`~ 1! 2@ 3# 4$ 5% 6^ 7& 8* 9( 0) -_ =+', ';: ς ε ρ τ υ θ ι ο π [{ ]} \\|', 'α σ δ φ γ η ξ κ λ \u0301\u0308 \'"', 'ζ χ ψ ω β ν μ ,< .> /?'],
    ru: ['ё 1! 2" 3№ 4; 5% 6: 7? 8* 9( 0) -_ =+', 'й ц у к е н г ш щ з х ъ \\/', 'ф ы в а п р о л д ж э', 'я ч с м и т ь б ю .,'],
    uk: ['\'₴ 1! 2" 3№ 4; 5% 6: 7? 8* 9( 0) -_ =+', 'й ц у к е н г ш щ з х ї ґ', 'ф і в а п р о л д ж є', 'я ч с м и т ь б ю .,'],
    bg: ['() 1! 2? 3+ 4" 5% 6= 7: 8/ 9– 0№ -$ .€', ',ы у е и ш щ к с д з ц ;§ „“', 'ь я а о ж г т н в м ч', 'ю й ъ э ф х п р л б'],
    ar: ['ذآ 1! 2@ 3# 4$ 5% 6^ 7& 8* 9( 0) -_ =+', 'ض ص ث ق ف غ ع ه خ ح ج د \\|', 'ش س ي ب ل ا ت ن م ك ط؛', 'ئ ء ؤ ر أإ ى ة و، ز. ظ؟'],
    th: ['_% ๅ+ /๑ -๒ ภ๓ ถ๔ \u0e38\u0e39 \u0e36฿ ค๕ ต๖ จ๗ ข๘ ช๙', 'ๆ๐ ไ" ำฎ พฑ ะธ \u0e31\u0e4d \u0e35\u0e4a รณ นฯ ยญ บฐ ล, ฃฅ', 'ฟฤ หฆ กฏ ดโ เฌ \u0e49\u0e47 \u0e48\u0e4b าษ สศ วซ ง.', 'ผ( ป) แฉ อฮ \u0e34\u0e3a \u0e37\u0e4c ท? มฒ ใฬ ฝฦ'],
  };
  // Letters a language needs that its own rows (or the US ones) don't have: first on the second page.
  const OWN = { pl: 'ąćęłńóśźż', nl: 'éëïóöüè', tr: 'âîû', 'pt-BR': 'àáâãéêíóôõúü', de: 'éàè' };
  // Languages written in other letters: a key switches to Latin ones, for links and most games' names.
  // Japanese, Korean and Chinese are put together from sounds, which needs more than a key a letter:
  // they get the Latin keys, and a keyboard on the PC types them.
  const SCRIPT = { el: 'ΑΒΓ', ru: 'АБВ', uk: 'АБВ', bg: 'АБВ', ar: 'أبج', th: 'กขค' };
  const lettersOf = (lang) => LETTERS[lang] || LETTERS[lang.split('-')[0]] || US;

  // The second page: every sign a keyboard can type that isn't on the first, then the language's letters
  // that share a key with a sign there (é in French), which have no capital on it, then the letters and
  // signs players of other languages use, as many as there's room for.
  const ASCII = '@[]{}\\|~<>`^#$&*+=/"\'%()-_:;!?.,';
  const ACCENTS = '€£§°«»¿¡àáâäãåæçèéêëìíîïñòóôöõøœßùúûüýÿšžčřěůðþłśźżńąęćőű–…·©®™';
  const ROOM = [13, 13, 11, 10];
  function second(first, lang) {
    const keys = first.flatMap((r) => r.split(' '));
    const shared = keys.filter((k) => [...k].length > 1).flatMap((k) => [...k]).filter((c) => LETTER.test(c));
    const there = new Set(keys.join('').split('').filter((c) => !shared.includes(c)));
    const want = new Set(ASCII + (OWN[lang] || '') + shared.join('') + ACCENTS);
    const list = [...want].filter((c) => !there.has(c) && c !== ' ');
    const rows = [];
    for (const n of ROOM) rows.push(list.splice(0, n));
    return rows.map((r) => r.join(' '));
  }

  const MARK = /^\p{M}/u;
  const LETTER = /^\p{Lu}|^\p{Ll}/u;
  const capital = (c, lang) => { const u = c === 'ß' ? 'ẞ' : c.toLocaleUpperCase(lang); return [...u].length === 1 ? u : c; };
  function charKey(k, lang) {
    const [c, s] = [...k];
    return { c, s: s || capital(c, lang), two: !!s, letter: !s && LETTER.test(c), w: 1 };
  }
  const act = (name, w, label, pad = '', icon = '') => ({ act: name, w, label, pad, icon });

  // The keys as they're shown now. o: lang, latin (the Latin keys instead of the language's own), signs
  // (the second page), ok (the last key's name).
  function rowsFor(o) {
    const first = o.latin ? US : lettersOf(o.lang);
    const [num, top, home, low] = (o.signs ? second(first, o.lang) : first).map((r) => r.split(' ').filter(Boolean).map((k) => charKey(k, o.lang)));
    const script = SCRIPT[o.lang] ? [act('script', 1.5, o.latin ? SCRIPT[o.lang] : 'ABC')] : [];
    return [
      [...num, act('del', 2, t('Delete'), 'x', 'del')],
      [act('caps', 1.75, t('Caps'), 'ls'), ...top],
      [act('more', 1.75, o.signs ? 'ABC' : 'áñ@', 'view'), ...home, act('done', 2.25, o.ok, 'rt')],
      [act('shift', 2.25, t('Shift'), 'lt', 'shift'), ...low, act('clear', 2, t('Clear'))],
      [act('paste', 2, t('Paste')), ...script, act('space', 7, t('Space'), 'y'), act('left', 1.5, t('Move Left'), 'lb', 'left'), act('right', 1.5, t('Move Right'), 'rb', 'right'), act('close', 2, t('Close'), 'b')],
    ];
  }

  const ICON = {
    del: '<path d="M20 5H9l-7 7 7 7h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/><path d="m17 9-6 6M11 9l6 6"/>',
    shift: '<path d="M12 4 4 12h4.5v7h7v-7H20z"/>',
    left: '<path d="M19 12H5m6-6-6 6 6 6"/>',
    right: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>',
  };
  const svg = (k, s) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

  // What was typed and closed with B, by what it answers: asked again, it's still there.
  const drafts = new Map();
  let O = null; // the keyboard that's open

  // Opens it over `root` and resolves to the text, or to null when it's closed with B. o:
  //   title, ask (the question under it), hint (an example, in the empty field), ok (the last key's name)
  //   start (the text there already), min, max, lines (keeps line breaks), secret (dots, for a key)
  //   about (what the text is about, a game's id: its draft isn't another game's)
  //   stays (B resolves to the text too: a search, or a field it goes back to)
  //   latin (starts on Latin keys), more (HTML under the field)
  //   results(text) for a search: { say, list: [{ name, pic, badge (HTML over the cover), run }] }, shown over the keys
  //   stage(), glyph(button), sfx(name), clip(), closed(): tv.js's own
  function open(o) {
    if (O) shut(null);
    return new Promise((res) => {
      const draft = [o.title, o.about || ''].join('\n');
      const drafted = !o.start && !o.results && !o.stays;
      O = { min: 0, max: 1000, ...o, res, draft, drafted, lang: document.documentElement.lang || 'en', ok: o.ok || t('Send'), latin: !!o.latin, shift: '', signs: false, at: [2, 5], x: null, typed: false, hits: [] };
      const el = O.el = document.createElement('div');
      el.className = `tv-osk${o.results ? ' find' : ''}`;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', o.title);
      el.innerHTML = `<div class="osk-top"><div class="osk-ask"><h2>${esc(o.title)}</h2>${o.ask ? `<p id="osk-ask">${esc(o.ask)}</p>` : ''}</div>
        <label class="osk-field">${o.results ? svg('search', 34) : ''}<textarea rows="1"${o.secret ? ' class="secret"' : ''} maxlength="${O.max}" spellcheck="false" autocomplete="off" autocapitalize="off" inputmode="none" dir="auto" placeholder="${esc(o.hint || '')}" aria-label="${esc(o.title)}"${o.ask ? ' aria-describedby="osk-ask"' : ''}></textarea></label>
        <div class="osk-under" aria-live="polite"></div>${o.more || ''}${o.results ? '<div class="osk-hits"></div>' : ''}</div><div class="osk-keys" dir="ltr"></div>`;
      o.root.append(el);
      o.root.classList.add('has-osk');
      O.field = one('textarea', el);
      O.field.value = o.start || (drafted && drafts.get(draft)) || '';
      wire(el);
      fit();
      drawKeys();
      changed(true);
      O.field.focus({ preventScroll: true });
      O.field.setSelectionRange(O.field.value.length, O.field.value.length);
      o.sfx('open');
    });
  }
  function shut(v) {
    const o = O;
    if (!o) return;
    O = null;
    clearTimeout(o.later);
    clearTimeout(holding);
    const text = o.field.value;
    if (o.drafted && v === null && text.trim()) drafts.set(o.draft, text); else drafts.delete(o.draft);
    o.el.remove();
    o.root.classList.remove('has-osk');
    o.closed();
    o.res(v === null && o.stays ? text : v);
  }
  function done() {
    const text = O.field.value.trim();
    if (text.length < O.min) { O.sfx('back'); toast(tf('A few more words, please: at least {n} letters.', { n: O.min })); return; }
    O.sfx('select');
    // A field's own text goes back as it is: a space at its end can be part of a password.
    shut(O.stays ? O.field.value : text);
  }

  // As big as the page behind it is drawn (tv.js's stage).
  function fit() {
    const st = O && O.stage();
    if (!st) return;
    for (const k of ['width', 'height', 'left', 'top', 'transform', 'zoom']) O.el.style[k] = st.style[k];
    const H = parseFloat(st.style.height) || 1080;
    O.el.style.setProperty('--kh', `${Math.round(Math.max(62, Math.min(84, H * 0.077)))}px`);
    O.el.classList.toggle('low', H < 960);
  }

  // ---------- the keys ----------
  const shown = (c) => (MARK.test(c) ? `\u25cc${c}` : c);
  function face(k) {
    if (k.act) return `${k.pad ? O.glyph(k.pad) : ''}${k.icon ? svg(k.icon, 28) : ''}${['del', 'left', 'right'].includes(k.act) ? '' : `<span>${esc(k.label)}</span>`}`;
    if (!k.two) return `<b>${esc(shown(O.shift ? k.s : k.c))}</b>`;
    const [main, other] = shiftsSigns() ? [k.s, k.c] : [k.c, k.s];
    return `<b>${esc(shown(main))}</b><small>${esc(shown(other))}</small>`;
  }
  // Caps Lock is for letters only, as on a PC keyboard.
  const shiftsSigns = () => O.shift === 'one' || O.shift === 'held';
  const isOn = (k) => (k.act === 'shift' && shiftsSigns()) || (k.act === 'caps' && O.shift === 'caps') || (k.act === 'more' && O.signs);
  function keyHtml(k, y, x) {
    const label = k.act ? ` aria-label="${esc(k.label)}"` : '';
    const pressed = k.act === 'shift' || k.act === 'caps' ? ` aria-pressed="${isOn(k)}"` : '';
    return `<button type="button" tabindex="-1" id="osk-${y}-${x}" class="osk-key${k.act ? ' act a-' + k.act : ''}${k.act && k.label.length > 7 ? ' long' : ''}${isOn(k) ? ' on' : ''}" style="flex:${k.w} 1 0" data-y="${y}" data-x="${x}"${label}${pressed}>${face(k)}</button>`;
  }
  function drawKeys() {
    O.rows = rowsFor(O);
    one('.osk-keys', O.el).innerHTML = O.rows.map((r, y) => `<div class="osk-row">${r.map((k, x) => keyHtml(k, y, x)).join('')}</div>`).join('');
    light();
  }
  const inHits = () => O.at[0] < 0;
  function light() {
    for (const e of all('.f', O.el)) e.classList.remove('f');
    const [y, x] = O.at;
    if (y >= 0) O.at[1] = Math.min(x, O.rows[y].length - 1);
    const el = one(y < 0 ? `#osk-hit-${x}` : `#osk-${y}-${O.at[1]}`, O.el);
    if (!el) return;
    el.classList.add('f');
    // The field keeps the focus: a screen reader hears the lit key through it.
    O.field.setAttribute('aria-activedescendant', el.id);
    if (y < 0) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function moveAlong(step) {
    const [y, x] = O.at;
    const n = inHits() ? O.hits.length : O.rows[y].length;
    const to = x + step;
    // Round the end of a row of keys; the covers found stop at theirs.
    O.at = [y, inHits() ? Math.max(0, Math.min(n - 1, to)) : (to + n) % n];
    O.x = null;
    light();
  }
  // Up and down keep to the column the player came from, however wide the keys on the way are.
  function moveAcross(step) {
    const to = O.at[0] + step;
    if (to < (O.hits.length ? -1 : 0) || to >= O.rows.length) return;
    const lit = one('.f', O.el);
    if (O.x == null && lit) { const r = lit.getBoundingClientRect(); O.x = r.left + r.width / 2; }
    const row = all(to < 0 ? '.osk-hit' : `.osk-key[data-y="${to}"]`, O.el);
    const away = row.map((e) => { const r = e.getBoundingClientRect(); return Math.max(0, r.left - O.x, O.x - r.right); });
    O.at = [to, away.indexOf(Math.min(...away))];
    light();
  }
  function move(dir) {
    const step = dir === 'right' || dir === 'down' ? 1 : -1;
    if (dir === 'left' || dir === 'right') moveAlong(step); else moveAcross(step);
  }

  // ---------- typing ----------
  function put(s) {
    const f = O.field, picked = f.selectionEnd - f.selectionStart;
    const room = O.max - (f.value.length - picked);
    if (MARK.test(s) && !picked) return join(s);
    if (room <= 0) return O.sfx('back');
    f.setRangeText(whole(s, room), f.selectionStart, f.selectionEnd, 'end');
    changed();
  }
  // As much of a text as there's room for, without half a character (an emoji counts as two).
  function whole(s, room) {
    let out = '';
    for (const c of s) { if (out.length + c.length > room) break; out += c; }
    return out;
  }
  // An accent goes on the letter before it: a and ´ make á, one letter, as a PC keyboard types it.
  function join(mark) {
    const f = O.field, at = f.selectionStart;
    const before = [...f.value.slice(0, at)].slice(-2).join('');
    const joined = (before + mark).normalize('NFC');
    if (f.value.length - before.length + joined.length > O.max) return O.sfx('back');
    f.setRangeText(joined, at - before.length, at, 'end');
    changed();
  }
  function del() {
    const f = O.field, a = f.selectionStart, b = f.selectionEnd;
    if (!b) return;
    // The whole character, one written in two halves (an emoji) too.
    const last = a === b ? [...f.value.slice(0, a)].pop().length : 0;
    f.setRangeText('', a - last, b, 'end');
    changed();
  }
  function cursor(arrow) {
    // The arrow's own way on the screen: in Arabic text, left goes on.
    const step = getComputedStyle(O.field).direction === 'rtl' ? -arrow : arrow;
    const f = O.field, a = f.selectionStart, b = f.selectionEnd;
    const next = step < 0 ? [...f.value.slice(0, a)].pop() : [...f.value.slice(a)][0];
    const to = a !== b ? (step < 0 ? a : b) : a + step * (next || '').length;
    f.setSelectionRange(to, to);
  }
  function setShift(v) { if (O.shift !== v) { O.shift = v; drawKeys(); } }
  async function paste() {
    const o = O;
    const text = await o.clip().catch(() => '');
    if (O !== o) return; // closed meanwhile, or asking something else
    if (!text) { toast(t('Nothing to paste.')); return; }
    put(O.lines ? text : text.replace(/\s+/g, ' '));
  }
  function changed(first) {
    const f = O.field;
    if (!O.lines && /[\r\n]/.test(f.value)) {
      const at = f.selectionEnd;
      f.value = f.value.replace(/[\r\n]/g, ' ');
      f.setSelectionRange(at, at);
    }
    f.style.height = 'auto';
    f.style.height = `${f.scrollHeight}px`;
    if (f.selectionEnd === f.value.length) f.scrollTop = f.scrollHeight;
    one('.osk-under', O.el).textContent = lengthNote(f.value);
    if (O.results) find(first);
  }
  function lengthNote(text) {
    const need = O.min - text.trim().length;
    if (need > 0) return tf('{n} more letters', { n: need });
    return O.max - text.length <= 50 && !O.results ? `\u2066${text.length} / ${O.max}\u2069` : ''; // left to right in Arabic too
  }

  // ---------- a search ----------
  function find(now) {
    clearTimeout(O.later);
    if (now) showHits(); else O.later = setTimeout(showHits, 120);
  }
  const hitHtml = (h, i) => `<button type="button" tabindex="-1" class="osk-hit" id="osk-hit-${i}" data-hit="${i}" aria-label="${esc(h.name)}"><span class="osk-cover">${h.pic ? `<img src="${esc(h.pic)}" alt="">` : ''}${h.badge || ''}</span><em>${esc(h.name)}</em></button>`;
  function showHits() {
    const { say, list } = O.results(O.field.value.trim());
    O.hits = list;
    one('.osk-hits', O.el).innerHTML = `<p class="osk-say" aria-live="polite">${esc(say)}</p><div class="osk-strip">${list.map(hitHtml).join('')}</div>`;
    if (inHits()) O.at = list.length ? [-1, Math.min(O.at[1], list.length - 1)] : [1, 5];
    light();
  }
  function openHit(i) {
    const hit = O.hits[i];
    if (!hit) return;
    O.sfx('select');
    shut(O.field.value.trim());
    hit.run();
  }

  const DOES = {
    del,
    done,
    paste,
    space: () => put(' '),
    left: () => cursor(-1),
    right: () => cursor(1),
    clear: () => { O.field.select(); put(''); },
    shift: () => setShift(O.shift === 'one' ? '' : 'one'),
    caps: () => setShift(O.shift === 'caps' ? '' : 'caps'),
    more: () => { O.signs = !O.signs; drawKeys(); },
    script: () => { O.latin = !O.latin; O.signs = false; drawKeys(); },
    close: () => { O.sfx('back'); shut(null); },
  };
  function run(k) {
    if (k.act) {
      DOES[k.act]();
      if (O && k.act !== 'done') O.sfx('move');
      return;
    }
    put(k.letter ? (O.shift ? k.s : k.c) : shiftsSigns() ? k.s : k.c);
    O.used = true;
    if (O.shift === 'one') setShift('');
    O.sfx('move');
  }

  // ---------- the controller ----------
  const BUTTONS = { x: 'del', y: 'space', rt: 'done', lb: 'left', rb: 'right', view: 'more', ls: 'caps', b: 'close' };
  // A press; true when the keyboard is up and took it. It takes every button: one it has no use for would
  // turn the page under it and lose the text.
  function press(b) {
    if (!O) return false;
    byKeys(false);
    O.down = b;
    if (b === 'lt') { O.used = false; O.wasShift = O.shift; setShift('held'); }
    else if (['up', 'down', 'left', 'right'].includes(b)) { move(b); O.sfx('move'); }
    else if (b === 'a') { if (inHits()) openHit(O.at[1]); else run(O.rows[O.at[0]][O.at[1]]); }
    else if (BUTTONS[b]) run({ act: BUTTONS[b] });
    return true;
  }
  // X, LB or RB held down (pads.rs says so again and again): delete and the place in the text carry on.
  // Only one pressed on the keyboard: a button held since before it opened does nothing.
  const REPEATS = ['x', 'lb', 'rb'];
  const held = (b) => { if (O && O.down === b && REPEATS.includes(b)) run({ act: BUTTONS[b] }); };
  // LT let go. Held, it wrote capitals for as long as it was down; tapped, the next letter is one.
  function up(b) {
    if (!O || b !== 'lt' || O.shift !== 'held') return;
    setShift(O.used || O.wasShift ? '' : 'one');
  }

  // ---------- a keyboard on the PC ----------
  // Letters, pasting and the rest go to the field by themselves. Arrows and Enter move over the keys and
  // press them until the player types a letter: from then on they move in the text, and Enter is the last
  // key (Send, Done).
  function byKeys(on) {
    if (O.typed === on) return;
    O.typed = on;
    O.el.classList.toggle('typing', on);
  }
  const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  // True when the keyboard is up: the key is its own, whatever it is.
  function key(e) {
    if (!O) return false;
    e.stopPropagation();
    if (e.isComposing) return true;
    if (document.activeElement !== O.field) O.field.focus({ preventScroll: true });
    const dir = ARROWS[e.key], bare = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
    const covers = dir === 'down' && O.typed && O.hits.length;
    if (e.key === 'Enter' && e.shiftKey && O.lines) return true;
    if (!['Escape', 'Tab', 'Enter'].includes(e.key) && !(dir && bare && (!O.typed || covers))) {
      if (e.key === 'Backspace' || (e.key.length === 1 && !e.ctrlKey && !e.metaKey)) byKeys(true);
      return true;
    }
    e.preventDefault();
    if (e.key === 'Escape') run({ act: 'close' });
    else if (e.key === 'Enter' && !e.repeat) { if (O.typed) done(); else press('a'); }
    else if (covers) { O.at = [-1, 0]; byKeys(false); light(); }
    else if (dir) press(dir);
    return true;
  }

  // ---------- a mouse or a finger ----------
  let holding = 0;
  function wire(el) {
    // Pasted or typed from the PC: Enter sends now, as after a typed letter.
    O.field.addEventListener('input', () => { byKeys(true); changed(); });
    el.addEventListener('pointerdown', (e) => {
      const b = e.button === 0 && e.target.closest('.osk-key');
      if (!b) return;
      O.at = [Number(b.dataset.y), Number(b.dataset.x)];
      O.x = null;
      light();
      const k = keyAt(b);
      if (!onClick(k)) hold(k);
    });
    // A press on a key leaves the focus, and the place in the text, in the field.
    el.addEventListener('mousedown', (e) => { if (!e.target.closest('textarea')) e.preventDefault(); });
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const hit = e.target.closest('.osk-hit');
      if (hit) return openHit(Number(hit.dataset.hit));
      // A click without a press before it (detail 0) is a screen reader's.
      const b = e.target.closest('.osk-key');
      if (b && (e.detail === 0 || onClick(keyAt(b)))) run(keyAt(b));
    });
  }
  const keyAt = (b) => O.rows[Number(b.dataset.y)][Number(b.dataset.x)];
  // Keys type as they're pressed. The two that take the keyboard away wait for the finger to lift, or
  // the page under it would get the rest of the tap.
  const onClick = (k) => k.act === 'done' || k.act === 'close';
  // Held, Delete and the arrows carry on, as they do on the controller.
  function hold(k) {
    clearTimeout(holding);
    run(k);
    if (!['del', 'left', 'right'].includes(k.act)) return;
    const again = () => { if (!O) return; run(k); holding = setTimeout(again, 120); };
    holding = setTimeout(again, 400);
  }
  for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => clearTimeout(holding), true);
  // Another window in front: LT is let go there, and nobody says so here.
  addEventListener('blur', () => { clearTimeout(holding); up('lt'); });

  window.osk = { open, shut: () => shut(null), isOpen: () => !!O, press, held, up, key, fit, rowsFor, REPEATS };
})();
