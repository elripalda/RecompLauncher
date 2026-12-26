// GameBanana's mods for the launcher's Mods tab (store API 1). The launcher runs this page in a
// hidden frame and asks it through rl.store; this only reads GameBanana's lists and mod pages. The
// launcher does the downloading, unpacking and installing itself, from the file addresses given here.
'use strict';

const API = 'https://gamebanana.com/apiv11';
// A page of the Mods tab, as the launcher's built-in store asked for it.
const LIST_PER_PAGE = 30;
// The most mods "All stores" takes from GameBanana for one game. GameBanana gives its list a page at
// a time; over this many, a mixed list (sorted and searched whole) would take too long to read.
const ALL_CAP = 300;
const ALL_PER_PAGE = 50;
// Update checks ask for this many mod pages at once, so a long list doesn't wait on one at a time
// and GameBanana isn't asked for fifty at once.
const UPDATE_BATCH = 4;

const str = (v, k) => (v && typeof v[k] === 'string' ? v[k] : '');
const num = (v, k) => (v && Number.isSafeInteger(v[k]) && v[k] >= 0 ? v[k] : 0);
const yes = (v, k) => !!(v && v[k] === true);

// A failure the launcher tells the player in its own translated words (store API 1). `code` is one of
// "http" (with `status`), "gone", "bad-game", "bad-id" or "too-big"; the message only goes in the log.
function storeError(code, message, more = {}) {
  return Object.assign(new Error(message), { code }, more);
}

// GameBanana's ids are numbers; the launcher passes them as text. `code` says which one was wrong.
function numberId(id, code) {
  const s = String(id);
  if (!/^[0-9]{1,12}$/.test(s)) throw storeError(code, `"${s}" isn't a GameBanana id.`);
  return s;
}

// A picture's address from one of GameBanana's preview images: the first of `keys` it has. Only
// https addresses on GameBanana's own image folder; a file name with a slash could point elsewhere.
function imageUrl(img, keys) {
  const base = str(img, '_sBaseUrl');
  const file = keys.map((k) => str(img, k)).find((f) => f) || '';
  if (!base.startsWith('https://') || !file || file.includes('/')) return '';
  return `${base}/${file}`;
}

function previewImages(v) {
  const images = v && v._aPreviewMedia && v._aPreviewMedia._aImages;
  return Array.isArray(images) ? images : [];
}

// A mod's first screenshot at the size asked (220, 530 or 800), or a smaller one.
function imageOf(v, size) {
  const first = previewImages(v)[0];
  if (!first) return '';
  return imageUrl(first, [`_sFile${size}`, '_sFile530', '_sFile220', '_sFile']);
}

// Mods only, not ones marked for mature content or replaced by newer ones.
function listable(r) {
  return str(r, '_sModelName') === 'Mod' && !yes(r, '_bHasContentRatings') && !yes(r, '_bIsObsolete');
}

function parseList(v) {
  const total = num(v && v._aMetadata, '_nRecordCount');
  const records = v && Array.isArray(v._aRecords) ? v._aRecords : [];
  const mods = [];
  for (const r of records) {
    if (!listable(r) || num(r, '_idRow') === 0) continue;
    mods.push({
      id: String(num(r, '_idRow')),
      name: str(r, '_sName'),
      author: str(r._aSubmitter, '_sName'),
      image: imageOf(r, '530'),
      category: str(r._aRootCategory, '_sName'),
      likes: num(r, '_nLikeCount'),
      views: num(r, '_nViewCount'),
      updated: Math.max(num(r, '_tsDateModified'), num(r, '_tsDateAdded')),
      page: str(r, '_sProfileUrl'),
    });
  }
  return { mods, total };
}

