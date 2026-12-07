//! The achievements toast in the top right corner on Wayland.
//!
//! On Wayland an ordinary window can't choose where it goes or ask to stay on top. The compositor
//! places it (KDE Plasma put the toast in the middle of the screen) and a focused full-screen game
//! covers it. Desktops with the layer shell (KDE Plasma, Sway, Hyprland, COSMIC and others) let a
//! window be pinned to a corner of the screen, above full-screen windows, the way notifications
//! are. The compositor picks the screen: the one with the focused window, so the game's.
//!
//! gtk-layer-shell is opened when the toast is first built, not linked. Without it, in an X11
//! session or on GNOME (no layer shell), the toast stays an ordinary window, as before.

use std::ffi::{c_char, c_int, c_void};
use std::sync::OnceLock;

use gtk::glib::object::ObjectType;
use gtk::prelude::WidgetExt;

const LIBRARY: &str = "libgtk-layer-shell.so.0";

// From gtk-layer-shell.h.
const LAYER_OVERLAY: c_int = 3;
const EDGE_RIGHT: c_int = 1;
const EDGE_TOP: c_int = 2;

struct LayerShell {
    init_for_window: unsafe extern "C" fn(*mut c_void),
    set_namespace: unsafe extern "C" fn(*mut c_void, *const c_char),
    set_layer: unsafe extern "C" fn(*mut c_void, c_int),
    set_anchor: unsafe extern "C" fn(*mut c_void, c_int, c_int),
    // Keeps the functions above loaded.
    _lib: libloading::Library,
}

/// The library, when it's installed and this session's compositor has the layer shell. Asked
/// once, on the main thread, after GTK has started.
fn layer_shell() -> Option<&'static LayerShell> {
    static SHELL: OnceLock<Option<LayerShell>> = OnceLock::new();
    SHELL.get_or_init(|| open(LIBRARY)).as_ref()
}

fn open(library: &str) -> Option<LayerShell> {
    // SAFETY: loading gtk-layer-shell only registers its types with GTK, which is already
    // running, and the function types are the ones in its header.
    unsafe {
        let lib = libloading::Library::new(library).ok()?;
        let supported = *lib.get::<unsafe extern "C" fn() -> c_int>(b"gtk_layer_is_supported\0").ok()?;
        if supported() == 0 {
            return None;
        }
        let init_for_window = *lib.get(b"gtk_layer_init_for_window\0").ok()?;
        let set_namespace = *lib.get(b"gtk_layer_set_namespace\0").ok()?;
        let set_layer = *lib.get(b"gtk_layer_set_layer\0").ok()?;
        let set_anchor = *lib.get(b"gtk_layer_set_anchor\0").ok()?;
        Some(LayerShell { init_for_window, set_namespace, set_layer, set_anchor, _lib: lib })
    }
}

/// Pins the toast window to the top right corner, above full-screen windows. Only before the
/// window is first shown: GTK makes a window a layer surface only before it realizes it. False
/// when there's no layer shell, and the window stays an ordinary one.
pub fn pin_top_right(w: &tauri::WebviewWindow, width: f64, height: f64) -> bool {
    let Some(shell) = layer_shell() else { return false };
    let Ok(gtk_window) = w.gtk_window() else { return false };
    // Without a size request the web view in a layer surface never draws, and the first toast
    // stays empty (gtk-layer-shell#114).
    gtk_window.set_size_request(width as i32, height as i32);
    let window = gtk_window.as_ptr() as *mut c_void;
    // SAFETY: a live GtkWindow, on the main thread (the toast is built there).
    unsafe {
        (shell.init_for_window)(window);
        (shell.set_namespace)(window, c"recomplauncher-achievements".as_ptr());
        (shell.set_layer)(window, LAYER_OVERLAY);
        (shell.set_anchor)(window, EDGE_TOP, 1);
        (shell.set_anchor)(window, EDGE_RIGHT, 1);
    }
    true
}

#[cfg(test)]
mod tests {
    #[test]
    fn without_the_library_the_toast_stays_an_ordinary_window() {
        assert!(super::open("libgtk-layer-shell-not-here.so.0").is_none());
    }
}
