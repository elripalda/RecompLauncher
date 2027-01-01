//! Recomp Achievements: the launcher's side. Only for accounts the website lets in (test accounts
//! for now): everything here stays off, and no game gets a channel, until ach.php says yes.
//!
//! A game started from here gets RL_SESSION, the name of a pipe (Windows) or socket (Linux, Mac)
//! made for that one start. A recomp with the achievements library connects to it and both
//! sides send one JSON object per line (format 1). The same channel is meant for the
//! online hub later, so it knows nothing about achievements beyond `handle`.
//!
//! Android: a game is another app, which can't reach the launcher's files or sockets. Its channel
//! is a TCP port on 127.0.0.1 with a key made for that one start, both in RL_SESSION
//! (`tcp:<port>:<key>`), which the launcher passes in the intent that opens the game. The game
//! sends the key as its first line; a connection without it is closed. Android doesn't say when a
//! game closes, so its session ends when its connection does (or when it never connected).
//!
//! Xbox 360 recomps on ReXGlue without the library: their own unlock file is watched instead
//! (achievements/<TITLE ID>.toml under the game's user data folder).
//!
//! Every unlock is saved here first (achievements/store.json in the app's data folder), shown in
//! a toast over the game, and sent to the player's account when it can be.

#[cfg(mobile)]
#[allow(unused_imports)]
use crate::mobile::*;
use crate::{library::now, App, Error};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

type Res<T> = Result<T, Error>;

const API: &str = "https://recompstore.com/api/ach.php";
/// How often a running game's session checks in with the website.
const CHECKIN_SECS: u64 = 180;
/// Unlocks this soon after a save loads are its old unlocks coming back, not new ones.
const AFTER_LOAD_SECS: u64 = 10;
/// Lines kept in a session's channel log (dev tools).
const LOG_LINES: usize = 400;
/// A line longer than this from a game is dropped (a whole list is the longest thing sent).
const MAX_LINE: usize = 1 << 20;

// ---------- who may use it ----------

/// 0 not known yet, 1 a tester, 2 not (or nobody's signed in). Everything but the Achievements
/// page itself (which everyone sees, as the intro page) is for testers.
static ACCESS: AtomicU8 = AtomicU8::new(0);
/// The website's last a=status answer (kept for offline use).
static STATUS: Mutex<Option<Value>> = Mutex::new(None);
/// When the website last answered a=status (seconds), so a page open asks again once it's a few minutes old.
static STATUS_AT: AtomicU64 = AtomicU64::new(0);
const STATUS_FRESH: u64 = 180;

pub fn allowed() -> bool {
    ACCESS.load(Ordering::Relaxed) == 1
}

fn status_file(dir: &Path) -> PathBuf {
    dir.join("achievements").join("status.json")
}

/// At start: what the website said last time, until it's asked again.
pub fn init(dir: &Path) {
    let st = std::fs::read(status_file(dir)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    let tester = st.as_ref().and_then(|v| v.get("tester")).and_then(Value::as_bool).unwrap_or(false);
    *STATUS.lock().unwrap() = st;
    ACCESS.store(if tester && crate::cloud::token(dir).is_some() { 1 } else { 2 }, Ordering::Relaxed);
}

fn set_status(app: &AppHandle, dir: &Path, v: Option<Value>) {
    let tester = v.as_ref().and_then(|v| v.get("tester")).and_then(Value::as_bool).unwrap_or(false);
    let before = ACCESS.swap(if tester { 1 } else { 2 }, Ordering::Relaxed);
    let _ = std::fs::create_dir_all(dir.join("achievements"));
    match &v {
        Some(x) => { let _ = std::fs::write(status_file(dir), x.to_string()); }
        None => { let _ = std::fs::remove_file(status_file(dir)); }
    }
    *STATUS.lock().unwrap() = v;
    STATUS_AT.store(now_ms() / 1000, Ordering::Relaxed);
    if before != ACCESS.load(Ordering::Relaxed) {
        let _ = app.emit("ach-access", json!({"allowed": tester}));
    }
}

/// A tester-only call answered 403: this account isn't (or is no longer) a tester.
fn not_a_tester(app: &AppHandle, dir: &Path) {
    let mut v = STATUS.lock().unwrap().clone().unwrap_or_else(|| json!({}));
    v["tester"] = json!(false);
    set_status(app, dir, Some(v));
}

/// The dev tools (channel log, memory viewer, rule tester, Reset): for accounts the website marks
/// "dev", or a PC with an achievements\dev-tools file in the app's data folder.
pub fn dev(dir: &Path) -> bool {
    allowed() && (STATUS.lock().unwrap().as_ref().and_then(|v| v.get("dev")).and_then(Value::as_bool).unwrap_or(false) || dir.join("achievements").join("dev-tools").exists())
}

/// dev(), or a tester with the launcher's own developer mode on (Settings, Developers).
fn dev_ok(app: &AppHandle) -> bool {
    let st = app.state::<App>();
    dev(&st.dir) || (allowed() && st.lib.lock().unwrap().settings.ui.get("dev").and_then(Value::as_bool).unwrap_or(false))
}

/// The player's system as the tester form asks for it.
fn os_word() -> &'static str {
    if crate::shortcuts::is_steam_deck() {
        return "steamdeck";
    }
    match crate::assets::os_now() {
        "windows" => "windows",
        "macos" => "mac",
        _ => "linux",
    }
}

/// Asks the website where this account stands (a=status): tester, applied, or neither. Offline,
/// the last answer stands. Signed out: nothing.
pub async fn check_status(app: &AppHandle) -> Option<Value> {
    let dir = app.state::<App>().dir.clone();
    if crate::cloud::token(&dir).is_none() {
        set_status(app, &dir, None);
        return None;
    }
    match call(app, "GET", "status", &[], None).await {
        Ok((200, v)) if v.is_object() => set_status(app, &dir, Some(v)),
        Ok((401 | 403, v)) if from_website(&v) => not_a_tester(app, &dir),
        _ => {}
    }
    STATUS.lock().unwrap().clone()
}

// ---------- the website ----------

/// One call to ach.php with the account's token. The status comes back with the answer, so a
/// caller can tell "not a test account" (403) and "no list" (404) from a failure.
async fn call(app: &AppHandle, method: &str, a: &str, query: &[(&str, &str)], body: Option<Value>) -> Res<(u16, Value)> {
    let st = app.state::<App>();
    let token = crate::cloud::token(&st.dir).ok_or_else(|| Error::Msg("Not signed in.".into()))?;
    let req = if method == "GET" { st.http.get(API) } else { st.http.post(API).json(&body.unwrap_or(Value::Null)) };
    let req = req.query(query).header("X-RL-Token", token).timeout(Duration::from_secs(15));
    // What's read is for a page the player opened, except the status, which is looked at now and then.
    let player = method == "GET" && a != "status";
    let r = crate::net::ask_page(req, API, a, player).await?;
    let code = r.status().as_u16();
    let v: Value = r.json().await.unwrap_or(Value::Null);
    if code == 403 && from_website(&v) && !matches!(a, "status" | "apply") {
        not_a_tester(app, &st.dir);
    }
    Ok((code, v))
}

/// An answer ach.php itself wrote (JSON with an "error"), not a block page from something in between
/// (Cloudflare, a proxy, a captive portal): only those can say this account isn't a tester.
fn from_website(v: &Value) -> bool {
    v.get("error").and_then(Value::as_str).is_some()
}

// ---------- what's kept on this PC ----------

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Unlock {
    pub game: String,
    pub id: u32,
    /// memory, native or event.
    pub source: String,
    pub at: u64,
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame: Option<u64>,
    pub casual: bool,
    /// Why it's Casual: "casual:<reason>" (the game said), "voids:<keys>" (a setting that voids
    /// unlocks was on), "earlier" (it had it before this session), "save_loaded" (right after a
    /// save loaded). Empty when nothing stopped it from being Ranked.
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub earlier: bool,
    #[serde(default)]
    pub synced: bool,
    /// What the website decided, once it has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ranked: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server_reason: Option<String>,
    /// Unlocked while a maker tested their draft list (the website's List Builder). Kept apart
    /// from real unlocks: they don't block the live list's own, and they go once testing ends.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub test: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Session {
    pub id: String,
    pub game: String,
    pub version: String,
    pub started: u64,
    #[serde(default)]
    pub checkins: Vec<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub casual: Option<String>,
    #[serde(default)]
    pub save_loaded: Vec<u64>,
    /// The website's id for it, once session-start went through.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server: Option<String>,
    /// Check-ins the website already has (the rest go with the next call).
    #[serde(default)]
    pub sent_checkins: usize,
    /// The game sent its native achievements' names after session-start went: sent again with them.
    #[serde(default)]
    pub native_pending: bool,
    /// The game's Xbox 360 title id once it's known (disc, unlock file or catalog), sent with
    /// session-start.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// When the website last refused this session for good (a game it doesn't know, a session it
    /// no longer has). It's set aside so the rest still goes, and asked about again a day later.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refused: Option<u64>,
    /// The website's reason, for the dev tools.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub refused_why: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Store {
    #[serde(default)]
    unlocks: Vec<Unlock>,
    #[serde(default)]
    sessions: BTreeMap<String, Session>,
    /// Measured progress: game -> achievement -> (value, target).
    #[serde(default)]
    progress: BTreeMap<String, BTreeMap<u32, (u64, u64)>>,
    /// Rules a game said it can't check: game -> achievement -> why.
    #[serde(default)]
    broken: BTreeMap<String, BTreeMap<u32, String>>,
    /// Where each game's ReXGlue unlock file turned up (with %APPDATA% and the like for the
    /// player's own folders), for the catalog.
    #[serde(default)]
    found: BTreeMap<String, String>,
    /// The account's unlocks as the website has them (a=mine), per game.
    #[serde(default)]
    mine: BTreeMap<String, Value>,
    #[serde(default)]
    sound: Option<bool>,
    /// The game's own achievements as its runtime named them (native_list): id, title,
    /// description, gamerscore.
    #[serde(default)]
    native: BTreeMap<String, Vec<Value>>,
    /// Games the website has said are Beaten / Mastered for this account (so each toast shows once).
    #[serde(default)]
    beaten: BTreeMap<String, bool>,
    #[serde(default)]
    mastered_seen: BTreeMap<String, bool>,
    /// Leaderboard entries, sent like unlocks (offline ones wait).
    #[serde(default)]
    lboards: Vec<LbEntry>,
    /// Where the player pointed the launcher to a game's disc (a disc image or folder), when it
    /// couldn't find it by itself.
    #[serde(default)]
    disc: BTreeMap<String, String>,
    /// Xbox 360 games whose unlock file wasn't found in a session of 30 minutes or more: the tab
    /// asks the player to show the folder.
    #[serde(default)]
    missing: BTreeMap<String, bool>,
    /// A game the player added themselves -> the listing it's a copy of, whose id its
    /// achievements go by.
    #[serde(default)]
    alias: BTreeMap<String, String>,
    /// Version of the one-time fixes done to this store (see `fix_store`).
    #[serde(default)]
    fixes: u32,
}

/// An Xbox 360 game's achievement table numbers its achievements in 16 bits. A bigger number from
/// the game is something else it handed out (Hard Corps: Uprising writes 65536 to its unlock file,
/// most likely a gamer picture): not an achievement, so no popup and nothing kept or sent.
pub const NATIVE_ID_MAX: u32 = 0xFFFF;

/// The first number for an achievement a developer adds to an Xbox 360 game: above every number the
/// game's own can have.
pub const X360_ADDED_FROM: u64 = 100_001;

/// One-time fixes to a store written by an older launcher.
/// 1: native unlocks marked "earlier" may have come from another game's unlock file (the watcher
/// used to take the newest file it saw before it knew the game's title id), and the remembered
/// folders with them. Both go; the right earlier unlocks come back the next time each game runs,
/// from its own file.
/// 2: native unlocks with a number no achievement can have (see `NATIVE_ID_MAX`) go.
fn fix_store(s: &mut Store) -> bool {
    if s.fixes >= 2 {
        return false;
    }
    if s.fixes < 1 {
        s.unlocks.retain(|u| !(u.source == "native" && u.earlier));
        s.found.clear();
    }
    s.unlocks.retain(|u| !(u.source == "native" && u.id > NATIVE_ID_MAX));
    s.fixes = 2;
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LbEntry {
    pub game: String,
    pub session: String,
    pub board: Value,
    pub value: i64,
    pub at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame: Option<u64>,
    #[serde(default)]
    pub synced: bool,
}

static STORE: Mutex<Option<Store>> = Mutex::new(None);
static DIR: OnceLock<PathBuf> = OnceLock::new();

fn store_file(dir: &Path) -> PathBuf {
    dir.join("achievements").join("store.json")
}

/// Set when store.json is there but couldn't be read or moved aside: this run never writes over it
/// (unlocks still reach the website from memory), and the next run tries again.
static STORE_HELD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The store as it was saved. A file that can't be read (cut short by a power cut, written by
/// something else) is kept aside as store.json.broken-<time> before an empty store takes its place,
/// so the unlocks in it are never written over. A file that's locked for a moment (an antivirus
/// scan) is read again a few times first.
fn load_store(file: &Path) -> Store {
    let mut tries = 0;
    let bytes = loop {
        match std::fs::read(file) {
            Ok(b) => break Some(b),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Store::default(),
            Err(e) => {
                tries += 1;
                if tries >= 5 {
                    crate::trail::note(format!("Achievements: store.json couldn't be read ({e})"));
                    break None;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    };
    let why = match bytes.as_deref().map(serde_json::from_slice::<Store>) {
        Some(Ok(s)) => return s,
        Some(Err(e)) => e.to_string(),
        None => "not readable".to_string(),
    };
    let aside = file.with_extension(format!("json.broken-{}", now()));
    if std::fs::rename(file, &aside).is_ok() {
        crate::trail::note(format!("Achievements: store.json couldn't be used ({why}); kept as {}", aside.file_name().unwrap_or_default().to_string_lossy()));
    } else {
        STORE_HELD.store(true, Ordering::SeqCst);
        crate::trail::note(format!("Achievements: store.json couldn't be used ({why}) or kept aside; it's left as it is this run"));
    }
    Store::default()
}

/// Works on the store (loaded the first time), and writes it back when `f` says it changed it.
fn with_store<T>(dir: &Path, f: impl FnOnce(&mut Store) -> (T, bool)) -> T {
    let _ = DIR.set(dir.to_path_buf());
    let mut g = STORE.lock().unwrap();
    if g.is_none() {
        *g = Some(load_store(&store_file(dir)));
    }
    let s = g.as_mut().unwrap();
    let fixed = fix_store(s);
    let (out, changed) = f(s);
    let changed = changed || fixed;
    if changed && !STORE_HELD.load(Ordering::SeqCst) {
        let file = store_file(dir);
        let _ = std::fs::create_dir_all(file.parent().unwrap());
        let tmp = file.with_extension("json.tmp");
        if std::fs::write(&tmp, serde_json::to_vec_pretty(s).unwrap_or_default()).is_ok() {
            let _ = std::fs::rename(&tmp, &file);
        }
    }
    out
}

// ---------- achievement lists ----------

/// A dev folder's list (achievements/dev-lists/<game>.json) wins over the website's, so a list
/// can be tried before it's on the site. Then the last copy from the website.
pub fn list_for(dir: &Path, game: &str) -> Option<Value> {
    dev_list(dir, game).or_else(|| read_list(dir, "lists", game))
}

fn dev_list(dir: &Path, game: &str) -> Option<Value> {
    read_list(dir, "dev-lists", game)
}

fn read_list(dir: &Path, folder: &str, game: &str) -> Option<Value> {
    let safe: String = game.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).collect();
    if safe.is_empty() {
        return None;
    }
    let file = dir.join("achievements").join(folder).join(format!("{safe}.json"));
    let list: Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
    let usable = list.get("achievements").is_some_and(Value::is_array) || list.get("source").and_then(Value::as_str) == Some("native");
    usable.then_some(list)
}

/// The list a running session goes on with once the website's fresh one is there. The saved copy
/// it started with can miss achievements added since. A dev folder's list still wins, except over
/// a draft: the website runs that session as a test, so its unlocks have to be the draft's.
fn session_list(dev: Option<Value>, fresh: Value) -> Value {
    dev.filter(|d| is_draft(Some(d)) == is_draft(Some(&fresh))).unwrap_or(fresh)
}

/// Waits for the session's fresh list. None when there won't be one (offline, or no list on the
/// website): its sender is gone without having sent it.
async fn when_fresh(mut fresh: tokio::sync::watch::Receiver<Option<Value>>) -> Option<Value> {
    let list = fresh.wait_for(Option::is_some).await.ok()?;
    list.clone()
}

/// The achievement a list gives to an event the game sends.
fn id_for_event(list: Option<&Value>, name: &str) -> Option<u32> {
    let on_list = list.map(entries).unwrap_or_default();
    on_list.iter().find(|a| a.get("event").and_then(Value::as_str) == Some(name)).and_then(|a| num(a, "id")).map(|id| id as u32)
}

/// The website's list for a game, kept for offline play. A 404 (no achievements for it) clears
/// the old copy.
async fn fetch_list(app: &AppHandle, game: &str) -> Option<Value> {
    let dir = app.state::<App>().dir.clone();
    let safe: String = game.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).collect();
    let file = dir.join("achievements").join("lists").join(format!("{safe}.json"));
    match call(app, "GET", "list", &[("game", game)], None).await {
        Ok((200, v)) => {
            let mut list = v.get("list").cloned().filter(|l| l.is_object())?;
            // A maker testing their draft gets the draft instead of the live list.
            let draft = v.get("draft").and_then(Value::as_bool).unwrap_or(false);
            if draft {
                list["draft"] = json!(true);
            } else if let Some(o) = list.as_object_mut() {
                o.remove("draft");
            }
            let was = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).map(|l| is_draft(Some(&l))).unwrap_or(false);
            let _ = std::fs::create_dir_all(file.parent().unwrap());
            let _ = std::fs::write(&file, serde_json::to_vec_pretty(&list).unwrap_or_default());
            // The icons makers uploaded come down with the list, so the popups and the game's page show
            // them at once, and offline too.
            let icons = icon_urls(&list);
            if !icons.is_empty() {
                let http = app.state::<App>().http.clone();
                tauri::async_runtime::spawn(crate::media::prefetch(http, dir.join("cache/img"), icons));
            }
            if draft != was || !draft {
                clear_test(app, &dir, game);
            }
            Some(list)
        }
        Ok((404, _)) => {
            let _ = std::fs::remove_file(&file);
            clear_test(app, &dir, game);
            None
        }
        _ => None,
    }
}

/// An achievement's icon as the windows want it: a built-in name ("trophy", "trophy:blue") as it is,
/// a picture uploaded on the website (/media/ach/<game>/<file>) as its full address there. Anything
/// else is left out, and the star shows.
pub fn icon_of(a: &Value) -> Option<String> {
    let i = a.get("icon")?.as_str()?.trim();
    let named = |s: &str| {
        let (n, c) = s.split_once(':').unwrap_or((s, ""));
        (2..=24).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && c.bytes().all(|b| b.is_ascii_lowercase()) && c.len() <= 8
    };
    if let Some(rest) = i.strip_prefix("/media/ach/") {
        // Same shape the website hands out: /media/ach/<game>/<16 hex>.svg|png|webp, nothing else.
        let ok = rest.split_once('/').is_some_and(|(game, file)| {
            let (hash, ext) = file.split_once('.').unwrap_or(("", ""));
            (1..=80).contains(&game.len()) && game.as_bytes()[0] != b'-' && game.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                && hash.len() == 16 && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                && matches!(ext, "svg" | "png" | "webp")
        });
        return ok.then(|| format!("{}{i}", crate::net::base()));
    }
    named(i).then(|| i.to_string())
}

/// The uploaded icons on a list, as full addresses (for the picture cache).
fn icon_urls(list: &Value) -> Vec<String> {
    let mut v: Vec<String> = entries(list).iter().filter_map(icon_of).filter(|u| u.starts_with("https://") || u.starts_with("http://")).collect();
    v.sort();
    v.dedup();
    v
}

/// The list is a maker's draft under test (marked by `fetch_list`).
fn is_draft(list: Option<&Value>) -> bool {
    list.and_then(|l| l.get("draft")).and_then(Value::as_bool).unwrap_or(false)
}

/// A game's test unlocks go: testing ended, or started again (the website clears its copy then
/// too). The ones still waiting to reach the website stay until they're sent.
fn clear_test(app: &AppHandle, dir: &Path, game: &str) {
    let gone = with_store(dir, |d| {
        let before = d.unlocks.len();
        d.unlocks.retain(|u| !(u.game == game && u.test && u.synced));
        let n = before - d.unlocks.len();
        (n, n > 0)
    });
    if gone > 0 {
        crate::trail::note(format!("Achievements {game}: {gone} test unlocks cleared"));
        let _ = app.emit("ach-changed", json!({"game": game}));
    }
}

fn entries(list: &Value) -> Vec<Value> {
    list.get("achievements").and_then(Value::as_array).cloned().unwrap_or_default()
}

/// The list as the player sees it: a native list without titles takes the names the game's runtime
/// sent (native_list), and with no list at all those names are the list.
pub fn effective(dir: &Path, game: &str, list: Option<Value>) -> Option<Value> {
    let names = with_store(dir, |d| (d.native.get(game).cloned().unwrap_or_default(), false));
    with_names(game, list, &names)
}

/// A list for an Xbox 360 game that only has what its developer added, none of the game's own.
fn only_added(list: &Value) -> bool {
    let all = entries(list);
    let added = |a: &Value| num(a, "id").is_some_and(|id| id >= X360_ADDED_FROM) && a.get("native").is_none();
    list.get("console").and_then(Value::as_str) == Some("x360") && !all.is_empty() && all.iter().all(added)
}

fn with_names(game: &str, list: Option<Value>, names: &[Value]) -> Option<Value> {
    if names.is_empty() {
        return list;
    }
    let mut l = list.unwrap_or_else(|| json!({"format": 1, "game": game, "source": "native", "console": "x360"}));
    let have = entries(&l);
    let filled: Vec<Value> = if have.is_empty() || only_added(&l) {
        let own = names.iter().map(|n| { let mut e = n.clone(); if e.get("points").is_none() { e["points"] = json!(points_of(n)); } e });
        own.chain(have).collect()
    } else {
        have.into_iter()
            .map(|mut e| {
                let nid = num(&e, "native").or_else(|| num(&e, "id"));
                if let Some(n) = names.iter().find(|n| num(n, "id") == nid) {
                    for k in ["title", "description", "gamerscore"] {
                        if e.get(k).map(|v| v.is_null() || v.as_str() == Some("")).unwrap_or(true) {
                            if let Some(v) = n.get(k) {
                                e[k] = v.clone();
                            }
                        }
                    }
                    if e.get("points").is_none() {
                        e["points"] = json!(points_of(n));
                    }
                }
                e
            })
            .collect()
    };
    l["achievements"] = json!(filled);
    Some(l)
}

/// Bonus achievements don't count for Mastered.
fn is_bonus(a: &Value) -> bool {
    a.get("bonus").and_then(Value::as_bool).unwrap_or(false)
}

/// The Mastered popup, whoever says so first (this PC or the website): its points are those of the
/// achievements Mastered asks for.
fn mastered_card(name: &str, list: Option<&Value>) -> Value {
    let all = list.map(entries).unwrap_or_default();
    let points: u64 = all.iter().filter(|a| !is_bonus(a)).map(points_of).sum();
    json!({"title": name, "mastered": true, "points": points})
}

/// Every achievement in the game unlocked: by the list's ids, or a native list's "total".
fn all_unlocked(list: Option<&Value>, have: &std::collections::HashSet<u32>) -> bool {
    // The game's own count too, and which those are isn't known yet.
    if list.is_some_and(only_added) {
        return false;
    }
    let all = list.map(entries).unwrap_or_default();
    let ids: Vec<u32> = all.iter().filter(|a| !is_bonus(a)).filter_map(|a| num(a, "id")).map(|x| x as u32).collect();
    if !ids.is_empty() || !all.is_empty() {
        if ids.is_empty() {
            return false;
        }
        return ids.iter().all(|i| have.contains(i));
    }
    list.and_then(|l| num(l, "total")).map(|t| t > 0 && have.len() as u64 >= t).unwrap_or(false)
}

fn num(v: &Value, k: &str) -> Option<u64> {
    v.get(k).and_then(|x| x.as_u64().or_else(|| x.as_f64().filter(|f| *f >= 0.0).map(|f| f as u64)).or_else(|| x.as_str().and_then(|s| s.trim().parse().ok())))
}

fn entry_of(list: Option<&Value>, id: u32) -> Option<Value> {
    list.map(entries).unwrap_or_default().into_iter().find(|a| num(a, "id") == Some(id as u64))
}

/// Points on the 5/10/25/50 scale. A native list's gamerscore is brought onto it.
pub fn points_of(a: &Value) -> u64 {
    if let Some(p) = num(a, "points") {
        return p;
    }
    num(a, "gamerscore").map(gamerscore_points).unwrap_or(0)
}

pub fn gamerscore_points(g: u64) -> u64 {
    match g {
        0 => 0,
        1..=10 => 5,
        11..=25 => 10,
        26..=50 => 25,
        _ => 50,
    }
}

/// Whether the installed version is one the list's rules were checked on ("versions"): ">=1.4.0",
/// "1.4.x", "1.4.0, 1.4.2", ">=1.2 <2.0" (spaces join, commas and "||" are either-or). Nothing
/// said means any version.
pub fn version_ok(spec: &str, tag: &str) -> bool {
    let spec = spec.trim();
    if spec.is_empty() || spec == "*" {
        return true;
    }
    let have = crate::version_key(tag);
    spec.split(|c| c == ',' || c == '|').map(str::trim).filter(|x| !x.is_empty()).any(|alt| {
        alt.split_whitespace().all(|one| {
            let (op, v) = [">=", "<=", ">", "<", "="].iter().find_map(|o| one.strip_prefix(o).map(|r| (*o, r.trim()))).unwrap_or(("=", one));
            if v.contains(['x', 'X', '*']) {
                let want: Vec<&str> = v.trim_start_matches(['v', 'V']).split('.').collect();
                let parts: Vec<String> = tag.trim().trim_start_matches(['v', 'V']).split(['.', '-']).map(str::to_string).collect();
                return want.iter().enumerate().all(|(i, w)| matches!(*w, "x" | "X" | "*") || parts.get(i).map(|p| p == w).unwrap_or(false));
            }
            let want = crate::version_key(v);
            match op {
                ">=" => have >= want,
                "<=" => have <= want,
                ">" => have > want,
                "<" => have < want,
                _ => (have.0, have.1, have.2) == (want.0, want.1, want.2),
            }
        })
    })
}

// ---------- a game's session ----------

struct Live {
    session: String,
    name: String,
    version: String,
    /// Why the list's rules aren't sent this time (a version they weren't checked on).
    paused: Option<String>,
    tx: Option<tokio::sync::mpsc::UnboundedSender<String>>,
    connected: bool,
    hello: Option<Value>,
    log: VecDeque<(u64, &'static str, String)>,
    peeks: HashMap<u64, tokio::sync::oneshot::Sender<String>>,
    list: Option<Value>,
    /// The website's list asked for at the start of this session, once it's there (`when_fresh`).
    fresh: tokio::sync::watch::Receiver<Option<Value>>,
    voided: Vec<String>,
    casual: Option<String>,
    save_loaded: Option<Instant>,
    stop: Vec<tokio::sync::oneshot::Sender<()>>,
    /// Unlocks from a save that just loaded, shown together in one toast.
    burst: Vec<Value>,
    /// Done once the unlock file was looked at again after the game closed (x360), so the
    /// session's last sync carries what it wrote then.
    rex_done: Option<tokio::sync::oneshot::Receiver<()>>,
    /// What RL_SESSION says for this start (Android opens a game that's still running with it).
    channel: String,
    /// Android: the key the game's first line has to be.
    key: Option<String>,
    /// The game connected (with the key) at least once.
    ever: bool,
    #[cfg(all(unix, not(target_os = "android")))]
    socket: Option<PathBuf>,
}

static LIVE: Mutex<Option<HashMap<String, Live>>> = Mutex::new(None);
static SEQ: AtomicU64 = AtomicU64::new(1);

fn live<T>(f: impl FnOnce(&mut HashMap<String, Live>) -> T) -> T {
    let mut g = LIVE.lock().unwrap();
    f(g.get_or_insert_with(HashMap::new))
}

fn new_session_id() -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let mix = t ^ ((std::process::id() as u128) << 64) ^ (SEQ.fetch_add(1, Ordering::Relaxed) as u128).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    format!("{:016x}", (mix as u64) ^ ((mix >> 64) as u64))
}

fn log_line(game: &str, dir: &'static str, line: &str) {
    live(|m| {
        if let Some(l) = m.get_mut(game) {
            l.log.push_back((now(), dir, line.chars().take(4000).collect()));
            while l.log.len() > LOG_LINES {
                l.log.pop_front();
            }
        }
    });
}

/// Sends one message to the game, if it's connected.
fn send(app: &AppHandle, game: &str, msg: Value) {
    let line = msg.to_string();
    let sent = live(|m| m.get(game).and_then(|l| l.tx.as_ref()).map(|tx| tx.send(line.clone()).is_ok()).unwrap_or(false));
    if sent {
        log_line(game, ">", &line);
        let _ = app.emit("ach-log", json!({"game": game}));
    }
}

/// Setting keys from the list's "voids" that are on for this game: unlocks while they are can't
/// be Ranked. A key is a setting's id in its profile, or a key in one of its settings files.
fn voided(prof: Option<&crate::profile::Profile>, install: &Path, keys: &[String]) -> Vec<String> {
    let Some(p) = prof else { return vec![] };
    let on = |v: &str| { let v = v.trim().trim_matches('"').to_ascii_lowercase(); !matches!(v.as_str(), "" | "0" | "false" | "off" | "no" | "null" | "disabled") };
    keys.iter()
        .filter(|k| {
            if let Some(s) = p.settings.iter().find(|s| &s.id == *k) {
                return p.own_value(s, install).map(|v| on(&v)).unwrap_or(false);
            }
            p.config.iter().any(|c| p.config_file(&c.id, install).and_then(|f| f.get(k)).map(|v| on(&v)).unwrap_or(false))
        })
        .cloned()
        .collect()
}

pub struct Start<'a> {
    /// The id its achievements go by: the game's, or the listing's for a copy the player added.
    pub id: &'a str,
    /// The game's id in the library (its running process is kept under it).
    pub play_id: &'a str,
    pub name: &'a str,
    pub version: &'a str,
    pub install: &'a Path,
    pub origin: &'a str,
    pub prof: Option<&'a crate::profile::Profile>,
    pub catalog_folder: Option<String>,
    /// The game's Xbox 360 title id, when the catalog has it: its unlock file is <it>.toml.
    pub title: Option<String>,
    /// Where the game's own files can be (for default.xex): its folder, and copies kept aside.
    pub roots: Vec<PathBuf>,
}

