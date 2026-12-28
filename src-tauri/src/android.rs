//! Android: the games are Android apps. They're downloaded from the release the website's Android
//! list names (`android_tag`, `assets.android`), checked against what the list says (package name,
//! signing certificate), and installed, opened and uninstalled through Android itself
//! (`ApkPlugin.kt` in the Android project). The Library follows what's installed on the device.

use crate::catalog::{self, Release};
use crate::install::{self, Progress};
use crate::library::{self, Installed, ANDROID_OWN as OWN};
use crate::{str_of, App, Error, Res};
use crate::kept_apk::{self, Kept};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, OnceLock};
use tauri::AppHandle;

type Handle = tauri::plugin::PluginHandle<tauri::Wry>;
static APK: OnceLock<Handle> = OnceLock::new();
static SCREEN: OnceLock<Handle> = OnceLock::new();

/// The plugin that holds `ApkPlugin.kt`.
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("apk")
        .setup(|_app, api| {
            let h = api.register_android_plugin("com.recomplauncher.app", "ApkPlugin")?;
            let _ = APK.set(h);
            Ok(())
        })
        .build()
}

/// The plugin that holds `ScreenPlugin.kt`: the launcher's own window.
pub fn screen_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("screen")
        .setup(|_app, api| {
            let h = api.register_android_plugin("com.recomplauncher.app", "ScreenPlugin")?;
            let _ = SCREEN.set(h);
            Ok(())
        })
        .build()
}

/// Which way the window turns: Big Picture mode only sideways, the phone layout as the phone is
/// held (and as its rotation lock says).
pub fn orientation(landscape: bool) -> Res<()> {
    screen_call("orientation", json!({ "landscape": landscape }))
}

/// The phone layout draws under the clock bar and beside the camera hole; Big Picture mode doesn't.
pub fn edges(phone: bool, light: bool) -> Res<()> {
    screen_call("edges", json!({ "phone": phone, "light": light }))
}

/// The room the system takes at each edge of the window, as the page measures: `{top, right, bottom, left}`.
pub fn insets() -> Res<Value> {
    let h = SCREEN.get().ok_or_else(|| Error::Msg("The window isn't ready yet.".into()))?;
    h.run_mobile_plugin::<Value>("insets", json!({})).map_err(|e| Error::Msg(e.to_string()))
}

/// What kind of screen the launcher is on: `{sw, pad}`, the screen's smaller side in the page's
/// pixels (600 and up is a tablet) and whether it has a controller built in (a handheld), with the
/// phone's Android (`sdk`) and processor types (`abis`, comma-separated, best first).
pub fn device() -> Res<Value> {
    let h = SCREEN.get().ok_or_else(|| Error::Msg("The window isn't ready yet.".into()))?;
    h.run_mobile_plugin::<Value>("device", json!({})).map_err(|e| Error::Msg(e.to_string()))
}

/// This phone's Android (its API level) and the processor types it runs apps for, best first, from
/// `device`. Neither changes while the launcher runs, so Android is asked once. None until the
/// window is ready, or when Android didn't say.
pub fn phone() -> Option<(i64, Vec<String>)> {
    static PHONE: OnceLock<(i64, Vec<String>)> = OnceLock::new();
    if let Some(p) = PHONE.get() {
        return Some(p.clone());
    }
    let d = device().ok()?;
    let sdk = d.get("sdk").and_then(Value::as_i64).filter(|n| *n > 0)?;
    let abis = d.get("abis").and_then(Value::as_str).unwrap_or("").split(',').map(str::trim).filter(|x| !x.is_empty()).map(String::from).collect();
    Some(PHONE.get_or_init(|| (sdk, abis)).clone())
}

/// The page for a handheld's second, smaller screen: the page itself (once), what it shows now, or
/// `off` to take it down. `{screen, shown}`. It's asked for every moment or so, so the wait for
/// Android's answer holds none of the launcher's threads.
pub async fn second(html: Option<String>, body: Option<String>, off: bool) -> Res<Value> {
    let h = SCREEN.get().ok_or_else(|| Error::Msg("The window isn't ready yet.".into()))?;
    h.run_mobile_plugin_async::<Value>("second", json!({ "html": html, "body": body, "off": off })).await.map_err(|e| Error::Msg(e.to_string()))
}

