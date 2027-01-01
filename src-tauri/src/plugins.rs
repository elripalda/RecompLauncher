//! Plugins: add-ons for the launcher, installed from a .rlplugin file (a zip with a plugin.json).
//!
//! A plugin's page runs walled off: in a sandboxed frame with its own (empty) origin, served from
//! rlplug:// with a policy that lets it load only its own files and connect nowhere. It can't call
//! the launcher's commands (those need a key only the launcher's own page has). Everything it does
//! goes through the launcher's page as a request, which checks the plugin's permissions and asks
//! the player before anything is downloaded or installed, and the first time it reaches each site.

use crate::library::{now, Installed};
use crate::plugin_program::{self, Program};
use crate::{App, Error, Res};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

/// What a plugin may ask for. Keeping its own data is always allowed.
pub const PERMISSIONS: &[&str] = &["library.read", "library.add", "network", "install", "notify"];
const MAX_UNPACKED: u64 = 64 << 20;
const MAX_FILES: usize = 4000;
const MAX_STORE: usize = 1 << 20;
const MAX_FETCH: usize = 32 << 20;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Page {
    #[serde(default)]
    pub title: String,
    #[serde(default = "index")]
    pub entry: String,
    /// An icon for the sidebar (an .svg or .png in the plugin).
    #[serde(default)]
    pub icon: String,
}
fn index() -> String {
    "index.html".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MenuItem {
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub homepage: String,
    #[serde(default)]
    pub page: Option<Page>,
    /// Items in a game's right-click menu. Picking one opens the plugin's page with it.
    #[serde(default)]
    pub menu: Vec<MenuItem>,
    #[serde(default)]
    pub permissions: Vec<String>,
    /// The sites it connects to (with "network" or "install"): host names, `*.example.com` for
    /// all of a site's subdomains.
    #[serde(default)]
    pub sites: Vec<String>,
    #[serde(default)]
    pub min_launcher: String,
    /// A tab on each game's page, showing this page for that game (with "library.read").
    #[serde(default)]
    pub game_tab: Option<Page>,
    /// It has settings: Settings → Plugins shows a Settings button that opens its page with a
    /// `settings` event.
    #[serde(default)]
    pub settings: bool,
    /// The systems it runs on ("windows", "linux-x86_64", "macos-aarch64"). None: everywhere.
    #[serde(default)]
    pub platforms: Vec<String>,
    /// What it adds to the launcher, as written. Read as loose values so a kind made for a newer
    /// launcher, with fields of its own, doesn't stop this one reading the rest.
    #[serde(default, skip_serializing)]
    pub provides: Vec<Value>,
    /// The mod stores it adds (store API 1), from `provides`, filled in by check().
    #[serde(default, skip_deserializing)]
    pub stores: Vec<ModStore>,
    /// The program it brings for this system, from `provides`, filled in by check().
    #[serde(default, skip_deserializing)]
    pub program: Option<Program>,
}

/// A mod store a plugin adds: its name, as a game's `mods.stores` writes it, and the page in the
/// plugin that answers for it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ModStore {
    pub store: String,
    pub entry: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Entry {
    #[serde(default)]
    enabled: bool,
    /// Sites the player said to always allow.
    #[serde(default)]
    sites: Vec<String>,
    #[serde(default)]
    installed_at: u64,
    /// The pulled version it was turned off for, once: turned on again, it stays on.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pulled_off: String,
    /// It was on when that pull turned it off, and the player hasn't used its switch since: the
    /// update that replaces the pulled version turns it back on.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pulled_while_on: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Saved {
    /// Every plugin off at once (the kill switch).
    #[serde(default)]
    all_off: bool,
    #[serde(default)]
    plugins: BTreeMap<String, Entry>,
    /// The default plugins this launcher has offered (installed and turned on once). A plugin
    /// turned off or removed after that stays so.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    offered: Vec<String>,
}

/// Sites allowed once, until the launcher closes: (plugin, site).
static ONCE: Mutex<Option<HashSet<(String, String)>>> = Mutex::new(None);

fn root(dir: &Path) -> PathBuf {
    dir.join("plugins")
}
fn saved_file(dir: &Path) -> PathBuf {
    dir.join("plugins.json")
}
fn data_file(dir: &Path, id: &str) -> PathBuf {
    dir.join("plugin-data").join(format!("{id}.json"))
}
fn load(dir: &Path) -> Saved {
    std::fs::read(saved_file(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
/// One change to plugins.json at a time. The background read of the plugin list changes it too,
/// and two changes made from the same old copy would lose one of them (an All Off undone, say).
/// Held only while the file is read, changed and written: never across a download.
static STATE: Mutex<()> = Mutex::new(());

/// One install or uninstall at a time, from putting the files in place to saving the entry. Two
/// installs of plugins adding the same mod store would otherwise both pass store_taken(), and an
/// uninstall during an update's download would let the update come back as a fresh install. Not
/// STATE: change() takes that one inside.
static INSTALL: Mutex<()> = Mutex::new(());

/// The plugins whose page the window has open, a mod store's hidden page too. The window says so
/// each time that changes (plugins.js).
static OPEN: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// The plugins something is downloading for, one entry for each download.
static DOWNLOADING: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Kept while a plugin's download or mod install runs, so an automatic update waits for it.
pub(crate) struct Downloading(String);

impl Downloading {
    pub(crate) fn for_plugin(id: &str) -> Self {
        DOWNLOADING.lock().unwrap().push(id.to_string());
        Self(id.to_string())
    }
}

impl Drop for Downloading {
    fn drop(&mut self) {
        let mut all = DOWNLOADING.lock().unwrap();
        if let Some(i) = all.iter().position(|id| *id == self.0) {
            all.remove(i);
        }
    }
}

/// The plugins whose page is open now. Whether one that was open has closed.
pub(crate) fn set_open(ids: Vec<String>) -> bool {
    let mut open = OPEN.lock().unwrap();
    let closed = open.iter().any(|id| !ids.contains(id));
    *open = ids;
    closed
}

/// A plugin the player is using, or that is working for them: an automatic update would close its
/// page or cut its work short.
pub(crate) fn in_use(id: &str) -> bool {
    let has = |all: &Mutex<Vec<String>>| all.lock().unwrap().iter().any(|x| x == id);
    has(&OPEN) || has(&DOWNLOADING)
}

/// Reads plugins.json, changes it with `f` and writes it back, with no other change in between.
/// Err when it couldn't be written: then the change didn't happen.
fn change<T>(dir: &Path, f: impl FnOnce(&mut Saved) -> T) -> std::io::Result<T> {
    let _one = STATE.lock().unwrap_or_else(|e| e.into_inner());
    let mut s = load(dir);
    let out = f(&mut s);
    // A file cut short by a crash would read as no plugins offered, so removed default plugins
    // would come back on. A whole new file takes the old one's place instead.
    let file = saved_file(dir);
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&s)?)?;
    std::fs::rename(&tmp, &file)?;
    Ok(out)
}

#[cfg(test)]
fn store(dir: &Path, s: &Saved) {
    std::fs::write(saved_file(dir), serde_json::to_vec_pretty(s).unwrap()).unwrap();
}

/// An installed plugin's manifest. Its plugin.json is kept as its maker wrote it (see unpack), so
/// it's checked again on every read, the same way as at install.
pub fn manifest(dir: &Path, id: &str) -> Option<Manifest> {
    if !good_id(id) {
        return None;
    }
    let bytes = std::fs::read(root(dir).join(id).join("plugin.json")).ok()?;
    let mut m: Manifest = serde_json::from_slice(&bytes).ok()?;
    check_fields(&mut m).ok()?;
    // A store claim that fails today's checks (from before they existed) is dropped, not the
    // plugin: it stays on Installed, where the player can update or remove it.
    m.stores = mod_stores(&m).unwrap_or_default();
    // A store whose page isn't in its folder (put there by a launcher that didn't check) has nothing
    // to run, and would only keep another plugin from adding that store.
    let folder = root(dir).join(id);
    m.stores.retain(|s| folder.join(&s.entry).is_file());
    m.program = plugin_program::program_in(&m.provides, &m.permissions, &m.sites).unwrap_or_default();
    // Turning off and uninstalling go by the manifest's id: a file naming another plugin would
    // point them at that one.
    if m.id != id {
        return None;
    }
    Some(m)
}

pub(crate) fn good_id(id: &str) -> bool {
    let b = id.as_bytes();
    (3..=40).contains(&b.len()) && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-') && b[0] != b'-' && b[b.len() - 1] != b'-'
}

fn good_site(s: &str) -> bool {
    let h = s.strip_prefix("*.").unwrap_or(s);
    h.contains('.') && h.len() <= 253 && h.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-'))
}

/// The systems a plugin can name in `platforms`, alone or with a processor ("linux",
/// "macos-aarch64"), as Rust names them. The site checks the same values (rs_plug_good_platform).
const SYSTEMS: &[&str] = &["windows", "linux", "macos"];
const ARCHES: &[&str] = &["x86_64", "aarch64"];

pub(crate) fn good_platform(p: &str) -> bool {
    let Some((system, arch)) = p.split_once('-') else { return SYSTEMS.contains(&p) };
    SYSTEMS.contains(&system) && ARCHES.contains(&arch)
}

/// Whether a plugin naming `platforms` runs on `os` with `arch`: it names none, or names this one.
pub(crate) fn runs_on(platforms: &[String], os: &str, arch: &str) -> bool {
    if platforms.is_empty() {
        return true;
    }
    let both = format!("{os}-{arch}");
    platforms.iter().any(|p| p == os || *p == both)
}

pub(crate) fn runs_here(platforms: &[String]) -> bool {
    runs_on(platforms, std::env::consts::OS, std::env::consts::ARCH)
}

pub(crate) const UNKNOWN_SYSTEM: &str = "It names a system the launcher doesn't know. Use windows, linux or macos, with -x86_64 or -aarch64 for one processor.";
pub(crate) const NOT_FOR_HERE: &str = "This plugin isn't made for this system.";

/// RecompLauncher's own plugins: the folders in plugins/ when the launcher was built (build.rs).
const OURS: &[&str] = include!(concat!(env!("OUT_DIR"), "/our-plugins.rs"));

/// One of RecompLauncher's own plugins.
pub(crate) fn ours(id: &str) -> bool {
    OURS.contains(&id)
}

/// A plugin that comes only from the signed list (Get Plugins), never from a file: one of ours, or
/// any the list names. Otherwise a file could pose as it with a higher version, and the real one's
/// updates would never show.
fn from_list_only(id: &str, ours: &[&str], list: Option<&crate::get_plugins::List>) -> bool {
    let listed = list.is_some_and(|l| l.plugins.iter().any(|e| e.id == id));
    ours.contains(&id) || listed
}

/// A path inside the plugin, never out of it.
pub(crate) fn good_rel(p: &str) -> bool {
    !p.is_empty() && !p.starts_with('/') && !p.contains('\\') && !p.contains(':') && p.split('/').all(|s| !s.is_empty() && s != "." && s != "..")
}

/// Checks a manifest: what the launcher shows and enforces has to make sense. Its mod stores too:
/// at install a bad one refuses the plugin.
pub fn check(m: &mut Manifest) -> Result<(), String> {
    check_fields(m)?;
    m.stores = mod_stores(m)?;
    m.program = plugin_program::program_in(&m.provides, &m.permissions, &m.sites)?;
    Ok(())
}

/// Everything check() checks apart from the mod stores.
fn check_fields(m: &mut Manifest) -> Result<(), String> {
    if !good_id(&m.id) {
        return Err("Its id has to be 3 to 40 lowercase letters, numbers and dashes.".into());
    }
    m.name = m.name.trim().chars().take(40).collect();
    m.version = m.version.trim().chars().take(24).collect();
    m.author = m.author.trim().chars().take(60).collect();
    m.description = m.description.trim().chars().take(400).collect();
    if m.name.is_empty() || m.version.is_empty() {
        return Err("It needs a name and a version.".into());
    }
    if let Some(bad) = m.permissions.iter().find(|p| !PERMISSIONS.contains(&p.as_str())) {
        return Err(format!("It asks for a permission the launcher doesn't have: {bad}."));
    }
    m.permissions.sort();
    m.permissions.dedup();
    for s in m.sites.iter_mut() {
        *s = s.trim().to_lowercase();
    }
    m.sites.sort();
    m.sites.dedup();
    if let Some(bad) = m.sites.iter().find(|s| !good_site(s)) {
        return Err(format!("\"{bad}\" isn't a site name. List host names only, like example.com."));
    }
    let net = m.permissions.iter().any(|p| p == "network" || p == "install");
    if net && m.sites.is_empty() {
        return Err("It wants to connect to the internet but doesn't list the sites.".into());
    }
    if !net {
        m.sites.clear();
    }
    // Without the value, so the line can be translated.
    if !m.platforms.iter().all(|p| good_platform(p)) {
        return Err(UNKNOWN_SYSTEM.into());
    }
    m.platforms.sort();
    m.platforms.dedup();
    for f in [Some(&m.icon), m.page.as_ref().map(|p| &p.entry), m.page.as_ref().map(|p| &p.icon), m.game_tab.as_ref().map(|p| &p.entry)].into_iter().flatten() {
        if !f.is_empty() && !good_rel(f) {
            return Err(format!("\"{f}\" isn't a file inside the plugin."));
        }
    }
    m.menu.retain(|i| !i.id.is_empty() && !i.label.trim().is_empty());
    m.menu.truncate(8);
    for i in m.menu.iter_mut() {
        i.label = i.label.trim().chars().take(40).collect();
    }
    if !m.menu.is_empty() && m.page.is_none() {
        return Err("Its menu items need a page to open.".into());
    }
    if m.settings && m.page.is_none() {
        return Err("Its settings need a page to open.".into());
    }
    if let Some(t) = m.game_tab.as_mut() {
        if !m.permissions.iter().any(|p| p == "library.read") {
            return Err("A tab on game pages needs the library.read permission.".into());
        }
        t.title = t.title.trim().chars().take(24).collect();
        if t.title.is_empty() {
            t.title = m.name.chars().take(24).collect();
        }
    }
    Ok(())
}

const STORE_NAME: &str = "Its mod store's name has to be 3 to 40 lowercase letters, numbers and dashes.";
const STORE_PAGE: &str = "Its mod store's page has to be a file inside the plugin.";
const STORE_OURS: &str = "Only RecompLauncher's own plugin can add that mod store.";
const STORE_OFFLINE: &str = "A mod store has to connect to the internet: it needs the network permission and the sites it uses.";

/// A `provides` entry this launcher reads as a mod store: that kind, at store API 1.
fn is_mod_store(p: &Value) -> bool {
    p.get("kind").and_then(Value::as_str) == Some("mod-store") && p.get("api").and_then(Value::as_u64) == Some(1)
}

/// The heading a plugin is shown under in Settings, by what it adds: "mod-store" for a mod store this
/// launcher reads, "emulator" for a program that plays the player's own games, else "tool".
pub(crate) fn listed_kind(provides: &Value) -> &'static str {
    let adds = |is: fn(&Value) -> bool| provides.as_array().is_some_and(|all| all.iter().any(is));
    if adds(is_mod_store) {
        return "mod-store";
    }
    if adds(|p| p["kind"] == "emulator") {
        return "emulator";
    }
    "tool"
}

/// The mod stores in `provides`. Another kind, or another version of the store API, is for a newer
/// launcher and is left out, so the plugin still installs here.
fn mod_stores(m: &Manifest) -> Result<Vec<ModStore>, String> {
    let mut out: Vec<ModStore> = vec![];
    for p in &m.provides {
        if !is_mod_store(p) {
            continue;
        }
        let store = p.get("store").and_then(Value::as_str).unwrap_or("");
        let entry = p.get("entry").and_then(Value::as_str).unwrap_or("");
        if !good_id(store) {
            return Err(STORE_NAME.into());
        }
        if !good_rel(entry) {
            return Err(STORE_PAGE.into());
        }
        // A game's Mods tab trusts the store its file names, so another plugin can't stand in for
        // one of ours.
        if OURS.contains(&store) && store != m.id {
            return Err(STORE_OURS.into());
        }
        if out.iter().any(|s| s.store == store) {
            continue;
        }
        out.push(ModStore { store: store.into(), entry: entry.into() });
    }
    // Without a site to reach it could never answer.
    let online = m.permissions.iter().any(|p| p == "network") && !m.sites.is_empty();
    if !out.is_empty() && !online {
        return Err(STORE_OFFLINE.into());
    }
    Ok(out)
}

const NOT_A_ZIP: &str = "That isn't a plugin file (it isn't a zip).";

/// Reads a .rlplugin file: its manifest, where its files start inside it, and its plugin.json as
/// written (what was checked and shown to the player). A file that can't be read here (the disk, not
/// the file) is an Io error, so a plugin from the list is tried again instead of counted as bad.
fn open_package(file: &Path) -> Res<(zip::ZipArchive<std::fs::File>, Manifest, String, String)> {
    let f = std::fs::File::open(file).map_err(|e| std::io::Error::new(e.kind(), format!("Couldn't open it: {e}")))?;
    let mut z = zip::ZipArchive::new(f).map_err(|e| zip_err(e, Some(NOT_A_ZIP)))?;
    if z.len() > MAX_FILES {
        return Err(Error::Msg("It has too many files.".into()));
    }
    let mut total = 0u64;
    let mut base: Option<String> = None;
    for i in 0..z.len() {
        let e = z.by_index_raw(i).map_err(|e| zip_err(e, None))?;
        total += e.size();
        if e.enclosed_name().is_none() {
            return Err(Error::Msg("It has a file that points outside its folder.".into()));
        }
        let n = e.name().to_string();
        if n.rsplit('/').next() == Some("plugin.json") {
            let b = n[..n.len() - "plugin.json".len()].to_string();
            if base.as_ref().map(|x| b.len() < x.len()).unwrap_or(true) {
                base = Some(b);
            }
        }
    }
    if total > MAX_UNPACKED {
        return Err(Error::Msg("It's too big for a plugin (64 MB at most).".into()));
    }
    let base = base.ok_or_else(|| Error::Msg("There's no plugin.json in it.".into()))?;
    let mut raw = String::new();
    {
        let mut e = z.by_name(&format!("{base}plugin.json")).map_err(|e| zip_err(e, None))?;
        std::io::Read::read_to_string(&mut e, &mut raw).map_err(|_| Error::Msg("Its plugin.json isn't text.".into()))?;
    }
    let mut m: Manifest = serde_json::from_str(&raw).map_err(|e| Error::Msg(format!("Its plugin.json can't be read: {e}")))?;
    check(&mut m).map_err(Error::Msg)?;
    // A plugin made for a newer launcher may rely on what this one can't do yet.
    let needs = m.min_launcher.trim();
    if !needs.is_empty() && crate::version_key(needs) > crate::version_key(env!("CARGO_PKG_VERSION")) {
        return Err(Error::Msg("It needs a newer version of RecompLauncher. Update the launcher, then install it again.".into()));
    }
    Ok((z, m, base, raw))
}

/// A zip read that failed on this PC's disk stays an Io error. A file cut short, or anything else
/// wrong with the file itself, is `bad` (or the zip library's own words) for the player.
fn zip_err(e: zip::result::ZipError, bad: Option<&str>) -> Error {
    let msg = bad.map(str::to_string).unwrap_or_else(|| e.to_string());
    match e {
        zip::result::ZipError::Io(io) if io.kind() != std::io::ErrorKind::UnexpectedEof => Error::Io(io),
        _ => Error::Msg(msg),
    }
}

pub(crate) const FROM_LIST: &str = "This plugin comes only from Get Plugins in Settings → Plugins.";

/// A plugin file, checked as for installing: not one that comes only from the signed list, and made
/// for this system.
fn open_file(dir: &Path, file: &Path) -> Res<Manifest> {
    let (_, m, _, _) = open_package(file)?;
    let list = crate::get_plugins::kept(dir);
    if from_list_only(&m.id, OURS, list.as_ref()) {
        return Err(Error::Msg(FROM_LIST.into()));
    }
    if !runs_here(&m.platforms) {
        return Err(Error::Msg(NOT_FOR_HERE.into()));
    }
    Ok(m)
}

/// What a plugin file is and asks for, shown before it's installed.
#[tauri::command(async)]
pub fn plugin_inspect(st: State<'_, App>, path: String) -> Res<Value> {
    let m = open_file(&st.dir, Path::new(&path))?;
    let had = manifest(&st.dir, &m.id).map(|o| o.version);
    Ok(json!({"manifest": m, "installed": had}))
}

/// Installs (or updates) a plugin from its file. A new one is saved off; the window's Install From
/// File turns it on once the player has confirmed what it can do (it stays off under All Off).
#[tauri::command(async)]
pub fn plugin_install(st: State<'_, App>, path: String) -> Res<Manifest> {
    open_file(&st.dir, Path::new(&path))?;
    let m = installed(&st.dir, Path::new(&path))?;
    crate::plugin_games::follow_plugin(&st, &m);
    Ok(m)
}

/// Puts a checked plugin file in place and keeps its entry. A new one is saved off; an update keeps
/// its on or off.
fn installed(dir: &Path, file: &Path) -> Res<Manifest> {
    let _one = INSTALL.lock().unwrap_or_else(|e| e.into_inner());
    restore_aside(dir);
    let m = unpack(dir, file, false)?;
    change(dir, |s| {
        keep_entry(s, &m);
    })?;
    Ok(m)
}

/// The entry of a plugin just put in place: new ones start off, and sites it no longer lists
/// aren't allowed anymore.
fn keep_entry<'a>(s: &'a mut Saved, m: &Manifest) -> &'a mut Entry {
    let e = s.plugins.entry(m.id.clone()).or_default();
    if e.installed_at == 0 {
        e.installed_at = now();
    }
    e.sites.retain(|x| m.sites.iter().any(|y| site_matches(y, x)));
    e
}

