//! Small helpers for starting a game's program: making it runnable, comparing versions, telling a
//! Windows build. The catalog's old-style `"boot"` profiles are gone (one road: a game's setup is
//! the project's recomplauncher.json, or our profile pinned to its release); only the fingerprints
//! below still read them, until reports carry the profile a game was really set up with.

use serde_json::Value;
use std::path::Path;

/// A program or script on Linux or a Mac: allowed to run.
pub fn runnable(p: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(m) = std::fs::metadata(p) {
            let mode = m.permissions().mode();
            if mode & 0o111 != 0o111 {
                let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode | 0o755));
            }
        }
    }
    #[cfg(not(unix))]
    let _ = p;
}

/// A version as numbers to compare: 0.90.0-beta.27 -> [0, 90, 0, 27] (a release with no beta part
/// counts after its betas).
pub(crate) fn ver_key(v: &str) -> Vec<u64> {
    let v = v.trim().trim_start_matches(['v', 'V']);
    let (main, pre) = v.split_once('-').unwrap_or((v, ""));
    let mut k: Vec<u64> = main.split('.').map(|p| p.parse().unwrap_or(0)).collect();
    k.resize(3, 0);
    k.push(if pre.is_empty() { u64::MAX } else { pre.rsplit('.').next().and_then(|n| n.parse().ok()).unwrap_or(0) });
    k
}

/// A catalog entry's old-style boot profile, for the fingerprints only.
fn old_profile(entry: &Value) -> Option<&Value> {
    entry.get("boot").filter(|b| b.is_object())
}

/// A short fingerprint of a game's profile as it's used, so the site can tell which version of a
/// profile a report is about (and the launcher, when it changed).
pub fn hash_of(entry: &Value) -> String {
    use sha2::Digest;
    match old_profile(entry) {
        Some(b) => hex::encode(sha2::Sha256::digest(b.to_string().as_bytes()))[..12].to_string(),
        None => String::new(),
    }
}

/// The fingerprint of only how a game starts (its program and kind): a change there picks
/// the program again on the next Play. A new note or setting doesn't.
pub fn start_hash_of(entry: &Value) -> String {
    use sha2::Digest;
    let Some(b) = old_profile(entry) else { return String::new() };
    let part: serde_json::Map<String, Value> = ["kind", "start", "start_linux", "start_macos", "start_is"]
        .iter()
        .filter_map(|k| b.get(*k).map(|v| (k.to_string(), v.clone())))
        .collect();
    hex::encode(sha2::Sha256::digest(Value::Object(part).to_string().as_bytes()))[..12].to_string()
}

/// The installed build is a Windows one (on Windows, or through Proton).
pub fn windows_build(proton: bool) -> bool {
    cfg!(windows) || proton
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_with_betas_before_their_release() {
        assert!(ver_key("0.90.0-beta.27") > ver_key("0.90.0-beta.26") && ver_key("0.90.0") > ver_key("0.90.0-beta.40"));
        assert!(ver_key("v1.2") == ver_key("1.2.0") && ver_key("0.95.0-beta.1") > ver_key("0.90.0"));
    }

    #[test]
    fn an_update_file_goes_in_its_folder_under_its_name() {
        let d = std::env::temp_dir().join(format!("rl-upd-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("dl")).unwrap();
        let tu = d.join("dl/tu.bin");
        std::fs::write(&tu, b"not it").unwrap();
        let plain = crate::profile::Extra { into: "game/Content".into(), name: "TU_X".into(), label: "x.".into(), ..Default::default() };
        assert!(plain.check(&tu).is_err());
        std::fs::write(d.join("dl/TU_X"), b"x").unwrap();
        assert!(plain.check(&d.join("dl/TU_X")).is_ok());
        assert!(plain.in_place(&d.join("inst")).is_none());
        plain.place(&d.join("inst"), &d.join("dl/TU_X")).unwrap();
        assert!(d.join("inst/game/Content/TU_X").is_file() && plain.in_place(&d.join("inst")).is_some());
        let _ = std::fs::remove_dir_all(&d);
    }
}
