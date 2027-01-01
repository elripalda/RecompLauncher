//! New builds the moment they're out. The website names a push channel in launcher/version.json
//! ("push": an https address that streams server-sent events, an ntfy.sh topic's /sse for one),
//! and the launcher keeps listening to it while it runs. A message there only says "look now":
//!
//! - "launcher": the launcher reads version.json again and, if
//!   there's a newer RecompLauncher, says so the same way as its own checks.
//! - "game <id>" (or JSON {"type":"game","id":...}): a recomp put out a release; launchers that
//!   have it installed look at its releases again and show the update.
//! - "catalog": the list changed; it's read again and the window shows the new one.
//!
//! Nothing in a message is trusted beyond that: what to install and its checksum still come from
//! recomplauncher.com. A push reaches every open launcher at once, so each one waits a random time
//! of up to fifteen minutes before it looks, and acts on each kind (and each game) at most once
//! every six hours, whatever arrives. Anything not understood is ignored. Nothing is asked while the site is resting after
//! trouble. "Look for updates when the launcher opens" off in Settings turns the listening off too.

use crate::clock::Mark;
use crate::App;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, PartialEq)]
enum Push {
    Launcher,
    Game(String),
    Catalog,
}

/// What one event's data asks for. Keep-alives and the channel's own notices ask for nothing.
fn read(data: &str) -> Option<Push> {
    let data = data.trim();
    if data.is_empty() {
        return None;
    }
    // ntfy wraps what was published: {"event":"message","message":"game zelda64recomp"}.
    let (text, v) = match serde_json::from_str::<Value>(data) {
        Ok(v) if v.is_object() => {
            let ev = v.get("event").and_then(Value::as_str).unwrap_or("message");
            if ev != "message" {
                return None;
            }
            match v.get("message").and_then(Value::as_str) {
                Some(m) => (m.trim().to_string(), serde_json::from_str::<Value>(m).ok().filter(Value::is_object)),
                None => (String::new(), Some(v)),
            }
        }
        _ => (data.to_string(), None),
    };
    if let Some(v) = v {
        let kind = v.get("type").and_then(Value::as_str).unwrap_or("");
        let id = v.get("id").and_then(Value::as_str).unwrap_or("").trim();
        return match kind {
            "game" if !id.is_empty() => Some(Push::Game(id.to_string())),
            "catalog" => Some(Push::Catalog),
            "launcher" => Some(Push::Launcher),
            _ => None,
        };
    }
    let mut w = text.split_whitespace();
    match (w.next().unwrap_or("").to_ascii_lowercase().as_str(), w.next()) {
        ("game", Some(id)) => Some(Push::Game(id.to_string())),
        ("catalog", _) => Some(Push::Catalog),
        ("launcher", _) => Some(Push::Launcher),
        // Anything else asks for nothing.
        _ => None,
    }
}

/// The channel version.json names, if any (https only). The copy on disk is used when there is
/// one (any age): reconnecting doesn't ask the site.
async fn channel(app: &AppHandle) -> Option<String> {
    let st = app.state::<App>();
    let v = crate::version_json(&st, u64::MAX, false).await?;
    v.get("push").and_then(Value::as_str).map(str::trim).filter(|u| u.starts_with("https://")).map(String::from)
}

fn on(app: &AppHandle) -> bool {
    app.state::<App>().lib.lock().unwrap().settings.check_updates
}

/// Up to fifteen minutes, different on every PC, so a push doesn't bring every launcher at once.
fn spread() -> Duration {
    Duration::from_secs_f64(5.0 + 895.0 * crate::net::random())
}

/// A few seconds to a minute, for reconnecting to the channel.
fn little() -> Duration {
    Duration::from_secs_f64(2.0 + 58.0 * crate::net::random())
}

/// How long one kind of push (one game's, for a game) is ignored after it's been acted on. The
/// list's own push comes each time a release goes out on the site, so it's taken again after 20
/// minutes: asking costs a few bytes when nothing changed, and a second release the same day isn't
/// left for the half-hourly look.
fn quiet_for(p: &Push) -> Duration {
    match p {
        Push::Catalog => Duration::from_secs(20 * 60),
        _ => Duration::from_secs(6 * 3600),
    }
}

