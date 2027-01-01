//! Get Plugins: the plugin list on recomplauncher.com, and installing from it.
//!
//! Ruben signs the list, and each plugin's zip, with RecompStore Signer: the tool and keys the PS5
//! store's catalog is signed with. The launcher has both public keys built in. It installs only a
//! zip whose size and SHA-256 a list signed with one of them names, and whose own signature checks
//! out too, so a break-in on the site can't put a plugin on anyone's PC. A list numbered lower than
//! the one kept is refused (an old list could bring back a pulled version). A list past its expiry
//! date isn't used to install or update anything, though the versions it pulled still turn off;
//! installed plugins keep working. How the site
//! makes the list: docs/backend/58-launcher-plugins.md in the site's repository.

use crate::plugin_program;
use crate::plugins::{self, Expected, Manifest, Why};
use crate::{App, Error, Res};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};

const HEADER: &str = "RecompStore signature v1";

/// RecompStore Signer's public keys, main and backup, the same as the PS5 store's (rs_sig_keys.h).
const KEYS: [&str; 2] = [
    "a7dcee379a0036340485a6ef4add505c7ec3df32983cadfc5600225bd67992a1",
    "f29564a6a3a2ba1036744bfd6e8dbf30d23ca5105914482d95093c3ce836c660",
];

const MAX_LIST: usize = 4 << 20;
const MAX_SIG: usize = 4 << 10;
/// The most a plugin's zip may be: the most a plugin may unpack to.
const MAX_ZIP: u64 = 64 << 20;

pub(crate) const NO_LIST: &str = "The plugin list hasn't come yet. Check your connection and try again.";
pub(crate) const LIST_OLD: &str = "The plugin list is out of date, so nothing installs or updates from it until a new one is out.";
pub(crate) const NOT_LISTED: &str = "That plugin isn't in the plugin list anymore.";
pub(crate) const COULDNT_GET: &str = "Couldn't get that plugin. Try again in a minute.";
pub(crate) const LIST_CHANGED: &str = "The plugin list changed. Look at it again.";

fn list_url() -> String {
    format!("{}/plugins/list.json", crate::net::base())
}

/// Where the list's zips and their signatures are. An address anywhere else in a list is refused.
fn files_url() -> String {
    format!("{}/plugins/files/", crate::net::base())
}

fn built_in_keys() -> Vec<Vec<u8>> {
    KEYS.iter().map(|k| hex::decode(k).unwrap_or_default()).collect()
}

/// One read of the list or install from it at a time: the 30-minute check, coming back online,
/// the start-up read and the player's presses can overlap, and two of them would fetch and install
/// the same plugin together, or write the kept list over each other.
static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Default plugins whose file failed its checks, with the number of the list that named it: not
/// downloaded again until a new list is out or the launcher starts again, so every launcher
/// doesn't fetch the same bad zip every 30 minutes. A download the network stopped isn't kept
/// here: it's tried again on the next check.
static BAD_FILES: std::sync::Mutex<Vec<(String, u64)>> = std::sync::Mutex::new(Vec::new());

fn bad_file(id: &str, seq: u64) -> bool {
    BAD_FILES.lock().unwrap().iter().any(|(i, s)| i == id && *s == seq)
}

fn note_bad_file(id: &str, seq: u64) {
    BAD_FILES.lock().unwrap().push((id.to_string(), seq));
}

// ---------- signatures ----------

/// A RecompStore signature, the text file the signer writes next to what it signs.
struct Sig {
    kind: String,
    size: u64,
    sha256: String,
    signed: String,
    key: String,
    sig: Vec<u8>,
}

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A key's id in a signature: the first 8 bytes of the SHA-256 of the public key, in hex.
fn key_id(public: &[u8]) -> String {
    hex::encode(&Sha256::digest(public)[..8])
}

fn parse_sig(text: &str) -> Option<Sig> {
    let text = text.replace("\r\n", "\n");
    let rest = text.strip_prefix(HEADER)?.strip_prefix('\n')?;
    let mut fields = std::collections::BTreeMap::new();
    for line in rest.lines() {
        let Some((k, v)) = line.split_once(": ") else { continue };
        fields.insert(k.to_string(), v.trim().to_string());
    }
    let get = |k: &str| fields.get(k).cloned().unwrap_or_default();
    let sig = hex::decode(get("sig")).ok()?;
    let size = get("size").parse().ok()?;
    let sha256 = get("sha256").to_ascii_lowercase();
    let key = get("key");
    let signed = get("signed");
    let good = is_hex(&sha256, 64) && is_hex(&key, 16) && sig.len() == 64 && !signed.is_empty();
    good.then(|| Sig { kind: get("kind"), size, sha256, signed, key, sig })
}

/// Checks `bytes` against a signature of `kind` made with one of `keys`. The kind is inside the
/// signed message, so a plugin's signature can't pass for the list's, or the PS5 catalog's for
/// either. The reasons are for the log only.
fn verify_with(keys: &[Vec<u8>], bytes: &[u8], sig_text: &str, kind: &str) -> Result<(), String> {
    let sig = parse_sig(sig_text).ok_or("the signature can't be read")?;
    if sig.kind != kind {
        return Err(format!("the signature is for a {}, not a {kind}", sig.kind));
    }
    let sha = hex::encode(Sha256::digest(bytes));
    if sig.sha256 != sha || sig.size != bytes.len() as u64 {
        return Err("the signature is for other bytes".into());
    }
    let key = keys.iter().find(|k| key_id(k) == sig.key).ok_or("it's signed with a key the launcher doesn't know")?;
    let message = format!("{HEADER}\nkind: {}\nsha256: {}\nsigned: {}\n", sig.kind, sig.sha256, sig.signed);
    let public = ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, key);
    public.verify(message.as_bytes(), &sig.sig).map_err(|_| "the signature doesn't check out".to_string())
}

// ---------- the list ----------

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct List {
    pub format: u32,
    /// Only goes up: a list numbered lower than the one kept is refused.
    pub seq: u64,
    pub issued: String,
    pub expires: String,
    pub plugins: Vec<Listed>,
}

