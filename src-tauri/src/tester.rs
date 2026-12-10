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
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// Counts the times the list was dropped (switch off, signed out, not a tester). A refresh keeps its
/// answer only if nothing dropped the list while it waited, checked and written under this lock, so a
/// late answer never brings the list back for an account that signed out or turned it off.
static DROPS: Mutex<u64> = Mutex::new(0);

pub(crate) fn file(dir: &Path) -> PathBuf {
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

/// Tester mode off on this PC: the list is the public one again. -> whether there was a list.
pub fn forget(dir: &Path) -> bool {
    let mut n = DROPS.lock().unwrap_or_else(|e| e.into_inner());
    *n += 1;
    std::fs::remove_file(file(dir)).is_ok()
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

fn drops() -> u64 {
    *DROPS.lock().unwrap_or_else(|e| e.into_inner())
}

/// Keeps the list only if nothing dropped it since `asked` (drops()), checked and written under the lock.
fn keep_if_unchanged(dir: &Path, asked: u64, list: &Value) -> std::io::Result<bool> {
    let n = DROPS.lock().unwrap_or_else(|e| e.into_inner());
    if *n != asked {
        return Ok(false);
    }
    keep(dir, list)?;
    Ok(true)
}

/// The catalog with the tester entries added. A listing the catalog has already as a game to play is
/// the catalog's (it went live); one it only announces (Coming soon) gives way to the tester build, so
/// the tester can install it. One entry per id either way.
pub fn merge(dir: &Path, cat: &mut Value) {
    // The website sends tester entries as it writes the catalog: their hosts are read the same way.
    let mut sent = json!({ "apps": on_disk(dir) });
    crate::catalog::mark_hosts(&mut sent);
    let list = match sent["apps"].take() {
        Value::Array(l) => l,
        _ => Vec::new(),
    };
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
        if !e.get("tester").map(Value::is_object).unwrap_or(false) {
            e["tester"] = json!({});
        }
        match apps.iter().position(|a| a.get("id").and_then(Value::as_str) == Some(id.as_str())) {
            Some(i) if apps[i].get("soon").and_then(Value::as_bool).unwrap_or(false) => apps[i] = e,
            Some(_) => {}
            None => apps.push(e),
        }
    }
}

/// Settings > Tester: `on` asks the website for the tester list now (Refresh Tester Games, or the
/// switch turned on); off removes it. -> {on, count, updated}. The window gets "catalog-fresh" either
/// way, so Discover shows the change.
#[tauri::command]
pub async fn tester_refresh(app: AppHandle, on: bool) -> Result<Value, Error> {
    let st = app.state::<App>();
    if !on {
        if forget(&st.dir) {
            let _ = app.emit("catalog-fresh", ());
        }
        return Ok(json!({ "on": false, "count": 0 }));
    }
    let asked = drops();
    let v = match crate::cloud::get_tester(&app).await {
        Ok(v) => v,
        Err(Error::Msg(why)) => {
            // Not a tester (anymore), or signed out: nothing of the tester list stays. (Already
            // dropped while this waited: nothing more to do.)
            let same = drops() == asked;
            if same && forget(&st.dir) {
                let _ = app.emit("catalog-fresh", ());
            }
            return Err(Error::Msg(why));
        }
        Err(e) => return Err(e),
    };
    // Not the list (a page in its place, say): what's kept stays, as with no connection.
    let Some(apps) = v.get("apps").and_then(Value::as_array).cloned() else {
        return Err(Error::Net("Can't reach recomplauncher.com right now.".into()));
    };
    let list = json!({ "apps": apps, "updated": v.get("updated").cloned().unwrap_or(Value::Null) });
    if !keep_if_unchanged(&st.dir, asked, &list).map_err(|_| Error::Msg("Couldn't keep the tester list on this PC.".into()))? {
        // Turned off or signed out while it was asked for: the answer isn't kept.
        return Ok(json!({ "on": false, "count": 0 }));
    }
    let _ = app.emit("catalog-fresh", ());
    Ok(json!({ "on": true, "count": apps.len(), "updated": list["updated"] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    // forget() counts drops for every test at once: the tests that drop take turns.
    static TURN: Mutex<()> = Mutex::new(());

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
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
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
    fn a_tester_entrys_host_is_read_like_the_catalogs() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let d = dir();
        keep(&d, &json!({"apps":[{"id":"fj","host":"forgejo","repo":"Git.Example.com/owner/game"}]})).unwrap();
        let mut cat = json!({"apps":[]});
        merge(&d, &mut cat);
        assert_eq!(cat["apps"][0]["repo"], "forgejo:git.example.com/owner/game");
        forget(&d);
    }

    #[test]
    fn an_answer_that_arrives_after_a_drop_is_not_kept() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let d = dir();
        let asked = drops();
        forget(&d); // signed out or switched off while the list was being asked for
        assert!(!keep_if_unchanged(&d, asked, &json!({"apps":[{"id":"late"}]})).unwrap());
        assert!(on_disk(&d).is_empty(), "the late answer didn't bring the list back");
        let asked = drops();
        assert!(keep_if_unchanged(&d, asked, &json!({"apps":[{"id":"ok"}]})).unwrap());
        assert_eq!(on_disk(&d).len(), 1, "nothing dropped it: kept");
        assert!(forget(&d), "says there was a list");
        assert!(!forget(&d), "and that there isn't one now");
    }

    #[test]
    fn a_coming_soon_entry_gives_way_to_the_tester_build() {
        let d = dir();
        keep(&d, &json!({"apps":[{"id":"s","name":"Tester build"}]})).unwrap();
        let mut cat = json!({"apps":[{"id":"s","name":"Announced","soon":true}]});
        merge(&d, &mut cat);
        let apps = cat["apps"].as_array().unwrap();
        assert_eq!(apps.len(), 1, "one entry per id");
        assert_eq!(apps[0]["name"], "Tester build");
        assert!(apps[0]["tester"].is_object());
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
