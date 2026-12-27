//! The list of recomps and each one's GitHub releases, read from recomplauncher.com.
//!
//! Both are kept on disk, so the launcher opens with the last copy when it's offline and the
//! Library always works. Releases come through recomplauncher.com/api/gh.php, which asks GitHub
//! once for everyone and keeps working past GitHub's rate limit.

use crate::assets::Asset;
use crate::Error;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// The server everything is read from (see net.rs, where its address lives).
pub fn base() -> String {
    crate::net::base()
}

/// How long the list is used before asking again: an hour, so a recomp the store just added shows
/// soon after.
pub const LIST_FRESH: u64 = 3600;
/// How long each recomp's release info is used before asking again.
pub const RELEASES_FRESH: u64 = 6 * 3600;
/// How long what players say about each recomp is used before asking again.
pub const COUNTS_FRESH: u64 = 3600;

/// The list has been asked for once since the launcher opened: after that it comes from disk,
/// whatever its age, until the player presses Refresh, a push or the half-hourly look asks again.
static LIST_ASKED: AtomicBool = AtomicBool::new(false);

/// One download of the list at a time. On a slow connection it takes a minute or more, and
/// whatever else wants it meanwhile (Refresh, a push, the half-hourly look, the site coming back)
/// waits for that one, then finds the copy it saved: one that's fresh enough is used as it is, and
/// asking again is a few bytes when nothing changed. Two downloads side by side would each take
/// twice as long.
static LIST_TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Release {
    pub tag_name: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub html_url: Option<String>,
    #[serde(default)]
    pub assets: Vec<Asset>,
    /// A GitLab project's number (gl.php gives it): its uploaded files live under
    /// gitlab.com/-/project/<number>/uploads/.
    #[serde(default)]
    pub project_id: Option<u64>,
}

#[derive(Debug, Serialize)]
pub struct Fetched {
    pub data: Value,
    /// True when this is the copy on disk because the site couldn't be reached.
    pub offline: bool,
    /// Seconds since the copy on disk was saved (0 when fresh).
    pub age: u64,
    /// Best-effort GitHub repository status, separate from the release array.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archived: Option<bool>,
}

fn age_of(p: &Path) -> Option<u64> {
    let m = std::fs::metadata(p).ok()?.modified().ok()?;
    Some(SystemTime::now().duration_since(m).unwrap_or_default().as_secs())
}

pub(crate) fn save(p: &Path, v: &Value) {
    if let Some(d) = p.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    let tmp = p.with_extension("tmp");
    if std::fs::write(&tmp, serde_json::to_vec(v).unwrap_or_default()).is_ok() {
        let _ = std::fs::rename(&tmp, p);
    }
}

pub(crate) fn load(p: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(p).ok()?).ok()
}

/// What the site said last time about a file kept on disk (its ETag and Last-Modified), so the
/// next ask can be "only if it changed" and an unchanged file comes back as a tiny 304.
fn tag_file(file: &Path) -> PathBuf {
    let mut n = file.as_os_str().to_owned();
    n.push(".tag");
    PathBuf::from(n)
}

fn load_tag(file: &Path) -> (Option<String>, Option<String>) {
    let v: Value = std::fs::read(tag_file(file)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let s = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() < 300).map(String::from);
    (s("etag"), s("modified"))
}

/// The copy on disk is current again (the site said it hasn't changed): its age starts over.
fn touch(file: &Path) {
    if let Ok(f) = std::fs::OpenOptions::new().append(true).open(file) {
        let _ = f.set_modified(SystemTime::now());
    }
}

/// Asks the site for a JSON file. With `file` (the copy on disk), only if it changed: None means
/// it didn't (304), and the copy on disk is still right.
/// `token`: the player's sign-in, for a list only some accounts may see.
/// `wait`: how long the answer has to begin, and how long it may then go without a byte. While it
/// keeps coming it's read to the end (up to net::MOST): a timeout for the whole request cut the
/// list off on slow connections, so it never came and the launcher went Offline.
async fn get_json(http: &reqwest::Client, url: &str, wait: Duration, player: bool, file: Option<&Path>, token: Option<&str>) -> Result<Option<(Value, reqwest::header::HeaderMap)>, Error> {
    let mut rb = http.get(url).timeout(crate::net::MOST);
    if let Some(t) = token {
        rb = rb.bearer_auth(t).header("X-RL-Token", t);
    }
    if let Some(f) = file.filter(|f| f.is_file()) {
        let (etag, modified) = load_tag(f);
        if let Some(e) = etag {
            rb = rb.header(reqwest::header::IF_NONE_MATCH, e);
        }
        if let Some(m) = modified {
            rb = rb.header(reqwest::header::IF_MODIFIED_SINCE, m);
        }
    }
    let normal: &[u16] = if url.contains(ANDROID_LIST) { &[403] } else { &[] };
    let r = crate::net::send_starting_within(rb, url, player, normal, wait).await?;
    if r.status() == reqwest::StatusCode::NOT_MODIFIED && file.map(|f| f.is_file()).unwrap_or(false) {
        return Ok(None);
    }
    // The Android list while Android is hidden on the website: only testers get it.
    if r.status() == reqwest::StatusCode::FORBIDDEN && url.contains(ANDROID_LIST) {
        return Err(Error::Msg(if token.is_some() { NOT_TESTER } else { SIGN_IN_TESTER }.into()));
    }
    if !r.status().is_success() {
        return Err(Error::Net(format!("{} answered {}", host_of(url), r.status().as_u16())));
    }
    let headers = r.headers().clone();
    let body = match crate::net::body(r, wait).await {
        Ok(b) => b,
        Err(cut) => {
            crate::net::bad_answer(url, &cut.why());
            return Err(cut.error(url));
        }
    };
    match serde_json::from_slice::<Value>(&body) {
        Ok(v) => Ok(Some((v, headers))),
        Err(_) => {
            crate::net::bad_answer(url, crate::net::NOT_ASKED);
            Err(Error::Net(format!("{} sent something unexpected.", host_of(url))))
        }
    }
}

/// Who a request went to, for what the player reads: the site, or a Forgejo project's own server.
fn host_of(url: &str) -> String {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(str::to_string)).unwrap_or_else(|| "recomplauncher.com".into())
}

fn save_tag_from(file: &Path, h: &reqwest::header::HeaderMap) {
    let g = |k: reqwest::header::HeaderName| h.get(k).and_then(|v| v.to_str().ok()).map(String::from);
    let (etag, modified) = (g(reqwest::header::ETAG), g(reqwest::header::LAST_MODIFIED));
    if etag.is_none() && modified.is_none() {
        let _ = std::fs::remove_file(tag_file(file));
    } else {
        let _ = std::fs::write(tag_file(file), serde_json::to_vec(&serde_json::json!({ "etag": etag, "modified": modified })).unwrap_or_default());
    }
}

/// The copy on disk, if there's one that looks right, with how old it is.
fn on_disk(file: &Path, check: fn(&Value) -> bool) -> Option<Fetched> {
    let v = load(file).filter(check)?;
    Some(Fetched { archived: None, data: v, offline: crate::net::offline(), age: age_of(file).unwrap_or(0) })
}

/// The copy on disk when it's younger than `fresh` seconds; otherwise the site is asked, and the
/// copy on disk (any age) is used when it can't be reached. A site that's resting isn't asked.
async fn cached(http: &reqwest::Client, url: &str, file: PathBuf, fresh: u64, wait: Duration, player: bool, check: fn(&Value) -> bool) -> Result<Fetched, Error> {
    cached_as(http, url, file, fresh, wait, player, check, None).await
}

/// `cached`, signed in as the player (`token`).
#[allow(clippy::too_many_arguments)]
async fn cached_as(http: &reqwest::Client, url: &str, file: PathBuf, fresh: u64, wait: Duration, player: bool, check: fn(&Value) -> bool, token: Option<&str>) -> Result<Fetched, Error> {
    let have = on_disk(&file, check);
    if let Some(h) = &have {
        if h.age < fresh || crate::net::resting(url, player) {
            return Ok(Fetched { archived: h.archived, data: h.data.clone(), offline: h.age >= fresh, age: h.age });
        }
    }
    match get_json(http, url, wait, player, have.as_ref().map(|_| file.as_path()), token).await {
        // Unchanged since the copy on disk: a 304 of a few bytes instead of the whole file.
        Ok(None) => {
            touch(&file);
            match have {
                Some(h) => Ok(Fetched { offline: false, age: 0, ..h }),
                None => Err(Error::Net(format!("{} sent something unexpected", host_of(url)))),
            }
        }
        Ok(Some((v, headers))) if check(&v) => {
            let v = if url.contains(ANDROID_LIST) { android_view(v) } else { v };
            let v = if is_forgejo_releases(url) { keep_stable(http, url, v, wait, player).await } else { v };
            save(&file, &v);
            save_tag_from(&file, &headers);
            Ok(Fetched { archived: None, data: v, offline: false, age: 0 })
        }
        Ok(Some(_)) => {
            crate::net::bad_answer(url, crate::net::NOT_ASKED);
            have.map(|h| Fetched { offline: true, ..h }).ok_or_else(|| Error::Net(format!("{} sent something unexpected", host_of(url))))
        }
        Err(e) => match have {
            Some(h) => Ok(Fetched { offline: true, ..h }),
            None => Err(e),
        },
    }
}

// The list on disk keeps the same name on Android: a launcher only ever reads one of the two.
fn list_file(dir: &Path) -> PathBuf {
    dir.join("cache/pc-catalog.json")
}

/// The website's Android list: the same shape as `pc-catalog.json`, with each game's Android
/// download (`assets.android`, `android_tag` and the rest; see the site's docs/backend/18-android.md).
const ANDROID_LIST: &str = "/api/pc.php?a=android";
const SIGN_IN_TESTER: &str = "Android games are only open to testers for now. Sign in with your tester account.";
const NOT_TESTER: &str = "Android games are only open to testers for now, and this account isn't one.";

/// Where the list comes from: Android reads its own.
fn list_url() -> String {
    if cfg!(target_os = "android") {
        format!("{}{ANDROID_LIST}", base())
    } else {
        format!("{}/pc-catalog.json", base())
    }
}

/// The Android list as the launcher reads it: each game's release, version and size are its Android
/// app's (`android_tag`, `android_version`, `android_size`), which can differ from its PC release.
/// Installed games are then up to date or not by the same rules as on PC.
fn android_view(mut v: Value) -> Value {
    for key in ["apps", "apps_min"] {
        let Some(list) = v.get_mut(key).and_then(Value::as_array_mut) else { continue };
        for e in list.iter_mut().filter_map(Value::as_object_mut) {
            for (from, to) in [("android_tag", "tag"), ("android_version", "version"), ("android_size", "size")] {
                if let Some(x) = e.get(from).and_then(Value::as_str).filter(|x| !x.is_empty()).map(String::from) {
                    e.insert(to.into(), Value::String(x));
                }
            }
            let text = |k: &str| e.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
            if let Some(x) = release_version(&text("android_tag"), &text("android_version")) {
                e.insert("version".into(), Value::String(x));
            }
        }
    }
    v
}

/// `android_version` is the version name inside the APK, which a developer can forget to bump: one
/// game's v1.6 release held an APK still named "0.1.0-spike", so its Big Picture page (the installed
/// release) and its phone page (the APK's name) told two different versions. When the name isn't part
/// of the release's tag, the release's tag is the version (its number, as the list gives versions).
fn release_version(tag: &str, ver: &str) -> Option<String> {
    let key = |s: &str| s.trim().trim_start_matches(['v', 'V']).to_lowercase();
    let (t, v) = (key(tag), key(ver));
    if v.is_empty() || !t.chars().any(|c| c.is_ascii_digit()) || t.contains(&v) {
        return None;
    }
    Some(tag.trim().trim_start_matches(['v', 'V']).to_string())
}

/// The game's APK in its release: the file the list's pattern names.
pub fn android_asset<'a>(list: &'a [Asset], pattern: &str) -> Option<&'a Asset> {
    let apk = |a: &&Asset| a.name.to_ascii_lowercase().ends_with(".apk");
    list.iter().filter(apk).find(|a| crate::assets::wild(pattern, &a.name))
}

/// Why a downloaded APK isn't the one the list checked (`read`: what Android says is in it), or
/// None when it is: the same package name, and the same signing certificate (SHA-256, lower-case
/// hex). What the list doesn't say isn't checked.
pub fn apk_mismatch(read: &Value, pkg: &str, sig: &str) -> Option<String> {
    let got_pkg = read.get("pkg").and_then(Value::as_str).unwrap_or("");
    if !pkg.is_empty() && got_pkg != pkg {
        return Some(format!("the file is {got_pkg}, the list says {pkg}"));
    }
    let sigs: Vec<String> = read.get("sigs").and_then(Value::as_str).unwrap_or("").split(',').map(|x| x.trim().to_ascii_lowercase()).filter(|x| !x.is_empty()).collect();
    // A file Android named no signer for is never taken as the developer's: it's turned down too,
    // with a note that says so (the trail of a phone whose Android didn't read it showed "signed by ,").
    if !sig.is_empty() && sigs.is_empty() {
        return Some(format!("Android didn't say who signed the file, the list says {sig}"));
    }
    if !sig.is_empty() && !sigs.iter().any(|x| x == &sig.to_ascii_lowercase()) {
        return Some(format!("signed by {}, the list says {sig}", sigs.join(",")));
    }
    None
}

/// The Android version a level of Android's API is known by ("11" for 30), as players know it.
pub fn android_name(sdk: i64) -> String {
    match sdk {
        21 => "5.0".into(),
        22 => "5.1".into(),
        23 => "6".into(),
        24 => "7".into(),
        25 => "7.1".into(),
        26 => "8".into(),
        27 => "8.1".into(),
        28 => "9".into(),
        29 => "10".into(),
        30 => "11".into(),
        31 => "12".into(),
        32 => "12L".into(),
        ..=20 => "5".into(),
        // 33 is Android 13, and each Android since has been one level up.
        n => (n - 20).to_string(),
    }
}