/// One plugin in the list, at its newest version that isn't pulled. With every version pulled it
/// has no version or download, and still names the pulled ones.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Listed {
    pub id: String,
    pub name: String,
    pub by: String,
    pub version: String,
    pub description: String,
    pub min_launcher: String,
    pub permissions: Vec<String>,
    pub sites: Vec<String>,
    pub url: String,
    pub sig_url: String,
    pub sha256: String,
    pub size: u64,
    pub commit: String,
    pub pr: String,
    pub provides: Value,
    pub platforms: Vec<String>,
    /// Every launcher installs it and turns it on, once (plugins/default.json in RecompLauncher).
    pub default: bool,
    pub pulled: Vec<Pulled>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Pulled {
    pub version: String,
    pub reason: String,
}

/// The list as it came, with its signature: checked again each time it's read.
#[derive(Default, Serialize, Deserialize)]
struct Kept {
    list: String,
    sig: String,
}

fn kept_file(dir: &Path) -> PathBuf {
    dir.join("plugin-list.json")
}

fn kept_with(dir: &Path, keys: &[Vec<u8>]) -> Option<List> {
    let k: Kept = serde_json::from_slice(&std::fs::read(kept_file(dir)).ok()?).ok()?;
    verify_with(keys, k.list.as_bytes(), &k.sig, "plugin-list").ok()?;
    serde_json::from_str(&k.list).ok()
}

/// A list just downloaded: kept when its signature checks out, it's a format this launcher reads,
/// and it's numbered at least as high as the one kept. The reasons are for the log only.
fn take_with(dir: &Path, keys: &[Vec<u8>], bytes: &[u8], sig: &str) -> Result<List, String> {
    verify_with(keys, bytes, sig, "plugin-list")?;
    let text = std::str::from_utf8(bytes).map_err(|_| "the list isn't text")?;
    let list: List = serde_json::from_str(text).map_err(|e| format!("the list can't be read: {e}"))?;
    if list.format != 1 {
        return Err(format!("the list is format {}, and this launcher reads format 1", list.format));
    }
    let had = kept_with(dir, keys).map(|k| k.seq).unwrap_or(0);
    if list.seq < had {
        return Err(format!("the list is number {}, older than number {had} kept here", list.seq));
    }
    let kept = serde_json::to_vec(&Kept { list: text.to_string(), sig: sig.to_string() }).map_err(|e| e.to_string())?;
    // Written whole and then put in place, so a list half written never reads as no list (which
    // would let an older one in).
    let new = dir.join("plugin-list.json.new");
    std::fs::write(&new, kept).map_err(|e| e.to_string())?;
    std::fs::rename(&new, kept_file(dir)).map_err(|e| e.to_string())?;
    Ok(list)
}

fn expired(list: &List, now: chrono::DateTime<chrono::Utc>) -> bool {
    let Ok(until) = chrono::DateTime::parse_from_rfc3339(&list.expires) else { return true };
    now >= until
}

fn needs_newer(min_launcher: &str, launcher: &str) -> bool {
    let min = min_launcher.trim();
    !min.is_empty() && crate::version_key(min) > crate::version_key(launcher)
}

fn pulled<'a>(list: &'a List, id: &str, version: &str) -> Option<&'a str> {
    let e = list.plugins.iter().find(|e| e.id == id)?;
    e.pulled.iter().find(|p| p.version == version).map(|p| p.reason.as_str())
}

/// The list kept here, checked, or None when there's none yet.
pub(crate) fn kept(dir: &Path) -> Option<List> {
    kept_with(dir, &built_in_keys())
}

/// Why the list pulled the version of a plugin installed here, for its lasting line on Installed.
pub(crate) fn pulled_reason(list: Option<&List>, id: &str, version: &str) -> Option<String> {
    pulled(list?, id, version).map(str::to_string)
}

// ---------- downloading and installing ----------

/// Why a download didn't come. `Again`: the site didn't answer or the transfer was cut off, so it
/// may come next time. `Bad`: what came isn't what it may be (too big, not text, or from another
/// address), and the same address gives the same again. The reasons are for the log only.
enum NotFetched {
    Again(String),
    Bad(String),
}

impl NotFetched {
    fn why(self) -> String {
        match self {
            NotFetched::Again(why) | NotFetched::Bad(why) => why,
        }
    }
}

async fn fetch(http: &reqwest::Client, url: &str, max: usize, player: bool) -> Result<Vec<u8>, NotFetched> {
    let sent = crate::net::send(http.get(url).timeout(crate::net::MOST), url, player).await;
    let mut r = sent.map_err(|e| NotFetched::Again(e.to_string()))?;
    if !r.status().is_success() {
        return Err(NotFetched::Again(format!("{url} answered {}", r.status().as_u16())));
    }
    // The site serves the list and its files itself: an answer from anywhere else isn't used.
    if reqwest::Url::parse(url).ok().as_ref() != Some(r.url()) {
        return Err(NotFetched::Bad(format!("{url} was sent on to {}", r.url())));
    }
    let mut got = Vec::new();
    while let Some(piece) = r.chunk().await.map_err(|e| NotFetched::Again(e.to_string()))? {
        got.extend_from_slice(&piece);
        if got.len() > max {
            return Err(NotFetched::Bad(format!("{url} is bigger than the {max} bytes it may be")));
        }
    }
    Ok(got)
}

async fn fetch_text(http: &reqwest::Client, url: &str, max: usize, player: bool) -> Result<String, NotFetched> {
    let bytes = fetch(http, url, max, player).await?;
    String::from_utf8(bytes).map_err(|_| NotFetched::Bad(format!("{url} isn't text")))
}

/// Reads the list from recomplauncher.com, and keeps it when it checks out.
async fn refresh(http: &reqwest::Client, dir: &Path, player: bool) -> Result<List, String> {
    let url = list_url();
    let bytes = fetch(http, &url, MAX_LIST, player).await.map_err(NotFetched::why)?;
    let sig = fetch_text(http, &format!("{url}.sig"), MAX_SIG, player).await.map_err(NotFetched::why)?;
    take_with(dir, &built_in_keys(), &bytes, &sig)
}

