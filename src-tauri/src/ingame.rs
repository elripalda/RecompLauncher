//! While a game runs: the hotkeys, the quick menu over the game, and screenshots. Controllers are
//! read in pads.rs. On the keyboard, F12 takes a screenshot and Ctrl+F12 opens the quick menu, held
//! only while a game is running.

#[cfg(mobile)]
#[allow(unused_imports)]
use crate::mobile::*;
use crate::{notice, App, Error};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager};

/// The player's folder for screenshots, when they picked one (else Pictures\RecompLauncher).
static SHOTS_ROOT: std::sync::RwLock<Option<PathBuf>> = std::sync::RwLock::new(None);

pub fn set_shots_root(p: Option<PathBuf>) {
    *SHOTS_ROOT.write().unwrap() = p.filter(|p| !p.as_os_str().is_empty());
}

pub fn chosen_shots_root() -> Option<PathBuf> {
    SHOTS_ROOT.read().unwrap().clone()
}

pub fn default_shots_root() -> PathBuf {
    dirs::picture_dir().unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join("Pictures")).join("RecompLauncher")
}

pub fn shots_root() -> PathBuf {
    chosen_shots_root().unwrap_or_else(default_shots_root)
}

fn safe_game_name(name: &str) -> String {
    let safe: String = name.chars().map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { ' ' } else { c }).collect();
    let safe = safe.trim();
    // "." or ".." would point at the screenshots folder itself or above it, not a game's folder.
    if safe.chars().all(|c| c == '.') {
        return String::new();
    }
    safe.to_string()
}

/// Where a game's screenshots go: <shots_root>\<game>.
pub fn shots_dir(name: &str) -> PathBuf {
    shots_root().join(safe_game_name(name))
}

/// A name in `dir` no file has yet: the file's own, or "shot (1).png" and on. None when every one
/// is taken, so nothing is ever written over.
fn unique_dest(dir: &Path, name: &std::ffi::OsStr) -> Option<PathBuf> {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return Some(candidate);
    }
    let p = Path::new(name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("screenshot");
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("png");
    for i in 1..10_000 {
        let next = dir.join(format!("{stem} ({i}).{ext}"));
        if !next.exists() {
            return Some(next);
        }
    }
    None
}

fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if std::fs::rename(from, to).is_ok() {
        return Ok(());
    }
    if let Err(e) = std::fs::copy(from, to) {
        // A copy that broke off halfway isn't a screenshot: the original stays.
        let _ = std::fs::remove_file(to);
        return Err(e);
    }
    std::fs::remove_file(from)
}

/// The PNGs right inside a folder (what the launcher saves there).
fn pngs_in(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return vec![] };
    entries.flatten().map(|e| e.path()).filter(|p| p.is_file() && is_png(p)).collect()
}

fn is_png(p: &Path) -> bool {
    p.extension().and_then(|x| x.to_str()).is_some_and(|x| x.eq_ignore_ascii_case("png"))
}

/// The game folders in a screenshots folder, installed games or not.
pub fn folders_in(root: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(root) else { return vec![] };
    entries.flatten().filter(|e| e.path().is_dir()).map(|e| e.file_name().to_string_lossy().to_string()).collect()
}

/// What a move did: screenshots that went to the new folder, and ones still in the old one.
#[derive(Debug, Default, PartialEq)]
pub struct Moved {
    pub moved: usize,
    pub left: usize,
}

