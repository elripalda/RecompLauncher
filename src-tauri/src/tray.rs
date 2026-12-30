//! The icon by the clock: closing the window leaves the launcher running there, like Steam or
//! Discord. A click opens the window again; right-click lists recent games, a few places, and Quit.

use crate::unfinished::{self, Kind, Work};
use crate::{closing, show_main, App};
use std::collections::HashMap;
use std::sync::RwLock;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

/// The menu's words in the launcher's language, sent by the window once its language is loaded.
static WORDS: RwLock<Option<HashMap<String, String>>> = RwLock::new(None);

fn word(key: &str) -> String {
    WORDS.read().unwrap().as_ref().and_then(|w| w.get(key).cloned()).unwrap_or_else(|| key.to_string())
}

/// Quit from inside the window (Big Picture's way out on Home), the same as the tray's Quit: with
/// Close to tray on too, it closes the launcher and doesn't hide it.
#[tauri::command]
pub fn quit_launcher(app: AppHandle) {
    closing::asked(&app, closing::Way::Quit);
}

/// The window's translations for the menu, keyed by the English.
#[tauri::command(async)]
pub fn tray_words(app: AppHandle, words: HashMap<String, String>) {
    *WORDS.write().unwrap() = Some(words);
    refresh(&app);
}

fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let st = app.state::<App>();
    let running: Vec<String> = st.running.lock().unwrap().keys().cloned().collect();
    let mut games: Vec<(String, String, u64)> = st
        .lib
        .lock()
        .unwrap()
        .installed
        .values()
        .filter(|g| g.exe.is_some())
        .map(|g| (g.id.clone(), g.name.clone(), g.last_played.max(g.installed_at)))
        .collect();
    games.sort_by(|a, b| b.2.cmp(&a.2));
    let m = Menu::new(app)?;
    m.append(&MenuItem::with_id(app, "open", word("Open RecompLauncher"), true, None::<&str>)?)?;
    if !games.is_empty() {
        m.append(&PredefinedMenuItem::separator(app)?)?;
        for (id, name, _) in games.into_iter().take(8) {
            let on = running.contains(&id);
            let label = if on { format!("{name} · {}", word("Playing")) } else { name };
            m.append(&MenuItem::with_id(app, format!("play:{id}"), label, !on, None::<&str>)?)?;
        }
    }
    m.append(&PredefinedMenuItem::separator(app)?)?;
    for (id, key) in [("go:library", "Library"), ("go:discover", "Catalog"), ("go:shots", "Screenshots"), ("go:settings", "Settings")] {
        m.append(&MenuItem::with_id(app, id, word(key), true, None::<&str>)?)?;
    }
    m.append(&MenuItem::with_id(app, "bp", word("Big Picture mode"), true, None::<&str>)?)?;
    m.append(&PredefinedMenuItem::separator(app)?)?;
    m.append(&MenuItem::with_id(app, "quit", word("Quit RecompLauncher"), true, None::<&str>)?)?;
    Ok(m)
}