// GameBanana's search wants every byte that isn't a letter or digit written as %XX.
function searchText(q) {
  const cut = Array.from(q).slice(0, 60).join('');
  let out = '';
  for (const b of new TextEncoder().encode(cut)) {
    const c = String.fromCharCode(b);
    out += /[A-Za-z0-9]/.test(c) ? c : '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return out;
}

function indexUrl(game, sort, per, page) {
  return `${API}/Mod/Index?_nPerpage=${per}&_aFilters[Generic_Game]=${game}&_sSort=${sort}&_nPage=${Math.max(1, page)}`;
}

const SORTS = { new: 'Generic_Newest', liked: 'Generic_MostLiked' };

function listUrl(game, sort, page, q) {
  const query = String(q || '').trim();
  if (!query) return indexUrl(game, SORTS[sort] || 'Generic_MostDownloaded', LIST_PER_PAGE, page);
  return `${API}/Util/Search/Results?_sModelName=Mod&_sSearchString=${searchText(query)}&_idGameRow=${game}&_nPage=${Math.max(1, page)}`;
}

async function fetchJson(url) {
  const r = await rl.net.fetch(url);
  if (r.status < 200 || r.status > 299) throw storeError('http', `GameBanana answered ${r.status}`, { status: r.status });
  return JSON.parse(r.body);
}

function pageNumber(page) {
  const n = Number(page);
  return Number.isSafeInteger(n) && n > 0 ? n : 1;
}

// A page of a game's mods: "popular", "new" or "liked", or a search.
async function list({ game, sort, page, q }) {
  const url = listUrl(numberId(game, 'bad-game'), sort, pageNumber(page), q);
  return parseList(await fetchJson(url));
}

// A mod that moved up while the pages were read shows up twice: the first place is kept.
function firstOfEach(mods) {
  const seen = new Set();
  const kept = [];
  for (const m of mods) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    kept.push(m);
  }
  return kept;
}

// A game's whole list, most downloaded first. Over 300 mods it fails with "too-big" (the game keeps
// its store switch without "All stores"); the first page's count says so before anything more is
// asked. A page that fails fails the whole list: "All stores" never shows part of one.
async function all({ game }) {
  const id = numberId(game, 'bad-game');
  const first = parseList(await fetchJson(indexUrl(id, 'Generic_MostDownloaded', ALL_PER_PAGE, 1)));
  if (first.total > ALL_CAP) throw storeError('too-big', `GameBanana has ${first.total} mods for this game`);
  const pages = Math.ceil(first.total / ALL_PER_PAGE);
  let mods = first.mods;
  for (let page = 2; page <= pages; page++) {
    const more = parseList(await fetchJson(indexUrl(id, 'Generic_MostDownloaded', ALL_PER_PAGE, page)));
    mods = mods.concat(more.mods);
  }
  return { mods: firstOfEach(mods) };
}