/// Move these games' screenshots from `from_root` to `to_root`. Leaves any non-PNG files
/// untouched and only removes a game folder once it's empty. A file that won't move stays where
/// it was and is counted, and the rest still move, so one bad file doesn't strand the others.
pub fn move_shots(from_root: &Path, to_root: &Path, games: &[String]) -> Moved {
    let mut done = Moved::default();
    if from_root == to_root || !from_root.is_dir() {
        return done;
    }
    let mut seen = std::collections::HashSet::new();
    for name in games {
        let safe = safe_game_name(name);
        if safe.is_empty() || !seen.insert(safe.clone()) {
            continue;
        }
        let src = from_root.join(&safe);
        let dst = to_root.join(&safe);
        if src == dst {
            continue;
        }
        let shots = pngs_in(&src);
        if shots.is_empty() {
            continue;
        }
        if std::fs::create_dir_all(&dst).is_err() {
            done.left += shots.len();
            continue;
        }
        for file in shots {
            let Some(fname) = file.file_name() else { continue };
            let Some(target) = unique_dest(&dst, fname) else {
                done.left += 1;
                continue;
            };
            match move_file(&file, &target) {
                Ok(()) => done.moved += 1,
                Err(_) => done.left += 1,
            }
        }
        let _ = std::fs::remove_dir(&src);
    }
    done
}

/// A screenshot the launcher made: a PNG right inside one game's folder in `root`, nothing
/// deeper. Anything else in or under that folder isn't the window's to open, copy or delete.
pub fn is_shot(root: &Path, p: &Path) -> bool {
    let Ok(rest) = p.strip_prefix(root) else { return false };
    let parts: Vec<_> = rest.components().collect();
    let plain = parts.iter().all(|c| matches!(c, std::path::Component::Normal(_)));
    parts.len() == 2 && plain && is_png(p)
}

const TOO_BROAD: &str = "That folder holds other things too. Make a folder just for screenshots in it, like Screenshots, and pick that.";
const IN_GAMES: &str = "That's where your games are. Pick or make a folder just for screenshots somewhere else.";

/// Why a folder can't hold the screenshots, if it can't. A drive, the home folder or another
/// folder of many things would get every game's folder at its top, and the window could then
/// reach what's around them; a library or a game's folder is the games' own.
pub fn root_refusal(p: &Path, own: &Path, libs: &[PathBuf], games: &[PathBuf]) -> Option<&'static str> {
    use crate::library::{inside, same_path, shared_folder};
    // "." and ".." would slip past the checks below (D:\Games\..\Games is a library too).
    let plain = p.components().all(|c| !matches!(c, std::path::Component::CurDir | std::path::Component::ParentDir));
    if !p.is_absolute() || !plain {
        return Some("Pick folders, not names.");
    }
    if same_path(p, own) || inside(p, own) {
        return Some("That's inside the launcher's own folder. Pick a folder of yours, on any drive.");
    }
    if shared_folder(p, libs) {
        return Some(TOO_BROAD);
    }
    let in_games = libs.iter().chain(games).any(|g| same_path(p, g) || inside(p, g));
    if in_games {
        return Some(IN_GAMES);
    }
    None
}

/// A game's screenshots, newest first.
pub fn list_shots(name: &str) -> Vec<PathBuf> {
    let mut v: Vec<(std::time::SystemTime, PathBuf)> = std::fs::read_dir(shots_dir(name))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().extension().and_then(|x| x.to_str()).map(|x| x.eq_ignore_ascii_case("png")).unwrap_or(false))
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    v.sort_by(|a, b| b.0.cmp(&a.0));
    v.into_iter().map(|(_, p)| p).collect()
}

