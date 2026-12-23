//! RecompLauncher on the player's iPhone, from this computer (Settings > iPhone and iPad). The work
//! is a program of its own, tools/iphone-install, fetched from this version's release the first time
//! the page is opened: a launcher that never meets an iPhone carries none of it. This starts it,
//! hands it the page's orders and gives the page what it says. The player's own copies of games go to the
//! iPhone the same way.

use crate::install::{self, Progress};
use crate::Error;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;

const REPO: &str = "elripalda/RecompLauncher";
const APP: &str = "RecompLauncher.ipa";
/// What the page hears.
const EVENT: &str = "iphone";

/// The program while it runs. It ends by itself once the launcher is gone and its orders with it.
static RUNNING: Mutex<Option<(Child, ChildStdin)>> = Mutex::const_new(None);

/// The program's file in a release, for this computer.
fn program() -> String {
    let end = if cfg!(windows) { ".exe" } else { "" };
    format!("iphone-install-{}-{}{end}", std::env::consts::OS, std::env::consts::ARCH)
}

/// An order from the page. The two that sign the app also need the app itself.
pub async fn order(app: &AppHandle, http: &reqwest::Client, dir: &Path, version: &str, mut order: Value) -> Result<(), Error> {
    let folder = dir.join("iphone").join(version);
    if matches!(order["do"].as_str(), Some("install" | "renew")) {
        let ipa = fetched(app, http, dir, &folder, version, APP).await?;
        order["ipa"] = json!(ipa);
    }
    let mut running = RUNNING.lock().await;
    let alive = running.as_mut().is_some_and(|(child, _)| matches!(child.try_wait(), Ok(None)));
    if !alive {
        let exe = fetched(app, http, dir, &folder, version, &program()).await?;
        *running = Some(start(app, &exe)?);
    }
    let Some((_, orders)) = running.as_mut() else { return Ok(()) };
    orders.write_all(format!("{order}\n").as_bytes()).await?;
    Ok(orders.flush().await?)
}

/// One of the two files, from the release this launcher came from. Kept, so it's fetched once.
async fn fetched(app: &AppHandle, http: &reqwest::Client, dir: &Path, folder: &Path, version: &str, name: &str) -> Result<PathBuf, Error> {
    let file = folder.join(name);
    // A test build has no release to fetch from, so it carries both files. They're written anew each
    // time: the next test build of the same version has others, and macOS asks about every program
    // that still has a download's mark, which a plain copy of the file would keep.
    if let Some(inside) = carried(app, name) {
        std::fs::create_dir_all(folder)?;
        std::fs::write(&file, std::fs::read(inside)?)?;
        return Ok(file);
    }
    if file.is_file() {
        return Ok(file);
    }
    let releases = crate::catalog::releases(http, dir, REPO, false).await?;
    let releases: Vec<crate::catalog::Release> = serde_json::from_value(releases.data)?;
    let ours = releases.iter().find(|r| crate::same_tag(&r.tag_name, version));
    let asset = ours.and_then(|r| r.assets.iter().find(|a| a.name == name));
    let asset = asset.filter(|a| a.digest.is_some()).ok_or_else(|| Error::Msg("This version of the launcher can't set up an iPhone yet.".into()))?;
    let told = |p: Progress| {
        let pct = (p.done * 100).checked_div(p.total).unwrap_or(0);
        let _ = app.emit(EVENT, json!({ "step": "get", "pct": pct }));
    };
    Ok(install::download(http, asset, folder, "iphone", Arc::new(AtomicBool::new(false)), &told).await?.file)
}

fn carried(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let file = app.path().resource_dir().ok()?.join("iphone").join(name);
    file.is_file().then_some(file)
}

fn start(app: &AppHandle, exe: &Path) -> Result<(Child, ChildStdin), Error> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(exe, std::fs::Permissions::from_mode(0o755))?;
    }
    let mut cmd = Command::new(exe);
    cmd.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).kill_on_drop(true);
    crate::sysenv::clean_tokio(&mut cmd);
    // No console window of its own.
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    let mut child = cmd.spawn()?;
    let (Some(orders), Some(says)) = (child.stdin.take(), child.stdout.take()) else { return Err(Error::Msg("The iPhone installer didn't start.".into())) };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut lines = BufReader::new(says).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(mut said) = serde_json::from_str::<Value>(&line) else { continue };
            if let Some(detail) = said["detail"].as_str().map(without_emails) {
                crate::trail::note(format!("iPhone: {}: {detail}", said["error"].as_str().unwrap_or("")));
                said["detail"] = json!(detail);
            }
            if let Some(line) = said["log"].as_str() {
                crate::trail::note(format!("iPhone: {}", without_emails(line)));
                continue;
            }
            let _ = app.emit(EVENT, said);
        }
        // It ended: a page waiting on it isn't left waiting.
        let _ = app.emit(EVENT, json!({ "ended": true }));
    });
    Ok((child, orders))
}

/// What went wrong, for the log, which players send along with a report: no Apple Account in it.
fn without_emails(text: &str) -> String {
    text.split_whitespace().map(|w| if w.contains('@') { "…" } else { w }).collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_log_line_never_has_the_players_apple_account() {
        assert_eq!(without_emails("Failed to log in to someone@example.com\n Auth error -20101"), "Failed to log in to … Auth error -20101");
    }

    #[test]
    fn the_program_is_named_for_this_computer() {
        let name = program();
        assert!(name.contains(std::env::consts::OS) && name.contains(std::env::consts::ARCH));
        assert_eq!(name.ends_with(".exe"), cfg!(windows));
    }
}