/// A zip from the list, checked against the list (size and SHA-256) before it's opened, then
/// against its own signature, then installed. A failed check goes in the log; the player hears
/// only that it couldn't be had.
fn install_zip_with(dir: &Path, keys: &[Vec<u8>], e: &Listed, zip: &[u8], sig: &str, why: Why) -> Res<Manifest> {
    let sha = hex::encode(Sha256::digest(zip));
    let checked = if zip.len() as u64 != e.size || sha != e.sha256.to_ascii_lowercase() {
        Err("the download isn't the file the list names".to_string())
    } else {
        verify_with(keys, zip, sig, "plugin")
    };
    if let Err(why) = checked {
        crate::trail::note(format!("plugin {}: {why}", e.id));
        return Err(Error::Msg(COULDNT_GET.into()));
    }
    // A name of its own, so nothing else being installed can write over it.
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let file = dir.join("plugins").join(format!(".{}.{}-{n}.download.zip", e.id, std::process::id()));
    std::fs::create_dir_all(dir.join("plugins"))?;
    std::fs::write(&file, zip)?;
    let want = Expected { id: &e.id, version: &e.version, permissions: &e.permissions, sites: &e.sites, why };
    let got = plugins::install_listed(dir, &file, &want);
    let _ = std::fs::remove_file(&file);
    got
}

/// Why a plugin from the list didn't install. `retry`: it didn't come, or couldn't be put in place
/// here (a full disk, say), and may next time. Otherwise the entry or the file failed a check, and
/// the same file fails again.
struct Missed {
    retry: bool,
    err: Error,
}

fn missed_file(err: Error) -> Missed {
    Missed { retry: false, err }
}

/// A failed install: the launcher's own trouble writing files may pass, and so does a plugin being in
/// use; a check that failed won't.
fn missed_install(err: Error) -> Missed {
    Missed { retry: matches!(err, Error::Io(_)), err }
}

/// Downloads a plugin from the list and installs it. A new one starts on (Get Plugins showed what
/// it can do first); an update keeps its on or off. `why` says which it is (see install_listed).
async fn get(http: &reqwest::Client, dir: &Path, list: &List, e: &Listed, player: bool, why: Why) -> Result<Manifest, Missed> {
    let files = files_url();
    let usable = plugins::good_id(&e.id) && !e.version.is_empty() && is_hex(&e.sha256, 64) && e.size > 0 && e.size <= MAX_ZIP;
    let ours = e.url.starts_with(&files) && e.sig_url.starts_with(&files);
    if !usable || !ours {
        crate::trail::note(format!("plugin {}: the list's entry has no download on {files}", e.id));
        return Err(missed_file(Error::Msg(COULDNT_GET.into())));
    }
    // Up to the most any plugin may be, not the size the list says: a file of the wrong size is
    // then refused by its check as the wrong file, not taken for a dropped connection.
    let fetched = async {
        let zip = fetch(http, &e.url, MAX_ZIP as usize, player).await?;
        let sig = fetch_text(http, &e.sig_url, MAX_SIG, player).await?;
        Ok::<_, NotFetched>((zip, sig))
    };
    let (zip, sig) = match fetched.await {
        Ok(got) => got,
        Err(not) => {
            let retry = matches!(not, NotFetched::Again(_));
            crate::trail::note(format!("plugin {}: {}", e.id, not.why()));
            return Err(Missed { retry, err: Error::Msg(COULDNT_GET.into()) });
        }
    };
    // The list may have run out during the download; a new list can offer it again.
    if expired(list, chrono::Utc::now()) {
        return Err(Missed { retry: true, err: Error::Msg(LIST_OLD.into()) });
    }
    install_zip_with(dir, &built_in_keys(), e, &zip, &sig, why).map_err(missed_install)
}

/// The default plugins to offer now: marked default, never offered here, with a download, made
/// for this system and this launcher. One skipped for being for another system or launcher stays
/// unoffered, so a later launcher or list still offers it.
fn to_offer<'a>(list: &'a List, offered: &[String], os: &str, arch: &str, launcher: &str) -> Vec<&'a Listed> {
    let fits = |e: &&Listed| plugins::runs_on(&e.platforms, os, arch) && !needs_newer(&e.min_launcher, launcher);
    list.plugins.iter().filter(|e| e.default && !offered.contains(&e.id) && !e.version.is_empty()).filter(fits).collect()
}

/// Installed versions the list pulled, turned off once, and one whose update couldn't be saved turned
/// back on. The ids that changed.
fn turn_off_pulled(dir: &Path, list: &List) -> Vec<String> {
    plugins::turn_off_pulled(dir, |id, version| pulled(list, id, version).is_some())
}

/// What a list just read does here: installed versions it pulled turned off, once, and the default
/// plugins to offer now. Pulls count from an expired list too: turning off is the safe way, and
/// the pull was real when the list was signed. Nothing is offered from an expired list.
fn after_read(dir: &Path, list: &List, now: chrono::DateTime<chrono::Utc>) -> (Vec<String>, Vec<Listed>) {
    let off = turn_off_pulled(dir, list);
    if expired(list, now) {
        return (off, vec![]);
    }
    let offered = plugins::offered(dir);
    let fit = to_offer(list, &offered, std::env::consts::OS, std::env::consts::ARCH, env!("CARGO_PKG_VERSION"));
    let offer = fit.into_iter().filter(|e| !bad_file(&e.id, list.seq)).cloned().collect();
    (off, offer)
}

/// Whether the list's version of a plugin is newer than the one installed.
fn is_newer(e: &Listed, have: &Manifest) -> bool {
    !e.version.is_empty() && crate::version_key(&e.version) > crate::version_key(&have.version)
}

