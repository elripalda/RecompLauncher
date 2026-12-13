//! While a game runs: the hotkeys, the quick menu over the game, and screenshots. Controllers are
//! read in pads.rs. On the keyboard, F12 takes a screenshot and Ctrl+F12 opens the quick menu, held
//! only while a game is running.

#[cfg(mobile)]
#[allow(unused_imports)]
use crate::mobile::*;
use crate::{App, Error};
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
    safe.trim().to_string()
}

/// Where a game's screenshots go: <shots_root>\<game>.
pub fn shots_dir(name: &str) -> PathBuf {
    shots_root().join(safe_game_name(name))
}

fn unique_dest(dir: &Path, name: &std::ffi::OsStr) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("screenshot");
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("png");
    for i in 1..10_000 {
        let next = dir.join(format!("{stem} ({i}).{ext}"));
        if !next.exists() {
            return next;
        }
    }
    candidate
}

fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if std::fs::rename(from, to).is_ok() {
        return Ok(());
    }
    std::fs::copy(from, to)?;
    std::fs::remove_file(from)
}

/// Move each installed game's screenshots from `from_root` to `to_root`. Leaves any non-PNG files
/// untouched and only removes a game folder once it's empty.
pub fn move_shots(from_root: &Path, to_root: &Path, games: &[String]) -> std::io::Result<usize> {
    if from_root == to_root || !from_root.is_dir() {
        return Ok(0);
    }
    let mut moved = 0;
    let mut seen = std::collections::HashSet::new();
    for name in games {
        let safe = safe_game_name(name);
        if safe.is_empty() || !seen.insert(safe.clone()) {
            continue;
        }
        let src = from_root.join(&safe);
        let dst = to_root.join(&safe);
        if src == dst || !src.is_dir() {
            continue;
        }
        let shots: Vec<PathBuf> = std::fs::read_dir(&src)?
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file() && p.extension().and_then(|x| x.to_str()).is_some_and(|x| x.eq_ignore_ascii_case("png")))
            .collect();
        if shots.is_empty() {
            continue;
        }
        std::fs::create_dir_all(&dst)?;
        for file in shots {
            let Some(fname) = file.file_name() else { continue };
            let target = unique_dest(&dst, fname);
            move_file(&file, &target)?;
            moved += 1;
        }
        let _ = std::fs::remove_dir(&src);
    }
    Ok(moved)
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
                notify(&app2, "Screenshot saved", &format!("In {name}'s gallery"));
            }
            Err(e) => notify(&app2, "Screenshot didn't work", &e.to_string()),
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
    let played = st.lib.lock().unwrap().installed.get(&id).map(|g| g.played_secs).unwrap_or(0);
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

pub fn shot_paths(name: &str) -> Vec<String> {
    list_shots(name).iter().map(|p: &PathBuf| p.to_string_lossy().to_string()).collect()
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

        let moved = move_shots(&from, &to, &["Game A".into()]).unwrap();
        assert_eq!(moved, 1);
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

        let moved = move_shots(&from, &to, &["Game B".into()]).unwrap();
        assert_eq!(moved, 1);
        assert_eq!(std::fs::read(to.join("Game B/shot.png")).unwrap(), b"existing");
        assert_eq!(std::fs::read(to.join("Game B/shot (1).png")).unwrap(), b"from");
        assert!(!from.join("Game B").exists());
        let _ = std::fs::remove_dir_all(&d);
    }
}