/// The project a pushed game's releases are asked of, as the update check reads them: the one the
/// catalog lists now, not the one it was installed from. None for a game the store doesn't have
/// anymore: there's no update to look for.
fn repo_for(st: &App, g: &crate::library::Installed) -> Option<String> {
    crate::project_on_disk(st, g).ok()
}

async fn act(app: AppHandle, p: Push) {
    crate::clock::wait(spread()).await;
    match p {
        Push::Launcher => crate::look_for_launcher(&app).await,
        Push::Game(id) => {
            let st = app.state::<App>();
            let g = st.lib.lock().unwrap().installed.get(&id).cloned();
            let Some(g) = g.filter(|g| !g.repo.is_empty() && !g.local) else { return };
            let Some(repo) = repo_for(&st, &g) else { return };
            // Its releases looked at again now, past the usual six-hour copy.
            if crate::catalog::releases_refresh(&st.http, &st.dir, &repo).await.map(|f| f.offline).unwrap_or(true) {
                return;
            }
            let _ = app.emit("push", json!({"type": "game", "id": id}));
        }
        Push::Catalog => crate::catalog_in_background(&app).await,
    }
}

/// Whether a push starts an act for its kind: not while the kind's last act is still to finish
/// (it looks when it runs, so it sees this news too), nor within the kind's quiet time. After a
/// long sleep the quiet time is over while an act from before the sleep hasn't run yet.
fn starts_act(acting: bool, last: Option<Mark>, quiet: Duration) -> bool {
    if acting {
        return false;
    }
    last.map_or(true, |t| t.elapsed() >= quiet)
}

/// Listens for as long as the launcher runs, connecting again after a drop (sooner after a
/// connection that lasted, later after one that failed straight away).
pub fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut wait = 5u64;
        // When each kind was last acted on, on the clock that counts sleep (clock.rs).
        let mut last: HashMap<String, Mark> = HashMap::new();
        // The act each kind last started (see `starts_act`).
        let mut acts: HashMap<String, tauri::async_runtime::JoinHandle<()>> = HashMap::new();
        loop {
            if !on(&app) {
                crate::clock::wait(Duration::from_secs(300)).await;
                continue;
            }
            let Some(url) = channel(&app).await else {
                crate::clock::wait(Duration::from_secs(1800)).await;
                continue;
            };
            // How long the connection held, on `Instant`: one still waiting for its answer when the
            // PC went to sleep didn't hold, however long the sleep.
            let began = Instant::now();
            let st = app.state::<App>();
            let resp = st.http.get(&url).header("Accept", "text/event-stream").send().await;
            if let Ok(mut r) = resp.and_then(|r| r.error_for_status()) {
                let mut buf = String::new();
                // A channel that's gone quiet for longer than its keep-alives is dropped and made again.
                while let Ok(Ok(Some(chunk))) = tokio::time::timeout(Duration::from_secs(150), r.chunk()).await {
                    buf.push_str(&String::from_utf8_lossy(&chunk));
                    while let Some(i) = buf.find('\n') {
                        let line = buf[..i].trim_end_matches('\r').to_string();
                        buf.drain(..=i);
                        let Some(data) = line.strip_prefix("data:") else { continue };
                        let Some(p) = read(data) else { continue };
                        let key = match &p {
                            Push::Launcher => "launcher".to_string(),
                            Push::Game(id) => format!("game {id}"),
                            Push::Catalog => "catalog".to_string(),
                        };
                        let acting = acts.get(&key).is_some_and(|a| !a.inner().is_finished());
                        if !starts_act(acting, last.get(&key).copied(), quiet_for(&p)) {
                            continue;
                        }
                        if last.len() > 200 {
                            last.retain(|_, t| t.elapsed() < Duration::from_secs(6 * 3600));
                            acts.retain(|_, a| !a.inner().is_finished());
                        }
                        last.insert(key.clone(), Mark::now());
                        acts.insert(key, tauri::async_runtime::spawn(act(app.clone(), p)));
                    }
                    if buf.len() > 65_536 {
                        buf.clear();
                    }
                    if !on(&app) {
                        break;
                    }
                }
            }
            wait = if began.elapsed() > Duration::from_secs(120) { 5 } else { (wait * 2).min(600) };
            crate::clock::wait(Duration::from_secs(wait) + little()).await;
        }
    });
}