/// A light tick under the finger.
pub fn haptic(kind: &str) -> Res<()> {
    screen_call("haptic", json!({ "kind": kind }))
}

/// Back on the phone layout's Home: the launcher goes to the background, as other apps do.
pub fn to_back() -> Res<()> {
    screen_call("toBack", json!({}))
}

fn screen_call(cmd: &str, args: Value) -> Res<()> {
    let h = SCREEN.get().ok_or_else(|| Error::Msg("The window isn't ready yet.".into()))?;
    h.run_mobile_plugin::<Value>(cmd, args).map(|_| ()).map_err(|e| Error::Msg(e.to_string()))
}

/// One of `ApkPlugin`'s commands. It waits for Android's answer, so never on the async threads.
fn call<T: serde::de::DeserializeOwned>(cmd: &str, args: Value) -> Res<T> {
    let h = APK.get().ok_or_else(|| Error::Msg("Android's installer isn't ready yet.".into()))?;
    h.run_mobile_plugin(cmd, args).map_err(|e| {
        let m = e.to_string();
        if m.contains("CANCELLED") {
            Error::Cancelled
        } else {
            Error::Msg(m)
        }
    })
}

async fn call_async<T: serde::de::DeserializeOwned + Send + 'static>(cmd: &'static str, args: Value) -> Res<T> {
    tokio::task::spawn_blocking(move || call(cmd, args)).await.map_err(|e| Error::Msg(e.to_string()))?
}

/// Which of these packages are installed, with their version code. None when Android couldn't say:
/// that's no answer, never "none of them".
fn installed(pkgs: &[String]) -> Option<HashMap<String, i64>> {
    if pkgs.is_empty() {
        return Some(HashMap::new());
    }
    let v: Value = call("installed", json!({ "pkgs": pkgs })).ok()?;
    installed_from(&v)
}

fn installed_from(v: &Value) -> Option<HashMap<String, i64>> {
    v.as_object().map(|o| o.iter().map(|(k, x)| (k.clone(), x.get("versionCode").and_then(Value::as_i64).unwrap_or(0))).collect())
}

fn list_on_disk(st: &App) -> Value {
    catalog::list_on_disk(&st.dir).unwrap_or(Value::Null)
}

fn package_of(st: &App, id: &str) -> Res<String> {
    if let Some(pkg) = id.strip_prefix(OWN) {
        return Ok(pkg.to_string());
    }
    let cat = list_on_disk(st);
    catalog::app(&cat, id).map(|e| str_of(e, "android_package").to_string()).filter(|p| !p.is_empty()).ok_or_else(|| Error::Msg("The website's list has no Android app for this game.".into()))
}

/// Said when the player said no (or went back) at Android's "Install this app?".
const INSTALL_CANCELLED: &str = "The install was cancelled. Press Get again to finish installing: the download is kept.";

/// Said when Android can't read a downloaded app. It gives no reason, and what a release other than
/// the listed one needs isn't known, so both likely ones are named.
const UNREAD: &str = "Android can't read this app. It may need a newer version of Android than this phone has, or its file may be damaged.";

