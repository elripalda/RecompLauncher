//! iOS: the games are iPhone apps (`.ipa`) from the release the website's iOS fields name
//! (`ios` in each catalog entry, read as `catalog::ios_view`). Get puts them inside the launcher and
//! Play starts them there (ios_games.rs).
//!
//! The other way, for a player who picks it in Settings: iPhones don't let one app install or
//! uninstall another, so Get hands the game's file to AltStore or SideStore, which install
//! it with the player's own Apple ID. The game then lives on the Home Screen: the Library keeps the
//! games sent from here, for their updates, and forgets one only when the player says so.
//! Play asks iOS to open the game's app by its id (`open`). iOS has no public way to do that and
//! never says whether an app is installed, so when it doesn't open, the player is told to open it
//! from the Home Screen.

use crate::catalog::{self, Release};
use crate::install::Progress;
use crate::library::{self, Installed};
use crate::{ios_games, str_of, App, Error, Res};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

/// Said when Play couldn't open the game: it's opened from the Home Screen.
pub const OPEN_FROM_HOME: &str = "The launcher couldn't open the game. Open it from your Home Screen.";
const RELEASE_GONE: &str = "Its release isn't on its project anymore.";
const NO_IPA: &str = "Its release has no iPhone app in it anymore.";
const NO_ALTSTORE: &str = "AltStore isn't on this iPhone. Install it first, or pick SideStore in Settings.";
const NO_SIDESTORE: &str = "SideStore isn't on this iPhone. Install it first, or pick AltStore in Settings.";

/// The store the player picked to install with (`ios_get` in the window's settings): AltStore
/// unless SideStore was picked.
fn store_of(st: &App) -> String {
    let l = st.lib.lock().unwrap();
    l.settings.ui.get("ios_get").and_then(Value::as_str).unwrap_or("altstore").to_string()
}

/// The Swift side (plugins/ios-frame), once the window is up.
fn frame(app: &AppHandle) -> Result<tauri::State<'_, tauri_plugin_ios_frame::Frame<tauri::Wry>>, String> {
    app.try_state::<tauri_plugin_ios_frame::Frame<tauri::Wry>>().ok_or_else(|| "the window isn't up yet".to_string())
}

/// Opens the store on its link. iOS says whether an app took the link (the frame's `open`), which
/// is how a store that isn't installed is told from one that opened.
async fn hand_over(app: &AppHandle, link: &str) -> Result<(), String> {
    let answer = frame(app)?.run_async("open", json!({ "url": link })).await?;
    if answer.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err("no app on this iPhone opens its links".into());
    }
    Ok(())
}

/// The id of the game's app: the one kept when it was sent to the store, else the list's (a game
/// sent by a launcher from before the id was kept).
fn bundle_of(st: &App, id: &str) -> String {
    let kept = st.lib.lock().unwrap().installed.get(id).map(|g| g.bundle.clone()).unwrap_or_default();
    if !kept.is_empty() {
        return kept;
    }
    let cat = crate::cached_catalog(st);
    catalog::app(&cat, id).map(catalog::ios_bundle).unwrap_or_default()
}

/// The teams this launcher was signed by, as the frame's `signer` reads them on the iPhone. The
/// store signs the games with the same account, and puts its team at the end of their ids.
async fn teams(app: &AppHandle) -> Vec<String> {
    let base = app.config().identifier.clone();
    let Ok(frame) = frame(app) else { return vec![] };
    let answer = frame.run_async("signer", json!({ "base": base })).await.unwrap_or(Value::Null);
    let list = answer.get("teams").and_then(Value::as_array).cloned().unwrap_or_default();
    list.iter().filter_map(Value::as_str).map(str::to_string).collect()
}