/// Why this phone can't run a game's Android app, or None when it can: the oldest Android the app
/// says it runs on (`android_min_sdk`, read from its manifest by the website) against the phone's
/// (`sdk`), and the processor types it has native code for (`android_abis`; none: it has no native
/// code) against the phone's (`abis`, best first). Android itself won't install it otherwise: an
/// app made for a newer Android can't even be read, and the phone had downloaded the whole game
/// before it said "That file isn't an Android app". `{"android": "11"}` or `{"abi": true}`.
pub fn android_needs(entry: &Value, sdk: i64, abis: &[String]) -> Option<Value> {
    let min = entry.get("android_min_sdk").and_then(Value::as_i64).unwrap_or(0);
    if sdk > 0 && min > sdk {
        return Some(serde_json::json!({ "android": android_name(min) }));
    }
    let made_for: Vec<&str> = entry.get("android_abis").and_then(Value::as_array).map(|l| l.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    if !abis.is_empty() && !made_for.is_empty() && !made_for.iter().any(|m| abis.iter().any(|a| a == m)) {
        return Some(serde_json::json!({ "abi": true }));
    }
    None
}

/// `android_needs` for the release about to be installed (`tag`). The list describes its own release
/// only: what another one the player picked in Updates runs on isn't known, so Android decides. (An
/// older one often runs on an older Android, and going back to it has uninstalled the game already.)
#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
pub fn android_needs_of(entry: &Value, tag: &str, sdk: i64, abis: &[String]) -> Option<Value> {
    let listed = entry.get("tag").and_then(Value::as_str).unwrap_or("");
    if !crate::same_tag(tag, listed) {
        return None;
    }
    android_needs(entry, sdk, abis)
}

/// The words a player is told when Install is pressed on a game `android_needs` says no to (the
/// page shows its own, with the version).
pub const ANDROID_TOO_OLD: &str = "This game needs a newer version of Android than this phone has.";
pub const ANDROID_WRONG_CHIP: &str = "This game isn't made for this phone's kind of processor.";

/// Each Android game this phone can't run says so (`android_needs`), for the window to show in
/// place of Install. Only on Android, where the list is the phone's own; the same entries on a PC
/// are left as they are.
fn mark_phone_fit(cat: &mut Value) {
    #[cfg(target_os = "android")]
    if let Some((sdk, abis)) = crate::android::phone() {
        mark_fit(cat, sdk, &abis);
    }
    #[cfg(not(target_os = "android"))]
    let _ = cat;
}

#[cfg_attr(not(any(target_os = "android", test)), allow(dead_code))]
fn mark_fit(cat: &mut Value, sdk: i64, abis: &[String]) {
    for key in ["apps", "apps_min"] {
        let Some(list) = cat.get_mut(key).and_then(Value::as_array_mut) else { continue };
        for e in list.iter_mut() {
            match android_needs(e, sdk, abis) {
                Some(why) => e["android_needs"] = why,
                None => {
                    if let Some(o) = e.as_object_mut() {
                        o.remove("android_needs");
                    }
                }
            }
        }
    }
}

/// The sign-in sent with the list: only Android's needs it (testers only while Android is hidden).
fn list_token(dir: &Path) -> Option<String> {
    if cfg!(target_os = "android") {
        crate::cloud::token(dir)
    } else {
        None
    }
}

fn list_ok(v: &Value) -> bool {
    v.get("apps").map(Value::is_array).unwrap_or(false)
}

/// The list. `force`: the player pressed Refresh. Otherwise it's asked for once per launch, and
/// only when the copy on disk is more than an hour old; everything after that reads the disk.
pub async fn catalog(http: &reqwest::Client, dir: &Path, force: bool) -> Result<Fetched, Error> {
    if !force && LIST_ASKED.load(Ordering::Relaxed) {
        if let Some(f) = on_disk(&list_file(dir), list_ok) {
            return Ok(Fetched { data: with_mine(dir, f.data), ..f });
        }
    }
    LIST_ASKED.store(true, Ordering::Relaxed);
    let fresh = if force { 0 } else { LIST_FRESH };
    let mut f = ask_list(http, dir, fresh, force).await?;
    f.data = with_mine(dir, f.data);
    Ok(f)
}

/// The list from the site, or the copy on disk (see `cached`), in its turn (LIST_TURN).
async fn ask_list(http: &reqwest::Client, dir: &Path, fresh: u64, player: bool) -> Result<Fetched, Error> {
    let _turn = LIST_TURN.lock().await;
    cached_as(http, &list_url(), list_file(dir), fresh, crate::net::LONGER, player, list_ok, list_token(dir).as_deref()).await
}

/// For the window as it opens: the copy on disk straight away (None when there isn't one), and
/// whether it's old enough to be asked for again in the background.
pub fn catalog_now(dir: &Path) -> Option<(Fetched, bool)> {
    let f = on_disk(&list_file(dir), list_ok)?;
    // Decided once per launch: after this, the list is only asked for again by Refresh, a push or
    // the half-hourly look while the launcher stays open.
    let stale = f.age >= LIST_FRESH && !LIST_ASKED.swap(true, Ordering::Relaxed);
    Some((Fetched { data: with_mine(dir, f.data), ..f }, stale))
}

/// The list on disk, as it is (nothing asked, nothing marked).
pub fn list_on_disk(dir: &Path) -> Option<Value> {
    on_disk(&list_file(dir), list_ok).map(|f| f.data)
}

/// The list asked for again in the background (not the player's doing).
pub async fn catalog_refresh(http: &reqwest::Client, dir: &Path) -> Result<Fetched, Error> {
    LIST_ASKED.store(true, Ordering::Relaxed);
    let mut f = ask_list(http, dir, 0, false).await?;
    f.data = with_mine(dir, f.data);
    Ok(f)
}

// ---------- PC Discovery (Android) ----------

/// The PC list on a phone, for PC Discovery (a switch in the phone's Settings): the recomps that
/// play on a computer, to look through and save. Kept in its own file, never mixed into the
/// phone's own list (what it installs and updates by), and asked for at most once an hour.
fn pc_list_file(dir: &Path) -> PathBuf {
    dir.join("cache/pc-discovery.json")
}

pub async fn pc_list(http: &reqwest::Client, dir: &Path, force: bool) -> Result<Fetched, Error> {
    let fresh = if force { 0 } else { LIST_FRESH };
    cached(http, &format!("{}/pc-catalog.json", base()), pc_list_file(dir), fresh, crate::net::LONGER, force, list_ok).await
}

// ---------- recomps the player added by their GitHub link ----------

fn mine_file(dir: &Path) -> PathBuf {
    dir.join("my-recomps.json")
}

/// Held while the list of games added by link is read, changed and written back, so two changes
/// at once never undo each other.
pub static MINE_TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The recomps the player added themselves, as catalog entries.
pub fn mine(dir: &Path) -> Vec<Value> {
    std::fs::read(mine_file(dir)).ok().and_then(|b| serde_json::from_slice::<Vec<Value>>(&b).ok()).unwrap_or_default()
}

/// Written to a new file that then takes the old one's place, so a launcher closed (or updated)
/// halfway through never leaves the list cut short.
pub fn save_mine(dir: &Path, list: &[Value]) -> std::io::Result<()> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let f = mine_file(dir);
    let tmp = f.with_extension(format!("json.{}-{}.tmp", std::process::id(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    std::fs::write(&tmp, serde_json::to_vec_pretty(list).unwrap_or_default())?;
    std::fs::rename(&tmp, &f)
}

// ---------- projects the player pointed at another server ----------

fn repoints_file(dir: &Path) -> PathBuf {
    dir.join("repoints.json")
}

/// Held while the repoint list is read, changed and written back, so two changes at once never
/// undo each other, like MINE_TURN.
pub static REPOINT_TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The player's own project associations, each one {"from": "<repo-id>", "to": "<repo-id>"}: a
/// project taken down or moved, pointed at the copy that lives now.
pub fn repoints(dir: &Path) -> Vec<Value> {
    repoints_load(dir).unwrap_or_default()
}

/// Their associations, and the difference between none and a file that couldn't be read or parsed:
/// a change starts from what's saved, never overwrites a file it just failed to read.
pub fn repoints_load(dir: &Path) -> Result<Vec<Value>, ()> {
    let b = match std::fs::read(repoints_file(dir)) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(()),
    };
    serde_json::from_slice::<Vec<Value>>(&b).map_err(|_| ())
}

/// Written to a new file that then takes the old one's place, like save_mine.
pub fn save_repoints(dir: &Path, list: &[Value]) -> std::io::Result<()> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let f = repoints_file(dir);
    let tmp = f.with_extension(format!("json.{}-{}.tmp", std::process::id(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    std::fs::write(&tmp, serde_json::to_vec_pretty(list).unwrap_or_default())?;
    std::fs::rename(&tmp, &f)
}

/// Where the player said `repo` really is now: their own target when one of their associations
/// names `repo`, None otherwise. A saved target that isn't a project any more is ignored, so a
/// hand-edited file can't point the launcher at just anything.
fn repoint_target(list: &[Value], repo: &str) -> Option<String> {
    list.iter().find_map(|a| {
        let from = a.get("from").and_then(Value::as_str).unwrap_or("");
        let to = a.get("to").and_then(Value::as_str).unwrap_or("");
        (from.eq_ignore_ascii_case(repo) && repo_ok(to)).then(|| to.to_string())
    })
}

/// Where the player said `repo` really is now, or `repo` itself when they never pointed it.
pub fn repointed(dir: &Path, repo: &str) -> String {
    repoint_target(&repoints(dir), repo).unwrap_or_else(|| repo.to_string())
}

/// Swap in the player's own target for every listed project they repointed. One decision, made
/// here where every catalog read already passes, so badges, updates, install and links all agree.
/// The old project's own answers stay behind with it: its site backup, its archived flag and its
/// developer status describe the project the player left, not the copy they picked. Clearing the
/// association brings them all back.
fn apply_repoints(list: &[Value], cat: &mut Value) {
    let Some(apps) = cat.get_mut("apps").and_then(Value::as_array_mut) else { return };
    for a in apps {
        let Some(r) = a.get("repo").and_then(Value::as_str).map(str::to_string) else { continue };
        if let Some(now) = repoint_target(list, &r) {
            if now != r {
                a["repo"] = Value::String(now);
                a["backup"] = Value::Bool(false);
                if let Some(map) = a.as_object_mut() {
                    for k in ["archived", "status", "status_note"] {
                        map.remove(k);
                    }
                }
            }
        }
    }
}

/// The catalog with the player's own recomps added after it. One the catalog lists under the same
/// id is the catalog's; one whose repo it lists under another id stays too, so a copy the player
/// has keeps its page and updates until it moves over to the catalog's (merge_mine in lib.rs).
pub fn with_mine(dir: &Path, mut cat: Value) -> Value {
    take_newer(&mut cat, env!("CARGO_PKG_VERSION"));
    mark_hosts(&mut cat);
    mark_phone_fit(&mut cat);
    let list = mine(dir);
    if !list.is_empty() {
        if !cat.is_object() {
            cat = serde_json::json!({ "apps": [] });
        }
        if !cat.get("apps").map(Value::is_array).unwrap_or(false) {
            cat["apps"] = Value::Array(vec![]);
        }
        let apps = cat["apps"].as_array_mut().unwrap();
        for e in list {
            let id = e.get("id").and_then(Value::as_str).unwrap_or("");
            if !apps.iter().any(|a| a.get("id").and_then(Value::as_str) == Some(id)) {
                apps.push(e);
            }
        }
    }
    // Their associations go in after their own entries and before anything reads the list, so
    // even the archived marker is asked of the copy that lives now.
    let assoc = repoints(dir);
    if !assoc.is_empty() {
        apply_repoints(&assoc, &mut cat);
    }
    with_known_project_status(dir, cat)
}

/// owner/repo from a GitHub link (or "owner/repo" itself), or gitlab:group/project from a GitLab
/// one (with or without /-/releases, a trailing .git, subgroups too).
pub fn repo_from_link(s: &str) -> Option<String> {
    let s = s.trim().trim_end_matches('/');
    let s = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://")).unwrap_or(s);
    let s = s.strip_prefix("www.").unwrap_or(s);
    // sourceforge.net/projects/<name>/... or sourceforge.net/p/<name>/...
    if let Some(rest) = s.strip_prefix("sourceforge.net/projects/").or_else(|| s.strip_prefix("sourceforge.net/p/")) {
        let name = rest.split(['/', '?', '#']).next().unwrap_or("").to_ascii_lowercase();
        let repo = format!("sourceforge:{name}");
        return repo_ok(&repo).then_some(repo);
    }
    if let Some(n) = s.strip_prefix("sourceforge:") {
        let repo = format!("sourceforge:{n}");
        return repo_ok(&repo).then_some(repo);
    }
    if let Some(rest) = s.strip_prefix("gitlab.com/") {
        let rest = rest.split(['?', '#']).next().unwrap_or("");
        let rest = rest.split("/-/").next().unwrap_or("").trim_end_matches('/');
        let rest = rest.strip_suffix(".git").unwrap_or(rest);
        let repo = format!("gitlab:{rest}");
        return repo_ok(&repo).then_some(repo);
    }
    // Only GitHub: another site's link (its host has a dot) isn't one.
    let rest = match s.strip_prefix("github.com/") {
        Some(r) => r,
        None if s.split('/').next().map(|h| h.contains('.')).unwrap_or(false) => return None,
        None => s,
    };
    let mut parts = rest.split(['/', '?', '#']).filter(|p| !p.is_empty());
    let (o, r) = (parts.next()?, parts.next()?);
    let r = r.strip_suffix(".git").unwrap_or(r);
    let repo = format!("{o}/{r}");
    repo_ok(&repo).then_some(repo)
}

/// A link to a project on some other server, as host, owner and name: https://<host>/<owner>/<name>
/// and anything after it (/releases, /src/branch/main). Whether that server is a Forgejo or Gitea
/// one only the server can say (forgejo_server).
pub fn forgejo_from_link(s: &str) -> Option<(String, String, String)> {
    let s = s.trim().trim_end_matches('/');
    let s = s.strip_prefix("https://").or_else(|| s.strip_prefix("http://"))?;
    let mut parts = s.split(['/', '?', '#']);
    let host = parts.next()?.to_ascii_lowercase();
    let owner = parts.next()?.to_string();
    let name = parts.next()?;
    let name = name.strip_suffix(".git").unwrap_or(name).to_string();
    let known = ["github.com", "www.github.com", "gitlab.com", "www.gitlab.com", "sourceforge.net", "www.sourceforge.net"];
    if known.contains(&host.as_str()) || !server_ok(&host) || !part_ok(&owner) || !part_ok(&name) {
        return None;
    }
    Some((host, owner, name))
}

/// Servers that answered as Forgejo or Gitea since the launcher opened: a second link to one is
/// taken at once.
static FORGEJO_SERVERS: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// Whether `host` is a Forgejo or Gitea server: both answer /api/v1/version with {"version": ...}.
/// Only a public host name is asked, briefly, with nothing of the player's.
pub async fn forgejo_server(http: &reqwest::Client, host: &str) -> bool {
    if !server_ok(host) {
        return false;
    }
    if FORGEJO_SERVERS.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|h| h == host) {
        return true;
    }
    if !forgejo_version(http, &format!("https://{host}/api/v1/version")).await {
        return false;
    }
    FORGEJO_SERVERS.lock().unwrap_or_else(|e| e.into_inner()).push(host.to_string());
    true
}

async fn forgejo_version(http: &reqwest::Client, url: &str) -> bool {
    let Ok(r) = http.get(url).timeout(Duration::from_secs(6)).send().await else { return false };
    if !r.status().is_success() {
        return false;
    }
    let v: Value = r.json().await.unwrap_or(Value::Null);
    v.get("version").and_then(Value::as_str).is_some_and(|x| !x.trim().is_empty())
}

/// A project's page: GitHub's, GitLab's, SourceForge's, or its Forgejo server's.
pub fn repo_home(repo: &str) -> String {
    if let Some((server, owner, name)) = forgejo_parts(repo) {
        return format!("https://{server}/{owner}/{name}");
    }
    if let Some(p) = gitlab_path(repo) {
        return format!("https://gitlab.com/{p}");
    }
    if let Some(n) = sourceforge_name(repo) {
        return format!("https://sourceforge.net/projects/{n}");
    }
    format!("https://github.com/{repo}")
}

/// A Forgejo project's README, straight from its server (the default branch's README.md): Some("")
/// when it has none, None when the server couldn't be asked. No token is sent.
pub async fn forgejo_readme(http: &reqwest::Client, repo: &str) -> Option<String> {
    let (server, owner, name) = forgejo_parts(repo).filter(|_| repo_ok(repo))?;
    let url = format!("https://{server}/api/v1/repos/{owner}/{name}/raw/README.md");
    let r = http.get(&url).timeout(Duration::from_secs(20)).send().await.ok()?;
    if r.status() == reqwest::StatusCode::NOT_FOUND {
        return Some(String::new());
    }
    if !r.status().is_success() {
        return None;
    }
    r.text().await.ok()
}

/// What a Forgejo project says about itself (its description, stars and topics) and its README,
/// for recognizing the game when the player adds it. Either can be missing.
pub async fn forgejo_info(http: &reqwest::Client, repo: &str) -> (Value, String) {
    let Some((server, owner, name)) = forgejo_parts(repo).filter(|_| repo_ok(repo)) else { return (Value::Null, String::new()) };
    let api = format!("https://{server}/api/v1/repos/{owner}/{name}");
    let wait = std::time::Duration::from_secs(10);
    let (info, readme) = tokio::join!(http.get(&api).timeout(wait).send(), http.get(format!("{api}/raw/README.md")).timeout(wait).send());
    let info: Value = match info {
        Ok(r) if r.status().is_success() => r.json().await.unwrap_or(Value::Null),
        _ => Value::Null,
    };
    let readme = match readme {
        Ok(r) if r.status().is_success() => r.text().await.unwrap_or_default(),
        _ => String::new(),
    };
    (info, readme)
}

/// A repo's name as a game's: "burnout3-pc" -> "Burnout3 PC".
pub fn name_from_repo(repo: &str) -> String {
    let r = repo.rsplit(['/', ':']).next().unwrap_or(repo);
    r.split(['-', '_', '.'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let lw = w.to_lowercase();
            if matches!(lw.as_str(), "pc" | "hd" | "ps2" | "ps3" | "n64" | "gc" | "wii" | "xbox" | "x360") {
                lw.to_uppercase()
            } else {
                let mut c = w.chars();
                c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The address of something players' reviews change. `force`: the player's own review just changed,
/// so the address gets a part Cloudflare hasn't seen and the site itself answers. Cloudflare's copy
/// can still be from before the review, and saved as new it would hide the change for another hour.
fn reviews_url(call: &str, force: bool) -> String {
    let url = format!("{}/api/{call}", base());
    if !force {
        return url;
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
    format!("{url}&fresh={now}")
}

/// What players say about each recomp, in counts: { id: { runs, issues, broken } }.
pub async fn report_counts(http: &reqwest::Client, dir: &Path, force: bool) -> Result<Fetched, Error> {
    let fresh = if force { 0 } else { COUNTS_FRESH };
    cached(http, &reviews_url("pc.php?a=counts", force), dir.join("cache/pc-counts.json"), fresh, crate::net::QUICK, force, |v| v.get("counts").map(Value::is_object).unwrap_or(false)).await
}

/// How each recomp plays, by where it was played (the site's scores): Steam Deck players' score
/// and how many of them said, for "Great on Deck". Kept an hour, like the counts.
pub async fn play_scores(http: &reqwest::Client, dir: &Path, force: bool) -> Result<Fetched, Error> {
    let fresh = if force { 0 } else { COUNTS_FRESH };
    cached(http, &reviews_url("play.php?a=scores", force), dir.join("cache/play-scores.json"), fresh, crate::net::QUICK, force, |v| v.get("pc").is_some_and(|p| p.is_object() || p.as_array().is_some_and(Vec::is_empty))).await
}

/// The one player score each recomp shows, as the site works it out and picks it (newer reports
/// count more, a few lean toward the middle, and the release out now's own once enough of its
/// players said). The site says which reports `score` is from in `score_n`, `score_version` and
/// `score_verdicts`; a site from before those says every report's count and no version. The window
/// shows this as it is: id -> {score, n, version, verdicts, all, cur, trend, great}, where `version` is ""
/// for every version's, `all` and `cur` are every version's and the release out now's scores, and
/// `trend` is the site's own word ("better", "worse") or null, and `great` is whether it Plays great.
/// A recomp with no score yet isn't in it.
pub fn shown_scores(scores: &Value) -> Value {
    let mut out = serde_json::Map::new();
    for (id, v) in scores.get("pc").and_then(Value::as_object).into_iter().flatten() {
        let n = v.get("score_n").or_else(|| v.get("n"));
        let verdicts = v.get("score_verdicts").or_else(|| v.get("verdicts"));
        let version = v.get("score_version").and_then(Value::as_str).unwrap_or("");
        let mut shown = score_part(v.get("score"), n, verdicts, version);
        if shown.is_null() {
            continue;
        }
        let cur = v.get("cur").filter(|c| c.is_object()).map_or(Value::Null, |c| score_part(c.get("score"), c.get("n"), c.get("verdicts"), c.get("version").and_then(Value::as_str).unwrap_or("")));
        // Every version's score: the site's `all`, or `score` when `all` is missing or not a number.
        let all_score = v.get("all").filter(|x| x.is_number()).or_else(|| v.get("score"));
        let all = score_part(all_score, v.get("n"), v.get("verdicts"), "");
        let trend = v.get("trend_word").and_then(Value::as_str).filter(|w| *w == "better" || *w == "worse");
        let great = plays_great(&shown["score"], &shown["n"]);
        if let Some(o) = shown.as_object_mut() {
            o.insert("all".into(), all);
            o.insert("cur".into(), cur);
            o.insert("trend".into(), trend.map_or(Value::Null, |w| Value::String(w.into())));
            o.insert("great".into(), Value::Bool(great));
        }
        out.insert(id.clone(), shown);
    }
    Value::Object(out)
}

/// Plays great (the Catalog filter): a shown score of 80/100 or more, from 5 reviews or more.
const PLAYS_GREAT_SCORE: u64 = 80;
const PLAYS_GREAT_REVIEWS: u64 = 5;

fn plays_great(score: &Value, n: &Value) -> bool {
    let score = score.as_u64().unwrap_or(0);
    let n = n.as_u64().unwrap_or(0);
    score >= PLAYS_GREAT_SCORE && n >= PLAYS_GREAT_REVIEWS
}

/// One of the site's scores as {score, n, version, verdicts}; null when it has no score or nobody said.
fn score_part(score: Option<&Value>, n: Option<&Value>, verdicts: Option<&Value>, version: &str) -> Value {
    let Some(score) = score.and_then(Value::as_f64) else { return Value::Null };
    let n = n.and_then(Value::as_u64).unwrap_or(0);
    if n == 0 {
        return Value::Null;
    }
    let said = |k: &str| verdicts.and_then(|x| x.get(k)).and_then(Value::as_u64).unwrap_or(0);
    let verdicts = serde_json::json!({ "runs": said("runs"), "issues": said("issues"), "broken": said("broken") });
    serde_json::json!({ "score": score.round() as u64, "n": n, "version": version, "verdicts": verdicts })
}

/// Of the scores, the Steam Deck ones: id -> {score, n}.
pub fn deck_scores(scores: &Value) -> Value {
    let mut out = serde_json::Map::new();
    for (id, v) in scores.get("pc").and_then(Value::as_object).into_iter().flatten() {
        if let Some(d) = v.get("sys").and_then(|s| s.get("deck")).filter(|d| d.is_object()) {
            let score = d.get("score").and_then(Value::as_f64).unwrap_or(0.0);
            let n = d.get("n").and_then(Value::as_u64).unwrap_or(0);
            out.insert(id.clone(), serde_json::json!({ "score": score, "n": n }));
        }
    }
    Value::Object(out)
}

/// Of the scores, Top Rated by Players as recomplauncher.com ranks it, for Home's row: every recomp
/// with 3 reports or more and an overall score of 70 or more, best first, the one more players
/// reported on first in a tie. The overall score counts every report alike: the main score leans on
/// the release out now, and a new release with a few reports shouldn't knock a game out of the row.
/// -> [{id, score, n}]
pub fn top_rated(scores: &Value) -> Value {
    let mut top: Vec<(&String, f64, u64)> = Vec::new();
    for (id, v) in scores.get("pc").and_then(Value::as_object).into_iter().flatten() {
        let all = v.get("all").and_then(Value::as_f64);
        // An answer without the overall score counts the main one, as the website does.
        let score = all.or_else(|| v.get("score").and_then(Value::as_f64)).unwrap_or(0.0);
        let n = v.get("n").and_then(Value::as_u64).unwrap_or(0);
        if n >= 3 && score >= 70.0 {
            top.push((id, score, n));
        }
    }
    top.sort_by(|a, b| b.1.total_cmp(&a.1).then(b.2.cmp(&a.2)).then(a.0.cmp(b.0)));
    Value::Array(top.into_iter().map(|(id, score, n)| serde_json::json!({ "id": id, "score": score, "n": n })).collect())
}

/// The list says this recomp's releases come from the RecompLauncher backup (its project is down).
pub fn backup_on(entry: &Value) -> bool {
    entry.get("backup").and_then(Value::as_bool).unwrap_or(false)
}

/// The backup's answer as a release: its tag and the files for this system (each with the
/// SHA-256 it must match, so a file without a proper one is left out).
pub fn backup_release_from(v: &Value, os: &str) -> Option<Release> {
    // The release's own tag (v1.3.1), which the catalog's `tag`, its project's file and our profile
    // are all pinned to; `version` (1.3.1) only from a site that doesn't send it.
    let text = |k: &str| v.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let version = text("tag").or_else(|| text("version"))?;
    let files = v.get("files").and_then(Value::as_array)?;
    let mut assets = Vec::new();
    for f in files {
        let s = |k: &str| f.get(k).and_then(Value::as_str).unwrap_or("").trim().to_string();
        let (name, url, sha, fos) = (s("name"), s("url"), s("sha256").to_ascii_lowercase(), s("os"));
        let sha_ok = sha.len() == 64 && sha.chars().all(|c| c.is_ascii_hexdigit());
        if name.is_empty() || name.contains('/') || name.contains('\\') || !url.starts_with("https://") || !sha_ok {
            continue;
        }
        // A file named for another system is left out; one that doesn't say goes by its name.
        if !fos.is_empty() && fos != os {
            continue;
        }
        assets.push(Asset { name, size: f.get("size").and_then(Value::as_u64).unwrap_or(0), digest: Some(format!("sha256:{sha}")), browser_download_url: url, url: None });
    }
    (!assets.is_empty()).then(|| Release { tag_name: version, name: None, published_at: None, prerelease: false, draft: false, body: None, html_url: None, assets, project_id: None })
}

/// The recomp's release from the RecompLauncher backup.
pub async fn backup_release(http: &reqwest::Client, id: &str, os: &str) -> Result<Release, Error> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.') {
        return Err(Error::Msg("That recomp isn't in the backup.".into()));
    }
    let url = format!("{}/api/backup.php?id={id}", base());
    let r = crate::net::send(http.get(&url).timeout(crate::net::QUICK), &url, true).await?;
    if !r.status().is_success() {
        return Err(Error::Net(format!("The RecompLauncher backup answered {}", r.status().as_u16())));
    }
    let v: Value = r.json().await?;
    backup_release_from(&v, os).ok_or_else(|| Error::Msg("The RecompLauncher backup has no checked file for this PC.".into()))
}

/// Today's date in Phoenix (the site's weekly chart turns over at midnight there), as YYYY-MM-DD.
pub fn phoenix_today(now_secs: u64) -> String {
    let days = (now_secs.saturating_sub(7 * 3600) / 86_400) as i64;
    // Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

fn trend_ok(v: &Value) -> bool {
    v.get("ok").and_then(Value::as_bool).unwrap_or(false) && v.get("entries").is_some_and(Value::is_array)
}

/// How long the chart on disk stays right: until the day the next one comes out (the site dates
/// it), and never more than a day, so a chart that's late is asked for again.
pub fn trend_fresh(chart: Option<&Value>, today: &str) -> u64 {
    match chart.and_then(|c| c.get("next")).and_then(Value::as_str) {
        Some(next) if today < next => 86_400,
        _ => 0,
    }
}

/// This week's chart of the most played recomps (the site's trending.json), kept on disk.
pub async fn trending(http: &reqwest::Client, dir: &Path) -> Result<Fetched, Error> {
    let file = dir.join("cache/trending.json");
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let fresh = trend_fresh(load(&file).filter(trend_ok).as_ref(), &phoenix_today(now));
    cached(http, &format!("{}/trending.json", base()), file, fresh, crate::net::QUICK, false, trend_ok).await
}

/// The partner card's data for this launch (prices are for the player's country, so it isn't kept
/// on disk). None when the site can't be reached.
static IG: std::sync::Mutex<Option<Value>> = std::sync::Mutex::new(None);
pub async fn ig_info(http: &reqwest::Client) -> Option<Value> {
    if let Some(v) = IG.lock().ok().and_then(|g| g.clone()) {
        return Some(v);
    }
    let url = format!("{}/api/ig.php", base());
    let r = crate::net::send(http.get(&url).timeout(crate::net::QUICK), &url, false).await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    let v: Value = r.json().await.ok()?;
    if !v.is_object() {
        return None;
    }
    if let Ok(mut g) = IG.lock() {
        *g = Some(v.clone());
    }
    Some(v)
}

/// The card was seen: one view, sent and forgotten.
pub async fn ig_view(http: &reqwest::Client, id: &str, variant: &str, round: u64) {
    let url = format!("{}/api/ig.php?e=view&id={id}&v={variant}&r={round}", base());
    let _ = crate::net::send(http.post(&url).timeout(crate::net::QUICK), &url, false).await;
}

/// The RecompStore team's notes for the top of Discover: each with its id, text, a link (https
/// only, else none) and its color (cyan, gold or violet). Nothing when the site can't be reached.
pub async fn team_notes(http: &reqwest::Client) -> Vec<Value> {
    let url = format!("{}/api/notes.php", base());
    let Ok(r) = crate::net::send(http.get(&url).timeout(crate::net::QUICK), &url, false).await else { return vec![] };
    if !r.status().is_success() {
        return vec![];
    }
    let v: Value = r.json().await.unwrap_or(Value::Null);
    notes_from(&v)
}

pub fn notes_from(v: &Value) -> Vec<Value> {
    if !v.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        return vec![];
    }
    let text = |n: &Value, k: &str, max: usize| n.get(k).and_then(Value::as_str).map(|s| s.trim().chars().take(max).collect::<String>()).unwrap_or_default();
    v.get("notes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|n| {
            let id = match n.get("id") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Number(x)) => x.to_string(),
                _ => return None,
            };
            let body = text(n, "body", 400);
            if id.is_empty() || body.is_empty() {
                return None;
            }
            let link = text(n, "link", 500);
            let link = if link.starts_with("https://") && !link.contains(char::is_whitespace) { link } else { String::new() };
            let tone = text(n, "tone", 12);
            let tone = if ["cyan", "gold", "violet"].contains(&tone.as_str()) { tone } else { "cyan".into() };
            Some(serde_json::json!({ "id": id, "body": body, "link": link, "linkText": if link.is_empty() { String::new() } else { text(n, "linkText", 60) }, "tone": tone }))
        })
        .take(5)
        .collect()
}

/// One recomp's player reports: the counts and the newest reports, with the PC each was played on.
pub async fn reports(http: &reqwest::Client, dir: &Path, id: &str, force: bool) -> Result<Fetched, Error> {
    if id.is_empty() || id.len() > 120 || !id.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
        return Err(Error::Msg("That isn't a recomp.".into()));
    }
    let fresh = if force { 0 } else { COUNTS_FRESH };
    cached(http, &reviews_url(&format!("pc.php?a=feedback&id={id}"), force), dir.join("cache/reports").join(format!("{id}.json")), fresh, crate::net::QUICK, true, |v| v.get("counts").map(Value::is_object).unwrap_or(false)).await
}

/// How many people want a recomp: everyone who saved it (Add to Library, signed in) or is waiting for
/// its Notify Me email, each account once. The website's own number for the Save button on its page,
/// shown on the launcher's game page beside Notify Me and Add to Library. Kept 10 minutes: the site
/// keeps it 2 (5 at Cloudflare), and a count this size doesn't need to be newer.
pub async fn interest(http: &reqwest::Client, dir: &Path, id: &str) -> Result<Fetched, Error> {
    if id.is_empty() || id.len() > 120 || !id.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
        return Err(Error::Msg("That isn't a recomp.".into()));
    }
    let url = format!("{}/api/pc.php?a=interest&id={id}", base());
    cached(http, &url, dir.join("cache/interest").join(format!("{id}.json")), INTEREST_FRESH, crate::net::QUICK, true, interest_ok).await
}

/// How long one recomp's count of who wants it is kept before it's asked for again (seconds).
pub const INTEREST_FRESH: u64 = 600;

/// An answer that carries the count, a whole number. Anything else isn't kept, so a bad answer never
/// replaces a good one on disk. (A website from before the count answers 400, Unknown request.)
fn interest_ok(v: &Value) -> bool {
    v.get("n").map(Value::is_u64).unwrap_or(false)
}

/// The count in an answer `interest_ok` took (0 for anything else).
pub fn interest_n(v: &Value) -> u64 {
    v.get("n").and_then(Value::as_u64).unwrap_or(0)
}

/// How a release's files were checked before the store offered them (ClamAV on the website's server,
/// or VirusTotal): for Downloads, beside each finished download. Kept an hour.
/// `force`: asked again (a release still being checked, which turns Verified once the team okays it).
pub async fn scan(http: &reqwest::Client, dir: &Path, id: &str, tag: &str, force: bool) -> Result<Fetched, Error> {
    let ok_id = !id.is_empty() && id.len() <= 120 && id.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    let ok_tag = !tag.is_empty() && tag.len() <= 120 && tag.chars().all(|c| c.is_ascii_alphanumeric() || "-_.+".contains(c));
    if !ok_id || !ok_tag {
        return Err(Error::Msg("Nothing to look up.".into()));
    }
    let url = format!("{}/api/pc.php?a=scan&id={id}&tag={}", base(), tag.replace('+', "%2B"));
    let file = dir.join("cache/scans").join(format!("{id}@{}.json", tag.replace('+', "_")));
    cached(http, &url, file, if force { 0 } else { 3600 }, crate::net::QUICK, true, |v| v.get("files").map(Value::is_array).unwrap_or(false)).await
}

/// A project on GitLab, as the launcher keeps it: `gitlab:group/project` (subgroups too:
/// `gitlab:group/subgroup/project`). Its path on gitlab.com.
pub fn gitlab_path(repo: &str) -> Option<&str> {
    repo.strip_prefix("gitlab:")
}

pub fn is_gitlab(repo: &str) -> bool {
    gitlab_path(repo).is_some()
}

/// A project on SourceForge, as the launcher keeps it: `sourceforge:<name>`, the project's short
/// name (sourceforge.net/projects/<name>/). Its name.
pub fn sourceforge_name(repo: &str) -> Option<&str> {
    repo.strip_prefix("sourceforge:")
}

pub fn is_sourceforge(repo: &str) -> bool {
    sourceforge_name(repo).is_some()
}

/// A project on a Forgejo server, as the launcher keeps it: `forgejo:<server>/<owner>/<name>`
/// (the catalog sends "host": "forgejo" with "repo": "<server>/<owner>/<name>"). Its server,
/// owner and name.
pub fn forgejo_parts(repo: &str) -> Option<(&str, &str, &str)> {
    let rest = repo.strip_prefix("forgejo:")?;
    let mut it = rest.split('/');
    let server = it.next()?;
    let owner = it.next()?;
    let name = it.next()?;
    if it.next().is_some() {
        return None;
    }
    Some((server, owner, name))
}

pub fn is_forgejo(repo: &str) -> bool {
    forgejo_parts(repo).is_some()
}

/// Not on GitHub (GitLab, SourceForge, a Forgejo server): GitHub's API is never asked about it.
pub fn site_only(repo: &str) -> bool {
    is_gitlab(repo) || is_sourceforge(repo) || is_forgejo(repo)
}

/// The project's own path: GitLab's group/project, SourceForge's name, a Forgejo project's
/// owner/name, GitHub's owner/repo.
pub fn host_path(repo: &str) -> &str {
    if let Some((server, _, _)) = forgejo_parts(repo) {
        return &repo["forgejo:".len() + server.len() + 1..];
    }
    gitlab_path(repo).or_else(|| sourceforge_name(repo)).unwrap_or(repo)
}

/// A Forgejo server's name: a public host name with a dot in it, in lowercase, with no port, user
/// or path. Never an IP address, so a catalog entry can't point the launcher at a machine on the
/// player's own network.
fn server_ok(s: &str) -> bool {
    if !(4..=253).contains(&s.len()) || !s.contains('.') {
        return false;
    }
    let labels: Vec<&str> = s.split('.').collect();
    let label_ok = |l: &&str| (1..=63).contains(&l.len()) && !l.starts_with('-') && !l.ends_with('-') && l.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !labels.iter().all(label_ok) {
        return false;
    }
    // A top-level domain is never all digits: that's an IP address.
    let last = labels.last().copied().unwrap_or("");
    !last.chars().all(|c| c.is_ascii_digit())
}

/// A SourceForge project name: lowercase letters, digits and dashes, 2 to 63 of them.
fn sf_name_ok(n: &str) -> bool {
    (2..=63).contains(&n.len()) && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn part_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && s != "." && s != ".."
}

pub fn repo_ok(repo: &str) -> bool {
    if let Some(n) = sourceforge_name(repo) {
        return sf_name_ok(n);
    }
    if let Some((server, owner, name)) = forgejo_parts(repo) {
        return server_ok(server) && part_ok(owner) && part_ok(name);
    }
    if repo.starts_with("forgejo:") {
        return false;
    }
    if let Some(p) = gitlab_path(repo) {
        let parts: Vec<&str> = p.split('/').collect();
        return (2..=20).contains(&parts.len()) && parts.iter().all(|s| part_ok(s));
    }
    let mut it = repo.split('/');
    let ok = |s: Option<&str>| s.map(part_ok).unwrap_or(false);
    ok(it.next()) && ok(it.next()) && it.next().is_none()
}

fn releases_file(dir: &Path, repo: &str) -> PathBuf {
    dir.join("cache/releases").join(format!("{}.json", repo.replace(':', "_").replace('/', "__")))
}

/// Where a project's releases are read: GitHub's through gh.php, GitLab's through gl.php, which
/// gives them in the same shape. A Forgejo project's straight from its own server, whose release
/// list is already in GitHub's shape.
pub(crate) fn releases_url(repo: &str) -> String {
    if let Some(n) = sourceforge_name(repo) {
        return format!("{}/api/sf.php?repo={}", base(), n);
    }
    if let Some((server, owner, name)) = forgejo_parts(repo) {
        return forgejo_releases_url(&format!("https://{server}"), owner, name);
    }
    match gitlab_path(repo) {
        Some(p) => format!("{}/api/gl.php?repo={}", base(), p.replace('/', "%2F")),
        None => format!("{}/api/gh.php?repo={}", base(), repo),
    }
}

/// A Forgejo server's release list for one project (its newest 30, drafts and pre-releases too).
fn forgejo_releases_url(origin: &str, owner: &str, name: &str) -> String {
    format!("{origin}/api/v1/repos/{owner}/{name}/releases?limit=30")
}

fn is_forgejo_releases(url: &str) -> bool {
    url.contains("/api/v1/repos/") && url.ends_with("/releases?limit=30")
}

/// How many older pages of 30 `keep_stable` reads at most, as the site does (`RS_REL_MORE_PAGES`).
const STABLE_MORE_PAGES: u32 = 5;

/// A project that puts out many pre-releases (Longshot's nightlies, several a day) pushes its last
/// real release out of the newest 30, and the Versions list then had no stable release to pick.
/// When the newest 30 (`list`, read from `url`) hold none that's neither a draft nor a pre-release,
/// older pages are read until one turns up, and that release is added at the end, where its date
/// puts it. A shorter list is every release there is. The site does the same for the lists it
/// passes on (gh.php, gl.php, fj.php); this is for the ones the launcher reads itself: a Forgejo
/// server, and GitHub while the site can't be reached.
async fn keep_stable(http: &reqwest::Client, url: &str, mut list: Value, wait: Duration, player: bool) -> Value {
    let stable = |r: &Value| !r.get("draft").and_then(Value::as_bool).unwrap_or(false) && !r.get("prerelease").and_then(Value::as_bool).unwrap_or(false);
    let Some(have) = list.as_array() else { return list };
    if have.len() < 30 || have.iter().any(stable) {
        return list;
    }
    for n in 2..=STABLE_MORE_PAGES + 1 {
        let page = format!("{url}&page={n}");
        let rb = http.get(&page).header("Accept", "application/json").timeout(wait);
        let Ok(r) = crate::net::send(rb, &page, player).await else { break };
        if !r.status().is_success() {
            break;
        }
        let Ok(Value::Array(more)) = r.json::<Value>().await else { break };
        if let Some(found) = more.iter().find(|r| stable(r)) {
            if let Some(a) = list.as_array_mut() {
                a.push(found.clone());
            }
            break;
        }
        if more.len() < 30 {
            break;
        }
    }
    list
}

/// Many GitLab projects put their downloads in the release notes (files uploaded to the project,
/// linked as `/uploads/<secret>/<file>`) rather than as release assets. For a release with no
/// assets, those links become its assets, each with the SHA-256 the notes give for it, if any.
/// GitLab serves those files only by the project's number (`/-/project/<number>/uploads/...`), so
/// this needs the `project_id` gl.php gives with each release.
pub fn gitlab_assets(repo: &str, data: &mut Value) {
    let Some(path) = gitlab_path(repo) else { return };
    let Some(list) = data.as_array_mut() else { return };
    let link = regex_lite::Regex::new(r#"(https://gitlab\.com/([A-Za-z0-9_./-]+?))?/(?:-/project/\d+/)?uploads/([0-9a-fA-F]{16,64})/([^\s)\]"'<>]+)"#).unwrap();
    let hash = regex_lite::Regex::new(r"\b([0-9a-fA-F]{64})\b").unwrap();
    let norm = |n: &str| n.trim().to_lowercase().replace(' ', "_");
    for r in list.iter_mut() {
        if r.get("assets").and_then(Value::as_array).map(|a| !a.is_empty()).unwrap_or(false) {
            continue;
        }
        let Some(project) = r.get("project_id").and_then(Value::as_u64) else { continue };
        let body = r.get("body").and_then(Value::as_str).unwrap_or("").to_string();
        // "<sha256> <file>" (or "<file> <sha256>") lines.
        let mut sums: Vec<(String, String)> = vec![];
        for line in body.lines() {
            if let Some(m) = hash.find(line) {
                let rest = format!("{} {}", &line[..m.start()], &line[m.end()..]);
                let name = rest.trim_matches(|c: char| c.is_whitespace() || "-*`:|".contains(c)).to_string();
                if !name.is_empty() {
                    sums.push((norm(&name), m.as_str().to_lowercase()));
                }
            }
        }
        let mut assets: Vec<Value> = vec![];
        for c in link.captures_iter(&body) {
            // Another project's file isn't this one's.
            if c.get(2).map(|p| !p.as_str().eq_ignore_ascii_case(path) && p.as_str() != format!("-/project/{project}")).unwrap_or(false) {
                continue;
            }
            let file = c[4].trim_end_matches(['.', ',']).to_string();
            let name = percent_decode(&file);
            if name.contains('/') || name.contains('\\') || crate::assets::kind(&name).is_none() {
                continue;
            }
            let url = format!("https://gitlab.com/-/project/{project}/uploads/{}/{file}", &c[3]);
            if assets.iter().any(|a| a["browser_download_url"] == url.as_str()) {
                continue;
            }
            let digest = sums.iter().find(|(n, _)| *n == norm(&name)).map(|(_, h)| format!("sha256:{h}"));
            assets.push(serde_json::json!({ "name": name, "size": 0, "browser_download_url": url, "digest": digest }));
        }
        if !assets.is_empty() {
            r["assets"] = Value::Array(assets);
        }
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

/// A release list with files only in its notes and no project number from the site: the number
/// is needed to download them.
fn needs_project_id(data: &Value) -> bool {
    data.as_array()
        .map(|l| l.iter().any(|r| r.get("assets").and_then(Value::as_array).map(|a| a.is_empty()).unwrap_or(true) && r.get("project_id").and_then(Value::as_u64).is_none()))
        .unwrap_or(false)
}

fn put_project_id(data: &mut Value, id: u64) {
    for r in data.as_array_mut().into_iter().flatten() {
        if r.get("project_id").and_then(Value::as_u64).is_none() {
            r["project_id"] = Value::from(id);
        }
    }
}

fn project_ids_file(dir: &Path) -> PathBuf {
    dir.join("cache/gitlab-projects.json")
}

/// A GitLab project's number as kept on disk (it never changes).
fn project_id_on_disk(dir: &Path, path: &str) -> Option<u64> {
    load(&project_ids_file(dir))?.get(path.to_lowercase())?.as_u64()
}

/// A GitLab project's number when the site doesn't give it: asked of GitLab once, then kept.
async fn project_id(http: &reqwest::Client, dir: &Path, path: &str) -> Option<u64> {
    if let Some(id) = project_id_on_disk(dir, path) {
        return Some(id);
    }
    let url = format!("https://gitlab.com/api/v4/projects/{}", path.replace('/', "%2F"));
    let r = http.get(&url).timeout(crate::net::QUICK).send().await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    let v: Value = r.json().await.ok()?;
    // Only the project asked about.
    if !v.get("path_with_namespace").and_then(Value::as_str).map(|p| p.eq_ignore_ascii_case(path)).unwrap_or(false) {
        return None;
    }
    let id = v.get("id").and_then(Value::as_u64)?;
    let file = project_ids_file(dir);
    let mut all = load(&file).filter(Value::is_object).unwrap_or_else(|| serde_json::json!({}));
    all[path.to_lowercase()] = Value::from(id);
    save(&file, &all);
    crate::trail::note(&format!("GitLab project {path} is number {id}"));
    Some(id)
}

/// A Forgejo release list as the launcher uses it: each file's download link only. GitHub's lists
/// carry a second, API address for a file, which the downloader falls back to; a file on a Forgejo
/// server is only ever downloaded from that server.
pub fn forgejo_assets(repo: &str, data: &mut Value) {
    if !is_forgejo(repo) {
        return;
    }
    for r in data.as_array_mut().into_iter().flatten() {
        for a in r.get_mut("assets").and_then(Value::as_array_mut).into_iter().flatten() {
            if let Some(o) = a.as_object_mut() {
                o.remove("url");
            }
        }
    }
}

/// A GitLab release list made ready to use: its project's number where the site left it out
/// (asked of GitLab once when `http` is given, else only from disk), and the files its notes link to.
async fn with_gitlab(http: Option<&reqwest::Client>, dir: &Path, repo: &str, mut f: Fetched) -> Fetched {
    f.archived = f.archived.or_else(|| github_archived_on_disk(dir, repo));
    forgejo_assets(repo, &mut f.data);
    let Some(path) = gitlab_path(repo) else { return f };
    if needs_project_id(&f.data) {
        let id = match http {
            Some(h) => project_id(h, dir, path).await,
            None => project_id_on_disk(dir, path),
        };
        if let Some(id) = id {
            put_project_id(&mut f.data, id);
        }
    }
    gitlab_assets(repo, &mut f.data);
    f
}

fn with_gitlab_assets(dir: &Path, repo: &str, mut f: Fetched) -> Fetched {
    f.archived = f.archived.or_else(|| github_archived_on_disk(dir, repo));
    forgejo_assets(repo, &mut f.data);
    if let Some(id) = gitlab_path(repo).filter(|_| needs_project_id(&f.data)).and_then(|p| project_id_on_disk(dir, p)) {
        put_project_id(&mut f.data, id);
    }
    gitlab_assets(repo, &mut f.data);
    f
}

/// A GitLab project's files come only from that project on gitlab.com: under its path (release
/// links, package files, job artifacts), or under its number (files uploaded to it, which GitLab
/// serves at /-/project/<number>/uploads/). GitHub's are as before.
pub fn own_download(repo: &str, url: &str, project_id: Option<u64>) -> bool {
    // A Forgejo project's files: over https from the server the project is on, and nowhere else
    // (where that server then sends the download is its own choice, as with SourceForge's mirrors).
    if let Some((server, owner, name)) = forgejo_parts(repo) {
        let Ok(u) = reqwest::Url::parse(url) else { return false };
        let raw_ok = !url.contains("/../") && !url.contains("/./") && !url.to_ascii_lowercase().contains("%2f");
        let path = u.path().to_ascii_lowercase();
        let project = format!("/{}/{}/", owner.to_ascii_lowercase(), name.to_ascii_lowercase());
        let mine = path.starts_with(&project) || path.starts_with("/attachments/");
        return raw_ok && u.scheme() == "https" && u.host_str() == Some(server) && u.port().is_none() && u.username().is_empty() && u.password().is_none() && mine;
    }
    // A SourceForge project's files: https://sourceforge.net/projects/<name>/files/... only (the
    // mirror it redirects to after that is SourceForge's choice).
    if let Some(n) = sourceforge_name(repo) {
        let Ok(u) = reqwest::Url::parse(url) else { return false };
        let raw_ok = !url.contains("/../") && !url.contains("/./") && !url.to_ascii_lowercase().contains("%2f");
        return raw_ok && u.scheme() == "https" && u.host_str() == Some("sourceforge.net") && u.port().is_none() && u.username().is_empty() && u.password().is_none() && u.path().starts_with(&format!("/projects/{n}/files/"));
    }
    let Some(p) = gitlab_path(repo) else { return true };
    let Ok(u) = reqwest::Url::parse(url) else { return false };
    let path = u.path().to_ascii_lowercase();
    let mine = path.starts_with(&format!("/{}/", p.to_ascii_lowercase())) || project_id.map(|n| path.starts_with(&format!("/-/project/{n}/uploads/"))).unwrap_or(false);
    u.scheme() == "https" && u.host_str() == Some("gitlab.com") && u.port().is_none() && u.username().is_empty() && u.password().is_none() && mine
}

/// Catalog entries for GitLab projects ("host": "gitlab") get their repo the launcher's way
/// (gitlab:group/project), so everything after tells the two apart by the repo alone.
/// Entries only newer launchers can use come in a list of their own, which older launchers never
/// read: `"apps_min": [{"min": "0.90.0-beta.27", "apps": [...]}]`. A group this launcher is new
/// enough for joins the catalog; a newer one is left out. An id the catalog already lists stays
/// the catalog's.
pub fn take_newer(cat: &mut Value, version: &str) {
    let Some(o) = cat.as_object_mut() else { return };
    let Some(groups) = o.remove("apps_min") else { return };
    let add: Vec<Value> = newer_apps(&groups, version).cloned().collect();
    if add.is_empty() {
        return;
    }
    if !o.get("apps").map(Value::is_array).unwrap_or(false) {
        o.insert("apps".into(), Value::Array(vec![]));
    }
    let Some(apps) = o.get_mut("apps").and_then(Value::as_array_mut) else { return };
    for a in add {
        let id = a.get("id").and_then(Value::as_str).unwrap_or("");
        if !apps.iter().any(|x| x.get("id").and_then(Value::as_str) == Some(id)) {
            apps.push(a);
        }
    }
}

/// The entries in the groups of `apps_min` (`groups`) this launcher is new enough for.
fn newer_apps<'a>(groups: &'a Value, version: &str) -> impl Iterator<Item = &'a Value> {
    let mine = crate::boot::ver_key(version);
    let fits = move |g: &&Value| g.get("min").and_then(Value::as_str).is_some_and(|min| crate::boot::ver_key(min) <= mine);
    let usable = groups.as_array().into_iter().flatten().filter(fits);
    let apps = usable.flat_map(|g| g.get("apps").and_then(Value::as_array).into_iter().flatten());
    apps.filter(|a| a.get("id").and_then(Value::as_str).is_some())
}

/// One app's entry in the list as the site sends it, by id: the one `take_newer` would leave in
/// the catalog, without changing or copying the list.
pub fn app_in_list<'a>(list: &'a Value, id: &str) -> Option<&'a Value> {
    if let Some(a) = app(list, id) {
        return Some(a);
    }
    let mut newer = newer_apps(list.get("apps_min")?, env!("CARGO_PKG_VERSION"));
    newer.find(|a| a.get("id").and_then(Value::as_str) == Some(id))
}