fn apk_cache(st: &App) -> std::path::PathBuf {
    st.dir.join("cache/apk")
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Installs Android finished after the launcher was closed: each game's record takes the release
/// that was installed. Gives the games it did that for: `let_go` once the Library is saved.
fn finish_waiting(st: &App) -> Vec<Kept> {
    let cache = apk_cache(st);
    let waiting: Vec<Kept> = kept_apk::waiting(&cache).into_iter().filter(|k| !st.jobs.lock().unwrap().contains_key(&k.id)).collect();
    if waiting.is_empty() {
        return Vec::new();
    }
    let pkgs: Vec<&str> = waiting.iter().map(|k| k.pkg.as_str()).collect();
    let Ok(v) = call::<Value>("installed", json!({ "pkgs": pkgs })) else { return Vec::new() };
    let on_device = |pkg: &str| {
        let a = v.get(pkg)?;
        Some(kept_apk::OnDevice { version_code: a.get("versionCode")?.as_i64()?, updated: a.get("updated")?.as_u64()? })
    };
    let busy = |id: &str| st.jobs.lock().unwrap().contains_key(id);
    let done = kept_apk::settle(&waiting, on_device, busy, &mut st.lib.lock().unwrap().installed);
    for k in &done {
        crate::trail::note(format!("Install {} (Android): Android finished it while the launcher was closed", k.id));
    }
    done
}

/// The downloads of installs that are over. One started again since has the download now, and none
/// starts while it's looked at (the jobs stay held).
fn let_go(st: &App, done: &[Kept]) {
    let jobs = st.jobs.lock().unwrap();
    for k in done.iter().filter(|k| !jobs.contains_key(&k.id)) {
        kept_apk::release(&apk_cache(st), k);
    }
}

/// Downloads the game's APK, checks it, and has Android install it (or update it). Called from
/// `do_install` in place of the PC's unpacking.
/// `want`: an older release the player picked (Updates), else the one the list has.
pub async fn install(app: &AppHandle, st: &App, id: &str, want: Option<String>, cancel: Arc<AtomicBool>) -> Res<()> {
    let report = |p: Progress| crate::tell_install(app, p);
    report(Progress::new(id, "prepare", 0, 0));
    let cat = crate::getting_ready(catalog::catalog(&st.http, &st.dir, false), &cancel).await?.data;
    let entry = catalog::app(&cat, id).ok_or_else(|| Error::Msg("This game isn't listed anymore.".into()))?.clone();
    let repo = str_of(&entry, "repo").to_string();
    let listed = str_of(&entry, "tag").to_string();
    let tag = want.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| listed.clone());
    // Another release than the list's, picked in Updates.
    let picked = !crate::same_tag(&tag, &listed);
    let pattern = entry.get("assets").and_then(|a| a.get("android")).and_then(Value::as_str).unwrap_or("").to_string();
    if pattern.is_empty() {
        return Err(Error::Msg("This game has no Android version yet.".into()));
    }
    // A listed release this phone can't run is never downloaded: Android would turn it down after
    // the whole game came down (an app for a newer Android can't even be read).
    if let Some((sdk, abis)) = phone() {
        if let Some(why) = catalog::android_needs_of(&entry, &tag, sdk, &abis) {
            crate::trail::note(format!("Install {id} (Android): needs {why}, this phone has Android {} ({})", catalog::android_name(sdk), abis.join(",")));
            return Err(Error::Msg(if why.get("android").is_some() { catalog::ANDROID_TOO_OLD } else { catalog::ANDROID_WRONG_CHIP }.into()));
        }
    }
    crate::trail::note(format!("Install {id} (Android): {repo} {tag}"));
    let f = crate::getting_ready(catalog::releases_within(&st.http, &st.dir, &repo, 600), &cancel).await?;
    let offline = f.offline;
    let mut rels: Vec<Release> = serde_json::from_value(f.data)?;
    // The store's release can be older than the list, which is the newest 30 only.
    if !picked {
        crate::getting_ready(catalog::find_release(&st.http, &st.dir, &repo, &mut rels, &tag, offline, true), &cancel).await?;
    }
    let rel = rels.iter().find(|r| crate::same_tag(&r.tag_name, &tag)).ok_or_else(|| Error::Msg(crate::NOT_AVAILABLE.into()))?;
    let asset = catalog::android_asset(&rel.assets, &pattern).ok_or_else(|| Error::Msg(crate::NO_BUILD_HERE.into()))?.clone();
    // Allowed to install apps before anything is downloaded (Android's settings open when not).
    let ok: Value = call_async("canInstall", json!({})).await?;
    if !ok.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        return Err(Error::Msg("Allow RecompLauncher to install apps in the settings that opened, then press Install again.".into()));
    }
    let cache = apk_cache(st);
    std::fs::create_dir_all(&cache)?;
    // A download whose install didn't finish (cancelled at Android's question, or the launcher
    // closed meanwhile) is kept: Get again goes straight to that question instead of downloading
    // the game again.
    let got = match kept_apk::find(&cache, id, &asset, &tag) {
        Some(k) => {
            crate::trail::note(format!("Install {id} (Android): using the download kept from an install that didn't finish"));
            install::Downloaded { file: k.file, sha256: k.sha256, verified: k.verified }
        }
        None => install::download(&st.http, &asset, &cache, id, cancel.clone(), &report).await?,
    };
    let cleanup = |e: Error| {
        let _ = std::fs::remove_file(&got.file);
        kept_apk::drop(&cache, id);
        e
    };
    // What the file is, against what the list says: the same app, signed by the same developer.
    report(Progress::new(id, "verify", 0, 0));
    let path = got.file.to_string_lossy().to_string();
    let read: Value = call_async("read", json!({ "path": path })).await.map_err(|e| {
        crate::trail::note(format!("Install {id} (Android): {e}"));
        cleanup(Error::Msg(UNREAD.into()))
    })?;
    let (want_pkg, want_sig) = (str_of(&entry, "android_package"), str_of(&entry, "android_sig"));
    if let Some(why) = catalog::apk_mismatch(&read, want_pkg, want_sig) {
        crate::trail::note(format!("Install {id} (Android): {why}"));
        return Err(cleanup(Error::Msg("This download isn't the game the store checked (a different app, or signed by someone else). It wasn't installed.".into())));
    }
    crate::trail::note(format!("Install {id} (Android): asking Android to install {}", asset.name));
    let version = if picked { tag.trim_start_matches(['v', 'V']).to_string() } else { str_of(&entry, "version").to_string() };
    let pinned = crate::picked_on_android(&tag, &listed, st.lib.lock().unwrap().installed.get(id));
    // Kept from before Android is asked: its installer is in front then, and Android can close the
    // launcher to free memory. The download would be lost, and whether the game was installed with it.
    kept_apk::keep(&cache, &Kept {
        id: id.into(),
        asset: asset.name.clone(),
        tag: tag.clone(),
        file: got.file.clone(),
        sha256: got.sha256.clone(),
        verified: got.verified,
        size: asset.size,
        version,
        picked: pinned,
        pkg: str_of(&read, "pkg").into(),
        version_code: read.get("versionCode").and_then(Value::as_i64).unwrap_or(0),
        asked: now_ms(),
    });
    // Android's question, then Android writing the app: it can take a while for a big game.
    let r = ask_to_install(id, &path, &cancel, &report).await;
    if let Err(Error::Cancelled) = r {
        kept_apk::called_off(&cache, id);
        crate::trail::note(format!("Install {id} (Android): cancelled at Android's question, the download is kept"));
        return Err(Error::Msg(INSTALL_CANCELLED.into()));
    }
    let _ = std::fs::remove_file(&got.file);
    if r.is_err() {
        kept_apk::drop(&cache, id);
    }
    r?;
    // In the Library like any game: its folder holds nothing (Android keeps the app), so it's made
    // empty in the launcher's own library folder.
    let prev = st.lib.lock().unwrap().installed.get(id).cloned();
    let lib_dir = st.lib.lock().unwrap().settings.library_dir.clone();
    let folder = lib_dir.join(library::folder_name(id));
    let _ = std::fs::create_dir_all(&folder);
    let now = library::now();
    // One the player picked stays until they pick another: no update is offered over it.
    let pinned = crate::picked_on_android(&tag, &listed, prev.as_ref());
    let rec = Installed {
        id: id.into(),
        name: str_of(&entry, "name").into(),
        repo,
        version: if picked { tag.trim_start_matches(['v', 'V']).to_string() } else { str_of(&entry, "version").into() },
        tag,
        pinned,
        path: folder,
        asset: asset.name.clone(),
        size: asset.size,
        sha256: got.sha256,
        verified: got.verified,
        installed_at: prev.as_ref().map(|p| p.installed_at).unwrap_or(now),
        updated_at: now,
        setup_checked: true,
        ..prev.as_ref().map(Installed::choices).unwrap_or_default()
    };
    {
        let mut l = st.lib.lock().unwrap();
        l.put(id, rec);
        l.settings.asked_location = true;
    }
    // The note goes once the Library has the release: until then the next sync can still read it.
    if st.try_save().is_ok() {
        kept_apk::drop(&cache, id);
    }
    st.jobs.lock().unwrap().remove(id);
    let mut p = Progress::new(id, "done", 1, 1);
    p.msg = Some("Installed by Android".into());
    report(p);
    Ok(())
}

