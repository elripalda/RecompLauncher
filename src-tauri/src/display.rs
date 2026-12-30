//! Monitor selection and window placement for the launcher and Big Picture mode.

#[cfg(mobile)]
#[allow(unused_imports)]
use crate::mobile::*;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalRect, PhysicalSize, WebviewWindow};

/// A connected monitor, identified by its name and position in the desktop layout.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonitorInfo {
    pub id: String,
    pub name: String,
    /// Its place in the list, from 1: the window names it "Monitor {n}" in the player's language.
    #[serde(default)]
    pub number: usize,
    pub is_primary: bool,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone)]
struct WindowState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
    monitor_id: String,
}

static BIG_PICTURE_WINDOW: Mutex<Option<WindowState>> = Mutex::new(None);

/// The main window is in Big Picture mode now.
pub fn in_big_picture() -> bool {
    BIG_PICTURE_WINDOW.lock().unwrap().is_some()
}

/// Returns the monitors Tauri currently reports as connected.
pub fn enumerate_monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    let Some(window) = app.get_webview_window("main") else {
        return Vec::new();
    };
    let Ok(mut monitors) = window.available_monitors() else {
        return Vec::new();
    };
    let primary = window.primary_monitor().ok().flatten();
    monitors.sort_by_key(|monitor| {
        let position = monitor.position();
        (
            position.x,
            position.y,
            monitor.name().cloned().unwrap_or_default(),
        )
    });

    let mut result: Vec<MonitorInfo> = monitors
        .into_iter()
        .enumerate()
        .map(|(index, monitor)| {
            let position = monitor.position();
            let size = monitor.size();
            let id = format!(
                "{}|{},{}",
                monitor.name().map(String::as_str).unwrap_or_default(),
                position.x,
                position.y
            );
            let is_primary = primary
                .as_ref()
                .map(|p| p.position() == position && p.size() == size)
                .unwrap_or(false);

            MonitorInfo {
                id,
                name: format!("Monitor {}", index + 1),
                number: index + 1,
                is_primary,
                width: size.width,
                height: size.height,
                x: position.x,
                y: position.y,
            }
        })
        .collect();

    if !result.is_empty() && !result.iter().any(|monitor| monitor.is_primary) {
        result[0].is_primary = true;
    }
    result
}

/// Resolves a saved selection, falling back to the current primary monitor if it is unavailable.
pub fn resolve_target_monitor(
    monitors: &[MonitorInfo],
    preference: Option<&str>,
) -> Option<MonitorInfo> {
    if monitors.is_empty() {
        return None;
    }

    let preference = preference.unwrap_or("").trim();
    if !preference.is_empty()
        && !preference.eq_ignore_ascii_case("auto")
        && !preference.eq_ignore_ascii_case("primary")
    {
        if let Some(monitor) = monitors.iter().find(|monitor| {
            monitor.id.eq_ignore_ascii_case(preference)
                || monitor
                    .id
                    .split_once('|')
                    .map(|(native_name, _)| native_name.eq_ignore_ascii_case(preference))
                    .unwrap_or(false)
                || monitor.name.eq_ignore_ascii_case(preference)
        }) {
            return Some(monitor.clone());
        }
        crate::trail::note(format!(
            "Selected monitor '{preference}' is unavailable; using the primary display"
        ));
    }

    monitors
        .iter()
        .find(|monitor| monitor.is_primary)
        .cloned()
        .or_else(|| monitors.first().cloned())
}

/// Saves the normal window state once, then enters fullscreen directly on the selected monitor.
pub fn prepare_tv_mode(app: &AppHandle, preference: Option<String>) -> Result<MonitorInfo, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    let monitors = enumerate_monitors(app);
    let target = resolve_target_monitor(&monitors, preference.as_deref())
        .ok_or_else(|| "No display monitors detected".to_string())?;

    let first_entry = {
        let mut active = BIG_PICTURE_WINDOW.lock().unwrap();
        let first_entry = active.is_none();
        if first_entry {
            remember_window_state(&mut active, capture_window_state(app, &window, &monitors)?);
        }
        first_entry
    };

    if let Err(error) = window.set_fullscreen_on_monitor(PhysicalPosition::new(
        target.x as f64,
        target.y as f64,
    )) {
        if first_entry {
            let _ = leave_tv_mode(app);
        }
        return Err(format!(
            "Couldn't open Big Picture on {}: {error}",
            target.name
        ));
    }
    Ok(target)
}

