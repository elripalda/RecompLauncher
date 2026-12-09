//! Tester mode. An account the website marks Tester (its `tester: true` on the account) can turn on
//! Settings > Tester: the launcher then asks the website for the tester list (api/launcher.php
//! ?a=tester), the listings sent to testers before they're live, and keeps it in cache/tester.json.
//! While that file is there, its entries join the catalog like any other listing (catalog::with_mine),
//! each carrying `tester: {by, at}`, so they install, update, start and run Easy Setup the normal way.
//! Turning the switch off, signing out, or the website saying the account isn't a tester (403)
//! removes the file, and the list is the public one again. Nobody else ever asks for it.

use crate::{App, Error};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

fn file(dir: &Path) -> PathBuf {
    dir.join("cache/tester.json")
}

/// The tester entries kept on disk ([] when tester mode is off).
pub fn on_disk(dir: &Path) -> Vec<Value> {
    std::fs::read(file(dir))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v.get("apps").and_then(Value::as_array).cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|e| e.get("id").and_then(Value::as_str).map(|id| !id.is_empty()).unwrap_or(false))
        .collect()
}

/// Tester mode off on this PC: the list is the public one again.
pub fn forget(dir: &Path) {
    let _ = std::fs::remove_file(file(dir));
}

fn keep(dir: &Path, list: &Value) -> std::io::Result<()> {
    let f = file(dir);
    if let Some(p) = f.parent() {
        std::fs::create_dir_all(p)?;
    }
    let tmp = f.with_extension(format!("json.{}.tmp", std::process::id()));
    std::fs::write(&tmp, serde_json::to_vec(list).unwrap_or_default())?;
    std::fs::rename(&tmp, &f)
}

/// The catalog with the tester entries added. A listing the catalog has already (it went live) is the
/// catalog's: the tester copy only fills in what isn't there yet.
pub fn merge(dir: &Path, cat: &mut Value) {
    let list = on_disk(dir);
    if list.is_empty() {
        return;
    }
    if !cat.is_object() {
        *cat = json!({ "apps": [] });
    }
    if !cat.get("apps").map(Value::is_array).unwrap_or(false) {
        cat["apps"] = Value::Array(vec![]);
    }
    let apps = cat["apps"].as_array_mut().unwrap();
    for mut e in list {
        let id = e.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        if apps.iter().any(|a| a.get("id").and_then(Value::as_str) == Some(id.as_str())) {
            continue;
        }
        if !e.get("tester").map(Value::is_object).unwrap_or(false) {
            e["tester"] = json!({});
        }
        apps.push(e);
    }
}

/// Settings > Tester: `on` asks the website for the tester list now (Refresh Tester Games, or the
/// switch turned on); off removes it. -> {on, count, updated}. The window gets "catalog-fresh" either
/// way, so Discover shows the change.
#[tauri::command]
pub async fn tester_refresh(app: AppHandle, on: bool) -> Result<Value, Error> {
    let st = app.state::<App>();
    if !on {
        forget(&st.dir);
        let _ = app.emit("catalog-fresh", ());
        return Ok(json!({ "on": false, "count": 0 }));
    }
    let v = match crate::cloud::get_tester(&app).await {
        Ok(v) => v,
        Err(Error::Msg(why)) => {
            // Not a tester (anymore), or signed out: nothing of the tester list stays.
            forget(&st.dir);
            let _ = app.emit("catalog-fresh", ());
            return Err(Error::Msg(why));
        }
        Err(e) => return Err(e),
    };
    let apps = v.get("apps").and_then(Value::as_array).cloned().unwrap_or_default();
    let list = json!({ "apps": apps, "updated": v.get("updated").cloned().unwrap_or(Value::Null) });
    keep(&st.dir, &list).map_err(|_| Error::Msg("Couldn't keep the tester list on this PC.".into()))?;
    let _ = app.emit("catalog-fresh", ());
    Ok(json!({ "on": true, "count": apps.len(), "updated": list["updated"] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-tester-{}-{}", std::process::id(), rand_part()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn rand_part() -> u128 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    }

    #[test]
    fn nothing_kept_leaves_the_catalog_alone() {
        let d = dir();
        let mut cat = json!({"apps":[{"id":"a"}]});
        merge(&d, &mut cat);
        assert_eq!(cat, json!({"apps":[{"id":"a"}]}));
    }

    #[test]
    fn tester_entries_join_and_the_catalog_wins() {
        let d = dir();
        keep(&d, &json!({"apps":[{"id":"new","name":"New","tester":{"by":"Ruben"}},{"id":"a","name":"Tester copy"},{"name":"no id"}]})).unwrap();
        let mut cat = json!({"apps":[{"id":"a","name":"Live"}]});
        merge(&d, &mut cat);
        let apps = cat["apps"].as_array().unwrap();
        assert_eq!(apps.len(), 2);
        assert_eq!(apps[0]["name"], "Live", "a listing that went live is the catalog's");
        assert_eq!(apps[1]["id"], "new");
        assert_eq!(apps[1]["tester"]["by"], "Ruben");
        forget(&d);
        let mut cat = json!({"apps":[]});
        merge(&d, &mut cat);
        assert!(cat["apps"].as_array().unwrap().is_empty(), "off: gone");
    }

    #[test]
    fn every_tester_entry_is_marked() {
        let d = dir();
        keep(&d, &json!({"apps":[{"id":"x"}]})).unwrap();
        let mut cat = Value::Null;
        merge(&d, &mut cat);
        assert!(cat["apps"][0]["tester"].is_object());
    }
}