/// Android's "Install this app?", one game at a time (`ask_turn`).
async fn ask_to_install(id: &str, path: &str, cancel: &AtomicBool, report: &(dyn Fn(Progress) + Send + Sync)) -> Res<Value> {
    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let waiting = || report(Progress { step: Some("turn"), ..Progress::new(id, "installing", 0, 0) });
    let ask = || {
        report(Progress::new(id, "installing", 0, 0));
        call_async("install", json!({ "path": path }))
    };
    let call_off = || async {
        let _ = call_async::<Value>("cancelInstall", json!({})).await;
    };
    crate::ask_turn::ask(&TURN, cancel, waiting, ask, call_off).await
}

/// Opens the installed game. A game with save places in shared storage gets a session, finished
/// (its saves copied, and sent with cloud saves on) when the launcher comes back to the front:
/// Android doesn't say when another app closes.
pub fn open(app: &AppHandle, st: &App, id: &str) -> Res<()> {
    let pkg = package_of(st, id)?;
    // Recomp Achievements: the game's channel, passed in the intent that opens it (a game that's
    // still running and connected keeps the one it has).
    let session = crate::ach::channel_of(id).or_else(|| ach_start(app, st, id));
    if let Err(e) = call::<Value>("open", json!({ "pkg": pkg, "session": session })) {
        if session.is_some() && crate::ach::channel_of(id).is_none() {
            crate::ach::abort(app, id);
        }
        return Err(e);
    }
    let mut l = st.lib.lock().unwrap();
    let g = l.installed.get_mut(id).map(|g| {
        g.last_played = library::now();
        g.clone()
    });
    drop(l);
    st.save();
    if let Some(g) = g {
        if !crate::cloud::spots_of(st, id, &g).is_empty() {
            crate::cloud::set_after_play(&st.dir, id, true);
        }
    }
    Ok(())
}