pub fn mark_hosts(cat: &mut Value) {
    let Some(apps) = cat.get_mut("apps").and_then(Value::as_array_mut) else { return };
    for a in apps {
        let host = a.get("host").and_then(Value::as_str).map(|h| h.trim().to_ascii_lowercase()).unwrap_or_default();
        let lab = host == "gitlab";
        let Some(r) = a.get("repo").and_then(Value::as_str).map(str::to_string) else { continue };
        if host == "sourceforge" && !is_sourceforge(&r) {
            // The project's short name, or a link to it (any page of the project).
            let repo = repo_from_link(&r).filter(|x| is_sourceforge(x)).unwrap_or_else(|| format!("sourceforge:{}", r.trim().trim_end_matches('/').to_ascii_lowercase()));
            a["repo"] = Value::String(repo);
            continue;
        }
        if host == "forgejo" && !is_forgejo(&r) {
            // "<server>/<owner>/<name>", or a link to the project. The server's name in lowercase,
            // as it's compared with every download's host.
            let r = r.trim().trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('/');
            let r = r.strip_suffix(".git").unwrap_or(r);
            let (server, rest) = r.split_once('/').unwrap_or((r, ""));
            a["repo"] = Value::String(format!("forgejo:{}/{rest}", server.to_ascii_lowercase()));
            continue;
        }
        if lab && !is_gitlab(&r) {
            let r = r.trim().trim_start_matches("https://").trim_start_matches("gitlab.com/").trim_end_matches('/');
            let r = r.strip_suffix(".git").unwrap_or(r);
            a["repo"] = Value::String(format!("gitlab:{r}"));
        }
    }
}