/// Asks iOS to open the game's app, under each id it can have (`catalog::ios_bundle_ids`). The id
/// that opened, or why none did.
async fn open_app(app: &AppHandle, st: &App, id: &str) -> Result<String, String> {
    let bundle = bundle_of(st, id);
    if bundle.is_empty() {
        return Err("the list has no id for its app".into());
    }
    let ids = catalog::ios_bundle_ids(&bundle, &teams(app).await);
    let answer = frame(app)?.run_async("launch", json!({ "bundles": ids })).await?;
    if answer.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(format!("iOS opened none of {}", ids.join(", ")));
    }
    Ok(answer.get("bundle").and_then(Value::as_str).unwrap_or_default().to_string())
}

/// Play: opens the game's app. iOS doesn't say whether it's installed, so one that didn't open
/// (not installed yet, deleted, or an iOS that won't open apps for the launcher) gets
/// `OPEN_FROM_HOME`, and the window says where the game is.
pub async fn open(app: &AppHandle, st: &App, id: &str) -> Res<()> {
    let inside = st.lib.lock().unwrap().installed.get(id).filter(|g| g.inside).cloned();
    if let Some(g) = inside {
        return ios_games::launch(app, st, &g).await;
    }
    let opened = match open_app(app, st, id).await {
        Ok(bundle) => bundle,
        Err(why) => {
            crate::trail::note(format!("Play {id} (iOS): not opened ({why})"));
            return Err(Error::Msg(OPEN_FROM_HOME.into()));
        }
    };
    crate::trail::note(format!("Play {id} (iOS): opened {opened}"));
    if let Some(g) = st.lib.lock().unwrap().installed.get_mut(id) {
        g.last_played = library::now();
    }
    st.save();
    Ok(())
}

