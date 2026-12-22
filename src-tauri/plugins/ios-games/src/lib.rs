//! Games inside the iPhone launcher. The work is done by the games part (src-tauri/ios/games,
//! `RLGames`), which is built apart and put into the finished app; the Swift side here
//! (ios/Sources/GamesPlugin.swift) finds it by name and passes the launcher's questions on. An app
//! built without that part answers `MISSING`, and its games go to AltStore or SideStore.

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{Manager, Runtime};

tauri::ios_plugin_binding!(init_plugin_ios_games);

/// The answer of an app that has no games part in it.
pub const MISSING: &str = "missing";

/// The Swift side, once the window is up.
pub struct Games<R: Runtime>(PluginHandle<R>);

/// An answer as the Swift side sends it: JSON as text, or why there's none.
#[derive(Deserialize)]
struct Answer {
    json: Option<String>,
    error: Option<String>,
}

impl<R: Runtime> Games<R> {
    /// One of the games part's commands (RLGames.m says what each takes and answers), with its
    /// answer. `step` hears how far along a long one is.
    pub async fn run(&self, cmd: &str, args: Value, step: impl Fn(Value) + Send + Sync + 'static) -> Result<Value, String> {
        let answer = self.0.run_mobile_plugin_async::<Answer>("run", Self::question(cmd, args, step)).await;
        Self::read(answer.map_err(|e| e.to_string())?)
    }

    /// The same for code that isn't async. It waits on the calling thread, which must never be the
    /// main one: iOS's side answers from there.
    pub fn run_here(&self, cmd: &str, args: Value) -> Result<Value, String> {
        let answer = self.0.run_mobile_plugin::<Answer>("run", Self::question(cmd, args, |_| {}));
        Self::read(answer.map_err(|e| e.to_string())?)
    }

    fn question(cmd: &str, args: Value, step: impl Fn(Value) + Send + Sync + 'static) -> Value {
        let channel: Channel<Value> = Channel::new(move |body| {
            if let InvokeResponseBody::Json(text) = body {
                step(serde_json::from_str(&text).unwrap_or(Value::Null));
            }
            Ok(())
        });
        json!({ "cmd": cmd, "args": args.to_string(), "step": channel })
    }

    fn read(answer: Answer) -> Result<Value, String> {
        if let Some(why) = answer.error {
            return Err(why);
        }
        serde_json::from_str(answer.json.as_deref().unwrap_or("null")).map_err(|e| e.to_string())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ios-games")
        .setup(|app, api| {
            let h = api.register_ios_plugin(init_plugin_ios_games)?;
            app.manage(Games(h));
            Ok(())
        })
        .build()
}
