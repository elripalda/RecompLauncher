//! What the launcher has under way that closing it would cut short, and what would be lost. The
//! question before it closes (closing.rs), also for its own update, says each one in a line of its
//! own.
//!
//! Left out, because closing loses nothing of it: a save being copied or sent to the cloud after a
//! game (marked, and finished at the next start), a paused download, and what the launcher fetches
//! by itself and asks for again.

use crate::{App, SetupEv, INSTALL_SEEN, MOD_TURNS, SETUP_RUN, SETUP_STATUS};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Mutex;

/// The kinds the window has a sentence for (closing.js).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Setup,
    /// Waiting for the setup before it.
    SetupQueued,
    /// Its part file stays, so the next try carries on from there.
    Download,
    DownloadQueued,
    /// Any step of an install around its download.
    Install,
    Game,
    Move,
    Uninstall,
    Mods,
    /// Files of a save going where the game reads them.
    Save,
    Convert,
    /// Settings of a game the player changed and hasn't saved.
    Settings,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Work {
    pub kind: Kind,
    /// The game's id as the core knows it, or what else it is about (a file's name).
    pub id: String,
    /// 0 to 100, when it's known how far it is.
    pub pct: Option<u32>,
}

impl Work {
    #[cfg_attr(mobile, allow(dead_code))]
    pub fn new(kind: Kind, id: impl Into<String>) -> Work {
        Work { kind, id: id.into(), pct: None }
    }
}

/// Work nothing else keeps a note of, for as long as its `Doing` lives.
static DOING: Mutex<Vec<(u64, Work)>> = Mutex::new(Vec::new());
static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Dropped on every way out of the work, an error included.
pub struct Doing(u64);

pub fn doing(kind: Kind, id: &str) -> Doing {
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    DOING.lock().unwrap().push((n, Work::new(kind, id)));
    Doing(n)
}

impl Drop for Doing {
    fn drop(&mut self) {
        DOING.lock().unwrap().retain(|(n, _)| *n != self.0);
    }
}

/// The games with settings that aren't saved: those changes are only in the page
/// (settings-draft.js), which says so each time it's another list.
static UNSAVED: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[tauri::command]
pub fn settings_unsaved(ids: Vec<String>) {
    *UNSAVED.lock().unwrap() = ids;
}

/// Everything under way now, by kind and then by id, so the list reads the same each time.
pub fn now(st: &App) -> Vec<Work> {
    let mut out = setups();
    out.extend(installs(st));
    let ids = |set: &Mutex<std::collections::HashSet<String>>| set.lock().unwrap().iter().cloned().collect::<Vec<_>>();
    out.extend(st.running.lock().unwrap().keys().map(|id| Work::new(Kind::Game, id)));
    out.extend(ids(&st.moving).into_iter().map(|id| Work::new(Kind::Move, id)));
    out.extend(ids(&st.uninstalling).into_iter().map(|id| Work::new(Kind::Uninstall, id)));
    out.extend(mods());
    out.extend(DOING.lock().unwrap().iter().map(|(_, w)| w.clone()));
    out.extend(UNSAVED.lock().unwrap().iter().map(|id| Work::new(Kind::Settings, id)));
    out.sort_by(|a, b| (a.kind as u8, &a.id).cmp(&(b.kind as u8, &b.id)));
    out
}

/// What the launcher's own update answers instead of closing the launcher over this work: the page
/// asks (closing.js), and starts the update again with `anyway`.
pub const UPDATE_ASKS: &str = "asks";

pub fn update_asks(st: &App, anyway: Option<bool>) -> bool {
    anyway != Some(true) && !now(st).is_empty()
}

/// What the question before an update lists.
#[tauri::command]
pub fn closing_work(st: tauri::State<'_, App>) -> Vec<Work> {
    now(&st)
}

pub fn setups() -> Vec<Work> {
    let running: Vec<String> = SETUP_RUN.lock().unwrap().iter().flat_map(HashMap::keys).cloned().collect();
    let said = SETUP_STATUS.lock().unwrap().clone().unwrap_or_default();
    running.into_iter().map(|id| setup(said.get(&id), id)).collect()
}

