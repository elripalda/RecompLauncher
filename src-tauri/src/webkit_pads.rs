//! Linux: WebKitGTK's own controller reading stays off in the launcher's window. SDL reads
//! controllers (pads.rs) and the window gets every press from it.
//!
//! WebKitGTK 2.50 and later make their controller reader the first time a page asks for
//! controllers (navigator.getGamepads, or a gamepadconnected listener), and finish starting it only
//! if a WebKitGTK window has focus right then. The launcher's page asks soon after it loads: when no
//! launcher window had focus then (a launcher started with the PC waits hidden by the clock), the
//! reader was left half started. From then on, the first press on a controller connected later
//! (turned on, or coming back after a game) made it set a zero-delay timer again and again: a core
//! at 100% and a window that stopped answering until the launcher was restarted (#709, WebKit bug
//! 333486).
//!
//! With WebKitGTK's "Gamepads" feature off, navigator.getGamepads is gone (every caller in the page
//! checks for it first), gamepadconnected never fires, and the reader is never made. The window's
//! reading only ever read the controllers SDL reads a second time: SDL's list is far bigger than
//! WebKitGTK's (libmanette). A controller SDL has no layout for no longer gets the window's guess
//! at its buttons; a line in gamecontrollerdb.txt gives SDL one (see pads.rs).
//!
//! The switch goes on each main window right after it's made, still on the main thread and before
//! the main loop runs again: the window's page can't load before that, so it never sees the feature
//! on. (Turning it off under a page that already asked for controllers would be worse than the bug:
//! WebKitGTK would then refuse that page's "done with controllers" and end its process.)
//!
//! WebKitGTK before 2.42 has no feature switches (nor this bug, which came with 2.50): nothing is
//! found and the window keeps reading controllers as before.

use std::ffi::{c_char, c_int, c_void, CStr};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

/// The feature's name in WebKitGTK's list (its setting is "GamepadsEnabled").
const GAMEPADS: &CStr = c"Gamepads";

/// What turning the window's controller reading off found.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// It was on and is off now.
    Off,
    /// It was off already.
    WasOff,
    /// This WebKitGTK has no feature switches (older than 2.42): left as it is.
    NoSwitches,
    /// This WebKitGTK was built without controller support: nothing to turn off.
    NoFeature,
}

type AllFeatures = unsafe extern "C" fn() -> *mut c_void;
type ListLength = unsafe extern "C" fn(*mut c_void) -> usize;
type ListGet = unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void;
type ListUnref = unsafe extern "C" fn(*mut c_void);
type FeatureName = unsafe extern "C" fn(*mut c_void) -> *const c_char;
type IsEnabled = unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int;
type SetEnabled = unsafe extern "C" fn(*mut c_void, *mut c_void, c_int);

/// WebKitGTK's feature functions (2.42 and later). Looked up in the copy already loaded rather than
/// linked, so the launcher still starts with an older one.
struct Features {
    all: AllFeatures,
    len: ListLength,
    get: ListGet,
    unref: ListUnref,
    name: FeatureName,
    enabled: IsEnabled,
    set: SetEnabled,
}

extern "C" {
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

fn features() -> Option<&'static Features> {
    static FEATURES: OnceLock<Option<Features>> = OnceLock::new();
    FEATURES
        .get_or_init(|| {
            // A null handle is RTLD_DEFAULT: the libraries already loaded, WebKitGTK among them.
            let find = |name: &CStr| {
                // SAFETY: dlsym only reads the NUL-terminated name.
                let p = unsafe { dlsym(std::ptr::null_mut(), name.as_ptr()) };
                (!p.is_null()).then_some(p)
            };
            // SAFETY: each is WebKitGTK's own function of that name, with the signature its headers
            // give (WebKitSettings.h, WebKitFeature.h).
            unsafe {
                Some(Features {
                    all: std::mem::transmute::<*mut c_void, AllFeatures>(find(c"webkit_settings_get_all_features")?),
                    len: std::mem::transmute::<*mut c_void, ListLength>(find(c"webkit_feature_list_get_length")?),
                    get: std::mem::transmute::<*mut c_void, ListGet>(find(c"webkit_feature_list_get")?),
                    unref: std::mem::transmute::<*mut c_void, ListUnref>(find(c"webkit_feature_list_unref")?),
                    name: std::mem::transmute::<*mut c_void, FeatureName>(find(c"webkit_feature_get_identifier")?),
                    enabled: std::mem::transmute::<*mut c_void, IsEnabled>(find(c"webkit_settings_get_feature_enabled")?),
                    set: std::mem::transmute::<*mut c_void, SetEnabled>(find(c"webkit_settings_set_feature_enabled")?),
                })
            }
        })
        .as_ref()
}

