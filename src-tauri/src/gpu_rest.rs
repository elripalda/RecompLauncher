//! Linux: the window gives the graphics card back while a game is being played (#948).
//!
//! WebKitGTK draws the page with the graphics card, and over a long session its web process can
//! hold a lot of the card's memory: 2.4 GB after 14 hours on an 8 GB NVIDIA card, while a 30-minute
//! run on Home stayed at about 400 MB. The game started from the launcher then ran out of video
//! memory and closed. The page itself doesn't pile anything up (the same long runs drawn on the
//! processor stay flat), so what grows is WebKit's own drawing on the card, which the launcher
//! can't reach into.
//!
//! What it can do is stop drawing on the card while a game runs. The window sits behind the game
//! then, and drawing it on the processor is plenty (Graphics Mode Safer does it all the time).
//! WebKit lets go of everything it held on the card when that's switched, so the game gets the
//! whole card whatever the window gathered before. When the last game closes, the window goes back
//! to the card, starting fresh.
//!
//! Only where the window draws on the card to begin with: in Safer mode, or on the processor for
//! any other reason, there's nothing to give back.

#[cfg(target_os = "linux")]
use std::sync::atomic::{AtomicBool, Ordering};

/// The window is drawing on the processor because a game is running.
#[cfg(target_os = "linux")]
static RESTING: AtomicBool = AtomicBool::new(false);

/// Whether the window is resting from the graphics card right now (the page leaves out what keeps
/// moving then, as it does in Safer mode: body.cpu-draw).
pub fn resting() -> bool {
    #[cfg(target_os = "linux")]
    return RESTING.load(Ordering::Relaxed);
    #[cfg(not(target_os = "linux"))]
    false
}

/// Whether the window should rest, from whether a game is running and whether it draws on the
/// card at all.
#[cfg(any(test, target_os = "linux"))]
fn should_rest(playing: bool, cpu_already: bool) -> bool {
    playing && !cpu_already
}

/// Puts the window on the processor while a game is running, and back on the card when none is.
/// Called when a game starts and when one closes; does nothing when that's already so.
pub fn follow(app: &tauri::AppHandle, playing: bool) {
    #[cfg(target_os = "linux")]
    {
        use tauri::Manager;
        let rest = should_rest(playing, crate::sysenv::draws_on_cpu());
        if RESTING.swap(rest, Ordering::Relaxed) == rest {
            return;
        }
        let Some(w) = app.get_webview_window("main") else { return };
        let done = w.with_webview(move |wv| {
            use webkit2gtk::{HardwareAccelerationPolicy as Policy, SettingsExt, WebViewExt};
            let Some(s) = wv.inner().settings() else { return };
            s.set_hardware_acceleration_policy(if rest { Policy::Never } else { Policy::Always });
        });
        crate::trail::note(match (rest, done.is_ok()) {
            (true, true) => "Graphics: a game is running, the window draws on the processor until it closes",
            (false, true) => "Graphics: no game running, the window draws on the graphics card again",
            (_, false) => "Graphics: couldn't switch how the window draws",
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (app, playing);
}

#[cfg(test)]
mod tests {
    use super::should_rest;

    #[test]
    fn rests_only_while_playing_and_only_when_on_the_card() {
        assert!(should_rest(true, false));
        assert!(!should_rest(false, false));
        // Safer mode, or no graphics card: already on the processor, nothing to give back.
        assert!(!should_rest(true, true));
        assert!(!should_rest(false, true));
    }
}
