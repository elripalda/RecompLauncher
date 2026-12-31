// The launcher in the player's language. Home info boxes show the original text
// when recomplauncher.com doesn't provide a translation for that language.
// Every English text in the window goes through t(), tf() or tn(); i18n/<code>.json holds a
// language's {"English": "translation"}. tools/launcher-i18n.py lists what's left to translate.
(() => {
  'use strict';
  const LANGS = [['en', 'English (US)'], ['en-GB', 'English (UK)'], ['es', 'Español (España)'], ['es-419', 'Español (Latinoamérica)'],
    ['fr', 'Français (France)'], ['fr-CA', 'Français (Canada)'], ['pt', 'Português (Portugal)'], ['pt-BR', 'Português (Brasil)'],
    ['it', 'Italiano'], ['de', 'Deutsch'], ['nl', 'Nederlands'], ['pl', 'Polski'], ['tr', 'Türkçe'], ['el', 'Ελληνικά'], ['bg', 'Български'], ['ru', 'Русский'], ['uk', 'Українська'],
    ['vi', 'Tiếng Việt'], ['id', 'Bahasa Indonesia'], ['th', 'ไทย'], ['ar', 'العربية'], ['ja', '日本語'], ['zh-Hans', '简体中文'], ['zh-Hant', '繁體中文'], ['ko', '한국어']];
  const CODES = LANGS.map((l) => l[0]);
  // A regional language shows its base language's text where it has none of its own.
  const BASE = { 'en-GB': 'en', 'es-419': 'es', 'fr-CA': 'fr', 'pt-BR': 'pt' };
  let lang = 'en';
  let dict = {};
  const has = (s) => Object.prototype.hasOwnProperty.call(dict, s) && dict[s];
  // The core's messages with a name, a number or a size in them. They come here filled in ("Choose
  // Disc 2 before continuing."), so refill() finds the text again by the words around the {…}, and
  // fills in its translation. The first that fits counts. tools/launcher-i18n.py checks that the
  // core still says each of them; one that isn't here shows in English. {why} is another message,
  // with a translation of its own; the ones that only ever come as a {why} are at the end.
  const FILLED_IN = [
    'Choose {name} before continuing.',
    'This is Disc {disc}. This box needs Disc {box}.',
    'The download of {file} stopped. Try again.',
    'The download of {file} stopped. Press Install again; it carries on from where it got to.',
    'The download of {file} didn\'t start. Try again.',
    '{site} took too long to answer. Try again in a minute.',
    'Couldn\'t reach {site}. Check your connection, or try again in a minute.',
    'Couldn\'t reach the proxy {proxy}. Check it in Settings → Networking, or turn the proxy off.',
    'Couldn\'t open a secure connection to {site}. Something on your network or PC may be blocking it: a router\'s security filter, an antivirus or a VPN.',
    'Can\'t reach {site} right now. Using what\'s saved on this PC.',
    'This recomp has no {system} version yet.',
    'The latest release ({version}) has no {system} version.',
    'The drive your library is on ({drive}) isn\'t connected. Connect it, or pick another library folder in Settings → Games and folders.',
    'There isn\'t enough space on that drive ({free} free).',
    'Windows ran out of memory to start {program}. Close other games and apps, and check that the page file is on (Advanced system settings → Performance → Virtual memory), then press Play again.',
    'Windows didn\'t let {program} start. Your antivirus may be blocking it: allow the game\'s folder in it (or restore the file if it was quarantined), then press Play again.',
    'That\'s a compressed file (.{ext}). Unpack it first with 7-Zip or Windows, then pick the game file inside it.',
    'That folder doesn\'t have {file}. Pick the folder {name} is in.',
    'That folder doesn\'t have {file}.',
    'That folder is a different game (its ID is {id}).',
    'That\'s a different game\'s disc image (its ID is {id}).',
    'The update couldn\'t move {file}: it\'s in use, or the launcher isn\'t allowed to change it. Close the game if it\'s running and check that your antivirus isn\'t holding its folder, then try again.',
    'The update couldn\'t move {file}: the drive is full.',
    '{site} isn\'t answering right now. Try again in a minute; the download carries on from where it got to.',
    '{file} didn\'t download right (its checksum doesn\'t match GitHub\'s). Try again.',
    '{file} isn\'t the file {plugin} expected, so nothing was installed.',
    'The recomplauncher.json from {plugin} can\'t be used, so nothing was downloaded: {why}',
    '{site} doesn\'t have {file} anymore (error {code}).',
    '{site} is getting too many downloads right now (error {code}). Try again in a few minutes.',
    '{site} had a problem sending {file} (error {code}). That\'s on their side; try again in a bit.',
    '{why} Its developer took that file down or renamed it. Try again in a few minutes, or pick another version on the game\'s page.',
    'Couldn\'t unpack it: {why}',
    'That\'s a compressed .{ext} image, and this recomp reads plain .iso files.',
    'There\'s already a {file} beside it. Pick that one instead.',
    'The plain copy needs about {size} free on that drive, and it has {free}.',
    'The disc\'s track files (.bin) aren\'t beside that .{ext}. Keep them in the same folder, with the names it lists.',
    'It\'s unpacked in {folder}, but the game isn\'t in it. Pick the game\'s file or folder from there.',
    'Couldn\'t read the disc image: {why}',
    'Unpacking it needs {size} free on that drive ({free} free).',
    'Couldn\'t unpack the disc: {why}',
    'The disc unpacked, but it doesn\'t have {file}. It may be a different game.',
    'Couldn\'t put your copy of the game where it reads it: {why}',
    'Not enough space to copy {file} ({size}) into the game\'s folder: {free} is free on that drive. Free some space, or keep your game files on the same drive as your library so they don\'t need copying.',
    '{program} is missing. Reinstall the game, or pick its program in the game\'s settings.',
    '{name} is already open. Close it (or wait for it to finish closing), then press Play.',
    'Couldn\'t find {file}. Connect the drive it\'s on, or pick the file again.',
    '{name} can\'t open this kind of file: {file}',
    '{program} isn\'t built for this PC\'s processor (Exec format error). Pick the build for your system on the game\'s page, or choose another program in Troubleshoot.',
    '{name} is still open. Close it, then uninstall it.',
    'There\'s already a {file} in this folder.',
    '{file} is already in the game\'s mods folder, from another mod. Take that one out first.',
    'There isn\'t enough space on that drive to extract it ({free} free).',
    '{why} Nothing was changed: the game is as it was before the update.',
    '{why} The update was undone: the game is as it was before it.',
    'An earlier update of this game didn\'t finish, and its files couldn\'t be put back yet ({folder}). Restart the launcher, then try again.',
    'Some of the old files couldn\'t be put back yet ({files}). The launcher puts them back the next time it starts; don\'t play the game until then.',
    'The website didn\'t answer properly ({code}). Try again in a moment.',
    'Your save for {name} is backed up on this PC. It goes to the cloud next time: {why}',
    '{file} is too big to back up (over {size}). It\'s only on this PC, and cloud saves for this game are paused until it\'s smaller.',
    '{file} is too big to back up (over {size}). It\'s only on this phone, and cloud saves for this game are paused until it\'s smaller.',
    '{file} is too big to back up (over {size}). It\'s only on this PC.',
    '{file} is too big to back up (over {size}). It\'s only on this phone.',
    'That isn\'t an Xbox disc image.',
    'That isn\'t a disc image the launcher can unpack.',
    'The launcher can\'t unpack that kind of disc image.',
  ];
  // The ones with a {why} are tried first. A message that begins with a {…} fits those too, with all
  // before its own words as that name: "Your save for My Game … next time: site.com took too long to answer."
  const hasWhy = (en) => en.includes('{why}');
  const inOrder = [...FILLED_IN.filter(hasWhy), ...FILLED_IN.filter((en) => !hasWhy(en))];
  const filledIn = inOrder.map((en) => [en, new RegExp(`^${en.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, '(?<$1>.+?)')}$`)]);
  function refill(s) {
    for (const [en, filled] of filledIn) {
      const found = has(en) && filled.exec(s);
      if (found) return tf(en, { ...found.groups, why: t(found.groups.why) });
    }
    return s;
  }
  // A launcher text with what a program printed under it, on lines of its own: the text is
  // translated, and the program's words stay as it printed them. The launcher's reason can be under
  // it too, so what follows is looked up the same way.
  const firstLine = (s) => { const nl = s.indexOf('\n'); return nl > 0 && has(s.slice(0, nl)) ? `${dict[s.slice(0, nl)]}\n${t(s.slice(nl + 1))}` : s; };
  const t = (s) => (s == null ? '' : has(s) ? dict[s] : typeof s === 'string' ? refill(firstLine(s)) : s);
  // English in a table that t() is given later.
  const N_ = (s) => s;
  const locale = () => (lang === 'ar' ? 'ar-u-nu-latn' : lang);
  // The clock in Settings. Left on auto it follows the language, so English (US) shows 3:30 PM even
  // to a player in Europe who wants 15:30; '12' or '24' sets it either way.
  const HOUR_CYCLE = { 12: 'h12', 24: 'h23' };
  let clock = '';
  const setClock = (c) => { clock = HOUR_CYCLE[c] ? String(c) : ''; };
  // The options for a time, with the player's clock added: toLocaleTimeString(curLocale(), timeOpts({...})).
  // h23 rather than hour12: false, which some engines show as 24:05 after midnight.
  const timeOpts = (o) => (clock ? Object.assign({}, o, { hourCycle: HOUR_CYCLE[clock] }) : Object.assign({}, o));
  const fmtNum = (n, digits) => {
    try { return new Intl.NumberFormat(locale(), digits == null ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n); }
    catch (e) { return digits == null ? String(n) : Number(n).toFixed(digits); }
  };
  // A count's form: Polish, Russian and Ukrainian "one|few|many" (21 takes "one"), Arabic "two|few|many|other".
  function pickForm(text, n) {
    if (text.indexOf('|') < 0 || n == null) return text;
    const f = text.split('|'), a = Math.abs(Number(n)) || 0, d = a % 10, h = a % 100, base = BASE[lang] || lang;
    let i = 0;
    if (base === 'ru' || base === 'uk') i = d === 1 && h !== 11 ? 0 : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 1 : 2;
    else if (base === 'pl') i = a === 1 ? 0 : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 1 : 2;
    else if (base === 'ar' && f.length === 4) i = a === 2 ? 0 : h >= 3 && h <= 10 ? 1 : h >= 11 && h <= 99 ? 2 : 3;
    return f[Math.min(i, f.length - 1)];
  }
  // tf('Updated {date}', {date: x}): translated, then each {name} filled (numbers in the language's
  // way). Values go in as they are: in HTML, escape them first.
  const tf = (text, v) => pickForm(t(text), v && v.n).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? (typeof v[k] === 'number' ? fmtNum(v[k]) : String(v[k])) : m));
  // tn(3, '1 game', '{n} games')
  const tn = (n, one, many) => tf(n === 1 ? one : many, { n });

  function matchLang(tag) {
    const parts = String(tag || '').toLowerCase().split(/[-_]/);
    const base = parts[0];
    const region = parts.slice(1).find((x) => x.length === 2 || /^\d{3}$/.test(x)) || '';
    const script = parts.slice(1).find((x) => x.length === 4) || '';
    if (base === 'en') return ['gb', 'ie', 'au', 'nz'].includes(region) ? 'en-GB' : 'en';
    if (base === 'es') return !region || region === 'es' ? 'es' : 'es-419';
    if (base === 'fr') return region === 'ca' ? 'fr-CA' : 'fr';
    if (base === 'pt') return region === 'br' ? 'pt-BR' : 'pt';
    if (base === 'zh') return script === 'hant' || ['tw', 'hk', 'mo'].includes(region) ? 'zh-Hant' : 'zh-Hans';
    return CODES.includes(base) ? base : '';
  }
  // The computer's language, when it's one of ours; else English.
  function systemLang() {
    const list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en'];
    for (const tag of list) { const m = matchLang(tag); if (m) return m; }
    return 'en';
  }
  // A language's text (its base language's first); English when a file can't be read.
  async function loadLang(code) {
    if (!CODES.includes(code)) code = 'en';
    const files = code === 'en' ? [] : BASE[code] && BASE[code] !== 'en' ? [BASE[code], code] : [code];
    const core = (c) => (window.__TAURI__ ? window.__TAURI__.core.invoke('ui_data', { name: c }) : Promise.reject());
    const get = (c) => fetch(`i18n/${c}.json`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).catch(() => core(c)).catch(() => ({}));
    const ds = await Promise.all(files.map(get));
    dict = Object.assign({}, ...ds.map((d) => (d && typeof d === 'object' ? d : {})));
    lang = code;
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    return code;
  }
  // The static parts of a page: elements marked data-t get their own text, title, aria-label and
  // placeholder translated. The English is kept, so a second language can be put on later.
  const orig = new WeakMap();
  function tDom(root) {
    for (const el of (root || document).querySelectorAll('[data-t]')) {
      let o = orig.get(el);
      if (!o) {
        o = { nodes: [...el.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue.trim()).map((n) => [n, n.nodeValue.trim()]), attrs: {} };
        for (const a of ['title', 'aria-label', 'placeholder']) if (el.hasAttribute(a)) o.attrs[a] = el.getAttribute(a);
        orig.set(el, o);
      }
      for (const [n, en] of o.nodes) n.nodeValue = n.nodeValue.replace(n.nodeValue.trim(), t(en));
      for (const a in o.attrs) el.setAttribute(a, t(o.attrs[a]));
    }
  }
  Object.assign(window, { tDom, t, tf, tn, N_, fmtNum, LANGS, matchLang, systemLang, loadLang, curLang: () => lang, curLocale: locale, setClock, timeOpts, isRtl: () => lang === 'ar' });
})();