/// A new achievements session for the game, as on a PC (`ach::start`), or None when they're off
/// for this account.
fn ach_start(app: &AppHandle, st: &App, id: &str) -> Option<String> {
    let g = st.lib.lock().unwrap().installed.get(id).cloned()?;
    let cat = list_on_disk(st);
    let origin = catalog::app(&cat, id).map(|e| str_of(e, "origin").to_string()).unwrap_or_default();
    crate::ach::start(app, crate::ach::Start { id, play_id: id, name: &g.name, version: &g.tag, install: &g.path, origin: &origin, prof: None, catalog_folder: None, title: None, roots: vec![] })
}

/// Whether the launcher may install apps; with `ask`, Android's page to allow it opens when not.
pub fn install_allowed(ask: bool) -> Res<bool> {
    let v: Value = call(if ask { "canInstall" } else { "installAllowed" }, json!({}))?;
    Ok(v.get("ok").and_then(Value::as_bool).unwrap_or(false))
}

/// A session of a game's app, as the launcher timed it, added to its play time like a PC's: the
/// launcher only sees it opened, so the time runs until the player came back.
pub fn played(st: &App, id: &str, secs: u64) -> Res<()> {
    let now = library::now();
    let mut l = st.lib.lock().unwrap();
    let Some(g) = l.installed.get_mut(id) else { return Ok(()) };
    g.played_secs += secs;
    g.last_played = now;
    if secs >= 10 {
        g.sessions.push([now.saturating_sub(secs), secs]);
        let n = g.sessions.len();
        if n > 500 {
            g.sessions.drain(..n - 500);
        }
    }
    drop(l);
    st.save();
    Ok(())
}