/// What an update asks for that the installed version doesn't, permissions and sites: the player is
/// asked again, so it never goes in on its own.
fn asks_more<'a>(e: &'a Listed, have: &Manifest) -> (Vec<&'a String>, Vec<&'a String>) {
    let permissions = e.permissions.iter().filter(|p| !have.permissions.contains(p)).collect();
    let sites = e.sites.iter().filter(|s| !have.sites.contains(s)).collect();
    (permissions, sites)
}

/// Whether an installed plugin may take the list's version without a press (Update Plugins
/// Automatically): a newer one, for this launcher, that asks for nothing more.
fn updates_itself(e: &Listed, have: &Manifest, launcher: &str) -> bool {
    let (permissions, sites) = asks_more(e, have);
    is_newer(e, have) && !needs_newer(&e.min_launcher, launcher) && permissions.is_empty() && sites.is_empty()
}

/// The updates that go in on their own now. None from an expired list, none whose file failed its
/// checks under this list, and none for a plugin in use: that one waits until its page is closed, or
/// for the next read of the list.
fn to_update(dir: &Path, list: &List, now: chrono::DateTime<chrono::Utc>) -> Vec<Listed> {
    if expired(list, now) {
        return vec![];
    }
    let mut out = vec![];
    for e in &list.plugins {
        let Some(have) = installed(dir, &e.id) else { continue };
        let fits = plugins::runs_here(&e.platforms) && updates_itself(e, &have, env!("CARGO_PKG_VERSION"));
        if fits && !bad_file(&e.id, list.seq) && !plugins::in_use(&e.id) {
            out.push(e.clone());
        }
    }
    out
}

/// Update Plugins Automatically: each update that may go in does, as with the Update button, and the
/// window hears of it. Called with BUSY held. Nothing while the switch is off.
async fn update_installed(app: &AppHandle, list: &List) {
    let st = app.state::<App>();
    let switched_on = || st.lib.lock().unwrap().settings.plugins_auto;
    if !switched_on() {
        return;
    }
    let mut changed = false;
    for e in &to_update(&st.dir, list, chrono::Utc::now()) {
        // Turned off during a download: that one goes in, and the rest wait.
        if !switched_on() {
            break;
        }
        let from = installed(&st.dir, &e.id).map(|m| m.version).unwrap_or_default();
        match get(&st.http, &st.dir, list, e, false, Why::AutoUpdate).await {
            Ok(m) => {
                crate::plugin_games::follow_plugin(&st, &m);
                crate::trail::note(format!("plugin {}: updated from {from} to {} on its own", m.id, m.version));
                changed = true;
            }
            Err(missed) if !missed.retry => note_bad_file(&e.id, list.seq),
            // One that didn't come, couldn't be put in place or was in use is tried again next time.
            Err(missed) => crate::trail::note(format!("plugin {}: not updated on its own: {}", e.id, missed.err)),
        }
    }
    if changed {
        let _ = app.emit("plugins-changed", ());
    }
}

/// Update Plugins Automatically with the list kept here, without waiting for the next check.
pub(crate) fn update_now(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let _one = BUSY.lock().await;
        let Some(list) = kept(&app.state::<App>().dir) else { return };
        update_installed(&app, &list).await;
    });
}

/// With the catalog's refresh: the list read again; installed versions it pulled turned off once;
/// default plugins never offered here installed and turned on; and with Update Plugins Automatically
/// on, the updates that may go in on their own. The window hears "plugins-changed", and
/// "plugins-added" with the names of the default plugins added, for its one-time note.
pub(crate) async fn in_background(app: &AppHandle) {
    let _one = BUSY.lock().await;
    let st = app.state::<App>();
    let before = kept(&st.dir).map(|l| l.seq);
    let list = match refresh(&st.http, &st.dir, false).await {
        Ok(list) => list,
        Err(why) => {
            crate::trail::note(format!("plugin list: {why}"));
            let Some(kept) = kept_with(&st.dir, &built_in_keys()) else { return };
            kept
        }
    };
    let (off, offer) = after_read(&st.dir, &list, chrono::Utc::now());
    // Said at once, not after the downloads below: a plugin turned off leaves the window now, and a
    // new list may have an update for its dots.
    let new_list = before != Some(list.seq);
    if !off.is_empty() || new_list {
        let _ = app.emit("plugins-changed", ());
    }
    let mut added = vec![];
    for e in &offer {
        // Already installed: only noted. Files left by an install whose save failed are installed again.
        if plugins::has_entry(&st.dir, &e.id) {
            plugins::mark_offered(&st.dir, &e.id);
            continue;
        }
        match get(&st.http, &st.dir, &list, e, false, Why::Offer).await {
            Ok(m) => added.push(m.name),
            Err(missed) if !missed.retry => note_bad_file(&e.id, list.seq),
            // One that didn't come, or couldn't be put in place, is offered again next time.
            Err(_) => {}
        }
    }
    if !added.is_empty() {
        let _ = app.emit("plugins-changed", ());
        let _ = app.emit("plugins-added", added);
    }
    update_installed(app, &list).await;
}

// ---------- commands ----------

/// The window's plugin pages, each time one opens or closes. An update that waited for a page to
/// close goes in now.
#[tauri::command(async)]
pub fn plugin_pages_open(app: AppHandle, ids: Vec<String>) {
    if plugins::set_open(ids) {
        update_now(&app);
    }
}

/// The installed version of a plugin. Installed means a saved entry: files a failed save left behind
/// don't count, so Install stays there to try again.
fn installed(dir: &Path, id: &str) -> Option<Manifest> {
    plugins::manifest(dir, id).filter(|_| plugins::has_entry(dir, id))
}

/// One row of Get Plugins: the list's entry, and how it stands here.
fn row(dir: &Path, e: &Listed) -> Value {
    let have = installed(dir, &e.id);
    let installed = have.as_ref().map(|m| m.version.clone());
    let update = have.as_ref().is_some_and(|m| is_newer(e, m));
    let (more_permissions, more_sites) = have.as_ref().map(|m| asks_more(e, m)).unwrap_or_default();
    let needs = needs_newer(&e.min_launcher, env!("CARGO_PKG_VERSION"));
    let program = plugin_program::program_in(e.provides.as_array().map_or(&[], Vec::as_slice), &e.permissions, &e.sites).unwrap_or_default();
    json!({"plugin": e, "program": program, "kind": plugins::listed_kind(&e.provides), "ours": plugins::ours(&e.id), "installed": installed, "update": update, "needs_newer": needs, "more": {"permissions": more_permissions, "sites": more_sites}})
}