fn github_status_file(dir: &Path, repo: &str) -> PathBuf {
    dir.join("cache/github-repositories").join(format!("{}.json", repo.to_ascii_lowercase().replace('/', "__")))
}

/// What each project's file on disk said, read once per launch: the catalog is put together
/// several times as the window opens, and a file per game each time added up. Written here too
/// when a new answer is saved.
static ARCHIVED_SEEN: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<PathBuf, Option<bool>>>> = std::sync::LazyLock::new(Default::default);

fn github_archived_on_disk(dir: &Path, repo: &str) -> Option<bool> {
    if !repo_ok(repo) || site_only(repo) {
        return None;
    }
    let file = github_status_file(dir, repo);
    if let Some(seen) = ARCHIVED_SEEN.lock().unwrap_or_else(|e| e.into_inner()).get(&file) {
        return *seen;
    }
    let read = load(&file).and_then(|v| v.get("archived")?.as_bool());
    ARCHIVED_SEEN.lock().unwrap_or_else(|e| e.into_inner()).insert(file, read);
    read
}

fn with_known_project_status(dir: &Path, mut cat: Value) -> Value {
    for a in cat.get_mut("apps").and_then(Value::as_array_mut).into_iter().flatten() {
        // Keep fallback provenance: a later release response can supersede this cached flag,
        // while an explicit catalog boolean remains authoritative.
        if a.get("archived").and_then(Value::as_bool).is_none() {
            if let Some(archived) = a.get("repo").and_then(Value::as_str).and_then(|repo| github_archived_on_disk(dir, repo)) {
                a["github_archived"] = Value::Bool(archived);
            }
        }
    }
    cat
}

async fn github_archived(http: &reqwest::Client, dir: &Path, repo: &str, api: &str) -> Option<bool> {
    let read = async {
        let r = http.get(format!("{api}/repos/{repo}")).header("Accept", "application/vnd.github+json").timeout(crate::net::QUICK).send().await.ok()?;
        if !r.status().is_success() {
            return None;
        }
        let v: Value = r.json().await.ok()?;
        if !v.get("full_name").and_then(Value::as_str).map(|name| name.eq_ignore_ascii_case(repo)).unwrap_or(false) {
            return None;
        }
        let archived = v.get("archived")?.as_bool()?;
        let file = github_status_file(dir, repo);
        save(&file, &serde_json::json!({"archived": archived}));
        ARCHIVED_SEEN.lock().unwrap_or_else(|e| e.into_inner()).insert(file, Some(archived));
        Some(archived)
    };
    read.await.or_else(|| github_archived_on_disk(dir, repo))
}

/// Release info straight from GitHub, for when the site can't be reached: GitHub's own list (what
/// gh.php passes on), so installing and updating still work while the site is down. Downloads
/// always come from GitHub anyway.
pub(crate) async fn from_github(http: &reqwest::Client, dir: &Path, repo: &str) -> Result<Fetched, Error> {
    from_github_at(http, dir, repo, "https://api.github.com").await
}

async fn from_github_at(http: &reqwest::Client, dir: &Path, repo: &str, api: &str) -> Result<Fetched, Error> {
    // A GitLab or SourceForge project's releases only come through the site.
    if site_only(repo) {
        return Err(Error::Net("The site couldn't be reached".into()));
    }
    let url = format!("{api}/repos/{repo}/releases?per_page=30");
    // Ask alongside releases so status never adds a second network timeout. A missing/rate-
    // limited metadata answer must not stop the player installing the available release.
    let (release, archived) = tokio::join!(
        crate::net::send(http.get(&url).header("Accept", "application/vnd.github+json").timeout(crate::net::QUICK), &url, true),
        github_archived(http, dir, repo, api)
    );
    let r = release?;
    if !r.status().is_success() {
        return Err(Error::Net(format!("GitHub answered {}", r.status().as_u16())));
    }
    let v: Value = r.json().await?;
    if !v.is_array() {
        return Err(Error::Net("GitHub sent something unexpected".into()));
    }
    let v = keep_stable(http, &url, v, crate::net::QUICK, true).await;
    let file = releases_file(dir, repo);
    save(&file, &v);
    // Not the site's copy: its tag no longer goes with it.
    let _ = std::fs::remove_file(tag_file(&file));
    // Said once each time the launcher runs, so it doesn't crowd a report's newest lines (and the
    // site doesn't take it for the reason a game closed).
    static SAID: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if !SAID.swap(true, std::sync::atomic::Ordering::Relaxed) {
        crate::trail::note(&format!("note: release info comes from GitHub this time (the site was slow or busy), first for {repo}"));
    }
    Ok(Fetched { archived, data: v, offline: false, age: 0 })
}

/// The site's answer, or GitHub's when the site couldn't give one (`fresh`: an old copy on disk
/// isn't good enough, as for an install).
async fn or_github(http: &reqwest::Client, dir: &Path, repo: &str, got: Result<Fetched, Error>, fresh: bool) -> Result<Fetched, Error> {
    match got {
        Ok(f) if !(f.offline && fresh) => Ok(f),
        Ok(f) => Ok(from_github(http, dir, repo).await.unwrap_or(f)),
        // Neither could answer: the copy on disk, however old, rather than nothing (its files are
        // usually still there).
        Err(e) => match from_github(http, dir, repo).await {
            Ok(f) => Ok(f),
            Err(_) => on_disk(&releases_file(dir, repo), Value::is_array).map(|h| Fetched { offline: true, ..h }).ok_or(e),
        },
    }
}

/// A recomp's releases. Used from disk while younger than six hours. `force`: the player asked
/// for it now (installing, updating, adding a repo).
pub async fn releases(http: &reqwest::Client, dir: &Path, repo: &str, force: bool) -> Result<Fetched, Error> {
    if !repo_ok(repo) {
        return Err(Error::Msg("That isn't a GitHub repo".into()));
    }
    let got = cached(http, &releases_url(repo), releases_file(dir, repo), if force { 0 } else { RELEASES_FRESH }, crate::net::QUICK, force, Value::is_array).await;
    let f = or_github(http, dir, repo, got, force).await?;
    Ok(with_gitlab(Some(http), dir, repo, f).await)
}

/// For installing or updating: the player's doing, but a copy from the last `secs` seconds (an
/// update that was just found) is used rather than asking again.
pub async fn releases_within(http: &reqwest::Client, dir: &Path, repo: &str, secs: u64) -> Result<Fetched, Error> {
    if !repo_ok(repo) {
        return Err(Error::Msg("That isn't a GitHub repo".into()));
    }
    let got = cached(http, &releases_url(repo), releases_file(dir, repo), secs, crate::net::QUICK, true, Value::is_array).await;
    let f = or_github(http, dir, repo, got, true).await?;
    Ok(with_gitlab(Some(http), dir, repo, f).await)
}

/// A recomp's releases as kept on disk (any age), without asking anyone.
pub fn releases_on_disk(dir: &Path, repo: &str) -> Option<Fetched> {
    if !repo_ok(repo) {
        return None;
    }
    on_disk(&releases_file(dir, repo), Value::is_array).map(|f| with_gitlab_assets(dir, repo, f))
}

/// Asked again in the background (not the player's doing): a push about a new release.
pub async fn releases_refresh(http: &reqwest::Client, dir: &Path, repo: &str) -> Result<Fetched, Error> {
    if !repo_ok(repo) {
        return Err(Error::Msg("That isn't a GitHub repo".into()));
    }
    let f = cached(http, &releases_url(repo), releases_file(dir, repo), 0, crate::net::QUICK, false, Value::is_array).await?;
    Ok(with_gitlab(Some(http), dir, repo, f).await)
}

/// Where a project answers for one release by its tag. None for GitLab and SourceForge: their
/// releases come only through the site, which has no such question.
fn release_url(repo: &str, tag: &str, github: &str) -> Option<String> {
    let (api, owner, name) = match forgejo_parts(repo) {
        Some((server, owner, name)) => (format!("https://{server}/api/v1"), owner, name),
        None if site_only(repo) => return None,
        None => {
            let (owner, name) = repo.split_once('/')?;
            (github.to_string(), owner, name)
        }
    };
    let mut url = reqwest::Url::parse(&api).ok()?;
    // As one part of the address each, so a tag with a "/" or a "#" in it stays the tag.
    url.path_segments_mut().ok()?.pop_if_empty().extend(["repos", owner, name, "releases", "tags", tag]);
    Some(url.into())
}

/// Asks a project for one release. None only when it answered that it isn't there (404): no
/// connection, a limit or a server error says nothing about the release, so those are errors.
async fn ask_release(http: &reqwest::Client, url: &str, wait: Duration, player: bool) -> Result<Option<Value>, Error> {
    let rb = http.get(url).header("Accept", "application/json").timeout(wait);
    let r = crate::net::send(rb, url, player).await?;
    if r.status().as_u16() == 404 {
        return Ok(None);
    }
    if !r.status().is_success() {
        return Err(Error::Net(format!("{} answered {}", host_of(url).replace("api.github.com", "GitHub"), r.status().as_u16())));
    }
    let v: Value = r.json().await?;
    if !v.get("tag_name").is_some_and(Value::is_string) {
        return Err(Error::Net(format!("{} sent something unexpected", host_of(url))));
    }
    Ok(Some(v))
}

/// Where a release from `its` date belongs in a list that's newest first (`dates`): the update check
/// reads what is newer from the order. Read as moments, because a server can write its own time zone.
/// Last when its date can't be read.
fn place_by_date<'a>(mut dates: impl ExactSizeIterator<Item = Option<&'a str>>, its: Option<&str>) -> usize {
    let moment = |d: Option<&str>| chrono::DateTime::parse_from_rfc3339(d?).ok();
    let last = dates.len();
    let Some(its) = moment(its) else { return last };
    dates.position(|d| moment(d).is_some_and(|d| d < its)).unwrap_or(last)
}

fn published(release: &Value) -> Option<&str> {
    release.get("published_at").and_then(Value::as_str)
}

/// Puts a release in the project's list on disk too, so everything that reads that list (the Updates tab, the
/// scan label, an update started by name) finds the release too. The list stays as old as it was.
fn keep_release(dir: &Path, repo: &str, release: &Value) {
    let file = releases_file(dir, repo);
    let saved = std::fs::metadata(&file).and_then(|m| m.modified());
    let Some(Value::Array(mut list)) = load(&file) else { return };
    if list.iter().any(|r| r.get("tag_name") == release.get("tag_name")) {
        return;
    }
    let at = place_by_date(list.iter().map(published), published(release));
    list.insert(at, release.clone());
    save(&file, &Value::Array(list));
    if let (Ok(at), Ok(f)) = (saved, std::fs::OpenOptions::new().append(true).open(&file)) {
        let _ = f.set_modified(at);
    }
}

/// Whether the project has the release `tag`, and puts it in `rels` when that list lacks it: a list
/// is only the newest 30, and the one the store let out can be older. Nothing is asked when it's
/// there already. False only when the project says it has no such release. `offline`: `rels` is an
/// old copy, because the site couldn't be reached.
pub async fn find_release(http: &reqwest::Client, dir: &Path, repo: &str, rels: &mut Vec<Release>, tag: &str, offline: bool, player: bool) -> Result<bool, Error> {
    find_release_at(http, dir, repo, rels, tag, offline, player, "https://api.github.com").await
}

#[allow(clippy::too_many_arguments)]
async fn find_release_at(http: &reqwest::Client, dir: &Path, repo: &str, rels: &mut Vec<Release>, tag: &str, offline: bool, player: bool, github: &str) -> Result<bool, Error> {
    if rels.iter().any(|r| !r.draft && crate::same_tag(&r.tag_name, tag)) {
        return Ok(true);
    }
    let Some(url) = release_url(repo, tag, github) else {
        // The site's list is all there is to go by, so only one it just gave counts.
        return if offline { Err(Error::Net("The site couldn't be reached".into())) } else { Ok(false) };
    };
    let Some(found) = ask_release(http, &url, crate::net::QUICK, player).await? else { return Ok(false) };
    let mut readable = Value::Array(vec![found.clone()]);
    forgejo_assets(repo, &mut readable);
    // Read before it's kept: one that can't be read would spoil the whole list on disk.
    for r in serde_json::from_value::<Vec<Release>>(readable)? {
        let at = place_by_date(rels.iter().map(|r| r.published_at.as_deref()), r.published_at.as_deref());
        rels.insert(at, r);
    }
    keep_release(dir, repo, &found);
    Ok(true)
}

/// The newest release to install: not a draft, and not a pre-release unless that's all there is.
pub fn latest(rels: &[Release]) -> Option<&Release> {
    rels.iter().find(|r| !r.draft && !r.prerelease).or_else(|| rels.iter().find(|r| !r.draft))
}

/// The release to update an installed one to: the newest stable one, or for a player on a
/// pre-release, the newest of all. Never one older than what they have (a beta of the next
/// version is newer than the last stable one).
pub fn latest_for<'a>(rels: &'a [Release], installed: &str) -> Option<&'a Release> {
    // An imported game's tag can lack the release's "v": it's still the release it's on.
    let cur = rels.iter().find(|r| crate::same_tag(&r.tag_name, installed));
    let pick = if cur.map(|r| r.prerelease).unwrap_or(false) { rels.iter().find(|r| !r.draft) } else { latest(rels) }?;
    if let (Some(c), Some(new), Some(old)) = (cur, pick.published_at.as_deref(), cur.and_then(|r| r.published_at.as_deref())) {
        if new < old {
            return Some(c);
        }
    }
    Some(pick)
}