/// Restores the window's monitor, size, and maximized state after Big Picture mode.
pub fn leave_tv_mode(app: &AppHandle) -> Result<(), String> {
    let Some(state) = BIG_PICTURE_WINDOW.lock().unwrap().clone() else {
        if let Some(window) = app.get_webview_window("main") {
            window
                .set_fullscreen(false)
                .map_err(|e| format!("Couldn't leave fullscreen mode: {e}"))?;
        }
        return Ok(());
    };
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    window
        .set_fullscreen(false)
        .map_err(|e| format!("Couldn't leave fullscreen mode: {e}"))?;
    if window.is_maximized().unwrap_or(false) {
        window
            .unmaximize()
            .map_err(|e| format!("Couldn't restore the launcher window: {e}"))?;
    }

    let still_there = enumerate_monitors(app)
        .iter()
        .any(|monitor| monitor.id == state.monitor_id);
    let other_screen = if still_there { None } else { main_screen(&window) };
    if other_screen.is_some() {
        crate::trail::note(
            "The launcher's original monitor is unavailable; restoring on the primary display",
        );
    }
    let place = place_after_tv(&state, other_screen.as_ref().map(|screen| screen.work_area()));

    // Place first, size second: moving from the TV onto a screen with another scale makes Windows
    // rescale the window, which would grow (or shrink) a size set before the move.
    window
        .set_position(PhysicalPosition::new(place.x, place.y))
        .map_err(|e| format!("Couldn't restore the launcher position: {e}"))?;
    window
        .set_size(PhysicalSize::new(place.w, place.h))
        .map_err(|e| format!("Couldn't restore the launcher size: {e}"))?;
    if state.maximized {
        window
            .maximize()
            .map_err(|e| format!("Couldn't restore the maximized state: {e}"))?;
    }
    *BIG_PICTURE_WINDOW.lock().unwrap() = None;
    Ok(())
}

fn main_screen(window: &WebviewWindow) -> Option<tauri::Monitor> {
    let primary = window.primary_monitor().ok().flatten();
    primary.or_else(|| window.available_monitors().ok()?.into_iter().next())
}

/// Where the window goes after Big Picture: where it was, or centred on another screen's free
/// area when its own is gone. That one can be smaller than the window, so it's made to fit, the
/// same way as when the launcher starts.
fn place_after_tv(state: &WindowState, other_screen: Option<&PhysicalRect<i32, u32>>) -> crate::WindowPlace {
    if let Some(area) = other_screen {
        return crate::centred_on_screen(state.width, state.height, area);
    }
    crate::WindowPlace { x: state.x, y: state.y, w: state.width, h: state.height, maximized: state.maximized }
}