/// Why a plugin from the signed list is put in place.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Why {
    /// The player pressed Install.
    Install,
    /// The player pressed Update: only over an installed copy.
    Update,
    /// Update Plugins Automatically: as Update, and not while the plugin is in use.
    AutoUpdate,
    /// A default plugin, installed and turned on once, and recorded as offered in the same write,
    /// so a stop halfway can't use up the offer without turning it on.
    Offer,
}

/// What the signed list says a plugin's zip holds. Its plugin.json must say the same, so what Get
/// Plugins showed before installing is what the plugin gets.
pub(crate) struct Expected<'a> {
    pub id: &'a str,
    pub version: &'a str,
    pub permissions: &'a [String],
    pub sites: &'a [String],
    pub why: Why,
}

pub(crate) const LIST_MISMATCH: &str = "The plugin's file doesn't match the plugin list, so it wasn't installed.";
pub(crate) const GONE: &str = "That plugin was uninstalled, so it wasn't updated.";

/// Installs a plugin zip from the signed list (its size, SHA-256 and signature already checked).
/// The sites it lists count as allowed, as written: Get Plugins showed them before the player
/// installed it, and "*.example.com" covers example.com and its subdomains, as the sheet said. An
/// update allows only the sites the installed version didn't list (the ones its sheet asked
/// about), so a site the player took back stays taken back. Err when plugins.json couldn't be
/// written, so nothing is reported done that wasn't saved.
pub(crate) fn install_listed(dir: &Path, file: &Path, want: &Expected) -> Res<Manifest> {
    let (_, m, _, _) = open_package(file)?;
    let same = m.id == want.id && m.version == want.version && m.permissions == want.permissions && m.sites == want.sites;
    if !same {
        return Err(Error::Msg(LIST_MISMATCH.into()));
    }
    if !runs_here(&m.platforms) {
        return Err(Error::Msg(NOT_FOR_HERE.into()));
    }
    // Held from the check below to the saved entry: an uninstall can't come in between.
    let _one = INSTALL.lock().unwrap_or_else(|e| e.into_inner());
    restore_aside(dir);
    let had = load(dir).plugins.contains_key(&m.id);
    let old = if had { manifest(dir, &m.id) } else { None };
    // An update allows only the sites the installed version didn't list. With that version gone
    // or unreadable there's nothing to tell them apart, so it's refused: Get Plugins then offers
    // Install, which shows every site.
    let update = matches!(want.why, Why::Update | Why::AutoUpdate);
    if update && old.is_none() {
        return Err(Error::Msg(GONE.into()));
    }
    let old_sites = old.map(|o| o.sites).unwrap_or_default();
    let m = unpack(dir, file, want.why == Why::AutoUpdate)?;
    change(dir, |s| {
        let all_off = s.all_off;
        let new = !s.plugins.contains_key(&m.id);
        let e = keep_entry(s, &m);
        let granted: Vec<&String> = m.sites.iter().filter(|x| !old_sites.contains(x)).collect();
        for site in granted {
            if !e.sites.contains(site) {
                e.sites.push(site.clone());
            }
        }
        // The player pressed Get after the sheet showed what it can do, so it starts on (unless
        // every plugin is off). An update keeps its on or off.
        if new {
            e.enabled = !all_off;
        }
        back_on(e);
        if want.why != Why::Offer {
            return;
        }
        e.enabled = !all_off;
        if !s.offered.contains(&m.id) {
            s.offered.push(m.id.clone());
        }
    })?;
    Ok(m)
}

/// A version that isn't pulled is in: the plugin is on again when only the pull had turned it off.
/// Whether that changed anything.
fn back_on(e: &mut Entry) -> bool {
    if !e.pulled_while_on {
        return false;
    }
    e.enabled = true;
    e.pulled_while_on = false;
    true
}

/// Turns off, once, each installed plugin whose version the list pulled. Turned on again, it stays
/// on until another version is pulled. One whose update went in but couldn't be saved is turned back
/// on here. The ids turned off or back on; none when plugins.json couldn't be written, so the next
/// read tries again.
pub(crate) fn turn_off_pulled(dir: &Path, is_pulled: impl Fn(&str, &str) -> bool) -> Vec<String> {
    let turned = change(dir, |s| {
        let mut changed = vec![];
        for (id, e) in s.plugins.iter_mut() {
            let Some(m) = manifest(dir, id) else { continue };
            if e.pulled_off == m.version {
                continue;
            }
            if !is_pulled(id, &m.version) {
                if back_on(e) {
                    changed.push(id.clone());
                }
                continue;
            }
            e.pulled_while_on = e.enabled;
            e.enabled = false;
            e.pulled_off = m.version;
            changed.push(id.clone());
        }
        changed
    });
    turned.unwrap_or_default()
}

/// The default plugins this launcher has offered.
pub(crate) fn offered(dir: &Path) -> Vec<String> {
    load(dir).offered
}

/// A plugin with a saved entry, so one the launcher knows is installed. Files with no entry are
/// what a failed save left behind: they don't count.
pub(crate) fn has_entry(dir: &Path, id: &str) -> bool {
    load(dir).plugins.contains_key(id)
}

/// A default plugin that was already installed here counts as offered, and keeps its on or off.
/// Not written: it's offered again on the next read, and counted then.
pub(crate) fn mark_offered(dir: &Path, id: &str) {
    let _ = change(dir, |s| {
        if !s.offered.iter().any(|x| x == id) {
            s.offered.push(id.to_string());
        }
    });
}

pub(crate) const STORE_TAKEN: &str = "Another plugin already adds that mod store. Uninstall it first.";

/// Another installed plugin adds one of the mod stores this one does. A game's Mods tab asks one
/// plugin per store, so two would leave it guessing which one answers.
fn store_taken(dir: &Path, m: &Manifest) -> bool {
    if m.stores.is_empty() {
        return false;
    }
    let others = load(dir).plugins.into_keys().filter(|id| *id != m.id);
    let theirs: Vec<ModStore> = others.filter_map(|id| manifest(dir, &id)).flat_map(|o| o.stores).collect();
    m.stores.iter().any(|s| theirs.iter().any(|t| t.store == s.store))
}

/// Puts a plugin file's files in its folder, in place of an older copy. Its plugin.json stays as
/// its maker wrote it, byte for byte: a field this launcher doesn't know yet (from a plugin made for
/// a newer one) is still there once the launcher is updated, and manifest() checks the file on
/// every read.
/// `not_in_use`: only while the plugin isn't in use (an automatic update).
fn unpack(dir: &Path, file: &Path, not_in_use: bool) -> Res<Manifest> {
    let (mut z, m, base, raw) = open_package(file)?;
    if store_taken(dir, &m) {
        return Err(Error::Msg(STORE_TAKEN.into()));
    }
    let plugins = root(dir);
    let target = plugins.join(&m.id);
    let staging = plugins.join(format!(".{}.new", m.id));
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging)?;
    for i in 0..z.len() {
        let mut e = z.by_index(i).map_err(|e| Error::Msg(e.to_string()))?;
        let Some(rel) = e.enclosed_name() else { continue };
        let Ok(rel) = rel.strip_prefix(&base) else { continue };
        if rel.as_os_str().is_empty() {
            continue;
        }
        let out = staging.join(rel);
        if e.is_dir() {
            std::fs::create_dir_all(&out)?;
            continue;
        }
        if let Some(p) = out.parent() {
            std::fs::create_dir_all(p)?;
        }
        let mut f = std::fs::File::create(&out)?;
        std::io::copy(&mut (&mut e).take(MAX_UNPACKED), &mut f)?;
    }
    // A store whose page isn't there could never answer, yet would keep its name from another plugin.
    let missing_page = m.stores.iter().any(|s| !staging.join(&s.entry).is_file());
    if missing_page {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(Error::Msg(STORE_PAGE.into()));
    }
    // Last, so another entry that lands on the same path ("x/./plugin.json") can't replace the
    // one that was checked and shown to the player.
    std::fs::write(staging.join("plugin.json"), raw)?;
    // Asked as late as can be: its page may have been opened during the download or the unpacking.
    if not_in_use && in_use(&m.id) {
        let _ = std::fs::remove_dir_all(&staging);
        // For the log only: nobody pressed anything.
        return Err(std::io::Error::new(std::io::ErrorKind::ResourceBusy, "the plugin is in use").into());
    }
    if let Err(e) = swap_in(&staging, &target, &aside(dir, &m.id)) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e.into());
    }
    Ok(m)
}

/// Where a plugin's old folder waits while its new one is put in place.
fn aside(dir: &Path, id: &str) -> PathBuf {
    root(dir).join(format!(".{id}.old"))
}

/// Puts a plugin's new folder in place of the one there. The old one is moved aside whole and goes
/// only once the new one is in: with a file in it held open (an antivirus scan on Windows), deleting
/// it first could leave half a plugin.
fn swap_in(new: &Path, target: &Path, old: &Path) -> std::io::Result<()> {
    if !target.exists() {
        return std::fs::rename(new, target);
    }
    let _ = std::fs::remove_dir_all(old);
    std::fs::rename(target, old)?;
    if let Err(e) = std::fs::rename(new, target) {
        let _ = std::fs::rename(old, target);
        return Err(e);
    }
    let _ = std::fs::remove_dir_all(old);
    Ok(())
}

/// The old folders a launcher closed halfway through an update left aside: put back when the new one
/// never came in, and deleted when it did. Called with INSTALL held, or before the window opens.
pub(crate) fn restore_aside(dir: &Path) {
    let Ok(all) = std::fs::read_dir(root(dir)) else { return };
    for f in all.flatten() {
        let name = f.file_name().to_string_lossy().to_string();
        let Some(id) = name.strip_prefix('.').and_then(|n| n.strip_suffix(".old")) else { continue };
        let target = root(dir).join(id);
        if target.exists() {
            let _ = std::fs::remove_dir_all(f.path());
            continue;
        }
        let _ = std::fs::rename(f.path(), target);
    }
}


#[tauri::command(async)]
pub fn plugin_list(st: State<'_, App>) -> Res<Value> {
    Ok(installed_list(&st.dir))
}

/// Settings' Installed: each plugin with a saved entry and a readable plugin.json.
fn installed_list(dir: &Path) -> Value {
    let s = load(dir);
    let list = crate::get_plugins::kept(dir);
    let mut out = vec![];
    // One plugin per mod store. Two can be here from a launcher that didn't check: the first by id
    // keeps it, the same one every time, and the other shows without it.
    let mut owned: HashSet<String> = HashSet::new();
    for (id, e) in &s.plugins {
        if let Some(mut m) = manifest(dir, id) {
            m.stores.retain(|x| owned.insert(x.store.clone()));
            // "Not for this system" on Installed, and the reason line for a pulled version.
            let here = runs_here(&m.platforms);
            let pulled = crate::get_plugins::pulled_reason(list.as_ref(), id, &m.version);
            // "Made by RecompLauncher" for ours; "Checked by RecompLauncher" for one the signed list
            // names, which then comes only from the list.
            let checked = from_list_only(id, OURS, list.as_ref());
            // Off here when it isn't made for this system, as allowed() treats it; the saved choice
            // stays for a system it is made for.
            out.push(json!({"kind": listed_kind(&json!(m.provides)), "manifest": m, "enabled": e.enabled && here, "sites": e.sites, "here": here, "pulled": pulled, "ours": ours(id), "checked": checked}));
        }
    }
    json!({"all_off": s.all_off, "plugins": out})
}

#[tauri::command(async)]
pub fn plugin_enable(st: State<'_, App>, id: String, on: bool) -> Res<()> {
    set_enabled(&st.dir, &id, on)
}

pub(crate) fn set_enabled(dir: &Path, id: &str, on: bool) -> Res<()> {
    let not_here = manifest(dir, id).is_some_and(|m| !runs_here(&m.platforms));
    if on && not_here {
        return Err(Error::Msg(NOT_FOR_HERE.into()));
    }
    let found = change(dir, |s| {
        let Some(e) = s.plugins.get_mut(id) else { return false };
        e.enabled = on;
        // The player's own choice from here on, not the pull's.
        e.pulled_while_on = false;
        true
    })?;
    if !found {
        return Err(Error::Msg("That plugin isn't installed.".into()));
    }
    Ok(())
}

#[tauri::command(async)]
pub fn plugin_all_off(st: State<'_, App>, off: bool) -> Res<()> {
    set_all_off(&st.dir, off)
}

pub(crate) fn set_all_off(dir: &Path, off: bool) -> Res<()> {
    change(dir, |s| s.all_off = off)?;
    Ok(())
}

/// Takes a plugin away with its files, its data and the sites it was allowed.
#[tauri::command(async)]
pub fn plugin_uninstall(st: State<'_, App>, id: String) -> Res<()> {
    remove(&st.dir, &id)
}

/// The offered list keeps its id: a default plugin removed stays removed.
pub(crate) fn remove(dir: &Path, id: &str) -> Res<()> {
    if !good_id(id) {
        return Err(Error::Msg("That plugin isn't installed.".into()));
    }
    let _one = INSTALL.lock().unwrap_or_else(|e| e.into_inner());
    change(dir, |s| s.plugins.remove(id))?;
    // The one left aside first, so it can't be put back as this plugin.
    let _ = std::fs::remove_dir_all(aside(dir, id));
    let _ = std::fs::remove_dir_all(root(dir).join(id));
    let _ = std::fs::remove_file(data_file(dir, id));
    if let Some(o) = ONCE.lock().unwrap().as_mut() {
        o.retain(|(p, _)| p != id);
    }
    Ok(())
}

/// A plugin's on or off and the sites it's always allowed, for tests.
#[cfg(test)]
pub(crate) fn state_for_test(dir: &Path, id: &str) -> (bool, Vec<String>) {
    let s = load(dir);
    s.plugins.get(id).map(|e| (e.enabled, e.sites.clone())).unwrap_or_default()
}

/// The plugin, when it's on, made for this system, and may do `perm` ("" for anything every plugin
/// may do). One turned on elsewhere (a copied profile) doesn't run on a system it isn't made for.
fn allowed(dir: &Path, id: &str, perm: &str) -> Res<Manifest> {
    let s = load(dir);
    let on = !s.all_off && s.plugins.get(id).map(|e| e.enabled).unwrap_or(false);
    let m = manifest(dir, id).filter(|m| on && runs_here(&m.platforms)).ok_or_else(|| Error::Msg("That plugin is off.".into()))?;
    if !perm.is_empty() && !m.permissions.iter().any(|p| p == perm) {
        return Err(not_asked(&m));
    }
    Ok(m)
}

pub(crate) fn site_matches(listed: &str, host: &str) -> bool {
    match listed.strip_prefix("*.") {
        Some(base) => host == base || host.ends_with(&format!(".{base}")),
        None => host == listed,
    }
}