/// Before a game starts: its session and channel. Returns the channel's name for RL_SESSION, or
/// None when achievements are off for this account (the game starts as it always did).
pub fn start(app: &AppHandle, s: Start) -> Option<String> {
    let st = app.state::<App>();
    if !allowed() || crate::cloud::token(&st.dir).is_none() {
        return None;
    }
    let _ = end_now(app, s.id);
    let session = new_session_id();
    // Keep the file watch precise even when two profiles write in the same second.
    let start_time = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let started = start_time.as_secs();
    let list = list_for(&st.dir, s.id);
    let voids: Vec<String> = list.as_ref().and_then(|l| l.get("voids")).and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect()).unwrap_or_default();
    let voided = voided(s.prof, s.install, &voids);
    let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();
    let (name, listener, key) = match open_channel(&session) {
        Ok(x) => x,
        Err(e) => {
            crate::trail::note(format!("Achievements {}: no channel ({e})", s.id));
            return None;
        }
    };
    with_store(&st.dir, |d| {
        d.sessions.insert(session.clone(), Session { id: session.clone(), game: s.id.into(), version: s.version.into(), started, checkins: vec![started], casual: (!voided.is_empty()).then(|| format!("voids:{}", voided.join(","))), ..Default::default() });
        // Old sessions with nothing left to send.
        let unsent = sessions_with_unsent(d);
        let mut ended: Vec<(u64, String)> = d.sessions.values().filter(|x| x.ended.is_some() && !unsent.contains(&x.id) && x.server.is_some()).map(|x| (x.started, x.id.clone())).collect();
        ended.sort();
        if ended.len() > 200 {
            for (_, id) in ended.iter().take(ended.len() - 200) {
                d.sessions.remove(id);
            }
        }
        ((), true)
    });
    let (fresh_tx, fresh_rx) = tokio::sync::watch::channel(None);
    live(|m| {
        m.insert(s.id.to_string(), Live {
            session: session.clone(), name: s.name.into(), version: s.version.into(), paused: None, tx: None, connected: false, hello: None, log: VecDeque::new(), peeks: HashMap::new(), list: list.clone(), fresh: fresh_rx, voided: voided.clone(),
            casual: None, save_loaded: None, stop: vec![stop_tx], burst: vec![], rex_done: None, channel: name.clone(), key, ever: false,
            #[cfg(all(unix, not(target_os = "android")))]
            socket: Some(PathBuf::from(&name)),
        })
    });
    log_line(s.id, "*", &format!("session {session} on {}{}", shown_channel(&name), if voided.is_empty() { String::new() } else { format!(" (Casual: {} on)", voided.join(", ")) }));
    crate::trail::note(format!("Achievements {}: session started", s.id));
    let (a, game) = (app.clone(), s.id.to_string());
    tauri::async_runtime::spawn(serve(a, game, listener, stop_rx));
    // Android: a game without the library never connects, and nothing says when it closed.
    #[cfg(target_os = "android")]
    {
        let (a, game, sid) = (app.clone(), s.id.to_string(), session.clone());
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(NEVER_CONNECTED_SECS)).await;
            if live(|m| m.get(&game).is_some_and(|l| l.session == sid && !l.ever)) {
                crate::trail::note(format!("Achievements {game}: the game never connected, session dropped"));
                abort(&a, &game);
            }
        });
    }
    // The website hears about it now, and every few minutes while it runs.
    let (a, game, sid) = (app.clone(), s.id.to_string(), session.clone());
    let (tick_tx, mut tick_rx) = tokio::sync::oneshot::channel::<()>();
    live(|m| { if let Some(l) = m.get_mut(&game) { l.stop.push(tick_tx); } });
    tauri::async_runtime::spawn(async move {
        sync(&a).await;
        loop {
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(CHECKIN_SECS)) => {}
                _ = &mut tick_rx => break,
            }
            let dir = a.state::<App>().dir.clone();
            with_store(&dir, |d| { if let Some(x) = d.sessions.get_mut(&sid) { x.checkins.push(now()); } ((), true) });
            checkin(&a, &sid, json!({})).await;
        }
    });
    // A ReXGlue recomp (Xbox 360) without the library: its own unlock file.
    if s.origin == "x360" {
        let (rx_tx, rx_rx) = tokio::sync::oneshot::channel::<()>();
        live(|m| { if let Some(l) = m.get_mut(s.id) { l.stop.push(rx_tx); } });
        // The title id: the catalog's, or the game's list's, until the disc says (the disc wins).
        let title = s.title.clone().or_else(|| list.as_ref().and_then(|l| l.get("title_id")).and_then(Value::as_str).map(str::to_string)).map(|t| t.trim().to_uppercase()).filter(|t| t.len() == 8 && t.chars().all(|c| c.is_ascii_hexdigit()));
        if let Some(t) = &title {
            set_title(&st.dir, &session, t);
        }
        let (done_tx, done_rx) = tokio::sync::oneshot::channel::<()>();
        live(|m| { if let Some(l) = m.get_mut(s.id) { l.rex_done = Some(done_rx); } });
        let w = RexWatch { game: s.id.into(), pid_key: s.play_id.into(), install: s.install.to_path_buf(), started, started_nanos: start_time.subsec_nanos(), catalog_folder: s.catalog_folder.clone(), title, roots: s.roots.clone() };
        tauri::async_runtime::spawn(rex_watch(app.clone(), w, rx_rx, done_tx));
    }
    // A fresh list, for this session too: events go by it from the moment it's here. Memory rules
    // do when it's here before the game says hello. Later they'd have to be sent again, and the
    // library then starts every rule's count over.
    let (a, game, sid) = (app.clone(), s.id.to_string(), session.clone());
    tauri::async_runtime::spawn(async move {
        let Some(fetched) = fetch_list(&a, &game).await else { return };
        let dir = a.state::<App>().dir.clone();
        if list_for(&dir, &game).is_none() {
            return;
        }
        let list = session_list(dev_list(&dir, &game), fetched);
        // Only this session's: an answer from before a quick restart can be older than the new one's.
        live(|m| { if let Some(x) = m.get_mut(&game).filter(|x| x.session == sid) { x.list = Some(list.clone()); } });
        let _ = fresh_tx.send(Some(list));
    });
    Some(name)
}

/// What RL_SESSION says for a game whose session is live and connected: Android brings a game
/// that's still running to the front, and it keeps the channel it was opened with.
pub fn channel_of(game: &str) -> Option<String> {
    live(|m| m.get(game).filter(|l| l.connected).map(|l| l.channel.clone()))
}

/// A channel's name as the log shows it: never the key.
fn shown_channel(name: &str) -> String {
    match name.strip_prefix("tcp:").and_then(|r| r.split_once(':')) {
        Some((port, _)) => format!("127.0.0.1:{port}"),
        None => name.to_string(),
    }
}

/// The game didn't start after all: its session goes without a trace on the website.
pub fn abort(app: &AppHandle, game: &str) {
    let sid = live(|m| m.get(game).map(|l| l.session.clone()));
    let _ = end_now(app, game);
    if let Some(sid) = sid {
        with_store(&app.state::<App>().dir, |d| { d.sessions.remove(&sid); ((), true) });
    }
}

fn end_now(app: &AppHandle, game: &str) -> Option<(String, Option<tokio::sync::oneshot::Receiver<()>>)> {
    let mut l = live(|m| m.remove(game))?;
    let rex_done = l.rex_done.take();
    if TRACKER.lock().unwrap().as_ref().and_then(|t| t.get("game")).and_then(Value::as_str) == Some(game) {
        tracker(app, None);
    }
    if let Some(m) = PRESENCE.lock().unwrap().as_mut() {
        m.remove(game);
    }
    for s in l.stop {
        let _ = s.send(());
    }
    #[cfg(all(unix, not(target_os = "android")))]
    if let Some(p) = &l.socket {
        let _ = std::fs::remove_file(p);
    }
    with_store(&app.state::<App>().dir, |d| {
        if let Some(x) = d.sessions.get_mut(&l.session) {
            x.ended = Some(now());
            x.checkins.push(now());
        }
        ((), true)
    });
    Some((l.session, rex_done))
}

/// The game closed: its channel goes, a last check-in, and what's left is sent.
pub fn end(app: &AppHandle, game: &str) {
    let Some((sid, rex_done)) = end_now(app, game) else { return };
    crate::trail::note(format!("Achievements {game}: session ended"));
    let a = app.clone();
    tauri::async_runtime::spawn(async move {
        // An Xbox 360 game may write its unlocks as it closes: the last look at its file first.
        if let Some(rx) = rex_done {
            let _ = tokio::time::timeout(Duration::from_secs(30), rx).await;
        }
        checkin(&a, &sid, json!({})).await;
        sync(&a).await;
    });
}

// ---------- the channel ----------

#[cfg(windows)]
type Listener = tokio::net::windows::named_pipe::NamedPipeServer;
#[cfg(all(unix, not(target_os = "android")))]
type Listener = tokio::net::UnixListener;
#[cfg(target_os = "android")]
type Listener = tokio::net::TcpListener;

/// Android: how long a session waits for its game to connect before it's dropped (a game can sit
/// in its menus a while before it starts its achievements).
#[cfg(target_os = "android")]
const NEVER_CONNECTED_SECS: u64 = 15 * 60;

#[cfg(windows)]
fn open_channel(session: &str) -> std::io::Result<(String, Listener, Option<String>)> {
    let name = format!(r"\\.\pipe\RecompLauncher-{session}");
    let server = tokio::net::windows::named_pipe::ServerOptions::new().first_pipe_instance(true).max_instances(2).create(&name)?;
    Ok((name, server, None))
}

/// Android: a port on this device only, any free one, and a key for this start.
#[cfg(target_os = "android")]
fn open_channel(_session: &str) -> std::io::Result<(String, Listener, Option<String>)> {
    let l = std::net::TcpListener::bind(("127.0.0.1", 0))?;
    l.set_nonblocking(true)?;
    let port = l.local_addr()?.port();
    let key = channel_key()?;
    Ok((format!("tcp:{port}:{key}"), tokio::net::TcpListener::from_std(l)?, Some(key)))
}

/// 32 hex digits from the system's random source: another app on the phone can find the port,
/// but not this.
#[cfg(target_os = "android")]
fn channel_key() -> std::io::Result<String> {
    use std::io::Read;
    let mut b = [0u8; 16];
    std::fs::File::open("/dev/urandom")?.read_exact(&mut b)?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// The game's first line is the key. Compared in full whatever it holds, so how long a wrong one
/// took says nothing about the right one.
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn same_key(line: &[u8], key: &str) -> bool {
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    let k = key.as_bytes();
    line.len() == k.len() && line.iter().zip(k).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

#[cfg(all(unix, not(target_os = "android")))]
fn open_channel(session: &str) -> std::io::Result<(String, Listener, Option<String>)> {
    // Short: a socket's path has to fit in about 100 characters (Mac's temp folder is long).
    let dir = std::env::temp_dir().join("RecompLauncher");
    std::fs::create_dir_all(&dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    let path = dir.join(format!("{}.sock", &session[..12.min(session.len())]));
    let _ = std::fs::remove_file(&path);
    let l = tokio::net::UnixListener::bind(&path)?;
    Ok((path.to_string_lossy().into_owned(), l, None))
}

/// Waits for the game to connect (it may never), then reads its lines until it goes. A game that
/// reconnects is taken again.
async fn serve(app: AppHandle, game: String, listener: Listener, mut stop: tokio::sync::oneshot::Receiver<()>) {
    #[cfg(windows)]
    {
        let mut server = listener;
        loop {
            tokio::select! {
                r = server.connect() => { if r.is_err() { break; } }
                _ = &mut stop => return,
            }
            let pipe = server;
            // A new instance for a reconnect, before this one is read.
            let sid = live(|m| m.get(&game).map(|l| l.session.clone()));
            let Some(sid) = sid else { return };
            let next = tokio::net::windows::named_pipe::ServerOptions::new().max_instances(2).create(format!(r"\\.\pipe\RecompLauncher-{sid}"));
            if !talk(&app, &game, pipe, &mut stop).await {
                return;
            }
            match next {
                Ok(n) => server = n,
                Err(_) => return,
            }
        }
    }
    #[cfg(unix)]
    {
        loop {
            let conn = tokio::select! {
                r = listener.accept() => match r { Ok((c, _)) => c, Err(_) => return },
                _ = &mut stop => return,
            };
            if !talk(&app, &game, conn, &mut stop).await {
                return;
            }
            // Android: the game's connection closes when the game does, the only sign of it.
            #[cfg(target_os = "android")]
            if live(|m| m.get(&game).is_some_and(|l| l.ever && !l.connected)) {
                end(&app, &game);
                return;
            }
        }
    }
}

/// One connection: lines both ways. False when the session ended while it was open.
async fn talk<C>(app: &AppHandle, game: &str, conn: C, stop: &mut tokio::sync::oneshot::Receiver<()>) -> bool
where
    C: tokio::io::AsyncRead + tokio::io::AsyncWrite + Send + 'static,
{
    use tokio::io::AsyncWriteExt;
    let (rd, mut wr) = tokio::io::split(conn);
    let mut reader = tokio::io::BufReader::new(rd);
    let mut buf = Vec::new();
    // Android: the key first, from a game this launcher opened.
    if let Some(key) = live(|m| m.get(game).and_then(|l| l.key.clone())) {
        let r = tokio::select! {
            r = tokio::time::timeout(Duration::from_secs(10), read_line(&mut reader, &mut buf)) => r,
            _ = &mut *stop => return false,
        };
        if !matches!(r, Ok(Ok(n)) if n > 0 && same_key(&buf, &key)) {
            log_line(game, "!", "a connection without this start's key, closed");
            return true;
        }
    }
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    live(|m| { if let Some(l) = m.get_mut(game) { l.tx = Some(tx); l.connected = true; l.ever = true; } });
    log_line(game, "*", "connected");
    let _ = app.emit("ach-log", json!({"game": game}));
    let writer = tauri::async_runtime::spawn(async move {
        while let Some(line) = rx.recv().await {
            if wr.write_all(line.as_bytes()).await.is_err() || wr.write_all(b"\n").await.is_err() || wr.flush().await.is_err() {
                break;
            }
        }
    });
    let ended = loop {
        buf.clear();
        let r = tokio::select! {
            r = read_line(&mut reader, &mut buf) => r,
            _ = &mut *stop => break true,
        };
        match r {
            Ok(0) | Err(_) => break false,
            Ok(_) => {
                let line = String::from_utf8_lossy(&buf).trim().to_string();
                if line.is_empty() {
                    continue;
                }
                log_line(game, "<", &line);
                let _ = app.emit("ach-log", json!({"game": game}));
                match serde_json::from_str::<Value>(&line) {
                    Ok(v) if v.is_object() => handle(app, game, &v),
                    _ => log_line(game, "!", "not a JSON object"),
                }
            }
        }
    };
    live(|m| { if let Some(l) = m.get_mut(game) { l.tx = None; l.connected = false; } });
    writer.abort();
    log_line(game, "*", "disconnected");
    let _ = app.emit("ach-log", json!({"game": game}));
    !ended
}

/// One line, up to MAX_LINE bytes (a longer one is read through and dropped).
async fn read_line<R: tokio::io::AsyncBufRead + Unpin>(r: &mut R, out: &mut Vec<u8>) -> std::io::Result<usize> {
    use tokio::io::AsyncBufReadExt;
    let (mut total, mut over) = (0usize, false);
    loop {
        let (done, used) = {
            let avail = r.fill_buf().await?;
            if avail.is_empty() {
                if over {
                    out.clear();
                }
                return Ok(total);
            }
            let (part, done, used) = match avail.iter().position(|b| *b == b'\n') {
                Some(i) => (&avail[..i], true, i + 1),
                None => (avail, false, avail.len()),
            };
            if !over && out.len() + part.len() <= MAX_LINE {
                out.extend_from_slice(part);
            } else {
                over = true;
            }
            (done, used)
        };
        r.consume(used);
        total += used;
        if done {
            if over {
                out.clear();
            }
            return Ok(total);
        }
    }
}

/// A message from the game ("From the recomp", format 1).
fn handle(app: &AppHandle, game: &str, m: &Value) {
    let dir = app.state::<App>().dir.clone();
    let t = m.get("t").and_then(Value::as_str).unwrap_or("");
    let id = num(m, "id").map(|x| x as u32);
    match t {
        "hello" => {
            let list = live(|x| x.get_mut(game).map(|l| { l.hello = Some(m.clone()); l.list.clone() })).flatten().or_else(|| list_for(&dir, game));
            if let Some(g) = m.get("game").and_then(Value::as_str).filter(|g| !g.is_empty() && *g != game) {
                log_line(game, "!", &format!("the game says it's \"{g}\""));
            }
            // The launcher shows the toast; the runtime keeps its own quiet.
            send(app, game, json!({"t": "quiet"}));
            let version = live(|x| x.get(game).map(|l| l.version.clone())).unwrap_or_default();
            let checked = list.as_ref().and_then(|l| l.get("versions")).and_then(Value::as_str).unwrap_or("").to_string();
            let list = list.filter(|_| {
                let ok = version_ok(&checked, &version);
                if !ok {
                    let why = format!("its rules were checked on {checked}, and this is {version}");
                    log_line(game, "!", &format!("list paused: {why}"));
                    live(|x| { if let Some(l) = x.get_mut(game) { l.paused = Some(why); } });
                }
                ok
            });
            // Dreamcast lists work through events for now: the launcher reads no Dreamcast memory
            // yet, so a list with memory rules is refused (its events still unlock).
            let list = list.filter(|l| {
                let why = memory_refused(l);
                if let Some(why) = &why {
                    log_line(game, "!", why);
                    live(|x| { if let Some(e) = x.get_mut(game) { e.paused = Some(why.clone()); } });
                }
                why.is_none()
            });
            if let Some(list) = list {
                let rules: Vec<Value> = entries(&list).into_iter().filter_map(|a| { let tr = a.get("trigger").and_then(Value::as_str).filter(|s| !s.trim().is_empty())?; Some(json!({"id": num(&a, "id")?, "trigger": tr})) }).collect();
                let boards = list.get("leaderboards").cloned().filter(|b| b.as_array().map(|a| !a.is_empty()).unwrap_or(false));
                let presence = list.get("rich_presence").cloned().filter(|p| !p.is_null());
                if !rules.is_empty() || boards.is_some() || presence.is_some() {
                    let done = unlocked_ids(&dir, game, is_draft(Some(&list)));
                    let mut msg = json!({"t": "list", "achievements": rules, "unlocked": done});
                    if let Some(b) = boards {
                        msg["leaderboards"] = b;
                    }
                    if let Some(p) = presence {
                        msg["rich_presence"] = p;
                    }
                    send(app, game, msg);
                }
            }
            let _ = app.emit("ach-changed", json!({"game": game}));
        }
        "list_ok" => {}
        "lboard_start" => {
            let b = board_of(&dir, game, m.get("id"));
            tracker(app, Some(json!({"game": game, "board": m.get("id"), "title": b.as_ref().and_then(|b| b.get("title")).cloned().unwrap_or(json!("Leaderboard")), "format": b.as_ref().and_then(|b| b.get("format")).cloned().unwrap_or(json!("score")), "started": now_ms()})));
        }
        "lboard_cancel" => tracker(app, None),
        "lboard" => {
            let Some(value) = m.get("value").and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64))) else { return };
            let Some(session) = live(|x| x.get(game).map(|l| l.session.clone())) else { return };
            let e = LbEntry { game: game.into(), session, board: m.get("id").cloned().unwrap_or(Value::Null), value, at: now(), frame: num(m, "frame"), synced: false };
            with_store(&dir, |d| { d.lboards.push(e); if d.lboards.len() > 2000 { d.lboards.retain(|x| !x.synced); } ((), true) });
            let a = app.clone();
            tauri::async_runtime::spawn(async move { sync(&a).await; });
        }
        "presence" => {
            let text = m.get("text").and_then(Value::as_str).unwrap_or("").trim().chars().take(128).collect::<String>();
            presence(app, game, text);
        }
        "native_list" => {
            let names: Vec<Value> = m.get("achievements").and_then(Value::as_array).cloned().unwrap_or_default().into_iter()
                .filter_map(|a| {
                    let id = num(&a, "id")?;
                    let st = |k: &str| a.get(k).and_then(Value::as_str).unwrap_or("").chars().take(200).collect::<String>();
                    Some(json!({"id": id, "title": st("title"), "description": st("description"), "gamerscore": num(&a, "gamerscore").unwrap_or(0)}))
                })
                .take(1000)
                .collect();
            if !names.is_empty() {
                let sid = live(|x| x.get(game).map(|l| l.session.clone()));
                with_store(&dir, |d| {
                    d.native.insert(game.into(), names);
                    if let Some(x) = sid.as_ref().and_then(|s| d.sessions.get_mut(s)) {
                        x.native_pending = true;
                    }
                    ((), true)
                });
                let a = app.clone();
                tauri::async_runtime::spawn(async move { sync(&a).await; });
                let _ = app.emit("ach-changed", json!({"game": game}));
            }
        }
        "unlock" => {
            if let Some(id) = id {
                record(app, game, id, "memory", num(m, "frame"), false, None);
            }
        }
        "progress" => {
            if let (Some(id), Some(v), Some(tg)) = (id, num(m, "value"), num(m, "target")) {
                with_store(&dir, |d| { d.progress.entry(game.into()).or_default().insert(id, (v, tg)); ((), true) });
                let _ = app.emit("ach-changed", json!({"game": game}));
            }
        }
        "native" => {
            if let Some(nid) = id {
                // A native list can give its achievements its own ids: "native" says which is which.
                let list = live(|x| x.get(game).and_then(|l| l.list.clone())).or_else(|| list_for(&dir, game));
                let on_list = list.as_ref().map(entries).unwrap_or_default();
                let mapped = on_list.iter().find(|a| num(a, "native") == Some(nid as u64)).and_then(|a| num(a, "id")).map(|x| x as u32).unwrap_or(nid);
                // Not a number an achievement can have, and the list doesn't name it: something else the game handed out.
                if mapped > NATIVE_ID_MAX && !on_list.iter().any(|a| num(a, "id") == Some(mapped as u64)) {
                    log_line(game, "*", &format!("{nid} from the game isn't an achievement (its table can't hold that number): left out"));
                    return;
                }
                let earlier = m.get("earlier").and_then(Value::as_bool).unwrap_or(false);
                record(app, game, mapped, "native", num(m, "frame"), earlier, None);
            }
        }
        "event" => {
            let name = m.get("name").and_then(Value::as_str).unwrap_or("");
            let list = live(|x| x.get(game).and_then(|l| l.list.clone())).or_else(|| list_for(&dir, game));
            let frame = num(m, "frame");
            // "earlier": the player already had it (a save's), so it's kept but never Ranked.
            let earlier = m.get("earlier").and_then(Value::as_bool).unwrap_or(false);
            match id_for_event(list.as_ref(), name) {
                Some(aid) => record(app, game, aid, "event", frame, earlier, None),
                None => record_event_when_fresh(app, game, name, frame, earlier),
            }
        }
        "save_loaded" => {
            let sid = live(|x| x.get_mut(game).map(|l| { l.save_loaded = Some(Instant::now()); l.session.clone() }));
            if let Some(sid) = sid {
                with_store(&dir, |d| { if let Some(x) = d.sessions.get_mut(&sid) { x.save_loaded.push(now()); x.checkins.push(now()); } ((), true) });
                let a = app.clone();
                tauri::async_runtime::spawn(async move { checkin(&a, &sid, json!({"save_loaded": true})).await; });
            }
        }
        "casual" => {
            let reason = m.get("reason").and_then(Value::as_str).unwrap_or("casual").chars().take(40).collect::<String>();
            let sid = live(|x| x.get_mut(game).map(|l| { l.casual = Some(reason.clone()); l.session.clone() }));
            if let Some(sid) = sid {
                with_store(&dir, |d| { if let Some(x) = d.sessions.get_mut(&sid) { x.casual = Some(reason.clone()); x.checkins.push(now()); } ((), true) });
                let a = app.clone();
                tauri::async_runtime::spawn(async move { checkin(&a, &sid, json!({"casual": reason})).await; });
            }
        }
        "broken" => {
            if let Some(id) = id {
                let why = m.get("why").and_then(Value::as_str).unwrap_or("it reads memory this game doesn't have").chars().take(200).collect::<String>();
                with_store(&dir, |d| { d.broken.entry(game.into()).or_default().insert(id, why); ((), true) });
                let _ = app.emit("ach-changed", json!({"game": game}));
            }
        }
        "mem" => {
            if let Some(seq) = num(m, "seq") {
                let hex = m.get("hex").and_then(Value::as_str).unwrap_or("").to_string();
                if let Some(tx) = live(|x| x.get_mut(game).and_then(|l| l.peeks.remove(&seq))) {
                    let _ = tx.send(hex);
                }
            }
        }
        _ => log_line(game, "!", &format!("unknown message \"{t}\"")),
    }
}

fn unlocked_ids(dir: &Path, game: &str, test: bool) -> Vec<u32> {
    with_store(dir, |d| {
        // Casual ones stay out, so the game checks them again and earning one live moves it up.
        // The library starts every rule waiting for it to be false first, so one that's already
        // true (a loaded save) doesn't fire again straight away.
        let mut v: Vec<u32> = d.unlocks.iter().filter(|u| u.game == game && u.test == test && !is_casual(u)).map(|u| u.id).collect();
        v.sort();
        v.dedup();
        (v, false)
    })
}

/// What became of an unlock that came in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kept {
    /// First time: kept.
    New,
    /// It was Casual and has now been earned live: it takes the old one's place and goes to the
    /// website again, which moves it up to Ranked.
    Upgraded,
    /// Already there (Ranked, or Casual again): nothing changes.
    Had,
}

/// Casual as the tab shows it: what the website said, else what this PC decided.
fn is_casual(u: &Unlock) -> bool {
    u.ranked.map(|r| !r).unwrap_or(u.casual)
}

/// Adds an unlock to the store's list. One that was Casual before and comes in now with nothing
/// against it (earned live in a session) replaces the old one and is sent again: before, the
/// second time was dropped as "already unlocked", so a Casual unlock could never become Ranked.
/// Pure, for tests.
fn keep_unlock(unlocks: &mut Vec<Unlock>, u: Unlock) -> Kept {
    match unlocks.iter_mut().find(|x| x.game == u.game && x.id == u.id && x.test == u.test) {
        None => {
            unlocks.push(u);
            Kept::New
        }
        Some(x) if is_casual(x) && !u.casual && !u.earlier => {
            *x = u;
            Kept::Upgraded
        }
        Some(_) => Kept::Had,
    }
}

/// What an unlock is recorded with: the running session's.
#[derive(Clone)]
struct RecCtx {
    session: String,
    casual: Option<String>,
    voided: Vec<String>,
    after_load: bool,
    list: Option<Value>,
    name: String,
}

fn rec_ctx(game: &str) -> Option<RecCtx> {
    live(|m| m.get(game).map(ctx_of))
}

fn ctx_of(l: &Live) -> RecCtx {
    RecCtx { session: l.session.clone(), casual: l.casual.clone(), voided: l.voided.clone(), after_load: l.save_loaded.map(|t| t.elapsed().as_secs() < AFTER_LOAD_SECS).unwrap_or(false), list: l.list.clone(), name: l.name.clone() }
}

/// An unlock: kept here first, then the toast, then the website.
fn record(app: &AppHandle, game: &str, id: u32, source: &str, frame: Option<u64>, earlier: bool, why: Option<&str>) {
    let Some(ctx) = rec_ctx(game) else { return };
    record_with(app, game, ctx, id, source, frame, earlier, why, None);
}

/// An event the session's list doesn't have: that can be the saved copy, from before the
/// achievement was added, so it's looked up again once the fresh list is there. It counts as it
/// did when the game sent it, also when the game has closed by then.
fn record_event_when_fresh(app: &AppHandle, game: &str, name: &str, frame: Option<u64>, earlier: bool) {
    let Some((fresh, ctx)) = live(|m| m.get(game).map(|l| (l.fresh.clone(), ctx_of(l)))) else { return };
    // The old list isn't needed anymore, and a game can send many of these while they wait.
    let ctx = RecCtx { list: None, ..ctx };
    let at = now();
    let (app, game, name) = (app.clone(), game.to_string(), name.to_string());
    tauri::async_runtime::spawn(async move {
        let list = when_fresh(fresh).await;
        let Some(id) = id_for_event(list.as_ref(), &name) else {
            log_line(&game, "!", &format!("no achievement for event \"{name}\""));
            return;
        };
        record_with(&app, &game, RecCtx { list, ..ctx }, id, "event", frame, earlier, None, Some(at));
    });
}

