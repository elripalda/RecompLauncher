//! What a plugin's game is: its name, cover and a few facts from IGDB, by the number the plugin gave
//! (docs/PLUGINS.md). The website asks IGDB and keeps the answer; the launcher asks the website once
//! per game and keeps what it says with the game. One it couldn't ask about yet plays all the same
//! and is asked about again at the launcher's next start.

use crate::library::{folder_name, now};
use crate::{App, Error, Res};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

/// The one place covers come from.
const PICTURES: &str = "https://images.igdb.com/";

/// Named as the catalog's `about` is: the game's page shows both the same way.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Info {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub summary: String,
    /// The year it came out.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub released: String,
    /// Its console, when it came out on one only.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub origin: String,
    /// Its page on IGDB.
    pub url: String,
    /// Its cover's address until the picture is on this PC, then empty.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub cover: String,
}

/// Where to ask: the website and IGDB's picture server, or a test's own.
struct Sources {
    site: String,
    pictures: String,
}

/// Asks about one game that was just added, in the background.
pub fn ask_about(app: &AppHandle, id: &str) {
    ask(app, vec![id.to_string()]);
}

/// At the launcher's start: every game still waiting for its answer or its cover.
pub fn ask_waiting(app: &AppHandle) {
    ask(app, waiting(&app.state::<App>()));
}

fn ask(app: &AppHandle, ids: Vec<String>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let from = Sources { site: crate::net::base(), pictures: PICTURES.into() };
        let changed = |id: &str| _ = app.emit("plugin-game-info", id);
        ask_each(&app.state::<App>(), &ids, &from, changed).await;
    });
}

/// Each game's question, then its cover: each is done once. `changed` hears about every game that
/// got something. A website that can't answer ends the round: the other games would only hear the
/// same. A cover that doesn't come skips that game alone, so one that's gone holds up no other. One
/// round at a time: a game added twice in a row is found answered by the second one.
async fn ask_each(st: &App, ids: &[String], from: &Sources, changed: impl Fn(&str)) {
    static ROUND: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _alone = ROUND.lock().await;
    for id in ids {
        let before = record(st, id);
        if let Err(e) = ask_website(st, id, from).await {
            return crate::trail::note(format!("Info for {id}: not now ({e}), asked again at the next start"));
        }
        if let Err(e) = bring_cover(st, id).await {
            crate::trail::note(format!("Cover for {id}: not now ({e}), tried again at the next start"));
        }
        if record(st, id) != before {
            changed(id);
        }
    }
}

fn waiting(st: &App) -> Vec<String> {
    let l = st.lib.lock().unwrap();
    let waits = |by: &crate::plugin_games::AddedBy| by.igdb.is_some() || by.info.as_ref().is_some_and(|i| !i.cover.is_empty());
    l.installed.values().filter(|g| g.added_by.as_ref().is_some_and(waits)).map(|g| g.id.clone()).collect()
}

fn record(st: &App, id: &str) -> Option<crate::plugin_games::AddedBy> {
    st.lib.lock().unwrap().installed.get(id)?.added_by.clone()
}

/// The question, while it's still to be asked.
async fn ask_website(st: &App, id: &str, from: &Sources) -> Res<()> {
    let Some(igdb) = record(st, id).and_then(|by| by.igdb) else { return Ok(()) };
    let answer = look_up(st, igdb, from).await?;
    keep_answer(st, id, answer);
    Ok(())
}

/// The cover the answer named, while it's still to come. One the player picked stays.
async fn bring_cover(st: &App, id: &str) -> Res<()> {
    let cover = record(st, id).and_then(|by| by.info).map(|i| i.cover).unwrap_or_default();
    if cover.is_empty() {
        return Ok(());
    }
    if !has_cover(st, id) {
        keep_cover(st, id, &cover).await?;
    }
    change(st, id, |g| {
        if let Some(info) = g.added_by.as_mut().and_then(|by| by.info.as_mut()) {
            info.cover = String::new();
        }
    });
    Ok(())
}