/// Get Plugins: the list kept, without the plugins that aren't made for this system. `state` is
/// "none" (no list yet), "ok", or "expired" (shown, but nothing installs or updates from it).
fn catalog(dir: &Path, keys: &[Vec<u8>], now: chrono::DateTime<chrono::Utc>) -> Value {
    let Some(list) = kept_with(dir, keys) else { return json!({"state": "none", "plugins": []}) };
    let state = if expired(&list, now) { "expired" } else { "ok" };
    let rows: Vec<Value> = list.plugins.iter().filter(|e| plugins::runs_here(&e.platforms)).map(|e| row(dir, e)).collect();
    json!({"state": state, "plugins": rows})
}

#[tauri::command(async)]
pub fn plugin_catalog(st: State<'_, App>) -> Res<Value> {
    Ok(catalog(&st.dir, &built_in_keys(), chrono::Utc::now()))
}

/// Get Plugins opened, or Check Again: the list read again first, and the versions it pulled
/// turned off, as the background read does; updates that go in on their own follow after the answer.
/// When it can't be read, the one kept is shown (a bad signature never replaces it).
#[tauri::command]
pub async fn plugin_catalog_refresh(app: AppHandle, st: State<'_, App>) -> Res<Value> {
    let _one = BUSY.lock().await;
    let list = match refresh(&st.http, &st.dir, true).await {
        Ok(list) => list,
        Err(why) => {
            crate::trail::note(format!("plugin list: {why}"));
            return Ok(catalog(&st.dir, &built_in_keys(), chrono::Utc::now()));
        }
    };
    let off = turn_off_pulled(&st.dir, &list);
    if !off.is_empty() {
        let _ = app.emit("plugins-changed", ());
    }
    update_now(&app);
    Ok(catalog(&st.dir, &built_in_keys(), chrono::Utc::now()))
}

/// Installs or updates a plugin from the list, on the player's press. The window has already shown
/// what it asks for (and asked again for what an update adds), for `version`: a list read since
/// then may name another version, which the player hasn't seen, so that one isn't installed.
/// `update`: the player pressed Update, so a plugin uninstalled during the download isn't put back.
#[tauri::command]
pub async fn plugin_get(st: State<'_, App>, id: String, version: String, update: Option<bool>) -> Res<Manifest> {
    let why = if update.unwrap_or(false) { Why::Update } else { Why::Install };
    let _one = BUSY.lock().await;
    let list = kept_with(&st.dir, &built_in_keys()).ok_or_else(|| Error::Msg(NO_LIST.into()))?;
    if expired(&list, chrono::Utc::now()) {
        return Err(Error::Msg(LIST_OLD.into()));
    }
    let e = entry_for(&list, &id, &version)?;
    let m = get(&st.http, &st.dir, &list, e, true, why).await.map_err(|missed| missed.err)?;
    crate::plugin_games::follow_plugin(&st, &m);
    Ok(m)
}