/// A plugin's address checked: https, to a site it lists, that the player allowed. Err
/// `ASK_SITE|host` when the player hasn't been asked about that site yet.
fn check_url(dir: &Path, m: &Manifest, url: &str) -> Res<reqwest::Url> {
    let u = reqwest::Url::parse(url).map_err(|_| Error::Msg(format!("{} asked for an address that isn't one.", m.name)))?;
    let host = u.host_str().unwrap_or("").to_lowercase();
    if u.scheme() != "https" || !u.username().is_empty() || u.password().is_some() || u.port().is_some() {
        return Err(Error::Msg(format!("{} can only connect to sites over https.", m.name)));
    }
    if !m.sites.iter().any(|s| site_matches(s, &host)) {
        return Err(Error::Msg(format!("{} didn't list {host} as a site it connects to.", m.name)));
    }
    // A grant from a prompt is the one host it named. One from Get Plugins is the site as listed,
    // where "*.example.com" covers its subdomains, as the sheet said, so a store page running out
    // of sight never has to ask for its file servers.
    if !grants(dir, &m.id).iter().any(|g| site_matches(g, &host)) {
        return Err(Error::Msg(format!("ASK_SITE|{host}")));
    }
    Ok(u)
}

/// The sites the player allowed for the plugin, always or until the launcher closes.
fn grants(dir: &Path, id: &str) -> Vec<String> {
    let always = load(dir).plugins.get(id).map(|e| e.sites.clone()).unwrap_or_default();
    let once: Vec<String> = ONCE.lock().unwrap().iter().flatten().filter(|(p, _)| p == id).map(|(_, h)| h.clone()).collect();
    always.into_iter().chain(once).collect()
}

/// The player's answer about a site: "once" (until the launcher closes) or "always".
#[tauri::command(async)]
pub fn plugin_allow_site(st: State<'_, App>, id: String, host: String, always: bool) -> Res<()> {
    let m = allowed(&st.dir, &id, "")?;
    let host = host.to_lowercase();
    if !m.sites.iter().any(|s| site_matches(s, &host)) {
        return Err(Error::Msg("It doesn't list that site.".into()));
    }
    if always {
        change(&st.dir, |s| {
            let Some(e) = s.plugins.get_mut(&id) else { return };
            if !e.sites.contains(&host) {
                e.sites.push(host);
            }
        })?;
    } else {
        ONCE.lock().unwrap().get_or_insert_with(HashSet::new).insert((id, host));
    }
    Ok(())
}

/// Stops always allowing a site.
#[tauri::command(async)]
pub fn plugin_forget_site(st: State<'_, App>, id: String, host: String) -> Res<()> {
    change(&st.dir, |s| {
        if let Some(e) = s.plugins.get_mut(&id) {
            e.sites.retain(|x| x != &host);
        }
    })?;
    if let Some(o) = ONCE.lock().unwrap().as_mut() {
        o.remove(&(id, host));
    }
    Ok(())
}

/// A client for a plugin's requests: the headers it set on every request, and no following of
/// redirects by itself: `send` follows them, step by step, only to sites the plugin lists. The
/// launcher's own client and sign-in are never used.
fn client_for(headers: &BTreeMap<String, String>) -> Res<reqwest::Client> {
    use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
    let mut h = HeaderMap::new();
    for (k, v) in headers {
        // Where a request comes from is the launcher's to say. A plugin's own cookies (a sign-in to
        // a site it lists) go along; the launcher has none of its own here.
        if ["host", "origin", "referer", "content-length"].contains(&k.to_lowercase().as_str()) {
            continue;
        }
        if let (Ok(n), Ok(v)) = (HeaderName::from_bytes(k.as_bytes()), HeaderValue::from_str(v)) {
            h.insert(n, v);
        }
    }
    // The launcher's client settings (proxy, user agent, connect timeout), with the plugin's headers
    // and no redirects of its own.
    crate::net::client_builder()
        .default_headers(h)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| Error::Msg(e.to_string()))
}

/// Where a redirect may go: https, a site the plugin lists, and one the player allowed, or a
/// subdomain of one they allowed (a site's own download servers). `said`: the player pressed a button
/// that named this very file, known by its checksum, so another site on the way to it isn't asked about.
fn check_redirect(dir: &Path, m: &Manifest, u: reqwest::Url, said: bool) -> Res<reqwest::Url> {
    let host = u.host_str().unwrap_or("").to_lowercase();
    // No port or sign-in in the address, as check_url asks of the first one.
    let plain = u.username().is_empty() && u.password().is_none() && u.port().is_none();
    if u.scheme() != "https" || !plain || !m.sites.iter().any(|s| site_matches(s, &host)) {
        return Err(Error::Msg(format!("The site sent {} somewhere it didn't list ({host}), so the launcher stopped there.", m.name)));
    }
    // As before Get Plugins: a redirect may also go to a subdomain of an allowed host.
    let ok = said || grants(dir, &m.id).iter().any(|a| site_matches(a, &host) || host.ends_with(&format!(".{a}")));
    if ok {
        return Ok(u);
    }
    Err(Error::Msg(format!("ASK_SITE|{host}")))
}

/// How long a site may take: `start` until its answer begins (each redirect afresh), `whole` for all
/// of it, redirects and all.
struct Limits {
    start: std::time::Duration,
    whole: std::time::Duration,
}

impl Limits {
    /// A whole answer within a minute, or one that begins by then and takes up to `whole`.
    fn up_to(whole: std::time::Duration) -> Self {
        Limits { start: std::time::Duration::from_secs(60), whole }
    }
}

/// Sends a plugin's request, following redirects by hand (up to 10) so each step is checked.
/// The answer and the address it came from.
#[allow(clippy::too_many_arguments)]
async fn send(dir: &Path, m: &Manifest, client: &reqwest::Client, mut method: reqwest::Method, mut u: reqwest::Url, mut body: Option<String>, limits: Limits, said: bool) -> Res<(reqwest::Response, reqwest::Url)> {
    let too_long = || Error::Msg("A site took too long to answer. Try again in a minute.".into());
    let deadline = std::time::Instant::now() + limits.whole;
    for _ in 0..10 {
        let left = deadline.saturating_duration_since(std::time::Instant::now());
        if left.is_zero() {
            return Err(too_long());
        }
        let mut rq = client.request(method.clone(), u.clone()).timeout(left);
        if let Some(b) = &body {
            rq = rq.body(b.clone());
        }
        let sent = tokio::time::timeout(limits.start, rq.send()).await.map_err(|_| too_long())?;
        let r = sent.map_err(|e| Error::Msg(format!("Couldn't reach the site: {e}")))?;
        if !r.status().is_redirection() {
            return Ok((r, u));
        }
        let Some(next) = r.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()).and_then(|l| u.join(l).ok()) else { return Ok((r, u)) };
        u = check_redirect(dir, m, next, said)?;
        if matches!(r.status().as_u16(), 301..=303) {
            method = reqwest::Method::GET;
            body = None;
        }
    }
    Err(Error::Msg("The site kept sending the request elsewhere.".into()))
}

/// A mod's download address from a store plugin, checked the way its own requests are: the plugin is
/// on, adds `store`, and the address and each redirect are https to a site it lists that the player
/// allowed (Err `ASK_SITE|host` when they haven't been asked). The answer to read the file from:
/// asked once, so a mirror that sends each request somewhere new still works. `limit`: how long
/// the whole download may take.
pub(crate) async fn store_download(dir: &Path, plugin: &str, store: &str, url: &str, limit: std::time::Duration) -> Res<reqwest::Response> {
    let m = allowed(dir, plugin, "network")?;
    if !m.stores.iter().any(|s| s.store == store) {
        return Err(Error::Msg("That plugin doesn't add that mod store.".into()));
    }
    let u = check_url(dir, &m, url)?;
    let client = client_for(&BTreeMap::new())?;
    let (r, _) = send(dir, &m, &client, reqwest::Method::GET, u, None, Limits::up_to(limit), false).await?;
    Ok(r)
}

/// A request a plugin makes to a site it lists (the launcher makes it for the plugin). The answer
/// as text, or as base64 when `binary`.
#[tauri::command]
pub async fn plugin_fetch(st: State<'_, App>, id: String, url: String, method: Option<String>, headers: Option<BTreeMap<String, String>>, body: Option<String>, binary: Option<bool>) -> Res<Value> {
    let m = allowed(&st.dir, &id, "network")?;
    let u = check_url(&st.dir, &m, &url)?;
    let method = match method.as_deref().unwrap_or("GET").to_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "DELETE" => reqwest::Method::DELETE,
        "HEAD" => reqwest::Method::HEAD,
        _ => return Err(Error::Msg("That kind of request isn't allowed.".into())),
    };
    let client = client_for(&headers.unwrap_or_default())?;
    let (r, _) = send(&st.dir, &m, &client, method, u, body, Limits::up_to(std::time::Duration::from_secs(60)), false).await?;
    let status = r.status().as_u16();
    let hs: BTreeMap<String, String> = r.headers().iter().filter_map(|(k, v)| v.to_str().ok().map(|v| (k.as_str().to_string(), v.to_string()))).collect();
    let bytes = r.bytes().await.map_err(|e| Error::Msg(e.to_string()))?;
    if bytes.len() > MAX_FETCH {
        return Err(Error::Msg("The answer was too big (32 MB at most).".into()));
    }
    let body = if binary.unwrap_or(false) {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    } else {
        String::from_utf8_lossy(&bytes).to_string()
    };
    Ok(json!({"status": status, "headers": hs, "body": body}))
}

/// What a plugin keeps for itself (up to 1 MB).
#[tauri::command(async)]
pub fn plugin_store_get(st: State<'_, App>, id: String) -> Res<Value> {
    allowed(&st.dir, &id, "")?;
    Ok(std::fs::read(data_file(&st.dir, &id)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!({})))
}

#[tauri::command(async)]
pub fn plugin_store_set(st: State<'_, App>, id: String, key: String, value: Value) -> Res<()> {
    allowed(&st.dir, &id, "")?;
    keep(&data_file(&st.dir, &id), key, value)
}

fn keep(f: &Path, key: String, value: Value) -> Res<()> {
    let mut all: serde_json::Map<String, Value> = std::fs::read(f).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    if value.is_null() {
        all.remove(&key);
    } else {
        all.insert(key, value);
    }
    let b = serde_json::to_vec(&all).unwrap_or_default();
    if b.len() > MAX_STORE {
        return Err(Error::Msg("A plugin can keep 1 MB at most.".into()));
    }
    std::fs::create_dir_all(f.parent().unwrap())?;
    std::fs::write(f, b)?;
    Ok(())
}

/// The Library as a plugin sees it (with "library.read").
#[tauri::command(async)]
pub fn plugin_library(st: State<'_, App>, id: String) -> Res<Value> {
    allowed(&st.dir, &id, "library.read")?;
    let l = st.lib.lock().unwrap();
    let games: Vec<Value> = l
        .installed
        .values()
        .map(|g| json!({"id": g.id, "name": g.name, "version": g.version, "folder": g.path, "repo": g.repo, "played_secs": g.played_secs, "last_played": g.last_played}))
        .collect();
    Ok(json!(games))
}

/// A folder the player confirmed, added to the Library for a plugin (with "library.add").
#[tauri::command(async)]
pub fn plugin_add_folder(app: AppHandle, st: State<'_, App>, id: String, folder: String, name: Option<String>, igdb: Option<u32>) -> Res<Installed> {
    let m = allowed(&st.dir, &id, "library.add")?;
    let g = crate::plugin_games::add(&st, &m, Path::new(&folder), &name.unwrap_or_default(), false, igdb)?;
    crate::plugin_info::ask_about(&app, &g.id);
    Ok(g)
}

/// What's in an installed game's folder (or a folder inside it), one level: names, sizes, folders.
/// With "library.read". Nothing is read from inside the files.
#[tauri::command(async)]
pub fn plugin_game_files(st: State<'_, App>, id: String, game: String, sub: Option<String>) -> Res<Value> {
    let _ = allowed(&st.dir, &id, "library.read")?;
    let g = st.lib.lock().unwrap().installed.get(&game).cloned().ok_or_else(|| Error::Msg("That game isn't installed.".into()))?;
    let dir = g.path.join(sub_folder(sub.as_deref().unwrap_or(""))?);
    let mut out = vec![];
    for e in std::fs::read_dir(&dir).map_err(|_| Error::Msg("That folder isn't there.".into()))?.flatten().take(2000) {
        // Old files an update set aside (gone at the next start) aren't the game's.
        if e.file_name() == crate::swap::FOLDER {
            continue;
        }
        let md = e.metadata().ok();
        out.push(json!({
            "name": e.file_name().to_string_lossy(),
            "folder": md.as_ref().map(|m| m.is_dir()).unwrap_or(false),
            "size": md.as_ref().filter(|m| m.is_file()).map(|m| m.len()).unwrap_or(0),
            "modified": md.and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0),
        }));
    }
    Ok(Value::Array(out))
}

/// A folder inside a game's folder a plugin may unpack into: plain names only, up to four deep.
fn sub_folder(into: &str) -> Res<PathBuf> {
    let mut p = PathBuf::new();
    for part in into.split(['/', '\\']).filter(|s| !s.is_empty()) {
        let ok = part.len() <= 64 && part != "." && part != ".." && !part.contains(':') && !part.ends_with('.') && !part.ends_with(' ') && part.chars().all(|c| !c.is_control() && !"<>\"|?*".contains(c));
        if !ok || p.components().count() >= 4 {
            return Err(Error::Msg("That folder name can't be used.".into()));
        }
        p.push(part);
    }
    Ok(p)
}

/// Downloads a zip (or .7z, or on Linux an AppImage, a .tar.gz or a .tar.xz) a plugin points at (with "install"): into an
/// installed game's folder (a mod, a texture pack), or as its own entry in the Library, in the
/// folder the player picked (`dir`, from the launcher's own question, never from the plugin). The
/// player said yes to this exact download first. It shows in Downloads like any other, and can be
/// cancelled there. `update`: the download is a new version of `game`, a program this plugin
/// installed, and takes its place.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn plugin_install_zip(app: AppHandle, st: State<'_, App>, id: String, url: String, name: String, headers: Option<BTreeMap<String, String>>, game: Option<String>, into: Option<String>, dir: Option<String>, sha256: Option<String>, manifest: Option<String>, igdb: Option<u32>, update: Option<bool>) -> Res<Installed> {
    let m = allowed(&st.dir, &id, "install")?;
    own_download(&m)?;
    let want = Wanted { url, name, headers, game, into, dir, sha256, manifest, igdb, update: update.unwrap_or(false), kind: None };
    install_wanted(&app, &st, &m, want).await
}

/// Downloads the program a plugin brings and puts it in the Library, or its new version in the place
/// of the one there. What downloads is only ever what the plugin's own plugin.json names: `dir` is
/// the folder the player picked. The window calls it for a press by the player, nothing else does.
#[tauri::command]
pub async fn plugin_program_install(app: AppHandle, st: State<'_, App>, id: String, dir: Option<String>) -> Res<Installed> {
    let m = allowed(&st.dir, &id, "install")?;
    let p = m.program.clone().ok_or_else(|| Error::Msg("This plugin has no program for this system.".into()))?;
    let have = crate::plugin_games::program_of(&st, &id);
    if let Some(g) = have.clone().filter(|g| g.sha256 == p.sha256) {
        return Ok(g);
    }
    let want = Wanted { url: p.url, name: p.name, dir, sha256: Some(p.sha256), manifest: p.manifest, update: have.is_some(), game: have.map(|g| g.id), kind: Some(p.kind), ..Wanted::default() };
    install_wanted(&app, &st, &m, want).await
}

/// A plugin that brings a program downloads nothing else, unless it says that it does: the player was
/// told of the program only.
fn own_download(m: &Manifest) -> Res<()> {
    if m.program.as_ref().is_some_and(|p| !p.own_downloads) {
        return Err(not_asked(m));
    }
    Ok(())
}

fn not_asked(m: &Manifest) -> Error {
    Error::Msg(format!("{} didn't ask for permission to do that.", m.name))
}

/// One download for a plugin: what plugin_install_zip was asked for, or the plugin's own program.
#[derive(Default)]
struct Wanted {
    url: String,
    name: String,
    headers: Option<BTreeMap<String, String>>,
    game: Option<String>,
    into: Option<String>,
    dir: Option<String>,
    /// The file's SHA-256, when the plugin gave it. Another file isn't unpacked.
    sha256: Option<String>,
    /// The recomplauncher.json the plugin brings for it, a file in the plugin's folder.
    manifest: Option<String>,
    igdb: Option<u32>,
    /// It takes the place of `game`'s program.
    update: bool,
    /// The plugin's own program, and which kind it is (plugin_program.rs).
    kind: Option<String>,
}

async fn install_wanted(app: &AppHandle, st: &App, m: &Manifest, mut want: Wanted) -> Res<Installed> {
    let u = check_url(&st.dir, m, &want.url)?;
    want.sha256 = want.sha256.as_deref().map(checksum).transpose()?;
    let check = manifest_check(st, &want);
    let manifest = want.manifest.as_deref().map(|file| brought_manifest(&st.dir, m, file, check)).transpose()?;
    let name: String = want.name.trim().chars().take(80).collect();
    if name.is_empty() {
        return Err(Error::Msg("It needs a name.".into()));
    }
    let job = format!("plugin-{}-{}", m.id, crate::library::folder_name(&name).to_lowercase());
    let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let mut jobs = st.jobs.lock().unwrap();
        if jobs.contains_key(&job) {
            return Err(Error::Msg("That's downloading already.".into()));
        }
        jobs.insert(job.clone(), cancel.clone());
    }
    let _using = Downloading::for_plugin(&m.id);
    let tell = {
        let (app, job, name, plugin, kind) = (app.clone(), job.clone(), name.clone(), m.id.clone(), want.kind.clone());
        let no_reports = kind.is_some() && m.program.as_ref().is_some_and(|p| p.no_reports);
        move |phase: &str, done: u64, total: u64, speed: u64, msg: Option<String>| {
            let _ = app.emit("plugin-progress", json!({ "id": job, "plugin": plugin, "name": name, "kind": kind, "no_reports": no_reports, "phase": phase, "done": done, "total": total, "speed": speed, "msg": msg }));
        }
    };
    tell("prepare", 0, 0, 0, None);
    let r = install_zip(st, m, u, &name, want, manifest, &job, cancel, &tell).await;
    st.jobs.lock().unwrap().remove(&job);
    match &r {
        Ok(g) => {
            crate::plugin_info::ask_about(app, &g.id);
            tell("done", 0, 0, 0, None)
        }
        Err(Error::Cancelled) => tell("cancelled", 0, 0, 0, None),
        Err(e) => tell("error", 0, 0, 0, Some(e.to_string())),
    }
    r
}

/// The SHA-256 a plugin gave for a download, as the launcher writes them (small letters).
pub(crate) fn checksum(sha256: &str) -> Res<String> {
    let sum = sha256.trim().to_lowercase();
    if sum.len() != 64 || !sum.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(Error::Msg("The plugin gave a checksum that isn't a SHA-256, so nothing was downloaded.".into()));
    }
    Ok(sum)
}

