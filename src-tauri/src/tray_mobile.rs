//! Android has no tray: the launcher is an app on the home screen. The window still calls these.

use std::collections::HashMap;
use tauri::AppHandle;

/// Big Picture's way out on Home.
#[tauri::command]
pub fn quit_launcher(app: AppHandle) {
    app.exit(0);
}

/// The notifications' words: Android has those too.
#[tauri::command(async)]
pub fn tray_words(_app: AppHandle, words: HashMap<String, String>) {
    crate::notice::set(words);
}

pub fn refresh(_app: &AppHandle) {}

pub fn start(_app: &AppHandle) -> tauri::Result<()> {
    Ok(())
}

pub fn hid(_app: &AppHandle) {}
