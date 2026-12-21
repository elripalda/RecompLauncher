//! iOS: the games are iPhone apps (`.ipa`) from the release the website's iOS fields name
//! (`ios` in each catalog entry, read as `catalog::ios_view`). iPhones don't let one app install,
//! open or uninstall another, so Get hands the game's file to AltStore or SideStore, which install
//! it with the player's own Apple ID. The game then lives on the Home Screen: the Library keeps the
//! games sent from here, for their updates, and forgets one only when the player says so.

use crate::catalog::{self, Release};
use crate::install::Progress;
use crate::library::{self, Installed};
use crate::{str_of, App, Error, Res};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

/// Said when Play is pressed: the game is opened from the Home Screen.
pub const OPEN_FROM_HOME: &str = "Open the game from your Home Screen. iPhones don't let one app open another.";
const RELEASE_GONE: &str = "Its release isn't on its project anymore.";
const NO_IPA: &str = "Its release has no iPhone app in it anymore.";
const NO_ALTSTORE: &str = "AltStore isn't on this iPhone. Install it first, or pick SideStore in Settings.";
const NO_SIDESTORE: &str = "SideStore isn't on this iPhone. Install it first, or pick AltStore in Settings.";

/// The store the player picked to install with (`ios_store` in the window's settings): AltStore
/// unless SideStore was picked.
fn store_of(st: &App) -> String {
    let l = st.lib.lock().unwrap();
    l.settings.ui.get("ios_store").and_then(Value::as_str).unwrap_or("altstore").to_string()
}

/// Opens the store on its link. iOS says whether an app took the link (the frame's `open`), which
/// is how a store that isn't installed is told from one that opened.
async fn hand_over(app: &AppHandle, link: &str) -> Result<(), String> {
    let frame = app.try_state::<tauri_plugin_ios_frame::Frame<tauri::Wry>>().ok_or("the window isn't up yet")?;
    let answer = frame.run_async("open", json!({ "url": link })).await?;
    if answer.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err("no app on this iPhone opens its links".into());
    }
    Ok(())
}

/// Finds the game's iPhone app in its release and opens AltStore or SideStore on it. Called from
/// `do_install` in place of the PC's download and unpacking: the store downloads the file itself.
/// `want`: an older release the player picked (Updates), else the one the list has.
pub async fn install(app: &AppHandle, st: &App, id: &str, want: Option<String>, cancel: Arc<AtomicBool>) -> Res<()> {
    let report = |p: Progress| crate::tell_install(app, p);
    report(Progress::new(id, "prepare", 0, 0));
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

/// The game leaves the Library. The app itself stays on the Home Screen until the player deletes
/// it there: nothing else can.
pub fn uninstall(st: &App, id: &str) -> Res<Value> {
    // Being sent to the store right now: that install would put it back once it ends.
    if st.jobs.lock().unwrap().contains_key(id) {
        return Err(Error::Msg(crate::MOVING.into()));
    }
    if let Some(g) = st.lib.lock().unwrap().forget(id) {
        let _ = std::fs::remove_dir(&g.path);
    }
    st.save();
    Ok(json!({ "left": 0, "ios": true }))
}
