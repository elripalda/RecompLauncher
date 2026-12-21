//! The launcher's native iPhone frame. The tab bar at the bottom of the screen is iOS's own
//! (`UITabBar`), so it gets Liquid Glass and everything else iOS gives its bars; the pages above it
//! stay the launcher's. Taps on it come back to the page as `window.iosFrameTab(key)`.
//! Also iOS's haptics, for the page's taps and swipes.

use serde_json::Value;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Runtime};

tauri::ios_plugin_binding!(init_plugin_ios_frame);

/// The Swift side, once the window is up.
pub struct Frame<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Frame<R> {
    /// One of the Swift side's commands (`tabs`, `select`, `show`, `haptic`), with its answer.
    pub fn run(&self, cmd: &str, args: Value) -> Result<Value, String> {
        self.0.run_mobile_plugin::<Value>(cmd, args).map_err(|e| e.to_string())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ios-frame")
        .setup(|app, api| {
            let h = api.register_ios_plugin(init_plugin_ios_frame)?;
            app.manage(Frame(h));
            Ok(())
        })
        .build()
}