/// The same, with the session it belongs to given (after the game closed, its session is no
/// longer running) and its own time when the game wrote one.
#[allow(clippy::too_many_arguments)]
fn record_with(app: &AppHandle, game: &str, ctx: RecCtx, id: u32, source: &str, frame: Option<u64>, earlier: bool, why: Option<&str>, at: Option<u64>) {
    let dir = app.state::<App>().dir.clone();
    let RecCtx { session, casual, voided, after_load, list, name } = ctx;
    let list = effective(&dir, game, list.or_else(|| list_for(&dir, game)));
    let reason = if earlier {
        "earlier".to_string()
    } else if let Some(c) = casual {
        format!("casual:{c}")
    } else if !voided.is_empty() {
        format!("voids:{}", voided.join(","))
    } else if after_load || why == Some("save_loaded") {
        "save_loaded".to_string()
    } else {
        why.unwrap_or("").to_string()
    };
    let test = is_draft(list.as_ref());
    let u = Unlock { game: game.into(), id, source: source.into(), at: at.unwrap_or_else(now), session, frame, casual: !reason.is_empty(), reason: reason.clone(), earlier, test, ..Default::default() };
    let (kept, all_done) = with_store(&dir, |d| {
        let kept = keep_unlock(&mut d.unlocks, u.clone());
        if kept == Kept::Had {
            return ((kept, false), false);
        }
        let have: std::collections::HashSet<u32> = d.unlocks.iter().filter(|x| x.game == game && x.test == test).map(|x| x.id).collect();
        ((kept, all_unlocked(list.as_ref(), &have)), true)
    });
    match kept {
        Kept::Had => {
            log_line(game, "*", &format!("{id} was already unlocked"));
            return;
        }
        Kept::Upgraded => {
            log_line(game, "*", &format!("{id} earned again live: it goes to the website again to move up from Casual"));
            crate::trail::note(format!("Achievements {game}: {id} earned again live ({source}), was Casual"));
        }
        Kept::New => crate::trail::note(format!("Achievements {game}: {id} unlocked ({source}{})", if reason.is_empty() { String::new() } else { format!(", Casual: {reason}") })),
    }
    let _ = app.emit("ach-changed", json!({"game": game}));
    if !earlier {
        let e = entry_of(list.as_ref(), id);
        let title = e.as_ref().and_then(|a| a.get("title").and_then(Value::as_str)).map(str::to_string).unwrap_or_else(|| format!("Achievement {id}"));
        let rate = with_store(&dir, |d| (rate_of(d.mine.get(game), id), false));
        let mut card = unlock_card(&title, e.as_ref().map(points_of).unwrap_or(0), &name, !reason.is_empty(), rate);
        if let Some(icon) = e.as_ref().and_then(icon_of) {
            card["icon"] = json!(icon);
        }
        if reason == "save_loaded" {
            // A save's old unlocks come in a rush: one toast for all of them.
            let first = live(|m| m.get_mut(game).map(|l| { l.burst.push(card.clone()); l.burst.len() == 1 })).unwrap_or(false);
            if first {
                let (a, g) = (app.clone(), game.to_string());
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    let cards = live(|m| m.get_mut(&g).map(|l| std::mem::take(&mut l.burst))).unwrap_or_default();
                    match cards.len() {
                        0 => {}
                        1 => toast(&a, cards[0].clone()),
                        n => toast(&a, json!({"title": format!("{n} achievements from your save"), "points": cards.iter().filter_map(|c| c.get("points").and_then(Value::as_u64)).sum::<u64>(), "game": cards[0].get("game"), "casual": true, "many": n})),
                    }
                });
            }
        } else {
            toast(app, card);
        }
        if all_done {
            // A draft test shows the toast, but the game isn't Mastered for real.
            if !test {
                with_store(&dir, |d| { d.mastered_seen.insert(game.into(), true); ((), true) });
            }
            toast(app, mastered_card(&name, list.as_ref()));
        }
    }
    let a = app.clone();
    tauri::async_runtime::spawn(async move { sync(&a).await; });
}

// ---------- sending to the account ----------

static SYNCING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

async fn checkin(app: &AppHandle, sid: &str, extra: Value) {
    let dir = app.state::<App>().dir.clone();
    let (server, unsent) = with_store(&dir, |d| (d.sessions.get(sid).map(|s| (s.server.clone(), unsent_checkins(s))).unwrap_or_default(), false));
    // Not on the website yet: the times wait here and go with session-start.
    let Some(server) = server else { return };
    // Check-ins that couldn't go (offline, a busy website) go with this one at their own times, so
    // an unlock made then still counts as made while playing.
    let mut body = json!({"session": server, "times": unsent});
    if let (Some(b), Some(e)) = (body.as_object_mut(), extra.as_object()) {
        for (k, v) in e {
            b.insert(k.clone(), v.clone());
        }
    }
    if let Ok((200..=299, _)) = call(app, "POST", "checkin", &[], Some(body)).await {
        with_store(&dir, |d| { if let Some(x) = d.sessions.get_mut(sid) { x.sent_checkins = x.checkins.len(); } ((), true) });
    }
}

/// The check-in times the website doesn't have yet (the last 200 at most).
fn unsent_checkins(s: &Session) -> Vec<u64> {
    let from = s.sent_checkins.min(s.checkins.len());
    let rest = &s.checkins[from..];
    rest[rest.len().saturating_sub(200)..].to_vec()
}

/// How long a session the website refused for good waits before it's asked about again (the
/// website may know the game by then: a listing back from a hold, a newer website).
const REFUSED_RETRY_SECS: u64 = 86_400;

/// What one call's answer means for the send list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Sent {
    Ok,
    /// The website answered and said no for good (bad request, no such game or session): that
    /// item is set aside and the rest keep going.
    Refused,
    /// The account can't send (signed out, not a tester): nothing more this time.
    Stop,
    /// Offline, a timeout, a busy or broken website: tried again later.
    Later,
}

/// Only the website's own answer (JSON with an "error") counts as a refusal; a 404 or 400 page
/// from anything in between (a proxy, a deploy in progress) is treated as a hiccup.
fn sent_of(r: &Res<(u16, Value)>) -> Sent {
    match r {
        Ok((200..=299, _)) => Sent::Ok,
        Ok((401 | 403, _)) => Sent::Stop,
        Ok((400 | 404 | 409 | 410 | 413 | 422, v)) if v.get("error").and_then(Value::as_str).is_some() => Sent::Refused,
        _ => Sent::Later,
    }
}

/// The sessions with an unlock or a leaderboard entry the website doesn't have yet.
fn sessions_with_unsent(d: &Store) -> std::collections::HashSet<String> {
    let unlocks = d.unlocks.iter().filter(|u| !u.synced).map(|u| &u.session);
    let entries = d.lboards.iter().filter(|e| !e.synced).map(|e| &e.session);
    unlocks.chain(entries).cloned().collect()
}

/// Sessions to tell the website about now: not on it yet and either still open or with unlocks or
/// leaderboard entries waiting, or with native names to send again. One refused for good waits a day.
fn sessions_to_start(d: &Store, now: u64) -> Vec<Session> {
    let unsent = sessions_with_unsent(d);
    d.sessions
        .values()
        .filter(|s| s.refused.map(|t| now.saturating_sub(t) >= REFUSED_RETRY_SECS).unwrap_or(true))
        .filter(|s| (s.server.is_none() && (s.ended.is_none() || unsent.contains(&s.id))) || s.native_pending)
        .cloned()
        .collect()
}

/// Sessions left open by a launcher that closed or crashed while the game ran: none of them is
/// running now, so each ends at the last time it was seen.
fn close_left_open(d: &mut Store, running: &std::collections::HashSet<String>) -> bool {
    let mut changed = false;
    for s in d.sessions.values_mut() {
        if s.ended.is_none() && !running.contains(&s.id) {
            s.ended = Some(s.checkins.iter().copied().max().unwrap_or(s.started).max(s.started));
            changed = true;
        }
    }
    changed
}

fn refuse(dir: &Path, sid: &str, v: Option<&Value>) {
    let why = v.and_then(|v| v.get("error")).and_then(Value::as_str).map(|e| e.chars().take(120).collect::<String>());
    with_store(dir, |d| {
        if let Some(x) = d.sessions.get_mut(sid) {
            x.refused = Some(now());
            x.refused_why = why.clone();
        }
        ((), true)
    });
    crate::trail::note(format!("Achievements: the website refused session {sid} ({}); the rest still go", why.unwrap_or_default()));
}

/// Tries again later after a hiccup: one try waiting at a time, a minute first, then twice as long
/// each time up to about half an hour. A sync that gets everything through starts over at a minute.
static RETRY_WAITING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static RETRY_STEP: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

fn retry_delay(step: u32) -> u64 {
    60u64 << step.min(5)
}

fn retry_later(app: &AppHandle) {
    if RETRY_WAITING.swap(true, Ordering::SeqCst) {
        return;
    }
    let step = RETRY_STEP.fetch_add(1, Ordering::SeqCst);
    let a = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(retry_delay(step))).await;
        RETRY_WAITING.store(false, Ordering::SeqCst);
        sync(&a).await;
    });
}

/// At start: what an earlier run left unsent goes now, without waiting for a game to be played.
pub fn sync_at_start(app: &AppHandle) {
    let a = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(20)).await;
        sync(&a).await;
    });
}

/// Everything not on the website yet: sessions it hasn't heard of (with their start and check-in
/// times, so it can judge them), then their unlocks. Each session goes on its own: one the website
/// refuses for good is set aside and the others still go. A hiccup stops it and it tries again
/// later by itself.
pub async fn sync(app: &AppHandle) {
    let _one = SYNCING.lock().await;
    let dir = app.state::<App>().dir.clone();
    if !allowed() || crate::cloud::token(&dir).is_none() {
        return;
    }
    let running: std::collections::HashSet<String> = live(|m| m.values().map(|l| l.session.clone()).collect());
    let starts = with_store(&dir, |d| {
        let changed = close_left_open(d, &running);
        (sessions_to_start(d, now()), changed)
    });
    for s in starts {
        let mut body = json!({"game": s.game, "version": s.version, "started": s.started, "checkins": s.checkins, "local": s.id});
        if let Some(c) = &s.casual {
            body["casual"] = json!(c);
        }
        if !s.save_loaded.is_empty() {
            body["save_loaded"] = json!(s.save_loaded);
        }
        if let Some(e) = s.ended {
            body["ended"] = json!(e);
        }
        if let Some(f) = with_store(&dir, |d| (d.found.get(&s.game).cloned(), false)) {
            body["unlock_folder"] = json!(f);
        }
        if let Some(t) = &s.title {
            body["title_id"] = json!(t);
        }
        // The game's own names for its achievements, as its runtime sent them. The same "local"
        // again gets the same session back, so this is safe to send a second time.
        if let Some(n) = with_store(&dir, |d| (d.native.get(&s.game).cloned(), false)) {
            body["native"] = json!(n);
            body["console"] = json!("x360");
        }
        let r = call(app, "POST", "session-start", &[], Some(body)).await;
        match sent_of(&r) {
            Sent::Ok => {
                let v = r.map(|x| x.1).unwrap_or_default();
                let server = v.get("session").map(|x| x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string())).filter(|x| !x.is_empty() && x != "null");
                if let Some(server) = server {
                    with_store(&dir, |d| { if let Some(x) = d.sessions.get_mut(&s.id) { x.server = Some(server); x.sent_checkins = x.checkins.len(); x.native_pending = false; x.refused = None; x.refused_why = None; } ((), true) });
                }
            }
            Sent::Refused => refuse(&dir, &s.id, r.as_ref().ok().map(|x| &x.1)),
            Sent::Stop => return,
            Sent::Later => {
                retry_later(app);
                return;
            }
        }
    }
    let sends: Vec<String> = with_store(&dir, |d| {
        let mut v: Vec<String> = d.unlocks.iter().filter(|u| !u.synced).map(|u| u.session.clone()).collect();
        v.sort();
        v.dedup();
        (v, false)
    });
    for sid in sends {
        let (server, list): (Option<String>, Vec<Unlock>) = with_store(&dir, |d| ((d.sessions.get(&sid).filter(|s| s.refused.is_none()).and_then(|s| s.server.clone()), d.unlocks.iter().filter(|u| u.session == sid && !u.synced).cloned().collect()), false));
        let Some(server) = server else { continue };
        if list.is_empty() {
            continue;
        }
        let game = list[0].game.clone();
        let names = effective(&dir, &game, list_for(&dir, &game));
        let items: Vec<Value> = list
            .iter()
            .map(|u| {
                let mut o = json!({"id": u.id, "source": u.source, "at": u.at});
                if u.casual {
                    o["casual"] = json!(true);
                    o["reason"] = json!(u.reason);
                }
                if u.earlier {
                    o["earlier"] = json!(true);
                }
                if let Some(f) = u.frame {
                    o["frame"] = json!(f);
                }
                if u.source == "native" {
                    if let Some(e) = entry_of(names.as_ref(), u.id) {
                        for k in ["title", "description", "gamerscore"] {
                            if let Some(v) = e.get(k) {
                                o[k] = v.clone();
                            }
                        }
                    }
                }
                o
            })
            .collect();
        let r = call(app, "POST", "unlocks", &[], Some(json!({"session": server, "unlocks": items}))).await;
        match sent_of(&r) {
            Sent::Ok => {
                let v = r.map(|x| x.1).unwrap_or_default();
                let results = v.get("results").and_then(Value::as_array).cloned().unwrap_or_default();
                with_store(&dir, |d| {
                    for u in d.unlocks.iter_mut().filter(|u| u.session == sid && list.iter().any(|x| x.id == u.id && x.game == u.game)) {
                        u.synced = true;
                        if let Some(r) = results.iter().find(|r| num(r, "id") == Some(u.id as u64)) {
                            u.ranked = r.get("ranked").and_then(Value::as_bool);
                            u.server_reason = r.get("reason").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
                            // The website ran this session as a draft test.
                            if u.server_reason.as_deref() == Some("draft") {
                                u.test = true;
                            }
                        }
                    }
                    ((), true)
                });
                let _ = app.emit("ach-changed", json!({"game": game}));
                // The page and the sidebar show the profile: it's asked for again.
                let _ = app.emit("ach-profile", json!({}));
                completion_toasts(app, &game, &v);
                // Last, what the unlocks did to their profile: a new level, or a new reward.
                for card in v.get("profile").map(|p| profile_cards(p, &crate::net::base())).unwrap_or_default() {
                    toast(app, card);
                }
            }
            Sent::Refused => {
                // The website no longer has this session: it's started again (the same "local"
                // finds it if it's there) once the day's wait is over.
                with_store(&dir, |d| { if let Some(x) = d.sessions.get_mut(&sid) { x.server = None; } ((), true) });
                refuse(&dir, &sid, r.as_ref().ok().map(|x| &x.1));
            }
            Sent::Stop => return,
            Sent::Later => {
                retry_later(app);
                return;
            }
        }
    }
    match sync_lboards(app).await {
        Sent::Stop => return,
        Sent::Later => return retry_later(app),
        Sent::Ok | Sent::Refused => {}
    }
    // Everything that could go went: the next hiccup waits a minute again.
    RETRY_STEP.store(0, Ordering::SeqCst);
}

/// The website says a game is now Beaten or Mastered, or an event is done: their toasts, after the
/// unlocks' own. A batch that makes a game both shows only Mastered; each shows once.
fn completion_toasts(app: &AppHandle, game: &str, v: &Value) {
    let dir = app.state::<App>().dir.clone();
    let mastered = v.get("mastered").and_then(Value::as_bool).unwrap_or(false);
    let beaten = v.get("beaten").and_then(Value::as_bool).unwrap_or(false);
    let (show_m, show_b) = with_store(&dir, |d| {
        let (pm, pb) = (d.mastered_seen.get(game).copied().unwrap_or(false), d.beaten.get(game).copied().unwrap_or(false));
        if mastered {
            d.mastered_seen.insert(game.into(), true);
        }
        if beaten {
            d.beaten.insert(game.into(), true);
        }
        let new_m = mastered && !pm;
        ((new_m, beaten && !pb && !new_m && !mastered), new_m || (beaten && !pb))
    });
    let name = game_name(app, game);
    if show_m {
        toast(app, mastered_card(&name, effective(&dir, game, list_for(&dir, game)).as_ref()));
    }
    if show_b {
        toast(app, json!({"title": name, "beaten": true}));
    }
    for e in v.get("events").and_then(Value::as_array).cloned().unwrap_or_default() {
        let title = e.get("title").and_then(Value::as_str).unwrap_or("").to_string();
        if !title.is_empty() {
            toast(app, json!({"title": title, "event": true}));
        }
    }
}

/// Under this share of a game's players (5%), an unlock is a Rare Unlock.
const RARE_UNDER: f64 = 0.05;

/// The share of a game's players who have an achievement (0 to 1), from the website's last answer
/// for the game. None when it hasn't said: nobody has it yet, or the answer never came.
fn rate_of(mine: Option<&Value>, id: u32) -> Option<f64> {
    let r = mine?.get("rarity")?.get(id.to_string())?.get("rate")?.as_f64()?;
    // Older answers gave a percentage (12.5) rather than a share (0.125).
    let r = if r > 1.0 { r / 100.0 } else { r };
    (r > 0.0 && r <= 1.0).then_some(r)
}

/// An unlock's popup. A Casual unlock adds no Ranked points, so it's never a Rare Unlock.
fn unlock_card(title: &str, points: u64, game: &str, casual: bool, rate: Option<f64>) -> Value {
    let mut card = json!({"title": title, "points": points, "game": game, "casual": casual});
    if let Some(r) = rate {
        card["rate"] = json!(r);
        card["rare"] = json!(!casual && r < RARE_UNDER);
    }
    card
}

/// The popups a batch of unlocks brings for the player's profile, from the website's answer
/// (`profile`: their level now, the level they rose from, and the rewards that are new). One popup
/// at most: a new level with what it unlocked, or the rewards on their own. A player who was
/// playing before profiles opened gets one look at their level, not a popup for everything they
/// already had. `site` is where the website's pictures are.
fn profile_cards(p: &Value, site: &str) -> Vec<Value> {
    let level = match p.get("level") {
        Some(l) if num(l, "level").is_some() => l.clone(),
        _ => return Vec::new(),
    };
    if p.get("first").and_then(Value::as_bool).unwrap_or(false) {
        return vec![json!({"welcome": true, "level": level})];
    }
    let mut rewards: Vec<Value> = p.get("rewards").and_then(Value::as_array).map(|l| l.iter().filter(|r| r.is_object()).map(|r| reward_of(r, site)).collect()).unwrap_or_default();
    // What they can wear comes first: a calling card says more than the badge that came with it.
    const KINDS: [&str; 5] = ["card", "ring", "title", "icon", "badge"];
    rewards.sort_by_key(|r| KINDS.iter().position(|k| r.get("kind").and_then(Value::as_str) == Some(k)).unwrap_or(KINDS.len()));
    if let Some(up) = p.get("up").filter(|u| num(u, "to").is_some()) {
        return vec![json!({"level_up": up, "level": level, "rewards": rewards})];
    }
    if rewards.is_empty() {
        return Vec::new();
    }
    vec![json!({"rewards": rewards})]
}

/// A reward as the popup shows it: the website's own, with its pictures' full addresses.
fn reward_of(r: &Value, site: &str) -> Value {
    let mut r = r.clone();
    for k in ["art", "art_small"] {
        if let Some(path) = r.get(k).and_then(Value::as_str).filter(|a| a.starts_with('/')).map(str::to_string) {
            r[k] = json!(format!("{site}{path}"));
        }
    }
    r
}

/// The consoles a list can say it's for. Dreamcast ("dc") lists unlock through events only.
pub const CONSOLES: [&str; 2] = ["x360", "dc"];
const EVENTS_ONLY: [&str; 1] = ["dc"];

/// Why a list's memory rules can't be used here, when they can't: a console the launcher reads no
/// memory for yet (Dreamcast).
pub fn memory_refused(list: &Value) -> Option<String> {
    let console = list.get("console").and_then(Value::as_str).unwrap_or("");
    let has_rules = entries(list).iter().any(|a| a.get("trigger").and_then(Value::as_str).is_some_and(|t| !t.trim().is_empty()));
    (EVENTS_ONLY.contains(&console) && has_rules).then(|| "Dreamcast achievements work through the game's events for now: memory rules aren't read on Dreamcast yet.".to_string())
}

fn game_name(app: &AppHandle, game: &str) -> String {
    live(|m| m.get(game).map(|l| l.name.clone())).or_else(|| app.state::<App>().lib.lock().unwrap().installed.get(game).map(|g| g.name.clone())).or_else(|| crate::game_of(&app.state::<App>(), game).map(|p| p.game.name)).unwrap_or_else(|| game.to_string())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// A leaderboard from the game's list, by its id.
fn board_of(dir: &Path, game: &str, id: Option<&Value>) -> Option<Value> {
    let id = id?;
    let list = live(|x| x.get(game).and_then(|l| l.list.clone())).or_else(|| list_for(dir, game))?;
    list.get("leaderboards")?.as_array()?.iter().find(|b| b.get("id") == Some(id) || (b.get("id").and_then(Value::as_u64).is_some() && b.get("id").and_then(Value::as_u64) == id.as_u64())).cloned()
}

/// Leaderboard entries not on the website yet. One just made gets its answer shown: a New Best
/// toast, or a quiet "Not your best" in the tracker. What stopped it, or Ok when all of them went.
async fn sync_lboards(app: &AppHandle) -> Sent {
    let dir = app.state::<App>().dir.clone();
    let pending: Vec<(LbEntry, Option<String>)> = with_store(&dir, |d| {
        let v = d.lboards.iter().filter(|e| !e.synced).map(|e| (e.clone(), d.sessions.get(&e.session).and_then(|s| s.server.clone()))).collect();
        (v, false)
    });
    for (e, server) in pending {
        let Some(server) = server else { continue };
        let r = call(app, "POST", "lboard", &[], Some(json!({"session": server, "board": e.board, "value": e.value, "at": e.at}))).await;
        let sent = sent_of(&r);
        with_store(&dir, |d| ((), entry_answered(d, &e, sent)));
        match sent {
            Sent::Ok => entry_shown(app, &dir, &e, &r.map(|x| x.1).unwrap_or_default()),
            Sent::Refused => {}
            Sent::Stop | Sent::Later => return sent,
        }
    }
    Sent::Ok
}

/// Takes an entry off the send list once the website has it, or refused it for good (a board that's
/// gone). Anything else leaves it waiting. Whether the store changed.
fn entry_answered(d: &mut Store, e: &LbEntry, sent: Sent) -> bool {
    if matches!(sent, Sent::Stop | Sent::Later) {
        return false;
    }
    // Two entries can be the same in every way (one board, one value, one second): each answer is for one.
    let same = |x: &&mut LbEntry| !x.synced && x.session == e.session && x.board == e.board && x.at == e.at && x.value == e.value;
    let Some(x) = d.lboards.iter_mut().find(same) else { return false };
    x.synced = true;
    true
}

/// Shows the website's answer (`v`) to an entry just made.
fn entry_shown(app: &AppHandle, dir: &Path, e: &LbEntry, v: &Value) {
    if now().saturating_sub(e.at) < 120 {
        let b = board_of(dir, &e.game, Some(&e.board));
        let title = b.as_ref().and_then(|b| b.get("title")).and_then(Value::as_str).unwrap_or("Leaderboard").to_string();
        let format = b.as_ref().and_then(|b| b.get("format")).and_then(Value::as_str).unwrap_or("score").to_string();
        if v.get("new_best").and_then(Value::as_bool).unwrap_or(false) {
            let rank = v.get("ranked").and_then(Value::as_bool).unwrap_or(false).then(|| num(v, "rank")).flatten();
            toast(app, json!({"title": title, "best": true, "value": e.value, "format": format, "rank": rank}));
        } else {
            notice(app, "not_best");
        }
    }
    let _ = app.emit("ach-changed", json!({"game": e.game}));
}

// ---------- the tracker and rich presence ----------

static TRACKER: Mutex<Option<Value>> = Mutex::new(None);

/// The small leaderboard tracker in the overlay's corner (None hides it).
fn tracker(app: &AppHandle, t: Option<Value>) {
    let show = t.is_some();
    *TRACKER.lock().unwrap() = t.clone();
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        let w = match a.get_webview_window("toast") {
            Some(w) => w,
            None if show => match build_toast(&a) { Ok(w) => w, Err(_) => return },
            None => return,
        };
        if show {
            place_toast(&a, &w);
            show_toast_window(&w);
        }
        let _ = a.emit_to("toast", "ach-tracker", t.unwrap_or(Value::Null));
        if !show && TOASTS.lock().unwrap().is_empty() {
            let _ = a.emit_to("toast", "ach-toast", json!({}));
        }
    });
}

/// A quiet line in the tracker for a few seconds ("not_best").
fn notice(app: &AppHandle, kind: &str) {
    if TRACKER.lock().unwrap().is_some() {
        let _ = app.emit_to("toast", "ach-notice", json!({"kind": kind}));
    }
}

#[tauri::command]
pub fn ach_tracker_get() -> Value {
    TRACKER.lock().unwrap().clone().unwrap_or(Value::Null)
}

struct Presence {
    sent: String,
    sent_at: Option<Instant>,
    pending: String,
    waiting: bool,
}

static PRESENCE: Mutex<Option<HashMap<String, Presence>>> = Mutex::new(None);

/// The game's rich presence: to the website at most every 15 seconds and only when it changed,
/// and to Discord's state line when Discord status is on.
fn presence(app: &AppHandle, game: &str, text: String) {
    if text.is_empty() {
        return;
    }
    if crate::g_discord(&app.state::<App>()) {
        crate::discord::send(crate::discord::Msg::State(text.clone()));
    }
    let wait = {
        let mut g = PRESENCE.lock().unwrap();
        let m = g.get_or_insert_with(HashMap::new);
        let p = m.entry(game.into()).or_insert(Presence { sent: String::new(), sent_at: None, pending: String::new(), waiting: false });
        p.pending = text;
        if p.pending == p.sent || p.waiting {
            return;
        }
        p.waiting = true;
        p.sent_at.map(|t| Duration::from_secs(15).saturating_sub(t.elapsed())).unwrap_or_default()
    };
    let (a, g) = (app.clone(), game.to_string());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(wait).await;
        let text = {
            let mut lk = PRESENCE.lock().unwrap();
            let Some(p) = lk.as_mut().and_then(|m| m.get_mut(&g)) else { return };
            p.waiting = false;
            if p.pending == p.sent {
                return;
            }
            p.sent = p.pending.clone();
            p.sent_at = Some(Instant::now());
            p.sent.clone()
        };
        let dir = a.state::<App>().dir.clone();
        let server = live(|m| m.get(&g).map(|l| l.session.clone())).and_then(|sid| with_store(&dir, |d| (d.sessions.get(&sid).and_then(|s| s.server.clone()), false)));
        if let Some(server) = server {
            let _ = call(&a, "POST", "presence", &[], Some(json!({"session": server, "text": text}))).await;
        }
    });
}

// ---------- ReXGlue's unlock file ----------

struct RexWatch {
    game: String,
    /// The game's id in the library, for its running process (game can be a listing's id).
    pid_key: String,
    install: PathBuf,
    started: u64,
    started_nanos: u32,
    catalog_folder: Option<String>,
    /// The game's title id (from default.xex): its unlock file is achievements/<it>.toml.
    title: Option<String>,
    roots: Vec<PathBuf>,
}

/// `[unlocked.<id>]` sections and their `filetime`, from ReXGlue's achievements/<TITLE ID>.toml.
/// A number no achievement can have (see `NATIVE_ID_MAX`) is left out.
pub fn parse_unlock_file(text: &str) -> BTreeMap<u32, u64> {
    let mut out = BTreeMap::new();
    let mut cur: Option<u32> = None;
    for l in text.lines() {
        let l = l.trim();
        if let Some(sec) = l.strip_prefix('[').and_then(|x| x.strip_suffix(']')) {
            cur = sec.trim().strip_prefix("unlocked.").and_then(|x| {
                let x = x.trim().trim_matches('"');
                x.strip_prefix("0x").or_else(|| x.strip_prefix("0X")).map(|h| u32::from_str_radix(h, 16).ok()).unwrap_or_else(|| x.parse().ok())
            }).filter(|id| *id <= NATIVE_ID_MAX);
            if let Some(id) = cur {
                out.entry(id).or_insert(0);
            }
        } else if let (Some(id), Some(v)) = (cur, l.strip_prefix("filetime").map(|r| r.trim_start()).and_then(|r| r.strip_prefix('='))) {
            if let Ok(ft) = v.trim().parse::<u64>() {
                out.insert(id, filetime_unix(ft));
            }
        }
    }
    out
}

/// A Windows FILETIME (100 ns since 1601) as Unix seconds.
pub fn filetime_unix(ft: u64) -> u64 {
    (ft / 10_000_000).saturating_sub(11_644_473_600)
}

fn title_file(p: &Path) -> bool {
    p.file_name().and_then(|n| n.to_str()).map(|n| n.len() == 13 && n.to_ascii_lowercase().ends_with(".toml") && n[..8].chars().all(|c| c.is_ascii_hexdigit())).unwrap_or(false)
}

/// achievements/<TITLE ID>.toml files in `dir` (its own achievements folder).
fn unlock_files_in(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir.join("achievements")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| title_file(p)).collect()
}

/// Proton can use a Windows-created "Achievements" directory on a
/// case-sensitive host. Prefer the exact spelling, otherwise accept just
/// one real directory. An incomplete lookup must not settle a profile race.
fn managed_achievements(dir: &Path) -> std::io::Result<Option<PathBuf>> {
    use std::io::ErrorKind;

    let exact = dir.join("achievements");
    match std::fs::symlink_metadata(&exact) {
        Ok(info) if info.is_dir() => return Ok(Some(exact)),
        Ok(_) => return Err(ErrorKind::InvalidData.into()),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    let mut choice = None;
    if cfg!(target_os = "linux") {
        for (i, entry) in std::fs::read_dir(dir)?.enumerate() {
            if i >= 512 {
                return Err(ErrorKind::InvalidData.into());
            }
            let entry = entry?;
            if !entry.file_name().eq_ignore_ascii_case("achievements") {
                continue;
            }
            if choice.is_some() || !entry.file_type()?.is_dir() {
                return Err(ErrorKind::InvalidData.into());
            }
            choice = Some(entry.path());
        }
    }
    Ok(choice)
}

/// A remembered profile may have been moved since we chose it. Check
/// from the data folder down so a link cannot redirect the next read.
fn profile_directory(dir: &Path, data: &Path) -> bool {
    let Ok(sub) = dir.strip_prefix(data) else { return true };
    if sub.iter().next().is_some_and(|first| first.eq_ignore_ascii_case("cache")) {
        return false;
    }
    let real = |path: &Path| std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir());
    let mut path = data.to_owned();
    real(data) && sub.components().all(|part| {
        let std::path::Component::Normal(name) = part else { return false };
        path.push(name);
        real(&path)
    })
}

fn usable_unlock_file(file: &Path, install: &Path) -> bool {
    let data = crate::profile::data_dir(install);
    !file.starts_with(&data) || (file.parent().is_some_and(|p| profile_directory(p, &data))
        && std::fs::symlink_metadata(file).is_ok_and(|m| m.is_file()))
}