/// Whether the player has allowed All files access, which cloud saves need for a game's folders in
/// shared storage: `{granted, root, device}`. Keeps the shared storage folder for the save code
/// (`saves::set_storage`) and the phone's name for its copies.
pub fn files_access() -> Res<Value> {
    let v: Value = call("filesAccess", json!({}))?;
    let granted = v.get("granted").and_then(Value::as_bool).unwrap_or(false);
    let root = v.get("root").and_then(Value::as_str).unwrap_or("");
    crate::saves::set_storage(if granted && !root.is_empty() { Some(root.into()) } else { None });
    crate::saves::set_phone_name(v.get("device").and_then(Value::as_str).unwrap_or(""));
    Ok(json!({ "granted": granted }))
}

/// Easy Setup: the player's own copies of the list's games, found in shared storage
/// (`phone_copies`), as `{access, looked, files: [{path, name, folder, size, region, games}]}`.
/// `look`: look through the phone again; otherwise the last look, kept on disk. Each look is handed
/// to Android's file picker (`CopiesProvider.kt`), so a game that asks for its file gets the copy
/// from there. `access` is false until the player allows All files access (nothing can be found
/// without it), `looked` false until the first look.
pub async fn copies(st: &App, look: bool) -> Res<Value> {
    let kept = st.dir.join("cache/phone-copies.json");
    let access = tokio::task::spawn_blocking(files_access).await.map_err(|e| Error::Msg(e.to_string()))?.ok().and_then(|v| v.get("granted").and_then(Value::as_bool)).unwrap_or(false);
    let root = crate::saves::storage().filter(|_| access);
    let Some(root) = root.filter(|_| look) else {
        let last = std::fs::read(&kept).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
        let files = last.as_ref().and_then(|v| v.get("files")).cloned().filter(Value::is_array);
        return Ok(json!({ "access": access, "looked": files.is_some(), "files": files.unwrap_or_else(|| json!([])) }));
    };
    let cat = list_on_disk(st);
    let (installed, proton) = {
        let l = st.lib.lock().unwrap();
        (crate::by_id(&l), l.settings.proton)
    };
    let files = tokio::task::spawn_blocking(move || {
        let found = crate::phone_copies::look(&root);
        crate::phone_copies::copies(&cat, &found, &root, &crate::CopyTypes::new(&installed, proton))
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))?;
    let out = json!({ "files": files });
    if let Some(d) = kept.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    let _ = std::fs::write(&kept, out.to_string());
    // What Android's file picker offers under RecompLauncher: these files, and only these.
    let offer = json!({ "text": json!(files.iter().map(|c| json!({ "path": c.path, "name": c.name, "size": c.size })).collect::<Vec<_>>()).to_string() });
    let _ = call_async::<Value>("offerCopies", offer).await;
    Ok(json!({ "access": true, "looked": true, "files": files }))
}

