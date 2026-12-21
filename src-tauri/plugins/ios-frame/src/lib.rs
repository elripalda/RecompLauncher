//! The launcher's native iPhone frame. The tab bar at the bottom of the screen is iOS's own
//! (`UITabBar`), so it gets Liquid Glass and everything else iOS gives its bars; the pages above it
//! stay the launcher's. Taps on it come back to the page as `window.iosFrameTab(key)`.
//! Also what only iOS can do for the page: its haptics, handing a link to another app, opening a
//! game's app, turning the screen, the status bar's colours, the clipboard and the keyboard. The Swift side
//! (ios/Sources/FramePlugin.swift) says what each command takes and answers.

use serde_json::Value;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Runtime};

tauri::ios_plugin_binding!(init_plugin_ios_frame);

/// The Swift side, once the window is up.
pub struct Frame<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Frame<R> {
    /// One of the Swift side's commands, with its answer. Waits on the calling thread, which must
    /// never be the main one: the Swift side answers from it.
    pub fn run(&self, cmd: &str, args: Value) -> Result<Value, String> {
        self.0.run_mobile_plugin::<Value>(cmd, args).map_err(|e| e.to_string())
    }

    /// The same for async code, which waits without holding a thread.
    pub async fn run_async(&self, cmd: &str, args: Value) -> Result<Value, String> {
        self.0.run_mobile_plugin_async::<Value>(cmd, args).await.map_err(|e| e.to_string())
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