/// The website's answer: the game's name and info, or None when IGDB has no game with that number.
async fn look_up(st: &App, igdb: u32, from: &Sources) -> Res<Option<(String, Info)>> {
    let short = base36(igdb);
    let url = format!("{}/api/gamepick.php?a=search&src=igdb&q=igdb.com/g/{short}", from.site);
    let r = crate::net::send(st.http.get(&url).timeout(crate::net::LONGER), &url, false).await?;
    let v: Value = r.json().await?;
    // "Too many questions" and "IGDB didn't answer" come this way too, with a 200. So would another
    // database's answer, which would have searched for the link's text.
    if v["ok"] != true || v["src"] != "igdb" {
        return Err(Error::Msg(v["error"].as_str().unwrap_or("the website couldn't say").into()));
    }
    let number = igdb.to_string();
    let Some(game) = v["games"].as_array().into_iter().flatten().find(|g| g["id"] == number.as_str()) else { return Ok(None) };
    let text = |key: &str, most: usize| game[key].as_str().unwrap_or("").trim().chars().take(most).collect::<String>();
    let consoles: Vec<&str> = game["consoles"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let cover = text("cover", 300);
    let info = Info {
        summary: text("summary", 2000),
        released: text("year", 4),
        origin: if let [only] = consoles[..] { only.into() } else { String::new() },
        url: format!("https://www.igdb.com/g/{short}"),
        // The bigger of IGDB's covers: Big Picture shows them large.
        cover: if cover.starts_with(&from.pictures) { cover.replace("/t_cover_big/", "/t_cover_big_2x/") } else { String::new() },
    };
    Ok(Some((text("name", 80), info)))
}

/// IGDB's short links have the game's number in base 36: igdb.com/g/sc is game 1020.
fn base36(mut n: u32) -> String {
    let mut digits = vec![];
    while n > 0 {
        digits.push(char::from_digit(n % 36, 36).unwrap_or('0'));
        n /= 36;
    }
    digits.iter().rev().collect()
}

fn keep_answer(st: &App, id: &str, answer: Option<(String, Info)>) {
    change(st, id, |g| {
        let Some(by) = g.added_by.as_mut() else { return };
        by.igdb = None;
        let Some((name, info)) = answer else { return };
        by.info = Some(info);
        if !name.is_empty() {
            g.name = name;
        }
    });
}

fn change(st: &App, id: &str, change: impl FnOnce(&mut crate::library::Installed)) {
    if let Some(g) = st.lib.lock().unwrap().installed.get_mut(id) {
        change(g);
    }
    st.save();
}

fn has_cover(st: &App, id: &str) -> bool {
    st.lib.lock().unwrap().installed.get(id).is_some_and(|g| g.cover_file.is_some())
}

/// The cover, kept as one the player picks in Customize is, under a name Customize never gives.
async fn keep_cover(st: &App, id: &str, url: &str) -> Res<()> {
    let bytes = crate::media::get(&st.http, &st.dir.join("cache/img"), url).await.unwrap_or_default();
    let ext = match crate::media::mime(&bytes) {
        "image/jpeg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        _ => return Err(Error::Msg("its cover didn't come".into())),
    };
    let covers = st.dir.join("covers");
    tokio::fs::create_dir_all(&covers).await?;
    let file = covers.join(format!("{}-cover-igdb-{}.{ext}", folder_name(id), now()));
    tokio::fs::write(&file, bytes).await?;
    // Looked at again under the lock: the player may have picked one while this came down.
    let mut l = st.lib.lock().unwrap();
    match l.installed.get_mut(id).filter(|g| g.cover_file.is_none()) {
        Some(g) => g.cover_file = Some(file),
        None => _ = std::fs::remove_file(&file),
    }
    Ok(())
}

#[cfg(test)]
#[path = "plugin_info_tests.rs"]
mod tests;
