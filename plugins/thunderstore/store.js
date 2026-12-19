// Thunderstore's mods for the launcher's Mods tab (store API 1). The launcher runs this page in a
// hidden frame and asks it through rl.store; this only reads a community's package list. The
// launcher does the downloading, unpacking and installing itself, from the addresses given here.
'use strict';

// Thunderstore gives a community's whole list in one answer, so it's read once and paged here. It's
// kept for ten minutes: the launcher drops this frame when no Mods tab has asked for a while.
const KEEP_MS = 10 * 60 * 1000;
const LIST_PER_PAGE = 30;

const str = (v, k) => (v && typeof v[k] === 'string' ? v[k] : '');
const num = (v, k) => (v && Number.isSafeInteger(v[k]) && v[k] >= 0 ? v[k] : 0);
const yes = (v, k) => !!(v && v[k] === true);
const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);

// A failure the launcher tells the player in its own translated words (store API 1). `code` is one of
// "http" (with `status`), "gone", "bad-game", "bad-id" or "too-big"; the message only goes in the log.
function storeError(code, message, more = {}) {
  return Object.assign(new Error(message), { code }, more);
}

// A community's name goes in the address, so only plain names.
function communityOf(game) {
  const s = String(game || '');
  const ok = s.length > 0 && s.length < 80 && /^[A-Za-z0-9\-_ .]+$/.test(s) && !s.includes('..');
  if (!ok) throw storeError('bad-game', `"${s}" isn't a Thunderstore community`);
  return s;
}

// Seconds since 1970 for a date as Thunderstore writes it, or 0.
function secsOf(date) {
  const ms = Date.parse(date);
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
}

// Owner-Name-1.2.3 -> Owner-Name: the mods a package needs, without the version each was made for.
function depName(dep) {
  const at = dep.lastIndexOf('-');
  return at < 0 ? dep : dep.slice(0, at);
}

// One package, at its newest version. Deprecated packages and ones marked for mature content are
// left out.
function parsePkg(p) {
  if (yes(p, 'is_deprecated') || yes(p, 'has_nsfw_content')) return null;
  const versions = Array.isArray(p.versions) ? p.versions : [];
  const v = versions[0];
  if (!v) return null;
  const deps = strings(v.dependencies);
  const categories = strings(p.categories);
  return {
    id: str(p, 'full_name'),
    name: str(p, 'name').replace(/_/g, ' '),
    author: str(p, 'owner'),
    image: str(v, 'icon'),
    desc: str(v, 'description'),
    category: categories.join(', '),
    categories,
    version: str(v, 'version_number'),
    url: str(v, 'download_url'),
    size: num(v, 'file_size'),
    likes: num(p, 'rating_score'),
    downloads: versions.reduce((sum, x) => sum + num(x, 'downloads'), 0),
    updated: secsOf(str(p, 'date_updated')),
    page: str(p, 'package_url'),
    versions: versions.map((x) => str(x, 'version_number')),
    deps: deps.map(depName),
  };
}

// Every package in the list, most downloaded first.
function parse(list) {
  const pkgs = (Array.isArray(list) ? list : []).map(parsePkg).filter((p) => p && p.id);
  return pkgs.sort((a, b) => b.downloads - a.downloads);
}

// A package as a row of the Mods tab: its versions and addresses stay in the package.
function row(p) {
  const { id, name, author, image, desc, category, categories, version, likes, downloads, updated, page } = p;
  return { id, name, author, image, desc, category, categories, version, likes, downloads, updated, page };
}

let kept = null;

async function packages(game) {
  const community = communityOf(game);
  const fresh = kept && kept.community === community && Date.now() - kept.at < KEEP_MS;
  if (fresh) return kept.pkgs;
  const r = await rl.net.fetch(`https://thunderstore.io/c/${encodeURIComponent(community)}/api/v1/package/`);
  if (r.status < 200 || r.status > 299) throw storeError('http', `Thunderstore answered ${r.status}`, { status: r.status });
  const pkgs = parse(JSON.parse(r.body));
  kept = { community, at: Date.now(), pkgs };
  return pkgs;
}

// Whether a package has every word of a search in its name, maker, description or categories.
function matches(p, q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter((w) => w);
  const text = [p.name, p.author, p.desc, ...p.categories].join(' ').toLowerCase();
  return words.every((w) => text.includes(w));
}

const ORDERS = {
  new: (a, b) => b.updated - a.updated,
  liked: (a, b) => b.likes - a.likes,
};

function pageNumber(page) {
  const n = Number(page);
  return Number.isSafeInteger(n) && n > 0 ? n : 1;
}

// A page of the list: "popular" (most downloaded), "new" or "liked", or a search.
function listPage(pkgs, { sort, page, q }) {
  const found = pkgs.filter((p) => matches(p, q));
  const order = ORDERS[sort];
  if (order) found.sort(order);
  const start = (pageNumber(page) - 1) * LIST_PER_PAGE;
  return { mods: found.slice(start, start + LIST_PER_PAGE).map(row), total: found.length };
}

async function list(ask) {
  return listPage(await packages(ask.game), ask);
}

async function all({ game }) {
  return { mods: (await packages(game)).map(row) };
}

// A package's page. Thunderstore installs its newest version only, so that's its one file.
function detailOf(p) {
  const file = { id: p.version, name: `${p.id}-${p.version}.zip`, version: p.version, size: p.size, desc: '', added: p.updated, downloads: 0, ok: true, why: '', url: p.url };
  return { id: p.id, name: p.name, author: p.author, text: p.desc, images: [], icon: p.image, page: p.page, likes: p.likes, downloads: p.downloads, files: [file], deps: p.deps };
}

async function detail({ game, id }) {
  const p = (await packages(game)).find((x) => x.id === id);
  if (!p) throw storeError('gone', `${id} isn't on Thunderstore any more`);
  return detailOf(p);
}

// 1.2.3 as [1, 2, 3]; null when it isn't only numbers.
function numbers(v) {
  const parts = String(v).split('.');
  if (!parts.every((x) => /^[0-9]+$/.test(x))) return null;
  return parts.map(Number);
}

function later(now, was) {
  for (let i = 0; i < Math.min(now.length, was.length); i++) {
    if (now[i] !== was[i]) return now[i] > was[i];
  }
  return now.length > was.length;
}

// The store's newest version when it's newer than the one installed: by the store's own order
// while it still lists the installed one, else by the numbers. Null when neither can tell, so a
// version taken down never makes an older one look like an update.
function newer(installed, p) {
  if (!p.version || p.version === installed) return null;
  const at = p.versions.indexOf(installed);
  if (at >= 0) return at > 0 ? p.version : null;
  const was = numbers(installed);
  const now = numbers(p.version);
  if (!was || !now) return null;
  return later(now, was) ? p.version : null;
}

async function updates({ game, mods }) {
  const pkgs = await packages(game);
  const found = {};
  for (const m of Array.isArray(mods) ? mods : []) {
    const p = pkgs.find((x) => x.id === m.id);
    const version = p ? newer(String(m.version || ''), p) : null;
    if (version) found[m.id] = { version, file: version };
  }
  return { found };
}

if (typeof module === 'object' && module.exports) {
  module.exports = { parse, listPage, detailOf, newer, depName, communityOf, secsOf, list, detail, updates };
} else if (window.rl && rl.store) {
  rl.store.serve({ list, all, detail, updates });
}