/// Finds the game's iPhone app in its release, and puts it inside the launcher or opens AltStore or
/// SideStore on it (which downloads the file itself). Called from `do_install` in place of the PC's
/// download and unpacking.
/// `want`: an older release the player picked (Updates), else the one the list has.
pub async fn install(app: &AppHandle, st: &App, id: &str, want: Option<String>, cancel: Arc<AtomicBool>) -> Res<()> {
    let report = |p: Progress| crate::tell_install(app, p);
    report(Progress::new(id, "prepare", 0, 0));
    let mut took = ios_games::Took::new();
    let cat = crate::getting_ready(catalog::catalog(&st.http, &st.dir, false), &cancel).await?.data;
    let entry = catalog::app(&cat, id).ok_or_else(|| Error::Msg("This game isn't listed anymore.".into()))?.clone();
    let repo = str_of(&entry, "repo").to_string();
    let listed = str_of(&entry, "tag").to_string();
    let tag = want.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| listed.clone());
    let picked = !crate::same_tag(&tag, &listed);
    let pattern = entry.get("assets").and_then(|a| a.get("ios")).and_then(Value::as_str).unwrap_or("").to_string();
    if pattern.is_empty() {
        return Err(Error::Msg("This game has no iPhone version yet.".into()));
    }
    crate::trail::note(format!("Install {id} (iOS): {repo} {tag}"));
    let rels: Vec<Release> = serde_json::from_value(crate::getting_ready(catalog::releases_within(&st.http, &st.dir, &repo, 600), &cancel).await?.data)?;
    // Fixed words, so the window can translate them; the trail names the release.
    let Some(rel) = rels.iter().find(|r| crate::same_tag(&r.tag_name, &tag)) else {
        crate::trail::note(format!("Install {id} (iOS): {tag} isn't on {repo} anymore"));
        return Err(Error::Msg(RELEASE_GONE.into()));
    };
    let Some(asset) = catalog::ios_asset(&rel.assets, &pattern).cloned() else {
        crate::trail::note(format!("Install {id} (iOS): {tag} has no file matching {pattern}"));
        return Err(Error::Msg(NO_IPA.into()));
    };
    if ios_games::inside(app, st).await {
        // As on a PC: only the project's own files, and SourceForge's only once the site checked them.
        let checked = asset.digest.as_deref().is_some_and(|d| d.starts_with("sha256:"));
        if catalog::is_sourceforge(&repo) && !checked {
            crate::trail::note(format!("Install {id} (iOS): {} has no checked SHA-256 yet", asset.name));
            return Err(Error::Msg("This file hasn't been checked yet. Try again later.".into()));
        }
        if !catalog::own_download(&repo, &asset.browser_download_url, rel.project_id) {
            crate::trail::note(format!("Install {id} (iOS): {} isn't one of its own project's files", asset.name));
            return Err(Error::Msg("That file isn't in this recomp's own releases, so it wasn't downloaded.".into()));
        }
        took.done("find");
        return ios_games::install(app, st, id, ios_games::Pick { entry, repo, tag, picked, asset, took }, cancel).await;
    }
    let store = store_of(st);
    let link = catalog::ios_store_link(&store, &asset.browser_download_url);
    // Cancel pressed while the releases were read: the store never opens and nothing is kept.
    if cancel.load(Ordering::Relaxed) {
        return Err(Error::Cancelled);
    }
    report(Progress::new(id, "installing", 0, 0));
    // Nothing is kept unless the store took the file: a game it never got isn't in the Library.
    if let Err(why) = hand_over(app, &link).await {
        crate::trail::note(format!("Install {id} (iOS): {store} didn't open ({why})"));
        return Err(Error::Msg(if store == "sidestore" { NO_SIDESTORE } else { NO_ALTSTORE }.into()));
    }
    crate::trail::note(format!("Install {id} (iOS): handed {} to {store}", asset.name));
    // In the Library like any game: its folder holds nothing (the Home Screen has the app), so it's
    // made empty in the launcher's own library folder.
    let prev = st.lib.lock().unwrap().installed.get(id).cloned();
    let lib_dir = st.lib.lock().unwrap().settings.library_dir.clone();
    let folder = lib_dir.join(library::folder_name(id));
    let _ = std::fs::create_dir_all(&folder);
    let now = library::now();
    let rec = Installed {
        id: id.into(),
        name: str_of(&entry, "name").into(),
        repo,
        version: if picked { tag.trim_start_matches(['v', 'V']).to_string() } else { str_of(&entry, "version").into() },
        tag,
        pinned: picked,
        path: folder,
        asset: asset.name.clone(),
        size: asset.size,
        bundle: catalog::ios_bundle(&entry),
        installed_at: prev.as_ref().map(|p| p.installed_at).unwrap_or(now),
        updated_at: now,
        played_secs: prev.as_ref().map(|p| p.played_secs).unwrap_or(0),
        last_played: prev.as_ref().map(|p| p.last_played).unwrap_or(0),
        sessions: prev.as_ref().map(|p| p.sessions.clone()).unwrap_or_default(),
        setup_checked: true,
        ..Default::default()
    };
    {
        let mut l = st.lib.lock().unwrap();
        l.put(id, rec);
        l.settings.asked_location = true;
    }
    let _ = st.try_save();
    st.jobs.lock().unwrap().remove(id);
    let mut p = Progress::new(id, "done", 1, 1);
    p.msg = Some(if store == "sidestore" { "Sent to SideStore" } else { "Sent to AltStore" }.into());
    report(p);
    Ok(())
}

/// A game inside the launcher is uninstalled, with or without its saves (`keep`). One on the Home
/// Screen only leaves the Library: the app stays there until the player deletes it, as nothing else
/// can.
pub fn uninstall(app: &AppHandle, st: &App, id: &str, keep: bool) -> Res<Value> {
    // Being sent to the store right now: that install would put it back once it ends.
    if st.jobs.lock().unwrap().contains_key(id) {
        return Err(Error::Msg(crate::MOVING.into()));
    }
    let inside = st.lib.lock().unwrap().installed.get(id).is_some_and(|g| g.inside);
    if inside {
        ios_games::remove(app, id, keep)?;
    }
    if let Some(g) = st.lib.lock().unwrap().forget(id) {
        let _ = std::fs::remove_dir(&g.path);
    }
    st.save();
    Ok(json!({ "left": 0, "ios": true, "inside": inside }))
}