/// The list's entry for the plugin the player pressed, when it's still the version they were shown
/// and it's made for this system. One version always asks for the same: the site builds each
/// version once.
fn entry_for<'a>(list: &'a List, id: &str, version: &str) -> Res<&'a Listed> {
    let e = list.plugins.iter().find(|e| e.id == id).ok_or_else(|| Error::Msg(NOT_LISTED.into()))?;
    if e.version != version {
        return Err(Error::Msg(LIST_CHANGED.into()));
    }
    if !plugins::runs_here(&e.platforms) {
        return Err(Error::Msg(plugins::NOT_FOR_HERE.into()));
    }
    Ok(e)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-getplug-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn signer() -> Ed25519KeyPair {
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&ring::rand::SystemRandom::new()).unwrap();
        Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap()
    }

    fn keys_of(k: &Ed25519KeyPair) -> Vec<Vec<u8>> {
        vec![k.public_key().as_ref().to_vec()]
    }

    /// A signature as RecompStore Signer writes it (signer/sig.go).
    fn sign(k: &Ed25519KeyPair, kind: &str, bytes: &[u8]) -> String {
        let sha = hex::encode(Sha256::digest(bytes));
        let signed = "2026-12-20T10:00:00Z";
        let sig = hex::encode(k.sign(format!("{HEADER}\nkind: {kind}\nsha256: {sha}\nsigned: {signed}\n").as_bytes()).as_ref());
        let key = key_id(k.public_key().as_ref());
        format!("{HEADER}\nkind: {kind}\nfile: x\nsize: {}\nsha256: {sha}\nsigned: {signed}\nkey: {key}\nsig: {sig}\n", bytes.len())
    }

    fn list_of(seq: u64, expires: &str, plugins: Value) -> Vec<u8> {
        serde_json::to_vec(&json!({"format": 1, "seq": seq, "issued": "2026-12-20T10:00:00Z", "expires": expires, "plugins": plugins})).unwrap()
    }

    const LATER: &str = "2099-01-01T00:00:00Z";

    #[test]
    fn the_built_in_keys_are_the_signers() {
        let ids: Vec<String> = built_in_keys().iter().map(|k| key_id(k)).collect();
        assert_eq!(ids, vec!["f4c7aaa055452c70", "d999124bca15295d"]);
    }

    #[test]
    fn a_list_signed_with_a_known_key_is_kept() {
        let (d, k) = (tmp("taken"), signer());
        let list = list_of(3, LATER, json!([]));
        take_with(&d, &keys_of(&k), &list, &sign(&k, "plugin-list", &list)).unwrap();
        assert_eq!(kept_with(&d, &keys_of(&k)).unwrap().seq, 3);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn list_signed_as(kind: &str) -> Result<List, String> {
        let (d, k) = (tmp(&format!("kind-{kind}")), signer());
        let list = list_of(3, LATER, json!([]));
        let got = take_with(&d, &keys_of(&k), &list, &sign(&k, kind, &list));
        let _ = std::fs::remove_dir_all(&d);
        got
    }

    #[test]
    fn a_list_with_a_plugin_signature_is_refused() {
        assert!(list_signed_as("plugin").is_err());
    }

    #[test]
    fn a_list_with_a_catalog_signature_is_refused() {
        assert!(list_signed_as("catalog").is_err());
    }

    #[test]
    fn a_list_with_a_test_catalog_signature_is_refused() {
        assert!(list_signed_as("catalog-test").is_err());
    }

    #[test]
    fn a_list_with_a_store_signature_is_refused() {
        assert!(list_signed_as("store").is_err());
    }

    #[test]
    fn a_list_with_a_beta_signature_is_refused() {
        assert!(list_signed_as("beta").is_err());
    }

    #[test]
    fn a_list_signed_with_an_unknown_key_is_refused() {
        let (d, k, other) = (tmp("unknown-key"), signer(), signer());
        let list = list_of(3, LATER, json!([]));
        assert!(take_with(&d, &keys_of(&other), &list, &sign(&k, "plugin-list", &list)).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_list_changed_after_signing_is_refused() {
        let (d, k) = (tmp("changed"), signer());
        let list = list_of(3, LATER, json!([]));
        let sig = sign(&k, "plugin-list", &list);
        let changed = list_of(4, LATER, json!([]));
        assert!(take_with(&d, &keys_of(&k), &changed, &sig).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_list_numbered_lower_than_the_one_kept_is_refused() {
        let (d, k) = (tmp("lower"), signer());
        let newer = list_of(5, LATER, json!([]));
        take_with(&d, &keys_of(&k), &newer, &sign(&k, "plugin-list", &newer)).unwrap();
        let older = list_of(4, LATER, json!([]));
        assert!(take_with(&d, &keys_of(&k), &older, &sign(&k, "plugin-list", &older)).is_err());
        assert_eq!(kept_with(&d, &keys_of(&k)).unwrap().seq, 5);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_list_with_a_bad_signature_leaves_the_one_kept() {
        let (d, k) = (tmp("bad-keeps"), signer());
        let good = list_of(5, LATER, json!([]));
        take_with(&d, &keys_of(&k), &good, &sign(&k, "plugin-list", &good)).unwrap();
        let next = list_of(6, LATER, json!([]));
        assert!(take_with(&d, &keys_of(&k), &next, "RecompStore signature v1\nkind: plugin-list\n").is_err());
        assert_eq!(kept_with(&d, &keys_of(&k)).unwrap().seq, 5);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_list_in_another_format_is_refused() {
        let (d, k) = (tmp("format"), signer());
        let list = serde_json::to_vec(&json!({"format": 2, "seq": 3, "expires": LATER, "plugins": []})).unwrap();
        assert!(take_with(&d, &keys_of(&k), &list, &sign(&k, "plugin-list", &list)).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_kept_list_changed_on_disk_isnt_read() {
        let (d, k) = (tmp("kept-changed"), signer());
        let list = list_of(3, LATER, json!([]));
        take_with(&d, &keys_of(&k), &list, &sign(&k, "plugin-list", &list)).unwrap();
        let text = std::fs::read_to_string(kept_file(&d)).unwrap().replace("\\\"seq\\\":3", "\\\"seq\\\":9");
        std::fs::write(kept_file(&d), text).unwrap();
        assert!(kept_with(&d, &keys_of(&k)).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_list_past_its_expiry_shows_as_expired() {
        let (d, k) = (tmp("expired"), signer());
        let list = list_of(3, "2026-12-01T00:00:00Z", json!([]));
        take_with(&d, &keys_of(&k), &list, &sign(&k, "plugin-list", &list)).unwrap();
        let now = chrono::DateTime::parse_from_rfc3339("2026-12-20T00:00:00Z").unwrap().with_timezone(&chrono::Utc);
        assert_eq!(catalog(&d, &keys_of(&k), now)["state"], "expired");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn get_plugins_leaves_out_plugins_for_other_systems() {
        let (d, k) = (tmp("other-systems"), signer());
        let other = if cfg!(windows) { "linux" } else { "windows" };
        let list = list_of(3, LATER, json!([{"id": "everywhere"}, {"id": "elsewhere", "platforms": [other]}]));
        take_with(&d, &keys_of(&k), &list, &sign(&k, "plugin-list", &list)).unwrap();
        let shown: Vec<Value> = catalog(&d, &keys_of(&k), chrono::Utc::now())["plugins"].as_array().unwrap().iter().map(|r| r["plugin"]["id"].clone()).collect();
        assert_eq!(shown, vec![json!("everywhere")]);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A plugin zip as the site builds it, and its entry in the list.
    fn zip_and_entry(version_inside: &str) -> (Vec<u8>, Listed) {
        let json = json!({"id": "example-tools", "name": "Example Tools", "version": version_inside}).to_string();
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let o = zip::write::SimpleFileOptions::default();
            z.start_file("plugin.json", o).unwrap();
            std::io::Write::write_all(&mut z, json.as_bytes()).unwrap();
            z.finish().unwrap();
        }
        let zip = buf.into_inner();
        let e = Listed { id: "example-tools".into(), name: "Example Tools".into(), version: "1.0.0".into(), sha256: hex::encode(Sha256::digest(&zip)), size: zip.len() as u64, ..Default::default() };
        (zip, e)
    }

    #[test]
    fn files_left_by_a_failed_save_arent_shown_as_installed() {
        let (d, k) = (tmp("row-left-files"), signer());
        let (zip, e) = zip_and_entry("1.0.0");
        // plugins.json as a folder: it can't be written.
        std::fs::create_dir_all(d.join("plugins.json")).unwrap();
        let _ = install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Install);
        assert!(plugins::manifest(&d, "example-tools").is_some());
        assert_eq!(row(&d, &e)["installed"], Value::Null);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_saved_as_installed_is_shown_as_installed() {
        let (d, k) = (tmp("row-installed"), signer());
        let (zip, e) = zip_and_entry("1.0.0");
        install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Install).unwrap();
        assert_eq!(row(&d, &e)["installed"], "1.0.0");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_zip_the_list_names_installs() {
        let (d, k) = (tmp("zip-ok"), signer());
        let (zip, e) = zip_and_entry("1.0.0");
        install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Install).unwrap();
        assert_eq!(plugins::manifest(&d, "example-tools").unwrap().version, "1.0.0");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_zip_other_than_the_one_the_list_names_isnt_opened() {
        let (d, k) = (tmp("zip-other"), signer());
        let (zip, mut e) = zip_and_entry("1.0.0");
        e.sha256 = "0".repeat(64);
        let got = install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Install);
        assert_eq!(got.unwrap_err().to_string(), COULDNT_GET);
        assert!(plugins::manifest(&d, "example-tools").is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    fn zip_signed_as(kind: &str) -> Res<Manifest> {
        let (d, k) = (tmp(&format!("zip-kind-{kind}")), signer());
        let (zip, e) = zip_and_entry("1.0.0");
        let got = install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, kind, &zip), Why::Install);
        let _ = std::fs::remove_dir_all(&d);
        got
    }

    #[test]
    fn a_zip_with_the_lists_signature_is_refused() {
        assert!(zip_signed_as("plugin-list").is_err());
    }

    #[test]
    fn a_zip_with_a_beta_signature_is_refused() {
        assert!(zip_signed_as("beta").is_err());
    }

    #[test]
    fn a_zip_with_a_catalog_signature_is_refused() {
        assert!(zip_signed_as("catalog").is_err());
    }

    #[test]
    fn a_zip_with_a_test_catalog_signature_is_refused() {
        assert!(zip_signed_as("catalog-test").is_err());
    }

    #[test]
    fn a_zip_with_a_store_signature_is_refused() {
        assert!(zip_signed_as("store").is_err());
    }

    #[test]
    fn a_zip_holding_another_version_than_the_list_says_is_refused() {
        let (d, k) = (tmp("zip-version"), signer());
        let (zip, e) = zip_and_entry("1.0.1");
        let got = install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Install);
        assert_eq!(got.unwrap_err().to_string(), plugins::LIST_MISMATCH);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn default_list(more: Value) -> List {
        let mut e = json!({"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "default": true});
        e.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        serde_json::from_value(json!({"format": 1, "seq": 1, "plugins": [e]})).unwrap()
    }

    fn offer_ids(list: &List, offered: &[String], os: &str) -> Vec<String> {
        to_offer(list, offered, os, "x86_64", "0.95.0-beta.3").iter().map(|e| e.id.clone()).collect()
    }

    #[test]
    fn a_default_plugin_never_offered_is_offered() {
        assert_eq!(offer_ids(&default_list(json!({})), &[], "linux"), vec!["example-tools"]);
    }

    #[test]
    fn a_default_plugin_offered_before_isnt_offered_again() {
        // Turned off or removed since, it stays so.
        assert!(offer_ids(&default_list(json!({})), &["example-tools".into()], "linux").is_empty());
    }

    #[test]
    fn a_default_plugin_for_another_system_waits_for_one_it_runs_on() {
        let list = default_list(json!({"platforms": ["windows"]}));
        assert!(offer_ids(&list, &[], "linux").is_empty());
        assert_eq!(offer_ids(&list, &[], "windows"), vec!["example-tools"]);
    }

    #[test]
    fn a_default_plugin_for_a_newer_launcher_isnt_offered() {
        assert!(offer_ids(&default_list(json!({"min_launcher": "0.96.0"})), &[], "linux").is_empty());
    }

    #[test]
    fn a_default_plugin_with_every_version_pulled_isnt_offered() {
        assert!(offer_ids(&default_list(json!({"version": ""})), &[], "linux").is_empty());
    }

    #[test]
    fn a_plugin_not_marked_default_isnt_offered() {
        assert!(offer_ids(&default_list(json!({"default": false})), &[], "linux").is_empty());
    }

    fn after_read_ids(d: &Path, list: &List) -> (Vec<String>, Vec<String>) {
        let (off, offer) = after_read(d, list, chrono::Utc::now());
        (off, offer.iter().map(|e| e.id.clone()).collect())
    }

    #[test]
    fn an_expired_list_still_turns_off_a_version_it_pulled() {
        let (d, k) = (tmp("expired-pulls"), signer());
        let (zip, e) = zip_and_entry("1.0.0");
        install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Install).unwrap();
        let list: List = serde_json::from_value(json!({"format": 1, "seq": 2, "expires": "2026-01-01T00:00:00Z", "plugins": [{"id": "example-tools", "pulled": [{"version": "1.0.0", "reason": "It deletes saves."}]}]})).unwrap();
        assert_eq!(after_read_ids(&d, &list).0, vec!["example-tools"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Example Tools 1.0.0 installed, and the versions that go in on their own when the list has it as `listed`.
    fn updates_with(name: &str, listed: Value, expires: &str) -> Vec<String> {
        let (d, k) = (tmp(name), signer());
        let (zip, e) = zip_and_entry("1.0.0");
        install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Install).unwrap();
        let mut entry = json!({"id": "example-tools", "version": "1.1.0"});
        entry.as_object_mut().unwrap().extend(listed.as_object().unwrap().clone());
        let list: List = serde_json::from_value(json!({"format": 1, "seq": 2, "expires": expires, "plugins": [entry, {"id": "not-installed", "version": "1.0.0"}]})).unwrap();
        let got = to_update(&d, &list, chrono::Utc::now()).into_iter().map(|e| format!("{} {}", e.id, e.version)).collect();
        let _ = std::fs::remove_dir_all(&d);
        got
    }

    #[test]
    fn a_newer_version_goes_in_on_its_own_and_a_plugin_not_installed_doesnt() {
        assert_eq!(updates_with("auto-newer", json!({}), LATER), vec!["example-tools 1.1.0"]);
    }

    #[test]
    fn the_installed_version_isnt_installed_again() {
        assert!(updates_with("auto-same", json!({"version": "1.0.0"}), LATER).is_empty());
    }

    #[test]
    fn a_plugin_with_every_version_pulled_gets_no_update() {
        assert!(updates_with("auto-pulled", json!({"version": ""}), LATER).is_empty());
    }

    #[test]
    fn an_update_with_a_new_permission_waits_for_the_player() {
        assert!(updates_with("auto-permission", json!({"permissions": ["notify"]}), LATER).is_empty());
    }

    #[test]
    fn an_update_with_a_new_site_waits_for_the_player() {
        assert!(updates_with("auto-site", json!({"sites": ["example.com"]}), LATER).is_empty());
    }

    #[test]
    fn an_update_for_a_newer_launcher_waits() {
        assert!(updates_with("auto-launcher", json!({"min_launcher": "99.0.0"}), LATER).is_empty());
    }

    #[test]
    fn an_update_for_another_system_doesnt_go_in() {
        let other = if cfg!(windows) { "linux" } else { "windows" };
        assert!(updates_with("auto-system", json!({"platforms": [other]}), LATER).is_empty());
    }

    #[test]
    fn nothing_updates_on_its_own_from_an_expired_list() {
        assert!(updates_with("auto-expired", json!({}), "2026-01-01T00:00:00Z").is_empty());
    }

    #[test]
    fn a_plugin_in_use_isnt_updated_on_its_own() {
        // An id of its own: what's in use is kept for the whole launcher, not for one folder.
        let d = tmp("auto-in-use");
        std::fs::create_dir_all(d.join("plugins/working-tools")).unwrap();
        std::fs::write(d.join("plugins/working-tools/plugin.json"), r#"{"id": "working-tools", "name": "Working Tools", "version": "1.0.0"}"#).unwrap();
        std::fs::write(d.join("plugins.json"), r#"{"plugins": {"working-tools": {"enabled": true}}}"#).unwrap();
        let e = Listed { id: "working-tools".into(), version: "1.1.0".into(), ..Default::default() };
        let list = List { seq: 2, expires: LATER.into(), plugins: vec![e], ..Default::default() };
        let using = plugins::Downloading::for_plugin("working-tools");
        assert!(to_update(&d, &list, chrono::Utc::now()).is_empty());
        drop(using);
        assert_eq!(to_update(&d, &list, chrono::Utc::now()).len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_update_whose_file_failed_its_checks_waits_for_a_new_list() {
        let (d, k) = (tmp("auto-bad"), signer());
        let (zip, mut e) = zip_and_entry("1.0.0");
        install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Install).unwrap();
        e.version = "1.1.0".into();
        let mut list = List { seq: 9001, expires: LATER.into(), plugins: vec![e], ..Default::default() };
        note_bad_file("example-tools", 9001);
        assert!(to_update(&d, &list, chrono::Utc::now()).is_empty());
        list.seq = 9002;
        assert_eq!(to_update(&d, &list, chrono::Utc::now()).len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_expired_list_offers_no_default_plugin() {
        let d = tmp("expired-offers");
        let mut list = default_list(json!({}));
        list.expires = "2026-01-01T00:00:00Z".into();
        assert!(after_read_ids(&d, &list).1.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_default_plugin_whose_file_failed_isnt_offered_again_from_the_same_list() {
        let d = tmp("bad-file-same");
        let mut list = default_list(json!({"id": "bad-file-same"}));
        list.expires = LATER.into();
        note_bad_file("bad-file-same", list.seq);
        assert!(after_read_ids(&d, &list).1.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_default_plugin_whose_file_failed_is_offered_again_from_a_new_list() {
        let d = tmp("bad-file-new");
        let mut list = default_list(json!({"id": "bad-file-new"}));
        list.expires = LATER.into();
        note_bad_file("bad-file-new", list.seq);
        list.seq += 1;
        assert_eq!(after_read_ids(&d, &list).1, vec!["bad-file-new"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_entry_with_no_download_is_a_bad_file_not_the_network() {
        let d = tmp("no-download");
        let e = Listed { id: "example-tools".into(), version: "1.0.0".into(), ..Default::default() };
        let list = List::default();
        let got = tokio::runtime::Runtime::new().unwrap().block_on(get(&reqwest::Client::new(), &d, &list, &e, false, Why::Install));
        assert!(!got.err().unwrap().retry);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_that_cant_be_put_in_place_here_is_tried_again() {
        // The plugins folder is a file: the zip can't be written, which is this PC's trouble, not
        // the file's.
        let (d, k) = (tmp("local-trouble"), signer());
        std::fs::write(d.join("plugins"), b"").unwrap();
        let (zip, e) = zip_and_entry("1.0.0");
        let got = install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Offer);
        assert!(missed_install(got.unwrap_err()).retry);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_zip_that_fails_its_check_isnt_tried_again() {
        let (d, k) = (tmp("check-fails"), signer());
        let (zip, mut e) = zip_and_entry("1.0.0");
        e.sha256 = "0".repeat(64);
        let got = install_zip_with(&d, &keys_of(&k), &e, &zip, &sign(&k, "plugin", &zip), Why::Offer);
        assert!(!missed_install(got.unwrap_err()).retry);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn one_listed(version: &str) -> List {
        serde_json::from_value(json!({"format": 1, "seq": 1, "plugins": [{"id": "example-tools", "version": version}]})).unwrap()
    }

    #[test]
    fn get_plugins_installs_the_version_the_window_showed() {
        assert_eq!(entry_for(&one_listed("1.0.0"), "example-tools", "1.0.0").unwrap().version, "1.0.0");
    }

    #[test]
    fn get_plugins_doesnt_install_a_version_the_window_didnt_show() {
        // A list read between showing 1.0.0 and the press names 1.1.0.
        let list = one_listed("1.1.0");
        let got = entry_for(&list, "example-tools", "1.0.0");
        assert_eq!(got.unwrap_err().to_string(), LIST_CHANGED);
    }
}