/// Runs `with` on WebKitGTK's "Gamepads" feature, if this WebKitGTK has one. On the main thread.
fn with_gamepads<T>(f: &Features, with: impl FnOnce(*mut c_void) -> T) -> Option<T> {
    // SAFETY: the list holds its features until it's let go at the end, and each name is a
    // NUL-terminated string the feature owns.
    unsafe {
        let list = (f.all)();
        if list.is_null() {
            return None;
        }
        let named = |feature: &*mut c_void| {
            let name = if feature.is_null() { std::ptr::null() } else { (f.name)(*feature) };
            !name.is_null() && CStr::from_ptr(name) == GAMEPADS
        };
        let feature = (0..(f.len)(list)).map(|i| (f.get)(list, i)).find(named);
        let got = feature.map(with);
        (f.unref)(list);
        got
    }
}

/// Turns WebKitGTK's own controller reading off in these settings. On the main thread.
fn turn_off(settings: &webkit2gtk::Settings) -> Outcome {
    use webkit2gtk::glib::object::ObjectType;
    let Some(f) = features() else { return Outcome::NoSwitches };
    let s = settings.as_ptr().cast::<c_void>();
    let got = with_gamepads(f, |feature| {
        // SAFETY: the settings are alive for the whole call, and the feature is from WebKitGTK's list.
        if unsafe { (f.enabled)(s, feature) } == 0 {
            return Outcome::WasOff;
        }
        unsafe { (f.set)(s, feature, 0) };
        Outcome::Off
    });
    got.unwrap_or(Outcome::NoFeature)
}

/// The main window's controller reading is off: everything comes from SDL.
static OFF: AtomicBool = AtomicBool::new(false);

/// Whether the main window has no controller reading of its own (see pads::window_stays_off).
pub fn off() -> bool {
    OFF.load(Ordering::Relaxed)
}

/// Turns WebKitGTK's own controller reading off in this window. Call it on the main thread right
/// after the window is made, before anything gives the main loop a turn (see the notes at the top).
pub fn leave_to_sdl(w: &tauri::WebviewWindow) {
    // On the main thread this runs now, not later.
    let _ = w.with_webview(|wv| {
        use webkit2gtk::WebViewExt;
        let Some(settings) = wv.inner().settings() else { return };
        let got = turn_off(&settings);
        if matches!(got, Outcome::Off | Outcome::WasOff) {
            OFF.store(true, Ordering::Relaxed);
        }
        // Once a run is enough: the window is made again with the same WebKitGTK.
        static NOTED: AtomicBool = AtomicBool::new(false);
        if !NOTED.swap(true, Ordering::Relaxed) {
            crate::trail::note(match got {
                Outcome::Off | Outcome::WasOff => "Controllers: the window's own reading (WebKitGTK) is off, SDL reads them",
                Outcome::NoSwitches => "Controllers: this WebKitGTK can't turn its own reading off (older than 2.42), the window reads them too",
                Outcome::NoFeature => "Controllers: this WebKitGTK has no controller reading of its own",
            });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every feature this WebKitGTK lists, by name.
    fn names(f: &Features) -> Vec<String> {
        // SAFETY: as in with_gamepads.
        unsafe {
            let list = (f.all)();
            if list.is_null() {
                return Vec::new();
            }
            let names = (0..(f.len)(list))
                .map(|i| (f.get)(list, i))
                .filter(|feature| !feature.is_null())
                .map(|feature| (f.name)(feature))
                .filter(|name| !name.is_null())
                .map(|name| CStr::from_ptr(name).to_string_lossy().into_owned())
                .collect();
            (f.unref)(list);
            names
        }
    }

    /// The real WebKitGTK the launcher is built with lists the feature by that name. (Turning it off
    /// needs a window's settings, and those need a screen, which the tests don't have.) An older
    /// WebKitGTK with no feature switches, or one with no controller reading of its own, is one the
    /// launcher runs on too: there's nothing to check there, and the test says so.
    #[test]
    fn webkitgtk_lists_its_controller_reading() {
        let Some(f) = features() else {
            eprintln!("Skipped: this WebKitGTK has no feature switches (older than 2.42).");
            return;
        };
        if with_gamepads(f, |_| ()) == Some(()) {
            return;
        }
        // Not by that name: right only if it has no controller reading under another name either.
        let names = names(f);
        assert!(!names.iter().any(|n| n.to_lowercase().contains("gamepad")), "WebKitGTK names its controller reading differently: {names:?}");
        eprintln!("Skipped: this WebKitGTK has no controller reading of its own.");
    }
}
