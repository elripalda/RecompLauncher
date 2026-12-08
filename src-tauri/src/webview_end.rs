//! How a window's page ends, on Linux (#747, #330, #873).
//!
//! WebKitGTK draws each window's page in a process of its own (WebKitWebProcess). Left to end by
//! itself, when its window closes or the launcher quits, that process runs its exit handlers, and
//! in the WebKitGTK the AppImage ships (2.52) those take the graphics driver down while another of
//! its threads is still drawing: the process crashes on its way out. The desktop then reports a
//! crash and systemd keeps a core dump of about 30 MB: on most closes of the launcher on one
//! player's PC (#873), and on a Steam Deck on the way out of Big Picture (#747, #330). WebKit
//! changed how its processes end in September 2026 (WebKit bug 305909), after that 2.52.
//!
//! So the launcher ends a page itself when it's done with it, through WebKit: the start window's
//! as it closes, and every window's as the launcher quits. WebKit stops the process at once, so
//! its exit handlers never run. Nothing is lost: the page keeps nothing of its own (the launcher
//! saves settings as they change, and WebKit's network process keeps cookies and storage and still
//! ends by itself), and nothing on the page runs as it goes.
//!
//! On Windows and macOS a window's page ends with its window, as before.

use tauri::{AppHandle, Manager, WebviewWindow};

/// Ends the window's page now.
pub fn end_page(w: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::WebViewExt;
        // Asked off the main thread, this runs there next, before anything asked of the window
        // after it (closing it, say).
        let _ = w.with_webview(|wv| wv.inner().terminate_web_process());
    }
    #[cfg(not(target_os = "linux"))]
    let _ = w;
}

/// Closes a window the launcher is done with, its page ended first.
pub fn close(w: &WebviewWindow) {
    end_page(w);
    let _ = w.close();
}

/// As the launcher quits: every window's page, the hidden ones too (the quick menu, the
/// achievement toast).
pub fn end_all(app: &AppHandle) {
    for w in app.webview_windows().values() {
        end_page(w);
    }
}