/// Only look for alternate spellings in the game's own managed profiles.
/// In particular, do not rescan every directory under Documents.
fn profile_unlock_files(dir: &Path, install: &Path) -> Vec<PathBuf> {
    let data = crate::profile::data_dir(install);
    let Ok(sub) = dir.strip_prefix(&data) else { return unlock_files_in(dir) };
    if !profile_directory(dir, &data) {
        return vec![];
    }
    let folder = if sub.components().count() > 2 {
        // A deeper, explicitly named folder still uses the exact catalog spelling.
        let folder = dir.join("achievements");
        if !std::fs::symlink_metadata(&folder).is_ok_and(|m| m.is_dir()) { return vec![]; }
        folder
    } else {
        let Ok(Some(folder)) = managed_achievements(dir) else { return vec![] };
        folder
    };
    std::fs::read_dir(folder).into_iter().flatten().flatten()
        .filter(|e| title_file(&e.path()) && e.file_type().is_ok_and(|t| t.is_file()))
        .map(|e| e.path()).collect()
}

/// Folders a ReXGlue game may keep its user data in: the game's own folder (a few levels down),
/// what the catalog says, and the usual places in the player's folders (two levels down).
fn rex_candidates(w: &RexWatch) -> Vec<PathBuf> {
    // Every ReXGlue game names its file after its own title id, and players have several: without
    // the title, the newest file is as likely to be another game's. Nothing until it's known.
    let Some(title) = w.title.clone() else { return vec![] };
    let mut out = unlock_files_near(w);
    out.retain(|p| is_title_file(p, &title));
    out.sort();
    out.dedup();
    out
}

/// Every ReXGlue unlock file where a game may keep its user data, whichever game's it is.
fn unlock_files_near(w: &RexWatch) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = vec![];
    if let Some(f) = w.catalog_folder.as_deref().map(|f| expand(f, &w.install)) {
        out.extend(profile_unlock_files(&f, &w.install));
        // A folder that's the achievements folder itself.
        out.extend(std::fs::read_dir(&f).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| title_file(p)));
    }
    let mut stack = vec![(w.install.clone(), 0usize)];
    while let Some((d, depth)) = stack.pop() {
        out.extend(profile_unlock_files(&d, &w.install));
        if depth < 3 {
            stack.extend(std::fs::read_dir(&d).into_iter().flatten().flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).map(|e| (e.path(), depth + 1)).take(200));
        }
    }
    let home = dirs::home_dir();
    for r in search_roots() {
        out.extend(files_under(&r, home.as_deref() == Some(r.as_path())));
    }
    // One file reached two ways (the game's folder inside AppData, or a short 8.3 name on Windows
    // beside the long one) is one file: the first path found for it is kept.
    let mut seen = std::collections::HashSet::new();
    out.retain(|p| usable_unlock_file(p, &w.install)
        && seen.insert(std::fs::canonicalize(p).unwrap_or_else(|_| p.clone())));
    out.sort();
    out
}

/// Documents in the languages Windows names it in. When Documents is moved to OneDrive, a game
/// that writes to the plain one in the home folder isn't in the known folder.
const DOCUMENTS: [&str; 7] = ["Documents", "Dokumente", "Documentos", "Documenti", "Mes documents", "Documenten", "Dokumenty"];

/// Unlock files in a root's folders, two levels down. In the home folder itself, not its hidden
/// folders or AppData, which have roots of their own.
fn files_under(r: &Path, home: bool) -> Vec<PathBuf> {
    let mut out = vec![];
    let skip = |e: &std::fs::DirEntry| home && e.file_name().to_str().is_some_and(|n| n.starts_with('.') || n.eq_ignore_ascii_case("AppData"));
    for e in std::fs::read_dir(r).into_iter().flatten().flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false) && !skip(e)).take(800) {
        out.extend(unlock_files_in(&e.path()));
        for e2 in std::fs::read_dir(e.path()).into_iter().flatten().flatten().filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false)).take(60) {
            out.extend(unlock_files_in(&e2.path()));
        }
    }
    out
}

#[cfg(test)]
thread_local! {
    /// Tests keep to their own folders: on Windows the temporary folder is inside %LOCALAPPDATA%,
    /// so other tests' files would turn up as fresh unlock files.
    static NO_ROOTS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// The player's folders a game may keep its user data in, each looked in two levels down.
fn search_roots() -> Vec<PathBuf> {
    #[cfg(test)]
    if NO_ROOTS.with(|c| c.get()) {
        return vec![];
    }
    #[allow(unused_mut)]
    let mut env: Vec<PathBuf> = vec![];
    #[cfg(windows)]
    for k in ["APPDATA", "LOCALAPPDATA"] {
        if let Some(v) = std::env::var_os(k) {
            env.push(PathBuf::from(v));
        }
    }
    roots_for(env, dirs::home_dir(), dirs::document_dir())
}

/// The same, from the given places (pure, for tests).
fn roots_for(env: Vec<PathBuf>, home: Option<PathBuf>, documents: Option<PathBuf>) -> Vec<PathBuf> {
    let mut roots = env;
    if let Some(h) = home {
        roots.push(h.join("Saved Games"));
        roots.push(h.join("AppData").join("LocalLow"));
        roots.push(h.join(".local").join("share"));
        roots.push(h.join(".config"));
        roots.push(h.clone());
        let mut homes = vec![h.clone()];
        homes.extend(std::fs::read_dir(&h).into_iter().flatten().flatten().filter(|e| e.file_name().to_str().is_some_and(|n| n.to_ascii_lowercase().starts_with("onedrive")) && e.path().is_dir()).map(|e| e.path()));
        for base in homes {
            if base != h {
                roots.push(base.clone());
            }
            roots.extend(DOCUMENTS.iter().map(|d| base.join(d)).filter(|d| d.is_dir()));
        }
    }
    if let Some(d) = documents {
        roots.push(d);
    }
    let mut seen = std::collections::HashSet::new();
    roots.retain(|r| r.is_dir() && seen.insert(std::fs::canonicalize(r).unwrap_or_else(|_| r.clone())));
    roots
}

/// The game's title id isn't known (no disc found, nothing in the list): the one unlock file made
/// or changed since it started is its own, since only a running game writes unlocks. Two or more
/// changed at once can't be told apart, so none is taken.
fn unlock_file_since(w: &RexWatch, remembered: Option<&str>) -> Option<PathBuf> {
    let mut all = unlock_files_near(w);
    if let Some(f) = remembered {
        all.extend(profile_unlock_files(&expand(f, &w.install), &w.install));
    }
    let fresh: Vec<PathBuf> = one_each(all).into_iter().filter(|p| changed_since(p, w.started)).collect();
    if fresh.len() == 1 { fresh.into_iter().next() } else { None }
}

/// Modified since the session started (a few seconds' slack).
fn changed_since(p: &Path, started: u64) -> bool {
    std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs() + 5 >= started).unwrap_or(false)
}

/// One path per file (the same file reached two ways counts once).
fn one_each(mut files: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen = std::collections::HashSet::new();
    files.retain(|p| seen.insert(std::fs::canonicalize(p).unwrap_or_else(|_| p.clone())));
    files.sort();
    files
}

/// Without a title id: the one unlock file in the folder it was found in before, or the catalog's
/// folder. Two or more there are several games' and none is taken.
fn lone_unlock_file(w: &RexWatch, remembered: Option<&str>) -> Option<PathBuf> {
    let mut files = vec![];
    if let Some(f) = remembered {
        files.extend(profile_unlock_files(&expand(f, &w.install), &w.install));
    }
    if let Some(f) = w.catalog_folder.as_deref().map(|f| expand(f, &w.install)) {
        files.extend(profile_unlock_files(&f, &w.install));
        files.extend(std::fs::read_dir(&f).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| title_file(p)));
    }
    files.retain(|p| usable_unlock_file(p, &w.install));
    let files = one_each(files);
    if files.len() == 1 { files.into_iter().next() } else { None }
}

/// A folder from the catalog: {game} is the game's folder; %APPDATA%, %LOCALAPPDATA%,
/// %USERPROFILE% and %DOCUMENTS% the player's own.
fn expand(f: &str, install: &Path) -> PathBuf {
    let mut s = f.replace("{game}", &install.to_string_lossy());
    let pairs: Vec<(&str, Option<PathBuf>)> = vec![
        ("%APPDATA%", std::env::var_os("APPDATA").map(PathBuf::from).or_else(dirs::config_dir)),
        ("%LOCALAPPDATA%", std::env::var_os("LOCALAPPDATA").map(PathBuf::from).or_else(dirs::data_local_dir)),
        ("%USERPROFILE%", dirs::home_dir()),
        ("%DOCUMENTS%", dirs::document_dir()),
    ];
    for (k, v) in pairs {
        if let Some(v) = v {
            s = s.replace(k, &v.to_string_lossy());
        }
    }
    PathBuf::from(s)
}

/// The other way: a folder written for the catalog, without the player's name in it.
fn unexpand(p: &Path, install: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    let pairs: Vec<(Option<PathBuf>, &str)> = vec![
        (Some(install.to_path_buf()), "{game}"),
        (std::env::var_os("LOCALAPPDATA").map(PathBuf::from), "%LOCALAPPDATA%"),
        (std::env::var_os("APPDATA").map(PathBuf::from), "%APPDATA%"),
        (dirs::document_dir(), "%DOCUMENTS%"),
        (dirs::home_dir(), "%USERPROFILE%"),
    ];
    for (k, v) in pairs {
        if let Some(k) = k.filter(|k| !k.as_os_str().is_empty()) {
            if let Ok(rest) = p.strip_prefix(&k) {
                return if rest.as_os_str().is_empty() { v.to_string() } else { format!("{v}{}{}", std::path::MAIN_SEPARATOR, rest.display()) };
            }
        }
    }
    s
}

fn newest(files: Vec<PathBuf>) -> Option<PathBuf> {
    files.into_iter().max_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
}

/// The seconds after the game starts at which its achievement table is looked for again, until it's
/// found: the game opens (and a ReXGlue game maps) its disc image or files as it loads.
const TABLE_TRIES: [u64; 9] = [0, 4, 10, 20, 35, 60, 120, 240, 480];

/// The game's own achievement table from the player's copy: first the game's folder and the copies
/// kept aside, then the paths in the game's own settings, then whatever the running game has open.
fn table_now(install: &Path, roots: &[PathBuf], pid: Option<u32>, picked: Option<PathBuf>) -> Option<crate::xex::Table> {
    let mut exact: Vec<PathBuf> = picked.into_iter().collect();
    exact.extend(crate::gamefiles::from_settings(install));
    if let Some(pid) = pid {
        for p in crate::gamefiles::from_process(pid) {
            if !exact.contains(&p) {
                exact.push(p);
            }
        }
    }
    crate::xex::table_for(install, roots, &exact)
}

/// `p` is achievements/<title>.toml.
fn is_title_file(p: &Path, title: &str) -> bool {
    p.file_stem().map(|s| s.to_string_lossy().eq_ignore_ascii_case(title)).unwrap_or(false)
}

/// The game's unlock file: its own in {data}, else in the folder it was found in before, else
/// wherever it is.
fn find_unlock_file(w: &RexWatch, remembered: Option<&str>) -> Option<PathBuf> {
    let file = remembered_unlock_file(w, remembered);
    moved_to_data(w, file.as_deref()).or(file)
}

/// A game can move between two profiles in {data}. Only follow a unique
/// write from this session. If a scan is incomplete, try again next poll.
fn managed_replacement(data: &Path, previous: &Path, title: &str, w: &RexWatch) -> Option<PathBuf> {
    use std::io::ErrorKind;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    if w.started == 0 || !std::fs::symlink_metadata(data).ok()?.is_dir() {
        return None;
    }
    let second = UNIX_EPOCH.checked_add(Duration::from_secs(w.started))?;
    let start = second.checked_add(Duration::from_nanos(w.started_nanos.into()))?;
    // A whole-second file time can be a rounded write on either side of
    // launch. Keep the current watch when we cannot tell which.
    let ambiguous = |t: SystemTime| t == second && second < start;
    match std::fs::symlink_metadata(previous) {
        Ok(info) => {
            let t = info.modified().ok()?;
            if !info.is_file() || t >= start || ambiguous(t) {
                return None;
            }
        }
        Err(e) if e.kind() != ErrorKind::NotFound => return None,
        _ => {}
    }

    let mut active = None;
    let mut entries_left = 4096usize;
    let mut stack = vec![(data.to_owned(), 0usize)];
    let mut remaining = 200usize;
    while let Some((dir, depth)) = stack.pop() {
        remaining = remaining.checked_sub(1)?;
        if let Some(folder) = managed_achievements(&dir).ok()? {
            for file in std::fs::read_dir(folder).ok()? {
                entries_left = entries_left.checked_sub(1)?;
                let file = file.ok()?;
                let path = file.path();
                if !title_file(&path) || !is_title_file(&path, title) {
                    continue;
                }
                let info = file.metadata().ok()?;
                if !info.is_file() {
                    continue;
                }
                let t = info.modified().ok()?;
                if ambiguous(t) {
                    return None;
                }
                if (start..=SystemTime::now()).contains(&t) {
                    if path == previous || active.is_some() {
                        return None;
                    }
                    active = Some(path);
                }
            }
        }
        if depth < 2 {
            for entry in std::fs::read_dir(dir).ok()? {
                entries_left = entries_left.checked_sub(1)?;
                let entry = entry.ok()?;
                if entry.file_name().eq_ignore_ascii_case("achievements")
                    || (depth == 0 && entry.file_name().eq_ignore_ascii_case("cache"))
                {
                    continue;
                }
                if entry.file_type().ok()?.is_dir() {
                    if stack.len() >= remaining {
                        return None;
                    }
                    stack.push((entry.path(), depth + 1));
                }
            }
        }
    }
    active
}

/// Follow this title into the managed data folder, or between profiles in it.
fn moved_to_data(w: &RexWatch, seen: Option<&Path>) -> Option<PathBuf> {
    let title = w.title.as_deref()?;
    let data = crate::profile::data_dir(&w.install);
    if let Some(current) = seen.filter(|file| file.starts_with(&data)) {
        return managed_replacement(&data, current, title, w);
    }
    if !std::fs::symlink_metadata(&data).ok()?.is_dir() { return None; }
    let mut files = vec![];
    let mut stack = vec![(data, 0usize)];
    while let Some((d, depth)) = stack.pop() {
        files.extend(profile_unlock_files(&d, &w.install).into_iter().filter(|p| is_title_file(p, title)));
        if depth < 2 {
            let folders = std::fs::read_dir(&d).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir()));
            stack.extend(folders.filter(|e| depth != 0 || !e.file_name().eq_ignore_ascii_case("cache")).take(200).map(|e| (e.path(), depth + 1)));
        }
    }
    newest(files)
}

/// In the folder it was found in before, else wherever it is (nowhere else once that folder is in
/// {data}). Only the file named after the game's title id; while that isn't known, the only one in
/// the remembered or catalog folder (its name then says the title).
fn remembered_unlock_file(w: &RexWatch, remembered: Option<&str>) -> Option<PathBuf> {
    let Some(title) = w.title.as_deref() else { return lone_unlock_file(w, remembered) };
    if let Some(f) = remembered {
        let files: Vec<PathBuf> = profile_unlock_files(&expand(f, &w.install), &w.install).into_iter().filter(|x| is_title_file(x, title)).collect();
        if let Some(x) = newest(files) {
            return Some(x);
        }
        // The game keeps its data in {data} now, so an old file elsewhere isn't its current one: a
        // reset set the current one aside, and the old one would bring its unlocks back.
        let folder = f.replace("{game}", &w.install.to_string_lossy());
        if Path::new(&folder).starts_with(crate::profile::data_dir(&w.install)) {
            return None;
        }
    }
    newest(rex_candidates(w))
}

/// The title id an unlock file is named after (achievements/<TITLEID>.toml), if it is.
fn title_of_unlock_file(f: &Path) -> Option<String> {
    let s = f.file_stem()?.to_string_lossy().to_uppercase();
    (s.len() == 8 && s.chars().all(|c| c.is_ascii_hexdigit())).then_some(s)
}

/// The title id goes with the session's start; one learned after session-start went sends it again
/// (the same "local" gets the same session back).
fn set_title(dir: &Path, session: &str, title: &str) {
    let t = title.trim().to_uppercase();
    if t.len() != 8 || !t.chars().all(|c| c.is_ascii_hexdigit()) {
        return;
    }
    with_store(dir, |d| {
        let Some(x) = d.sessions.get_mut(session) else { return ((), false) };
        if x.title.as_deref() == Some(t.as_str()) {
            return ((), false);
        }
        x.title = Some(t);
        if x.server.is_some() {
            x.native_pending = true;
        }
        ((), true)
    });
}

/// The game's title id is known now: kept, and on its way to the website with the session.
fn learn_title(app: &AppHandle, w: &mut RexWatch, t: &str) {
    w.title = Some(t.to_uppercase());
    let dir = app.state::<App>().dir.clone();
    if let Some(sid) = live(|x| x.get(&w.game).map(|l| l.session.clone())) {
        set_title(&dir, &sid, t);
    }
}

/// A table that was found: its names for the tab and the toast, the title id for the unlock file,
/// and on to the website (which makes the game's list from it the first time).
fn use_table(app: &AppHandle, w: &mut RexWatch, t: &crate::xex::Table) {
    let dir = app.state::<App>().dir.clone();
    if !t.title_id.is_empty() {
        learn_title(app, w, &t.title_id);
    }
    let names: Vec<Value> = t.achievements.iter().map(|a| json!({"id": a.id, "title": a.title, "description": a.description, "gamerscore": a.gamerscore})).collect();
    if names.is_empty() {
        return;
    }
    let sid = live(|x| x.get(&w.game).map(|l| l.session.clone()));
    with_store(&dir, |d| {
        d.native.insert(w.game.clone(), names);
        if let Some(x) = sid.as_ref().and_then(|s| d.sessions.get_mut(s)) {
            x.native_pending = true;
        }
        ((), true)
    });
    log_line(&w.game, "*", &format!("achievement table from the game's disc: {} achievements, title {}", t.achievements.len(), t.title_id));
    crate::trail::note(format!("Achievements {}: achievement table found ({} achievements, title {})", w.game, t.achievements.len(), t.title_id));
    let _ = app.emit("ach-changed", json!({"game": w.game}));
    let a = app.clone();
    tauri::async_runtime::spawn(async move { sync(&a).await; });
}

/// Recheck the managed path each time. A watch can last for hours.
async fn read_unlock_file(file: &Path, install: &Path) -> Option<String> {
    let (file, install) = (file.to_owned(), install.to_owned());
    tokio::task::spawn_blocking(move || {
        if !usable_unlock_file(&file, &install) { return None; }
        std::fs::read_to_string(file).ok()
    }).await.ok().flatten()
}

async fn rex_watch(app: AppHandle, mut w: RexWatch, mut stop: tokio::sync::oneshot::Receiver<()>, done: tokio::sync::oneshot::Sender<()>) {
    let dir = app.state::<App>().dir.clone();
    let roots = std::mem::take(&mut w.roots);
    // The table, looked for now and again on TABLE_TRIES while the game runs, until found.
    let mut table_try = 1usize;
    let mut table_done = false;
    let started_at = Instant::now();
    let pid_of = |app: &AppHandle, key: &str| app.state::<App>().pids.lock().unwrap().get(key).copied();
    let picked = with_store(&dir, |d| (d.disc.get(&w.game).map(PathBuf::from), false));
    {
        let (install, roots2, pid, pk) = (w.install.clone(), roots.clone(), pid_of(&app, &w.pid_key), picked.clone());
        if let Ok(Some(t)) = tokio::task::spawn_blocking(move || table_now(&install, &roots2, pid, pk)).await {
            use_table(&app, &mut w, &t);
            table_done = true;
        }
    }
    let mut remembered = with_store(&dir, |d| (d.found.get(&w.game).cloned(), false));
    if w.title.is_none() {
        log_line(&w.game, "*", "the game's title id isn't known yet: its unlock file is looked for once its disc is found, or once the game writes one");
    }
    REX.lock().unwrap().insert(w.game.clone(), false);
    // What's there when the session starts: earlier unlocks.
    let mut file = find_unlock_file(&w, remembered.as_deref());
    // Found without the title id: the only file in the remembered or catalog folder names it.
    if w.title.is_none() {
        if let Some(t) = file.as_deref().and_then(title_of_unlock_file) {
            log_line(&w.game, "*", &format!("the only unlock file in its folder is {t}.toml, so that's its title id"));
            crate::trail::note(format!("Achievements {}: title {t}, from the only unlock file in its folder", w.game));
            learn_title(&app, &mut w, &t);
        }
    }
    let mut known: BTreeMap<u32, u64> = BTreeMap::new();
    let mut said_missing = false;
    // What it's recorded with after the game closed, when the session is no longer running.
    let mut ctx = rec_ctx(&w.game);
    let mut ctx_at = Instant::now();
    let mut first_sight = true;
    // The watched file was just swapped for the one in {data}.
    let mut moved = false;
    let mut look_now = false;
    let mut since_look = Instant::now();
    let begun = Instant::now();
    let mut recent: VecDeque<Instant> = VecDeque::new();
    loop {
        let look_every = if begun.elapsed().as_secs() < 120 { 10 } else { 30 };
        if file.is_some() && since_look.elapsed().as_secs() >= look_every {
            // The game may make its file in {data} only now, with an unlock of this session.
            since_look = Instant::now();
            let (w2, seen) = (w.copy(), file.clone());
            if let Some(f) = tokio::task::spawn_blocking(move || moved_to_data(&w2, seen.as_deref())).await.ok().flatten() {
                // A player who starts over there earns the same ones again: what's known is the old
                // file's. An unlock that's kept already isn't kept or shown twice (keep_unlock).
                known.clear();
                file = Some(f);
                first_sight = true;
                moved = true;
            }
        }
        if let Some(f) = &file {
            if let Some(text) = read_unlock_file(f, &w.install).await {
                let now_entries = parse_unlock_file(&text);
                if first_sight {
                    first_sight = false;
                    REX.lock().unwrap().insert(w.game.clone(), true);
                    let folder = f.parent().and_then(|p| p.parent()).map(|p| unexpand(p, &w.install)).unwrap_or_default();
                    log_line(&w.game, "*", &format!("ReXGlue unlock file: {}", unexpand(f, &w.install)));
                    let changed = with_store(&dir, |d| { let c = d.found.get(&w.game) != Some(&folder); d.found.insert(w.game.clone(), folder.clone()); (c, c) });
                    if changed {
                        crate::trail::note(format!("Achievements {}: ReXGlue unlock file in {folder}", w.game));
                    }
                    // Already there: from before this session.
                    for (id, at) in already_there(&now_entries, w.started, begun.elapsed().as_secs()) {
                        record(&app, &w.game, id, "native", None, true, None);
                        known.insert(id, at);
                    }
                }
                let new: Vec<(u32, u64)> = now_entries.iter().filter(|(id, _)| !known.contains_key(id)).map(|(a, b)| (*a, *b)).collect();
                if !new.is_empty() {
                    let t = Instant::now();
                    for _ in &new {
                        recent.push_back(t);
                    }
                    while recent.front().map(|x| x.elapsed().as_secs() > 5).unwrap_or(false) {
                        recent.pop_front();
                    }
                    // Several at once early on: a loaded save sending its unlocks again.
                    let burst = begun.elapsed().as_secs() < 90 && recent.len() >= 2;
                    for (id, at) in new {
                        known.insert(id, at);
                        let old = at != 0 && at + 60 < w.started;
                        let why = if burst { Some("save_loaded") } else { None };
                        // One found in {data} was made up to half a minute ago: the time the game wrote.
                        let own_time = (moved && at != 0).then_some(at);
                        if let Some(c) = rec_ctx(&w.game) {
                            record_with(&app, &w.game, c, id, "native", None, old, why, own_time);
                        }
                    }
                }
                moved = false;
            }
        } else if w.title.is_none() && begun.elapsed().as_secs() >= 20 && since_look.elapsed().as_secs() >= 20 {
            // No disc and no title: the unlock file the game writes names it.
            since_look = Instant::now();
            remembered = with_store(&dir, |d| (d.found.get(&w.game).cloned(), false));
            let w2 = w.copy();
            let rem = remembered.clone();
            if let Some(f) = tokio::task::spawn_blocking(move || find_unlock_file(&w2, rem.as_deref()).or_else(|| unlock_file_since(&w2, rem.as_deref()))).await.ok().flatten() {
                if let Some(t) = title_of_unlock_file(&f) {
                    log_line(&w.game, "*", &format!("the game wrote {}, so its title id is {t}", unexpand(&f, &w.install)));
                    crate::trail::note(format!("Achievements {}: title {t}, from the unlock file the game wrote", w.game));
                    learn_title(&app, &mut w, &t);
                    file = Some(f);
                }
            }
        } else if w.title.is_some() && (look_now || since_look.elapsed().as_secs() >= look_every) {
            // Not there yet: ReXGlue makes it with the first unlock.
            look_now = false;
            since_look = Instant::now();
            // The player may have shown the folder meanwhile.
            remembered = with_store(&dir, |d| (d.found.get(&w.game).cloned(), false));
            let w2 = w.copy();
            let rem = remembered.clone();
            file = tokio::task::spawn_blocking(move || find_unlock_file(&w2, rem.as_deref())).await.ok().flatten();
        }
        if !table_done && table_try < TABLE_TRIES.len() && started_at.elapsed().as_secs() >= TABLE_TRIES[table_try] {
            table_try += 1;
            let (install, roots2, pid, pk) = (w.install.clone(), roots.clone(), pid_of(&app, &w.pid_key), picked.clone());
            if let Ok(Some(t)) = tokio::task::spawn_blocking(move || table_now(&install, &roots2, pid, pk)).await {
                // The disc wins: an unlock file named after another title id is another game's.
                // It's dropped (and the folder it was in forgotten), and this game's is looked for.
                let unlock_title = file.as_deref().and_then(title_of_unlock_file);
                if unlock_title.as_ref().map(|u| !t.title_id.is_empty() && !u.eq_ignore_ascii_case(&t.title_id)).unwrap_or(false) {
                    log_line(&w.game, "*", &format!("the disc is title {}, so the unlock file {} isn't this game's: looking for {}.toml", t.title_id, unlock_title.unwrap_or_default(), t.title_id));
                    file = None;
                    first_sight = true;
                    known.clear();
                    remembered = None;
                    REX.lock().unwrap().insert(w.game.clone(), false);
                    with_store(&dir, |d| { let had = d.found.remove(&w.game).is_some(); ((), had) });
                }
                use_table(&app, &mut w, &t);
                table_done = true;
                if file.is_none() {
                    look_now = true;
                }
            } else if table_try == TABLE_TRIES.len() {
                log_line(&w.game, "*", "no default.xex found: not in the game's folder, its settings, or what it has open");
                crate::trail::note(format!("Achievements {}: the game's disc wasn't found, so its achievement names aren't known", w.game));
            }
        }
        if file.is_none() && !said_missing && begun.elapsed().as_secs() >= 600 {
            said_missing = true;
            let roots: Vec<String> = search_roots().iter().map(|r| unexpand(r, &w.install)).collect();
            crate::trail::note(format!("Achievements {}: no unlock file after 10 minutes (title {}); looked in the game's folder{}{}, {}", w.game, w.title.as_deref().unwrap_or("unknown"), w.catalog_folder.as_deref().map(|f| format!(", {f}")).unwrap_or_default(), remembered.as_deref().map(|f| format!(", {f}")).unwrap_or_default(), roots.join(", ")));
        }
        if ctx_at.elapsed().as_secs() >= 10 {
            ctx_at = Instant::now();
            if let Some(c) = rec_ctx(&w.game) {
                ctx = Some(c);
            }
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(2)) => {}
            _ = &mut stop => {
                REX.lock().unwrap().remove(&w.game);
                after_close(&app, w, file, known, remembered, ctx, begun.elapsed().as_secs()).await;
                let _ = done.send(());
                return;
            }
        }
    }
}

/// An entry already in the file when it's first seen came from an earlier session: no time, a
/// time from before the session, or the file there at the very start.
fn from_before(at: u64, started: u64, secs_in: u64) -> bool {
    at == 0 || at + 60 < started || secs_in < 3
}

/// The entries of a file seen for the first time that came from an earlier session.
fn already_there(entries: &BTreeMap<u32, u64>, started: u64, secs_in: u64) -> BTreeMap<u32, u64> {
    entries.iter().filter(|(_, at)| from_before(**at, started, secs_in)).map(|(id, at)| (*id, *at)).collect()
}

impl RexWatch {
    /// For a look on another thread (no roots: those are only for the table).
    fn copy(&self) -> RexWatch {
        RexWatch { game: self.game.clone(), pid_key: self.pid_key.clone(), install: self.install.clone(), started: self.started, started_nanos: self.started_nanos, catalog_folder: self.catalog_folder.clone(), title: self.title.clone(), roots: vec![] }
    }
}

/// The unlock file the game wrote by the time it closed: this game's (or, without a title id,
/// the only one changed during the session), changed since the session started. Pure, for tests.
fn file_after_close(w: &RexWatch, seen: Option<PathBuf>, remembered: Option<&str>) -> Option<PathBuf> {
    let fresh = |f: &PathBuf| usable_unlock_file(f, &w.install) && changed_since(f, w.started);
    match &w.title {
        Some(_) => {
            // If our managed file disappeared, a second search without its
            // path could pick a profile that the first search couldn't verify.
            let managed = seen.as_ref().is_some_and(|f| f.starts_with(crate::profile::data_dir(&w.install)));
            moved_to_data(w, seen.as_deref())
                .or(seen.filter(|f| managed || f.exists()))
                .or_else(|| find_unlock_file(w, remembered))
                .filter(fresh)
        }
        None => seen.filter(fresh).or_else(|| unlock_file_since(w, remembered)),
    }
}

/// What's new in the file since the watch last read it (the entries already known stay out).
fn new_entries(text: &str, known: &BTreeMap<u32, u64>) -> Vec<(u32, u64)> {
    parse_unlock_file(text).into_iter().filter(|(id, _)| !known.contains_key(id)).collect()
}

/// What's new in the file read after the game closed. In another file than the watched one, what's
/// known is the old file's, so only the entries made in this session are. Pure, for tests.
fn new_after_close(text: &str, f: &Path, watched: Option<&Path>, known: &BTreeMap<u32, u64>, started: u64, secs: u64) -> Vec<(u32, u64)> {
    if watched.is_none_or(|x| x == f) {
        return new_entries(text, known);
    }
    new_entries(text, &already_there(&parse_unlock_file(text), started, secs))
}