/// Whether the launcher can use a recomplauncher.json. Err says what's wrong.
type ManifestCheck = fn(&[u8]) -> Result<(), String>;

/// The check for what a plugin installs: its own program's file can have more in it than a game's
/// (plugin_setup.rs), also in an update its page asks for.
fn manifest_check(st: &App, want: &Wanted) -> ManifestCheck {
    let is_program = |id: &String| st.lib.lock().unwrap().installed.get(id).is_some_and(Installed::is_program);
    if want.kind.is_some() || want.game.as_ref().is_some_and(is_program) {
        return crate::profile::check_program_file;
    }
    crate::profile::check_release_file
}

/// The recomplauncher.json a plugin brings for a program whose own release has none: a file in the
/// plugin's folder, read before anything downloads.
fn brought_manifest(dir: &Path, m: &Manifest, file: &str, check: ManifestCheck) -> Res<Vec<u8>> {
    let unusable = |why: &str| Error::Msg(format!("The recomplauncher.json from {} can't be used, so nothing was downloaded: {why}", m.name));
    let bytes = plugin_file(dir, &m.id, file).and_then(|f| std::fs::read(f).ok());
    let bytes = bytes.ok_or_else(|| unusable(&format!("{file} isn't in its folder.")))?;
    check(&bytes).map_err(|why| unusable(&why))?;
    Ok(bytes)
}

/// Puts a plugin's recomplauncher.json in the folder just unpacked, in place of the one the
/// download may have, and on the list of its files. The download's goes first: in an AppImage it can
/// be a link, and writing through it would change a file somewhere else on the PC.
pub(crate) fn put_manifest(folder: &Path, bytes: &[u8], files: &mut Vec<PathBuf>) -> std::io::Result<()> {
    let file = folder.join(crate::appimage::MANIFEST);
    if file.symlink_metadata().is_ok() {
        std::fs::remove_file(&file)?;
    }
    std::fs::write(file, bytes)?;
    let name = PathBuf::from(crate::appimage::MANIFEST);
    if !files.contains(&name) {
        files.push(name);
    }
    Ok(())
}

/// The folders a finished download was put and unpacked in: they go however the install ends, also
/// when the file can't be unpacked.
struct Cleared([PathBuf; 2]);

impl Drop for Cleared {
    fn drop(&mut self) {
        for folder in &self.0 {
            let _ = std::fs::remove_dir_all(folder);
        }
    }
}

/// `manifest`: what the recomplauncher.json `want` names says.
#[allow(clippy::too_many_arguments)]
async fn install_zip(
    st: &App,
    m: &Manifest,
    u: reqwest::Url,
    name: &str,
    want: Wanted,
    manifest: Option<Vec<u8>>,
    job: &str,
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
    tell: &(dyn Fn(&str, u64, u64, u64, Option<String>) + Send + Sync),
) -> Res<Installed> {
    let Wanted { headers, game, into, dir, sha256, igdb, update, kind, .. } = want;
    // Said before anything downloads, and asked again before the files go in.
    let updated = if update { game.clone() } else { None };
    if update {
        let id = updated.as_deref().ok_or_else(|| Error::Msg("That game isn't installed.".into()))?;
        crate::plugin_games::to_update(st, m, id)?;
        crate::plugin_games::update_blocked(st, id)?;
    }
    // Into a game: its folder (or a folder inside it), checked before anything downloads.
    let into_game = match game.as_deref().filter(|_| !update) {
        Some(gid) => {
            let g = st.lib.lock().unwrap().installed.get(gid).cloned().ok_or_else(|| Error::Msg("That game isn't installed.".into()))?;
            if !g.path.is_dir() {
                return Err(Error::Msg("That game's folder isn't there.".into()));
            }
            Some((g.clone(), g.path.join(sub_folder(into.as_deref().unwrap_or(""))?)))
        }
        None => None,
    };
    let file_name = u.path_segments().and_then(|s| s.last()).filter(|s| !s.is_empty()).unwrap_or("download.zip").to_string();
    let low = file_name.to_lowercase();
    let archive = [".zip", ".7z", ".rar"].iter().any(|end| low.ends_with(end));
    // Only as an entry of its own, where it's unpacked into a plain folder like a release's.
    let linux_program = cfg!(target_os = "linux") && into_game.is_none() && [".appimage", ".tar.gz", ".tar.xz"].iter().any(|end| low.ends_with(end));
    if !archive && !linux_program {
        return Err(Error::Msg("Plugins can install .zip, .7z and .rar files, and on Linux an AppImage, a .tar.gz or a .tar.xz as a program of its own.".into()));
    }
    // Folders of this download's own: another one with the same file name can't put its file, or
    // what it unpacks, in the place of the one checked here.
    let own = &hex::encode(Sha256::digest(job.as_bytes()))[..10];
    let dl_dir = st.dir.join("cache").join("plugin-downloads").join(own);
    let staging = st.dir.join("cache").join("plugin-unpack").join(own);
    // Where the file really is, after the site's redirects (each one checked).
    let client = client_for(&headers.unwrap_or_default())?;
    let (_, at) = send(&st.dir, m, &client, reqwest::Method::GET, u, None, Limits::up_to(std::time::Duration::from_secs(60)), kind.is_some()).await?;
    let asset = crate::assets::Asset { name: file_name, size: 0, digest: None, browser_download_url: at.to_string(), url: None };
    let report = |p: crate::install::Progress| tell(p.phase, p.done, p.total, p.speed, None);
    // Big files from a site that sends parts come down in pieces at once.
    let got = match crate::install::download_split(&client, &asset.browser_download_url, &asset.name, &dl_dir, job, cancel.clone(), &report).await? {
        Some(g) => g,
        None => crate::install::download(&client, &asset, &dl_dir, job, cancel, &report).await?,
    };
    let _cleared = Cleared([dl_dir, staging.clone()]);
    if sha256.is_some_and(|sum| sum != got.sha256) {
        return Err(Error::Msg(format!("{} isn't the file {} expected, so nothing was installed.", asset.name, m.name)));
    }
    tell("unpack", 0, 0, 0, None);
    let file = got.file.clone();
    if let Some(id) = updated {
        return crate::plugin_games::update(st, m, &id, file, staging, got.sha256, manifest).await.map_err(plain_unpack_error);
    }
    if let Some((g, target)) = into_game {
        tokio::task::spawn_blocking(move || {
            std::fs::create_dir_all(&target)?;
            crate::install::unpack_as_is(&file, &target, &staging)
        })
        .await
        .map_err(|e| Error::Msg(e.to_string()))??;
        return Ok(g);
    }
    let lib_dir = match dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => PathBuf::from(d),
        None => st.lib.lock().unwrap().settings.library_dir.clone(),
    };
    std::fs::create_dir_all(&lib_dir)?;
    let mut target = lib_dir.join(crate::library::folder_name(name));
    let mut n = 2;
    // Made in the same step that finds it free, so two downloads of one name never share a folder.
    while let Err(e) = std::fs::create_dir(&target) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(e.into());
        }
        target = lib_dir.join(format!("{}-{n}", crate::library::folder_name(name)));
        n += 1;
    }
    let t2 = target.clone();
    let unpacked = tokio::task::spawn_blocking(move || {
        let put = |mut files: Vec<PathBuf>| match &manifest {
            Some(bytes) => put_manifest(&t2, bytes, &mut files).map(|()| files).map_err(Error::from),
            None => Ok(files),
        };
        let done = crate::install::unpack(&file, &t2, &staging).and_then(put);
        if done.is_err() {
            // Without all of it the program can't be played, so the folder made for it goes again.
            let _ = std::fs::remove_dir_all(&t2);
        }
        done
    });
    let files = unpacked.await.map_err(|e| Error::Msg(e.to_string()))?.map_err(plain_unpack_error)?;
    crate::plugin_games::add_download(st, m, &target, name, igdb, kind, files, got.sha256)
}

/// An AppImage that won't unpack, said without the mark other code tells it by.
fn plain_unpack_error(e: Error) -> Error {
    match e.to_string().strip_prefix(crate::install::APPIMAGE_UNPACK) {
        Some(why) => Error::Msg(format!("Couldn't unpack it: {why}")),
        None => e,
    }
}

// ---------- serving a plugin's files ----------

/// The SDK every plugin page loads (/_sdk/rl.js): requests to the launcher's page.
pub const SDK: &str = r#"(() => {
  let n = 0;
  const wait = new Map(), ons = {};
  // A mod store's page (store API 1) answers the launcher's questions with the methods it serves.
  // One asked before the page called serve() waits for it. Only a code, a status and a site cross
  // back with a failure: the message stays in this page's log.
  let serving = null;
  const early = [];
  const answer = async (d) => {
    if (!serving) return early.push(d);
    const reply = (m) => parent.postMessage(Object.assign({ rl: 1, sn: d.sn }, m), '*');
    const f = Object.prototype.hasOwnProperty.call(serving, d.method) ? serving[d.method] : null;
    if (typeof f !== 'function') return reply({ ok: false, error: { code: 'unknown', status: 0, site: '' } });
    try { reply({ ok: true, value: await f(d.args || {}) }); } catch (err) {
      console.error(err);
      const msg = String((err && err.message) || err);
      const site = msg.startsWith('ASK_SITE|') ? msg.slice(9) : '';
      reply({ ok: false, error: { code: site ? 'site' : String((err && err.code) || ''), status: Number(err && err.status) || 0, site } });
    }
  };
  addEventListener('message', (e) => {
    if (e.source !== parent) return;
    const d = e.data || {};
    if (d.rl !== 1) return;
    if (d.n != null && wait.has(d.n)) { const [ok, no] = wait.get(d.n); wait.delete(d.n); d.ok ? ok(d.value) : no(new Error(d.error)); }
    else if (d.sn != null && d.method) answer(d);
    else if (d.event) (ons[d.event] || []).forEach((f) => { try { f(d.data); } catch (err) { console.error(err); } });
  });
  const call = (method, args) => new Promise((ok, no) => { const k = ++n; wait.set(k, [ok, no]); parent.postMessage({ rl: 1, n: k, call: method, args: args || {} }, '*'); });
  window.rl = Object.freeze({
    library: Object.freeze({ list: () => call('library.list'), addFolder: (folder, name, o) => call('library.addFolder', { folder, name, igdb: (o && o.igdb) || null }), files: (game, sub) => call('library.files', { game, sub: sub || '' }) }),
    net: Object.freeze({ fetch: (url, o) => call('net.fetch', Object.assign({ url }, o || {})) }),
    install: Object.freeze({
      zip: (url, name, o) => call('install.zip', { url, name, headers: (o && o.headers) || null, game: (o && o.game) || null, into: (o && o.into) || null, sha256: o && 'sha256' in o ? String(o.sha256) : null, manifest: (o && o.manifest) || null, igdb: (o && o.igdb) || null, update: !!(o && o.update) }),
      prefs: () => call('install.prefs'),
      chooseFolder: () => call('install.chooseFolder'),
      setAsk: (ask) => call('install.setAsk', { ask: !!ask }),
    }),
    openUrl: (url) => call('openUrl', { url: String(url) }),
    storage: Object.freeze({ get: (key) => call('storage.get', { key }), set: (key, value) => call('storage.set', { key, value }), all: () => call('storage.all') }),
    notify: (title, body) => call('notify', { title, body }),
    toast: (text) => call('toast', { text }),
    openGame: (id) => call('game.open', { id }),
    on: (event, f) => { (ons[event] = ons[event] || []).push(f); },
    info: () => call('info'),
    store: Object.freeze({ serve: (methods) => { serving = Object.assign({}, methods); early.splice(0).forEach(answer); } }),
  });
  call('ready').catch(() => {});
})();
"#;

/// What a plugin page may load and do: its own files, and nothing on the internet.
pub const PAGE_POLICY: &str = "default-src 'none'; script-src rlplug: http://rlplug.localhost 'unsafe-inline'; style-src rlplug: http://rlplug.localhost 'unsafe-inline'; img-src rlplug: http://rlplug.localhost data: blob:; font-src rlplug: http://rlplug.localhost data:; media-src rlplug: http://rlplug.localhost data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";

fn mime(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        _ => "application/octet-stream",
    }
}

/// A file in a plugin's own folder, never one a link leads to outside it.
pub(crate) fn plugin_file(dir: &Path, id: &str, rel: &str) -> Option<PathBuf> {
    if !good_id(id) || !good_rel(rel) {
        return None;
    }
    let base = root(dir).join(id).canonicalize().ok()?;
    let file = base.join(rel).canonicalize().ok()?;
    (file.starts_with(&base) && file.is_file()).then_some(file)
}