fn capture_window_state(
    app: &AppHandle,
    window: &WebviewWindow,
    monitors: &[MonitorInfo],
) -> Result<WindowState, String> {
    window
        .set_fullscreen(false)
        .map_err(|e| format!("Couldn't leave fullscreen mode: {e}"))?;
    let maximized = window.is_maximized().unwrap_or(false);
    let saved_place = maximized
        .then(|| {
            app.try_state::<crate::App>()
                .and_then(|state| std::fs::read(state.dir.join("window.json")).ok())
                .and_then(|bytes| serde_json::from_slice::<crate::WindowPlace>(&bytes).ok())
                .filter(|place| place.w >= 400 && place.h >= 300)
        })
        .flatten();
    if maximized {
        window
            .unmaximize()
            .map_err(|e| format!("Couldn't prepare the launcher window: {e}"))?;
        if saved_place.is_none() {
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
    let captured: Result<WindowState, String> = (|| {
        let (x, y, width, height) = if let Some(place) = saved_place {
            (place.x, place.y, place.w, place.h)
        } else {
            let position = window
                .outer_position()
                .map_err(|e| format!("Couldn't read the launcher position: {e}"))?;
            // Capture inner_size rather than outer_size so set_size restores the same client area
            // instead of growing the window by its frame and title bar after leaving Big Picture.
            let size = window
                .inner_size()
                .map_err(|e| format!("Couldn't read the launcher size: {e}"))?;
            (position.x, position.y, size.width, size.height)
        };
        let monitor_id = monitor_at(monitors, x, y, width, height)
            .or_else(|| monitors.iter().find(|monitor| monitor.is_primary))
            .or_else(|| monitors.first())
            .map(|monitor| monitor.id.clone())
            .unwrap_or_default();

        Ok(WindowState {
            x,
            y,
            width,
            height,
            maximized,
            monitor_id,
        })
    })();
    if captured.is_err() && maximized {
        let _ = window.maximize();
    }
    captured
}

fn remember_window_state(active: &mut Option<WindowState>, candidate: WindowState) {
    if active.is_none() {
        *active = Some(candidate);
    }
}

fn monitor_at(
    monitors: &[MonitorInfo],
    x: i32,
    y: i32,
    width: u32,
    height: u32,
) -> Option<&MonitorInfo> {
    let center_x = x.saturating_add((width / 2) as i32);
    let center_y = y.saturating_add((height / 2) as i32);
    monitors.iter().find(|monitor| {
        center_x >= monitor.x
            && center_x < monitor.x.saturating_add(monitor.width as i32)
            && center_y >= monitor.y
            && center_y < monitor.y.saturating_add(monitor.height as i32)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn monitors() -> Vec<MonitorInfo> {
        vec![
            MonitorInfo {
                id: "Desk Display|0,0".into(),
                name: "Desk Display".into(),
                number: 1,
                is_primary: true,
                width: 1920,
                height: 1080,
                x: 0,
                y: 0,
            },
            MonitorInfo {
                id: "Second Display|1920,0".into(),
                name: "Second Display".into(),
                number: 2,
                is_primary: false,
                width: 2560,
                height: 1440,
                x: 1920,
                y: 0,
            },
        ]
    }

    #[test]
    fn saved_monitor_is_selected_by_stable_id() {
        let monitors = monitors();
        assert_eq!(
            resolve_target_monitor(&monitors, Some("Second Display|1920,0")).map(|m| m.name),
            Some("Second Display".into())
        );
    }

    #[test]
    fn previous_native_monitor_ids_still_resolve() {
        let mut monitors = monitors();
        monitors[1].id = "\\\\.\\DISPLAY2|1920,0".into();
        assert_eq!(
            resolve_target_monitor(&monitors, Some("\\\\.\\DISPLAY2")).map(|m| m.name),
            Some("Second Display".into())
        );
    }

    #[test]
    fn automatic_and_unavailable_selections_fall_back_to_primary() {
        let monitors = monitors();
        assert_eq!(
            resolve_target_monitor(&monitors, Some("auto")).map(|m| m.name.clone()),
            Some("Desk Display".into())
        );
        assert_eq!(
            resolve_target_monitor(&monitors, Some("disconnected monitor")).map(|m| m.name),
            Some("Desk Display".into())
        );
    }

    fn window_on_the_second_screen() -> WindowState {
        WindowState { x: 1960, y: 30, width: 2400, height: 1350, maximized: false, monitor_id: "Second Display|1920,0".into() }
    }

    #[test]
    fn a_window_whose_screen_is_gone_fits_on_the_other_one() {
        // A 1920x1080 screen whose bottom 40 pixels are the taskbar.
        let area = PhysicalRect { position: PhysicalPosition::new(0, 0), size: PhysicalSize::new(1920, 1040) };
        let place = place_after_tv(&window_on_the_second_screen(), Some(&area));
        assert_eq!(place, crate::WindowPlace { x: 96, y: 52, w: 1728, h: 936, maximized: false });
    }

    #[test]
    fn a_window_whose_screen_is_there_goes_back_to_its_place() {
        let place = place_after_tv(&window_on_the_second_screen(), None);
        assert_eq!(place, crate::WindowPlace { x: 1960, y: 30, w: 2400, h: 1350, maximized: false });
    }

    #[test]
    fn repeated_entries_keep_the_first_state_until_exit_then_capture_again() {
        let mut active = None;
        let original = WindowState {
            x: 25,
            y: 40,
            width: 1280,
            height: 800,
            maximized: false,
            monitor_id: "Desk Display|0,0".into(),
        };
        let intermediate = WindowState {
            x: 1920,
            y: 0,
            width: 2560,
            height: 1440,
            maximized: true,
            monitor_id: "Second Display|1920,0".into(),
        };
        remember_window_state(&mut active, original.clone());
        remember_window_state(&mut active, intermediate);
        assert_eq!(active.as_ref().map(|state| state.x), Some(original.x));
        assert_eq!(
            active.as_ref().map(|state| state.width),
            Some(original.width)
        );
        assert_eq!(
            active.as_ref().map(|state| state.maximized),
            Some(original.maximized)
        );

        active = None;
        let next_entry = WindowState { x: 72, ..original };
        remember_window_state(&mut active, next_entry.clone());
        assert_eq!(active.as_ref().map(|state| state.x), Some(next_entry.x));
    }
}