// Plain text from GameBanana's HTML: line breaks kept, tags gone, the usual entities decoded.
const BREAKS = ['br', 'p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'tr'];
const ENTITIES = [['&nbsp;', ' '], ['&amp;', '&'], ['&lt;', '<'], ['&gt;', '>'], ['&quot;', '"'], ['&#39;', "'"], ['&#039;', "'"]];

function tagName(tag) {
  return tag.replace(/^\/+/, '').trim().split(/\s+/)[0].toLowerCase();
}

function plain(html) {
  let out = '';
  let tag = '';
  let inTag = false;
  for (const c of String(html || '')) {
    if (c === '<') {
      inTag = true;
      tag = '';
      continue;
    }
    if (c === '>' && inTag) {
      inTag = false;
      if (BREAKS.includes(tagName(tag)) && !out.endsWith('\n')) out += '\n';
      continue;
    }
    if (inTag) tag += c;
    else out += c;
  }
  for (const [from, to] of ENTITIES) out = out.split(from).join(to);
  const lines = out.split('\n').map((l) => l.trim());
  const kept = lines.filter((l, i) => !(l === '' && i > 0 && lines[i - 1] === ''));
  return Array.from(kept.join('\n').trim()).slice(0, 4000).join('');
}

// The archives the launcher can open.
function archive(name) {
  const n = name.toLowerCase();
  return n.endsWith('.zip') || n.endsWith('.7z') || n.endsWith('.rar');
}

function whyNot(name, av) {
  if (!archive(name)) return "It isn't a zip, 7z or rar.";
  if (av !== 'clean') return "GameBanana's virus scan hasn't passed it.";
  return '';
}

function parseFile(f) {
  const name = str(f, '_sFile');
  const why = whyNot(name, str(f, '_sAvResult'));
  const id = String(num(f, '_idRow'));
  return {
    id,
    name,
    version: str(f, '_sVersion'),
    size: num(f, '_nFilesize'),
    desc: str(f, '_sDescription'),
    added: num(f, '_tsDateAdded'),
    downloads: num(f, '_nDownloadCount'),
    ok: why === '',
    why,
    url: `https://gamebanana.com/dl/${id}`,
  };
}

function parseDetail(v) {
  const files = (Array.isArray(v._aFiles) ? v._aFiles : []).map(parseFile);
  const images = previewImages(v).slice(0, 8).map((img) => imageUrl(img, ['_sFile800', '_sFile530', '_sFile'])).filter((u) => u);
  return {
    id: String(num(v, '_idRow')),
    name: str(v, '_sName'),
    author: str(v._aSubmitter, '_sName'),
    text: plain(str(v, '_sText')),
    images,
    icon: imageOf(v, '220'),
    page: str(v, '_sProfileUrl'),
    likes: num(v, '_nLikeCount'),
    downloads: num(v, '_nDownloadCount'),
    files,
    deps: [],
  };
}

// Mods marked for mature content, in the bin or held back by GameBanana's moderators aren't shown.
function hidden(v) {
  return yes(v, '_bHasContentRatings') || yes(v, '_bIsTrashed') || yes(v, '_bIsWithheld');
}

async function detail({ id }) {
  const v = await fetchJson(`${API}/Mod/${numberId(id, 'bad-id')}/ProfilePage`);
  if (!v || hidden(v)) throw storeError('gone', `GameBanana doesn't show mod ${id} here`);
  return parseDetail(v);
}

// The update for an installed mod whose file went up at `added`: the newest file added after it
// that installs from here. `file` names it when it's the page's only file, so it replaced the one
// installed. With others there the player picks (file ''): a newer file can be another kind of the
// mod, a full one beside the lite one installed. None for records that don't say when (added 0).
function newer(added, files) {
  if (!added) return null;
  let top = null;
  for (const f of files) {
    if (!f.ok || f.added <= added) continue;
    if (!top || f.added >= top.added) top = f;
  }
  if (!top) return null;
  const file = files.length === 1 ? top.id : '';
  return { version: top.version || top.name, file };
}

// One installed mod's update: the newer file or null. A mod whose page didn't answer is named
// in `failed`, so the launcher keeps what it knew about it and asks again: being offline once
// isn't "no update".
async function updateOf(m) {
  try {
    const d = await detail({ id: m.id });
    return { found: newer(Number(m.added) || 0, d.files) };
  } catch {
    return { failed: true };
  }
}

async function updates({ mods }) {
  const list = Array.isArray(mods) ? mods : [];
  const found = {};
  const failed = [];
  for (let i = 0; i < list.length; i += UPDATE_BATCH) {
    const batch = list.slice(i, i + UPDATE_BATCH);
    const got = await Promise.all(batch.map(updateOf));
    batch.forEach((m, j) => {
      const id = String(m.id);
      if (got[j].failed) failed.push(id);
      else if (got[j].found) found[id] = got[j].found;
    });
  }
  return { found, failed };
}

if (typeof module === 'object' && module.exports) {
  module.exports = { parseList, list, listUrl, searchText, firstOfEach, all, plain, parseFile, parseDetail, hidden, detail, newer, updates };
} else if (window.rl && rl.store) {
  rl.store.serve({ list, all, detail, updates });
}
