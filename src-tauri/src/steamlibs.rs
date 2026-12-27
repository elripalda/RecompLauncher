use crate::{ldd, proton, sysenv};
use std::ffi::{OsStr, OsString};
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Command;

const LIBS: &str = "LD_LIBRARY_PATH";

fn runtime(roots: &[PathBuf]) -> Option<PathBuf> {
    let mut libraries = roots.to_vec();
    for root in roots {
        let folders = fs::read_to_string(root.join("steamapps/libraryfolders.vdf")).unwrap_or_default();
        for line in folders.lines() {
            let Some(value) = line.trim().strip_prefix("\"path\"") else { continue };
            let path = PathBuf::from(value.trim().trim_matches('"').replace(r"\\", r"\"));
            if path.is_absolute() && !libraries.contains(&path) {
                libraries.push(path);
            }
        }
    }
    for (folder, prefix) in [("SteamLinuxRuntime_4", "steamrt4_platform_4."), ("SteamLinuxRuntime_sniper", "sniper_platform_3.")] {
        let dirs = libraries.iter().map(|root| root.join("steamapps/common").join(folder));
        let platforms = dirs.flat_map(|dir| fs::read_dir(dir).into_iter().flatten().flatten());
        let platform = |e: fs::DirEntry| {
            let version = crate::version_key(e.file_name().to_str()?.strip_prefix(prefix)?);
            let libs = e.path().join("files/lib/x86_64-linux-gnu");
            (e.file_type().ok()?.is_dir() && libs.is_dir()).then_some((version, libs))
        };
        if let Some((_, libs)) = platforms.filter_map(platform).max() {
            return Some(libs);
        }
    }
    None
}

fn library(dir: &Path, name: &str) -> Option<PathBuf> {
    if name.contains('/') {
        return None;
    }
    let exact = dir.join(name);
    if exact.is_file() {
        return Some(exact);
    }
    let prefix = format!("{name}.");
    let numbered = |e: fs::DirEntry| {
        let file = e.file_name();
        let suffix = file.to_str()?.strip_prefix(&prefix)?;
        let version = suffix.split('.').map(str::parse::<u64>).collect::<Result<Vec<_>, _>>().ok()?;
        e.path().is_file().then_some((version, e.path()))
    };
    fs::read_dir(dir).ok()?.flatten().filter_map(numbered).max().map(|(_, path)| path)
}

fn link(dir: &Path, links: &Path, name: &str) -> bool {
    let Some(file) = library(dir, name) else { return false };
    let link = links.join(name);
    let made = fs::create_dir_all(links).and_then(|_| std::os::unix::fs::symlink(&file, &link));
    made.is_ok() || fs::read_link(link).as_ref().ok() == Some(&file)
}

fn supply(
    dir: &Path, base: &Path, libs: Option<OsString>, original: Vec<String>,
    check: impl Fn(&OsStr) -> Option<Vec<String>>,
) -> (Option<OsString>, Vec<String>) {
    if original.is_empty() {
        return (None, original);
    }
    let mut path = libs.unwrap_or_default();
    let mut missing = original.clone();
    let mut supplied = std::collections::HashSet::new();
    loop {
        let links = links_dir(base, dir, &missing);
        for name in &missing {
            if !supplied.insert(name.clone()) || !link(dir, &links, name) {
                return (None, original);
            }
        }
        if !path.is_empty() {
            path.push(":");
        }
        path.push(links);
        let Some(next) = check(&path) else { return (None, original) };
        if next.is_empty() {
            return (Some(path), next);
        }
        missing = next;
    }
}

fn links_dir(base: &Path, dir: &Path, missing: &[String]) -> PathBuf {
    let mut key = DefaultHasher::new();
    (dir, missing).hash(&mut key);
    base.join(format!("{:016x}", key.finish()))
}

fn resolve(exe: &Path, libs: Option<OsString>, cwd: Option<&Path>) -> (Option<OsString>, Vec<String>) {
    let missing = ldd(exe, libs.as_deref(), cwd, false).unwrap_or_default();
    if missing.is_empty() || proton::elf_arch(exe) != Some("x64") || crate::flatpak::sandboxed() {
        return (None, missing);
    }
    let Some(data) = proton::data_dir() else { return (None, missing) };
    let Some(dir) = runtime(&proton::steam_roots()) else { return (None, missing) };
    let links = data.join("steam-libs");
    supply(&dir, &links, libs, missing, |path| ldd(exe, Some(path), cwd, true))
}

pub fn missing(exe: &Path, game_dir: &Path) -> Vec<String> {
    let pc = sysenv::for_games(LIBS);
    let libs = crate::appimage_libs(exe, game_dir, pc.clone()).or(pc);
    resolve(exe, libs, exe.parent()).1
}

pub fn for_start(cmd: &Command, exe: &Path) -> Option<OsString> {
    if proton::elf_arch(exe) != Some("x64") {
        return None;
    }
    let change = cmd.get_envs().find(|(k, _)| *k == LIBS);
    let libs = change.map_or_else(|| sysenv::for_games(LIBS), |(_, v)| v.map(OsStr::to_owned));
    resolve(exe, libs, cmd.get_current_dir()).0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rl-steamlibs-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn runtime_in_another_steam_library() {
        let root = folder("secondary");
        let other = root.join("Other Library");
        let libs = other.join("steamapps/common/SteamLinuxRuntime_sniper/sniper_platform_3.0.1/files/lib/x86_64-linux-gnu");
        fs::create_dir_all(&libs).unwrap();
        fs::create_dir_all(root.join("steamapps")).unwrap();
        let folders = format!("\"libraryfolders\"\n{{\n\"1\"\n{{\n\t\"path\"\t\t\"{}\"\n}}\n}}", other.display());
        fs::write(root.join("steamapps/libraryfolders.vdf"), folders).unwrap();
        assert_eq!(runtime(std::slice::from_ref(&root)), Some(libs));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_matching_link_another_start_made_is_usable() {
        let dir = folder("race");
        let links = dir.join("links");
        fs::create_dir_all(&links).unwrap();
        fs::write(dir.join("liba.so"), []).unwrap();
        std::os::unix::fs::symlink(dir.join("liba.so"), links.join("liba.so")).unwrap();
        assert!(link(&dir, &links, "liba.so"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_dependency_now_on_the_pc_is_left_out_on_the_next_start() {
        let dir = folder("pc");
        let links = dir.join("links");
        fs::write(dir.join("liba.so"), []).unwrap();
        fs::write(dir.join("libb.so"), []).unwrap();
        let run = |on_pc: bool| supply(&dir, &links, None, vec!["liba.so".into()], |path| {
            let found = |name| std::env::split_paths(path).any(|p| p.join(name).is_file());
            assert!(found("liba.so"));
            Some(if on_pc || found("libb.so") { vec![] } else { vec!["libb.so".into()] })
        }).0.unwrap();
        let first = run(false);
        let second = run(true);
        assert!(!std::env::split_paths(&second).any(|p| p.join("libb.so").exists()));
        assert!(std::env::split_paths(&first).any(|p| p.join("libb.so").exists()));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_dependency_reports_what_the_game_needs_on_its_own() {
        let dir = folder("failure");
        fs::write(dir.join("liba.so"), []).unwrap();
        let missing = vec!["liba.so".to_owned()];
        let result = supply(&dir, &dir.join("links"), None, missing.clone(), |_| Some(vec!["libb.so".into()]));
        assert_eq!(result, (None, missing));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn newest_platform_of_four_then_sniper() {
        let root = folder("runtime");
        let platform = |name: &str| {
            let dir = root.join("steamapps/common").join(name).join("files/lib/x86_64-linux-gnu");
            fs::create_dir_all(&dir).unwrap();
            dir
        };
        let roots = std::slice::from_ref(&root);
        let sniper = platform("SteamLinuxRuntime_sniper/sniper_platform_3.0.99");
        assert_eq!(runtime(roots), Some(sniper));
        platform("SteamLinuxRuntime_4/steamrt4_platform_4.0.9");
        let latest = platform("SteamLinuxRuntime_4/steamrt4_platform_4.0.10");
        assert_eq!(runtime(roots), Some(latest));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_borrowed_library_needs_another_and_a_check_leaves_both_links_alone() {
        use std::os::unix::fs::MetadataExt;
        let dir = folder("chain");
        let links = dir.join("links");
        fs::write(dir.join("libopenal.so.1.9"), []).unwrap();
        let newest = dir.join("libopenal.so.1.24.2");
        fs::write(&newest, []).unwrap();
        fs::write(dir.join("libopenal.so.10"), []).unwrap();
        fs::write(dir.join("libsound.so.2"), []).unwrap();
        let first = links_dir(&links, &dir, &["libopenal.so.1".into()]);
        let second = links_dir(&links, &dir, &["libsound.so.2".into()]);
        let check = |path: &OsStr| {
            let paths = std::env::split_paths(path).collect::<Vec<_>>();
            assert_eq!(paths[..3], [Path::new("/game"), Path::new("/pc"), &first]);
            assert_eq!(fs::read_link(first.join("libopenal.so.1")).unwrap(), newest);
            if paths.len() == 3 {
                return Some(vec!["libsound.so.2".into()]);
            }
            assert_eq!(paths[3], second);
            assert!(second.join("libsound.so.2").is_file());
            Some(vec![])
        };
        let run = || supply(&dir, &links, Some("/game:/pc".into()), vec!["libopenal.so.1".into()], check);
        assert!(run().0.is_some());
        let inode = || fs::symlink_metadata(first.join("libopenal.so.1")).unwrap().ino();
        let before = inode();
        assert!(run().1.is_empty());
        assert_eq!(inode(), before);
        assert_eq!(fs::read_dir(&links).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_unavailable_library_keeps_its_name_and_the_original_path() {
        let dir = folder("absent");
        let links = dir.join("links");
        let missing = vec!["libabsent.so.1".to_string()];
        assert_eq!(supply(&dir, &links, None, missing.clone(), |_| panic!()), (None, missing));
        assert!(!links.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_library_the_pc_now_has_stays_out_of_the_new_folder() {
        let dir = Path::new("/steam");
        let names = ["liba.so".into(), "libb.so".into()];
        assert_ne!(links_dir(dir, dir, &names), links_dir(dir, dir, &names[1..]));
    }

    #[test]
    fn a_version_error_rules_out_the_borrowed_library() {
        let text = "game: /lib/libc.so.6: version `GLIBC_2.99' not found (required by liba.so)\nlibb.so => not found";
        assert_eq!(crate::ldd_missing(text, false), Some(vec!["libb.so".into()]));
        assert_eq!(crate::ldd_missing(text, true), None);
    }

    #[test]
    fn nothing_missing_creates_no_folder() {
        let dir = folder("complete");
        let links = dir.join("links");
        assert_eq!(supply(&dir, &links, None, vec![], |_| panic!()), (None, vec![]));
        assert!(!links.exists());
        let script = dir.join("script");
        fs::write(&script, "#!/bin/sh").unwrap();
        assert!(for_start(&Command::new(&script), &script).is_none());
        assert!(missing(&script, &dir).is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
