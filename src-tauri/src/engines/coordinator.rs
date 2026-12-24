use crate::library::{Installed, SetupMode};
use std::{fs, io::{Read, Write}, path::Path, sync::{Arc, atomic::AtomicBool}};

#[cfg(target_os = "macos")]
fn same_disk(from: &Path, to: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let disk = |path: Option<&Path>| path.and_then(|p| p.metadata().ok()).map(|m| m.dev());
    disk(Some(from)).is_some_and(|from| Some(from) == disk(to.parent()))
}

/// Copies one file and looks at `stopped` between blocks: a disc image going to another disk takes
/// minutes. On one Mac disk the system clones it at once and takes no extra space, so that stays.
pub fn copy_file(from: &Path, to: &Path, stopped: &dyn Fn() -> bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if same_disk(from, to) { return fs::copy(from, to).map(|_| ()).map_err(|e| e.to_string()); }
    copy_blocks(from, to, stopped)
}

pub fn copy_blocks(from: &Path, to: &Path, stopped: &dyn Fn() -> bool) -> Result<(), String> {
    let mut source = fs::File::open(from).map_err(|e| e.to_string())?;
    let permissions = source.metadata().map_err(|e| e.to_string())?.permissions();
    let mut target = fs::File::create(to).map_err(|e| e.to_string())?;
    let mut block = vec![0; 4 * 1024 * 1024];
    loop {
        if stopped() { return Err("Stopped.".into()); }
        let count = source.read(&mut block).map_err(|e| e.to_string())?;
        if count == 0 { break; }
        target.write_all(&block[..count]).map_err(|e| e.to_string())?;
    }
    drop(target);
    fs::set_permissions(to, permissions).map_err(|e| e.to_string())
}

/// Build from a private copy so generated files cannot mutate a verified package cache.
pub fn copy_tree(from: &Path, to: &Path, stopped: &dyn Fn() -> bool) -> Result<(), String> {
    if stopped() { return Err("Stopped.".into()); }
    fn destination(path: &Path) -> Result<std::path::PathBuf, String> {
        use std::path::{Component, PathBuf};
        let absolute = if path.is_absolute() { path.to_path_buf() } else { std::env::current_dir().map_err(|e| e.to_string())?.join(path) };
        let mut resolved = PathBuf::new();
        for part in absolute.components() {
            match part {
                Component::CurDir => continue,
                Component::ParentDir => { resolved.pop(); }
                Component::Prefix(_) | Component::RootDir => resolved.push(part.as_os_str()),
                Component::Normal(name) => {
                    resolved.push(name);
                    match fs::symlink_metadata(&resolved) {
                        Ok(_) => resolved = resolved.canonicalize().map_err(|e| e.to_string())?,
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {},
                        Err(e) => return Err(e.to_string()),
                    }
                }
            }
        }
        Ok(resolved)
    }
    let base = from.canonicalize().map_err(|e| e.to_string())?;
    // Resolve existing parent links even when the destination does not exist yet.
    if destination(to)?.starts_with(&base) { return Err("A copy destination cannot be inside its source folder or replace the source itself.".into()); }
    fn copy(from: &Path, to: &Path, base: &Path, stopped: &dyn Fn() -> bool) -> Result<(), String> {
        if stopped() { return Err("Stopped.".into()); }
        let m = fs::symlink_metadata(from).map_err(|e| e.to_string())?;
        if m.file_type().is_symlink() {
            let dest = from.canonicalize().map_err(|e| e.to_string())?;
            if !dest.starts_with(base) { return Err("A component links outside its package.".into()); }
            #[cfg(unix)] { std::os::unix::fs::symlink(fs::read_link(from).map_err(|e| e.to_string())?, to).map_err(|e| e.to_string())?; }
            #[cfg(not(unix))] { return Err("This package needs symbolic link support.".into()); }
        } else if m.is_dir() {
            fs::create_dir_all(to).map_err(|e| e.to_string())?;
            for e in fs::read_dir(from).map_err(|e| e.to_string())? { let e = e.map_err(|e| e.to_string())?; copy(&e.path(), &to.join(e.file_name()), base, stopped)?; }
        } else if m.is_file() {
            copy_file(from, to, stopped)?;
        } else { return Err("A component contains an unsupported file type.".into()); }
        Ok(())
    }
    // From `base`, not `from`: a folder picked through a link is copied, not linked.
    copy(&base, to, &base, stopped)
}

pub(super) fn validate_tree(root: &Path) -> Result<(), String> {
    let base = root.canonicalize().map_err(|e| e.to_string())?;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in fs::read_dir(dir).map_err(|e| e.to_string())? {
            let e = e.map_err(|e| e.to_string())?;
            let kind = e.file_type().map_err(|e| e.to_string())?;
            if kind.is_symlink() {
                if !e.path().canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { return Err("The prepared app links outside its installation.".into()); }
            } else if kind.is_dir() { stack.push(e.path()); }
        }
    }
    Ok(())
}


pub fn prepare(http: &reqwest::Client, data: &Path, game: &Installed, cancel: Arc<AtomicBool>, progress: &(dyn Fn(super::Progress) + Send + Sync)) -> Result<Installed, String> {
    let saved = super::pending::read(game)?.ok_or("This game is already prepared.")?;
    super::registry::get(&saved.package.engine)?.prepare(http, data, game, cancel, progress)
}

pub fn activate_output(current: &Installed, ready: &Installed, stopped: &dyn Fn() -> bool) -> Result<Installed, String> {
    let saved = super::pending::read(current)?.ok_or("This installation is already prepared.")?;
    let mut active = super::registry::get(&saved.package.engine)?.activate(current, ready, stopped)?;
    // Closing Easy Setup after success must keep the inputs for the activated build.
    active.mode = SetupMode::Easy;
    Ok(active)
}