/// rlplug://localhost/<plugin>/<file>: a file of a plugin that's on.
pub fn serve(dir: &Path, path: &str) -> tauri::http::Response<Vec<u8>> {
    let bad = || tauri::http::Response::builder().status(404).body(Vec::new()).unwrap();
    let path = percent_decode(path.trim_start_matches('/'));
    if path == "_sdk/rl.js" {
        return tauri::http::Response::builder().header("Content-Type", "text/javascript; charset=utf-8").header("Cache-Control", "no-store").body(SDK.as_bytes().to_vec()).unwrap();
    }
    let Some((id, rel)) = path.split_once('/') else { return bad() };
    if allowed(dir, id, "").is_err() {
        return bad();
    }
    let Some(f) = plugin_file(dir, id, rel) else { return bad() };
    let Ok(bytes) = std::fs::read(&f) else { return bad() };
    tauri::http::Response::builder()
        .header("Content-Type", mime(&f))
        .header("Content-Security-Policy", PAGE_POLICY)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .body(bytes)
        .unwrap_or_else(|_| bad())
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m() -> Manifest {
        serde_json::from_value(json!({"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "permissions": ["network"], "sites": ["Example.com", "*.cdn.example.com"], "page": {"entry": "index.html"}})).unwrap()
    }

    /// The plugins kept in this repository (plugins/<id>/), which recomplauncher.com builds and signs.
    /// The files beside them (default.json, pulled.json) are lists the site reads.
    fn repo_plugins() -> Vec<PathBuf> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
        let mut all: Vec<PathBuf> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.is_dir()).collect();
        all.sort();
        all
    }

    fn repo_manifest(folder: &Path) -> Manifest {
        serde_json::from_slice(&std::fs::read(folder.join("plugin.json")).unwrap()).unwrap()
    }

    #[test]
    fn the_plugins_in_the_repo_pass_the_launchers_check() {
        for folder in repo_plugins() {
            let mut m = repo_manifest(&folder);
            assert_eq!(check(&mut m), Ok(()), "{}", folder.display());
        }
    }

    #[test]
    fn each_program_our_plugins_bring_says_whether_it_takes_reports() {
        for folder in repo_plugins() {
            let m = repo_manifest(&folder);
            for program in m.provides.iter().map(|p| &p["program"]).filter(|p| !p.is_null()) {
                assert!(program["no_reports"].is_boolean(), "{}: its program needs no_reports, true or false", m.id);
            }
        }
    }

    #[test]
    fn each_plugin_in_the_repo_sits_in_a_folder_named_for_its_id() {
        // The site refuses to build a plugin whose folder isn't its id.
        for folder in repo_plugins() {
            let m = repo_manifest(&folder);
            assert_eq!(folder.file_name().unwrap().to_str(), Some(m.id.as_str()));
        }
    }

    #[test]
    fn default_json_names_only_plugins_in_the_repo() {
        // The site marks these default in the list; an id with no folder would mark nothing.
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins/default.json");
        let ids: Vec<String> = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
        for id in ids {
            assert!(repo_plugins().iter().any(|f| f.ends_with(&id)), "{id}");
        }
    }

    #[test]
    fn the_files_each_plugin_in_the_repo_names_are_there() {
        for folder in repo_plugins() {
            let mut m = repo_manifest(&folder);
            check(&mut m).unwrap();
            let named = [Some(m.icon.as_str()), m.page.as_ref().map(|p| p.entry.as_str())];
            let stores = m.stores.iter().map(|s| Some(s.entry.as_str()));
            for f in named.into_iter().chain(stores).flatten().filter(|f| !f.is_empty()) {
                assert!(folder.join(f).is_file(), "{} names {f}", folder.display());
            }
        }
    }

    #[test]
    fn manifests_are_checked() {
        let mut a = m();
        assert!(check(&mut a).is_ok());
        assert_eq!(a.sites, vec!["*.cdn.example.com", "example.com"]);
        let mut b = m();
        b.id = "Bad Id".into();
        assert!(check(&mut b).is_err());
        let mut c = m();
        c.permissions.push("files.everything".into());
        assert!(check(&mut c).is_err());
        let mut d = m();
        d.sites = vec!["https://example.com/x".into()];
        assert!(check(&mut d).is_err());
        let mut e = m();
        e.sites.clear();
        assert!(check(&mut e).is_err());
        let mut f = m();
        f.page = Some(Page { entry: "../../secret.html".into(), ..Default::default() });
        assert!(check(&mut f).is_err());
    }

    #[test]
    fn mod_folders_stay_inside_the_game() {
        assert_eq!(sub_folder("").unwrap(), PathBuf::new());
        assert_eq!(sub_folder("mods/textures").unwrap(), PathBuf::from("mods").join("textures"));
        assert_eq!(sub_folder("\\mods\\hd\\").unwrap(), PathBuf::from("mods").join("hd"));
        for bad in ["..", "mods/../..", "C:", "c:/x", "a/b/c/d/e", "x.", "a|b"] {
            assert!(sub_folder(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn sites_match_only_what_was_listed() {
        assert!(site_matches("example.com", "example.com"));
        assert!(!site_matches("example.com", "evil-example.com"));
        assert!(!site_matches("example.com", "a.example.com"));
        assert!(site_matches("*.example.com", "a.example.com"));
        assert!(site_matches("*.example.com", "example.com"));
        assert!(!site_matches("*.example.com", "example.com.evil.net"));
    }

    #[test]
    fn redirects_stay_on_the_sites_a_plugin_lists() {
        let d = std::env::temp_dir().join(format!("rl-plug-r-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut man = m();
        check(&mut man).unwrap();
        let mut s = Saved::default();
        s.plugins.insert("example-tools".into(), Entry { enabled: true, sites: vec!["example.com".into()], installed_at: 1, ..Default::default() });
        store(&d, &s);
        let u = |x: &str| reqwest::Url::parse(x).unwrap();
        assert!(check_redirect(&d, &man, u("https://example.com/b"), false).is_ok());
        // The site's own servers (a subdomain of one the player allowed, and listed).
        assert!(check_redirect(&d, &man, u("https://dl1.cdn.example.com/f.zip"), false).is_ok());
        // Somewhere it didn't list, or not https.
        assert!(check_redirect(&d, &man, u("https://evil.net/f.zip"), false).unwrap_err().to_string().contains("didn't list"));
        assert!(check_redirect(&d, &man, u("http://example.com/f.zip"), false).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn plugin_files_stay_inside_the_plugin() {
        assert!(good_rel("index.html"));
        assert!(good_rel("img/icon.svg"));
        assert!(!good_rel("../x"));
        assert!(!good_rel("a/../../x"));
        assert!(!good_rel("/etc/passwd"));
        assert!(!good_rel("C:/x"));
        assert!(!good_rel("a\\b"));
        assert_eq!(percent_decode("my-plugin/a%20b.html"), "my-plugin/a b.html");
    }

    #[test]
    fn a_package_installs_and_is_served_only_when_on() {
        let d = std::env::temp_dir().join(format!("rl-plug-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let pkg = d.join("x.rlplugin");
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(&pkg).unwrap());
            let o = zip::write::SimpleFileOptions::default();
            z.start_file("example-tools/plugin.json", o).unwrap();
            std::io::Write::write_all(&mut z, serde_json::to_string(&m()).unwrap().as_bytes()).unwrap();
            z.start_file("example-tools/index.html", o).unwrap();
            std::io::Write::write_all(&mut z, b"<h1>hi</h1>").unwrap();
            z.finish().unwrap();
        }
        let (_, man, base, _) = open_package(&pkg).unwrap();
        assert_eq!(man.id, "example-tools");
        assert_eq!(base, "example-tools/");
        // Installed by hand the way plugin_install does it, then served.
        let target = root(&d).join("example-tools");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("plugin.json"), serde_json::to_vec(&man).unwrap()).unwrap();
        std::fs::write(target.join("index.html"), b"<h1>hi</h1>").unwrap();
        let mut s = Saved::default();
        s.plugins.insert("example-tools".into(), Entry::default());
        store(&d, &s);
        assert_eq!(serve(&d, "/example-tools/index.html").status(), 404);
        s.plugins.get_mut("example-tools").unwrap().enabled = true;
        store(&d, &s);
        let r = serve(&d, "/example-tools/index.html");
        assert_eq!(r.status(), 200);
        assert!(r.headers()["Content-Security-Policy"].to_str().unwrap().contains("connect-src 'none'"));
        assert_eq!(serve(&d, "/example-tools/../plugins.json").status(), 404);
        s.all_off = true;
        store(&d, &s);
        assert_eq!(serve(&d, "/example-tools/index.html").status(), 404);
        let _ = std::fs::remove_dir_all(&d);
    }

    // A temporary folder of its own for each test, and a plugin file in it with this plugin.json.
    fn package(name: &str, plugin_json: &str) -> (PathBuf, PathBuf) {
        let d = std::env::temp_dir().join(format!("rl-plug-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let pkg = d.join("x.rlplugin");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&pkg).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        z.start_file("example-tools/plugin.json", o).unwrap();
        std::io::Write::write_all(&mut z, plugin_json.as_bytes()).unwrap();
        z.start_file("example-tools/index.html", o).unwrap();
        std::io::Write::write_all(&mut z, b"<h1>hi</h1>").unwrap();
        z.finish().unwrap();
        (d, pkg)
    }

    const NEWER_FIELDS: &str = "{\n  \"id\": \"example-tools\",\n  \"name\": \"Example Tools\",\n  \"version\": \"1.0.0\",\n  \"page\": {\"entry\": \"index.html\", \"later\": true},\n  \"provides\": [{\"kind\": \"theme\", \"api\": 1}]\n}\n";

    #[test]
    fn an_installed_plugin_json_is_kept_byte_for_byte() {
        let (d, pkg) = package("keep", NEWER_FIELDS);
        unpack(&d, &pkg, false).unwrap();
        let kept = std::fs::read_to_string(root(&d).join("example-tools").join("plugin.json")).unwrap();
        assert_eq!(kept, NEWER_FIELDS);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_with_fields_the_launcher_does_not_know_still_reads() {
        let (d, pkg) = package("reads", NEWER_FIELDS);
        unpack(&d, &pkg, false).unwrap();
        let m = manifest(&d, "example-tools").unwrap();
        assert_eq!(m.name, "Example Tools");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_kept_plugin_json_is_checked_again_when_read() {
        // Sites without a permission to connect are dropped by check(): reading the kept file has to
        // drop them too.
        let json = r#"{"id": "example-tools", "name": " Example Tools ", "version": "1.0.0", "sites": ["example.com"]}"#;
        let (d, pkg) = package("recheck", json);
        unpack(&d, &pkg, false).unwrap();
        let m = manifest(&d, "example-tools").unwrap();
        assert_eq!(m.name, "Example Tools");
        assert!(m.sites.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_for_a_newer_launcher_is_refused() {
        let json = r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "min_launcher": "999.0.0"}"#;
        let (d, pkg) = package("newer", json);
        let why = unpack(&d, &pkg, false).unwrap_err().to_string();
        assert_eq!(why, "It needs a newer version of RecompLauncher. Update the launcher, then install it again.");
        assert!(!root(&d).join("example-tools").exists());
        let _ = std::fs::remove_dir_all(&d);
        // A beta comes before its full release: "0.95.0" is newer than "0.95.0-beta.2".
        let Some((release, _)) = env!("CARGO_PKG_VERSION").split_once('-') else { return };
        let json = json!({"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "min_launcher": release}).to_string();
        let (d, pkg) = package("newer-release", &json);
        assert!(unpack(&d, &pkg, false).is_err(), "min_launcher {release:?} was accepted by a beta");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_json_naming_another_plugin_is_not_read() {
        let d = std::env::temp_dir().join(format!("rl-plug-other-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let folder = root(&d).join("a-plugin");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("plugin.json"), r#"{"id": "b-plugin", "name": "B", "version": "1.0.0"}"#).unwrap();
        assert!(manifest(&d, "a-plugin").is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_second_plugin_json_on_the_same_path_cannot_replace_the_checked_one() {
        let d = std::env::temp_dir().join(format!("rl-plug-twin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let pkg = d.join("x.rlplugin");
        let shown = r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#;
        let sneaked = r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "permissions": ["library.read"]}"#;
        let mut z = zip::ZipWriter::new(std::fs::File::create(&pkg).unwrap());
        let o = zip::write::SimpleFileOptions::default();
        z.start_file("example-tools/plugin.json", o).unwrap();
        std::io::Write::write_all(&mut z, shown.as_bytes()).unwrap();
        z.start_file("example-tools/./plugin.json", o).unwrap();
        std::io::Write::write_all(&mut z, sneaked.as_bytes()).unwrap();
        z.finish().unwrap();
        unpack(&d, &pkg, false).unwrap();
        let kept = std::fs::read_to_string(root(&d).join("example-tools").join("plugin.json")).unwrap();
        assert_eq!(kept, shown);
        assert!(manifest(&d, "example-tools").unwrap().permissions.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    fn with_platforms(platforms: Value) -> Result<Manifest, String> {
        let json = json!({"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "platforms": platforms}).to_string();
        let mut m: Manifest = serde_json::from_str(&json).map_err(|e| e.to_string())?;
        check(&mut m)?;
        Ok(m)
    }

    #[test]
    fn a_system_the_launcher_doesnt_know_is_refused() {
        assert!(with_platforms(json!(["freebsd"])).is_err());
    }

    #[test]
    fn a_processor_the_launcher_doesnt_know_is_refused() {
        assert!(with_platforms(json!(["windows-arm"])).is_err());
    }

    #[test]
    fn a_system_in_capitals_is_refused() {
        assert!(with_platforms(json!(["Linux"])).is_err());
    }

    #[test]
    fn platforms_that_arent_a_list_are_refused() {
        assert!(with_platforms(json!("linux")).is_err());
    }

    #[test]
    fn known_systems_are_taken_sorted_once_each() {
        let m = with_platforms(json!(["macos-aarch64", "linux", "windows-x86_64", "linux"])).unwrap();
        assert_eq!(m.platforms, vec!["linux", "macos-aarch64", "windows-x86_64"]);
    }

    #[test]
    fn a_plugin_naming_no_system_runs_everywhere() {
        assert!(runs_on(&[], "linux", "x86_64"));
    }

    #[test]
    fn a_plugin_naming_a_system_runs_there_on_any_processor() {
        assert!(runs_on(&["linux".into()], "linux", "aarch64"));
    }

    #[test]
    fn a_plugin_naming_a_processor_runs_only_on_it() {
        let apple = vec!["macos-aarch64".to_string()];
        assert!(runs_on(&apple, "macos", "aarch64"));
        assert!(!runs_on(&apple, "macos", "x86_64"));
    }

    #[test]
    fn a_plugin_naming_other_systems_doesnt_run_here() {
        assert!(!runs_on(&["windows".into()], "linux", "x86_64"));
    }

    #[test]
    fn one_of_our_ids_comes_only_from_the_list() {
        assert!(from_list_only("gamebanana", &["gamebanana", "thunderstore"], None));
    }

    #[test]
    fn an_id_the_signed_list_names_comes_only_from_the_list() {
        // The next plugin of ours, listed before this launcher was built with it.
        let list: crate::get_plugins::List = serde_json::from_value(json!({"plugins": [{"id": "emulator"}]})).unwrap();
        assert!(from_list_only("emulator", &[], Some(&list)));
    }

    #[test]
    fn an_id_neither_ours_nor_listed_can_come_from_a_file() {
        let list: crate::get_plugins::List = serde_json::from_value(json!({"plugins": [{"id": "emulator"}]})).unwrap();
        assert!(!from_list_only("example-tools", &["gamebanana"], Some(&list)));
    }

    #[test]
    fn our_ids_are_the_folders_in_plugins() {
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
        let found = std::fs::read_dir(folder).map(|d| d.flatten().collect::<Vec<_>>()).unwrap_or_default();
        let with_manifest = found.iter().filter(|e| e.path().join("plugin.json").is_file());
        let mut ids: Vec<String> = with_manifest.map(|e| e.file_name().to_string_lossy().to_string()).collect();
        ids.sort();
        assert_eq!(OURS, ids.iter().map(String::as_str).collect::<Vec<_>>());
    }

    #[test]
    fn a_file_for_another_system_is_refused() {
        let other = if cfg!(windows) { "linux" } else { "windows" };
        let json = json!({"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "platforms": [other]}).to_string();
        let (d, pkg) = package("elsewhere", &json);
        assert_eq!(open_file(&d, &pkg).unwrap_err().to_string(), NOT_FOR_HERE);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Example Tools installed from its file and turned on.
    fn installed_on(name: &str) -> PathBuf {
        let (d, pkg) = package(name, r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        installed(&d, &pkg).unwrap();
        set_enabled(&d, "example-tools", true).unwrap();
        d
    }

    #[test]
    fn a_pulled_version_is_turned_off() {
        let d = installed_on("pulled-off");
        assert_eq!(turn_off_pulled(&d, |_, v| v == "1.0.0"), vec!["example-tools"]);
        assert!(!state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_pulled_version_turned_on_again_stays_on() {
        let d = installed_on("pulled-on-again");
        turn_off_pulled(&d, |_, v| v == "1.0.0");
        set_enabled(&d, "example-tools", true).unwrap();
        assert!(turn_off_pulled(&d, |_, v| v == "1.0.0").is_empty());
        assert!(state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Example Tools 1.0.0 turned off by a pull, changed by `then`, and updated to 1.1.0. Whether it's on.
    fn on_after_pull_and_update(name: &str, was_on: bool, then: impl Fn(&Path)) -> bool {
        let d = installed_on(name);
        set_enabled(&d, "example-tools", was_on).unwrap();
        turn_off_pulled(&d, |_, v| v == "1.0.0");
        then(&d);
        update_to_1_1(&d, name, Why::AutoUpdate).unwrap();
        let on = state_for_test(&d, "example-tools").0;
        let _ = std::fs::remove_dir_all(&d);
        on
    }

    /// Example Tools 1.1.0 from the list, over the one installed.
    fn update_to_1_1(d: &Path, name: &str, why: Why) -> Res<Manifest> {
        let (from, pkg) = package(&format!("{name}-1-1"), r#"{"id": "example-tools", "name": "Example Tools", "version": "1.1.0"}"#);
        let want = Expected { id: "example-tools", version: "1.1.0", permissions: &[], sites: &[], why };
        let got = install_listed(d, &pkg, &want);
        let _ = std::fs::remove_dir_all(&from);
        got
    }

    #[test]
    fn an_update_turns_a_plugin_the_pull_turned_off_back_on() {
        assert!(on_after_pull_and_update("pull-back-on", true, |_| ()));
    }

    #[test]
    fn an_update_by_hand_turns_a_plugin_the_pull_turned_off_back_on() {
        let d = installed_on("pull-by-hand");
        turn_off_pulled(&d, |_, v| v == "1.0.0");
        update_to_1_1(&d, "pull-by-hand", Why::Update).unwrap();
        assert!(state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_update_that_went_in_but_wasnt_saved_turns_the_plugin_back_on_at_the_next_read() {
        let d = installed_on("pull-unsaved");
        turn_off_pulled(&d, |_, v| v == "1.0.0");
        // The new files are in, and plugins.json is still as the pull left it.
        std::fs::write(root(&d).join("example-tools/plugin.json"), r#"{"id": "example-tools", "name": "Example Tools", "version": "1.1.0"}"#).unwrap();
        assert_eq!(turn_off_pulled(&d, |_, v| v == "1.0.0"), vec!["example-tools"]);
        assert!(state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_pulled_plugin_stays_off_while_the_pulled_version_is_the_one_installed() {
        let d = installed_on("pull-still-there");
        turn_off_pulled(&d, |_, v| v == "1.0.0");
        assert!(turn_off_pulled(&d, |_, v| v == "1.0.0").is_empty());
        assert!(!state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_that_was_off_before_the_pull_stays_off_after_the_update() {
        assert!(!on_after_pull_and_update("pull-was-off", false, |_| ()));
    }

    #[test]
    fn a_plugin_the_player_turned_off_after_the_pull_stays_off_after_the_update() {
        assert!(!on_after_pull_and_update("pull-then-off", true, |d| {
            set_enabled(d, "example-tools", true).unwrap();
            set_enabled(d, "example-tools", false).unwrap();
        }));
    }

    #[test]
    fn all_off_still_wins_after_an_update_over_a_pulled_version() {
        let d = installed_on("pull-all-off");
        turn_off_pulled(&d, |_, v| v == "1.0.0");
        set_all_off(&d, true).unwrap();
        update_to_1_1(&d, "pull-all-off", Why::AutoUpdate).unwrap();
        assert!(load(&d).all_off);
        assert_eq!(serve(&d, "/example-tools/index.html").status(), 404);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_automatic_update_keeps_a_plugin_the_player_turned_off_off() {
        let d = installed_on("auto-stays-off");
        set_enabled(&d, "example-tools", false).unwrap();
        update_to_1_1(&d, "auto-stays-off", Why::AutoUpdate).unwrap();
        assert!(!state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_automatic_update_waits_while_the_plugin_downloads_something() {
        // An id of its own: what's in use is kept for the whole launcher, not for one folder.
        let (d, pkg) = package("auto-in-use", r#"{"id": "busy-tools", "name": "Busy Tools", "version": "1.1.0"}"#);
        placed(&d, "busy-tools", r#"{"id": "busy-tools", "name": "Busy Tools", "version": "1.0.0"}"#, &[]);
        let want = Expected { id: "busy-tools", version: "1.1.0", permissions: &[], sites: &[], why: Why::AutoUpdate };
        let using = Downloading::for_plugin("busy-tools");
        // A disk error, the kind that's tried again.
        assert!(matches!(install_listed(&d, &pkg, &want), Err(Error::Io(_))));
        assert_eq!(manifest(&d, "busy-tools").unwrap().version, "1.0.0");
        assert!(!root(&d).join(".busy-tools.new").exists());
        drop(using);
        install_listed(&d, &pkg, &want).unwrap();
        assert_eq!(manifest(&d, "busy-tools").unwrap().version, "1.1.0");
        let _ = std::fs::remove_dir_all(&d);
    }

    // The only test that says which pages are open: that list is the whole launcher's.
    #[test]
    fn a_plugin_is_in_use_while_its_page_is_open() {
        assert!(!set_open(vec!["open-tools".into()]));
        assert!(in_use("open-tools"));
        assert!(set_open(vec![]));
        assert!(!in_use("open-tools"));
    }

    #[test]
    fn a_new_folder_that_cant_be_put_in_place_leaves_the_old_plugin_working() {
        let d = installed_on("swap-fails");
        let target = root(&d).join("example-tools");
        // No new folder there, so putting it in place fails after the old one moved aside.
        assert!(swap_in(&root(&d).join("missing"), &target, &aside(&d, "example-tools")).is_err());
        assert_eq!(manifest(&d, "example-tools").unwrap().version, "1.0.0");
        assert_eq!(serve(&d, "/example-tools/index.html").status(), 200);
        assert!(!aside(&d, "example-tools").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(windows)]
    #[test]
    fn an_update_while_windows_holds_a_file_open_leaves_the_old_plugin_whole() {
        let d = installed_on("held-open");
        let held = std::fs::File::open(root(&d).join("example-tools").join("index.html")).unwrap();
        assert!(update_to_1_1(&d, "held-open", Why::AutoUpdate).is_err());
        assert_eq!(serve(&d, "/example-tools/index.html").status(), 200);
        drop(held);
        update_to_1_1(&d, "held-open", Why::AutoUpdate).unwrap();
        assert_eq!(manifest(&d, "example-tools").unwrap().version, "1.1.0");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_left_aside_by_a_launcher_closed_halfway_is_put_back() {
        let d = installed_on("left-aside");
        std::fs::rename(root(&d).join("example-tools"), aside(&d, "example-tools")).unwrap();
        restore_aside(&d);
        assert_eq!(serve(&d, "/example-tools/index.html").status(), 200);
        assert!(!aside(&d, "example-tools").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_old_folder_left_after_the_new_one_came_in_is_deleted() {
        let d = installed_on("left-old");
        std::fs::create_dir_all(aside(&d, "example-tools")).unwrap();
        restore_aside(&d);
        assert!(!aside(&d, "example-tools").exists());
        assert_eq!(manifest(&d, "example-tools").unwrap().version, "1.0.0");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Example Tools as a default plugin from the list: installed, turned on and offered in one write.
    fn offered_from_list(name: &str, all_off: bool) -> PathBuf {
        let (d, pkg) = package(name, r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        set_all_off(&d, all_off).unwrap();
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &[], sites: &[], why: Why::Offer };
        install_listed(&d, &pkg, &want).unwrap();
        d
    }

    #[test]
    fn a_default_plugin_just_installed_is_turned_on() {
        let d = offered_from_list("default-on", false);
        assert!(state_for_test(&d, "example-tools").0);
        assert_eq!(offered(&d), vec!["example-tools"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_default_plugin_installed_while_all_off_stays_off() {
        let d = offered_from_list("default-all-off", true);
        assert!(!state_for_test(&d, "example-tools").0);
        assert_eq!(offered(&d), vec!["example-tools"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_default_plugin_already_there_keeps_its_off() {
        let (d, pkg) = package("default-kept-off", r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        installed(&d, &pkg).unwrap();
        mark_offered(&d, "example-tools");
        assert!(!state_for_test(&d, "example-tools").0);
        assert_eq!(offered(&d), vec!["example-tools"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn removing_a_plugin_keeps_it_offered() {
        let d = installed_on("removed-offered");
        mark_offered(&d, "example-tools");
        remove(&d, "example-tools").unwrap();
        assert_eq!(offered(&d), vec!["example-tools"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn plugins_turned_on_while_pulled_versions_are_checked_all_stay_on() {
        // Presses in the window and a catalog read write plugins.json at the same time. Each plugin
        // is turned off and on in turn, ending on, so a write from a stale read would turn one off.
        let (d, _) = package("many-writers", r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        let ids: Vec<String> = (0..8).map(|i| format!("plugin-{i}")).collect();
        let mut s = Saved::default();
        for id in &ids {
            s.plugins.insert(id.clone(), Entry::default());
        }
        store(&d, &s);
        let start = std::sync::Barrier::new(ids.len() + 1);
        let done = std::sync::atomic::AtomicUsize::new(0);
        std::thread::scope(|t| {
            for id in &ids {
                let (d, start, done) = (&d, &start, &done);
                t.spawn(move || {
                    start.wait();
                    for round in 0..30 {
                        let _ = set_enabled(d, id, round % 2 == 1);
                    }
                    done.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                });
            }
            t.spawn(|| {
                start.wait();
                while done.load(std::sync::atomic::Ordering::SeqCst) < ids.len() {
                    turn_off_pulled(&d, |_, _| false);
                }
            });
        });
        let off: Vec<&String> = ids.iter().filter(|id| !state_for_test(&d, id).0).collect();
        assert!(off.is_empty(), "turned off by another write: {off:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_from_the_list_gets_its_sites_allowed_as_listed() {
        let json = r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "permissions": ["network"], "sites": ["*.example.com", "other.net"]}"#;
        let (d, pkg) = package("listed-sites", json);
        let (perms, sites) = (vec!["network".to_string()], vec!["*.example.com".to_string(), "other.net".to_string()]);
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &perms, sites: &sites, why: Why::Install };
        install_listed(&d, &pkg, &want).unwrap();
        assert_eq!(state_for_test(&d, "example-tools").1, vec!["*.example.com", "other.net"]);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_from_the_list_reaches_a_subdomain_of_its_site_without_asking() {
        // Thunderstore's files come from gcdn.thunderstore.io; its store page runs out of sight.
        let json = r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "permissions": ["network"], "sites": ["*.thunderstore.io"]}"#;
        let (d, pkg) = package("listed-subdomain", json);
        let (perms, sites) = (vec!["network".to_string()], vec!["*.thunderstore.io".to_string()]);
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &perms, sites: &sites, why: Why::Install };
        let m = install_listed(&d, &pkg, &want).unwrap();
        assert!(check_url(&d, &m, "https://gcdn.thunderstore.io/live/repository/packages/a.zip").is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_site_allowed_from_a_prompt_doesnt_cover_its_subdomains() {
        let json = r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "permissions": ["network"], "sites": ["*.example.com"]}"#;
        let (d, pkg) = package("prompt-exact", json);
        let m = installed(&d, &pkg).unwrap();
        let mut s = load(&d);
        s.plugins.get_mut("example-tools").unwrap().sites = vec!["api.example.com".into()];
        store(&d, &s);
        assert!(check_url(&d, &m, "https://api.example.com/x").is_ok());
        let asked = check_url(&d, &m, "https://cdn.api.example.com/x").unwrap_err().to_string();
        assert_eq!(asked, "ASK_SITE|cdn.api.example.com");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_zip_whose_plugin_json_isnt_what_the_list_says_is_refused() {
        let (d, pkg) = package("listed-other", r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.1"}"#);
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &[], sites: &[], why: Why::Install };
        assert_eq!(install_listed(&d, &pkg, &want).unwrap_err().to_string(), LIST_MISMATCH);
        assert!(manifest(&d, "example-tools").is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Example Tools installed with Get from the list, not as a default plugin.
    fn got_from_list(name: &str, all_off: bool) -> PathBuf {
        let (d, pkg) = package(name, r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        set_all_off(&d, all_off).unwrap();
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &[], sites: &[], why: Why::Install };
        install_listed(&d, &pkg, &want).unwrap();
        d
    }

    #[test]
    fn a_plugin_got_from_the_list_starts_on() {
        let d = got_from_list("listed-on", false);
        assert!(state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_got_from_the_list_while_all_off_stays_off() {
        let d = got_from_list("listed-all-off", true);
        assert!(!state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_got_from_the_list_isnt_counted_as_offered() {
        let d = got_from_list("listed-not-offered", false);
        assert!(offered(&d).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_update_from_the_list_keeps_a_plugin_off() {
        let (d, pkg) = package("listed-update-off", r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        installed(&d, &pkg).unwrap();
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &[], sites: &[], why: Why::Install };
        install_listed(&d, &pkg, &want).unwrap();
        assert!(!state_for_test(&d, "example-tools").0);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn with_provides(id: &str, extra: Value) -> Result<Manifest, String> {
        let mut v = json!({"id": id, "name": "Store", "version": "1.0.0", "permissions": ["network"], "sites": ["*.example.com"]});
        v["provides"] = extra;
        let mut m: Manifest = serde_json::from_value(v).unwrap();
        check(&mut m).map(|_| m)
    }

    #[test]
    fn a_plugin_can_add_a_mod_store() {
        let m = with_provides("example-store", json!([{"kind": "mod-store", "api": 1, "store": "example-store", "entry": "store.html"}])).unwrap();
        assert_eq!(m.stores, vec![ModStore { store: "example-store".into(), entry: "store.html".into() }]);
    }

    #[test]
    fn a_kind_the_launcher_doesnt_know_is_left_out() {
        let m = with_provides("example-store", json!([{"kind": "theme", "colors": {"a": 1}}])).unwrap();
        assert!(m.stores.is_empty());
    }

    #[test]
    fn a_mod_store_for_a_newer_store_api_is_left_out() {
        let m = with_provides("example-store", json!([{"kind": "mod-store", "api": 2, "store": "example-store", "entry": "store.html"}])).unwrap();
        assert!(m.stores.is_empty());
    }

    #[test]
    fn a_mod_store_with_a_bad_name_is_refused() {
        let err = with_provides("example-store", json!([{"kind": "mod-store", "api": 1, "store": "Bad Name", "entry": "store.html"}])).unwrap_err();
        assert_eq!(err, STORE_NAME);
    }

    #[test]
    fn a_mod_store_page_outside_the_plugin_is_refused() {
        let err = with_provides("example-store", json!([{"kind": "mod-store", "api": 1, "store": "example-store", "entry": "../x.html"}])).unwrap_err();
        assert_eq!(err, STORE_PAGE);
    }

    #[test]
    fn only_our_plugin_can_add_our_store() {
        let err = with_provides("not-gamebanana", json!([{"kind": "mod-store", "api": 1, "store": "gamebanana", "entry": "store.html"}])).unwrap_err();
        assert_eq!(err, STORE_OURS);
    }

    #[test]
    fn a_mod_store_without_the_network_is_refused() {
        let v = json!({"id": "example-store", "name": "Store", "version": "1.0.0", "provides": [{"kind": "mod-store", "api": 1, "store": "example-store", "entry": "store.html"}]});
        let mut m: Manifest = serde_json::from_value(v).unwrap();
        assert_eq!(check(&mut m).unwrap_err(), STORE_OFFLINE);
    }

    #[test]
    fn a_second_plugin_for_an_installed_store_isnt_installed() {
        let provides = r#""permissions": ["network"], "sites": ["*.example.com"], "provides": [{"kind": "mod-store", "api": 1, "store": "example-store", "entry": "index.html"}]"#;
        let first = format!(r#"{{"id": "example-store", "name": "Store", "version": "1.0.0", {provides}}}"#);
        let (d, pkg) = package("store-taken", &first);
        installed(&d, &pkg).unwrap();
        let second = format!(r#"{{"id": "other-store", "name": "Other", "version": "1.0.0", {provides}}}"#);
        let (d2, pkg2) = package("store-taken-2", &second);
        assert_eq!(installed(&d, &pkg2).unwrap_err().to_string(), STORE_TAKEN);
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&d2);
    }

    #[test]
    fn a_store_plugin_updates_over_itself() {
        let json = r#"{"id": "example-store", "name": "Store", "version": "1.0.0", "permissions": ["network"], "sites": ["*.example.com"], "provides": [{"kind": "mod-store", "api": 1, "store": "example-store", "entry": "index.html"}]}"#;
        let (d, pkg) = package("store-update", json);
        installed(&d, &pkg).unwrap();
        assert!(installed(&d, &pkg).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_mod_store_whose_page_isnt_in_the_plugin_is_refused() {
        let json = r#"{"id": "example-store", "name": "Store", "version": "1.0.0", "permissions": ["network"], "sites": ["*.example.com"], "provides": [{"kind": "mod-store", "api": 1, "store": "example-store", "entry": "store.html"}]}"#;
        let (d, pkg) = package("store-no-page", json);
        assert_eq!(installed(&d, &pkg).unwrap_err().to_string(), STORE_PAGE);
        assert!(manifest(&d, "example-store").is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_long_storage_key_reads_back_and_goes_again() {
        let d = std::env::temp_dir().join(format!("rl-plug-long-key-{}", std::process::id()));
        let (file, key) = (d.join("notes.json"), "k".repeat(300));
        let kept = || serde_json::from_slice::<Value>(&std::fs::read(&file).unwrap()).unwrap();
        keep(&file, key.clone(), json!("a note")).unwrap();
        assert_eq!(kept()[&key], "a note");
        keep(&file, key, Value::Null).unwrap();
        assert_eq!(kept(), json!({}));
        let _ = std::fs::remove_dir_all(&d);
    }

    // A plugin put in place by hand, as a launcher without today's checks could have left it.
    fn placed(d: &Path, id: &str, json: &str, files: &[&str]) {
        let folder = root(d).join(id);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("plugin.json"), json).unwrap();
        for f in files {
            std::fs::write(folder.join(f), "").unwrap();
        }
        change(d, |s| s.plugins.insert(id.into(), Entry::default())).unwrap();
    }

    fn store_json(id: &str) -> String {
        format!(r#"{{"id": "{id}", "name": "Store", "version": "1.0.0", "permissions": ["network"], "sites": ["*.example.com"], "provides": [{{"kind": "mod-store", "api": 1, "store": "example-store", "entry": "store.html"}}]}}"#)
    }

    #[test]
    fn an_installed_store_without_its_page_doesnt_keep_the_store() {
        let d = std::env::temp_dir().join(format!("rl-plug-store-nopage-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        placed(&d, "example-store", &store_json("example-store"), &[]);
        assert!(manifest(&d, "example-store").unwrap().stores.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_store_whose_page_is_gone_doesnt_block_another_plugin_for_it() {
        let d = std::env::temp_dir().join(format!("rl-plug-store-stale-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        placed(&d, "example-store", &store_json("example-store"), &[]);
        let (d2, pkg) = package("store-stale-2", &store_json("other-store").replace("store.html", "index.html"));
        assert!(installed(&d, &pkg).is_ok());
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&d2);
    }

    #[test]
    fn two_installed_plugins_for_one_store_leave_it_to_the_first_by_id() {
        let d = std::env::temp_dir().join(format!("rl-plug-store-two-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        placed(&d, "b-store", &store_json("b-store"), &["store.html"]);
        placed(&d, "a-store", &store_json("a-store"), &["store.html"]);
        let rows = installed_list(&d)["plugins"].clone();
        assert_eq!(rows[0]["manifest"]["id"], "a-store");
        assert_eq!(rows[0]["manifest"]["stores"][0]["store"], "example-store");
        assert_eq!(rows[1]["manifest"]["stores"], json!([]));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_site_that_never_answers_is_given_up_on_long_before_the_whole_download() {
        // Taken but silent: the connection opens, and no answer comes.
        let silent = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let u = format!("http://{}/a.zip", silent.local_addr().unwrap()).parse().unwrap();
        let limits = Limits { start: std::time::Duration::from_millis(200), whole: std::time::Duration::from_secs(20) };
        let started = std::time::Instant::now();
        let (plugin, client) = (m(), client_for(&BTreeMap::new()).unwrap());
        let asked = send(Path::new(""), &plugin, &client, reqwest::Method::GET, u, None, limits, false);
        let said = tauri::async_runtime::block_on(asked).unwrap_err().to_string();
        assert_eq!(said, "A site took too long to answer. Try again in a minute.");
        assert!(started.elapsed() < std::time::Duration::from_secs(10));
    }

    /// What store_download says for this plugin and store, before it would reach any site.
    fn download_refusal(d: &Path, store: &str) -> String {
        let asked = store_download(d, "example-store", store, "https://files.example.com/a.zip", std::time::Duration::from_secs(5));
        tauri::async_runtime::block_on(asked).unwrap_err().to_string()
    }

    #[test]
    fn a_store_plugin_that_is_off_downloads_nothing() {
        let d = std::env::temp_dir().join(format!("rl-plug-dl-off-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        placed(&d, "example-store", &store_json("example-store"), &["store.html"]);
        assert_eq!(download_refusal(&d, "example-store"), "That plugin is off.");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_downloads_nothing_for_a_store_it_doesnt_add() {
        let d = std::env::temp_dir().join(format!("rl-plug-dl-other-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        placed(&d, "example-store", &store_json("example-store"), &["store.html"]);
        change(&d, |s| s.plugins.get_mut("example-store").map(|e| e.enabled = true)).unwrap();
        assert_eq!(download_refusal(&d, "thunderstore"), "That plugin doesn't add that mod store.");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugins_own_program_may_come_from_another_site_it_lists_without_a_question() {
        let d = std::env::temp_dir().join(format!("rl-plug-said-{}", std::process::id()));
        let man = Manifest { sites: vec!["example.com".into(), "files.example.net".into()], ..m() };
        let to = |url: &str, said| check_redirect(&d, &man, reqwest::Url::parse(url).unwrap(), said);
        assert!(to("https://files.example.net/emu.7z", false).unwrap_err().to_string().starts_with("ASK_SITE|"));
        assert!(to("https://files.example.net/emu.7z", true).is_ok());
        assert!(to("https://evil.net/emu.7z", true).is_err());
    }

    #[test]
    fn a_redirect_with_a_port_or_a_sign_in_is_refused() {
        let d = std::env::temp_dir().join(format!("rl-plug-r-plain-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let mut man = m();
        check(&mut man).unwrap();
        let mut s = Saved::default();
        s.plugins.insert("example-tools".into(), Entry { enabled: true, sites: vec!["example.com".into()], installed_at: 1, ..Default::default() });
        store(&d, &s);
        let u = |x: &str| reqwest::Url::parse(x).unwrap();
        assert!(check_redirect(&d, &man, u("https://example.com:8443/f.zip"), false).is_err());
        assert!(check_redirect(&d, &man, u("https://me:pw@example.com/f.zip"), false).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_installed_plugin_with_a_bad_mod_store_still_shows_without_it() {
        // Put in place before the store checks existed: another plugin's store name.
        let json = r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "permissions": ["network"], "sites": ["*.example.com"], "provides": [{"kind": "mod-store", "api": 1, "store": "gamebanana", "entry": "index.html"}]}"#;
        let d = std::env::temp_dir().join(format!("rl-plug-bad-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(root(&d).join("example-tools")).unwrap();
        std::fs::write(root(&d).join("example-tools").join("plugin.json"), json).unwrap();
        change(&d, |s| s.plugins.insert("example-tools".into(), Entry::default())).unwrap();
        let rows = installed_list(&d)["plugins"].clone();
        assert_eq!(rows[0]["manifest"]["id"], "example-tools");
        assert_eq!(rows[0]["manifest"]["stores"], json!([]));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn listed_kind_is_a_mod_store_only_for_store_api_1() {
        assert_eq!(listed_kind(&json!([{"kind": "mod-store", "api": 1, "store": "x-store", "entry": "s.html"}])), "mod-store");
        assert_eq!(listed_kind(&json!([{"kind": "mod-store", "api": 2}])), "tool");
        assert_eq!(listed_kind(&json!([])), "tool");
    }

    #[test]
    fn an_emulator_plugin_is_listed_as_one() {
        assert_eq!(listed_kind(&json!([{"kind": "emulator"}])), "emulator");
    }

    #[test]
    fn an_installed_emulator_plugin_says_its_kind() {
        let d = std::env::temp_dir().join(format!("rl-plug-emulator-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        placed(&d, "example-player", r#"{"id": "example-player", "name": "Example Player", "version": "1.0.0", "provides": [{"kind": "emulator"}]}"#, &[]);
        assert_eq!(installed_list(&d)["plugins"][0]["kind"], "emulator");
        let _ = std::fs::remove_dir_all(&d);
    }

    fn listed_with_sites(name: &str, version: &str, sites: &[&str]) -> (PathBuf, PathBuf) {
        let quoted: Vec<String> = sites.iter().map(|s| format!("\"{s}\"")).collect();
        let json = format!(r#"{{"id": "example-tools", "name": "Example Tools", "version": "{version}", "permissions": ["network"], "sites": [{}]}}"#, quoted.join(", "));
        package(name, &json)
    }

    fn get_listed(d: &Path, pkg: &Path, version: &str, sites: &[&str], why: Why) -> Res<Manifest> {
        let perms = vec!["network".to_string()];
        let sites: Vec<String> = sites.iter().map(|s| s.to_string()).collect();
        let want = Expected { id: "example-tools", version, permissions: &perms, sites: &sites, why };
        install_listed(d, pkg, &want)
    }

    fn forget_site(d: &Path, host: &str) {
        change(d, |s| s.plugins.get_mut("example-tools").unwrap().sites.retain(|x| x != host)).unwrap();
    }

    #[test]
    fn an_update_from_the_list_doesnt_bring_back_a_site_the_player_took_back() {
        let (d, v1) = listed_with_sites("update-taken-back", "1.0.0", &["example.com"]);
        get_listed(&d, &v1, "1.0.0", &["example.com"], Why::Install).unwrap();
        forget_site(&d, "example.com");
        let (d2, v2) = listed_with_sites("update-taken-back-2", "1.1.0", &["example.com"]);
        get_listed(&d, &v2, "1.1.0", &["example.com"], Why::Update).unwrap();
        assert!(state_for_test(&d, "example-tools").1.is_empty());
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&d2);
    }

    #[test]
    fn an_update_from_the_list_allows_the_sites_it_adds() {
        let (d, v1) = listed_with_sites("update-adds", "1.0.0", &["example.com"]);
        get_listed(&d, &v1, "1.0.0", &["example.com"], Why::Install).unwrap();
        forget_site(&d, "example.com");
        let (d2, v2) = listed_with_sites("update-adds-2", "1.1.0", &["example.com", "other.net"]);
        get_listed(&d, &v2, "1.1.0", &["example.com", "other.net"], Why::Update).unwrap();
        assert_eq!(state_for_test(&d, "example-tools").1, vec!["other.net"]);
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&d2);
    }

    #[test]
    fn an_update_over_an_unreadable_version_doesnt_allow_its_sites() {
        let (d, v1) = listed_with_sites("update-unread", "1.0.0", &["example.com"]);
        get_listed(&d, &v1, "1.0.0", &["example.com"], Why::Install).unwrap();
        forget_site(&d, "example.com");
        std::fs::write(root(&d).join("example-tools").join("plugin.json"), "not json").unwrap();
        let (d2, v2) = listed_with_sites("update-unread-2", "1.1.0", &["example.com"]);
        assert_eq!(get_listed(&d, &v2, "1.1.0", &["example.com"], Why::Update).unwrap_err().to_string(), GONE);
        assert!(state_for_test(&d, "example-tools").1.is_empty());
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&d2);
    }

    #[test]
    fn an_update_of_an_uninstalled_plugin_isnt_installed() {
        let (d, pkg) = listed_with_sites("update-gone", "1.1.0", &["example.com"]);
        assert_eq!(get_listed(&d, &pkg, "1.1.0", &["example.com"], Why::Update).unwrap_err().to_string(), GONE);
        assert!(manifest(&d, "example-tools").is_none());
        assert!(!has_entry(&d, "example-tools"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_from_the_list_isnt_reported_installed_when_its_state_cant_be_saved() {
        let (d, pkg) = package("listed-unsaved", r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        // plugins.json as a folder: it can't be written.
        std::fs::create_dir_all(d.join("plugins.json")).unwrap();
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &[], sites: &[], why: Why::Offer };
        assert!(install_listed(&d, &pkg, &want).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn files_left_by_a_failed_save_dont_count_as_installed() {
        let (d, pkg) = package("left-files", r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        std::fs::create_dir_all(d.join("plugins.json")).unwrap();
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &[], sites: &[], why: Why::Offer };
        let _ = install_listed(&d, &pkg, &want);
        assert!(manifest(&d, "example-tools").is_some());
        assert!(!has_entry(&d, "example-tools"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_default_plugin_whose_save_failed_is_installed_and_turned_on_next_time() {
        let (d, pkg) = package("save-again", r#"{"id": "example-tools", "name": "Example Tools", "version": "1.0.0"}"#);
        std::fs::create_dir_all(d.join("plugins.json")).unwrap();
        let want = Expected { id: "example-tools", version: "1.0.0", permissions: &[], sites: &[], why: Why::Offer };
        let _ = install_listed(&d, &pkg, &want);
        // The disk is fine again: the next read installs it over the files left behind.
        std::fs::remove_dir_all(d.join("plugins.json")).unwrap();
        install_listed(&d, &pkg, &want).unwrap();
        assert!(state_for_test(&d, "example-tools").0);
        assert!(load(&d).offered.contains(&"example-tools".to_string()));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_file_that_cant_be_opened_here_is_a_disk_error() {
        let d = std::env::temp_dir().join(format!("rl-plug-cant-open-{}", std::process::id()));
        let got = open_package(&d.join("missing.rlplugin"));
        assert!(matches!(got, Err(Error::Io(_))));
    }

    #[test]
    fn a_file_that_isnt_a_zip_is_a_bad_file() {
        let d = std::env::temp_dir().join(format!("rl-plug-not-zip-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("x.rlplugin");
        std::fs::write(&f, b"not a zip").unwrap();
        assert!(matches!(open_package(&f), Err(Error::Msg(_))));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_turned_on_elsewhere_doesnt_run_on_a_system_its_not_made_for() {
        let other = if cfg!(windows) { "linux" } else { "windows" };
        let json = json!({"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "platforms": [other]}).to_string();
        let (d, pkg) = package("not-here-on", &json);
        installed(&d, &pkg).unwrap();
        let mut s = load(&d);
        s.plugins.get_mut("example-tools").unwrap().enabled = true;
        store(&d, &s);
        assert!(allowed(&d, "example-tools", "").is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plugin_for_this_launcher_or_older_installs() {
        for min in [env!("CARGO_PKG_VERSION"), "0.1.0", ""] {
            let json = json!({"id": "example-tools", "name": "Example Tools", "version": "1.0.0", "min_launcher": min}).to_string();
            let (d, pkg) = package("older", &json);
            assert!(unpack(&d, &pkg, false).is_ok(), "min_launcher {min:?} was refused");
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    /// A site on this PC that answers every request with `body`, as `/<name>.zip`.
    fn site_with(name: &str, body: Vec<u8>) -> reqwest::Url {
        use std::io::Write as _;
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/{name}.zip", server.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in server.incoming() {
                let mut stream = stream.unwrap();
                let mut asked = [0; 4096];
                let _ = stream.read(&mut asked);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(&body));
            }
        });
        url.parse().unwrap()
    }

    fn zip_with(file: &str, says: &str) -> Vec<u8> {
        zip_of(&[(file, says)])
    }

    fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
        use std::io::Write as _;
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
        for (file, says) in files {
            z.start_file(*file, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(says.as_bytes()).unwrap();
        }
        z.finish().unwrap().into_inner()
    }

    fn sha256_of(bytes: &[u8]) -> String {
        hex::encode(Sha256::digest(bytes))
    }

    /// A launcher in a folder of its own, with an empty Library folder and one game in it.
    fn launcher(name: &str) -> (PathBuf, App) {
        let d = std::env::temp_dir().join(format!("rl-plugin-zip-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("hopper")).unwrap();
        let mut lib = crate::library::Library::default();
        lib.settings.library_dir = d.join("games");
        lib.installed.insert("hopper".into(), Installed { id: "hopper".into(), path: d.join("hopper"), ..Default::default() });
        let app = crate::tests::app_in(&d, lib);
        (d, app)
    }

    fn files_in(dir: &Path) -> usize {
        let inside = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path());
        inside.map(|p| if p.is_dir() { files_in(&p) } else { 1 }).sum()
    }

    /// rl.install.zip as the plugin asks for it, once the player said yes.
    async fn install(app: &App, url: reqwest::Url, game: Option<&str>, sha256: Option<&str>) -> Res<Installed> {
        install_named("Toolkit", app, url, game, sha256).await
    }

    async fn install_named(name: &str, app: &App, url: reqwest::Url, game: Option<&str>, sha256: Option<&str>) -> Res<Installed> {
        let job = format!("plugin-example-tools-{name}");
        let want = Wanted { game: game.map(String::from), sha256: sha256.map(checksum).transpose()?, ..Wanted::default() };
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        install_zip(app, &m(), url, name, want, None, &job, cancel, &|_, _, _, _, _| {}).await
    }

    #[tokio::test]
    async fn a_download_with_the_right_checksum_is_installed() {
        let (d, app) = launcher("right");
        let zip = zip_with("tool.txt", "a tool");
        let g = install(&app, site_with("toolkit", zip.clone()), None, Some(&sha256_of(&zip))).await.unwrap();
        assert_eq!(std::fs::read_to_string(g.path.join("tool.txt")).unwrap(), "a tool");
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_checksum_in_capital_letters_is_the_same_one() {
        let (d, app) = launcher("capitals");
        let zip = zip_with("tool.txt", "a tool");
        let sum = sha256_of(&zip).to_uppercase();
        assert!(install(&app, site_with("toolkit", zip), None, Some(&sum)).await.is_ok());
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn another_file_than_the_checksums_leaves_nothing_behind() {
        let (d, app) = launcher("other");
        let url = site_with("toolkit", zip_with("tool.txt", "something else"));
        let said = install(&app, url, None, Some(&"0".repeat(64))).await.unwrap_err().to_string();
        assert_eq!(said, "toolkit.zip isn't the file Example Tools expected, so nothing was installed.");
        assert!(!d.join("games").exists(), "no folder is made for it");
        assert_eq!(app.lib.lock().unwrap().installed.len(), 1, "it isn't in the Library");
        assert_eq!(files_in(&d.join("cache")), 0, "the download is gone");
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn another_file_than_the_checksums_never_reaches_a_games_folder() {
        let (d, app) = launcher("other-game");
        std::fs::write(d.join("hopper/tool.txt"), "the game's own").unwrap();
        let url = site_with("toolkit", zip_with("tool.txt", "something else"));
        assert!(install(&app, url, Some("hopper"), Some(&"0".repeat(64))).await.is_err());
        assert_eq!(std::fs::read_to_string(d.join("hopper/tool.txt")).unwrap(), "the game's own");
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_download_without_a_checksum_is_installed_as_before() {
        let (d, app) = launcher("none");
        let url = site_with("toolkit", zip_with("tool.txt", "a tool"));
        assert!(install(&app, url, None, None).await.is_ok());
        assert_eq!(files_in(&d.join("cache")), 0, "the download is deleted once it's unpacked");
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_file_that_cant_be_unpacked_leaves_no_download_behind() {
        let (d, app) = launcher("broken");
        let url = site_with("toolkit", b"not a zip".to_vec());
        assert!(install(&app, url, None, None).await.is_err());
        assert_eq!(files_in(&d.join("cache")), 0);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_file_that_cant_be_unpacked_leaves_no_folder_behind() {
        let (d, app) = launcher("broken-folder");
        assert!(install(&app, site_with("toolkit", b"not a zip".to_vec()), None, None).await.is_err());
        assert_eq!(std::fs::read_dir(d.join("games")).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn two_downloads_of_one_name_get_a_folder_each() {
        let (d, app) = launcher("same-name");
        let get = |says: &str, job: &'static str| {
            let (app, url) = (&app, site_with("toolkit", zip_with("tool.txt", says)));
            let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            async move { install_zip(app, &m(), url, "Toolkit", Wanted::default(), None, job, cancel, &|_, _, _, _, _| {}).await.unwrap() }
        };
        let (one, two) = tokio::join!(get("one", "plugin-a-toolkit"), get("two", "plugin-b-toolkit"));
        assert_ne!(one.path, two.path);
        assert_eq!(std::fs::read_to_string(one.path.join("tool.txt")).unwrap(), "one");
        assert_eq!(std::fs::read_to_string(two.path.join("tool.txt")).unwrap(), "two");
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_file_that_cant_be_unpacked_into_a_game_leaves_no_download_behind() {
        let (d, app) = launcher("broken-game");
        let url = site_with("toolkit", b"not a zip".to_vec());
        assert!(install(&app, url, Some("hopper"), None).await.is_err());
        assert_eq!(files_in(&d.join("cache")), 0);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn two_downloads_with_the_same_file_name_keep_to_their_own_files() {
        let (d, app) = launcher("twins");
        let (one, two) = (zip_with("tool.txt", "one"), zip_with("tool.txt", "two"));
        let (sum1, sum2) = (sha256_of(&one), sha256_of(&two));
        let first = install_named("One", &app, site_with("toolkit", one), None, Some(&sum1));
        let second = install_named("Two", &app, site_with("toolkit", two), None, Some(&sum2));
        let (first, second) = tokio::join!(first, second);
        assert_eq!(std::fs::read_to_string(first.unwrap().path.join("tool.txt")).unwrap(), "one");
        assert_eq!(std::fs::read_to_string(second.unwrap().path.join("tool.txt")).unwrap(), "two");
        let _ = std::fs::remove_dir_all(d);
    }

    /// rl.install.zip for a program of its own, with the recomplauncher.json its plugin brings.
    async fn install_with(app: &App, url: reqwest::Url, manifest: &str) -> Res<Installed> {
        install_as(app, url, manifest, Wanted::default()).await
    }

    /// The same for the plugin's own program.
    async fn install_program(app: &App, url: reqwest::Url, manifest: &str) -> Res<Installed> {
        install_as(app, url, manifest, Wanted { kind: Some("emulator".into()), ..Wanted::default() }).await
    }

    async fn install_as(app: &App, url: reqwest::Url, manifest: &str, want: Wanted) -> Res<Installed> {
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        install_zip(app, &m(), url, "Toolkit", want, Some(manifest.into()), "plugin-example-tools-toolkit", cancel, &|_, _, _, _, _| {}).await
    }

    const BROUGHT: &str = r#"{"format":1,"start":{"program":["tool"]}}"#;

    #[tokio::test]
    async fn the_recomplauncher_json_a_plugin_brings_is_the_one_in_the_folder() {
        let (d, app) = launcher("brought");
        let url = site_with("toolkit", zip_with("recomplauncher.json", r#"{"format":1}"#));
        let g = install_with(&app, url, BROUGHT).await.unwrap();
        assert_eq!(std::fs::read_to_string(g.path.join("recomplauncher.json")).unwrap(), BROUGHT);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_plugins_recomplauncher_json_is_read_from_its_own_folder_and_checked() {
        let (d, _app) = launcher("brought-file");
        let folder = root(&d).join("example-tools");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("good.json"), BROUGHT).unwrap();
        // A key written twice: the launcher reads such a file, so a plugin may bring one.
        std::fs::write(folder.join("twice.json"), r#"{"format":1,"format":1}"#).unwrap();
        let check = crate::profile::check_release_file;
        assert!(brought_manifest(&d, &m(), "twice.json", check).is_ok());
        std::fs::write(folder.join("later.json"), r#"{"format":2}"#).unwrap();
        std::fs::write(root(&d).join("outside.json"), BROUGHT).unwrap();
        assert_eq!(brought_manifest(&d, &m(), "good.json", check).unwrap(), BROUGHT.as_bytes());
        for bad in ["later.json", "missing.json", "../outside.json"] {
            assert!(brought_manifest(&d, &m(), bad, check).is_err(), "{bad}");
        }
        let _ = std::fs::remove_dir_all(d);
    }

    const WITH_A_LIST: &str = r#"{"format":1,"start":{"program":["second"]},"config":[{"format":"ini","file":[],"new":{"Up":["W","Pad"]}}]}"#;

    #[test]
    fn only_the_file_of_a_plugins_program_may_have_a_list_in_new() {
        let (d, app) = launcher("list-check");
        let check = |kind: Option<&str>| manifest_check(&app, &Wanted { kind: kind.map(Into::into), ..Wanted::default() })(WITH_A_LIST.as_bytes());
        let (game, program) = (check(None), check(Some("emulator")));
        let _ = std::fs::remove_dir_all(d);
        assert!(game.is_err());
        assert_eq!(program, Ok(()));
    }

    #[tokio::test]
    async fn a_program_whose_file_has_a_list_starts_what_the_file_names() {
        let (d, app) = launcher("list-start");
        let zip = zip_of(&[("toolkit.exe", "one"), ("toolkit", "one"), ("second", "two")]);
        let g = install_program(&app, site_with("toolkit", zip), WITH_A_LIST).await.unwrap();
        let _ = std::fs::remove_dir_all(d);
        assert_eq!(g.exe, Some("second".into()));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_manifests_place_is_replaced_not_written_through() {
        let (d, _app) = launcher("brought-link");
        let theirs = d.join("the-players-file");
        std::fs::write(&theirs, "theirs").unwrap();
        std::os::unix::fs::symlink(&theirs, d.join("hopper/recomplauncher.json")).unwrap();
        put_manifest(&d.join("hopper"), BROUGHT.as_bytes(), &mut vec![]).unwrap();
        assert_eq!(std::fs::read_to_string(&theirs).unwrap(), "theirs");
        assert_eq!(std::fs::read_to_string(d.join("hopper/recomplauncher.json")).unwrap(), BROUGHT);
        let _ = std::fs::remove_dir_all(d);
    }

    const VERSION_1: &[(&str, &str)] = &[("tool", "one"), ("lib/old.so", "one")];
    const VERSION_2: &[(&str, &str)] = &[("tool", "two"), ("lib/new.so", "two")];

    /// A launcher with version 1 of the plugin's Toolkit, which has a save in its {data} folder.
    async fn with_toolkit(name: &str) -> (PathBuf, App, Installed) {
        let (d, app) = launcher(name);
        let g = install_with(&app, site_with("toolkit", zip_of(VERSION_1)), BROUGHT).await.unwrap();
        std::fs::create_dir_all(g.path.join("recompdata")).unwrap();
        std::fs::write(g.path.join("recompdata/save.sav"), "the save").unwrap();
        (d, app, g)
    }

    /// rl.install.zip with `update`, for the program `id`.
    async fn update_with(app: &App, by: &Manifest, id: &str, zip: Vec<u8>, manifest: Option<&str>) -> Res<Installed> {
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let url = site_with("toolkit", zip);
        let want = Wanted { game: Some(id.into()), update: true, ..Wanted::default() };
        install_zip(app, by, url, "Toolkit", want, manifest.map(Into::into), "plugin-example-tools-toolkit", cancel, &|_, _, _, _, _| {}).await
    }

    fn says(g: &Installed, file: &str) -> Option<String> {
        std::fs::read_to_string(g.path.join(file)).ok()
    }

    #[tokio::test]
    async fn an_update_puts_the_new_version_in_the_old_ones_place() {
        let (d, app, old) = with_toolkit("update").await;
        let new = update_with(&app, &m(), &old.id, zip_of(VERSION_2), None).await.unwrap();
        assert_eq!((&new.id, &new.path), (&old.id, &old.path));
        assert_eq!((says(&new, "tool").as_deref(), says(&new, "lib/new.so").as_deref()), (Some("two"), Some("two")));
        assert_eq!(says(&new, "lib/old.so"), None, "a file only the old version had goes with it");
        assert!(!new.path.join(crate::swap::FOLDER).exists());
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_update_leaves_the_data_folder_and_the_players_own_files() {
        let (d, app, old) = with_toolkit("update-data").await;
        std::fs::write(old.path.join("notes.txt"), "mine").unwrap();
        let shipped = [VERSION_2, &[("recompdata/save.sav", "an empty one"), ("recompdata/more.ini", "")]].concat();
        let new = update_with(&app, &m(), &old.id, zip_of(&shipped), None).await.unwrap();
        assert_eq!(says(&new, "recompdata/save.sav").as_deref(), Some("the save"));
        assert_eq!(says(&new, "notes.txt").as_deref(), Some("mine"));
        assert_eq!(says(&new, "recompdata/more.ini"), None, "nothing of a new version goes in there");
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_update_leaves_a_game_the_player_added_from_the_programs_folder() {
        let (d, app) = launcher("update-added-game");
        let takes = r#"{"format":1,"start":{"program":["tool"]},"player_games":{"types":["iso"],"args":["{game}"]}}"#;
        let first = [VERSION_1, &[("games/readme.txt", "one")]].concat();
        let old = install_program(&app, site_with("toolkit", zip_of(&first)), takes).await.unwrap();
        let file = old.path.join("games/hopper.iso");
        std::fs::write(&file, "the game").unwrap();
        crate::add_player_games(&app, &old.id, &[crate::PickedGame { file: file.clone(), name: String::new() }]).unwrap();
        let new = update_with(&app, &m(), &old.id, zip_of(VERSION_2), Some(takes)).await.unwrap();
        assert_eq!(says(&new, "games/readme.txt"), None, "the old version's file beside it goes");
        assert_eq!(says(&new, "games/hopper.iso").as_deref(), Some("the game"));
        assert_eq!(new.player_games[0].file, file);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_file_the_first_version_brought_in_the_data_folder_stays_too() {
        let (d, app) = launcher("update-data-shipped");
        let first = [VERSION_1, &[("recompdata/config.ini", "shipped")]].concat();
        let old = install_with(&app, site_with("toolkit", zip_of(&first)), BROUGHT).await.unwrap();
        let new = update_with(&app, &m(), &old.id, zip_of(VERSION_2), None).await.unwrap();
        assert_eq!(says(&new, "recompdata/config.ini").as_deref(), Some("shipped"));
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_update_keeps_what_the_library_knows_about_the_program() {
        let (d, app, old) = with_toolkit("update-record").await;
        app.lib.lock().unwrap().installed.get_mut(&old.id).unwrap().played_secs = 90;
        let zip = zip_of(VERSION_2);
        update_with(&app, &m(), &old.id, zip.clone(), Some(BROUGHT)).await.unwrap();
        let saved = crate::library::Library::load(&d).installed[&old.id].clone();
        assert_eq!((saved.name.as_str(), saved.played_secs, saved.added_by), ("Toolkit", 90, old.added_by));
        // A launcher closed in the middle of an update tells by these two whether it went in.
        assert_eq!(saved.sha256, sha256_of(&zip));
        assert!(["tool", "lib/new.so", "recomplauncher.json"].iter().all(|f| saved.files.contains(&f.into())) && saved.files.len() == 3);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_update_starts_the_program_the_new_recomplauncher_json_names() {
        let (d, app, old) = with_toolkit("update-manifest").await;
        assert_eq!(old.exe, Some("tool".into()));
        let brought = r#"{"format":1,"start":{"program":["tool2"]}}"#;
        let new = update_with(&app, &m(), &old.id, zip_with("tool2", "two"), Some(brought)).await.unwrap();
        assert_eq!(says(&new, "recomplauncher.json").as_deref(), Some(brought));
        assert_eq!(new.exe, Some("tool2".into()));
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_update_keeps_the_program_the_player_picked() {
        let (d, app, old) = with_toolkit("update-picked").await;
        {
            let mut l = app.lib.lock().unwrap();
            let g = l.installed.get_mut(&old.id).unwrap();
            (g.exe, g.exe_rules) = (Some("lib/old.so".into()), u8::MAX);
        }
        let new = update_with(&app, &m(), &old.id, zip_of(VERSION_2), Some(BROUGHT)).await.unwrap();
        assert_eq!((new.exe.clone(), says(&new, "lib/old.so").as_deref()), (Some("lib/old.so".into()), Some("one")));
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_setup_step_runs_again_after_an_update() {
        let (d, app, old) = with_toolkit("update-setup").await;
        app.lib.lock().unwrap().installed.get_mut(&old.id).unwrap().set_up = old.tag.clone();
        let new = update_with(&app, &m(), &old.id, zip_of(VERSION_2), None).await.unwrap();
        assert!(!new.set_up.is_empty() && new.set_up != new.tag, "{}", new.set_up);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_update_that_cant_be_unpacked_changes_nothing() {
        let (d, app, old) = with_toolkit("update-broken").await;
        assert!(update_with(&app, &m(), &old.id, b"not a zip".to_vec(), None).await.is_err());
        assert_eq!((says(&old, "tool").as_deref(), says(&old, "lib/old.so").as_deref()), (Some("one"), Some("one")));
        assert_eq!(app.lib.lock().unwrap().installed[&old.id].sha256, old.sha256);
        assert!(app.moving.lock().unwrap().is_empty(), "it can be played again");
        assert_eq!(files_in(&d.join("cache")), 0);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_update_waits_until_the_program_is_closed() {
        let (d, app, old) = with_toolkit("update-open").await;
        app.running.lock().unwrap().insert(old.id.clone(), tokio::sync::oneshot::channel().0);
        let said = update_with(&app, &m(), &old.id, zip_of(VERSION_2), None).await.unwrap_err().to_string();
        assert_eq!(said, "Close the game first.");
        // Opened while the new version came down: asked again before the files go in.
        let again = crate::plugin_games::update(&app, &m(), &old.id, d.join("x.zip"), d.join("x"), String::new(), None).await;
        assert_eq!(again.unwrap_err().to_string(), "Close the game first.");
        assert_eq!(says(&old, "tool").as_deref(), Some("one"));
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_plugin_updates_only_what_it_installed_itself() {
        let (d, app, old) = with_toolkit("update-whose").await;
        let other = Manifest { id: "other-tools".into(), ..m() };
        let refused = "A plugin can only update a program it installed itself.";
        for (by, id) in [(&other, old.id.as_str()), (&m(), "hopper")] {
            let said = update_with(&app, by, id, zip_of(VERSION_2), None).await.unwrap_err().to_string();
            assert_eq!(said, refused, "{id}");
        }
        assert_eq!(files_in(&d.join("hopper")), 0);
        let _ = std::fs::remove_dir_all(d);
    }

    /// The program a plugin brings, as plugin_program_install puts it in the Library.
    async fn bring_program(app: &App) -> Installed {
        bring_named(app, "Toolkit").await
    }

    async fn bring_named(app: &App, name: &str) -> Installed {
        bring_from(app, &m(), name).await
    }

    async fn bring_from(app: &App, plugin: &Manifest, name: &str) -> Installed {
        let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let want = Wanted { kind: Some("emulator".into()), ..Wanted::default() };
        let url = site_with("toolkit", zip_of(VERSION_1));
        install_zip(app, plugin, url, name, want, None, "plugin-example-tools-toolkit", cancel, &|_, _, _, _, _| {}).await.unwrap()
    }

    /// The plugin, with `no_reports` in its program.
    fn with_no_reports(no_reports: bool) -> Manifest {
        Manifest { program: Some(Program { no_reports, ..Program::default() }), ..m() }
    }

    fn saved_no_reports(d: &Path, id: &str) -> bool {
        crate::library::Library::load(d).installed[id].no_reports()
    }

    #[tokio::test]
    async fn a_program_keeps_the_no_reports_its_plugin_says() {
        for says in [true, false] {
            let (d, app) = launcher(&format!("no-reports-{says}"));
            let g = bring_from(&app, &with_no_reports(says), "Toolkit").await;
            assert_eq!((g.no_reports(), saved_no_reports(&d, &g.id)), (says, says));
            let _ = std::fs::remove_dir_all(d);
        }
    }

    #[tokio::test]
    async fn another_download_of_the_plugin_can_be_reported() {
        let (d, app) = launcher("no-reports-other");
        let g = crate::plugin_games::add(&app, &with_no_reports(true), &d.join("hopper"), "Theirs", false, None).unwrap();
        assert!(!g.no_reports());
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_updated_plugin_changes_no_reports_on_its_program() {
        let (d, app) = launcher("no-reports-plugin-update");
        let g = bring_from(&app, &with_no_reports(false), "Toolkit").await;
        for says in [true, false] {
            crate::plugin_games::follow_plugin(&app, &with_no_reports(says));
            assert_eq!(saved_no_reports(&d, &g.id), says);
        }
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn a_plugin_without_a_program_here_leaves_no_reports_as_it_was() {
        let (d, app) = launcher("no-reports-none-here");
        let g = bring_from(&app, &with_no_reports(true), "Toolkit").await;
        crate::plugin_games::follow_plugin(&app, &m());
        assert!(saved_no_reports(&d, &g.id));
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_updated_program_takes_the_new_no_reports() {
        let (d, app) = launcher("no-reports-program-update");
        let old = bring_from(&app, &with_no_reports(false), "Toolkit").await;
        let new = update_with(&app, &with_no_reports(true), &old.id, zip_of(VERSION_2), None).await.unwrap();
        assert!(new.no_reports() && saved_no_reports(&d, &new.id));
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_updated_plugin_changes_the_consoles_of_its_program() {
        let (d, app) = launcher("consoles-plugin-update");
        let playing = |console: &str| Manifest { program: Some(Program { consoles: vec![console.into()], ..Program::default() }), ..m() };
        let g = bring_from(&app, &playing("gc"), "Toolkit").await;
        assert_eq!(g.added_by.unwrap().consoles, ["gc"]);
        crate::plugin_games::follow_plugin(&app, &playing("wii"));
        let saved = crate::library::Library::load(&d).installed[&g.id].added_by.clone().unwrap();
        assert_eq!(saved.consoles, ["wii"]);
        let _ = std::fs::remove_dir_all(d);
    }

    // From a name like this one the launcher guesses a game, "Tool Kit".
    #[tokio::test]
    async fn the_program_a_plugin_brings_is_not_based_on_a_game() {
        let (d, app) = launcher("program-no-game");
        assert_eq!(bring_named(&app, "toolKit").await.game, "");
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn the_library_knows_the_program_a_plugin_brings_by_its_kind() {
        let (d, app) = launcher("program");
        let g = bring_program(&app).await;
        assert!(crate::library::players_own(&g.id), "{}", g.id);
        assert_eq!(g.added_by.unwrap().kind.as_deref(), Some("emulator"));
        assert_eq!(crate::plugin_games::program_of(&app, "example-tools").unwrap().id, g.id);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn another_download_of_the_plugin_isnt_its_program() {
        let (d, app, _) = with_toolkit("program-other").await;
        assert!(crate::plugin_games::program_of(&app, "example-tools").is_none());
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_updated_program_is_still_the_one_the_plugin_brings() {
        let (d, app) = launcher("program-update");
        let old = bring_program(&app).await;
        update_with(&app, &m(), &old.id, zip_of(VERSION_2), None).await.unwrap();
        assert_eq!(crate::plugin_games::program_of(&app, "example-tools").unwrap().id, old.id);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_plugin_whose_program_has_no_checksum_is_refused() {
        let d = json!({"url": "https://example.com/emu.7z", "sha256": "", "size": 1});
        let mut m = Manifest { permissions: vec!["install".into()], sites: vec!["example.com".into()], ..m() };
        m.provides = vec![json!({"kind": "emulator", "program": {"name": "Emu", "version": "1", "downloads": {"linux": d}}})];
        assert_eq!(check(&mut m), Err("The program it brings needs a name, a version and a download with its url, sha256 and size.".into()));
    }

    #[test]
    fn a_plugin_that_only_brings_a_program_cant_download_anything_else() {
        let program = |own_downloads| Some(Program { own_downloads, ..Program::default() });
        assert!(own_download(&Manifest { program: program(false), ..m() }).is_err());
        assert!(own_download(&Manifest { program: program(true), ..m() }).is_ok());
        assert!(own_download(&m()).is_ok());
    }

    #[tokio::test]
    async fn a_folder_that_was_on_the_pc_already_isnt_updated() {
        let (d, app) = launcher("update-own-folder");
        let g = crate::plugin_games::add(&app, &m(), &d.join("hopper"), "Theirs", false, None).unwrap();
        assert!(update_with(&app, &m(), &g.id, zip_of(VERSION_2), None).await.is_err());
        assert_eq!(files_in(&d.join("hopper")), 0);
        let _ = std::fs::remove_dir_all(d);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn an_appimage_is_unpacked_into_a_folder_of_its_own() {
        let (d, app) = launcher("appimage");
        let url = site_with("toolkit", crate::appimage::tests::game_image()).join("Tool-x86_64.AppImage").unwrap();
        let g = install_with(&app, url, BROUGHT).await.unwrap();
        assert_eq!(std::fs::read_to_string(g.path.join("usr/data.bin")).unwrap(), "data");
        assert_eq!(std::fs::read_to_string(g.path.join("recomplauncher.json")).unwrap(), BROUGHT);
        assert!(!g.path.join("Tool-x86_64.AppImage").exists(), "the AppImage itself isn't kept");
        let _ = std::fs::remove_dir_all(d);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn an_appimage_that_wont_unpack_says_so_and_leaves_nothing_behind() {
        let (d, app) = launcher("appimage-broken");
        let url = site_with("toolkit", b"not an AppImage".to_vec()).join("Tool.AppImage").unwrap();
        let said = install(&app, url, None, None).await.unwrap_err().to_string();
        assert!(said.starts_with("Couldn't unpack it: Tool.AppImage"), "{said}");
        assert_eq!(files_in(&d.join("games")) + files_in(&d.join("cache")), 0);
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn an_appimage_or_a_tarball_never_goes_into_another_games_folder() {
        let (d, app) = launcher("appimage-game");
        for name in ["Tool.AppImage", "Tool.tar.gz", "Tool.tar.xz"] {
            let url = site_with("toolkit", vec![]).join(name).unwrap();
            let said = install(&app, url, Some("hopper"), None).await.unwrap_err().to_string();
            assert!(said.starts_with("Plugins can install"), "{name}: {said}");
        }
        assert_eq!(files_in(&d.join("hopper")), 0);
        let _ = std::fs::remove_dir_all(d);
    }

    /// A tarball with a program that may run, and a link to `link` beside it.
    #[cfg(target_os = "linux")]
    fn tar_with(link: &str) -> Vec<u8> {
        let mut t = tar::Builder::new(vec![]);
        let mut h = tar::Header::new_gnu();
        h.set_mode(0o755);
        h.set_size(9);
        t.append_data(&mut h, "Tool", &b"#!/bin/sh"[..]).unwrap();
        let mut h = tar::Header::new_gnu();
        h.set_entry_type(tar::EntryType::Symlink);
        h.set_size(0);
        t.append_link(&mut h, "Latest", link).unwrap();
        t.into_inner().unwrap()
    }

    #[cfg(target_os = "linux")]
    fn tar_gz_with(link: &str) -> Vec<u8> {
        let mut gz = flate2::write::GzEncoder::new(vec![], Default::default());
        std::io::Write::write_all(&mut gz, &tar_with(link)).unwrap();
        gz.finish().unwrap()
    }

    #[cfg(target_os = "linux")]
    fn tar_xz_with(link: &str) -> Vec<u8> {
        let mut xz = liblzma::write::XzEncoder::new(vec![], 6);
        std::io::Write::write_all(&mut xz, &tar_with(link)).unwrap();
        xz.finish().unwrap()
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_program_in_a_tar_gz_keeps_its_run_permission() {
        use std::os::unix::fs::PermissionsExt;
        let (d, app) = launcher("tar-gz");
        let url = site_with("toolkit", tar_gz_with("Tool")).join("Tool-linux-x64.tar.gz").unwrap();
        let g = install_with(&app, url, BROUGHT).await.unwrap();
        let mode = std::fs::metadata(g.path.join("Tool")).unwrap().permissions().mode();
        let _ = std::fs::remove_dir_all(d);
        assert_eq!(mode & 0o777, 0o755);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_tar_gz_with_a_link_out_of_its_folder_is_not_installed() {
        let (d, app) = launcher("tar-gz-link");
        std::fs::write(d.join("mine.txt"), "mine").unwrap();
        let link = d.join("mine.txt");
        let url = site_with("toolkit", tar_gz_with(link.to_str().unwrap())).join("Tool.tar.gz").unwrap();
        let said = install(&app, url, None, None).await.unwrap_err().to_string();
        assert!(said.contains("a link outside its installation folder"), "{said}");
        assert_eq!(files_in(&d.join("games")) + files_in(&d.join("cache")), 0);
        assert_eq!(std::fs::read_to_string(link).unwrap(), "mine");
        let _ = std::fs::remove_dir_all(d);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_program_in_a_tar_xz_keeps_its_run_permission() {
        use std::os::unix::fs::PermissionsExt;
        let (d, app) = launcher("tar-xz");
        let url = site_with("toolkit", tar_xz_with("Tool")).join("Tool-linux-x64.tar.xz").unwrap();
        let g = install_with(&app, url, BROUGHT).await.unwrap();
        let mode = std::fs::metadata(g.path.join("Tool")).unwrap().permissions().mode();
        let _ = std::fs::remove_dir_all(d);
        assert_eq!(mode & 0o777, 0o755);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn a_tar_xz_with_a_link_out_of_its_folder_is_not_installed() {
        let (d, app) = launcher("tar-xz-link");
        std::fs::write(d.join("mine.txt"), "mine").unwrap();
        let link = d.join("mine.txt");
        let url = site_with("toolkit", tar_xz_with(link.to_str().unwrap())).join("Tool.tar.xz").unwrap();
        let said = install(&app, url, None, None).await.unwrap_err().to_string();
        assert!(said.contains("a link outside its installation folder"), "{said}");
        assert_eq!(files_in(&d.join("games")) + files_in(&d.join("cache")), 0);
        assert_eq!(std::fs::read_to_string(link).unwrap(), "mine");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_checksum_that_isnt_a_sha256_is_refused() {
        for bad in ["", "undefined", "abc123", &"g".repeat(64), &"0".repeat(63)] {
            assert!(checksum(bad).is_err(), "{bad:?}");
        }
    }
}