/// After the game closed: some games write their unlocks as they go. A few seconds, the same
/// search once more, and what's new is recorded for this session with its own time, before the
/// session's last sync.
async fn after_close(app: &AppHandle, mut w: RexWatch, seen: Option<PathBuf>, known: BTreeMap<u32, u64>, remembered: Option<String>, ctx: Option<RecCtx>, secs: u64) {
    let dir = app.state::<App>().dir.clone();
    tokio::time::sleep(Duration::from_secs(5)).await;
    let watched = seen.clone();
    let w2 = w.copy();
    let rem = remembered.clone();
    let found = tokio::task::spawn_blocking(move || file_after_close(&w2, seen, rem.as_deref())).await.ok().flatten();
    let mut file_known = watched.is_some();
    if let Some(f) = found {
        file_known = true;
        if w.title.is_none() {
            if let Some(t) = title_of_unlock_file(&f) {
                crate::trail::note(format!("Achievements {}: title {t}, from the unlock file the game wrote as it closed", w.game));
                w.title = Some(t.clone());
                if let Some(c) = &ctx {
                    set_title(&dir, &c.session, &t);
                }
            }
        }
        let folder = f.parent().and_then(|p| p.parent()).map(|p| unexpand(p, &w.install)).unwrap_or_default();
        with_store(&dir, |d| { let c = d.found.get(&w.game) != Some(&folder); d.found.insert(w.game.clone(), folder.clone()); (c, c) });
        if let (Some(text), Some(c)) = (read_unlock_file(&f, &w.install).await, ctx.clone()) {
            let new = new_after_close(&text, &f, watched.as_deref(), &known, w.started, secs);
            for (id, at) in &new {
                let old = *at != 0 && *at + 60 < w.started;
                record_with(app, &w.game, c.clone(), *id, "native", None, old, None, (*at != 0).then_some(*at));
            }
            crate::trail::note(format!("Achievements {}: unlock file read after the game closed ({}, {} new)", w.game, unexpand(&f, &w.install), new.len()));
        }
    }
    // A long session and still no file: the tab asks the player to show the folder.
    let missing = !file_known && secs >= 1800;
    with_store(&dir, |d| {
        let c = if missing { d.missing.insert(w.game.clone(), true).is_none() } else { d.missing.remove(&w.game).is_some() };
        ((), c)
    });
    crate::trail::note(format!("Achievements {}: session ended, unlock file {}", w.game, if file_known { "found" } else { "not found" }));
}



/// Games being watched through their ReXGlue unlock file: game -> the file has turned up.
static REX: Mutex<BTreeMap<String, bool>> = Mutex::new(BTreeMap::new());

/// For the game tab: watched through its unlock file, and whether the file is there yet.
pub fn rex_state(game: &str) -> Option<bool> {
    REX.lock().unwrap().get(game).copied()
}

// ---------- the toast ----------

static TOASTS: Mutex<Vec<Value>> = Mutex::new(Vec::new());

fn sound_on(dir: &Path) -> bool {
    with_store(dir, |d| (d.sound.unwrap_or(true), false))
}

/// Shows a toast in the corner over the game (queued in the toast's own window).
pub fn toast(app: &AppHandle, mut card: Value) {
    card["sound"] = json!(sound_on(&app.state::<App>().dir));
    TOASTS.lock().unwrap().push(card);
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        let w = match a.get_webview_window("toast") {
            Some(w) => w,
            None => match build_toast(&a) {
                Ok(w) => w,
                Err(e) => {
                    crate::trail::note(format!("Achievements: the toast window didn't open ({e})"));
                    return;
                }
            },
        };
        place_toast(&a, &w);
        show_toast_window(&w);
        let _ = a.emit_to("toast", "ach-toast", json!({}));
    });
}

/// On screen first, then clicks go through it to the game. In that order: on Linux, letting clicks
/// through needs the window's GDK window, which the toast window (built hidden) only has once it's
/// shown. Asked the other way round, the launcher aborted on the first unlock (#871).
fn show_toast_window(w: &tauri::WebviewWindow) {
    let _ = w.show();
    let _ = w.set_ignore_cursor_events(true);
}

fn build_toast(app: &AppHandle) -> tauri::Result<tauri::WebviewWindow> {
    let w = tauri::WebviewWindowBuilder::new(app, "toast", tauri::WebviewUrl::App("toast.html".into()))
        .title("RecompLauncher achievements")
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .focused(false)
        .focusable(false)
        .inner_size(TOAST_W, TOAST_H)
        .build()?;
    crate::rest(&w, true);
    crate::webview_crash::watch(&w);
    Ok(w)
}

const TOAST_W: f64 = 540.0;
const TOAST_H: f64 = 250.0;

/// Top right of the screen the game is on (the one with the mouse, else the main one).
fn place_toast(app: &AppHandle, w: &tauri::WebviewWindow) {
    let mons = app.available_monitors().unwrap_or_default();
    let cursor = app.get_webview_window("main").and_then(|m| m.cursor_position().ok());
    let mon = cursor
        .and_then(|c| mons.iter().find(|m| { let (p, s) = (m.position(), m.size()); c.x >= p.x as f64 && c.y >= p.y as f64 && c.x < (p.x + s.width as i32) as f64 && c.y < (p.y + s.height as i32) as f64 }).cloned())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(m) = mon else { return };
    let k = m.scale_factor();
    let (p, s) = (m.position(), m.size());
    let (ww, wh) = ((TOAST_W * k) as i32, (TOAST_H * k) as i32);
    let _ = w.set_size(tauri::PhysicalSize::new(ww as u32, wh as u32));
    let _ = w.set_position(tauri::PhysicalPosition::new(p.x + s.width as i32 - ww, p.y));
}

#[tauri::command]
pub fn ach_toast_take() -> Vec<Value> {
    std::mem::take(&mut *TOASTS.lock().unwrap())
}

#[tauri::command]
pub fn ach_toast_done(app: AppHandle) {
    if TOASTS.lock().unwrap().is_empty() && TRACKER.lock().unwrap().is_none() {
        if let Some(w) = app.get_webview_window("toast") {
            let _ = w.hide();
        }
    }
}

// ---------- the game page ----------

#[tauri::command]
pub async fn ach_access(app: AppHandle, fresh: Option<bool>) -> Res<Value> {
    if fresh.unwrap_or(false) || ACCESS.load(Ordering::Relaxed) == 0 {
        check_status(&app).await;
    }
    Ok(json!({"allowed": allowed()}))
}

/// Where this account stands, for the Achievements page: signed in or not, tester, applied,
/// whether sign-ups are open, the tester terms, and this PC's system for the form.
#[tauri::command]
pub async fn ach_status(app: AppHandle, fresh: Option<bool>) -> Res<Value> {
    let dir = app.state::<App>().dir.clone();
    let signed = crate::cloud::token(&dir).is_some();
    // A cached answer a few minutes old is asked again, so a note the team just posted turns up.
    let stale = (now_ms() / 1000).saturating_sub(STATUS_AT.load(Ordering::Relaxed)) > STATUS_FRESH;
    let st = if fresh.unwrap_or(false) || stale || ACCESS.load(Ordering::Relaxed) == 0 { check_status(&app).await } else { STATUS.lock().unwrap().clone() };
    let mut v = st.unwrap_or_else(|| json!({}));
    v["signed_in"] = json!(signed);
    v["tester"] = json!(signed && allowed());
    v["os"] = json!(os_word());
    v["dev"] = json!(dev_ok(&app));
    Ok(v)
}

/// The tester sign-up (a=apply). The website answers with the same as a=status, or {error}.
#[tauri::command]
pub async fn ach_apply(app: AppHandle, form: Value) -> Res<Value> {
    let dir = app.state::<App>().dir.clone();
    let terms = STATUS.lock().unwrap().as_ref().and_then(|v| v.get("terms").cloned()).unwrap_or(Value::Null);
    let cut = |k: &str, n: usize| form.get(k).and_then(Value::as_str).map(|s| s.trim().chars().take(n).collect::<String>()).unwrap_or_default();
    let mut body = json!({"agree": form.get("agree").and_then(Value::as_bool).unwrap_or(false), "terms": terms, "os": cut("os", 20), "plays": cut("plays", 300)});
    for (k, n) in [("why", 600), ("discord", 60)] {
        let v = cut(k, n);
        if !v.is_empty() {
            body[k] = json!(v);
        }
    }
    match crate::net::now(call(&app, "POST", "apply", &[], Some(body))).await? {
        (_, v) if v.get("error").is_some() => Ok(json!({"error": v["error"]})),
        (200..=299, v) if v.is_object() => {
            set_status(&app, &dir, Some(v.clone()));
            ach_status(app, Some(false)).await
        }
        (code, _) => Ok(json!({"error": format!("The website answered {code}. Try again in a bit.")})),
    }
}

static PROFILE: Mutex<Option<Value>> = Mutex::new(None);

fn cache_file(dir: &Path, name: &str) -> PathBuf {
    dir.join("achievements").join(format!("{name}.json"))
}

/// A tester-only GET, cached for offline use. A 403 means not a tester (handled in `call`).
async fn tester_get(app: &AppHandle, a: &str, query: &[(&str, &str)], key: &str, cache: &str) -> Res<Value> {
    let dir = app.state::<App>().dir.clone();
    if !allowed() {
        return Ok(json!({"tester": false}));
    }
    match call(app, "GET", a, query, None).await {
        Ok((200, v)) => {
            let got = v.get(key).cloned().unwrap_or(Value::Null);
            let _ = std::fs::create_dir_all(dir.join("achievements"));
            let _ = std::fs::write(cache_file(&dir, cache), got.to_string());
            Ok(json!({key: got}))
        }
        Ok((403, _)) => Ok(json!({"tester": false})),
        _ => {
            let old = std::fs::read(cache_file(&dir, cache)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or(Value::Null);
            Ok(json!({key: old, "offline": true}))
        }
    }
}

/// The player's achievements profile (a=profile): points, rank, games, Mastered, recent unlocks.
#[tauri::command]
pub async fn ach_profile(app: AppHandle) -> Res<Value> {
    let v = tester_get(&app, "profile", &[], "profile", "profile").await?;
    if v.get("profile").map(Value::is_object).unwrap_or(false) {
        *PROFILE.lock().unwrap() = v.get("profile").cloned();
    }
    Ok(v)
}

/// Every game with a list (a=games). Everyone sees these (the intro page shows a few), so it's
/// asked with the account's token when there is one, and without when there isn't.
#[tauri::command]
pub async fn ach_games(app: AppHandle) -> Res<Value> {
    let st = app.state::<App>();
    let mut req = st.http.get(API).timeout(Duration::from_secs(15));
    if let Some(t) = crate::cloud::token(&st.dir) {
        req = req.header("X-RL-Token", t);
    }
    let file = cache_file(&st.dir, "games");
    match crate::net::ask_page(req, API, "games", true).await {
        Ok(r) if r.status().is_success() => {
            let v: Value = r.json().await.unwrap_or(Value::Null);
            let games = v.get("games").cloned().unwrap_or(Value::Null);
            let _ = std::fs::create_dir_all(st.dir.join("achievements"));
            let _ = std::fs::write(&file, games.to_string());
            Ok(json!({"games": games}))
        }
        _ => Ok(json!({"games": std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or(Value::Null), "offline": true})),
    }
}

/// The leaderboard (a=board), overall or for one game.
#[tauri::command]
pub async fn ach_board(app: AppHandle, game: Option<String>, by: Option<String>) -> Res<Value> {
    let g = achievements_id(&app.state::<App>().dir, game.unwrap_or_default());
    let safe: String = g.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).collect();
    let by = if by.as_deref() == Some("score") { "score" } else { "points" };
    let mut q: Vec<(&str, &str)> = if safe.is_empty() { vec![] } else { vec![("game", safe.as_str())] };
    if by == "score" {
        q.push(("by", "score"));
    }
    tester_get(&app, "board", &q, "board", &format!("board-{}-{by}", if safe.is_empty() { "all" } else { &safe })).await
}

/// A game's public page data (a=game): its leaderboards with their top 10.
#[tauri::command]
pub async fn ach_game_web(app: AppHandle, game: String) -> Res<Value> {
    let game = achievements_id(&app.state::<App>().dir, game);
    let safe: String = game.chars().filter(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c)).collect();
    if safe.is_empty() {
        return Ok(Value::Null);
    }
    let st = app.state::<App>();
    let mut req = st.http.get(API).query(&[("game", safe.as_str())]).timeout(Duration::from_secs(15));
    if let Some(t) = crate::cloud::token(&st.dir) {
        req = req.header("X-RL-Token", t);
    }
    let file = cache_file(&st.dir, &format!("game-{safe}"));
    match crate::net::ask_page(req, API, "game", true).await {
        Ok(r) if r.status().is_success() => {
            let v: Value = r.json().await.unwrap_or(Value::Null);
            let _ = std::fs::create_dir_all(st.dir.join("achievements"));
            let _ = std::fs::write(&file, v.to_string());
            Ok(v)
        }
        _ => Ok(std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).unwrap_or(Value::Null)),
    }
}

/// A problem with one achievement (a=report): kind is didnt_unlock, too_early, wrong_text or other.
#[tauri::command]
pub async fn ach_report(app: AppHandle, game: String, id: u32, kind: String, note: Option<String>) -> Res<Value> {
    if !allowed() {
        return Ok(json!({"error": "Only testers can report achievements for now."}));
    }
    let kind = if matches!(kind.as_str(), "didnt_unlock" | "too_early" | "wrong_text" | "other") { kind } else { "other".into() };
    // One game of several: the recomp's version.
    let recomp = crate::recomp_of(&app.state::<App>(), &game);
    let version = app.state::<App>().lib.lock().unwrap().installed.get(&recomp).map(|g| g.tag.clone()).unwrap_or_default();
    let note: String = note.unwrap_or_default().trim().chars().take(600).collect();
    let game = achievements_id(&app.state::<App>().dir, game);
    let body = json!({"game": game, "id": id, "kind": kind, "note": note, "version": version});
    match crate::net::now(call(&app, "POST", "report", &[], Some(body))).await? {
        (_, v) if v.get("error").is_some() => Ok(json!({"error": v["error"]})),
        (200..=299, v) => {
            let (a, g) = (app.clone(), game.clone());
            tauri::async_runtime::spawn(async move { let _ = ach_game(a, g, Some(true)).await; });
            Ok(v)
        }
        (code, _) => Ok(json!({"error": format!("The website answered {code}. Try again in a bit.")})),
    }
}

/// Everything the Achievements tab shows for a game. The website's list and the account's
/// unlocks are asked for in the background (ach-changed when they arrive).
#[tauri::command]
pub async fn ach_game(app: AppHandle, id: String, fresh: Option<bool>) -> Res<Value> {
    if !allowed() {
        return Ok(json!({"allowed": false}));
    }
    let dir = app.state::<App>().dir.clone();
    let id = achievements_id(&dir, id);
    if fresh.unwrap_or(false) {
        let (a, g) = (app.clone(), id.clone());
        tauri::async_runtime::spawn(async move {
            let before = list_for(&a.state::<App>().dir, &g);
            let after = fetch_list(&a, &g).await;
            let mine = call(&a, "GET", "mine", &[("game", g.as_str())], None).await;
            let mut changed = after.is_some() && before != after;
            if let Ok((200, v)) = mine {
                changed |= with_store(&a.state::<App>().dir, |d| { let c = d.mine.get(&g) != Some(&v); d.mine.insert(g.clone(), v); (c, c) });
            }
            if changed {
                let _ = a.emit("ach-changed", json!({"game": g}));
            }
        });
    }
    let list = effective(&dir, &id, list_for(&dir, &id));
    // While a maker tests their draft, the tab shows the draft's unlocks only.
    let testing = is_draft(list.as_ref());
    let (unlocks, progress, broken, mine, found, sound) = with_store(&dir, |d| {
        (
            (
                d.unlocks.iter().filter(|u| u.game == id && u.test == testing).cloned().collect::<Vec<_>>(),
                d.progress.get(&id).cloned().unwrap_or_default(),
                d.broken.get(&id).cloned().unwrap_or_default(),
                d.mine.get(&id).cloned(),
                d.found.get(&id).cloned(),
                d.sound.unwrap_or(true),
            ),
            false,
        )
    });
    let (live_now, connected, hello, session, paused) = live(|m| m.get(&id).map(|l| (true, l.connected, l.hello.clone(), Some(l.session.clone()), l.paused.clone()))).unwrap_or((false, false, None, None, None));
    // The website's unlocks for this account (from another PC, say) count too.
    let mut ids: Vec<u32> = unlocks.iter().map(|u| u.id).collect();
    if let Some(m) = mine.as_ref().filter(|_| !testing).and_then(|m| m.get("unlocks")).and_then(Value::as_array) {
        ids.extend(m.iter().filter_map(|u| num(u, "id").or_else(|| u.as_u64())).map(|x| x as u32));
    }
    ids.sort();
    ids.dedup();
    // The website's own unlocks and Beaten/Mastered are for the live list, not the draft.
    let mine = if testing { None } else { mine };
    let all = list.as_ref().map(entries).unwrap_or_default();
    let total: u64 = all.iter().map(points_of).sum();
    let got: u64 = all.iter().filter(|a| num(a, "id").map(|i| ids.contains(&(i as u32))).unwrap_or(false)).map(points_of).sum();
    let progress: BTreeMap<String, Value> = progress.into_iter().map(|(k, (v, t))| (k.to_string(), json!({"value": v, "target": t}))).collect();
    let broken: BTreeMap<String, String> = broken.into_iter().map(|(k, v)| (k.to_string(), v)).collect();
    Ok(json!({
        "allowed": true, "list": list, "unlocks": unlocks, "unlocked": ids, "mine": mine, "progress": progress, "broken": broken,
        "points": got, "total": total, "count": if all.is_empty() { list.as_ref().and_then(|l| num(l, "total")).unwrap_or(0) as usize } else { all.len() }, "mastered": all_unlocked(list.as_ref(), &ids.iter().copied().collect()),
        "live": live_now, "connected": connected, "hello": hello, "session": session, "found": found, "sound": sound, "paused": paused, "dev": dev_ok(&app),
        // A maker is testing their draft list: nothing here counts toward points.
        "testing": testing,
        // Watched through its ReXGlue unlock file (and whether the file has turned up yet), not the pipe.
        "rex": rex_state(&id),
        "native_known": with_store(&dir, |d| (d.native.contains_key(&id), false)),
        // Its unlock file wasn't found in a long session: the tab asks to be shown the folder.
        "missing_file": with_store(&dir, |d| (d.missing.get(&id).copied().unwrap_or(false), false)),
        // Unlocks saved on this PC that the profile doesn't have yet, and how many of them the
        // website turned down for now (it doesn't know the game): the tab says so.
        "waiting": waiting_of(&dir, &id),
    }))
}

/// This game's unlocks not on the website yet: {n, held}. Held ones are in sessions the website
/// refused (asked about again a day later).
fn waiting_of(dir: &Path, game: &str) -> Value {
    with_store(dir, |d| {
        let mut n = 0;
        let mut held = 0;
        for u in d.unlocks.iter().filter(|u| u.game == game && !u.synced) {
            n += 1;
            if d.sessions.get(&u.session).map(|s| s.refused.is_some()).unwrap_or(false) {
                held += 1;
            }
        }
        (json!({"n": n, "held": held}), false)
    })
}

/// Send now (the Achievements tab): what's waiting goes at once, refused sessions included.
#[tauri::command]
pub async fn ach_send_now(app: AppHandle) -> Res<Value> {
    let dir = app.state::<App>().dir.clone();
    with_store(&dir, |d| {
        let mut c = false;
        for s in d.sessions.values_mut().filter(|s| s.refused.is_some()) {
            s.refused = None;
            c = true;
        }
        ((), c)
    });
    RETRY_STEP.store(0, Ordering::SeqCst);
    sync(&app).await;
    Ok(json!({}))
}

/// The id a game's achievements go by: its own, or the listing's for a copy of a listed game the
/// player added (set_alias). Every command about one game's achievements asks this first.
fn achievements_id(dir: &Path, id: String) -> String {
    with_store(dir, |d| (d.alias.get(&id).cloned().unwrap_or(id), false))
}

/// A game the player added themselves that's a copy of a listing: its achievements (session,
/// list, unlocks) go by the listing's id from now on.
pub fn set_alias(dir: &Path, custom: &str, listing: &str) {
    with_store(dir, |d| {
        let c = d.alias.get(custom).map(String::as_str) != Some(listing);
        if c {
            d.alias.insert(custom.into(), listing.into());
        }
        ((), c)
    });
}

/// The unlock files in a folder the player showed: the folder itself, its achievements folder,
/// or the folders in it (two levels). Pure, for tests.
fn unlock_files_from(place: &Path, install: &Path) -> Vec<PathBuf> {
    let data = crate::profile::data_dir(install);
    if !profile_directory(place, &data) { return vec![]; }
    // A player can choose linked files or folders outside managed data.
    // Inside it, use the watcher's checks before descending or picking a file.
    let folder = |e: &std::fs::DirEntry| {
        let path = e.path();
        profile_directory(&path, &data) && path.is_dir()
    };
    let mut out: Vec<PathBuf> = std::fs::read_dir(place).into_iter().flatten().flatten()
        .map(|e| e.path()).filter(|p| title_file(p)).collect();
    out.extend(profile_unlock_files(place, install));
    for e in std::fs::read_dir(place).into_iter().flatten().flatten().filter(folder).take(200) {
        out.extend(profile_unlock_files(&e.path(), install));
        for e2 in std::fs::read_dir(e.path()).into_iter().flatten().flatten().filter(folder).take(60) {
            out.extend(profile_unlock_files(&e2.path(), install));
        }
    }
    out.retain(|p| usable_unlock_file(p, install) && p.is_file());
    one_each(out)
}

/// The player shows the launcher a game's save folder, when it couldn't find the unlock file:
/// the file there is kept as this game's (named after its title id when that's known, else the
/// only one), and read right away by the running session or the next.
#[tauri::command]
pub async fn ach_set_folder(app: AppHandle, id: String, path: String, install: Option<String>) -> Res<Value> {
    let dir = app.state::<App>().dir.clone();
    let id = achievements_id(&dir, id);
    let title = with_store(&dir, |d| (d.sessions.values().filter(|s| s.game == id).max_by_key(|s| s.started).and_then(|s| s.title.clone()), false));
    let place = PathBuf::from(&path);
    let install = install.map(PathBuf::from).unwrap_or_default();
    let root = install.clone();
    let files = tokio::task::spawn_blocking(move || unlock_files_from(&place, &root)).await.map_err(|e| Error::Msg(e.to_string()))?;
    let pick = match &title {
        Some(t) => files.iter().find(|f| is_title_file(f, t)).cloned(),
        None if files.len() == 1 => files.first().cloned(),
        None => None,
    };
    let Some(f) = pick else {
        return Ok(json!({"ok": false, "several": title.is_none() && files.len() > 1}));
    };
    let folder = f.parent().and_then(|p| p.parent()).map(|p| unexpand(p, &install)).unwrap_or_default();
    let count = read_unlock_file(&f, &install).await.map(|t| parse_unlock_file(&t).len()).unwrap_or(0);
    with_store(&dir, |d| {
        d.found.insert(id.clone(), folder.clone());
        d.missing.remove(&id);
        ((), true)
    });
    log_line(&id, "*", &format!("the player showed the unlock file: {}", unexpand(&f, &install)));
    crate::trail::note(format!("Achievements {id}: the player showed the unlock file's folder ({folder}, {count} unlocks in it)"));
    let _ = app.emit("ach-changed", json!({"game": id}));
    Ok(json!({"ok": true, "count": count}))
}

/// The player points the launcher to a game's disc (a disc image, or the folder with default.xex)
/// when it couldn't find it: the table is read now, remembered, and sent with the game's latest
/// session, so the website makes the game's list without another play.
#[tauri::command]
pub async fn ach_set_disc(app: AppHandle, id: String, path: String) -> Res<Value> {
    let dir = app.state::<App>().dir.clone();
    let id = achievements_id(&dir, id);
    let place = PathBuf::from(&path);
    let read = tokio::task::spawn_blocking(move || crate::xex::table_from_place(&place)).await.map_err(|e| Error::Msg(e.to_string()))?;
    let (src, t) = match read {
        Ok(x) => x,
        Err(_) => return Ok(json!({"ok": false})),
    };
    let names: Vec<Value> = t.achievements.iter().map(|a| json!({"id": a.id, "title": a.title, "description": a.description, "gamerscore": a.gamerscore})).collect();
    if names.is_empty() {
        return Ok(json!({"ok": false}));
    }
    with_store(&dir, |d| {
        d.disc.insert(id.clone(), src.to_string_lossy().to_string());
        d.native.insert(id.clone(), names);
        if let Some(s) = d.sessions.values_mut().filter(|s| s.game == id).max_by_key(|s| s.started) {
            s.native_pending = true;
        }
        ((), true)
    });
    log_line(&id, "*", &format!("achievement table from the disc the player picked: {} achievements, title {}", t.achievements.len(), t.title_id));
    crate::trail::note(format!("Achievements {id}: the player picked the game's disc ({} achievements)", t.achievements.len()));
    let _ = app.emit("ach-changed", json!({"game": id}));
    let a = app.clone();
    tauri::async_runtime::spawn(async move { sync(&a).await; });
    Ok(json!({"ok": true, "count": t.achievements.len()}))
}

#[tauri::command]
pub fn ach_sound(app: AppHandle, on: bool) {
    with_store(&app.state::<App>().dir, |d| { d.sound = Some(on); ((), true) });
}

// ---------- dev tools ----------

#[tauri::command]
pub fn ach_log(app: AppHandle, id: String) -> Vec<Value> {
    if !dev_ok(&app) {
        return vec![];
    }
    let id = achievements_id(&app.state::<App>().dir, id);
    live(|m| m.get(&id).map(|l| l.log.iter().map(|(at, d, s)| json!({"at": at, "dir": d, "line": s})).collect()).unwrap_or_default())
}

/// Reads up to 256 bytes of the running game's memory through its channel (it answers "mem").
async fn peek(app: &AppHandle, game: &str, address: u32, size: u32) -> Res<Vec<u8>> {
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let ok = live(|m| m.get_mut(game).filter(|l| l.connected).map(|l| { l.peeks.insert(seq, tx); }).is_some());
    if !ok {
        return Err(Error::Msg("The game isn't connected.".into()));
    }
    send(app, game, json!({"t": "peek", "address": address, "size": size.clamp(1, 256), "seq": seq}));
    let hex = tokio::time::timeout(Duration::from_secs(2), rx).await.map_err(|_| Error::Msg("The game didn't answer.".into()))?.map_err(|_| Error::Msg("The game didn't answer.".into()))?;
    live(|m| { if let Some(l) = m.get_mut(game) { l.peeks.remove(&seq); } });
    Ok((0..hex.len() / 2).filter_map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()).collect())
}