/// Builds the menu again: the games in it change as they're played and installed.
pub fn refresh(app: &AppHandle) {
    if let (Some(t), Ok(m)) = (app.tray_by_id("main"), menu(app)) {
        let _ = t.set_menu(Some(m));
    }
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    // The bare mark, not the app icon: the dark tile shrinks the logo to a smudge at 16 px.
    let icon = tauri::include_image!("icons/tray.png");
    let mut b = TrayIconBuilder::with_id("main");
    // On Linux the icon is a picture on disk the panel reads. A Flatpak's own runtime folder is
    // hidden from the panel, so the picture goes in its cache folder (~/.var/app/<id>/cache),
    // which the PC sees at the same path.
    if crate::flatpak::sandboxed() {
        if let Some(dir) = dirs::cache_dir() {
            b = b.temp_dir_path(dir.join("tray-icon"));
        }
    }
    b.icon(icon)
        .tooltip("RecompLauncher")
        .menu(&menu(app)?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| picked(app, ev.id().as_ref()))
        .on_tray_icon_event(|t, ev| match ev {
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } => show_main(t.app_handle()),
            TrayIconEvent::Enter { .. } => refresh(t.app_handle()),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

fn picked(app: &AppHandle, id: &str) {
    match id {
        "open" => show_main(app),
        "quit" => closing::asked(app, closing::Way::Quit),
        "bp" => {
            show_main(app);
            let _ = app.emit("tray", "bp");
        }
        _ if id.starts_with("go:") => {
            show_main(app);
            let _ = app.emit("tray", id);
        }
        _ if id.starts_with("play:") => {
            let id = id["play:".len()..].to_string();
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let rid = crate::recomp_of(&app.state::<crate::App>(), &id);
                crate::ready_look(&app, &rid).await;
                let sync = crate::cloud::sync_quiet(&app, &id).await;
                if let Err(e) = sync.and_then(|()| crate::start_game(&app, &id)) {
                    show_main(&app);
                    let _ = app.emit("toast", e.to_string());
                }
                refresh(&app);
            });
        }
        _ => {}
    }
}

/// The window was closed with the tray on: it hides instead, and the first time a notification
/// says where it went.
pub fn hid(app: &AppHandle) {
    let st = app.state::<App>();
    let first = {
        let mut l = st.lib.lock().unwrap();
        let first = !l.settings.tray_told;
        if first {
            l.settings.tray_told = true;
            let _ = st.save_held(&l);
        }
        first
    };
    if first {
        crate::ingame::notify(app, &word("RecompLauncher is still running"), &word("It's by the clock. Right-click its icon to quit."));
    }
}

/// The window was closed to the tray: says which setups go on there.
pub fn setups_go_on(app: &AppHandle) {
    let setups = unfinished::setups();
    if setups.is_empty() {
        return;
    }
    let st = app.state::<App>();
    let line = |work: &Work| {
        let (name, _) = crate::name_and_art_here(&st, &work.id);
        setup_line(work, if name.is_empty() { &work.id } else { &name }, &word)
    };
    let lines: Vec<String> = setups.iter().map(line).collect();
    crate::ingame::notify(app, &word("RecompLauncher keeps going in the tray"), &lines.join("\n"));
}

/// One setup in the notice, in the launcher's language (`say`), as far as its tile says it is.
fn setup_line(work: &Work, name: &str, say: &dyn Fn(&str) -> String) -> String {
    let text = match (work.kind, work.pct) {
        (Kind::SetupQueued, _) => say("{name} is waiting to be set up."),
        (_, Some(pct)) => say("{name} is still setting up ({pct}%).").replace("{pct}", &pct.to_string()),
        (_, None) => say("{name} is still setting up."),
    };
    text.replace("{name}", name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dutch(key: &str) -> String {
        let words = [
            ("{name} is still setting up.", "{name} wordt nog ingesteld."),
            ("{name} is still setting up ({pct}%).", "{name} wordt nog ingesteld ({pct}%)."),
            ("{name} is waiting to be set up.", "{name} wacht om ingesteld te worden."),
        ];
        words.iter().find(|(english, _)| *english == key).map(|(_, dutch)| dutch.to_string()).unwrap()
    }

    #[test]
    fn the_tray_notice_says_a_setup_in_the_launchers_language() {
        let half = Work { pct: Some(40), ..Work::new(Kind::Setup, "hopper") };
        assert_eq!(setup_line(&half, "Hopper", &dutch), "Hopper wordt nog ingesteld (40%).");
        assert_eq!(setup_line(&Work::new(Kind::SetupQueued, "hopper"), "Hopper", &dutch), "Hopper wacht om ingesteld te worden.");
    }

    #[test]
    fn the_tray_notice_leaves_out_a_percentage_the_tile_leaves_out() {
        let checking = Work::new(Kind::Setup, "hopper");
        assert_eq!(setup_line(&checking, "Hopper", &dutch), "Hopper wordt nog ingesteld.");
    }
}