/// Capture the game's window (or, failing that, the screen it's on) to a PNG.
#[cfg(windows)]
pub fn capture(pid: Option<u32>, name: &str) -> Result<PathBuf, Error> {
    use xcap::{Monitor, Window};
    let fail = |e: xcap::XCapError| Error::Msg(format!("Couldn't take the screenshot: {e}"));
    let windows = Window::all().map_err(fail)?;
    let ours = std::process::id();
    let pick = windows
        .iter()
        .filter(|w| !w.is_minimized().unwrap_or(true) && w.width().unwrap_or(0) > 200 && w.pid().ok() != Some(ours))
        .find(|w| pid.is_some() && w.pid().ok() == pid)
        .or_else(|| windows.iter().find(|w| w.is_focused().unwrap_or(false) && w.pid().ok() != Some(ours)));
    let img = match pick {
        Some(w) => match w.capture_image() {
            // Some games draw nothing a window capture can see: take that part of the screen instead.
            Ok(i) if i.pixels().any(|p| p[0] > 8 || p[1] > 8 || p[2] > 8) => i,
            _ => {
                let m = w.current_monitor().map_err(fail)?;
                let (mx, my) = (m.x().unwrap_or(0), m.y().unwrap_or(0));
                let x = (w.x().unwrap_or(0) - mx).max(0) as u32;
                let y = (w.y().unwrap_or(0) - my).max(0) as u32;
                let width = w.width().unwrap_or(1).min(m.width().unwrap_or(1).saturating_sub(x));
                let height = w.height().unwrap_or(1).min(m.height().unwrap_or(1).saturating_sub(y));
                m.capture_region(x, y, width.max(1), height.max(1)).map_err(fail)?
            }
        },
        None => Monitor::all().map_err(fail)?.into_iter().find(|m| m.is_primary().unwrap_or(false)).ok_or_else(|| Error::Msg("No screen to capture.".into()))?.capture_image().map_err(fail)?,
    };
    let dir = shots_dir(name);
    std::fs::create_dir_all(&dir)?;
    let file = dir.join(format!("{}.png", chrono::Local::now().format("%Y-%m-%d %H-%M-%S")));
    img.save(&file).map_err(|e| Error::Msg(format!("Couldn't save the screenshot: {e}")))?;
    Ok(file)
}

#[cfg(not(windows))]
pub fn capture(_pid: Option<u32>, _name: &str) -> Result<PathBuf, Error> {
    Err(Error::Msg(if cfg!(target_os = "macos") { "In-game screenshot capture is not available on Mac yet." } else { "Screenshots come to Linux in a later build." }.into()))
}

/// The game playing right now (the most recently started one).
fn current(app: &AppHandle) -> Option<(String, String, Option<u32>, u64)> {
    let st = app.state::<App>();
    let ids: Vec<String> = st.running.lock().unwrap().keys().cloned().collect();
    let started = st.started.lock().unwrap().clone();
    let id = ids.into_iter().max_by_key(|i| started.get(i).copied().unwrap_or(0))?;
    let pid = st.pids.lock().unwrap().get(&id).copied();
    let started = st.started.lock().unwrap().get(&id).copied().unwrap_or(0);
    let name = st.lib.lock().unwrap().installed.get(&id).map(|g| g.name.clone()).unwrap_or_else(|| id.clone());
    Some((id, name, pid, started))
}