/// `newest`, or when it has no build for this PC (a pre-release of only the tools the game builds
/// with), the newest release after it that has one: a stable one unless `newest` is a pre-release.
/// Install and the update check both take this one.
pub fn with_build<'a>(rels: &'a [Release], newest: &'a Release, builds: impl Fn(&Release) -> bool) -> Option<&'a Release> {
    if builds(newest) {
        return Some(newest);
    }
    rels.iter().filter(|r| !r.draft && (!r.prerelease || newest.prerelease)).find(|r| builds(r))
}

/// The release to update an installed one to (`latest_for`) that has a build for this PC. The
/// newest with a build can be older than the installed one: then none.
pub fn update_for<'a>(rels: &'a [Release], installed: &str, builds: impl Fn(&Release) -> bool) -> Option<&'a Release> {
    let r = with_build(rels, latest_for(rels, installed)?, builds)?;
    let cur = rels.iter().position(|x| crate::same_tag(&x.tag_name, installed));
    let at = rels.iter().position(|x| std::ptr::eq(x, r));
    let older = matches!((cur, at), (Some(c), Some(i)) if i > c);
    (!older).then_some(r)
}

/// One app's entry in the catalog, by id.
pub fn app<'a>(cat: &'a Value, id: &str) -> Option<&'a Value> {
    cat.get("apps")?.as_array()?.iter().find(|a| a.get("id").and_then(Value::as_str) == Some(id))
}