#[tauri::command]
pub async fn ach_peek(app: AppHandle, id: String, address: u32, size: u32) -> Res<String> {
    if !dev_ok(&app) {
        return Err(Error::Msg("Not available.".into()));
    }
    let id = achievements_id(&app.state::<App>().dir, id);
    let b = peek(&app, &id, address, size).await?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// Whether a rule is true right now, read from the running game's memory.
#[tauri::command]
pub async fn ach_rule(app: AppHandle, id: String, rule: String) -> Res<Value> {
    if !dev_ok(&app) {
        return Err(Error::Msg("Not available.".into()));
    }
    let r = rule::parse(&rule).map_err(Error::Msg)?;
    let id = achievements_id(&app.state::<App>().dir, id);
    let mut cache: HashMap<u32, Vec<u8>> = HashMap::new();
    // Each address read once, in 16-byte lines.
    let needs = rule::addresses(&r);
    for (addr, n) in needs {
        let line = addr & !15;
        let end = addr + n;
        let mut at = line;
        while at < end {
            if let std::collections::hash_map::Entry::Vacant(e) = cache.entry(at) {
                e.insert(peek(&app, &id, at, 16).await?);
            }
            at += 16;
        }
    }
    // Pointers (AddAddress) need what they point at, read as they're followed.
    let mut tries = 0;
    loop {
        let res = rule::eval(&r, &|addr, n| {
            let mut out = Vec::new();
            for i in 0..n {
                let a = addr.wrapping_add(i);
                out.push(*cache.get(&(a & !15))?.get((a & 15) as usize)?);
            }
            Some(out)
        });
        match res {
            Ok(v) => return Ok(v),
            Err(rule::Need(addr)) if tries < 8 => {
                tries += 1;
                let line = addr & !15;
                let b = peek(&app, &id, line, 32).await?;
                cache.insert(line, b.get(..16).map(<[u8]>::to_vec).unwrap_or_default());
                if b.len() > 16 {
                    cache.insert(line + 16, b[16..].to_vec());
                }
            }
            Err(rule::Need(addr)) => return Err(Error::Msg(format!("Couldn't read 0x{addr:x}."))),
        }
    }
}

/// Dev tools: this game's unlocks gone from this PC (the website keeps its own).
#[tauri::command]
pub fn ach_reset(app: AppHandle, id: String) {
    if !dev_ok(&app) {
        return;
    }
    let dir = app.state::<App>().dir.clone();
    let id = achievements_id(&dir, id);
    with_store(&dir, |d| {
        d.unlocks.retain(|u| u.game != id);
        d.progress.remove(&id);
        d.broken.remove(&id);
        d.mine.remove(&id);
        ((), true)
    });
    crate::trail::note(format!("Achievements {id}: unlocks reset on this PC"));
    let _ = app.emit("ach-changed", json!({"game": id}));
    // And on the account (test accounts only).
    let a = app.clone();
    tauri::async_runtime::spawn(async move {
        let r = crate::net::now(call(&a, "POST", "reset", &[], Some(json!({"game": id})))).await;
        let n = match &r { Ok((200..=299, v)) => num(v, "cleared").unwrap_or(0).to_string(), _ => "none (offline?)".into() };
        crate::trail::note(format!("Achievements {id}: reset on the account, {n} cleared"));
        let _ = a.emit("ach-changed", json!({"game": id}));
    });
}

/// The game's own unlock file where this PC last found it: in that folder, named after the title
/// id its latest session had (else the only one there). Pure, for tests.
fn known_unlock_file(found: &str, install: &Path, title: Option<&str>) -> Option<PathBuf> {
    let files = profile_unlock_files(&expand(found, install), install);
    match title {
        Some(t) => files.into_iter().find(|f| is_title_file(f, t)),
        None if files.len() == 1 => files.into_iter().next(),
        None => None,
    }
}

/// Where a reset moves the game's unlock file: next to it, under a name the watch never reads (it
/// only reads <TITLE ID>.toml), so nothing is lost and the player can put it back.
fn set_aside_name(f: &Path, at: u64) -> PathBuf {
    let mut s = f.as_os_str().to_owned();
    s.push(format!(".before-reset-{at}"));
    PathBuf::from(s)
}

/// Reset (the Achievements tab): a player starts a game's achievements over. They come off the
/// account first; only once the website has done that do they go from this PC, so the two never
/// disagree. An Xbox 360 game keeps its own unlock file and would hand every entry back as Casual
/// ("earlier") at the next start, and the game won't award what it already has: that file is set
/// aside too, so the game shows them locked and each can be earned again live, as Ranked.
#[tauri::command]
pub async fn ach_reset_game(app: AppHandle, id: String, install: Option<String>) -> Res<Value> {
    let dir = app.state::<App>().dir.clone();
    let id = achievements_id(&dir, id);
    if live(|m| m.contains_key(&id)) {
        return Ok(json!({"error": "running"}));
    }
    let r = crate::net::now(call(&app, "POST", "reset", &[], Some(json!({"game": id})))).await;
    let cleared = match &r {
        Ok((200..=299, v)) => num(v, "cleared").unwrap_or(0),
        _ => return Ok(json!({"error": "offline"})),
    };
    let (found, title) = with_store(&dir, |d| {
        // A maker's draft-test unlocks aren't the account's: the website keeps those apart too.
        d.unlocks.retain(|u| u.game != id || u.test);
        d.lboards.retain(|e| e.game != id);
        d.progress.remove(&id);
        d.mine.remove(&id);
        d.beaten.remove(&id);
        d.mastered_seen.remove(&id);
        let title = d.sessions.values().filter(|s| s.game == id).max_by_key(|s| s.started).and_then(|s| s.title.clone());
        ((d.found.get(&id).cloned(), title), true)
    });
    let install = install.map(PathBuf::from).unwrap_or_default();
    let file = found.and_then(|f| known_unlock_file(&f, &install, title.as_deref()));
    let mut set_aside = None;
    let mut file_error = false;
    if let Some(f) = file {
        let to = set_aside_name(&f, now());
        match tokio::fs::rename(&f, &to).await {
            Ok(()) => set_aside = Some(unexpand(&to, &install)),
            Err(e) => {
                file_error = true;
                crate::trail::note(format!("Achievements {id}: reset couldn't move the unlock file {} ({e})", unexpand(&f, &install)));
            }
        }
    }
    log_line(&id, "*", &format!("reset by the player: {cleared} cleared on the account{}", set_aside.as_deref().map(|p| format!(", unlock file moved to {p}")).unwrap_or_default()));
    crate::trail::note(format!("Achievements {id}: reset by the player ({cleared} cleared on the account{})", if set_aside.is_some() { ", unlock file set aside" } else { "" }));
    let _ = app.emit("ach-changed", json!({"game": id}));
    let _ = app.emit("ach-profile", json!({}));
    Ok(json!({"cleared": cleared, "set_aside": set_aside, "file_error": file_error}))
}

/// Dev tools: the toast, to see it over a game. Async: the first toast makes its window, and a
/// window made from a command on the main thread hangs the launcher on Windows.
#[tauri::command(async)]
pub fn ach_test_toast(app: AppHandle, id: String, mastered: Option<bool>) {
    if !dev_ok(&app) {
        return;
    }
    let dir = app.state::<App>().dir.clone();
    let id = achievements_id(&dir, id);
    let list = effective(&dir, &id, list_for(&dir, &id));
    if mastered.unwrap_or(false) {
        toast(&app, mastered_card(&game_name(&app, &id), list.as_ref()));
    } else {
        let first = list.as_ref().map(entries).unwrap_or_default().into_iter().next();
        toast(&app, json!({"title": first.as_ref().and_then(|a| a.get("title").and_then(Value::as_str)).unwrap_or("Feather Light"), "points": first.as_ref().map(points_of).unwrap_or(10), "game": id}));
    }
}

/// The memory-rule tester: rcheevos' condition format, read once from the game's memory.
pub mod rule {
    use serde_json::{json, Value};

    #[derive(Debug, Clone, PartialEq)]
    pub enum Op {
        Mem { size: Size, addr: u32, prefix: Option<char> },
        Num(f64),
    }

    #[derive(Debug, Clone, Copy, PartialEq)]
    pub enum Size {
        B8,
        B16,
        B24,
        B32,
        Lo4,
        Hi4,
        Bit(u8),
        BitCount,
        B16Be,
        B24Be,
        B32Be,
    }

    #[derive(Debug, Clone)]
    pub struct Cond {
        pub flag: Option<char>,
        pub left: Op,
        pub op: Option<String>,
        pub right: Option<Op>,
        pub hits: u32,
        pub text: String,
    }

    pub struct Need(pub u32);

    /// Groups: the core, then the alternatives ("S" between them). Conditions are joined by "_".
    pub fn parse(s: &str) -> Result<Vec<Vec<Cond>>, String> {
        let s = s.trim();
        if s.is_empty() {
            return Err("Paste a rule first.".into());
        }
        let mut groups = vec![];
        for (gi, g) in split_groups(s).into_iter().enumerate() {
            if g.is_empty() && gi == 0 {
                groups.push(vec![]);
                continue;
            }
            let mut v = vec![];
            for c in g.split('_') {
                v.push(cond(c)?);
            }
            groups.push(v);
        }
        Ok(groups)
    }

    /// "S" splits groups, but not inside an address (0xS12 is a bit read).
    fn split_groups(s: &str) -> Vec<String> {
        let mut out = vec![String::new()];
        let b: Vec<char> = s.chars().collect();
        for i in 0..b.len() {
            let c = b[i];
            let in_addr = i >= 2 && b[i - 1] == 'x' && b[i - 2] == '0';
            if c == 'S' && !in_addr {
                out.push(String::new());
            } else {
                out.last_mut().unwrap().push(c);
            }
        }
        out
    }

    fn cond(c: &str) -> Result<Cond, String> {
        let text = c.to_string();
        let mut rest = c.trim();
        let mut flag = None;
        if rest.len() > 2 && rest.as_bytes()[1] == b':' && rest.as_bytes()[0].is_ascii_alphabetic() {
            flag = Some(rest.as_bytes()[0] as char);
            rest = &rest[2..];
        }
        let mut hits = 0;
        if rest.ends_with('.') {
            if let Some(i) = rest[..rest.len() - 1].rfind('.') {
                hits = rest[i + 1..rest.len() - 1].parse().map_err(|_| format!("Hit count in \"{c}\" isn't a number."))?;
                rest = &rest[..i];
            }
        }
        let (left, after) = operand(rest).map_err(|e| format!("{e} in \"{c}\""))?;
        let after = after.trim();
        if after.is_empty() {
            return Ok(Cond { flag, left, op: None, right: None, hits, text });
        }
        let ops = ["!=", "<=", ">=", "=", "<", ">", "*", "/", "&", "^", "+", "-", "%"];
        let op = ops.iter().find(|o| after.starts_with(**o)).ok_or_else(|| format!("No comparison in \"{c}\"."))?;
        let (right, tail) = operand(&after[op.len()..]).map_err(|e| format!("{e} in \"{c}\""))?;
        if !tail.trim().is_empty() {
            return Err(format!("Extra text \"{}\" in \"{c}\".", tail.trim()));
        }
        Ok(Cond { flag, left, op: Some(op.to_string()), right: Some(right), hits, text })
    }

    fn operand(s: &str) -> Result<(Op, &str), String> {
        let s = s.trim_start();
        let mut prefix = None;
        let mut t = s;
        if let Some(c) = t.chars().next().filter(|c| matches!(c, 'd' | 'p' | 'b' | '~')) {
            if t[1..].starts_with("0x") || t[1..].starts_with("0X") {
                prefix = Some(c);
                t = &t[1..];
            }
        }
        if t.starts_with("0x") || t.starts_with("0X") {
            let r = &t[2..];
            let (size, r) = match r.chars().next() {
                Some('H' | 'h') => (Size::B8, &r[1..]),
                Some(' ') => (Size::B16, &r[1..]),
                Some('W' | 'w') => (Size::B24, &r[1..]),
                Some('X' | 'x') => (Size::B32, &r[1..]),
                Some('L' | 'l') => (Size::Lo4, &r[1..]),
                Some('U' | 'u') => (Size::Hi4, &r[1..]),
                Some(c @ ('M'..='T')) => (Size::Bit(c as u8 - b'M'), &r[1..]),
                Some('K' | 'k') => (Size::BitCount, &r[1..]),
                Some('I' | 'i') => (Size::B16Be, &r[1..]),
                Some('J' | 'j') => (Size::B24Be, &r[1..]),
                Some('G' | 'g') => (Size::B32Be, &r[1..]),
                Some(c) if c.is_ascii_hexdigit() => (Size::B16, r),
                _ => return Err("an address size the tester doesn't read".into()),
            };
            let n = r.chars().take_while(|c| c.is_ascii_hexdigit()).count();
            if n == 0 {
                return Err("an address with no number".into());
            }
            let addr = u32::from_str_radix(&r[..n], 16).map_err(|_| "an address too big")?;
            return Ok((Op::Mem { size, addr, prefix }, &r[n..]));
        }
        if let Some(r) = t.strip_prefix('h').or_else(|| t.strip_prefix('H')) {
            let n = r.chars().take_while(|c| c.is_ascii_hexdigit()).count();
            let v = u64::from_str_radix(&r[..n], 16).map_err(|_| "a hex value that doesn't read")?;
            return Ok((Op::Num(v as f64), &r[n..]));
        }
        if let Some(r) = t.strip_prefix('f').or_else(|| t.strip_prefix('F')) {
            let n = r.chars().take_while(|c| c.is_ascii_digit() || *c == '.' || *c == '-').count();
            let v: f64 = r[..n].parse().map_err(|_| "a float that doesn't read")?;
            return Ok((Op::Num(v), &r[n..]));
        }
        let n = t.chars().enumerate().take_while(|(i, c)| c.is_ascii_digit() || (*i == 0 && *c == '-')).count();
        if n == 0 {
            return Err("something the tester can't read".into());
        }
        let v: f64 = t[..n].parse().map_err(|_| "a number that doesn't read")?;
        Ok((Op::Num(v), &t[n..]))
    }

    fn bytes(s: Size) -> u32 {
        match s {
            Size::B8 | Size::Lo4 | Size::Hi4 | Size::Bit(_) | Size::BitCount => 1,
            Size::B16 | Size::B16Be => 2,
            Size::B24 | Size::B24Be => 3,
            Size::B32 | Size::B32Be => 4,
        }
    }

    /// Every address a rule reads straight away (pointers are followed later).
    pub fn addresses(r: &[Vec<Cond>]) -> Vec<(u32, u32)> {
        let mut v = vec![];
        for c in r.iter().flatten() {
            for o in [Some(&c.left), c.right.as_ref()].into_iter().flatten() {
                if let Op::Mem { size, addr, .. } = o {
                    v.push((*addr, bytes(*size)));
                }
            }
        }
        v.sort();
        v.dedup();
        v
    }

    fn value(o: &Op, offset: u32, read: &dyn Fn(u32, u32) -> Option<Vec<u8>>) -> Result<f64, Need> {
        match o {
            Op::Num(n) => Ok(*n),
            Op::Mem { size, addr, prefix } => {
                let a = addr.wrapping_add(offset);
                let b = read(a, bytes(*size)).ok_or(Need(a))?;
                let le = |n: usize| b.iter().take(n).enumerate().fold(0u64, |acc, (i, x)| acc | (*x as u64) << (8 * i));
                let be = |n: usize| b.iter().take(n).fold(0u64, |acc, x| (acc << 8) | *x as u64);
                let mut v = match size {
                    Size::B8 => le(1),
                    Size::B16 => le(2),
                    Size::B24 => le(3),
                    Size::B32 => le(4),
                    Size::Lo4 => le(1) & 0xF,
                    Size::Hi4 => le(1) >> 4,
                    Size::Bit(n) => (le(1) >> n) & 1,
                    Size::BitCount => le(1).count_ones() as u64,
                    Size::B16Be => be(2),
                    Size::B24Be => be(3),
                    Size::B32Be => be(4),
                };
                match prefix {
                    Some('b') => {
                        // Binary-coded decimal: each nibble a digit.
                        let mut out = 0u64;
                        let mut mul = 1u64;
                        let mut x = v;
                        while x > 0 {
                            out += (x & 0xF) * mul;
                            mul *= 10;
                            x >>= 4;
                        }
                        v = out;
                    }
                    Some('~') => v = !v & ((1u64 << (8 * bytes(*size))) - 1),
                    _ => {}
                }
                Ok(v as f64)
            }
        }
    }

    fn cmp(a: f64, op: &str, b: f64) -> bool {
        match op {
            "=" => a == b,
            "!=" => a != b,
            "<" => a < b,
            "<=" => a <= b,
            ">" => a > b,
            ">=" => a >= b,
            _ => false,
        }
    }

    fn arith(a: f64, op: &str, b: f64) -> f64 {
        match op {
            "*" => a * b,
            "/" if b != 0.0 => (a / b).trunc(),
            "&" => ((a as u64) & (b as u64)) as f64,
            "^" => ((a as u64) ^ (b as u64)) as f64,
            "+" => a + b,
            "-" => a - b,
            "%" if b != 0.0 => (a as u64 % b as u64) as f64,
            _ => a,
        }
    }

    /// The rule's truth now: each condition, each group, and the whole (the core, and one of the
    /// alternatives when there are any). Hit counts, delta and prior reads can't be judged from
    /// one read, and are noted.
    pub fn eval(r: &[Vec<Cond>], read: &dyn Fn(u32, u32) -> Option<Vec<u8>>) -> Result<Value, Need> {
        let mut groups = vec![];
        let mut notes: Vec<String> = vec![];
        let mut truth = vec![];
        for g in r {
            let (mut add, mut offset) = (0f64, 0u32);
            let mut chain: Option<(bool, char)> = None;
            let mut parts = vec![];
            let mut ok = true;
            for c in g {
                if let Op::Mem { prefix: Some('d' | 'p'), .. } = c.left {
                    notes.push("Delta and prior reads use the current value here.".into());
                }
                if c.hits > 0 {
                    notes.push("Hit counts are left out: the tester reads once.".into());
                }
                let l = value(&c.left, offset, read)? + add;
                let rv = match &c.right { Some(o) => value(o, offset, read)?, None => 0.0 };
                match c.flag {
                    Some('A') => {
                        add = c.op.as_deref().map(|o| arith(l, o, rv)).unwrap_or(l);
                        offset = 0;
                        parts.push(json!({"text": c.text, "value": add, "kind": "add"}));
                        continue;
                    }
                    Some('B') => {
                        add = -c.op.as_deref().map(|o| arith(l, o, rv)).unwrap_or(l);
                        offset = 0;
                        parts.push(json!({"text": c.text, "value": add, "kind": "sub"}));
                        continue;
                    }
                    Some('I') => {
                        offset = c.op.as_deref().map(|o| arith(l, o, rv)).unwrap_or(l) as u32;
                        add = 0.0;
                        parts.push(json!({"text": c.text, "value": offset, "kind": "pointer"}));
                        continue;
                    }
                    _ => {}
                }
                let mut t = c.op.as_deref().map(|o| cmp(l, o, rv)).unwrap_or(l != 0.0);
                add = 0.0;
                offset = 0;
                if let Some((prev, how)) = chain.take() {
                    t = if how == 'N' { prev && t } else { prev || t };
                }
                match c.flag {
                    Some(f @ ('N' | 'O')) => {
                        chain = Some((t, f));
                        parts.push(json!({"text": c.text, "true": t, "kind": "chain"}));
                        continue;
                    }
                    Some('R') => {
                        parts.push(json!({"text": c.text, "true": t, "kind": "reset"}));
                        if t {
                            notes.push("A reset condition is true right now.".into());
                        }
                        continue;
                    }
                    Some('P') => {
                        parts.push(json!({"text": c.text, "true": t, "kind": "pause"}));
                        if t {
                            ok = false;
                        }
                        continue;
                    }
                    Some(f) if !matches!(f, 'M' | 'Q' | 'T' | 'G') => notes.push(format!("The {f}: flag is read as a plain condition.")),
                    _ => {}
                }
                parts.push(json!({"text": c.text, "true": t, "left": l, "right": rv}));
                ok &= t;
            }
            truth.push(ok);
            groups.push(json!({"true": ok, "parts": parts}));
        }
        let core = truth.first().copied().unwrap_or(true);
        let alts = &truth[truth.len().min(1)..];
        let whole = core && (alts.is_empty() || alts.iter().any(|x| *x));
        notes.sort();
        notes.dedup();
        Ok(json!({"true": whole, "groups": groups, "notes": notes}))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_phone_games_first_line_has_to_be_its_starts_key() {
        let key = "0123456789abcdef0123456789abcdef";
        assert!(same_key(key.as_bytes(), key));
        assert!(same_key(format!("{key}\r").as_bytes(), key));
        assert!(!same_key(b"0123456789abcdef0123456789abcdee", key));
        assert!(!same_key(b"0123456789abcdef", key));
        assert!(!same_key(br#"{"t":"hello"}"#, key));
        assert!(!same_key(b"", key));
    }

    #[test]
    fn the_log_never_shows_a_phone_channels_key() {
        assert_eq!(shown_channel("tcp:40123:0123456789abcdef0123456789abcdef"), "127.0.0.1:40123");
        assert_eq!(shown_channel("/tmp/RecompLauncher/abc.sock"), "/tmp/RecompLauncher/abc.sock");
    }

    use super::*;

    fn sess(id: &str, ended: Option<u64>, server: Option<&str>) -> Session {
        Session { id: id.into(), game: "g".into(), started: 100, checkins: vec![100, 280], ended, server: server.map(str::to_string), ..Default::default() }
    }

    #[test]
    fn only_the_websites_own_no_sets_a_session_aside() {
        let err = json!({"error": "That recomp isn't on RecompLauncher."});
        assert_eq!(sent_of(&Ok((200, json!({})))), Sent::Ok);
        assert_eq!(sent_of(&Ok((404, err.clone()))), Sent::Refused);
        assert_eq!(sent_of(&Ok((400, err))), Sent::Refused);
        // A page from something in between, a busy website, or no network: tried again later.
        assert_eq!(sent_of(&Ok((404, Value::Null))), Sent::Later);
        assert_eq!(sent_of(&Ok((500, json!({"error": "x"})))), Sent::Later);
        assert_eq!(sent_of(&Ok((429, json!({"error": "x"})))), Sent::Later);
        assert_eq!(sent_of(&Err(Error::Msg("offline".into()))), Sent::Later);
        assert_eq!(sent_of(&Ok((403, json!({"error": "x"})))), Sent::Stop);
    }

    #[test]
    fn a_refused_session_waits_a_day_and_the_others_still_go() {
        let mut d = Store::default();
        let mut bad = sess("a", None, None);
        bad.refused = Some(1_000);
        d.sessions.insert("a".into(), bad);
        d.sessions.insert("b".into(), sess("b", None, None));
        let ids = |v: Vec<Session>| v.into_iter().map(|s| s.id).collect::<Vec<_>>();
        assert_eq!(ids(sessions_to_start(&d, 2_000)), vec!["b"]);
        assert_eq!(ids(sessions_to_start(&d, 1_000 + REFUSED_RETRY_SECS)), vec!["a", "b"]);
    }

    #[test]
    fn an_ended_session_goes_only_with_unlocks_waiting() {
        let mut d = Store::default();
        d.sessions.insert("a".into(), sess("a", Some(300), None));
        d.sessions.insert("b".into(), sess("b", Some(300), None));
        d.sessions.insert("c".into(), sess("c", Some(300), Some("srv")));
        d.unlocks.push(Unlock { game: "g".into(), id: 1, session: "b".into(), ..Default::default() });
        let v: Vec<String> = sessions_to_start(&d, 400).into_iter().map(|s| s.id).collect();
        assert_eq!(v, vec!["b"]);
    }

    fn entry(session: &str) -> LbEntry {
        LbEntry { game: "g".into(), session: session.into(), board: json!(1), value: 900, at: 200, ..Default::default() }
    }

    #[test]
    fn an_ended_session_goes_with_only_a_leaderboard_entry_waiting() {
        let mut d = Store::default();
        d.sessions.insert("offline".into(), sess("offline", Some(300), None));
        d.lboards.push(entry("offline"));
        assert_eq!(sessions_to_start(&d, 400).len(), 1);
    }

    /// Whether an entry still waits after the website's answer to it.
    fn entry_waits_after(answer: Res<(u16, Value)>) -> bool {
        let mut d = Store { lboards: vec![entry("a")], ..Default::default() };
        let e = d.lboards[0].clone();
        entry_answered(&mut d, &e, sent_of(&answer));
        !d.lboards[0].synced
    }

    #[test]
    fn a_leaderboard_entry_waits_while_the_website_has_trouble() {
        assert!(entry_waits_after(Ok((503, Value::Null))));
        assert!(entry_waits_after(Ok((429, json!({"error": "x"})))));
        assert!(entry_waits_after(Ok((401, json!({"error": "x"})))));
    }

    #[test]
    fn two_entries_that_are_the_same_are_each_sent_once() {
        let mut d = Store { lboards: vec![entry("a"), entry("a")], ..Default::default() };
        let e = entry("a");
        assert!(entry_answered(&mut d, &e, Sent::Ok));
        assert!(entry_answered(&mut d, &e, Sent::Ok));
        assert!(sessions_with_unsent(&d).is_empty());
    }

    #[test]
    fn a_leaderboard_entry_the_website_took_or_refused_is_done() {
        assert!(!entry_waits_after(Ok((200, json!({"new_best": true})))));
        assert!(!entry_waits_after(Ok((404, json!({"error": "No such leaderboard."})))));
    }

    #[test]
    fn sessions_left_open_by_a_crash_end_at_their_last_check_in() {
        let mut d = Store::default();
        d.sessions.insert("crashed".into(), sess("crashed", None, None));
        d.sessions.insert("playing".into(), sess("playing", None, None));
        d.sessions.insert("done".into(), sess("done", Some(500), None));
        let running: std::collections::HashSet<String> = ["playing".to_string()].into();
        assert!(close_left_open(&mut d, &running));
        assert_eq!(d.sessions["crashed"].ended, Some(280));
        assert_eq!(d.sessions["playing"].ended, None);
        assert_eq!(d.sessions["done"].ended, Some(500));
        assert!(!close_left_open(&mut d, &running));
    }

    #[test]
    fn retries_wait_longer_each_time_up_to_half_an_hour() {
        assert_eq!(retry_delay(0), 60);
        assert_eq!(retry_delay(1), 120);
        assert_eq!(retry_delay(5), 1920);
        assert_eq!(retry_delay(40), 1920);
    }

    #[test]
    fn check_ins_that_couldnt_go_are_sent_with_the_next() {
        let mut s = Session { checkins: vec![100, 280, 460, 640], sent_checkins: 2, ..Default::default() };
        assert_eq!(unsent_checkins(&s), vec![460, 640]);
        s.sent_checkins = 4;
        assert!(unsent_checkins(&s).is_empty());
        // A count from an older store larger than the list is never out of range.
        s.sent_checkins = 9;
        assert!(unsent_checkins(&s).is_empty());
        s.sent_checkins = 0;
        s.checkins = (0..500).collect();
        assert_eq!(unsent_checkins(&s).len(), 200);
        assert_eq!(unsent_checkins(&s)[0], 300);
    }

    #[test]
    fn a_store_that_cant_be_read_is_kept_aside_not_written_over() {
        let d = std::env::temp_dir().join(format!("rl-ach-store-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("store.json");
        assert_eq!(load_store(&f).unlocks.len(), 0);
        std::fs::write(&f, br#"{"unlocks":[{"game":"g","id":3,"source":"memory","at":1,"session":"s","casual":false}]}"#).unwrap();
        assert_eq!(load_store(&f).unlocks.len(), 1);
        std::fs::write(&f, b"{\"unlocks\":[{\"game\":\"g\",\"id\":3,").unwrap();
        assert_eq!(load_store(&f).unlocks.len(), 0);
        assert!(!f.exists());
        let kept: Vec<_> = std::fs::read_dir(&d).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().to_string()).filter(|n| n.starts_with("store.json.broken-")).collect();
        assert_eq!(kept.len(), 1);
        assert!(std::fs::read_to_string(d.join(&kept[0])).unwrap().contains("\"id\":3"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn only_the_websites_own_403_says_not_a_tester() {
        assert!(from_website(&json!({"error": "Recomp Achievements is in alpha. Apply to be a tester."})));
        // A block page isn't JSON: the answer reads as nothing.
        assert!(!from_website(&Value::Null));
        assert!(!from_website(&json!({"message": "Forbidden"})));
    }

    #[test]
    fn without_a_title_the_one_unlock_file_written_since_the_start_is_the_games() {
        let d = std::env::temp_dir().join(format!("rl-ach-since-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("achievements")).unwrap();
        // Another game's, from before.
        let old = d.join("achievements").join("454108D2.toml");
        std::fs::write(&old, "[unlocked.7]\nfiletime = 1\n").unwrap();
        let mut w = watch(&d, None);
        w.started = now() + 30;
        assert!(unlock_file_since(&w, None).is_none());
        w.started = now().saturating_sub(2);
        let mine = d.join("achievements").join("4D5307E6.toml");
        std::fs::write(&mine, "[unlocked.1]\nfiletime = 1\n").unwrap();
        // Both look fresh to a session that started earlier than either: not told apart.
        let mut early = watch(&d, None);
        early.started = 0;
        assert!(unlock_file_since(&early, None).is_none());
        // Started after the old one was last written: only the game's own is fresh.
        let t_old = std::fs::metadata(&old).unwrap().modified().unwrap();
        let _ = std::fs::File::options().write(true).open(&old).and_then(|f| f.set_modified(t_old - std::time::Duration::from_secs(600)));
        assert_eq!(unlock_file_since(&w, None).as_deref(), Some(mine.as_path()));
        assert_eq!(title_of_unlock_file(&mine).as_deref(), Some("4D5307E6"));
        let _ = std::fs::remove_dir_all(&d);
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-b50-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_copy_of_a_listed_game_goes_by_the_listings_achievements() {
        let d = tmp("alias");
        set_alias(&d, "my-copy", "listed");
        assert_eq!(achievements_id(&d, "my-copy".into()), "listed");
        assert_eq!(achievements_id(&d, "pack--game".into()), "pack--game", "any other game goes by its own");
        let _ = std::fs::remove_dir_all(&d);
    }

    fn unlock(dir: &Path, title: &str, body: &str) -> PathBuf {
        std::fs::create_dir_all(dir.join("achievements")).unwrap();
        let f = dir.join("achievements").join(format!("{title}.toml"));
        std::fs::write(&f, body).unwrap();
        f
    }
    fn age(f: &Path, secs: u64) {
        let t = std::time::SystemTime::now() - std::time::Duration::from_secs(secs);
        std::fs::File::options().write(true).open(f).unwrap().set_modified(t).unwrap();
    }
    /// A Windows FILETIME for Unix seconds.
    fn ft(unix: u64) -> u64 {
        (unix + 11_644_473_600) * 10_000_000
    }

    #[test]
    fn without_a_title_the_file_in_the_remembered_folder_is_found_and_its_unlocks_are_from_before() {
        let (install, saves) = (tmp("rem-i"), tmp("rem-s"));
        let f = unlock(&saves, "4D5307E6", &format!("[unlocked.3]\nfiletime = {}\n", ft(now() - 86_400)));
        age(&f, 86_400);
        let w = RexWatch { started: now(), ..watch(&install, None) };
        let remembered = saves.to_string_lossy().to_string();
        let found = find_unlock_file(&w, Some(&remembered)).unwrap();
        assert_eq!(title_of_unlock_file(&found).as_deref(), Some("4D5307E6"));
        // At session start, what's there is from an earlier session: recorded as earlier, not new.
        let entries = parse_unlock_file(&std::fs::read_to_string(&found).unwrap());
        assert!(entries.iter().all(|(_, at)| from_before(*at, w.started, 1)));
        assert!(entries.iter().all(|(_, at)| from_before(*at, w.started, 600)));
        // The catalog's folder works the same.
        let w = RexWatch { catalog_folder: Some(remembered.clone()), ..watch(&install, None) };
        assert!(find_unlock_file(&w, None).is_some());
        let _ = (std::fs::remove_dir_all(&install), std::fs::remove_dir_all(&saves));
    }

    #[test]
    fn without_a_title_a_file_written_as_the_game_closes_is_read_after() {
        let (install, saves) = (tmp("close-i"), tmp("close-s"));
        let w = RexWatch { started: now().saturating_sub(3600), ..watch(&install, None) };
        let remembered = saves.to_string_lossy().to_string();
        // Nothing while it ran.
        assert!(file_after_close(&w, None, Some(&remembered)).is_none());
        // It writes the file as it closes.
        let at = now() - 30;
        unlock(&saves, "4D5307E6", &format!("[unlocked.1]\nfiletime = {}\n[unlocked.2]\nfiletime = {}\n", ft(at), ft(at)));
        let f = file_after_close(&w, None, Some(&remembered)).unwrap();
        let new = new_entries(&std::fs::read_to_string(&f).unwrap(), &BTreeMap::new());
        assert_eq!(new, vec![(1, at), (2, at)]);
        assert!(new.iter().all(|(_, a)| !from_before(*a, w.started, 9999) || *a + 60 >= w.started));
        // What the watch already had isn't new again.
        let known: BTreeMap<u32, u64> = [(1, at)].into_iter().collect();
        assert_eq!(new_entries(&std::fs::read_to_string(&f).unwrap(), &known), vec![(2, at)]);
        let _ = (std::fs::remove_dir_all(&install), std::fs::remove_dir_all(&saves));
    }

    #[test]
    fn documents_moved_to_onedrive_still_finds_the_plain_documents_folder() {
        let home = tmp("home");
        std::fs::create_dir_all(home.join("OneDrive").join("Documents")).unwrap();
        std::fs::create_dir_all(home.join("OneDrive - Work").join("Dokumente").join("other")).unwrap();
        let f = unlock(&home.join("Documents").join("hopper"), "4D5307E6", "[unlocked.1]\n");
        let g = unlock(&home.join("OneDrive - Work").join("Dokumente").join("racer"), "454108D2", "[unlocked.2]\n");
        let roots = roots_for(vec![], Some(home.clone()), Some(home.join("OneDrive").join("Documents")));
        for want in [home.clone(), home.join("Documents"), home.join("OneDrive"), home.join("OneDrive").join("Documents"), home.join("OneDrive - Work").join("Dokumente")] {
            assert!(roots.contains(&want), "{want:?} in {roots:?}");
        }
        let all: Vec<PathBuf> = one_each(roots.iter().flat_map(|r| files_under(r, r == &home)).collect());
        assert!(all.contains(&f) && all.contains(&g), "{all:?}");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn two_games_files_in_the_remembered_folder_need_the_title() {
        let (install, saves) = (tmp("two-i"), tmp("two-s"));
        unlock(&saves, "4D5307E6", "[unlocked.1]\n");
        unlock(&saves, "454108D2", "[unlocked.7]\n");
        let remembered = saves.to_string_lossy().to_string();
        assert!(find_unlock_file(&watch(&install, None), Some(&remembered)).is_none());
        let f = find_unlock_file(&watch(&install, Some("454108D2")), Some(&remembered)).unwrap();
        assert_eq!(title_of_unlock_file(&f).as_deref(), Some("454108D2"));
        // A folder the player shows: only the one with the title, or the only one.
        assert_eq!(unlock_files_from(&saves, &install).len(), 2);
        assert_eq!(unlock_files_from(&saves.join("achievements"), &install).len(), 2);
        let _ = (std::fs::remove_dir_all(&install), std::fs::remove_dir_all(&saves));
    }

    fn watch(install: &Path, title: Option<&str>) -> RexWatch {
        NO_ROOTS.with(|c| c.set(true));
        RexWatch { game: "g".into(), pid_key: "g".into(), install: install.to_path_buf(), started: 0, started_nanos: 0, catalog_folder: None, title: title.map(str::to_string), roots: vec![] }
    }

    #[test]
    fn only_the_games_own_unlock_file_is_read() {
        let d = std::env::temp_dir().join(format!("rl-rex-own-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("achievements")).unwrap();
        std::fs::write(d.join("achievements").join("4D5307E6.toml"), "[unlocked.1]\nfiletime = 1\n").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        // Another game's file, and the newer of the two.
        std::fs::write(d.join("achievements").join("454108D2.toml"), "[unlocked.7]\nfiletime = 1\n").unwrap();
        // The title isn't known yet: nothing at all, not the newest file.
        assert!(rex_candidates(&watch(&d, None)).is_empty());
        assert!(find_unlock_file(&watch(&d, None), None).is_none());
        // Known: only its own file, even though another one is newer.
        let own = find_unlock_file(&watch(&d, Some("4D5307E6")), None).unwrap();
        assert_eq!(own.file_name().unwrap(), "4D5307E6.toml");
        assert!(rex_candidates(&watch(&d, Some("4d5307e6"))).iter().all(|p| p.file_name().unwrap() == "4D5307E6.toml"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn dreamcast_lists_unlock_through_events_only() {
        let events = json!({"format": 1, "console": "dc", "achievements": [{"id": 1, "title": "A", "event": "boss_down"}]});
        assert!(memory_refused(&events).is_none());
        let memory = json!({"format": 1, "console": "dc", "achievements": [{"id": 1, "title": "A", "trigger": "0xH1234=1"}]});
        assert!(memory_refused(&memory).unwrap().contains("Dreamcast"));
        let x360 = json!({"format": 1, "console": "x360", "achievements": [{"id": 1, "title": "A", "trigger": "0xH1234=1"}]});
        assert!(memory_refused(&x360).is_none());
        assert!(CONSOLES.contains(&"dc"));
    }

    #[test]
    fn each_game_of_a_recomp_reads_its_own_unlock_file() {
        // One install, two games: each game's session watches the file named after its own title.
        let d = std::env::temp_dir().join(format!("rl-rex-games-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("achievements")).unwrap();
        std::fs::write(d.join("achievements").join("4D53082D.toml"), "[unlocked.1]\n").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(d.join("achievements").join("4D530906.toml"), "[unlocked.2]\n").unwrap();
        let list = crate::games::parse(&json!([
            { "id": "gow2", "name": "Two", "title_id": "4D53082D" },
            { "id": "gow3", "name": "Three", "title_id": "4D530906" }
        ]));
        for g in &list {
            let f = find_unlock_file(&watch(&d, Some(&g.title_id)), None).unwrap();
            assert_eq!(f.file_stem().unwrap().to_string_lossy(), g.title_id);
            // Its session and list go by the game's full id, which the website calls keep whole.
            let full = crate::games::full("cogbox", &g.id);
            assert!(full.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)));
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_remembered_folder_gives_the_titles_file_once_its_known() {
        // The folder remembered from before holds one file. Without a title id it's taken (it's
        // where this game's file was found), and the disc's title id, once read, wins over it:
        // the game's own file is found where it really is.
        let d = std::env::temp_dir().join(format!("rl-rex-rem-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let other = d.join("other");
        std::fs::create_dir_all(other.join("achievements")).unwrap();
        std::fs::write(other.join("achievements").join("454108D2.toml"), "[unlocked.7]\n").unwrap();
        let game = d.join("game");
        std::fs::create_dir_all(game.join("achievements")).unwrap();
        std::fs::write(game.join("achievements").join("4D5307E6.toml"), "[unlocked.1]\n").unwrap();
        let rem = other.to_string_lossy().to_string();
        assert_eq!(find_unlock_file(&watch(&game, None), Some(&rem)).unwrap().file_name().unwrap(), "454108D2.toml");
        let f = find_unlock_file(&watch(&game, Some("4D5307E6")), Some(&rem)).unwrap();
        assert_eq!(f.file_name().unwrap(), "4D5307E6.toml");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Gears of War 2 with its old unlock file in the player's folders, two unlocks in it, and its
    /// session started now.
    fn moved_game(name: &str) -> (PathBuf, RexWatch, String, PathBuf) {
        let d = tmp(name);
        let old_folder = d.join("GearsOfWar2PC").join("user");
        let old = unlock(&old_folder, "4D53082D", &old_unlocks());
        age(&old, 86_400);
        let w = RexWatch { started: now(), ..watch(&d.join("game"), Some("4D53082D")) };
        (d, w, old_folder.to_string_lossy().to_string(), old)
    }
    fn old_unlocks() -> String {
        let at = ft(now() - 86_400);
        format!("[unlocked.1]\nfiletime = {at}\n[unlocked.2]\nfiletime = {at}\n")
    }
    fn data_user(w: &RexWatch) -> PathBuf {
        crate::profile::data_dir(&w.install).join("user")
    }

    #[cfg(unix)]
    #[test]
    fn a_manual_pick_accepts_external_unlock_links_at_each_depth() {
        use std::os::unix::fs::symlink;
        let d = tmp("pick-linked-unlocks");
        let install = d.join("game");
        let src = unlock(&d.join("real"), "545407EE", "[unlocked.4]\n");
        let p = d.join("external");
        let a = p.join("achievements");
        std::fs::create_dir_all(&a).unwrap();
        let link = a.join("545407EE.toml");
        symlink(&src, &link).unwrap();
        assert_eq!(unlock_files_from(&a, &install), vec![link.clone()]);
        assert_eq!(unlock_files_from(&p, &install), vec![link]);
        let shown = d.join("shown");
        std::fs::create_dir_all(&shown).unwrap();
        symlink(&p, shown.join("user")).unwrap();
        let files = unlock_files_from(&shown, &install);
        assert_eq!(files.len(), 1);
        assert_eq!(std::fs::canonicalize(&files[0]).unwrap(), std::fs::canonicalize(&src).unwrap());
        let outer = d.join("outer");
        std::fs::create_dir_all(outer.join("slot")).unwrap();
        symlink(&p, outer.join("slot/user")).unwrap();
        let files = unlock_files_from(&outer, &install);
        assert_eq!(files.len(), 1);
        assert_eq!(std::fs::canonicalize(&files[0]).unwrap(), std::fs::canonicalize(&src).unwrap());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn a_manual_pick_still_ignores_links_in_managed_profiles() {
        use std::os::unix::fs::symlink;
        let d = tmp("pick-managed-links");
        let install = d.join("game");
        let data = crate::profile::data_dir(&install);
        let src = unlock(&d.join("real"), "545407EE", "[unlocked.4]\n");
        let a = data.join("achievements");
        std::fs::create_dir_all(&a).unwrap();
        symlink(&src, a.join("545407EE.toml")).unwrap();
        symlink(d.join("real"), data.join("user")).unwrap();
        for place in [a.clone(), data.join("user"), data.clone(), install.clone()] {
            assert!(unlock_files_from(&place, &install).is_empty(), "{}", place.display());
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(target_os = "linux")]
    mod proton_folders {
        use super::*;

        fn mixed_folder(dir: &Path, name: &str) -> PathBuf {
            let parent = dir.join(name);
            std::fs::create_dir_all(&parent).unwrap();
            let file = parent.join("545407ee.TOML");
            std::fs::write(&file, "[unlocked.3]\n").unwrap();
            file
        }

        #[test]
        fn a_mixed_case_managed_export_is_found_before_and_after_launch() {
            let d = tmp("mixed-export");
            let w = running_watch(&d, "545407EE");
            let data = crate::profile::data_dir(&w.install);
            let file = mixed_folder(&data, "Achievements");
            assert_eq!(find_unlock_file(&w, None), Some(file.clone()));
            assert_eq!(file_after_close(&w, None, None), Some(file));
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn the_managed_folder_can_be_found_again_by_the_watch_and_reset() {
            let d = tmp("mixed-remembered");
            let w = watch(&d.join("game"), Some("545407EE"));
            let folder = data_user(&w);
            let file = mixed_folder(&folder, "ACHIEVEMENTS");
            let found = unexpand(&folder, &w.install);
            assert_eq!(remembered_unlock_file(&w, Some(&found)), Some(file.clone()));
            assert_eq!(known_unlock_file(&found, &w.install, w.title.as_deref()), Some(file.clone()));
            assert_eq!(known_unlock_file(&found, &w.install, None), Some(file));
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn a_mixed_case_active_profile_takes_over_a_stale_watch() {
            let d = tmp("mixed-new");
            let w = running_watch(&d, "545407EE");
            let data = crate::profile::data_dir(&w.install);
            let old = unlock(&data, "545407EE", &old_unlocks());
            age(&old, 3600);
            let file = mixed_folder(&data_user(&w).join("current"), "AcHievEmenTs");
            assert_eq!(moved_to_data(&w, Some(&old)), Some(file.clone()));
            assert_eq!(file_after_close(&w, Some(old), None), Some(file));
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn a_mixed_case_write_counts_as_a_competing_profile() {
            let d = tmp("mixed-active");
            let w = running_watch(&d, "545407EE");
            let data = crate::profile::data_dir(&w.install);
            let old = unlock(&data, "545407EE", &old_unlocks());
            age(&old, 3600);
            unlock(&data.join("first"), "545407EE", "[unlocked.4]\n");
            mixed_folder(&data.join("second"), "Achievements");
            assert_eq!(moved_to_data(&w, Some(&old)), None);
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn an_exact_managed_folder_wins_and_two_other_spellings_are_ambiguous() {
            let d = tmp("mixed-ambiguous");
            let w = watch(&d.join("game"), Some("545407EE"));
            let data = crate::profile::data_dir(&w.install);
            mixed_folder(&data, "Achievements");
            mixed_folder(&data, "ACHIEVEMENTS");
            if !data.join("achievements").exists() {
                assert_eq!(find_unlock_file(&w, None), None);
                let file = unlock(&data, "545407EE", "[unlocked.4]\n");
                assert_eq!(moved_to_data(&w, None), Some(file));
            }
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn mixed_case_lookup_does_not_follow_links_or_matching_names_in_the_cache() {
            let d = tmp("mixed-links");
            let w = watch(&d.join("game"), Some("545407EE"));
            let data = crate::profile::data_dir(&w.install);
            let outside = mixed_folder(&d, "outside");
            mixed_folder(&data.join("cache"), "Achievements");
            mixed_folder(&data, "Achievements.old");
            std::os::unix::fs::symlink(outside.parent().unwrap(), data.join("Achievements")).unwrap();
            let folder = data_user(&w).join("ACHIEVEMENTS");
            std::fs::create_dir_all(&folder).unwrap();
            std::os::unix::fs::symlink(&outside, folder.join("545407EE.toml")).unwrap();
            assert_eq!(moved_to_data(&w, None), None);
            assert_eq!(known_unlock_file(&unexpand(&data, &w.install), &w.install, None), None);
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn a_mixed_case_managed_export_identifies_an_unknown_title() {
            let d = tmp("mixed-title");
            let w = RexWatch { started: now().saturating_sub(1), ..watch(&d.join("game"), None) };
            let data = crate::profile::data_dir(&w.install);
            let file = mixed_folder(&data, "Achievements");
            let folder = unexpand(&data, &w.install);
            assert_eq!(lone_unlock_file(&w, Some(&folder)), Some(file.clone()));
            assert_eq!(unlock_file_since(&w, None), Some(file));
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn choosing_a_managed_profile_also_finds_its_mixed_case_export() {
            let d = tmp("mixed-choice");
            let w = watch(&d.join("game"), Some("545407EE"));
            let data = crate::profile::data_dir(&w.install);
            let file = mixed_folder(&data_user(&w), "Achievements");
            assert_eq!(unlock_files_from(&data, &w.install), [file.clone()]);
            assert_eq!(unlock_files_from(&data_user(&w), &w.install), [file]);
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn a_replaced_data_link_does_not_switch_the_watch_to_another_game() {
            let d = tmp("mixed-replaced-data");
            let w = running_watch(&d, "545407EE");
            let data = crate::profile::data_dir(&w.install);
            let old = unlock(&data_user(&w), "545407EE", &old_unlocks());
            std::fs::rename(&data, d.join("original")).unwrap();
            let other = d.join("elsewhere");
            mixed_folder(&other, "Achievements");
            std::os::unix::fs::symlink(&other, &data).unwrap();
            assert_eq!(moved_to_data(&w, Some(&old)), None);
            assert_eq!(moved_to_data(&w, None), None);
            assert_eq!(known_unlock_file(&unexpand(&data, &w.install), &w.install, None), None);
            std::fs::remove_file(&data).unwrap();
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn a_watched_profile_replaced_by_a_link_is_ignored_on_exit() {
            let d = tmp("mixed-replaced-profile");
            let w = running_watch(&d, "545407EE");
            let user = data_user(&w);
            let old = mixed_folder(&user, "Achievements");
            let elsewhere = d.join("elsewhere");
            mixed_folder(&elsewhere, "Achievements");
            std::fs::rename(&user, d.join("previous")).unwrap();
            std::os::unix::fs::symlink(&elsewhere, &user).unwrap();
            assert_eq!(file_after_close(&w, Some(old.clone()), None), None);
            assert!(unlock_files_from(old.parent().unwrap(), &w.install).is_empty());
            std::fs::remove_file(user).unwrap();
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn a_watched_file_replaced_by_a_link_is_ignored_on_exit() {
            let d = tmp("mixed-replaced-toml");
            let w = running_watch(&d, "545407EE");
            let user = data_user(&w);
            let old = mixed_folder(&user, "Achievements");
            let other = mixed_folder(&d.join("elsewhere"), "Achievements");
            std::fs::remove_file(&old).unwrap();
            std::os::unix::fs::symlink(&other, &old).unwrap();
            assert_eq!(file_after_close(&w, Some(old.clone()), None), None);
            std::fs::remove_file(old).unwrap();
            let _ = std::fs::remove_dir_all(&d);
        }

        #[tokio::test]
        async fn a_running_watch_checks_its_profile_again_before_reading() {
            let d = tmp("mixed-running-profile");
            let w = running_watch(&d, "545407EE");
            let user = data_user(&w);
            let file = mixed_folder(&user, "Achievements");
            let previous = d.join("previous");
            assert_eq!(read_unlock_file(&file, &w.install).await.as_deref(), Some("[unlocked.3]\n"));
            std::fs::rename(&user, &previous).unwrap();
            std::os::unix::fs::symlink(&previous, &user).unwrap();
            assert_eq!(read_unlock_file(&file, &w.install).await, None);
            std::fs::remove_file(&user).unwrap();
            std::fs::rename(&previous, &user).unwrap();
            assert!(read_unlock_file(&file, &w.install).await.is_some());
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn a_reset_can_locate_the_mixed_case_export_without_another_search() {
            let d = tmp("mixed-reset");
            let w = watch(&d.join("game"), Some("545407EE"));
            let data = crate::profile::data_dir(&w.install);
            let file = mixed_folder(&data, "Achievements");
            let found = unexpand(&data, &w.install);
            assert_eq!(known_unlock_file(&found, &w.install, None), Some(file.clone()));
            assert_eq!(known_unlock_file(&found, &w.install, Some("4D53082D")), None);
            assert_eq!(known_unlock_file(&found, &w.install, w.title.as_deref()), Some(file));
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn an_incomplete_case_lookup_never_picks_another_active_profile() {
            let d = tmp("mixed-incomplete");
            let w = running_watch(&d, "545407EE");
            let data = crate::profile::data_dir(&w.install);
            let old = unlock(&data_user(&w), "545407EE", &old_unlocks());
            age(&old, 3600);
            unlock(&data, "545407EE", "[unlocked.4]\n");
            let other = data.join("another");
            mixed_folder(&other, "Achievements");
            mixed_folder(&other, "ACHIEVEMENTS");
            if !other.join("achievements").exists() {
                assert_eq!(moved_to_data(&w, Some(&old)), None);
            }
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn alternate_lookup_does_not_escape_managed_data_or_replace_exact_catalog_paths() {
            let d = tmp("mixed-linked-profile");
            let w = watch(&d.join("game"), Some("545407EE"));
            let data = crate::profile::data_dir(&w.install);
            std::fs::create_dir_all(&data).unwrap();
            mixed_folder(&d.join("elsewhere"), "Achievements");
            std::os::unix::fs::symlink(d.join("elsewhere"), data_user(&w)).unwrap();
            let found = unexpand(&data_user(&w), &w.install);
            assert_eq!(known_unlock_file(&found, &w.install, None), None);
            let external = unexpand(&d.join("elsewhere"), &w.install);
            assert_eq!(known_unlock_file(&external, &w.install, None), None);
            let deep = data.join("one/two/three");
            let exact = unlock(&deep, "545407EE", "[unlocked.5]\n");
            assert_eq!(known_unlock_file(&unexpand(&deep, &w.install), &w.install, None), Some(exact));
            let _ = std::fs::remove_dir_all(&d);
        }

        #[test]
        fn a_long_profile_listing_does_not_authorize_a_watch_change() {
            let d = tmp("mixed-long");
            let w = running_watch(&d, "545407EE");
            let data = crate::profile::data_dir(&w.install);
            let old = unlock(&data_user(&w), "545407EE", &old_unlocks());
            age(&old, 3600);
            let active = unlock(&data, "545407EE", "[unlocked.4]\n");
            let large = data.join("large");
            std::fs::create_dir_all(&large).unwrap();
            for i in 0..513 {
                std::fs::write(large.join(i.to_string()), "").unwrap();
            }
            assert_eq!(moved_to_data(&w, Some(&old)), None);
            std::fs::create_dir(large.join("achievements")).unwrap();
            assert_eq!(moved_to_data(&w, Some(&old)), Some(active));
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    #[test]
    fn a_file_that_turns_up_in_data_during_the_session_takes_over() {
        let (d, w, remembered, old) = moved_game("moved-later");
        std::fs::create_dir_all(data_user(&w)).unwrap();
        let at_start = find_unlock_file(&w, Some(&remembered));
        assert_eq!(at_start.as_deref(), Some(old.as_path()));
        assert_eq!(moved_to_data(&w, at_start.as_deref()), None);
        let new = unlock(&data_user(&w), "4D53082D", &format!("[unlocked.3]\nfiletime = {}\n", ft(now())));
        assert_eq!(moved_to_data(&w, at_start.as_deref()), Some(new.clone()));
        // Once it's the watched one there's nothing left to look for.
        assert_eq!(moved_to_data(&w, Some(&new)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    // A just-created file can get a cached filesystem timestamp from
    // the preceding tick. Give ordinary in-session writes a clear start.
    // The clock cases below set exact file times around the boundary.
    fn running_watch(dir: &Path, title: &str) -> RexWatch {
        RexWatch { started: now().saturating_sub(1), ..watch(&dir.join("game"), Some(title)) }
    }

    #[test]
    fn a_managed_watch_follows_the_file_written_during_play() {
        let d = tmp("managed-moved");
        let w = running_watch(&d, "4D53082D");
        let remembered = unexpand(&data_user(&w), &w.install);
        let previous = unlock(&data_user(&w), "4d53082d", &old_unlocks());
        age(&previous, 3600);
        let data = crate::profile::data_dir(&w.install);
        let current = unlock(&data, "4D53082D", &old_unlocks());
        age(&current, 7200);
        let first = find_unlock_file(&w, Some(&remembered));
        assert_eq!(first.as_ref(), Some(&previous));

        let body = format!("{}[unlocked.3]\nfiletime = {}\n", old_unlocks(), ft(w.started));
        std::fs::write(&current, &body).unwrap();
        assert_eq!(moved_to_data(&w, first.as_deref()), Some(current.clone()));
        assert_eq!(moved_to_data(&w, Some(&current)), None);
        assert_eq!(file_after_close(&w, first, Some(&remembered)), Some(current));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_last_write_in_another_managed_folder_is_found_at_exit() {
        let d = tmp("managed-close");
        let w = running_watch(&d, "4D53082D");
        let data = crate::profile::data_dir(&w.install);
        let old = old_unlocks();
        let previous = unlock(&data, "4D53082D", &old);
        age(&previous, 3600);
        let body = format!("{old}[unlocked.3]\nfiletime = {}\n", ft(w.started));
        let current = unlock(&data_user(&w), "4d53082d", &body);
        assert_eq!(file_after_close(&w, Some(previous.clone()), None), Some(current.clone()));
        assert_eq!(new_after_close(&body, &current, Some(&previous), &parse_unlock_file(&old), w.started, 60), vec![(3, w.started)]);
        assert_eq!(std::fs::read_to_string(previous).unwrap(), old);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_managed_watch_keeps_its_file_when_several_profiles_change() {
        let d = tmp("managed-many");
        let w = running_watch(&d, "4D53082D");
        let old = unlock(&data_user(&w), "4D53082D", &old_unlocks());
        age(&old, 3600);
        let data = crate::profile::data_dir(&w.install);
        unlock(&data, "4D53082D", "[unlocked.4]\n");
        unlock(&data.join("other"), "4D53082D", "[unlocked.5]\n");
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_active_managed_profile_keeps_its_watch() {
        let d = tmp("managed-active");
        let w = running_watch(&d, "4D53082D");
        let active = unlock(&data_user(&w), "4D53082D", "[unlocked.1]\n");
        let data = crate::profile::data_dir(&w.install);
        unlock(&data, "4D53082D", "[unlocked.2]\n");
        assert_eq!(moved_to_data(&w, Some(&active)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_write_just_before_launch_does_not_hide_the_active_profile() {
        let d = tmp("managed-recent");
        let w = running_watch(&d, "4D53082D");
        let old = unlock(&data_user(&w), "4D53082D", &old_unlocks());
        let before = std::time::UNIX_EPOCH + std::time::Duration::from_secs(w.started - 2);
        std::fs::File::options().write(true).open(&old).unwrap().set_modified(before).unwrap();
        let data = crate::profile::data_dir(&w.install);
        let new = unlock(&data, "4D53082D", "[unlocked.3]\n");
        assert_eq!(moved_to_data(&w, Some(&old)), Some(new.clone()));
        assert_eq!(file_after_close(&w, Some(old), None), Some(new));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_future_timestamp_is_not_a_write_from_this_session() {
        let d = tmp("managed-future");
        let w = running_watch(&d, "4D53082D");
        let old = unlock(&data_user(&w), "4D53082D", &old_unlocks());
        age(&old, 3600);
        let data = crate::profile::data_dir(&w.install);
        let new = unlock(&data, "4D53082D", "[unlocked.3]\n");
        let future = std::time::SystemTime::now() + std::time::Duration::from_secs(3600);
        std::fs::File::options().write(true).open(&new).unwrap().set_modified(future).unwrap();
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_large_tree_is_left_alone_when_checking_a_managed_profile() {
        let d = tmp("managed-limit");
        let w = running_watch(&d, "4D53082D");
        let old = unlock(&data_user(&w), "4D53082D", &old_unlocks());
        age(&old, 3600);
        let data = crate::profile::data_dir(&w.install);
        unlock(&data, "4D53082D", "[unlocked.3]\n");
        for i in 0..200 {
            std::fs::create_dir(data.join(format!("slot-{i}"))).unwrap();
        }
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_managed_watch_skips_the_cache_and_other_titles() {
        let d = tmp("managed-other");
        let w = running_watch(&d, "4D53082D");
        let old = unlock(&data_user(&w), "4D53082D", &old_unlocks());
        age(&old, 3600);
        let data = crate::profile::data_dir(&w.install);
        unlock(&data.join("cache"), "4D53082D", "[unlocked.3]\n");
        unlock(&data, "4D5307E6", "[unlocked.4]\n");
        std::fs::create_dir(data.join("achievements").join("4D53082D.toml")).unwrap();
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_managed_watch_follows_a_single_write_two_folders_down() {
        let d = tmp("managed-deeper");
        let w = running_watch(&d, "4D53082D");
        let data = crate::profile::data_dir(&w.install);
        let old = unlock(&data, "4D53082D", &old_unlocks());
        age(&old, 3600);
        let current = unlock(&data_user(&w).join("slot"), "4d53082d", "[unlocked.3]\n");
        assert_eq!(moved_to_data(&w, Some(&old)), Some(current));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn stale_watch_loses_its_file_during_an_ambiguous_move() {
        let d = tmp("gone-ambiguous");
        let w = running_watch(&d, "545407EE");
        let data = crate::profile::data_dir(&w.install);
        let old = unlock(&data_user(&w), "545407EE", &old_unlocks());
        let remembered = unexpand(&data_user(&w), &w.install);
        std::fs::rename(&old, d.join("previous.txt")).unwrap();
        unlock(&data, "545407EE", "[unlocked.3]\n");
        unlock(&data.join("other"), "545407EE", "[unlocked.4]\n");
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        assert_eq!(file_after_close(&w, Some(old), Some(&remembered)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn stale_watch_loses_its_file_but_finds_one_live_write() {
        let d = tmp("gone-unique");
        let w = running_watch(&d, "545407EE");
        let data = crate::profile::data_dir(&w.install);
        let old = unlock(&data_user(&w), "545407EE", &old_unlocks());
        let remembered = unexpand(&data_user(&w), &w.install);
        std::fs::rename(&old, d.join("previous.txt")).unwrap();
        let new = unlock(&data, "545407ee", "[unlocked.3]\n");
        assert_eq!(moved_to_data(&w, Some(&old)), Some(new.clone()));
        assert_eq!(file_after_close(&w, Some(old), Some(&remembered)), Some(new));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn an_incomplete_scan_keeps_the_watch_until_the_next_poll() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("incomplete-scan");
        let w = running_watch(&d, "545407EE");
        let data = crate::profile::data_dir(&w.install);
        let old = unlock(&data_user(&w), "545407EE", &old_unlocks());
        age(&old, 3600);
        let visible = unlock(&data, "545407ee", "[unlocked.3]\n");
        let other = data.join("another");
        let hidden = unlock(&other.join("user"), "545407EE", "[unlocked.4]\n");
        for folder in [other.as_path(), hidden.parent().unwrap()] {
            let permissions = std::fs::metadata(folder).unwrap().permissions();
            std::fs::set_permissions(folder, std::fs::Permissions::from_mode(0o000)).unwrap();
            let denied = std::fs::read_dir(folder).is_err();
            let during = moved_to_data(&w, Some(&old));
            let after = file_after_close(&w, Some(old.clone()), None);
            std::fs::set_permissions(folder, permissions).unwrap();
            if denied {
                assert_eq!((during, after), (None, None));
            }
        }
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        age(&hidden, 3600);
        assert_eq!(moved_to_data(&w, Some(&old)), Some(visible));
        let _ = std::fs::remove_dir_all(&d);
    }

    // A whole-second cutoff can mistake an earlier write for a new profile.
    fn managed_clock_case(name: &str, old_ms: i32, other_ms: i32, third_ms: Option<i32>, follow: bool) {
        use std::time::{Duration, UNIX_EPOCH};
        let d = tmp(name);
        let w = RexWatch {
            started: now() - 10,
            started_nanos: 500_000_000,
            ..watch(&d.join("game"), Some("545407EE"))
        };
        let root = crate::profile::data_dir(&w.install);
        let write = |dir: &Path, ms: i32| {
            let p = unlock(dir, "545407EE", &old_unlocks());
            let time = UNIX_EPOCH + Duration::from_millis((w.started * 1000).checked_add_signed(ms.into()).unwrap());
            std::fs::File::options().write(true).open(&p).unwrap().set_modified(time).unwrap();
            p
        };
        let old = write(&data_user(&w), old_ms);
        let other = write(&root, other_ms);
        if let Some(ms) = third_ms {
            write(&root.join("third"), ms);
        }
        let remembered = unexpand(&data_user(&w), &w.install);
        let expected = follow.then_some(other);
        assert_eq!(moved_to_data(&w.copy(), Some(&old)), expected);
        assert_eq!(find_unlock_file(&w, Some(&remembered)), expected.clone().or_else(|| Some(old.clone())));
        let final_file = expected.or_else(|| changed_since(&old, w.started).then(|| old.clone()));
        assert_eq!(file_after_close(&w, Some(old), Some(&remembered)), final_file);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_prelaunch_write_in_the_same_second_does_not_keep_the_watch() {
        managed_clock_case("watch-stale-fraction", 125, 875, None, true);
    }

    #[test]
    fn a_prelaunch_write_in_the_same_second_is_not_a_replacement() {
        managed_clock_case("watch-early-fraction", -12000, 125, None, false);
    }

    #[test]
    fn a_prelaunch_third_profile_does_not_block_the_only_current_write() {
        managed_clock_case("watch-stale-third", -12000, 875, Some(125), true);
    }

    #[test]
    fn adjacent_millisecond_writes_stay_on_their_side_of_launch() {
        managed_clock_case("watch-immediately-before", -12000, 499, None, false);
        managed_clock_case("watch-immediately-on", -12000, 500, None, true);
        managed_clock_case("watch-immediately-after", 499, 501, None, true);
        managed_clock_case("watch-immediately-both", 500, 501, None, false);
    }

    #[test]
    fn a_timestamp_rounded_to_the_launch_second_is_ambiguous() {
        managed_clock_case("watch-coarse", -12000, 0, None, false);
        managed_clock_case("watch-coarse-old", 0, 875, None, false);
        managed_clock_case("watch-coarse-third", -12000, 875, Some(0), false);
    }

    #[test]
    fn both_current_writes_still_keep_the_previous_watch() {
        managed_clock_case("watch-active-fraction", 625, 875, None, false);
        managed_clock_case("watch-conflict-fraction", -12000, 875, Some(625), false);
        managed_clock_case("watch-close-fraction", 500, 875, None, false);
    }

    #[test]
    fn the_file_in_data_wins_over_the_remembered_folder_at_the_start() {
        let (d, w, remembered, old) = moved_game("moved-both");
        let new = unlock(&data_user(&w), "4D53082D", "[unlocked.3]\n");
        // Even when the old one was written last.
        age(&new, 2 * 86_400);
        assert_eq!(find_unlock_file(&w, Some(&remembered)), Some(new));
        assert!(old.exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_file_in_data_wins_over_the_catalogs_folder() {
        let (d, w, catalog_folder, _) = moved_game("moved-catalog");
        let new = unlock(&data_user(&w), "4D53082D", "[unlocked.3]\n");
        age(&new, 2 * 86_400);
        let w = RexWatch { catalog_folder: Some(catalog_folder), ..w };
        assert_eq!(find_unlock_file(&w, None), Some(new));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_made_in_data_as_the_game_closes_is_read_after() {
        let (d, w, remembered, old) = moved_game("moved-close");
        let new = unlock(&data_user(&w), "4D53082D", "[unlocked.3]\n");
        assert_eq!(file_after_close(&w, Some(old), Some(&remembered)), Some(new));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// What counts as new in the file that turned up in {data}: read while the game runs, and read
    /// after it closed. The old file's unlocks 1 and 2 are the ones known.
    fn new_in_data(body: &str, started: u64) -> [Vec<(u32, u64)>; 2] {
        let entries = parse_unlock_file(body);
        let during = new_entries(body, &already_there(&entries, started, 60));
        let known = parse_unlock_file(&old_unlocks());
        let after = new_after_close(body, Path::new("/data/new.toml"), Some(Path::new("/old.toml")), &known, started, 60);
        [during, after]
    }

    #[test]
    fn an_unlock_earned_again_in_data_counts_as_new() {
        let at = now();
        let new = new_in_data(&format!("[unlocked.1]\nfiletime = {}\n", ft(at)), at);
        assert_eq!(new, [vec![(1, at)], vec![(1, at)]]);
    }

    #[test]
    fn old_unlocks_copied_into_data_arent_new_again() {
        let at = now();
        let new = new_in_data(&format!("{}[unlocked.3]\nfiletime = {}\n", old_unlocks(), ft(at)), at);
        assert_eq!(new, [vec![(3, at)], vec![(3, at)]]);
    }

    #[test]
    fn unlocks_without_a_time_copied_into_data_arent_new() {
        let new = new_in_data("[unlocked.1]\n[unlocked.5]\n", now());
        assert_eq!(new, [vec![], vec![]]);
    }

    #[test]
    fn the_watched_file_read_after_closing_gives_only_what_wasnt_known() {
        let (f, known, at) = (Path::new("/a.toml"), parse_unlock_file(&old_unlocks()), now());
        let body = format!("{}[unlocked.3]\nfiletime = {}\n", old_unlocks(), ft(at));
        assert_eq!(new_after_close(&body, f, Some(f), &known, at, 60), vec![(3, at)]);
    }

    #[test]
    fn after_a_reset_the_old_file_elsewhere_isnt_the_games_anymore() {
        let (d, w, old_folder, _) = moved_game("moved-reset");
        let w = RexWatch { catalog_folder: Some(old_folder), ..w };
        let file = unlock(&data_user(&w), "4D53082D", "[unlocked.1]\n");
        let remembered = unexpand(&data_user(&w), &w.install);
        std::fs::rename(&file, set_aside_name(&file, 1)).unwrap();
        assert_eq!(find_unlock_file(&w, Some(&remembered)), None);
        // The game makes a new one with its next unlock.
        let new = unlock(&data_user(&w), "4D53082D", "[unlocked.1]\n");
        assert_eq!(find_unlock_file(&w, Some(&remembered)), Some(new));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_remembered_folder_outside_data_without_its_file_still_searches_everywhere() {
        let (d, w, catalog_folder, old) = moved_game("moved-gone");
        let w = RexWatch { catalog_folder: Some(catalog_folder), ..w };
        let gone = d.join("gone").to_string_lossy().to_string();
        assert_eq!(find_unlock_file(&w, Some(&gone)), Some(old));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn another_games_file_in_data_isnt_taken() {
        let (d, w, remembered, old) = moved_game("moved-other");
        unlock(&data_user(&w), "4D530906", "[unlocked.7]\n");
        assert_eq!(find_unlock_file(&w, Some(&remembered)), Some(old.clone()));
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn without_a_data_folder_the_remembered_file_stays() {
        let (d, w, remembered, old) = moved_game("moved-none");
        assert_eq!(find_unlock_file(&w, Some(&remembered)), Some(old.clone()));
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        age(&old, 0);
        assert_eq!(file_after_close(&w, Some(old.clone()), Some(&remembered)), Some(old));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_file_in_datas_cache_isnt_looked_for() {
        let (d, w, _, old) = moved_game("moved-cache");
        unlock(&crate::profile::data_dir(&w.install).join("cache"), "4D53082D", "[unlocked.3]\n");
        assert_eq!(moved_to_data(&w, Some(&old)), None);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn without_a_title_data_isnt_preferred() {
        let (d, w, remembered, old) = moved_game("moved-untitled");
        unlock(&data_user(&w), "4D53082D", "[unlocked.3]\n");
        let w = RexWatch { title: None, ..w };
        assert_eq!(find_unlock_file(&w, Some(&remembered)), Some(old));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_casual_unlock_earned_again_live_moves_up() {
        let u = |id: u32, casual: bool, earlier: bool, session: &str| Unlock { game: "g".into(), id, source: "native".into(), session: session.into(), casual, earlier, reason: if earlier { "earlier".into() } else if casual { "save_loaded".into() } else { String::new() }, ..Default::default() };
        let mut v = vec![];
        assert_eq!(keep_unlock(&mut v, u(1, true, false, "a")), Kept::New);
        // Casual again (or from the file at the start): nothing changes.
        assert_eq!(keep_unlock(&mut v, u(1, true, false, "b")), Kept::Had);
        assert_eq!(keep_unlock(&mut v, u(1, true, true, "b")), Kept::Had);
        v[0].synced = true;
        v[0].ranked = Some(false);
        // Earned live: it takes the old one's place and goes to the website again.
        assert_eq!(keep_unlock(&mut v, u(1, false, false, "c")), Kept::Upgraded);
        assert_eq!(v.len(), 1);
        assert!(!v[0].synced && v[0].ranked.is_none() && v[0].session == "c" && v[0].reason.is_empty());
        // Ranked now: a later one changes nothing.
        assert_eq!(keep_unlock(&mut v, u(1, false, false, "d")), Kept::Had);
        assert_eq!(v[0].session, "c");
        // Live here but the website said Casual (no session it could see): earning it again still counts.
        let mut w = vec![Unlock { ranked: Some(false), synced: true, ..u(2, false, false, "a") }];
        assert_eq!(keep_unlock(&mut w, u(2, false, false, "b")), Kept::Upgraded);
        // The website said Ranked though this PC thought Casual: kept as it is.
        let mut r = vec![Unlock { ranked: Some(true), synced: true, ..u(3, true, false, "a") }];
        assert_eq!(keep_unlock(&mut r, u(3, false, false, "b")), Kept::Had);
        // A draft test's unlock doesn't touch the real one.
        let mut d = vec![u(4, true, false, "a")];
        assert_eq!(keep_unlock(&mut d, Unlock { test: true, ..u(4, false, false, "b") }), Kept::New);
        assert_eq!(d.len(), 2);
    }

    #[test]
    fn a_reset_finds_the_games_own_unlock_file() {
        let base = std::env::temp_dir().join(format!("rl-ach-reset-{}", std::process::id()));
        let ach = base.join("User").join("achievements");
        std::fs::create_dir_all(&ach).unwrap();
        std::fs::write(ach.join("4D5307DB.toml"), "").unwrap();
        let found = base.join("User").to_string_lossy().to_string();
        assert_eq!(known_unlock_file(&found, &base, Some("4d5307db")), Some(ach.join("4D5307DB.toml")));
        assert_eq!(known_unlock_file(&found, &base, None), Some(ach.join("4D5307DB.toml")));
        // Another game's file next to it: only the title id says which is this one's.
        std::fs::write(ach.join("584109FF.toml"), "").unwrap();
        assert_eq!(known_unlock_file(&found, &base, None), None);
        assert_eq!(known_unlock_file(&found, &base, Some("584109FF")), Some(ach.join("584109FF.toml")));
        assert_eq!(known_unlock_file(&found, &base, Some("AAAAAAAA")), None);
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn a_reset_sets_the_file_aside_under_a_name_the_watch_skips() {
        let to = set_aside_name(Path::new("/x/achievements/4D5307DB.toml"), 1796168868);
        assert_eq!(to, PathBuf::from("/x/achievements/4D5307DB.toml.before-reset-1796168868"));
        assert!(!title_file(&to));
    }

    #[test]
    fn the_upgrade_drops_native_earlier_unlocks_and_remembered_folders() {
        let u = |source: &str, earlier: bool, id: u32| Unlock { game: "g".into(), id, source: source.into(), earlier, casual: earlier, reason: if earlier { "earlier".into() } else { String::new() }, ..Default::default() };
        let mut st = Store { unlocks: vec![u("native", true, 1), u("native", false, 2), u("memory", true, 3)], ..Default::default() };
        st.found.insert("g".into(), "%APPDATA%\\x".into());
        assert!(fix_store(&mut st));
        let ids: Vec<u32> = st.unlocks.iter().map(|u| u.id).collect();
        assert_eq!(ids, vec![2, 3]);
        assert!(st.found.is_empty());
        // Once only.
        st.found.insert("g".into(), "%APPDATA%\\y".into());
        assert!(!fix_store(&mut st));
        assert_eq!(st.found.len(), 1);
    }

    #[test]
    fn the_upgrade_drops_numbers_no_achievement_can_have() {
        let u = |source: &str, id: u32| Unlock { game: "g".into(), id, source: source.into(), ..Default::default() };
        // A store the first fix already ran on: what it found then stays.
        let mut st = Store { unlocks: vec![u("native", 1), u("native", 65536), u("native", 65535), u("memory", 70000)], fixes: 1, ..Default::default() };
        st.found.insert("g".into(), "%APPDATA%\\x".into());
        assert!(fix_store(&mut st));
        let ids: Vec<u32> = st.unlocks.iter().map(|u| u.id).collect();
        assert_eq!(ids, vec![1, 65535, 70000]);
        assert_eq!(st.found.len(), 1);
        assert!(!fix_store(&mut st));
    }


    #[test]
    fn rexglue_unlock_files_are_read() {
        let t = "[unlocked.3]\nfiletime = 133756128000000000\n\n[unlocked.12]\nfiletime = 133756200000000000\n[other]\nfiletime = 5\n";
        let m = parse_unlock_file(t);
        assert_eq!(m.len(), 2);
        assert_eq!(m[&3], filetime_unix(133756128000000000));
        assert_eq!(filetime_unix(116444736000000000), 0);
        assert!(m[&12] > m[&3]);
        assert!(title_file(Path::new("x/achievements/4D5307E6.toml")) && !title_file(Path::new("x/achievements/settings.toml")));
    }

    #[test]
    fn a_number_no_achievement_can_have_is_left_out_of_the_unlock_file() {
        // Hard Corps: Uprising: its real achievement 1, and 65536 next to it.
        let t = "[unlocked.1]\nfiletime = 133756128000000000\n\n[unlocked.65536]\nfiletime = 133756128000000000\n\n[unlocked.0x10001]\n[unlocked.65535]\nfiletime = 133756200000000000\n";
        let m = parse_unlock_file(t);
        assert_eq!(m.keys().copied().collect::<Vec<u32>>(), vec![1, 65535]);
        assert_eq!(m[&65535], filetime_unix(133756200000000000));
        assert!(new_entries(t, &BTreeMap::new()).iter().all(|(id, _)| *id <= NATIVE_ID_MAX));
    }

    #[test]
    fn lists_pause_on_versions_they_werent_checked_on() {
        assert!(version_ok("", "v9"));
        assert!(version_ok(">=1.4.0", "v1.4.2") && !version_ok(">=1.4.0", "1.3.9"));
        assert!(version_ok("1.4.x", "v1.4.7") && !version_ok("1.4.x", "1.5.0"));
        assert!(version_ok("1.4.0, 1.4.2", "1.4.2") && !version_ok("1.4.0, 1.4.2", "1.4.1"));
        assert!(version_ok(">=1.2 <2.0", "1.9") && !version_ok(">=1.2 <2.0", "2.0.0"));
        assert!(version_ok("1.0.0 || 2.x", "2.3"));
    }

    #[test]
    fn a_list_checked_on_a_beta_counts_for_its_hotfix_and_release_candidate() {
        assert!(version_ok(">=0.95.0-beta.3", "0.95.0-beta.3.1"));
        assert!(version_ok(">=0.95.0-beta.3", "0.95.0-rc.1"));
        assert!(!version_ok(">=0.95.0-rc.1", "0.95.0-beta.3"));
    }

    #[test]
    fn mastered_counts_a_native_lists_total() {
        let have: std::collections::HashSet<u32> = [1, 2, 3].into_iter().collect();
        assert!(all_unlocked(Some(&json!({"source": "native", "total": 3})), &have));
        assert!(!all_unlocked(Some(&json!({"source": "native", "total": 4})), &have));
        assert!(all_unlocked(Some(&json!({"achievements": [{"id": 1}, {"id": 3}]})), &have));
        assert!(!all_unlocked(Some(&json!({"achievements": [{"id": 1}, {"id": 9}]})), &have));
        assert!(!all_unlocked(None, &have));
        // Bonus achievements don't count for Mastered.
        assert!(all_unlocked(Some(&json!({"achievements": [{"id": 1}, {"id": 2}, {"id": 9, "bonus": true}]})), &have));
        assert!(!all_unlocked(Some(&json!({"achievements": [{"id": 9, "bonus": true}]})), &have));
    }

    fn x360_list(ids: &[u32]) -> Value {
        let list: Vec<Value> = ids.iter().map(|id| json!({"id": id, "title": format!("Achievement {id}")})).collect();
        json!({"console": "x360", "achievements": list})
    }

    /// What a game with two achievements of its own sends.
    fn own_names() -> [Value; 2] {
        [json!({"id": 1, "title": "First Blood", "gamerscore": 10}), json!({"id": 2, "title": "The End", "gamerscore": 100})]
    }

    fn mastered_with(list: Value, names: &[Value], have: &[u32]) -> bool {
        all_unlocked(with_names("hopper", Some(list), names).as_ref(), &have.iter().copied().collect())
    }

    #[test]
    fn the_games_own_achievements_stand_beside_the_developers() {
        let l = with_names("hopper", Some(x360_list(&[100_001])), &own_names()).unwrap();
        let ids: Vec<u64> = entries(&l).iter().filter_map(|a| num(a, "id")).collect();
        assert_eq!(ids, [1, 2, 100_001]);
    }

    #[test]
    fn the_developers_own_alone_dont_make_mastered() {
        assert!(!mastered_with(x360_list(&[100_001]), &own_names(), &[100_001]));
    }

    #[test]
    fn the_developers_own_and_the_games_make_mastered() {
        assert!(mastered_with(x360_list(&[100_001]), &own_names(), &[1, 2, 100_001]));
    }

    #[test]
    fn before_the_game_sent_its_names_the_developers_own_dont_make_mastered() {
        assert!(!mastered_with(x360_list(&[100_001]), &[], &[100_001]));
    }

    #[test]
    fn a_list_with_some_of_the_games_own_gets_no_more_of_them() {
        assert!(mastered_with(x360_list(&[1]), &own_names(), &[1]));
        assert!(mastered_with(x360_list(&[1, 100_001]), &own_names(), &[1, 100_001]));
    }

    #[test]
    fn a_high_number_naming_a_native_one_is_the_games_own() {
        let mut list = x360_list(&[100_001]);
        list["achievements"][0]["native"] = json!(1);
        assert!(mastered_with(list, &own_names(), &[100_001]));
    }

    #[test]
    fn the_mastered_popup_adds_the_games_own_points_to_the_developers() {
        let mut list = x360_list(&[100_001, 100_002]);
        list["achievements"][0]["points"] = json!(25);
        list["achievements"][1]["points"] = json!(50);
        list["achievements"][1]["bonus"] = json!(true);
        let all = with_names("hopper", Some(list), &own_names());
        assert_eq!(mastered_card("Hopper", all.as_ref())["points"], 5 + 50 + 25);
    }

    #[test]
    fn the_mastered_popup_leaves_bonus_points_out() {
        let list = json!({"achievements": [{"id": 1, "points": 10}, {"id": 2, "points": 25}, {"id": 9, "points": 50, "bonus": true}]});
        assert_eq!(mastered_card("Hopper", Some(&list)), json!({"title": "Hopper", "mastered": true, "points": 35}));
    }

    #[test]
    fn gamerscore_comes_onto_the_points_scale() {
        assert_eq!(points_of(&json!({"points": 25})), 25);
        assert_eq!(points_of(&json!({"gamerscore": 10})), 5);
        assert_eq!(points_of(&json!({"gamerscore": 20})), 10);
        assert_eq!(points_of(&json!({"gamerscore": 50})), 25);
        assert_eq!(points_of(&json!({"gamerscore": 100})), 50);
    }

    fn events_list(events: &[&str]) -> Value {
        let list: Vec<Value> = events.iter().enumerate().map(|(i, e)| json!({"id": i + 1, "title": e, "event": e})).collect();
        json!({"achievements": list})
    }

    #[test]
    fn an_achievement_new_since_the_last_session_counts_in_the_first_game_after() {
        let (saved, fresh) = (events_list(&["beat_boss"]), events_list(&["beat_boss", "no_hit_run"]));
        assert_eq!(id_for_event(Some(&saved), "no_hit_run"), None);
        let list = session_list(None, fresh);
        assert_eq!(id_for_event(Some(&list), "no_hit_run"), Some(2));
    }

    #[test]
    fn a_dev_folders_list_stays_when_the_fresh_one_arrives() {
        let (dev, fresh) = (events_list(&["mine"]), events_list(&["theirs"]));
        assert_eq!(session_list(Some(dev.clone()), fresh), dev);
    }

    #[test]
    fn a_draft_under_test_replaces_a_dev_folders_list() {
        let mut draft = events_list(&["theirs"]);
        draft["draft"] = json!(true);
        assert_eq!(session_list(Some(events_list(&["mine"])), draft.clone()), draft);
    }

    #[tokio::test]
    async fn an_event_sent_before_the_fresh_list_waits_for_it() {
        let (tx, rx) = tokio::sync::watch::channel(None);
        let waiting = tokio::spawn(when_fresh(rx));
        tokio::task::yield_now().await;
        assert!(!waiting.is_finished());
        tx.send(Some(events_list(&["no_hit_run"]))).unwrap();
        assert_eq!(id_for_event(waiting.await.unwrap().as_ref(), "no_hit_run"), Some(1));
    }

    #[tokio::test]
    async fn an_event_sent_after_the_fresh_list_finds_it_there() {
        let (tx, rx) = tokio::sync::watch::channel(None);
        tx.send(Some(events_list(&["no_hit_run"]))).unwrap();
        drop(tx);
        assert_eq!(id_for_event(when_fresh(rx).await.as_ref(), "no_hit_run"), Some(1));
    }

    #[tokio::test]
    async fn offline_an_event_stops_waiting() {
        let (tx, rx) = tokio::sync::watch::channel::<Option<Value>>(None);
        drop(tx);
        assert_eq!(when_fresh(rx).await, None);
    }

    #[test]
    fn a_draft_list_is_marked() {
        assert!(is_draft(Some(&json!({"draft": true, "achievements": []}))));
        assert!(!is_draft(Some(&json!({"achievements": []}))));
        assert!(!is_draft(Some(&json!({"draft": false}))));
        assert!(!is_draft(None));
        // Old stores have no "test" on their unlocks: they're real ones.
        let u: Unlock = serde_json::from_value(json!({"game": "g", "id": 1, "source": "memory", "at": 1, "session": "s", "casual": false})).unwrap();
        assert!(!u.test);
        assert!(serde_json::to_value(&u).unwrap().get("test").is_none());
    }

    #[test]
    fn rules_are_tested_against_memory() {
        let mem: Vec<u8> = (0..64u32).map(|i| i as u8).collect();
        let read = |a: u32, n: u32| -> Option<Vec<u8>> { (a + n <= 64).then(|| mem[a as usize..(a + n) as usize].to_vec()) };
        let t = |s: &str| rule::eval(&rule::parse(s).unwrap(), &read).ok().unwrap()["true"].as_bool().unwrap();
        assert!(t("0xH0019=25"));
        assert!(!t("0xH0019=2"));
        assert!(t("0x0002=h0302"));
        assert!(t("0xX0004=h07060504"));
        assert!(t("0xI0002=h0203"));
        assert!(t("0xH0010=16_0xH0011>16"));
        assert!(!t("0xH0010=16_0xH0011<16"));
        // Alternatives: the core and one of them.
        assert!(t("0xH0001=1S0xH0002=9S0xH0003=3"));
        assert!(!t("0xH0001=1S0xH0002=9S0xH0003=9"));
        // AddSource: 5 + 6 = 11.
        assert!(t("A:0xH0005_0xH0006=11"));
        // A pause that's true stops it.
        assert!(!t("0xH0001=1_P:0xH0002=2"));
        // Bits: 0x05 is 0101.
        assert!(t("0xM0005=1_0xN0005=0_0xO0005=1"));
        assert!(t("0xL0013=3_0xU0013=1"));
        assert!(rule::parse("0xZ12=1").is_err());
        assert!(rule::parse("").is_err());
    }

    #[test]
    fn pointers_are_followed() {
        let mut mem = vec![0u8; 64];
        mem[0] = 0x20;
        mem[0x24] = 7;
        let read = |a: u32, n: u32| -> Option<Vec<u8>> { (a + n <= 64).then(|| mem[a as usize..(a + n) as usize].to_vec()) };
        let r = rule::parse("I:0xH0000_0xH0004=7").unwrap();
        assert_eq!(rule::eval(&r, &read).ok().unwrap()["true"], json!(true));
    }

    #[cfg(all(unix, not(target_os = "android")))]
    #[test]
    fn the_channel_takes_a_game_and_reads_its_lines() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        rt.block_on(async {
            let sid = new_session_id();
            assert_eq!(sid.len(), 16);
            let (name, listener, key) = open_channel(&sid).unwrap();
            assert!(name.len() < 100);
            // A PC channel is a socket only this user can reach: no key to send first.
            assert!(key.is_none());
            let client = tokio::spawn({
                let name = name.clone();
                async move {
                    use tokio::io::AsyncWriteExt;
                    let mut c = tokio::net::UnixStream::connect(&name).await.unwrap();
                    let long = format!("{{\"t\":\"x\",\"pad\":\"{}\"}}\n", "a".repeat(MAX_LINE + 10));
                    c.write_all(b"{\"t\":\"hello\",\"sdk\":1}\n").await.unwrap();
                    c.write_all(long.as_bytes()).await.unwrap();
                    c.write_all(b"{\"t\":\"unlock\",\"id\":3,\"frame\":9}\n").await.unwrap();
                }
            });
            let (conn, _) = listener.accept().await.unwrap();
            let mut r = tokio::io::BufReader::new(conn);
            let mut b = Vec::new();
            read_line(&mut r, &mut b).await.unwrap();
            assert_eq!(serde_json::from_slice::<Value>(&b).unwrap()["t"], "hello");
            b.clear();
            read_line(&mut r, &mut b).await.unwrap();
            assert!(b.is_empty(), "a line that's too long is dropped");
            b.clear();
            read_line(&mut r, &mut b).await.unwrap();
            assert_eq!(serde_json::from_slice::<Value>(&b).unwrap()["id"], 3);
            client.await.unwrap();
            let _ = std::fs::remove_file(&name);
        });
    }

    #[test]
    fn folders_are_written_without_the_players_name() {
        let install = Path::new("/games/x");
        assert_eq!(unexpand(Path::new("/games/x/user"), install), format!("{{game}}{}user", std::path::MAIN_SEPARATOR));
        assert_eq!(expand("{game}/user", install), PathBuf::from("/games/x/user"));
    }

    #[test]
    fn an_unlock_is_rare_only_when_few_players_have_it() {
        let mine = json!({"rarity": {"7": {"n": 3, "rate": 0.004}, "8": {"n": 40, "rate": 0.14}, "9": {"n": 0, "rate": 0}, "10": {"n": 5, "rate": 12.5}}});
        assert_eq!(rate_of(Some(&mine), 7), Some(0.004));
        assert_eq!(rate_of(Some(&mine), 8), Some(0.14));
        // Nobody has it yet, or the website never said: no rate at all.
        assert_eq!(rate_of(Some(&mine), 9), None);
        assert_eq!(rate_of(Some(&mine), 99), None);
        assert_eq!(rate_of(None, 7), None);
        // An older answer's percentage is read as a share.
        assert_eq!(rate_of(Some(&mine), 10), Some(0.125));

        let rare = unlock_card("Untouchable", 50, "Dante's Inferno", false, Some(0.004));
        assert_eq!(rare, json!({"title": "Untouchable", "points": 50, "game": "Dante's Inferno", "casual": false, "rate": 0.004, "rare": true}));
        assert_eq!(unlock_card("Holy Warrior", 25, "g", false, Some(0.14))["rare"], false);
        assert_eq!(unlock_card("Holy Warrior", 25, "g", false, Some(RARE_UNDER))["rare"], false);
        // Casual unlocks add no Ranked points: never rare.
        assert_eq!(unlock_card("Untouchable", 50, "g", true, Some(0.004))["rare"], false);
        // No rate known: the card says nothing about how many players have it.
        assert_eq!(unlock_card("A", 5, "g", false, None), json!({"title": "A", "points": 5, "game": "g", "casual": false}));
    }

    #[test]
    fn a_batch_of_unlocks_brings_one_profile_popup_at_most() {
        let site = "https://recomplauncher.com";
        let level = json!({"level": 40, "points": 9170, "into": 170, "need": 1000, "pct": 17, "max": false});
        let badge = json!({"id": 3, "kind": "badge", "name": "Level 40"});
        let card = json!({"id": 9, "kind": "card", "name": "Night Drive", "art": "/media/profile/card-9.webp", "art_small": "/media/profile/card-9-s.webp"});

        // A new level: one popup, with what it unlocked. What they can wear comes first, and its
        // pictures have their whole address.
        let up = profile_cards(&json!({"level": level, "up": {"from": 39, "to": 40}, "first": false, "rewards": [badge, card]}), site);
        assert_eq!(up.len(), 1);
        assert_eq!(up[0]["level_up"], json!({"from": 39, "to": 40}));
        assert_eq!(up[0]["level"], level);
        assert_eq!(up[0]["rewards"][0]["name"], "Night Drive");
        assert_eq!(up[0]["rewards"][0]["art_small"], "https://recomplauncher.com/media/profile/card-9-s.webp");
        assert_eq!(up[0]["rewards"][1]["name"], "Level 40");

        // Rewards with no new level: one popup for them.
        let got = profile_cards(&json!({"level": level, "up": null, "first": false, "rewards": [badge]}), site);
        assert_eq!(got, vec![json!({"rewards": [badge]})]);

        // Someone who was playing before profiles opened: one look at their level, whatever came with it.
        let first = profile_cards(&json!({"level": level, "up": null, "first": true, "rewards": [badge, card]}), site);
        assert_eq!(first, vec![json!({"welcome": true, "level": level})]);

        // Nothing new, profiles switched off (no level), or an answer that isn't a profile: no popup.
        assert!(profile_cards(&json!({"level": level, "up": null, "first": false, "rewards": []}), site).is_empty());
        assert!(profile_cards(&json!({"rewards": [badge]}), site).is_empty());
        assert!(profile_cards(&Value::Null, site).is_empty());
        // A picture that already has an address, or isn't one of the website's paths, is left alone.
        assert_eq!(reward_of(&json!({"art": "https://x.example/a.webp", "art_small": ""}), site), json!({"art": "https://x.example/a.webp", "art_small": ""}));
    }

    #[test]
    fn achievement_icons() {
        let base = crate::net::base();
        assert_eq!(icon_of(&json!({"icon": "trophy"})).as_deref(), Some("trophy"));
        assert_eq!(icon_of(&json!({"icon": "skull:blue"})).as_deref(), Some("skull:blue"));
        assert_eq!(icon_of(&json!({"icon": "/media/ach/sm64/0123456789abcdef.svg"})), Some(format!("{base}/media/ach/sm64/0123456789abcdef.svg")));
        assert_eq!(icon_of(&json!({"icon": "https://tracker.example/p.png"})), None);
        assert_eq!(icon_of(&json!({"icon": "/media/ach/../../etc/passwd"})), None);
        for odd in ["/media/ach/../x.svg", "/media/ach/g/../aaaaaaaaaaaaaaaa.svg", "/media/ach/-g/aaaaaaaaaaaaaaaa.svg", "/media/ach/g/notahexname.png", "/media/ach/g/aaaaaaaaaaaaaaaa.gif", "/media/ach/g/aaaaaaaaaaaaaaaa.svg.png"] {
            assert_eq!(icon_of(&json!({"icon": odd})), None, "{odd}");
        }
        assert_eq!(icon_of(&json!({"icon": "<img onerror=x>"})), None);
        assert_eq!(icon_of(&json!({"title": "none"})), None);
        let list = json!({"achievements": [{"icon": "star"}, {"icon": "/media/ach/g/aaaaaaaaaaaaaaaa.png"}, {"icon": "/media/ach/g/aaaaaaaaaaaaaaaa.png"}]});
        assert_eq!(icon_urls(&list), vec![format!("{base}/media/ach/g/aaaaaaaaaaaaaaaa.png")]);
    }
}