#[cfg(test)]
mod tests {
    /// A game installed from `old/proj`, and the catalog on disk listing it as `listed` (none: no repo).
    fn moved_game(name: &str, listed: Option<&str>) -> (crate::App, crate::library::Installed) {
        let d = std::env::temp_dir().join(format!("rl-push-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("cache")).unwrap();
        let entry = match listed {
            Some(r) => serde_json::json!({ "id": "g", "repo": r }),
            None => serde_json::json!({ "id": "g" }),
        };
        std::fs::write(d.join("cache/pc-catalog.json"), serde_json::json!({ "apps": [entry] }).to_string()).unwrap();
        let g = crate::library::Installed { id: "g".into(), repo: "old/proj".into(), ..Default::default() };
        (crate::tests::app_in(&d, crate::library::Library::default()), g)
    }

    #[test]
    fn a_pushed_game_is_asked_of_the_project_the_catalog_lists_now() {
        let (st, g) = moved_game("moved", Some("new/proj"));
        assert_eq!(repo_for(&st, &g).as_deref(), Some("new/proj"));
    }

    #[test]
    fn a_pushed_game_the_catalog_lists_no_project_for_keeps_its_own() {
        let (st, g) = moved_game("unlisted", None);
        assert_eq!(repo_for(&st, &g).as_deref(), Some("old/proj"));
    }

    #[test]
    fn a_pushed_game_the_store_took_off_is_not_asked_about() {
        let (st, g) = moved_game("taken-off", None);
        let list = serde_json::json!({ "apps": [{ "id": "g", "custom": true }] });
        std::fs::write(st.dir.join("cache/pc-catalog.json"), list.to_string()).unwrap();
        assert_eq!(repo_for(&st, &g), None);
    }

    // The player's own games are read without the list too, which then has no other game in it.
    #[test]
    fn a_pushed_game_keeps_its_project_while_the_list_isnt_there() {
        let (st, g) = moved_game("no-list", None);
        std::fs::remove_file(st.dir.join("cache/pc-catalog.json")).unwrap();
        crate::catalog::save_mine(&st.dir, &[serde_json::json!({ "id": "gh-me-game", "repo": "me/game", "custom": true })]).unwrap();
        assert_eq!(repo_for(&st, &g).as_deref(), Some("old/proj"));
    }

    use super::*;

    const SIX_HOURS: Duration = Duration::from_secs(6 * 3600);

    #[test]
    fn a_first_push_starts_an_act() {
        assert!(starts_act(false, None, SIX_HOURS));
    }

    #[test]
    fn a_push_within_the_quiet_time_starts_none() {
        assert!(!starts_act(false, Some(Mark::now()), SIX_HOURS));
    }

    #[test]
    fn a_push_once_the_quiet_time_is_over_starts_an_act() {
        assert!(starts_act(false, Some(Mark::now()), Duration::ZERO));
    }

    #[test]
    fn a_push_while_the_kinds_last_act_is_still_to_run_starts_none() {
        // Asleep past the quiet time, with the act from before the sleep not run yet.
        assert!(!starts_act(true, Some(Mark::now()), Duration::ZERO));
    }

    #[test]
    fn reads_pushes() {
        assert_eq!(read(r#"{"id":"x","time":1,"event":"keepalive","topic":"t"}"#), None);
        assert_eq!(read(r#"{"id":"x","time":1,"event":"open","topic":"t"}"#), None);
        assert_eq!(read(r#"{"event":"message","message":"launcher"}"#), Some(Push::Launcher));
        assert_eq!(read(r#"{"event":"message","message":"game zelda64recomp"}"#), Some(Push::Game("zelda64recomp".into())));
        assert_eq!(read(r#"{"event":"message","message":"{\"type\":\"catalog\"}"}"#), Some(Push::Catalog));
        assert_eq!(read(r#"{"type":"game","id":"botw-native"}"#), Some(Push::Game("botw-native".into())));
        assert_eq!(read("launcher"), Some(Push::Launcher));
        assert_eq!(read("hello there"), None);
        assert_eq!(read(r#"{"type":"whatever"}"#), None);
        assert_eq!(read(""), None);
    }
}