/// The picture of a kind (cover, hero, logo, icon) a recomp shows from its catalog entry, the same
/// pick as ui/app.js pickArt: the project's own (project_<kind>, the look its developer gave it on
/// their website page) first, else the game's. `game_only` (Show Game Names): the game's only, to
/// match the names. A picture at the same address as developer_avatar is left out: a safety net
/// only, the catalog itself takes old avatar icons out.
pub fn art_url<'a>(entry: &'a Value, kind: &str, game_only: bool) -> &'a str {
    let field = |k: &str| -> &'a str { entry.get(k).and_then(Value::as_str).unwrap_or("") };
    let avatar = field("developer_avatar");
    let not_avatar = |u: &'a str| if u == avatar { "" } else { u };
    let game = not_avatar(field(kind));
    if game_only {
        return game;
    }
    let project = not_avatar(field(&format!("project_{kind}")));
    if project.is_empty() {
        game
    } else {
        project
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_backup_release_keeps_only_checked_files_for_this_pc() {
        let sha = "a".repeat(64);
        let v = serde_json::json!({ "version": "v1.2", "files": [
            { "name": "Game-Windows.zip", "os": "windows", "size": 10, "sha256": sha, "url": "https://recomplauncher.com/api/backup.php?id=x&f=1" },
            { "name": "Game-Linux.tar.gz", "os": "linux", "size": 11, "sha256": sha, "url": "https://recomplauncher.com/api/backup.php?id=x&f=2" },
            { "name": "NoHash.zip", "os": "windows", "size": 1, "sha256": "", "url": "https://recomplauncher.com/x" },
            { "name": "Plain.zip", "os": "windows", "size": 1, "sha256": sha, "url": "http://recomplauncher.com/x" },
            { "name": "Game-Any.zip", "size": 12, "sha256": sha, "url": "https://recomplauncher.com/api/backup.php?id=x&f=3" }
        ] });
        let r = super::backup_release_from(&v, "windows").unwrap();
        assert_eq!(r.tag_name, "v1.2");
        assert_eq!(r.assets.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["Game-Windows.zip", "Game-Any.zip"]);
        assert_eq!(r.assets[0].digest.as_deref(), Some(format!("sha256:{sha}").as_str()));
        assert!(super::backup_release_from(&serde_json::json!({ "version": "v1", "files": [] }), "windows").is_none());
        assert!(super::backup_on(&serde_json::json!({ "backup": true })));
        assert!(!super::backup_on(&serde_json::json!({})));
    }

    fn one_backup_file() -> serde_json::Value {
        serde_json::json!([{ "name": "Game.zip", "os": "windows", "size": 1, "sha256": "a".repeat(64), "url": "https://recomplauncher.com/api/backup.php?id=x&f=1" }])
    }

    #[test]
    fn a_backup_release_is_named_by_its_tag() {
        // The site sends the release's own tag beside its tidy version: installed under the tag, which
        // the catalog, the project's file and our profile are pinned to.
        let both = serde_json::json!({ "version": "1.3.1", "tag": "v1.3.1", "files": one_backup_file() });
        assert_eq!(super::backup_release_from(&both, "windows").unwrap().tag_name, "v1.3.1");
    }

    #[test]
    fn a_backup_release_without_a_tag_is_named_by_its_version() {
        let blank = serde_json::json!({ "version": "1.3.1", "tag": " ", "files": one_backup_file() });
        assert_eq!(super::backup_release_from(&blank, "windows").unwrap().tag_name, "1.3.1");
    }

    #[test]
    fn the_weekly_chart_is_kept_until_the_next_one_comes_out() {
        // 2026-11-14 07:00 UTC is midnight in Phoenix; a minute before is still the 13th there.
        assert_eq!(super::phoenix_today(1_794_639_600), "2026-11-14");
        assert_eq!(super::phoenix_today(1_794_639_540), "2026-11-13");
        assert_eq!(super::phoenix_today(0), "1970-01-01");
        let chart = serde_json::json!({ "ok": true, "entries": [], "next": "2026-11-20" });
        assert_eq!(super::trend_fresh(Some(&chart), "2026-11-14"), 86_400);
        assert_eq!(super::trend_fresh(Some(&chart), "2026-11-20"), 0);
        assert_eq!(super::trend_fresh(Some(&chart), "2026-11-21"), 0);
        assert_eq!(super::trend_fresh(None, "2026-11-14"), 0);
        assert!(super::trend_ok(&chart));
        assert!(!super::trend_ok(&serde_json::json!({ "ok": false, "entries": [] })));
    }

    #[test]
    fn interest_answer_is_a_whole_number() {
        assert!(super::interest_ok(&serde_json::json!({ "ok": true, "n": 3412 })));
        assert!(super::interest_ok(&serde_json::json!({ "ok": true, "n": 0 })));
        assert!(!super::interest_ok(&serde_json::json!({ "ok": false, "error": "Unknown request." })));
        assert!(!super::interest_ok(&serde_json::json!({ "ok": true, "n": "12" })));
        assert!(!super::interest_ok(&serde_json::json!({ "ok": true, "n": -3 })));
    }

    #[test]
    fn interest_count_is_zero_without_one() {
        assert_eq!(super::interest_n(&serde_json::json!({ "ok": true, "n": 3412 })), 3412);
        assert_eq!(super::interest_n(&serde_json::json!({ "ok": true })), 0);
        assert_eq!(super::interest_n(&serde_json::Value::Null), 0);
    }

    #[test]
    fn gitlab_projects() {
        assert_eq!(super::repo_from_link("https://gitlab.com/a/b").as_deref(), Some("gitlab:a/b"));
        assert_eq!(super::repo_from_link("https://gitlab.com/a/b/c.git").as_deref(), Some("gitlab:a/b/c"));
        assert_eq!(super::repo_from_link("gitlab.com/a/b/-/releases").as_deref(), Some("gitlab:a/b"));
        assert_eq!(super::repo_from_link("https://gitlab.com/a/b/-/releases/v1?x=1").as_deref(), Some("gitlab:a/b"));
        assert_eq!(super::repo_from_link("https://gitlab.com/a"), None);
        assert_eq!(super::repo_from_link("https://gitlab.com/a/../b"), None);
        // Releases through the site's gl.php, cached apart from GitHub's.
        assert!(super::releases_url("gitlab:a/b/c").ends_with("/api/gl.php?repo=a%2Fb%2Fc"));
        assert!(super::releases_url("a/b").ends_with("/api/gh.php?repo=a/b"));
        assert!(super::releases_file(std::path::Path::new("d"), "gitlab:a/b").ends_with("gitlab_a__b.json"));
        // Downloads only from the project itself.
        assert!(super::own_download("gitlab:a/b", "https://gitlab.com/a/b/-/releases/v1/downloads/game.zip", None));
        assert!(super::own_download("gitlab:a/b", "https://gitlab.com/a/b/-/package_files/12/download", None));
        assert!(super::own_download("gitlab:a/b", "https://gitlab.com/a/b/uploads/abc/game.zip", None));
        assert!(!super::own_download("gitlab:a/b", "https://gitlab.com/a/other/-/releases/v1/downloads/game.zip", None));
        assert!(!super::own_download("gitlab:a/b", "https://gitlab.com/a/bb/-/releases/v1/downloads/game.zip", None));
        assert!(!super::own_download("gitlab:a/b", "https://gitlab.com/a/b/../c/game.zip", None));
        assert!(!super::own_download("gitlab:a/b", "https://evil.example/a/b/game.zip", None));
        assert!(!super::own_download("gitlab:a/b", "http://gitlab.com/a/b/game.zip", None));
        // GitHub as before.
        assert!(super::own_download("a/b", "https://github.com/a/b/releases/download/v1/x.zip", None));
        // SourceForge: only the project's own files on sourceforge.net, over https.
        assert!(super::own_download("sourceforge:cogbox", "https://sourceforge.net/projects/cogbox/files/0.4.8/COGBox.7z/download", None));
        assert!(!super::own_download("sourceforge:cogbox", "https://sourceforge.net/projects/athelas/files/1.0/A.7z/download", None));
        assert!(!super::own_download("sourceforge:cogbox", "https://sourceforge.net/projects/cogboxx/files/1.0/A.7z/download", None));
        assert!(!super::own_download("sourceforge:cogbox", "http://sourceforge.net/projects/cogbox/files/0.4.8/COGBox.7z/download", None));
        assert!(!super::own_download("sourceforge:cogbox", "https://sourceforge.net:8443/projects/cogbox/files/x.7z/download", None));
        assert!(!super::own_download("sourceforge:cogbox", "https://user@sourceforge.net/projects/cogbox/files/x.7z/download", None));
        assert!(!super::own_download("sourceforge:cogbox", "https://evil.example/projects/cogbox/files/x.7z", None));
        assert!(!super::own_download("sourceforge:cogbox", "https://sourceforge.net/projects/cogbox/files/../../athelas/files/x.7z", None));
        assert!(!super::own_download("sourceforge:cogbox", "https://cogbox.dl.sourceforge.net/project/cogbox/x.7z", None));
        assert_eq!(super::repo_from_link("https://sourceforge.net/projects/cogbox/").as_deref(), Some("sourceforge:cogbox"));
        assert_eq!(super::repo_from_link("sourceforge.net/projects/cogbox/files/0.4.8/").as_deref(), Some("sourceforge:cogbox"));
        assert_eq!(super::repo_from_link("https://sourceforge.net/p/athelas/wiki/Home/").as_deref(), Some("sourceforge:athelas"));
        assert_eq!(super::repo_from_link("https://sourceforge.net/projects/x/"), None);
        assert!(super::releases_url("sourceforge:cogbox").ends_with("/api/sf.php?repo=cogbox"));
        assert!(super::releases_file(std::path::Path::new("d"), "sourceforge:cogbox").ends_with("sourceforge_cogbox.json"));
        assert!(super::repo_ok("sourceforge:co-gbox2") && !super::repo_ok("sourceforge:CogBox") && !super::repo_ok("sourceforge:a/b") && !super::repo_ok("sourceforge:a"));
        let mut cat = serde_json::json!({"apps": [{"id": "cogbox", "host": "sourceforge", "repo": "cogbox"}, {"id": "y", "host": "SourceForge", "repo": "https://sourceforge.net/projects/athelas/"}, {"id": "z", "host": "sourceforge", "repo": "http://www.sourceforge.net/projects/athelas/files/"}, {"id": "w", "host": "sourceforge", "repo": "https://sourceforge.net/p/cogbox/wiki/"}]});
        super::mark_hosts(&mut cat);
        assert_eq!(cat["apps"][0]["repo"], "sourceforge:cogbox");
        assert_eq!(cat["apps"][1]["repo"], "sourceforge:athelas");
        assert_eq!(cat["apps"][2]["repo"], "sourceforge:athelas");
        assert_eq!(cat["apps"][3]["repo"], "sourceforge:cogbox");
        // Entries for newer launchers join only when this one is new enough.
        let mut cat = serde_json::json!({"apps": [{"id": "a"}], "apps_min": [{"min": "0.90.0-beta.27", "apps": [{"id": "cogbox", "host": "sourceforge", "repo": "cogbox"}, {"id": "a", "name": "dup"}]}, {"min": "0.90.0-beta.30", "apps": [{"id": "later"}]}, {"min": 5, "apps": [{"id": "odd"}]}, "junk"]});
        super::take_newer(&mut cat, "0.90.0-beta.27");
        let ids: Vec<&str> = cat["apps"].as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["a", "cogbox"]);
        assert!(cat.get("apps_min").is_none() && cat["apps"][0].get("name").is_none());
        let mut old = serde_json::json!({"apps": [], "apps_min": [{"min": "0.90.0-beta.27", "apps": [{"id": "cogbox"}]}]});
        super::take_newer(&mut old, "0.90.0-beta.26");
        assert!(old["apps"].as_array().unwrap().is_empty());
        let mut rel = serde_json::json!({"apps_min": [{"min": "0.90.0-beta.27", "apps": [{"id": "cogbox"}]}]});
        super::take_newer(&mut rel, "0.90.0");
        assert_eq!(rel["apps"][0]["id"], "cogbox");
        // A catalog entry with "host": "gitlab" gets the launcher's kind of repo; GitHub's don't change.
        let mut cat = serde_json::json!({"apps": [{"id": "x", "host": "gitlab", "repo": "g/s/p"}, {"id": "y", "repo": "o/r"}]});
        super::mark_hosts(&mut cat);
        assert_eq!(cat["apps"][0]["repo"], "gitlab:g/s/p");
        assert_eq!(cat["apps"][1]["repo"], "o/r");
        super::mark_hosts(&mut cat);
        assert_eq!(cat["apps"][0]["repo"], "gitlab:g/s/p");
    }

    #[test]
    fn gitlab_downloads_in_the_release_notes() {
        let body = "**Downloads**\n\n- Windows:\n\n [Power Moon Recomp-0.2.1-windows.zip](/uploads/c2943d662cc803b10ca028c02907c8c5/Power_Moon_Recomp-0.2.1-windows.zip)\n- Linux:\n\n [Power Moon Recomp-0.2.1-linux-x86_64.AppImage](/uploads/de58d1e7804bf4126901bf9dcbd42b78/Power_Moon_Recomp-0.2.1-linux-x86_64.AppImage)\n![shot](/uploads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/shot.png)\n[other](https://gitlab.com/someone/else/uploads/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/x-windows.zip)\n\nSHA-256\n\n```\nb14f6b7acdfa06915f383a9edaabd041e336e8a89f5e1a367615a3fae4837f44 Power Moon Recomp-0.2.1-windows.zip\n```";
        let mut v = serde_json::json!([{"tag_name": "v0.2.1", "body": body, "assets": [], "project_id": 88379810}, {"tag_name": "v0.2.0", "body": body, "project_id": 88379810, "assets": [{"name": "kept.zip", "size": 1, "browser_download_url": "https://gitlab.com/g/p/-/releases/v0.2.0/downloads/kept.zip"}]}]);
        super::gitlab_assets("gitlab:g/p", &mut v);
        let a = v[0]["assets"].as_array().unwrap();
        assert_eq!(a.len(), 2);
        assert_eq!(a[0]["name"], "Power_Moon_Recomp-0.2.1-windows.zip");
        assert_eq!(a[0]["browser_download_url"], "https://gitlab.com/-/project/88379810/uploads/c2943d662cc803b10ca028c02907c8c5/Power_Moon_Recomp-0.2.1-windows.zip");
        assert_eq!(a[0]["digest"], "sha256:b14f6b7acdfa06915f383a9edaabd041e336e8a89f5e1a367615a3fae4837f44");
        assert_eq!(a[1]["name"], "Power_Moon_Recomp-0.2.1-linux-x86_64.AppImage");
        assert!(a[1]["digest"].is_null());
        assert!(a.iter().all(|x| super::own_download("gitlab:g/p", x["browser_download_url"].as_str().unwrap(), Some(88379810))));
        // Only this project's number.
        assert!(!super::own_download("gitlab:g/p", "https://gitlab.com/-/project/1/uploads/c2943d662cc803b10ca028c02907c8c5/x.zip", Some(88379810)));
        assert!(!super::own_download("gitlab:g/p", "https://gitlab.com/-/project/88379810/uploads/c2943d662cc803b10ca028c02907c8c5/x.zip", None));
        // A release with its own assets keeps them.
        assert_eq!(v[1]["assets"].as_array().unwrap().len(), 1);
        // The picker finds the Windows build.
        let rels: Vec<super::Release> = serde_json::from_value(v).unwrap();
        assert_eq!(crate::assets::pick(&rels[0].assets, "windows", "x64", None).map(|a| a.name.as_str()), Some("Power_Moon_Recomp-0.2.1-windows.zip"));
        assert_eq!(super::percent_decode("Game%20One%2B.zip"), "Game One+.zip");
        // The number kept on disk fills a list the site sent without one.
        let d = std::env::temp_dir().join(format!("rl-glid-{}", std::process::id()));
        let _ = std::fs::create_dir_all(d.join("cache"));
        super::save(&super::project_ids_file(&d), &serde_json::json!({"g/p": 88379810}));
        let f = super::Fetched { archived: None, data: serde_json::json!([{"tag_name": "v1", "body": body, "assets": []}]), offline: false, age: 0 };
        let f = super::with_gitlab_assets(&d, "gitlab:g/p", f);
        assert_eq!(f.data[0]["project_id"], 88379810);
        assert_eq!(f.data[0]["assets"].as_array().unwrap().len(), 2);
        let _ = std::fs::remove_dir_all(&d);
        // Without the project's number there's no address that works: left as it is.
        let mut n = serde_json::json!([{"tag_name": "v1", "body": body, "assets": []}]);
        super::gitlab_assets("gitlab:g/p", &mut n);
        assert!(n[0]["assets"].as_array().unwrap().is_empty());
        assert_eq!(super::percent_decode("50%"), "50%");
        // GitHub's lists aren't touched.
        let mut g = serde_json::json!([{"tag_name": "v1", "body": body, "assets": []}]);
        super::gitlab_assets("o/r", &mut g);
        assert!(g[0]["assets"].as_array().unwrap().is_empty());
    }

    #[test]
    fn github_links() {
        assert_eq!(super::repo_from_link("https://github.com/danielgomesvieira2000/burnout3-pc").as_deref(), Some("danielgomesvieira2000/burnout3-pc"));
        assert_eq!(super::repo_from_link("github.com/a/b.git").as_deref(), Some("a/b"));
        assert_eq!(super::repo_from_link("https://github.com/a/b/releases/tag/v1").as_deref(), Some("a/b"));
        assert_eq!(super::repo_from_link("a/b").as_deref(), Some("a/b"));
        assert_eq!(super::repo_from_link("https://gitlab.com/a/b").as_deref(), Some("gitlab:a/b"));
        assert_eq!(super::repo_from_link("https://codeberg.org/a/b"), None);
        assert_eq!(super::name_from_repo("x/burnout3-pc"), "Burnout3 PC");
        assert_eq!(super::name_from_repo("x/gt3_revisited"), "Gt3 Revisited");
    }

    use super::*;

    #[test]
    fn a_recomp_shows_its_project_art_first() {
        let a = serde_json::json!({ "icon": "/game.png", "project_icon": "/project.png" });
        assert_eq!(art_url(&a, "icon", false), "/project.png");
    }

    #[test]
    fn missing_project_art_falls_back_to_the_games() {
        let a = serde_json::json!({ "cover": "/game.jpg", "project_cover": "", "hero": "/hero.jpg" });
        assert_eq!(art_url(&a, "cover", false), "/game.jpg");
        assert_eq!(art_url(&a, "hero", false), "/hero.jpg");
        assert_eq!(art_url(&a, "logo", false), "");
    }

    #[test]
    fn show_game_names_shows_the_games_art_only() {
        let a = serde_json::json!({ "cover": "/game.jpg", "project_cover": "/project.jpg" });
        assert_eq!(art_url(&a, "cover", true), "/game.jpg");
    }

    #[test]
    fn the_developers_picture_is_never_a_recomps_icon() {
        let a = serde_json::json!({ "icon": "https://avatars.example/dev.png", "project_icon": "https://avatars.example/dev.png", "developer_avatar": "https://avatars.example/dev.png" });
        assert_eq!(art_url(&a, "icon", false), "");
        assert_eq!(art_url(&a, "icon", true), "");
    }

    #[test]
    fn a_forgejo_entry_gets_its_repo_the_launchers_way() {
        let mut cat = serde_json::json!({"apps": [
            {"id": "a", "host": "forgejo", "repo": "Git.Example.dev/Studio/Hopper"},
            {"id": "b", "host": "Forgejo", "repo": "https://git.example.dev/Studio/Hopper.git/"},
            {"id": "c", "host": "forgejo", "repo": "forgejo:git.example.dev/Studio/Hopper"},
        ]});
        mark_hosts(&mut cat);
        for i in 0..3 {
            assert_eq!(cat["apps"][i]["repo"], "forgejo:git.example.dev/Studio/Hopper");
        }
    }

    #[test]
    fn a_forgejo_repo_names_one_project_on_a_public_server() {
        assert!(repo_ok("forgejo:git.example.dev/Studio/Hopper"));
        assert!(repo_ok("forgejo:code.my-site.org/a-b/c.d_e"));
        assert!(!repo_ok("forgejo:192.168.1.20/Studio/Hopper"));
        assert!(!repo_ok("forgejo:localhost/Studio/Hopper"));
        assert!(!repo_ok("forgejo:git.example.dev:3000/Studio/Hopper"));
        assert!(!repo_ok("forgejo:Git.Example.dev/Studio/Hopper"));
        assert!(!repo_ok("forgejo:git.example.dev/Studio"));
        assert!(!repo_ok("forgejo:git.example.dev/Studio/Hopper/extra"));
        assert!(!repo_ok("forgejo:git.example.dev/../Hopper"));
        assert!(!repo_ok("forgejo:user@git.example.dev/Studio/Hopper"));
        assert!(!repo_ok("forgejo:-git.example.dev/Studio/Hopper"));
    }

    #[test]
    fn a_forgejo_projects_releases_come_from_its_own_server() {
        let repo = "forgejo:git.example.dev/Studio/Hopper";
        assert_eq!(releases_url(repo), "https://git.example.dev/api/v1/repos/Studio/Hopper/releases?limit=30");
        assert_eq!(forgejo_parts(repo), Some(("git.example.dev", "Studio", "Hopper")));
        assert_eq!(host_path(repo), "Studio/Hopper");
        assert!(site_only(repo) && is_forgejo(repo) && !is_gitlab(repo) && !is_sourceforge(repo));
        assert!(releases_file(Path::new("d"), repo).ends_with("forgejo_git.example.dev__Studio__Hopper.json"));
        // GitHub's, GitLab's and SourceForge's stay as they were.
        assert!(releases_url("owner/game").ends_with("/api/gh.php?repo=owner/game"));
        assert!(releases_url("gitlab:group/game").ends_with("/api/gl.php?repo=group%2Fgame"));
        assert!(!site_only("owner/game") && !is_forgejo("owner/game") && !is_forgejo("gitlab:group/game"));
    }

    #[test]
    fn a_forgejo_projects_files_come_only_from_its_server() {
        let repo = "forgejo:git.example.dev/Studio/Hopper";
        let ok = |u: &str| own_download(repo, u, None);
        assert!(ok("https://git.example.dev/Studio/Hopper/releases/download/nightly-2/Hopper-x86_64.AppImage"));
        assert!(ok("https://git.example.dev/studio/hopper/releases/download/nightly-2/Hopper-x86_64.AppImage"));
        assert!(ok("https://git.example.dev/attachments/0b5c2c3e-1d2f-4a51-9d7e-2d6b1c1f0a11"));
        assert!(!ok("https://github.com/Studio/Hopper/releases/download/nightly-2/Hopper-x86_64.AppImage"));
        assert!(!ok("https://other.example.dev/Studio/Hopper/releases/download/nightly-2/x.zip"));
        assert!(!ok("https://git.example.dev.evil.example/Studio/Hopper/releases/download/nightly-2/x.zip"));
        assert!(!ok("http://git.example.dev/Studio/Hopper/releases/download/nightly-2/x.zip"));
        assert!(!ok("https://git.example.dev:8443/Studio/Hopper/releases/download/nightly-2/x.zip"));
        assert!(!ok("https://user@git.example.dev/Studio/Hopper/releases/download/nightly-2/x.zip"));
        assert!(!ok("https://git.example.dev/Other/Project/releases/download/v1/x.zip"));
        assert!(!ok("https://git.example.dev/Studio/Hopper/../../Other/Project/x.zip"));
    }

    /// Two nightlies and a release candidate, as a Forgejo server lists them.
    const FORGEJO_RELEASES: &str = r#"[
        {"id": 3, "tag_name": "nightly-2-bbb", "name": "Hopper nightly-2-bbb", "body": "Nightly build", "draft": false, "prerelease": true,
         "published_at": "2026-11-13T17:13:35Z", "html_url": "https://git.example.dev/Studio/Hopper/releases/tag/nightly-2-bbb",
         "url": "https://git.example.dev/api/v1/repos/Studio/Hopper/releases/3",
         "assets": [
            {"id": 31, "name": "Hopper-nightly-2-bbb-x86_64.AppImage", "size": 98662904, "download_count": 426, "uuid": "u31", "type": "attachment",
             "browser_download_url": "https://git.example.dev/Studio/Hopper/releases/download/nightly-2-bbb/Hopper-nightly-2-bbb-x86_64.AppImage"},
            {"id": 32, "name": "HopperBuilder-nightly-2-bbb-windows-x64.zip", "size": 42018777, "download_count": 1217, "uuid": "u32", "type": "attachment",
             "browser_download_url": "https://git.example.dev/Studio/Hopper/releases/download/nightly-2-bbb/HopperBuilder-nightly-2-bbb-windows-x64.zip",
             "url": "https://api.github.com/repos/Studio/Hopper/releases/assets/32"},
            {"id": 33, "name": "SHA256SUMS", "size": 300, "download_count": 4, "uuid": "u33", "type": "attachment",
             "browser_download_url": "https://git.example.dev/Studio/Hopper/releases/download/nightly-2-bbb/SHA256SUMS"}
         ]},
        {"id": 2, "tag_name": "nightly-1-aaa", "name": "Hopper nightly-1-aaa", "body": "", "draft": false, "prerelease": true,
         "published_at": "2026-11-12T10:00:00Z",
         "assets": [
            {"id": 21, "name": "HopperBuilder-nightly-1-aaa-windows-x64.zip", "size": 42000000, "download_count": 9, "uuid": "u21", "type": "attachment",
             "browser_download_url": "https://git.example.dev/Studio/Hopper/releases/download/nightly-1-aaa/HopperBuilder-nightly-1-aaa-windows-x64.zip"}
         ]},
        {"id": 1, "tag_name": "v3.0.0-rc.1", "name": "Hopper v3.0.0-rc.1", "body": "", "draft": false, "prerelease": true,
         "published_at": "2026-11-01T10:00:00Z", "assets": []}
    ]"#;

    #[test]
    fn a_forgejo_release_list_reads_like_githubs() {
        let repo = "forgejo:git.example.dev/Studio/Hopper";
        let mut v: Value = serde_json::from_str(FORGEJO_RELEASES).unwrap();
        forgejo_assets(repo, &mut v);
        let rels: Vec<Release> = serde_json::from_value(v).unwrap();
        assert_eq!(rels.len(), 3);
        assert_eq!(rels[0].assets.len(), 3);
        assert_eq!(rels[0].assets[1].size, 42018777);
        // Only pre-releases: the newest of them, as for a GitHub project with no full release.
        assert_eq!(latest(&rels).unwrap().tag_name, "nightly-2-bbb");
        assert_eq!(latest_for(&rels, "nightly-1-aaa").unwrap().tag_name, "nightly-2-bbb");
        let win = crate::assets::pick(&rels[0].assets, "windows", "x64", Some("HopperBuilder-*-windows-x64.zip")).unwrap();
        assert_eq!(win.name, "HopperBuilder-nightly-2-bbb-windows-x64.zip");
        let linux = crate::assets::pick(&rels[0].assets, "linux", "x64", Some("Hopper-*-x86_64.AppImage")).unwrap();
        assert_eq!(linux.name, "Hopper-nightly-2-bbb-x86_64.AppImage");
        assert!(crate::assets::pick(&rels[0].assets, "macos", "arm64", None).is_none());
        assert!(own_download(repo, &win.browser_download_url, None) && own_download(repo, &linux.browser_download_url, None));
    }

    #[test]
    fn a_forgejo_file_has_no_second_address_to_download_from() {
        let mut v: Value = serde_json::from_str(FORGEJO_RELEASES).unwrap();
        forgejo_assets("forgejo:git.example.dev/Studio/Hopper", &mut v);
        let rels: Vec<Release> = serde_json::from_value(v).unwrap();
        assert!(rels.iter().flat_map(|r| &r.assets).all(|a| a.url.is_none()));
        // A GitHub list keeps its API addresses (the downloader's second way in).
        let mut gh: Value = serde_json::from_str(FORGEJO_RELEASES).unwrap();
        forgejo_assets("owner/game", &mut gh);
        assert!(gh[0]["assets"][1]["url"].is_string());
    }

    #[test]
    fn a_forgejo_entry_waits_for_the_launcher_version_the_catalog_names() {
        let entry = serde_json::json!({"id": "hopper", "host": "forgejo", "repo": "git.example.dev/Studio/Hopper"});
        let mut cat = serde_json::json!({"apps": [], "apps_min": [{"min": "99.0.0", "apps": [entry]}]});
        take_newer(&mut cat, "0.90.0-beta.43");
        assert!(cat["apps"].as_array().unwrap().is_empty());
        let mut lowered = serde_json::json!({"apps": [], "apps_min": [{"min": "0.90.0-beta.43", "apps": [entry]}]});
        take_newer(&mut lowered, "0.90.0-beta.43");
        mark_hosts(&mut lowered);
        assert_eq!(lowered["apps"][0]["repo"], "forgejo:git.example.dev/Studio/Hopper");
    }

    /// A one-answer server on this PC: the request it got, and the answer it gave.
    fn answer_once(status: &str, body: &'static str) -> (String, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", l.local_addr().unwrap());
        let status = status.to_string();
        let seen = std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = c.read(&mut buf).unwrap_or(0);
            let resp = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let _ = c.write_all(resp.as_bytes());
            String::from_utf8_lossy(&buf[..n]).to_lowercase()
        });
        (origin, seen)
    }

    #[test]
    fn a_link_to_another_server_is_read_as_host_owner_and_name() {
        let got = |s: &str| forgejo_from_link(s).map(|(h, o, n)| format!("{h} {o} {n}"));
        assert_eq!(got("https://Git.Example.dev/Studio/Hopper").as_deref(), Some("git.example.dev Studio Hopper"));
        assert_eq!(got("https://git.example.dev/Studio/Hopper/releases").as_deref(), Some("git.example.dev Studio Hopper"));
        assert_eq!(got("https://git.example.dev/Studio/Hopper.git/").as_deref(), Some("git.example.dev Studio Hopper"));
        assert_eq!(got("http://git.example.dev/Studio/Hopper?tab=readme").as_deref(), Some("git.example.dev Studio Hopper"));
        // Not one: no project in it, GitHub's or GitLab's, a machine on the local network, no scheme.
        assert_eq!(got("https://www.example.com"), None);
        assert_eq!(got("https://example.com/news"), None);
        assert_eq!(got("https://github.com/Studio/Hopper"), None);
        assert_eq!(got("https://gitlab.com/Studio/Hopper"), None);
        assert_eq!(got("https://192.168.1.20/Studio/Hopper"), None);
        assert_eq!(got("https://localhost/Studio/Hopper"), None);
        assert_eq!(got("git.example.dev/Studio/Hopper"), None);
    }

    #[test]
    fn every_kind_of_project_has_its_own_page() {
        assert_eq!(repo_home("forgejo:git.example.dev/Studio/Hopper"), "https://git.example.dev/Studio/Hopper");
        assert_eq!(repo_home("gitlab:group/sub/game"), "https://gitlab.com/group/sub/game");
        assert_eq!(repo_home("sourceforge:gamebox"), "https://sourceforge.net/projects/gamebox");
        assert_eq!(repo_home("owner/game"), "https://github.com/owner/game");
    }

    #[test]
    fn a_server_that_answered_is_known_for_the_rest_of_the_session() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        FORGEJO_SERVERS.lock().unwrap().push("code.known-test.dev".into());
        // Answered from memory: nothing is asked (there's no such server).
        assert!(rt.block_on(forgejo_server(&reqwest::Client::new(), "code.known-test.dev")));
        // Never a machine on the player's network, known or not.
        FORGEJO_SERVERS.lock().unwrap().push("10.0.0.5".into());
        assert!(!rt.block_on(forgejo_server(&reqwest::Client::new(), "10.0.0.5")));
    }

    #[test]
    fn a_forgejo_server_says_its_version() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let http = reqwest::Client::new();
        let (origin, seen) = answer_once("200 OK", r#"{"version":"11.0.1+gitea-1.22.0"}"#);
        assert!(rt.block_on(forgejo_version(&http, &format!("{origin}/api/v1/version"))));
        let req = seen.join().unwrap();
        assert!(!req.contains("authorization") && !req.contains("cookie"), "{req}");
        let (origin, seen) = answer_once("200 OK", r#"<html>A shop</html>"#);
        assert!(!rt.block_on(forgejo_version(&http, &format!("{origin}/api/v1/version"))));
        seen.join().unwrap();
        let (origin, seen) = answer_once("404 Not Found", r#"{"message":"not found"}"#);
        assert!(!rt.block_on(forgejo_version(&http, &format!("{origin}/api/v1/version"))));
        seen.join().unwrap();
    }

    /// Longshot's case: 30 and more nightlies since the last stable release. The list keeps the
    /// newest 30 and gets that stable release added at the end, read from the pages after them.
    #[test]
    fn a_stable_release_past_the_newest_30_is_kept() {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", l.local_addr().unwrap());
        let page = |from: usize, n: usize, stable: Option<&str>| {
            let mut v: Vec<Value> = (0..n).map(|i| serde_json::json!({"tag_name": format!("nightly-{}", from - i), "prerelease": true, "draft": false})).collect();
            if let Some(t) = stable {
                v.push(serde_json::json!({"tag_name": "v9-draft", "prerelease": false, "draft": true}));
                v.push(serde_json::json!({"tag_name": t, "prerelease": false, "draft": false}));
                v.push(serde_json::json!({"tag_name": "v3.1.1", "prerelease": false, "draft": false}));
            }
            Value::Array(v).to_string()
        };
        let pages = [page(1077, 30, None), page(1047, 30, None), page(1017, 5, Some("v3.2.0"))];
        let seen = std::thread::spawn(move || {
            let mut asked = Vec::new();
            for _ in 0..3 {
                let (mut c, _) = l.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = c.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or("").to_string();
                let at = if req.contains("page=3") { 2 } else if req.contains("page=2") { 1 } else { 0 };
                let body = &pages[at];
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = c.write_all(resp.as_bytes());
                asked.push(req);
            }
            asked
        });
        let dir = std::env::temp_dir().join(format!("rl-keep-stable-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let url = forgejo_releases_url(&origin, "MagicBeanDev", "Longshot");
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let f = rt.block_on(cached(&reqwest::Client::new(), &url, dir.join("r.json"), 0, Duration::from_secs(5), true, Value::is_array)).unwrap();
        let asked = seen.join().unwrap();
        assert_eq!(asked.len(), 3, "{asked:?}");
        assert!(asked[1].contains("releases?limit=30&page=2") && asked[2].contains("releases?limit=30&page=3"), "{asked:?}");
        let list = f.data.as_array().unwrap();
        assert_eq!(list.len(), 31);
        assert_eq!(list[0]["tag_name"], "nightly-1077");
        assert_eq!(list[30]["tag_name"], "v3.2.0");
        // Kept on disk that way too, so the list read from there has it.
        assert_eq!(on_disk(&dir.join("r.json"), Value::is_array).unwrap().data.as_array().unwrap().len(), 31);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_forgejo_release_list_is_asked_for_with_no_token() {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", l.local_addr().unwrap());
        let seen = std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = c.read(&mut buf).unwrap_or(0);
            let body = FORGEJO_RELEASES;
            let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let _ = c.write_all(resp.as_bytes());
            String::from_utf8_lossy(&buf[..n]).to_lowercase()
        });
        let dir = std::env::temp_dir().join(format!("rl-forgejo-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let url = forgejo_releases_url(&origin, "Studio", "Hopper");
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let f = rt.block_on(cached(&reqwest::Client::new(), &url, dir.join("r.json"), 0, Duration::from_secs(5), true, Value::is_array)).unwrap();
        let req = seen.join().unwrap();
        assert!(req.starts_with("get /api/v1/repos/studio/hopper/releases?limit=30 http/1.1"), "{req}");
        assert!(!req.contains("authorization") && !req.contains("token") && !req.contains("cookie"), "{req}");
        assert_eq!(f.data[0]["tag_name"], "nightly-2-bbb");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn repos() {
        assert!(repo_ok("Zelda64Recomp/Zelda64Recomp"));
        assert!(repo_ok("a-b/c.d_e"));
        assert!(!repo_ok("a/b/c"));
        assert!(!repo_ok("../etc"));
        assert!(!repo_ok("a/.."));
        assert!(!repo_ok("a/b?x=1"));
    }

    /// A tiny site: the list with an ETag, and a 304 when asked with that ETag.
    fn tiny_site() -> (String, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        use std::io::{Read, Write};
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = format!("http://{}", l.local_addr().unwrap());
        let full = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let f2 = full.clone();
        std::thread::spawn(move || {
            for c in l.incoming().flatten().take(4) {
                let mut c = c;
                let mut buf = [0u8; 4096];
                let n = c.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                let resp = if req.contains("if-none-match: w/\"v1\"") {
                    "HTTP/1.1 304 Not Modified\r\nETag: W/\"v1\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
                } else {
                    f2.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    let body = r#"{"apps":[{"id":"a"}]}"#;
                    format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nETag: W/\"v1\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                };
                let _ = c.write_all(resp.as_bytes());
            }
        });
        (addr, full)
    }

    #[test]
    fn unchanged_list_comes_back_as_304() {
        let (site, full) = tiny_site();
        let dir = std::env::temp_dir().join(format!("rl-etag-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let file = dir.join("list.json");
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let http = reqwest::Client::new();
        let url = format!("{site}/pc-catalog.json");
        let first = rt.block_on(cached(&http, &url, file.clone(), 0, Duration::from_secs(5), true, list_ok)).unwrap();
        assert_eq!(first.data["apps"][0]["id"], "a");
        assert!(tag_file(&file).is_file());
        // Asked again: only if it changed. It didn't, so the copy on disk is used and is fresh.
        let again = rt.block_on(cached(&http, &url, file.clone(), 0, Duration::from_secs(5), true, list_ok)).unwrap();
        assert_eq!(again.data["apps"][0]["id"], "a");
        assert!(!again.offline);
        assert_eq!(full.load(std::sync::atomic::Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn android_list_for_testers_only() {
        use std::io::{Read, Write};
        // A site that keeps the Android list from anyone without a tester's sign-in.
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let site = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            for c in l.incoming().flatten().take(3) {
                let mut c = c;
                let mut buf = [0u8; 4096];
                let n = c.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                let resp = if req.contains("x-rl-token: tester") {
                    let body = r#"{"apps":[{"id":"a","assets":{"android":"a.apk"}}],"platform":"android"}"#;
                    format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                } else {
                    "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
                };
                let _ = c.write_all(resp.as_bytes());
            }
        });
        let dir = std::env::temp_dir().join(format!("rl-android-list-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let http = reqwest::Client::new();
        let url = format!("{site}{ANDROID_LIST}");
        let ask = |token: Option<&str>| rt.block_on(cached_as(&http, &url, dir.join("list.json"), 0, Duration::from_secs(5), true, list_ok, token));
        let msg = |r: Result<Fetched, Error>| match r { Err(Error::Msg(m)) => m, other => panic!("expected a message, got {:?}", other.map(|f| f.data)) };
        assert_eq!(msg(ask(None)), SIGN_IN_TESTER);
        assert_eq!(msg(ask(Some("someone"))), NOT_TESTER);
        let ok = ask(Some("tester")).unwrap();
        assert_eq!(ok.data["apps"][0]["assets"]["android"], "a.apk");
        // The PC launcher reads the PC list, with no sign-in sent.
        assert!(list_url().ends_with("/pc-catalog.json"));
        assert!(list_token(&dir).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn android_games_read_as_their_android_app() {
        // Each game's release and version are its APK's.
        let v = android_view(serde_json::json!({ "apps": [
            { "id": "a", "tag": "v2.0", "version": "2.0", "android_tag": "v1.9-android", "android_version": "1.9" },
            { "id": "b", "tag": "v1", "version": "1" } ],
            "apps_min": [{ "id": "c", "tag": "", "android_tag": "c1" }] }));
        assert_eq!((v["apps"][0]["tag"].as_str(), v["apps"][0]["version"].as_str()), (Some("v1.9-android"), Some("1.9")));
        assert_eq!((v["apps"][1]["tag"].as_str(), v["apps"][1]["version"].as_str()), (Some("v1"), Some("1")));
        assert_eq!(v["apps_min"][0]["tag"], "c1");
        // The APK's size, and the release's number when the APK's own version name is out of step.
        let v = android_view(serde_json::json!({ "apps": [
            { "id": "s", "tag": "v1.6", "version": "1.6", "size": "8 MB", "android_tag": "v1.6", "android_version": "0.1.0-spike", "android_size": "124 MB" },
            { "id": "r", "tag": "nightly", "version": "2.1", "android_tag": "nightly", "android_version": "2.1" },
            { "id": "n", "tag": "v3.0", "version": "3.0", "android_tag": "v3.0", "android_version": "" },
            { "id": "p", "tag": "v3.0", "version": "3.0", "size": "40 MB" } ] }));
        assert_eq!((v["apps"][0]["version"].as_str(), v["apps"][0]["size"].as_str()), (Some("1.6"), Some("124 MB")));
        assert_eq!(v["apps"][1]["version"], "2.1");
        assert_eq!(v["apps"][2]["version"], "3.0");
        assert_eq!((v["apps"][3]["version"].as_str(), v["apps"][3]["size"].as_str()), (Some("3.0"), Some("40 MB")));
        // The APK the pattern names, never another file.
        let a = |n: &str| Asset { name: n.into(), size: 1, digest: None, browser_download_url: format!("https://x/{n}"), url: None };
        let files = [a("Game-1.9-windows.zip"), a("Game-1.9-arm64.apk"), a("Game-1.9-x86.apk")];
        assert_eq!(android_asset(&files, "Game-*-arm64.apk").map(|x| x.name.as_str()), Some("Game-1.9-arm64.apk"));
        assert!(android_asset(&files, "Game-*-windows.zip").is_none());
        // The downloaded app against the list: package and signing certificate.
        let read = serde_json::json!({ "pkg": "com.dev.game", "sigs": "AB12,cd34" });
        assert_eq!(apk_mismatch(&read, "com.dev.game", "ab12"), None);
        assert_eq!(apk_mismatch(&read, "com.dev.game", "CD34"), None);
        assert_eq!(apk_mismatch(&read, "", ""), None);
        assert!(apk_mismatch(&read, "com.other", "ab12").is_some());
        assert!(apk_mismatch(&read, "com.dev.game", "ffff").is_some());
        // No signer read: still turned down, and the note says why.
        let unread = serde_json::json!({ "pkg": "com.dev.game", "sigs": "" });
        assert_eq!(apk_mismatch(&unread, "com.dev.game", "ab12").as_deref(), Some("Android didn't say who signed the file, the list says ab12"));
        assert_eq!(apk_mismatch(&unread, "com.dev.game", ""), None);
    }

    #[test]
    fn android_games_this_phone_cant_run() {
        let abis = vec!["arm64-v8a".to_string(), "armeabi-v7a".to_string()];
        let game = |min: i64, made: Value| serde_json::json!({ "id": "g", "android_min_sdk": min, "android_abis": made });
        // An app for Android 11 on an Android 10 phone (the Galaxy S9 report), and on Android 11.
        assert_eq!(android_needs(&game(30, serde_json::json!(["arm64-v8a"])), 29, &abis), Some(serde_json::json!({ "android": "11" })));
        assert_eq!(android_needs(&game(30, serde_json::json!(["arm64-v8a"])), 30, &abis), None);
        // No native code, or code for one of the phone's processor types: fine. Only x86: not.
        assert_eq!(android_needs(&game(24, serde_json::json!([])), 29, &abis), None);
        assert_eq!(android_needs(&game(24, serde_json::json!(["armeabi-v7a"])), 29, &abis), None);
        assert_eq!(android_needs(&game(24, serde_json::json!(["x86_64"])), 29, &abis), Some(serde_json::json!({ "abi": true })));
        // Not known (an old list, or Android didn't say): nothing is held back.
        assert_eq!(android_needs(&serde_json::json!({ "id": "g" }), 29, &abis), None);
        assert_eq!(android_needs(&game(30, serde_json::json!(["x86_64"])), 0, &[]), None);
        // Names players know.
        assert_eq!((android_name(29), android_name(32), android_name(33), android_name(36), android_name(21)), ("10".into(), "12L".into(), "13".into(), "16".into(), "5.0".into()));
        // Marked on the list, and taken off again once the phone can (an Android update).
        let mut cat = serde_json::json!({ "apps": [game(30, serde_json::json!([])), game(21, serde_json::json!([]))], "apps_min": [game(31, serde_json::json!([]))] });
        mark_fit(&mut cat, 29, &abis);
        assert_eq!(cat["apps"][0]["android_needs"]["android"], "11");
        assert!(cat["apps"][1].get("android_needs").is_none());
        assert_eq!(cat["apps_min"][0]["android_needs"]["android"], "12");
        mark_fit(&mut cat, 34, &abis);
        assert!(cat["apps"][0].get("android_needs").is_none());
    }

    fn site_scores(game: Value) -> Value {
        serde_json::json!({ "ok": true, "pc": { "g": game } })
    }

    #[test]
    fn shown_score_is_from_the_reports_the_site_says() {
        let s = shown_scores(&site_scores(serde_json::json!({ "score": 90, "score_n": 21, "score_version": "1.2", "score_verdicts": { "runs": 16, "issues": 5, "broken": 0 }, "all": 93, "n": 170, "verdicts": { "runs": 148, "issues": 21, "broken": 1 }, "cur": { "version": "1.2", "score": 90, "n": 21, "verdicts": { "runs": 16, "issues": 5, "broken": 0 } } })));
        assert_eq!((s["g"]["score"].as_u64(), s["g"]["n"].as_u64(), s["g"]["version"].as_str()), (Some(90), Some(21), Some("1.2")));
        assert_eq!(s["g"]["verdicts"], serde_json::json!({ "runs": 16, "issues": 5, "broken": 0 }));
        assert_eq!((s["g"]["all"]["score"].as_u64(), s["g"]["all"]["n"].as_u64()), (Some(93), Some(170)));
        assert_eq!(s["g"]["cur"]["n"].as_u64(), Some(21));
    }

    #[test]
    fn shown_score_is_every_versions_when_the_site_says_so() {
        let s = shown_scores(&site_scores(serde_json::json!({ "score": 93, "score_n": 6, "score_version": "", "all": 93, "n": 6, "verdicts": { "runs": 6 }, "cur": { "version": "0.0.9", "score": 95, "n": 1, "verdicts": { "runs": 1 } } })));
        assert_eq!((s["g"]["score"].as_u64(), s["g"]["n"].as_u64(), s["g"]["version"].as_str()), (Some(93), Some(6), Some("")));
        assert_eq!(s["g"]["cur"]["n"].as_u64(), Some(1));
    }

    #[test]
    fn shown_score_from_a_site_before_score_n_has_every_report_and_no_version() {
        // The launcher doesn't pick between every version's and the release's: the site does.
        let s = shown_scores(&site_scores(serde_json::json!({ "score": 90, "all": 93, "n": 170, "verdicts": { "runs": 148, "issues": 21, "broken": 1 }, "cur": { "version": "1.2", "score": 90, "n": 21 } })));
        assert_eq!((s["g"]["score"].as_u64(), s["g"]["n"].as_u64(), s["g"]["version"].as_str()), (Some(90), Some(170), Some("")));
        assert_eq!(s["g"]["verdicts"], serde_json::json!({ "runs": 148, "issues": 21, "broken": 1 }));
    }

    #[test]
    fn plays_great_is_80_or_more_from_5_reviews_or_more() {
        let great = |score: u64, n: u64| shown_scores(&site_scores(serde_json::json!({ "score": score, "n": n })))["g"]["great"].clone();
        assert_eq!(great(85, 5), true);
        assert_eq!(great(80, 50), true);
        assert_eq!(great(95, 4), false);
        assert_eq!(great(79, 50), false);
    }

    #[test]
    fn plays_great_goes_by_the_reviews_the_score_is_from() {
        // 170 reviews in all, but the score is from 4 on the release out now.
        let s = shown_scores(&site_scores(serde_json::json!({ "score": 90, "score_n": 4, "score_version": "1.2", "n": 170 })));
        assert_eq!(s["g"]["great"], false);
    }

    #[test]
    fn every_versions_score_is_the_shown_one_when_all_is_missing() {
        let s = shown_scores(&site_scores(serde_json::json!({ "score": 88, "all": null, "n": 9 })));
        assert_eq!((s["g"]["all"]["score"].as_u64(), s["g"]["all"]["n"].as_u64()), (Some(88), Some(9)));
    }

    #[test]
    fn a_recomp_without_a_score_or_reports_has_none() {
        let s = shown_scores(&serde_json::json!({ "ok": true, "pc": { "a": { "score": null, "n": 0 }, "b": { "score": 70, "n": 0 }, "c": { "n": 4 } } }));
        assert_eq!(s, serde_json::json!({}));
    }

    #[test]
    fn shown_score_trend_is_the_sites_word_only() {
        let word = |game: Value| shown_scores(&site_scores(game))["g"]["trend"].clone();
        assert_eq!(word(serde_json::json!({ "score": 80, "n": 9, "trend_word": "worse", "trend": 5 })), "worse");
        assert_eq!(word(serde_json::json!({ "score": 80, "n": 9, "trend_word": "better" })), "better");
        // Before the site sends the word, its number says nothing.
        assert_eq!(word(serde_json::json!({ "score": 80, "n": 9, "trend": -12 })), Value::Null);
        assert_eq!(word(serde_json::json!({ "score": 80, "n": 9, "trend_word": "sideways" })), Value::Null);
    }

    #[test]
    fn an_older_android_release_isnt_held_to_what_the_listed_one_needs() {
        let abis = vec!["arm64-v8a".to_string()];
        let game = serde_json::json!({ "id": "g", "tag": "v2.0", "android_min_sdk": 30, "android_abis": ["arm64-v8a"] });
        let too_old = Some(serde_json::json!({ "android": "11" }));
        assert_eq!(android_needs_of(&game, "v2.0", 29, &abis), too_old);
        assert_eq!(android_needs_of(&game, "2.0", 29, &abis), too_old, "the same release, without its v");
        assert_eq!(android_needs_of(&game, "v1.0", 29, &abis), None);
        let other_chip = serde_json::json!({ "id": "g", "tag": "v2.0", "android_abis": ["x86_64"] });
        assert_eq!(android_needs_of(&other_chip, "v1.0", 29, &abis), None);
    }

    #[test]
    fn deck_scores_and_team_notes() {
        let scores = serde_json::json!({ "ok": true, "pc": {
            "a": { "score": 90, "n": 10, "sys": { "windows": { "score": 92, "n": 8 }, "deck": { "score": 85, "n": 3 } } },
            "b": { "score": 60, "n": 4, "sys": { "windows": { "score": 60, "n": 4 } } } } });
        let d = deck_scores(&scores);
        assert_eq!(d["a"], serde_json::json!({ "score": 85.0, "n": 3 }));
        assert!(d.get("b").is_none());
        let notes = notes_from(&serde_json::json!({ "ok": true, "notes": [
            { "id": 7, "body": "We just added Discord, join us", "link": "https://discord.gg/x", "linkText": "Join", "tone": "violet" },
            { "id": "n2", "body": "Maintenance tonight", "link": "http://example.com", "tone": "red" },
            { "id": "n3", "body": "" } ] }));
        assert_eq!(notes.len(), 2);
        assert_eq!((notes[0]["id"].as_str(), notes[0]["link"].as_str(), notes[0]["tone"].as_str()), (Some("7"), Some("https://discord.gg/x"), Some("violet")));
        // Only https links; an unknown color is cyan.
        assert_eq!((notes[1]["link"].as_str(), notes[1]["linkText"].as_str(), notes[1]["tone"].as_str()), (Some(""), Some(""), Some("cyan")));
        assert!(notes_from(&serde_json::json!({ "ok": true, "notes": [] })).is_empty());
        assert!(notes_from(&serde_json::json!({ "ok": false })).is_empty());
    }

    #[test]
    fn top_rated_ranks_on_the_overall_score() {
        let scores = serde_json::json!({ "ok": true, "pc": {
            // A new release with a few low reports pulls the main score down, not the overall one.
            "a": { "score": 82, "all": 97, "n": 40 },
            "b": { "score": 99, "all": 99, "n": 12 },
            "c": { "score": 99, "all": 99, "n": 30 },
            // No overall score: the main one counts.
            "f": { "score": 90, "n": 9 },
            // Too few reports, too low, or no score at all: not in the row.
            "d": { "score": 100, "all": 100, "n": 2 },
            "e": { "score": 69, "all": 69, "n": 50 },
            "g": { "n": 9 } } });
        let top = top_rated(&scores);
        let ids: Vec<&str> = top.as_array().unwrap().iter().filter_map(|x| x["id"].as_str()).collect();
        assert_eq!(ids, ["c", "b", "a", "f"]);
        assert_eq!(top[2], serde_json::json!({ "id": "a", "score": 97.0, "n": 40 }));
        assert_eq!(top_rated(&serde_json::json!({ "ok": true, "pc": [] })), serde_json::json!([]));
    }

    #[test]
    fn newest_stable_first() {
        let r = |t: &str, pre: bool, draft: bool| Release { tag_name: t.into(), name: None, published_at: None, prerelease: pre, draft, body: None, html_url: None, assets: vec![], project_id: None };
        assert_eq!(latest(&[r("v3", false, true), r("v2", true, false), r("v1", false, false)]).unwrap().tag_name, "v1");
        assert_eq!(latest(&[r("v2", true, false)]).unwrap().tag_name, "v2");
        assert!(latest(&[r("v2", false, true)]).is_none());
    }
}

#[cfg(test)]
mod slow_list_tests {
    //! The list on a slow connection: read for as long as it keeps coming, given up when it stops.
    use super::*;
    use serde_json::json;
    use std::io::{Read, Write};
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;
    use std::time::Instant;

    const CHILD: &str = "RL_TEST_SLOW_LIST";

    /// Runs the test by itself in a new process; true when it ran there and passed. What these tests
    /// change is the whole process's: the site's rest, the list's turn and RL_API.
    fn isolated(name: &str) -> bool {
        if std::env::var(CHILD).as_deref() == Ok(name) {
            return false;
        }
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &format!("catalog::slow_list_tests::{name}"), "--nocapture"])
            .env(CHILD, name)
            .output()
            .unwrap();
        let said = format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success(), "{said}");
        // A name that matched no test would pass without running anything.
        assert!(said.contains("1 passed"), "{said}");
        true
    }

    /// A list of `n` games, the way the site sends it.
    fn list(n: usize) -> String {
        let apps: Vec<Value> = (0..n).map(|i| json!({"id": format!("game-{i}"), "name": format!("Game {i}")})).collect();
        json!({ "apps": apps }).to_string()
    }

    /// A site on this PC that sends `body` in `parts` pieces, `gap` apart. With `stop`, it sends only
    /// that many pieces and then nothing, with the connection held open. Counts what it was asked.
    fn slow_site(body: String, parts: usize, gap: Duration, stop: Option<usize>) -> (String, Arc<AtomicUsize>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let site = format!("http://{}", l.local_addr().unwrap());
        let asked = Arc::new(AtomicUsize::new(0));
        let counted = asked.clone();
        std::thread::spawn(move || {
            for c in l.incoming().flatten().take(4) {
                counted.fetch_add(1, Ordering::SeqCst);
                let body = body.clone();
                std::thread::spawn(move || answer_slowly(c, &body, parts, gap, stop));
            }
        });
        (site, asked)
    }

    fn answer_slowly(mut c: std::net::TcpStream, body: &str, parts: usize, gap: Duration, stop: Option<usize>) {
        let mut request = [0u8; 4096];
        let _ = c.read(&mut request);
        let head = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
        if c.write_all(head.as_bytes()).is_err() {
            return;
        }
        let size = body.len().div_ceil(parts);
        for (i, piece) in body.as_bytes().chunks(size).enumerate() {
            if stop == Some(i) {
                std::thread::sleep(Duration::from_secs(10));
                return;
            }
            std::thread::sleep(gap);
            if c.write_all(piece).is_err() {
                return;
            }
        }
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rl-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn client() -> reqwest::Client {
        reqwest::Client::builder().no_proxy().build().unwrap()
    }

    fn runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
    }

    #[test]
    fn a_list_still_coming_is_read_to_the_end() {
        // Fifteen pieces 200 ms apart: the whole of it takes three times as long as the answer has to
        // begin, and it never goes quiet for that long, so all of it is read.
        let (site, _) = slow_site(list(3000), 15, Duration::from_millis(200), None);
        let dir = temp("slow-list");
        let url = format!("{site}/pc-catalog.json");
        let f = runtime().block_on(cached(&client(), &url, dir.join("list.json"), 0, Duration::from_secs(1), true, list_ok)).unwrap();
        assert!(!f.offline);
        assert_eq!(f.data["apps"].as_array().map(Vec::len), Some(3000));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_list_that_stops_coming_is_given_up() {
        if isolated("a_list_that_stops_coming_is_given_up") {
            return;
        }
        // Half of it, then nothing: given up once it's been quiet for as long as it had to begin.
        let (site, _) = slow_site(list(3000), 10, Duration::from_millis(50), Some(5));
        let dir = temp("stopped-list");
        let file = dir.join("list.json");
        save(&file, &json!({"apps": [{"id": "kept"}]}));
        let url = format!("{site}/pc-catalog.json");
        let started = Instant::now();
        let f = runtime().block_on(cached(&client(), &url, file, 0, Duration::from_secs(1), true, list_ok)).unwrap();
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
        // The copy on disk, and the site rests a while, as after any trouble.
        assert!(f.offline);
        assert_eq!(f.data["apps"][0]["id"], "kept");
        assert!(crate::net::wait_left(&url) > 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_answer_that_never_begins_is_given_up_in_time() {
        if isolated("an_answer_that_never_begins_is_given_up_in_time") {
            return;
        }
        // A site that takes the connection and says nothing. The whole answer may take minutes
        // while it comes, but it has to begin within its wait.
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let site = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            let held: Vec<_> = l.incoming().flatten().take(1).collect();
            std::thread::sleep(Duration::from_secs(10));
            drop(held);
        });
        let dir = temp("silent-list");
        let started = Instant::now();
        let got = runtime().block_on(cached(&client(), &format!("{site}/pc-catalog.json"), dir.join("list.json"), 0, Duration::from_secs(1), true, list_ok));
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
        let Err(Error::Net(msg)) = got else { panic!("expected a network error, got {:?}", got.map(|f| f.data)) };
        assert!(msg.contains("took too long"), "{msg}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A site on this PC that answers every review call, and says which addresses were asked for.
    fn review_site() -> (String, std::sync::mpsc::Receiver<String>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let site = format!("http://{}", l.local_addr().unwrap());
        let (tell, asked) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for mut c in l.incoming().flatten() {
                let mut request = [0u8; 4096];
                let n = c.read(&mut request).unwrap_or(0);
                let address = String::from_utf8_lossy(&request[..n]).split(' ').nth(1).unwrap_or("").to_string();
                let _ = tell.send(address);
                let body = r#"{"counts":{},"pc":{}}"#;
                let _ = write!(c, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        (site, asked)
    }

    async fn ask_reviews(dir: &Path, force: bool) {
        let http = client();
        report_counts(&http, dir, force).await.unwrap();
        play_scores(&http, dir, force).await.unwrap();
        reports(&http, dir, "zelda", force).await.unwrap();
    }

    const REVIEW_CALLS: [&str; 3] = ["/api/pc.php?a=counts", "/api/play.php?a=scores", "/api/pc.php?a=feedback&id=zelda"];

    #[test]
    fn a_normal_ask_for_reviews_keeps_the_plain_address() {
        if isolated("a_normal_ask_for_reviews_keeps_the_plain_address") {
            return;
        }
        let (site, asked) = review_site();
        std::env::set_var("RL_API", &site);
        let dir = temp("reviews-plain");
        runtime().block_on(ask_reviews(&dir, false));
        assert_eq!(asked.try_iter().collect::<Vec<_>>(), REVIEW_CALLS);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_forced_ask_for_reviews_gets_past_cloudflare() {
        if isolated("a_forced_ask_for_reviews_gets_past_cloudflare") {
            return;
        }
        let (site, asked) = review_site();
        std::env::set_var("RL_API", &site);
        let dir = temp("reviews-forced");
        runtime().block_on(ask_reviews(&dir, true));
        let asked: Vec<String> = asked.try_iter().collect();
        assert_eq!(asked.len(), REVIEW_CALLS.len());
        for (address, plain) in asked.iter().zip(REVIEW_CALLS) {
            let fresh = address.strip_prefix(&format!("{plain}&fresh=")).unwrap_or_else(|| panic!("{address}"));
            assert!(fresh.parse::<u64>().is_ok(), "{address}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn forced_asks_for_reviews_use_the_same_files() {
        if isolated("forced_asks_for_reviews_use_the_same_files") {
            return;
        }
        let (site, _asked) = review_site();
        std::env::set_var("RL_API", &site);
        let dir = temp("reviews-files");
        runtime().block_on(ask_reviews(&dir, true));
        runtime().block_on(ask_reviews(&dir, true));
        assert!(dir.join("cache/pc-counts.json").is_file());
        assert!(dir.join("cache/play-scores.json").is_file());
        assert_eq!(std::fs::read_dir(dir.join("cache")).unwrap().count(), 3);
        assert_eq!(std::fs::read_dir(dir.join("cache/reports")).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_forced_ask_that_fails_leaves_the_old_copy_its_age() {
        if isolated("a_forced_ask_that_fails_leaves_the_old_copy_its_age") {
            return;
        }
        // Nothing listens there any more, so the site can't be reached.
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        std::env::set_var("RL_API", format!("http://{}", l.local_addr().unwrap()));
        drop(l);
        let dir = temp("reviews-failed");
        let file = dir.join("cache/play-scores.json");
        save(&file, &json!({"pc": {"zelda": {"score": 72}}}));
        let two_hours_ago = SystemTime::now() - Duration::from_secs(7200);
        std::fs::OpenOptions::new().append(true).open(&file).unwrap().set_modified(two_hours_ago).unwrap();
        let f = runtime().block_on(play_scores(&client(), &dir, true)).unwrap();
        assert!(f.offline);
        assert_eq!(f.data["pc"]["zelda"]["score"], 72);
        // Still past its hour, so the next normal ask goes to the site.
        assert!(age_of(&file).unwrap() >= 7200);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn two_asks_at_once_download_the_list_once() {
        if isolated("two_asks_at_once_download_the_list_once") {
            return;
        }
        // A new PC with no list yet: the window and something else both want it as it opens.
        let (site, asked) = slow_site(list(500), 4, Duration::from_millis(100), None);
        std::env::set_var("RL_API", &site);
        let dir = temp("list-once");
        let http = client();
        let (a, b) = runtime().block_on(async { tokio::join!(catalog(&http, &dir, false), catalog(&http, &dir, false)) });
        assert_eq!(a.unwrap().data["apps"].as_array().map(Vec::len), Some(500));
        assert_eq!(b.unwrap().data["apps"].as_array().map(Vec::len), Some(500));
        assert_eq!(asked.load(Ordering::SeqCst), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod project_status_tests {
    use super::*;
    use std::io::{Read, Write};

    // Real HTTP responses, without contacting GitHub or the launcher service.
    fn server(metadata: &'static str, status: u16) -> (String, std::thread::JoinHandle<()>) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let handle = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            let mut requests = 0;
            while requests < 2 && std::time::Instant::now() < deadline {
                let Ok((mut stream, _)) = listener.accept() else { std::thread::sleep(Duration::from_millis(2)); continue };
                stream.set_nonblocking(false).unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
                let mut bytes = [0; 4096];
                let n = stream.read(&mut bytes).unwrap();
                let request = String::from_utf8_lossy(&bytes[..n]);
                let (status, body) = if request.starts_with("GET /repos/owner/game/releases?") {
                    (200, r#"[{"tag_name":"v1","assets":[]}]"#)
                } else {
                    assert!(request.starts_with("GET /repos/owner/game HTTP/"), "{request}");
                    (status, metadata)
                };
                write!(stream, "HTTP/1.1 {status} Response\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                requests += 1;
            }
        });
        (url, handle)
    }

    fn dir() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!("recomp-project-status-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn fallback_keeps_archived_status_with_releases_and_catalog() {
        let dir = dir();
        let (api, server) = server(r#"{"full_name":"OWNER/Game","archived":true}"#, 200);
        let f = from_github_at(&reqwest::Client::new(), &dir, "owner/game", &api).await.unwrap();
        server.join().unwrap();
        assert_eq!(f.data[0]["tag_name"], "v1");
        assert_eq!(serde_json::to_value(f).unwrap()["archived"], true);
        let cached = releases_on_disk(&dir, "owner/game").unwrap();
        assert_eq!(serde_json::to_value(cached).unwrap()["archived"], true);
        let cat = with_mine(&dir, serde_json::json!({"apps":[{"id":"game","repo":"owner/game"},{"id":"other","repo":"owner/other"}]}));
        assert_eq!(cat["apps"][0]["github_archived"], true);
        assert!(cat["apps"][0].get("archived").is_none());
        assert!(cat["apps"][1].get("archived").is_none());
        let explicit = with_mine(&dir, serde_json::json!({"apps":[{"id":"game","repo":"owner/game","archived":false}]}));
        assert_eq!(explicit["apps"][0]["archived"], false);
        save_mine(&dir, &[serde_json::json!({"id":"mine","repo":"Owner/Game"})]).unwrap();
        let mine = with_mine(&dir, serde_json::json!({"apps":[]}));
        assert_eq!(mine["apps"][0]["github_archived"], true);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn optional_metadata_failures_preserve_releases_and_known_status() {
        let dir = dir();
        let http = reqwest::Client::new();
        for (body, status, want) in [
            (r#"{"message":"rate limited"}"#, 403, Value::Null),
            (r#"{"full_name":"owner/game","archived":true}"#, 200, serde_json::json!(true)),
            (r#"{"message":"rate limited"}"#, 403, serde_json::json!(true)),
            (r#"{"full_name":"other/game","archived":false}"#, 200, serde_json::json!(true)),
            (r#"{"full_name":"owner/game","archived":"false"}"#, 200, serde_json::json!(true)),
            (r#"{"full_name":"owner/game","archived":false}"#, 200, serde_json::json!(false)),
        ] {
            let (api, server) = server(body, status);
            let f = from_github_at(&http, &dir, "owner/game", &api).await.unwrap();
            server.join().unwrap();
            assert_eq!(f.data[0]["tag_name"], "v1");
            assert_eq!(serde_json::to_value(f).unwrap()["archived"], want);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
mod named_release_tests {
    //! The release the store let out, asked for by its tag when a project's list lacks it.
    use super::*;
    use serde_json::json;
    use std::io::{Read, Write};

    const CHILD: &str = "RL_TEST_NAMED_RELEASE";
    const REPO: &str = "owner/game";

    /// Runs the test by itself in a new process; true when it ran there and passed. A server error
    /// puts this PC's own address to rest for the whole process, the other tests' servers too.
    fn isolated(name: &str) -> bool {
        if std::env::var(CHILD).as_deref() == Ok(name) {
            return false;
        }
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &format!("catalog::named_release_tests::{name}"), "--nocapture"])
            .env(CHILD, name)
            .output()
            .unwrap();
        let said = format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success() && said.contains("1 passed"), "{said}");
        true
    }

    /// Answers one request, and gives back its first line.
    fn answers(status: u16, body: Value) -> (String, std::thread::JoinHandle<String>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let api = format!("http://{}", l.local_addr().unwrap());
        let asked = std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = c.read(&mut buf).unwrap_or(0);
            let body = body.to_string();
            let _ = write!(c, "HTTP/1.1 {status} Answer\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or("").to_string()
        });
        (api, asked)
    }

    /// An address nothing listens on: a request to it can only fail.
    fn nobody() -> String {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        format!("http://{}", l.local_addr().unwrap())
    }

    fn list(tags: &[(&str, &str)]) -> Vec<Release> {
        tags.iter().map(|(tag, day)| serde_json::from_value(json!({ "tag_name": tag, "published_at": format!("{day}T00:00:00Z") })).unwrap()).collect()
    }

    async fn find(api: &str, rels: &mut Vec<Release>, tag: &str) -> Result<bool, Error> {
        find_release_at(&reqwest::Client::new(), Path::new("no-such-folder"), REPO, rels, tag, false, true, api).await
    }

    #[tokio::test]
    async fn a_release_in_the_list_is_not_asked_for() {
        let mut rels = list(&[("v2.2.0", "2026-12-02"), ("v2.1.0", "2026-12-01")]);
        assert!(find(&nobody(), &mut rels, "v2.1.0").await.unwrap());
    }

    #[tokio::test]
    async fn a_tag_that_only_lacks_the_v_is_not_asked_for() {
        let mut rels = list(&[("v1.0", "2026-12-01")]);
        assert!(find(&nobody(), &mut rels, "1.0").await.unwrap());
    }

    #[tokio::test]
    async fn a_release_older_than_the_list_is_fetched_by_its_tag() {
        let (api, asked) = answers(200, json!({ "tag_name": "v0.7.6", "published_at": "2026-10-01T00:00:00Z", "assets": [{ "name": "Game.zip", "browser_download_url": "https://github.com/owner/game/x", "size": 1 }] }));
        let mut rels = list(&[("v0.9", "2026-12-02"), ("v0.8", "2026-12-01")]);
        assert!(find(&api, &mut rels, "v0.7.6").await.unwrap());
        assert!(asked.join().unwrap().starts_with("GET /repos/owner/game/releases/tags/v0.7.6 "));
        let tags: Vec<&str> = rels.iter().map(|r| r.tag_name.as_str()).collect();
        assert_eq!(tags, ["v0.9", "v0.8", "v0.7.6"]);
        assert_eq!(rels[2].assets[0].name, "Game.zip");
    }

    #[tokio::test]
    async fn a_release_fetched_by_its_tag_stays_in_the_list_on_disk_which_gets_no_younger() {
        let dir = std::env::temp_dir().join(format!("rl-named-release-{}", std::process::id()));
        let file = releases_file(&dir, REPO);
        save(&file, &json!([{ "tag_name": "v0.9", "published_at": "2026-12-02T00:00:00Z" }]));
        let hour_ago = SystemTime::now() - Duration::from_secs(3600);
        std::fs::File::options().append(true).open(&file).unwrap().set_modified(hour_ago).unwrap();
        let (api, asked) = answers(200, json!({ "tag_name": "v0.7.6", "published_at": "2026-10-01T00:00:00Z" }));
        let mut rels = list(&[("v0.9", "2026-12-02")]);
        find_release_at(&reqwest::Client::new(), &dir, REPO, &mut rels, "v0.7.6", false, true, &api).await.unwrap();
        asked.join().unwrap();
        let kept = releases_on_disk(&dir, REPO).unwrap();
        assert_eq!(kept.data[1]["tag_name"], "v0.7.6");
        assert!(kept.age >= 3600, "{}", kept.age);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn a_release_the_project_answers_404_for_is_gone() {
        let (api, asked) = answers(404, json!({ "message": "Not Found" }));
        let mut rels = list(&[("v2.2.0", "2026-12-02")]);
        assert!(!find(&api, &mut rels, "v2.1.0").await.unwrap());
        asked.join().unwrap();
        assert_eq!(rels.len(), 1);
    }

    #[tokio::test]
    async fn a_release_that_cant_be_read_isnt_kept() {
        let dir = std::env::temp_dir().join(format!("rl-unreadable-release-{}", std::process::id()));
        save(&releases_file(&dir, REPO), &json!([{ "tag_name": "v0.9" }]));
        let (api, asked) = answers(200, json!({ "tag_name": "v0.7.6", "assets": null }));
        let mut rels = list(&[("v0.9", "2026-12-02")]);
        let found = find_release_at(&reqwest::Client::new(), &dir, REPO, &mut rels, "v0.7.6", false, true, &api).await;
        asked.join().unwrap();
        assert!(found.is_err());
        assert_eq!(rels.len(), 1);
        assert_eq!(releases_on_disk(&dir, REPO).unwrap().data.as_array().unwrap().len(), 1);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_release_is_placed_by_its_moment_whatever_its_time_zone() {
        let list = [Some("2026-11-19T01:00:00Z"), Some("2026-11-18T01:00:00Z")];
        // 00:18 in UTC: older than the first, newer than the second.
        assert_eq!(place_by_date(list.into_iter(), Some("2026-11-19T02:18:27+02:00")), 1);
    }

    #[test]
    fn a_release_without_a_date_goes_last() {
        assert_eq!(place_by_date([Some("2026-11-19T01:00:00Z"), None].into_iter(), None), 2);
    }

    // The website's mark for a project that moved, with nothing of the new one let out.
    #[tokio::test]
    async fn a_moved_tag_is_asked_for_like_any_other_and_is_gone() {
        let (api, asked) = answers(404, json!({ "message": "Not Found" }));
        let mut rels = list(&[("v0.2.21", "2026-12-02"), ("v0.2.16", "2026-12-01")]);
        assert!(!find(&api, &mut rels, "moved:v0.2.16").await.unwrap());
        assert!(asked.join().unwrap().contains("/releases/tags/moved:v0.2.16 "));
    }

    /// What asking says when the project answers `status`: an error, never "gone".
    fn an_error_for(name: &str, status: u16) {
        if isolated(name) {
            return;
        }
        let (api, asked) = answers(status, json!({ "message": "no" }));
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let e = rt.block_on(find(&api, &mut list(&[("v2.2.0", "2026-12-02")]), "v2.1.0")).unwrap_err();
        asked.join().unwrap();
        assert!(e.to_string().ends_with(&format!("answered {status}")), "{e}");
    }

    #[test]
    fn a_refusal_is_not_gone() {
        an_error_for("a_refusal_is_not_gone", 403);
    }

    #[test]
    fn a_rate_limit_is_not_gone() {
        an_error_for("a_rate_limit_is_not_gone", 429);
    }

    #[test]
    fn a_server_error_is_not_gone() {
        an_error_for("a_server_error_is_not_gone", 500);
    }

    #[test]
    fn no_connection_is_not_gone() {
        if isolated("no_connection_is_not_gone") {
            return;
        }
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let e = rt.block_on(find(&nobody(), &mut list(&[("v2.2.0", "2026-12-02")]), "v2.1.0")).unwrap_err();
        assert!(matches!(e, Error::Net(_)), "{e}");
    }

    #[test]
    fn a_project_that_takes_too_long_is_not_gone() {
        if isolated("a_project_that_takes_too_long_is_not_gone") {
            return;
        }
        // Takes the connection and never answers.
        let quiet = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/x", quiet.local_addr().unwrap());
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let e = rt.block_on(ask_release(&reqwest::Client::new(), &url, Duration::from_millis(300), true)).unwrap_err();
        assert!(e.to_string().contains("took too long"), "{e}");
    }

    #[tokio::test]
    async fn a_project_read_through_the_site_is_not_gone_while_the_site_cant_be_reached() {
        let http = reqwest::Client::new();
        let mut rels = list(&[("v2", "2026-12-02")]);
        assert!(find_release(&http, Path::new("d"), "gitlab:group/game", &mut rels, "v1", true, true).await.is_err());
        assert!(!find_release(&http, Path::new("d"), "gitlab:group/game", &mut rels, "v1", false, true).await.unwrap());
    }

    #[test]
    fn a_release_is_asked_of_its_own_project() {
        let gh = "https://api.github.com";
        assert_eq!(release_url(REPO, "v1", gh).unwrap(), "https://api.github.com/repos/owner/game/releases/tags/v1");
        assert_eq!(release_url("forgejo:git.example.dev/Studio/Hopper", "v1", gh).unwrap(), "https://git.example.dev/api/v1/repos/Studio/Hopper/releases/tags/v1");
        assert_eq!(release_url(REPO, "pc/v1#2", gh).unwrap(), "https://api.github.com/repos/owner/game/releases/tags/pc%2Fv1%232");
        assert_eq!(release_url("gitlab:group/game", "v1", gh), None);
    }
}

#[cfg(test)]
mod repoint_tests {
    use super::*;

    fn dir() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let d = std::env::temp_dir().join(format!("recomp-repoints-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn assoc(from: &str, to: &str) -> Vec<Value> {
        vec![serde_json::json!({"from": from, "to": to})]
    }

    #[test]
    fn a_pointed_project_reads_as_the_one_that_lives_now() {
        let d = dir();
        save_repoints(&d, &assoc("old-owner/dead-game", "forgejo:git.example.dev/owner/dead-game")).unwrap();
        assert_eq!(repointed(&d, "old-owner/dead-game"), "forgejo:git.example.dev/owner/dead-game");
        assert_eq!(repointed(&d, "owner/other"), "owner/other");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn the_whole_list_sees_the_players_choice() {
        let d = dir();
        save_repoints(&d, &assoc("old/dead", "forgejo:git.example.dev/owner/dead")).unwrap();
        save_mine(&d, &[serde_json::json!({"id": "gh-mine", "repo": "old/dead", "custom": true})]).unwrap();
        let cat = with_mine(&d, serde_json::json!({"apps": [{"id": "listed", "repo": "old/dead"}, {"id": "kept", "repo": "owner/live"}]}));
        assert_eq!(cat["apps"][0]["repo"], "forgejo:git.example.dev/owner/dead");
        assert_eq!(cat["apps"][1]["repo"], "owner/live");
        assert_eq!(cat["apps"][2]["repo"], "forgejo:git.example.dev/owner/dead"); // the player's own entry too
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn the_match_ignores_case_but_a_bad_target_never_applies() {
        let d = dir();
        save_repoints(&d, &assoc("Old-Owner/Dead-Game", "forgejo:git.example.dev/owner/dead")).unwrap();
        assert_eq!(repointed(&d, "old-owner/dead-game"), "forgejo:git.example.dev/owner/dead");
        save_repoints(&d, &assoc("old/dead", "not a project")).unwrap();
        assert_eq!(repointed(&d, "old/dead"), "old/dead");
        save_repoints(&d, &assoc("old/dead", "http://127.0.0.1/evil")).unwrap();
        assert_eq!(repointed(&d, "old/dead"), "old/dead");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_pointed_project_keeps_none_of_the_dead_one_backups_and_verdicts() {
        let d = dir();
        save_repoints(&d, &assoc("old/dead", "forgejo:git.example.dev/owner/dead")).unwrap();
        let entry = serde_json::json!({"id": "x", "repo": "old/dead", "backup": true, "archived": true, "status": "ended", "status_note": "n"});
        let cat = with_mine(&d, serde_json::json!({"apps": [entry.clone()]}));
        assert_eq!(cat["apps"][0]["repo"], "forgejo:git.example.dev/owner/dead");
        assert!(!super::backup_on(&cat["apps"][0]));
        for k in ["archived", "status", "status_note"] {
            assert!(cat["apps"][0].get(k).is_none(), "{k} describes the project the player left");
        }
        // Without the association the site's backup and the developer's own verdicts answer again.
        std::fs::remove_file(repoints_file(&d)).unwrap();
        let cat = with_mine(&d, serde_json::json!({"apps": [entry]}));
        assert!(super::backup_on(&cat["apps"][0]));
        assert_eq!(cat["apps"][0]["archived"], true);
        assert_eq!(cat["apps"][0]["status"], "ended");
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn a_sad_association_file_is_none_but_a_broken_one_is_refused() {
        let d = dir();
        assert_eq!(repoints_load(&d).unwrap(), Vec::<Value>::new());
        std::fs::write(repoints_file(&d), b"[{\"from\": ").unwrap();
        assert!(repoints_load(&d).is_err());
        // Readers still open the Library: what they get is simply no associations.
        assert!(repoints(&d).is_empty());
        std::fs::remove_dir_all(d).unwrap();
    }
}