pub fn take_screenshot(app: &AppHandle) {
    let Some((id, name, pid, _)) = current(app) else { return };
    let app2 = app.clone();
    std::thread::spawn(move || {
        // Out of the picture first, if the quick menu is up.
        let overlay_up = app2.state::<App>().overlay_open.load(Ordering::Relaxed);
        if overlay_up {
            hide_overlay(&app2);
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        let r = capture(pid, &name);
        match &r {
            Ok(file) => {
                let st = app2.state::<App>();
                if st.looked.lock().unwrap().contains(&id) {
                    crate::looks::note_shot(&st.dir, &id, file);
                }
                let _ = app2.emit("screenshot", serde_json::json!({"id": id, "file": file}));
                notify(&app2, &notice::word("Screenshot saved"), &notice::fill("In {name}'s gallery", &[("name", &name)]));
            }
            Err(e) => notify(&app2, &notice::word("Screenshot didn't work"), &e.to_string()),
        }
        if overlay_up {
            show_overlay(&app2);
        }
    });
}

pub fn notify(app: &AppHandle, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    let _ = app.notification().builder().title(title).body(body).show();
}

/// What the quick menu shows for the game playing now.
pub fn overlay_payload(app: &AppHandle) -> Option<serde_json::Value> {
    let (id, name, _, started) = current(app)?;
    let st = app.state::<App>();
    let here = st.lib.lock().unwrap().installed.get(&id).map(|g| g.played_secs).unwrap_or(0);
    let played = crate::cloud::played_everywhere(&st.dir, &id, here);
    Some(serde_json::json!({
        "id": id, "name": name, "session": crate::library::now().saturating_sub(started), "played": played,
        "shots": list_shots(&name).len()
    }))
}

pub fn show_overlay(app: &AppHandle) {
    if cfg!(target_os = "macos") {
        return;
    }
    let Some(payload) = overlay_payload(app) else { return };
    #[cfg(windows)]
    let monitor = payload.get("id").and_then(serde_json::Value::as_str).and_then(crate::win::game_monitor);
    #[cfg(not(windows))]
    let monitor = None;
    app.state::<App>().overlay_open.store(true, Ordering::Relaxed);
    if let Some(w) = app.get_webview_window("overlay") {
        present_overlay(app, &w, payload, monitor);
        return;
    }
    // The window is made the first time it's opened: a launcher that never opens the quick menu
    // doesn't pay for a second WebKit process. Windows are made on the main thread.
    let app = app.clone();
    let _ = app.clone().run_on_main_thread(move || {
        let w = match app.get_webview_window("overlay") {
            Some(w) => w,
            None => match crate::build_overlay(&app) {
                Ok(w) => w,
                Err(e) => {
                    crate::trail::note(format!("quick menu: {e}"));
                    app.state::<App>().overlay_open.store(false, Ordering::Relaxed);
                    return;
                }
            },
        };
        // Closed again while it was being made: it stays hidden for next time.
        if app.state::<App>().overlay_open.load(Ordering::Relaxed) {
            present_overlay(&app, &w, payload, monitor);
        }
    });
}

fn present_overlay(app: &AppHandle, w: &tauri::WebviewWindow, payload: serde_json::Value, monitor: Option<crate::win::MonitorBounds>) {
    #[cfg(windows)]
    if let Some(m) = monitor {
        let _ = w.set_position(tauri::PhysicalPosition::new(m.x, m.y));
        let _ = w.set_size(tauri::PhysicalSize::new(m.width, m.height));
    }
    #[cfg(not(windows))]
    let _ = monitor;
    #[cfg(not(windows))]
    if let Ok(Some(m)) = app.primary_monitor() {
        let _ = w.set_position(*m.position());
        let _ = w.set_size(*m.size());
    }
    crate::rest(w, false);
    let _ = w.show();
    let _ = w.set_always_on_top(true);
    let _ = w.set_focus();
    let _ = app.emit_to("overlay", "overlay-open", payload);
}

pub fn hide_overlay(app: &AppHandle) {
    app.state::<App>().overlay_open.store(false, Ordering::Relaxed);
    if let Some(w) = app.get_webview_window("overlay") {
        let _ = w.hide();
        crate::rest(&w, true);
    }
}

pub fn toggle_overlay(app: &AppHandle) {
    if app.state::<App>().overlay_open.load(Ordering::Relaxed) {
        hide_overlay(app);
    } else {
        show_overlay(app);
    }
}

/// F12 and Ctrl+F12, only while a game runs, so they never get in the way otherwise.
/// `menu`: Ctrl+F12 opens the quick menu too (the player can turn the quick menu off).
pub fn set_hotkeys(app: &AppHandle, on: bool, menu: bool) {
    // A phone has no keyboard shortcuts across apps.
    #[cfg(mobile)]
    {
        let _ = (app, on, menu);
    }
    #[cfg(desktop)]
    set_hotkeys_desktop(app, on, menu);
}

#[cfg(desktop)]
fn set_hotkeys_desktop(app: &AppHandle, on: bool, menu: bool) {
    use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if !on || cfg!(target_os = "macos") {
        return;
    }
    let shot = Shortcut::new(None, Code::F12);
    let menu_key = Shortcut::new(Some(Modifiers::CONTROL), Code::F12);
    let _ = gs.on_shortcut(shot, |app, _, e| {
        if e.state() == ShortcutState::Pressed {
            take_screenshot(app);
        }
    });
    if !menu {
        return;
    }
    let _ = gs.on_shortcut(menu_key, |app, _, e| {
        if e.state() == ShortcutState::Pressed {
            toggle_overlay(app);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    static ROOT_LOCK: Mutex<()> = Mutex::new(());

    struct ResetRoot;
    impl Drop for ResetRoot {
        fn drop(&mut self) {
            set_shots_root(None);
        }
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-ingame-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn shots_dir_uses_default_and_custom_root() {
        let _g = ROOT_LOCK.lock().unwrap();
        let _reset = ResetRoot;
        set_shots_root(None);
        assert_eq!(shots_root(), default_shots_root());
        let custom = PathBuf::from(if cfg!(windows) { r"D:\My Shots" } else { "/tmp/my-shots" });
        set_shots_root(Some(custom.clone()));
        assert_eq!(shots_root(), custom);
        assert_eq!(shots_dir("Majora's Mask: Recompiled"), custom.join("Majora's Mask  Recompiled"));
        set_shots_root(Some(PathBuf::new()));
        assert_eq!(shots_root(), default_shots_root());
    }

    #[test]
    fn move_shots_moves_installed_game_pngs_and_leaves_other_files() {
        let d = tmp("move-other");
        let from = d.join("old");
        let to = d.join("new");
        std::fs::create_dir_all(from.join("Game A")).unwrap();
        std::fs::create_dir_all(from.join("Unrelated")).unwrap();
        std::fs::write(from.join("Game A/shot1.png"), b"png1").unwrap();
        std::fs::write(from.join("Game A/notes.txt"), b"keep").unwrap();
        std::fs::write(from.join("Unrelated/photo.png"), b"stay").unwrap();

        let done = move_shots(&from, &to, &["Game A".into()]);
        assert_eq!(done, Moved { moved: 1, left: 0 });
        assert_eq!(std::fs::read(to.join("Game A/shot1.png")).unwrap(), b"png1");
        assert!(!from.join("Game A/shot1.png").exists());
        assert_eq!(std::fs::read(from.join("Game A/notes.txt")).unwrap(), b"keep");
        assert_eq!(std::fs::read(from.join("Unrelated/photo.png")).unwrap(), b"stay");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn move_shots_avoids_overwriting_and_cleans_empty_game_dir() {
        let d = tmp("move-collide");
        let from = d.join("old");
        let to = d.join("new");
        std::fs::create_dir_all(from.join("Game B")).unwrap();
        std::fs::create_dir_all(to.join("Game B")).unwrap();
        std::fs::write(from.join("Game B/shot.png"), b"from").unwrap();
        std::fs::write(to.join("Game B/shot.png"), b"existing").unwrap();

        let done = move_shots(&from, &to, &["Game B".into()]);
        assert_eq!(done, Moved { moved: 1, left: 0 });
        assert_eq!(std::fs::read(to.join("Game B/shot.png")).unwrap(), b"existing");
        assert_eq!(std::fs::read(to.join("Game B/shot (1).png")).unwrap(), b"from");
        assert!(!from.join("Game B").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn move_shots_keeps_going_past_a_game_that_cant_move() {
        let d = tmp("move-partial");
        let from = d.join("old");
        let to = d.join("new");
        std::fs::create_dir_all(from.join("Game C")).unwrap();
        std::fs::create_dir_all(from.join("Game D")).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        std::fs::write(from.join("Game C/a.png"), b"c1").unwrap();
        std::fs::write(from.join("Game C/b.png"), b"c2").unwrap();
        std::fs::write(from.join("Game D/a.png"), b"d1").unwrap();
        // A file where Game C's folder should go: its screenshots can't move there.
        std::fs::write(to.join("Game C"), b"in the way").unwrap();

        let done = move_shots(&from, &to, &["Game C".into(), "Game D".into()]);
        assert_eq!(done, Moved { moved: 1, left: 2 });
        assert_eq!(std::fs::read(from.join("Game C/a.png")).unwrap(), b"c1");
        assert_eq!(std::fs::read(from.join("Game C/b.png")).unwrap(), b"c2");
        assert_eq!(std::fs::read(to.join("Game D/a.png")).unwrap(), b"d1");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn folders_in_lists_every_game_folder_installed_or_not() {
        let d = tmp("folders-in");
        std::fs::create_dir_all(d.join("Installed Game")).unwrap();
        std::fs::create_dir_all(d.join("Uninstalled Game")).unwrap();
        std::fs::write(d.join("loose.png"), b"x").unwrap();
        let mut names = folders_in(&d);
        names.sort();
        assert_eq!(names, vec!["Installed Game".to_string(), "Uninstalled Game".to_string()]);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn root() -> PathBuf {
        PathBuf::from(if cfg!(windows) { r"D:\Screenshots" } else { "/mnt/d/Screenshots" })
    }

    #[test]
    fn is_shot_takes_a_png_in_a_game_folder() {
        assert!(is_shot(&root(), &root().join("Game").join("2026-01-01 10-00-00.png")));
        assert!(is_shot(&root(), &root().join("Game").join("shot.PNG")));
    }

    #[test]
    fn is_shot_refuses_other_files_and_other_depths() {
        assert!(!is_shot(&root(), &root().join("Game").join("notes.txt")));
        assert!(!is_shot(&root(), &root().join("loose.png")));
        assert!(!is_shot(&root(), &root().join("Game").join("deeper").join("shot.png")));
        assert!(!is_shot(&root(), &root().join("Game").join("..").join("shot.png")));
        assert!(!is_shot(&root(), &root().parent().unwrap().join("Other").join("shot.png")));
    }

    fn own() -> PathBuf {
        PathBuf::from(if cfg!(windows) { r"C:\Users\Me\AppData\Roaming\com.recomplauncher.app" } else { "/home/me/.local/share/com.recomplauncher.app" })
    }

    fn lib() -> PathBuf {
        PathBuf::from(if cfg!(windows) { r"D:\Games" } else { "/mnt/d/Games" })
    }

    fn refusal(p: &Path) -> Option<&'static str> {
        root_refusal(p, &own(), &[lib()], &[PathBuf::from(if cfg!(windows) { r"E:\Zelda" } else { "/mnt/e/Zelda" })])
    }

    #[test]
    fn root_refusal_takes_a_folder_of_its_own() {
        assert_eq!(refusal(&root()), None);
    }

    #[test]
    fn root_refusal_refuses_a_drive() {
        let drive = PathBuf::from(if cfg!(windows) { r"D:\" } else { "/" });
        assert_eq!(refusal(&drive), Some(TOO_BROAD));
    }

    #[test]
    fn root_refusal_refuses_the_home_folder() {
        let Some(home) = dirs::home_dir() else { return };
        assert_eq!(refusal(&home), Some(TOO_BROAD));
    }

    #[test]
    fn root_refusal_refuses_a_library_and_inside_it() {
        assert!(refusal(&lib()).is_some());
        assert_eq!(refusal(&lib().join("Screenshots")), Some(IN_GAMES));
    }

    #[test]
    fn root_refusal_refuses_a_game_folder() {
        let game = PathBuf::from(if cfg!(windows) { r"E:\Zelda\shots" } else { "/mnt/e/Zelda/shots" });
        assert_eq!(refusal(&game), Some(IN_GAMES));
    }

    #[test]
    fn root_refusal_refuses_the_launchers_own_folder() {
        assert!(refusal(&own().join("shots")).unwrap().contains("launcher's own folder"));
    }

    #[test]
    fn root_refusal_refuses_a_name() {
        assert_eq!(refusal(Path::new("Screenshots")), Some("Pick folders, not names."));
    }

    #[test]
    fn move_shots_skips_a_game_named_with_dots_only() {
        let d = tmp("move-dots");
        let from = d.join("old");
        let to = d.join("new");
        std::fs::create_dir_all(&from).unwrap();
        std::fs::write(from.join("loose.png"), b"root").unwrap();
        std::fs::write(d.join("above.png"), b"above").unwrap();

        let done = move_shots(&from, &to, &["..".into(), ".".into()]);
        assert_eq!(done, Moved::default());
        assert!(from.join("loose.png").exists());
        assert!(d.join("above.png").exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn root_refusal_refuses_a_path_that_steps_back() {
        let back = lib().join("..").join("Games");
        assert_eq!(refusal(&back), Some("Pick folders, not names."));
    }
}