fn setup(said: Option<&SetupEv>, id: String) -> Work {
    let step = said.map_or("", |ev| ev.step.as_str());
    let kind = if step == "queued" { Kind::SetupQueued } else { Kind::Setup };
    let pct = said.map(|ev| u32::from(ev.whole));
    Work { kind, id, pct: pct.filter(|p| *p > 0) }
}

fn installs(st: &App) -> Vec<Work> {
    let jobs: Vec<(String, bool)> = st.jobs.lock().unwrap().iter().map(|(id, cancelled)| (id.clone(), cancelled.load(Ordering::Relaxed))).collect();
    let seen = INSTALL_SEEN.lock().unwrap();
    let last = |id: &String| seen.as_ref().and_then(|m| m.get(id)).map(|(p, _)| (p.phase, p.done, p.total));
    let ending = |(id, cancelled): &(String, bool)| *cancelled && cancel_stops(last(id).map(|(phase, ..)| phase));
    jobs.into_iter().filter(|job| !ending(job)).map(|(id, _)| install(last(&id), id)).collect()
}

/// Cancel and Pause only stop an install up to the end of its download, its check included. One
/// further along goes on to its end, so closing the launcher still cuts it short.
fn cancel_stops(phase: Option<&str>) -> bool {
    matches!(phase, None | Some("prepare" | "queued" | "download" | "verify"))
}

/// `last`: the phase it last said, and how much of how much is done.
fn install(last: Option<(&str, u64, u64)>, id: String) -> Work {
    let (phase, done, total) = last.unwrap_or(("prepare", 0, 0));
    match phase {
        "queued" => Work::new(Kind::DownloadQueued, id),
        "download" => Work { kind: Kind::Download, id, pct: (done.min(total) * 100).checked_div(total).map(|p| p as u32) },
        _ => Work::new(Kind::Install, id),
    }
}