/// Check My Copy: the copy found for this game against the versions its developer lists
/// (`phone_copies::check`). `path`: the file the page shows, so the answer is never about another
/// one. Only a file the last look found for that game is read.
pub async fn check_copy(st: &App, id: &str, path: &str) -> Res<Value> {
    let last: Value = std::fs::read(st.dir.join("cache/phone-copies.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    let has = |c: &&Value| str_of(c, "path") == path && c.get("games").and_then(Value::as_array).is_some_and(|g| g.iter().any(|x| x.as_str() == Some(id)));
    let gone = || Error::Msg("Your copy of the game isn't there anymore".into());
    let path = last.get("files").and_then(Value::as_array).into_iter().flatten().find(has).map(|c| str_of(c, "path").to_string()).ok_or_else(gone)?;
    let cat = list_on_disk(st);
    let app = catalog::app(&cat, id).cloned().unwrap_or_default();
    let read = tokio::task::spawn_blocking(move || crate::phone_copies::check(&app, std::path::Path::new(&path))).await.map_err(|e| Error::Msg(e.to_string()))?;
    let found = read.map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { gone() } else { Error::Io(e) })?;
    Ok(json!(found))
}

/// Opens Android's All files access page for the launcher.
pub fn ask_files_access() -> Res<Value> {
    call("askFilesAccess", json!({}))
}

/// Said when a game is still there after Android's Uninstall question: the player said no.
const STILL_INSTALLED: &str = "It's still installed, so nothing changed.";

/// Android's own Uninstall question. The game leaves the Library once it's gone: taken out before
/// the answer, a no gave it back without the player's choices for it.
pub fn uninstall(st: &App, id: &str) -> Res<Value> {
    // An app the player added themselves only leaves the Library: it was on the phone before.
    if !id.starts_with(OWN) {
        let pkg = package_of(st, id)?;
        call::<Value>("uninstall", json!({ "pkg": pkg })).map_err(|e| match e {
            Error::Cancelled => Error::Msg(STILL_INSTALLED.into()),
            e => e,
        })?;
    }
    if let Some(g) = st.lib.lock().unwrap().forget(id) {
        remove_folder(&g.path);
    }
    st.save();
    Ok(json!({ "left": 0, "android": true }))
}

static SYNC_TURN: Mutex<()> = Mutex::new(());

/// The Library as Android has it: a game installed from its list (by this launcher or not) is in
/// it, one uninstalled outside the launcher isn't. True when the Library changed.
pub fn sync(st: &App) -> bool {
    // One check at a time (the page can ask for two at once). A check only takes out games that were
    // in the Library when it started, so it has to see what the check before it put there: that one
    // may have put a game back that Android was still uninstalling.
    let _turn = SYNC_TURN.lock().unwrap_or_else(|e| e.into_inner());
    let cat = list_on_disk(st);
    let apps: Vec<&Value> = cat.get("apps").and_then(Value::as_array).map(|a| a.iter().collect()).unwrap_or_default();
    let by_pkg: HashMap<String, &Value> = apps.iter().filter_map(|e| Some((str_of(e, "android_package").to_string(), *e)).filter(|(p, _)| !p.is_empty())).collect();
    // Looked up before Android is asked: only one of these can be gone when Android doesn't name it.
    let asked = st.lib.lock().unwrap().android_games(by_pkg.iter().map(|(pkg, e)| (pkg.as_str(), str_of(e, "id"))));
    // Apps the player added themselves (Bring Your Own Recomps) leave the Library when they're gone too.
    let own: Vec<String> = asked.iter().filter(|g| g.id.starts_with(OWN)).map(|g| g.pkg.clone()).collect();
    let mut pkgs: Vec<String> = by_pkg.keys().cloned().collect();
    pkgs.extend(own.iter().cloned());
    if pkgs.is_empty() {
        return false;
    }
    // When Android couldn't list the apps, the Library stays as it is: every game would otherwise
    // look uninstalled and leave it.
    let Some(on_device) = installed(&pkgs) else {
        crate::trail::note("Android sync: Android couldn't list the installed apps, so the Library was left as it is");
        return false;
    };
    find_doors(&by_pkg, &own, &on_device);
    let lib_dir = st.lib.lock().unwrap().settings.library_dir.clone();
    let mut l = st.lib.lock().unwrap();
    let gone = l.forget_uninstalled(&asked, &on_device, |id| st.jobs.lock().unwrap().contains_key(id));
    for g in &gone {
        remove_folder(&g.path);
    }
    let mut changed = !gone.is_empty();
    for (pkg, e) in &by_pkg {
        let id = str_of(e, "id");
        let here = on_device.contains_key(pkg);
        let listed = l.installed.contains_key(id);
        if here && !listed {
            // Installed outside the launcher.
            let folder = lib_dir.join(library::folder_name(id));
            let _ = std::fs::create_dir_all(&folder);
            let current = on_device.get(pkg).copied().unwrap_or(0) >= e.get("android_version_code").and_then(Value::as_i64).unwrap_or(i64::MAX);
            l.put(id, Installed {
                id: id.into(),
                name: str_of(e, "name").into(),
                repo: str_of(e, "repo").into(),
                // An older version than the list's shows as an update.
                tag: if current { str_of(e, "tag").into() } else { String::new() },
                version: if current { str_of(e, "version").into() } else { String::new() },
                path: folder,
                installed_at: library::now(),
                updated_at: library::now(),
                setup_checked: true,
                ..Default::default()
            });
            changed = true;
        }
    }
    drop(l);
    let done = finish_waiting(st);
    changed |= !done.is_empty();
    // A download is only let go of once the Library has its release: the next look tries again.
    if changed && st.try_save().is_ok() {
        let_go(st, &done);
    }
    changed
}

/// Which installed games carry a save door (door.rs), asked each time the Library follows the device:
/// a game's update can add one. Left as it was when Android couldn't say.
fn find_doors(by_pkg: &HashMap<String, &Value>, own: &[String], on_device: &HashMap<String, i64>) {
    let mut ids: HashMap<String, String> = by_pkg.iter().map(|(pkg, e)| (pkg.clone(), str_of(e, "id").to_string())).collect();
    ids.extend(own.iter().map(|pkg| (pkg.clone(), format!("{OWN}{pkg}"))));
    let pkgs: Vec<&String> = ids.keys().filter(|p| on_device.contains_key(*p)).collect();
    let Ok(v) = call::<Value>("doors", json!({ "pkgs": pkgs })) else { return };
    let Some(found) = v.as_object() else { return };
    let doors = found
        .iter()
        .filter_map(|(pkg, n)| Some((ids.get(pkg)?.clone(), (pkg.clone(), n.as_u64()? as usize))))
        .collect();
    crate::door::set(doors);
}

/// A game's folder in the launcher's storage, once the game is gone: empty but for the launcher's
/// copy of saves behind its save door, which goes with it (the cloud and the copies keep the saves).
fn remove_folder(path: &std::path::Path) {
    let _ = std::fs::remove_dir_all(path.join(".savedoor"));
    let _ = std::fs::remove_dir(path);
}

/// One of the save door commands (`doorPull`, `doorPush`) for a game's package and the launcher's
/// copy of its saves. Waits for Android, so never on the async threads.
pub fn door_call(cmd: &str, pkg: &str, dir: &std::path::Path) -> Res<()> {
    call::<Value>(cmd, json!({ "pkg": pkg, "dir": dir.to_string_lossy() })).map(|_| ())
}

/// Bring Your Own Recomps: every app with an icon on the phone's home screen, as
/// `[{pkg, name, icon}]` (the icon a small PNG in base64).
pub async fn apps() -> Res<Value> {
    let v: Value = call_async("apps", json!({})).await?;
    Ok(v.get("apps").cloned().unwrap_or_else(|| json!([])))
}

/// Adds an app on the phone to the Library as a game: its own name, and a cover and icon drawn
/// from its icon (the player can change them like any other game's). Gives its id.
pub async fn add_app(st: &App, pkg: &str) -> Res<String> {
    let v: Value = call_async("appArt", json!({ "pkg": pkg })).await?;
    let id = format!("{OWN}{pkg}");
    let covers = st.dir.join("covers");
    std::fs::create_dir_all(&covers)?;
    let base = library::folder_name(&id);
    let picture = |kind: &str| -> Option<std::path::PathBuf> {
        use base64::Engine as _;
        let b = base64::engine::general_purpose::STANDARD.decode(str_of(&v, kind)).ok().filter(|b| !b.is_empty())?;
        let file = covers.join(format!("{base}-{kind}.png"));
        std::fs::write(&file, b).ok()?;
        Some(file)
    };
    let (cover, icon) = (picture("cover"), picture("icon"));
    let lib_dir = st.lib.lock().unwrap().settings.library_dir.clone();
    let folder = lib_dir.join(&base);
    let _ = std::fs::create_dir_all(&folder);
    let name = match str_of(&v, "name") {
        "" => pkg.to_string(),
        n => n.to_string(),
    };
    let mut l = st.lib.lock().unwrap();
    if !l.installed.contains_key(&id) {
        l.put(&id, Installed {
            id: id.clone(),
            name,
            path: folder,
            installed_at: library::now(),
            updated_at: library::now(),
            setup_checked: true,
            cover_file: cover,
            icon_file: icon,
            ..Default::default()
        });
    }
    drop(l);
    st.save();
    Ok(id)
}