/// The games a mod is going into or coming out of.
fn mods() -> Vec<Work> {
    let Some(turns) = MOD_TURNS.get() else { return vec![] };
    let busy = |turn: &std::sync::Arc<tokio::sync::Mutex<()>>| turn.try_lock().is_err();
    turns.lock().unwrap().iter().filter(|(_, turn)| busy(turn)).map(|(id, _)| Work::new(Kind::Mods, id)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::Library;
    use std::sync::atomic::AtomicBool;
    use std::sync::Arc;

    // The setups and downloads are lists for the whole test program, so these look only for ids of
    // their own.
    fn found(st: &App, id: &str) -> Vec<Work> {
        now(st).into_iter().filter(|w| w.id == id).collect()
    }

    fn app(name: &str) -> App {
        crate::tests::app_in(&std::env::temp_dir().join(name), Library::default())
    }

    fn step(step: &str, pct: f32) -> SetupEv {
        SetupEv { step: step.into(), pct, ..Default::default() }
    }

    #[test]
    fn a_running_setup_is_listed_until_it_ends() {
        let st = app("unfinished-setup");
        SETUP_RUN.lock().unwrap().get_or_insert_with(HashMap::new).insert("unf-setup".into(), 1);
        assert_eq!(found(&st, "unf-setup"), [Work::new(Kind::Setup, "unf-setup")]);
        SETUP_RUN.lock().unwrap().as_mut().unwrap().remove("unf-setup");
        assert!(found(&st, "unf-setup").is_empty());
    }

    #[test]
    fn a_setup_says_how_far_the_whole_of_it_is() {
        let ev = SetupEv { whole: 63, ..step("extras", 0.8) };
        assert_eq!(setup(Some(&ev), "g".into()).pct, Some(63));
    }

    #[test]
    fn a_setup_that_just_started_says_no_percentage() {
        assert_eq!(setup(Some(&step("read", 0.0)), "g".into()), Work::new(Kind::Setup, "g"));
    }

    #[test]
    fn a_setup_waiting_its_turn_says_so() {
        assert_eq!(setup(Some(&step("queued", 0.0)), "g".into()).kind, Kind::SetupQueued);
    }

    #[test]
    fn a_download_says_how_far_it_is() {
        let w = install(Some(("download", 30, 120)), "g".into());
        assert_eq!((w.kind, w.pct), (Kind::Download, Some(25)));
    }

    #[test]
    fn a_download_of_unknown_size_says_no_percentage() {
        assert_eq!(install(Some(("download", 30, 0)), "g".into()).pct, None);
    }

    #[test]
    fn a_download_waiting_its_turn_says_so() {
        assert_eq!(install(Some(("queued", 0, 0)), "g".into()).kind, Kind::DownloadQueued);
    }

    #[test]
    fn unpacking_is_an_install_not_a_download() {
        assert_eq!(install(Some(("unpack", 0, 0)), "g".into()).kind, Kind::Install);
        assert_eq!(install(None, "g".into()).kind, Kind::Install);
    }

    #[test]
    fn a_cancelled_install_is_not_listed() {
        let st = app("unfinished-cancelled");
        let cancelled = Arc::new(AtomicBool::new(false));
        st.jobs.lock().unwrap().insert("unf-job".into(), cancelled.clone());
        assert_eq!(found(&st, "unf-job").len(), 1);
        cancelled.store(true, Ordering::Relaxed);
        assert!(found(&st, "unf-job").is_empty());
    }

    #[test]
    fn an_install_cancelled_after_its_download_goes_on() {
        assert!(cancel_stops(Some("download")));
        assert!(cancel_stops(Some("verify")));
        assert!(!cancel_stops(Some("unpack")));
        assert!(!cancel_stops(Some("swap")));
    }

    #[test]
    fn a_running_game_is_listed() {
        let st = app("unfinished-game");
        let (tx, _rx) = tokio::sync::oneshot::channel();
        st.running.lock().unwrap().insert("unf-game".into(), tx);
        assert_eq!(found(&st, "unf-game"), [Work::new(Kind::Game, "unf-game")]);
    }

    #[test]
    fn a_game_being_moved_or_uninstalled_is_listed() {
        let st = app("unfinished-files");
        st.moving.lock().unwrap().insert("unf-move".into());
        st.uninstalling.lock().unwrap().insert("unf-gone".into());
        assert_eq!(found(&st, "unf-move")[0].kind, Kind::Move);
        assert_eq!(found(&st, "unf-gone")[0].kind, Kind::Uninstall);
    }

    #[tokio::test]
    async fn a_mod_is_listed_while_it_goes_in() {
        let st = app("unfinished-mods");
        let turn = crate::mod_turn("unf-mods").await;
        assert_eq!(found(&st, "unf-mods"), [Work::new(Kind::Mods, "unf-mods")]);
        drop(turn);
        assert!(found(&st, "unf-mods").is_empty());
    }

    #[test]
    fn an_update_asks_with_something_under_way_until_the_player_says_anyway() {
        let st = app("unfinished-update");
        st.moving.lock().unwrap().insert("unf-update".into());
        assert!(update_asks(&st, None));
        assert!(!update_asks(&st, Some(true)));
    }

    #[test]
    fn other_work_is_listed_only_while_it_goes_on() {
        let st = app("unfinished-doing");
        let one = doing(Kind::Convert, "unf-disc.rvz");
        assert_eq!(found(&st, "unf-disc.rvz"), [Work::new(Kind::Convert, "unf-disc.rvz")]);
        drop(one);
        assert!(found(&st, "unf-disc.rvz").is_empty());
    }

    #[test]
    fn unsaved_settings_are_listed_until_the_page_says_they_arent() {
        let st = app("unfinished-settings");
        settings_unsaved(vec!["unf-settings".into()]);
        assert_eq!(found(&st, "unf-settings"), [Work::new(Kind::Settings, "unf-settings")]);
        settings_unsaved(vec![]);
        assert!(found(&st, "unf-settings").is_empty());
    }
}
