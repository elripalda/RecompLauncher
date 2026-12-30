//! Looking after installed games: moving them between drives, backing up their saves before an
//! update and putting them back, and checking the PC has what recomps need.

use crate::Error;
use serde::Serialize;
use std::fs;
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

/// Free space on the drive a path is on (the nearest folder that exists, if the path doesn't yet).
pub fn free_space(p: &Path) -> Option<u64> {
    let mut q = p.to_path_buf();
    while !q.exists() {
        q = q.parent()?.to_path_buf();
    }
    fs2::available_space(&q).ok()
}

/// The drive a path is on, the way a player knows it: its letter on Windows ("D:"), its mount point
/// elsewhere ("/run/media/deck/SD"). Empty when the path has no part that exists.
pub fn drive_of(p: &Path) -> String {
    #[cfg(windows)]
    {
        use std::path::Component;
        match p.components().next() {
            Some(Component::Prefix(pre)) => pre.as_os_str().to_string_lossy().to_string(),
            _ => String::new(),
        }
    }
    #[cfg(not(windows))]
    {
        mount_point(p).map(|m| m.display().to_string()).unwrap_or_default()
    }
}

/// The folder a path's file system is mounted at: going up from the nearest folder that exists
/// until the next one up is on another device.
#[cfg(not(windows))]
pub(crate) fn mount_point(p: &Path) -> Option<PathBuf> {
    use std::os::unix::fs::MetadataExt as _;
    let mut here = p.to_path_buf();
    while !here.exists() {
        here = here.parent()?.to_path_buf();
    }
    // A library folder can be a link to another drive (an SD card): go up from where it points.
    here = fs::canonicalize(&here).ok()?;
    let dev = fs::metadata(&here).ok()?.dev();
    while let Some(up) = here.parent() {
        let same = fs::metadata(up).is_ok_and(|m| m.dev() == dev);
        if !same {
            break;
        }
        here = up.to_path_buf();
    }
    Some(here)
}

/// The drives these folders are on and the room on each, every drive once. A folder that isn't there
/// (its drive is unplugged) is left out.
pub fn drives_of<'a>(folders: impl Iterator<Item = &'a Path>) -> Vec<(String, u64)> {
    let mut drives: Vec<(String, u64)> = vec![];
    for p in folders.filter(|p| p.is_dir()) {
        let drive = drive_of(p);
        if drives.iter().any(|(d, _)| *d == drive) {
            continue;
        }
        if let Some(free) = free_space(p) {
            drives.push((drive, free));
        }
    }
    drives
}

/// Size of everything under a folder.
pub fn dir_size(p: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![p.to_path_buf()];
    while let Some(d) = stack.pop() {
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            match e.metadata() {
                Ok(m) if m.is_dir() => stack.push(e.path()),
                Ok(m) => total += m.len(),
                Err(_) => {}
            }
        }
    }
    total
}

/// Size of a file, a folder, or a link: a link's own, never what it points at.
pub fn size_of(p: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(p) else { return 0 };
    if meta.is_dir() {
        return dir_size(p);
    }
    meta.len()
}

/// How much room a game takes, as the player sees it: its folder without the old files an update
/// set aside and couldn't remove yet (they go at the next start). Moving or removing the game
/// still takes the whole folder (`dir_size`).
pub fn game_size(p: &Path) -> u64 {
    dir_size(p).saturating_sub(dir_size(&p.join(crate::swap::FOLDER)))
}

/// Said when a folder would move inside itself (the file browser's paste says the same).
pub const INTO_ITSELF: &str = "A folder can't go inside itself.";

/// Move a game's folder to `to`. A rename when it's the same drive; otherwise a copy, reporting
/// bytes as it goes, then the old folder is deleted once everything has been copied.
pub fn move_dir(from: &Path, to: &Path, report: &dyn Fn(u64, u64)) -> Result<(), Error> {
    // Into a folder inside itself (a library picked inside the game's folder): a rename can't, and
    // the copy would walk into what it's writing and copy itself again and again, until the path is
    // too long or the drive is full.
    if goes_inside(to, from) {
        return Err(Error::Msg(INTO_ITSELF.into()));
    }
    if to.exists() && fs::read_dir(to).map(|mut r| r.next().is_some()).unwrap_or(false) {
        return Err(Error::Msg(format!("{} already has files in it.", to.display())));
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    let total = dir_size(from);
    if let Some(free) = free_space(to) {
        if free < total + 64 * 1024 * 1024 {
            return Err(Error::Msg("There isn't enough space on that drive.".into()));
        }
    }
    let mut done = 0u64;
    let r = copy_tree(from, to, &mut done, total, report);
    if let Err(e) = r {
        // Half a copy is no use to anyone: take it away and leave the game where it was.
        let _ = fs::remove_dir_all(to);
        return Err(e.into());
    }
    // The copy is whole, so the game lives there now. Anything left behind (a file Windows keeps
    // open) is only clutter, not a reason to say the move failed.
    let _ = fs::remove_dir_all(from);
    Ok(())
}

/// `to` is inside `from`, as written or through links (on Bazzite /home is a link to /var/home).
pub(crate) fn goes_inside(to: &Path, from: &Path) -> bool {
    crate::library::inside(to, from) || crate::library::inside(&real_path(to), &real_path(from))
}

/// The path read through the links of the part of it that's there, the rest as written.
fn real_path(p: &Path) -> PathBuf {
    let mut there = p;
    let mut rest = vec![];
    while !there.exists() {
        let (Some(up), Some(name)) = (there.parent(), there.file_name()) else { return p.to_path_buf() };
        rest.push(name);
        there = up;
    }
    let mut real = fs::canonicalize(there).unwrap_or_else(|_| there.to_path_buf());
    real.extend(rest.iter().rev());
    real
}

fn copy_tree(from: &Path, to: &Path, done: &mut u64, total: u64, report: &dyn Fn(u64, u64)) -> io::Result<()> {
    let real_from = fs::canonicalize(from).unwrap_or_else(|_| from.to_path_buf());
    let roots = Roots { from: from.to_path_buf(), real_from, to: to.to_path_buf() };
    copy_folder(from, to, &roots, done, total, report)
}

/// The game's folder and where it goes, so a link that points into the folder by full path can be
/// pointed at the new place. Its real path counts too: on Bazzite /home is a link to /var/home.
#[cfg_attr(not(unix), allow(dead_code))]
struct Roots {
    from: PathBuf,
    real_from: PathBuf,
    to: PathBuf,
}

fn copy_folder(from: &Path, to: &Path, roots: &Roots, done: &mut u64, total: u64, report: &dyn Fn(u64, u64)) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for e in fs::read_dir(from)? {
        let e = e?;
        let (src, dst) = (e.path(), to.join(e.file_name()));
        let kind = e.file_type()?;
        #[cfg(unix)]
        if kind.is_symlink() && copy_link(&src, &dst, roots)? {
            continue;
        }
        if kind.is_dir() {
            copy_folder(&src, &dst, roots, done, total, report)?;
            continue;
        }
        copy_file(&src, &dst, done, total, report)?;
    }
    Ok(())
}

/// A link copied as a link, the way a move on the same drive keeps it: a Mac app's frameworks are
/// links its signature checks, and a Linux game's libraries often are too. Copied as files, a link
/// to a folder stopped the move. false when the drive can't hold links (FAT32, exFAT): a link to a
/// file of the game's is then copied as that file, as before. One out of the game's folder is never
/// followed (a Nix AppImage's /nix/store links): the move stops instead.
#[cfg(unix)]
fn copy_link(src: &Path, dst: &Path, roots: &Roots) -> io::Result<bool> {
    let target = moved_target(src, fs::read_link(src)?, roots);
    let made = std::os::unix::fs::symlink(&target, dst);
    let Err(e) = made else { return Ok(true) };
    let in_the_game = fs::canonicalize(src).is_ok_and(|real| real.starts_with(&roots.real_from));
    if in_the_game && src.is_file() {
        return Ok(false);
    }
    Err(e)
}

/// Where the link at `src` points once the game moves, so it reaches what it reached before. One
/// into the game follows it to the new place (relative ones already do); one out of it keeps
/// pointing at the same place by full path, since `..` from the new place leads somewhere else.
#[cfg(unix)]
fn moved_target(src: &Path, target: PathBuf, roots: &Roots) -> PathBuf {
    if target.is_absolute() {
        let inside = target.strip_prefix(&roots.from).or_else(|_| target.strip_prefix(&roots.real_from));
        return match inside {
            Ok(rest) => roots.to.join(rest),
            Err(_) => target,
        };
    }
    // Followed from the game's real folder, where no part of the path is a link that would change
    // what `..` means.
    let Some(folder) = src.parent().and_then(|p| p.strip_prefix(&roots.from).ok()) else { return target };
    let reached = without_dots(&roots.real_from.join(folder).join(&target));
    if reached.starts_with(&roots.real_from) {
        return target;
    }
    reached
}

/// The path with its `.` and `..` worked out, without asking the drive (the link may point nowhere).
#[cfg(unix)]
fn without_dots(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

fn copy_file(src: &Path, dst: &Path, done: &mut u64, total: u64, report: &dyn Fn(u64, u64)) -> io::Result<()> {
    let mut i = fs::File::open(src)?;
    let mut o = fs::File::create(dst)?;
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = io::Read::read(&mut i, &mut buf)?;
        if n == 0 {
            break;
        }
        o.write_all(&buf[..n])?;
        *done += n as u64;
        report(*done, total);
    }
    // A drive that can't keep them (FAT32, exFAT) is no reason to stop the move.
    if let Ok(m) = fs::metadata(src) {
        let _ = fs::set_permissions(dst, m.permissions());
    }
    Ok(())
}

/// The player asked to skip the backup that's being made (the update goes on without it).
pub static SKIP_BACKUP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(Debug, Clone, Serialize)]
pub struct Backup {
    pub file: PathBuf,
    pub name: String,
    pub when: u64,
    pub size: u64,
    pub files: usize,
}

/// How long a `.part` stays untouched before it counts as broken off. One being written changes all
/// the time, on this PC or on another that shares the library; a day also covers a drive whose clock
/// is hours off.
const BROKEN_OFF: std::time::Duration = std::time::Duration::from_secs(24 * 60 * 60);

/// A copy of saves while it's being written: under a `.part` name, so it's never listed or restored
/// before it's whole. It goes when the writing ends, whichever way, unless it got its real name.
pub(crate) struct Unfinished(pub(crate) PathBuf);

impl Drop for Unfinished {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Takes away the `.part` files a copy left in `dir` when the launcher was closed or the PC went off
/// partway. Nothing shows them, and each can be as big as all the saves.
pub(crate) fn clear_broken_off(dir: &Path) {
    for f in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = f.file_name();
        let ours = name.to_str().and_then(|n| n.strip_suffix(".part")).is_some_and(|n| n.parse::<u64>().is_ok());
        let untouched = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok());
        if ours && untouched.is_some_and(|t| t > BROKEN_OFF) {
            let _ = fs::remove_file(f.path());
        }
    }
}

/// The copy's zip, whole and on the disk before it gets its real name. Some network drives can't say
/// a file is on the disk: no reason to go without the copy.
pub(crate) fn finish_copy(z: zip::ZipWriter<fs::File>) -> Result<(), Error> {
    let file = z.finish().map_err(|e| Error::Msg(e.to_string()))?;
    let _ = file.sync_all();
    Ok(())
}

/// Zip `files` (paths inside the game's folder `dir`: its saves there, see `saves::files_inside`)
/// into `<backups>/<when>.zip`, keeping the newest `keep` that differ. None when there are none.
pub fn backup(dir: &Path, files: &[PathBuf], backups: &Path, keep: usize) -> Result<Option<Backup>, Error> {
    SKIP_BACKUP.store(false, std::sync::atomic::Ordering::Relaxed);
    backup_unless(&SKIP_BACKUP, dir, files, backups, keep)
}

/// `backup`, given up without keeping anything once `skip` is set.
fn backup_unless(skip: &std::sync::atomic::AtomicBool, dir: &Path, files: &[PathBuf], backups: &Path, keep: usize) -> Result<Option<Backup>, Error> {
    if files.is_empty() {
        return Ok(None);
    }
    fs::create_dir_all(backups)?;
    let when = crate::library::now();
    let file = backups.join(format!("{when}.zip"));
    clear_broken_off(backups);
    let part = Unfinished(backups.join(format!("{when}.part")));
    {
        let mut z = zip::ZipWriter::new(fs::File::create(&part.0)?);
        let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for rel in files {
            if skip.load(std::sync::atomic::Ordering::Relaxed) {
                return Ok(None);
            }
            let name = rel.to_string_lossy().replace('\\', "/");
            z.start_file(name, o).map_err(|e| Error::Msg(e.to_string()))?;
            let mut f = fs::File::open(dir.join(rel))?;
            io::copy(&mut f, &mut z)?;
        }
        finish_copy(z)?;
    }
    fs::rename(&part.0, &file)?;
    // Before the count is cut: a copy that differs never goes while the same saves are kept twice.
    drop_same_as(&file, when, backups);
    let mut all = list_backups(backups);
    while all.len() > keep {
        if let Some(old) = all.pop() {
            let _ = fs::remove_file(old.file);
        }
    }
    let size = fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
    Ok(Some(Backup { name: format!("{when}.zip"), file, when, size, files: files.len() }))
}

/// What a backup holds: each file's name, size and checksum, in order. None when it can't be read.
fn held(zip_file: &Path) -> Option<Vec<(String, u64, u32)>> {
    let mut z = zip::ZipArchive::new(fs::File::open(zip_file).ok()?).ok()?;
    let mut out = vec![];
    for i in 0..z.len() {
        let e = z.by_index_raw(i).ok()?;
        out.push((e.name().to_string(), e.size(), e.crc32()));
    }
    out.sort();
    Some(out)
}

/// Takes away the older backups that hold exactly what `newest` does. Saves often don't change
/// between two updates, and the same ones kept five times take the space, and push out the backups
/// that differ. Only ones from before `when`: of two backups made at once, each could take the other away.
fn drop_same_as(newest: &Path, when: u64, backups: &Path) {
    let Some(now) = held(newest) else { return };
    for old in list_backups(backups).into_iter().filter(|b| b.when < when) {
        if held(&old.file).is_some_and(|files| files == now) {
            let _ = fs::remove_file(old.file);
        }
    }
}

/// A game's backups, newest first.
pub fn list_backups(backups: &Path) -> Vec<Backup> {
    let mut out: Vec<Backup> = fs::read_dir(backups)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            let name = p.file_name()?.to_str()?.to_string();
            let when: u64 = name.strip_suffix(".zip")?.parse().ok()?;
            let size = e.metadata().ok()?.len();
            let files = zip::ZipArchive::new(fs::File::open(&p).ok()?).map(|z| z.len()).unwrap_or(0);
            Some(Backup { file: p, name, when, size, files })
        })
        .collect();
    out.sort_by(|a, b| b.when.cmp(&a.when));
    out
}

/// A save in the game's folder that putting this backup back would lose: it differs from the
/// backup's, and `is_kept` finds no copy of it.
pub fn lost_by_restore(zip_file: &Path, dir: &Path, is_kept: impl Fn(&Path) -> bool) -> Result<Option<PathBuf>, Error> {
    let mut z = zip::ZipArchive::new(fs::File::open(zip_file)?).map_err(|e| Error::Msg(e.to_string()))?;
    for i in 0..z.len() {
        let mut e = z.by_index(i).map_err(|e| Error::Msg(e.to_string()))?;
        let Some(file) = e.enclosed_name().map(|rel| dir.join(rel)) else { continue };
        if !file.is_file() || is_kept(&file) {
            continue;
        }
        let same_size = fs::metadata(&file)?.len() == e.size();
        if !same_size || !same_contents(&mut e, &mut fs::File::open(&file)?)? {
            return Ok(Some(file));
        }
    }
    Ok(None)
}

/// Read a piece at a time: a file a game keeps can be far bigger than a save.
fn same_contents(a: &mut impl io::Read, b: &mut impl io::Read) -> io::Result<bool> {
    let (mut from_a, mut from_b) = (vec![0u8; 64 * 1024], vec![0u8; 64 * 1024]);
    loop {
        let n = a.read(&mut from_a)?;
        if n == 0 {
            return Ok(b.read(&mut from_b)? == 0);
        }
        if b.read_exact(&mut from_b[..n]).is_err() || from_a[..n] != from_b[..n] {
            return Ok(false);
        }
    }
}

/// Put a backup's files back into the game's folder, over what's there.
pub fn restore(zip_file: &Path, dir: &Path) -> Result<usize, Error> {
    let mut z = zip::ZipArchive::new(fs::File::open(zip_file)?).map_err(|e| Error::Msg(e.to_string()))?;
    let mut n = 0;
    for i in 0..z.len() {
        let mut e = z.by_index(i).map_err(|e| Error::Msg(e.to_string()))?;
        let Some(rel) = e.enclosed_name() else { continue };
        if e.is_dir() {
            continue;
        }
        let dest = dir.join(rel);
        if let Some(d) = dest.parent() {
            fs::create_dir_all(d)?;
        }
        io::copy(&mut e, &mut fs::File::create(&dest)?)?;
        n += 1;
    }
    Ok(n)
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct PcCheck {
    /// Microsoft Visual C++ runtime (2015 to 2022, x64): almost every Windows recomp needs it.
    pub vcredist: Option<bool>,
    /// Its version, when it's older than games built with today's Visual Studio need (14.44).
    pub vcredist_old: Option<String>,
    pub vulkan: Option<bool>,
    /// vkBasalt, for looks on Linux.
    pub vkbasalt: Option<bool>,
    /// On Linux, what plays Windows recomps (a Proton's name, umu-run or Wine); empty when nothing does.
    pub proton: Option<String>,
    pub avx: bool,
    pub avx2: bool,
    pub cores: usize,
    /// Visual Studio's C++ build tools (with CMake), for recomps that build themselves on the PC.
    pub build_tools: Option<bool>,
    /// Clang (Visual Studio's "C++ Clang tools", or LLVM), for the ones whose setup builds with it.
    pub clang: Option<bool>,
    /// Python 3's version ("3.12.4"); empty when there's none. For setups that run Python.
    pub python: Option<String>,
    /// Windows' ("10.0.22631") or macOS's ("14.5") version, for what a game says it needs
    /// (sysneeds.rs). None on Linux.
    pub os_version: Option<String>,
    /// glibc's version ("2.39") on Linux, for a game's Linux build.
    pub glibc: Option<String>,
}

pub fn pc_check() -> PcCheck {
    let mut c = PcCheck { cores: std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1), ..Default::default() };
    c.os_version = crate::sysneeds::os_version();
    c.glibc = crate::sysneeds::glibc_version();
    #[cfg(target_arch = "x86_64")]
    {
        c.avx = std::arch::is_x86_feature_detected!("avx");
        c.avx2 = std::arch::is_x86_feature_detected!("avx2");
    }
    #[cfg(windows)]
    {
        c.vcredist = Some(crate::win::has_vcredist());
        c.vcredist_old = crate::win::vcredist_version().filter(|&(a, b, _)| a == 14 && b < 44).map(|(a, b, d)| format!("{a}.{b}.{d}"));
        c.build_tools = Some(crate::win::has_build_tools());
        c.clang = Some(crate::win::has_clang());
        c.python = Some(crate::win::python_version().unwrap_or_default());
    }
    c.vulkan = has_vulkan();
    #[cfg(target_os = "linux")]
    {
        c.vkbasalt = Some(crate::looks::vkbasalt_installed());
        c.proton = Some(crate::proton::runner().map(|r| r.name()).unwrap_or_default());
    }
    c
}

/// Whether a Vulkan driver is there (its loader library), on Windows and Linux; None elsewhere.
/// Its version isn't known.
pub fn has_vulkan() -> Option<bool> {
    #[cfg(windows)]
    {
        let sys = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        return Some(Path::new(&sys).join("System32").join("vulkan-1.dll").is_file());
    }
    #[cfg(target_os = "linux")]
    {
        let libs = ["/usr/lib/x86_64-linux-gnu/libvulkan.so.1", "/usr/lib/libvulkan.so.1", "/usr/lib64/libvulkan.so.1"];
        return Some(libs.iter().any(|p| Path::new(p).exists()));
    }
    #[allow(unreachable_code)]
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(n: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-manage-{n}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[cfg(windows)]
    #[test]
    fn a_drive_on_windows_is_its_letter() {
        assert_eq!(drive_of(Path::new(r"D:\Games\Not There Yet")), "D:");
    }

    #[cfg(not(windows))]
    #[test]
    fn a_drive_elsewhere_is_its_mount_point() {
        // A folder not made yet is on the drive of the nearest one that is.
        let d = tmp("drive").join("not there yet");
        let mount = drive_of(&d);
        assert!(!mount.is_empty());
        assert!(d.starts_with(&mount), "{mount}");
        assert_eq!(drive_of(Path::new("/")), "/");
    }

    // /dev/shm is a drive of its own on every Linux PC.
    #[cfg(target_os = "linux")]
    #[test]
    fn games_on_two_drives_name_each_drive_once() {
        let here = tmp("two-drives");
        let (one, two) = (here.join("one"), here.join("two"));
        fs::create_dir_all(&one).unwrap();
        fs::create_dir_all(&two).unwrap();
        let gone = here.join("gone");
        let folders = [one.as_path(), Path::new("/dev/shm"), &two, &gone];
        let drives: Vec<String> = drives_of(folders.into_iter()).into_iter().map(|(d, _)| d).collect();
        assert_eq!(drives, vec![drive_of(&here), "/dev/shm".to_string()]);
    }

    #[test]
    fn a_games_size_leaves_out_what_an_update_set_aside() {
        let game = tmp("size").join("game");
        fs::create_dir_all(game.join(crate::swap::FOLDER).join("old")).unwrap();
        fs::write(game.join("Game.exe"), [0u8; 100]).unwrap();
        fs::write(game.join(crate::swap::FOLDER).join("old/Game.exe"), [0u8; 40]).unwrap();
        assert_eq!(game_size(&game), 100);
        assert_eq!(dir_size(&game), 140, "moving the game still counts all of it");
    }

    /// A link out of the game's folder (a Nix AppImage's /nix/store ones) counts as the link, never
    /// as what it points at.
    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_game_counts_as_itself() {
        let d = tmp("size-link");
        let (game, store) = (d.join("game"), d.join("store"));
        fs::create_dir_all(&game).unwrap();
        fs::create_dir_all(&store).unwrap();
        fs::write(store.join("big.bin"), [0u8; 5000]).unwrap();
        std::os::unix::fs::symlink(&store, game.join("lib")).unwrap();
        std::os::unix::fs::symlink(store.join("big.bin"), game.join("entrypoint")).unwrap();
        let own = fs::symlink_metadata(game.join("lib")).unwrap().len() + fs::symlink_metadata(game.join("entrypoint")).unwrap().len();
        assert_eq!(dir_size(&game), own);
        assert_eq!(size_of(&game.join("entrypoint")), fs::symlink_metadata(game.join("entrypoint")).unwrap().len());
        assert_eq!(size_of(&game.join("lib")), fs::symlink_metadata(game.join("lib")).unwrap().len());
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(unix)]
    #[test]
    fn moving_a_game_keeps_its_links_out_of_it_and_leaves_what_they_point_at() {
        let d = tmp("move-outside-link");
        let (game, store) = (d.join("game"), d.join("store"));
        fs::create_dir_all(&game).unwrap();
        fs::create_dir_all(&store).unwrap();
        fs::write(store.join("game.bin"), "the store's").unwrap();
        std::os::unix::fs::symlink(store.join("game.bin"), game.join("entrypoint")).unwrap();
        std::os::unix::fs::symlink("/nix/store/0000-rl-test/bin/game", game.join("dangling")).unwrap();
        let mut done = 0;
        copy_tree(&game, &d.join("moved"), &mut done, 0, &|_, _| {}).unwrap();
        fs::remove_dir_all(&game).unwrap();
        assert_eq!(fs::read_link(d.join("moved/entrypoint")).unwrap(), store.join("game.bin"));
        assert_eq!(fs::read_link(d.join("moved/dangling")).unwrap(), Path::new("/nix/store/0000-rl-test/bin/game"));
        assert_eq!(fs::read_to_string(store.join("game.bin")).unwrap(), "the store's");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_backup_holds_the_files_it_is_given_and_puts_them_back() {
        let d = tmp("bk");
        let game = d.join("game");
        fs::create_dir_all(game.join("saves")).unwrap();
        fs::write(game.join("Game.exe"), b"exe").unwrap();
        fs::write(game.join("saves/slot1.sav"), b"save").unwrap();
        fs::write(game.join("settings.json"), b"{}").unwrap();
        let b = backup(&game, &[PathBuf::from("saves/slot1.sav")], &d.join("backups"), 2).unwrap().unwrap();
        assert_eq!(b.files, 1);
        fs::write(game.join("saves/slot1.sav"), b"broken").unwrap();
        assert_eq!(restore(&b.file, &game).unwrap(), 1);
        assert_eq!(fs::read(game.join("saves/slot1.sav")).unwrap(), b"save");
    }

    /// A game with its {data} caches and saves, as a builder leaves it.
    fn game_with_caches(d: &Path) -> PathBuf {
        let game = d.join("Game");
        fs::create_dir_all(game.join("recompdata/cache/shaders")).unwrap();
        fs::create_dir_all(game.join("recompdata/saves")).unwrap();
        fs::write(game.join("Game.exe"), b"exe").unwrap();
        fs::write(game.join("recompdata/cache/shaders/pipeline.bin"), b"cache").unwrap();
        fs::write(game.join("recompdata/saves/slot1.sav"), b"save").unwrap();
        game
    }

    fn has_caches(game: &Path) -> bool {
        fs::read(game.join("recompdata/cache/shaders/pipeline.bin")).ok().as_deref() == Some(b"cache".as_slice())
            && fs::read(game.join("recompdata/saves/slot1.sav")).ok().as_deref() == Some(b"save".as_slice())
    }

    #[test]
    fn moving_a_game_carries_its_caches() {
        let d = tmp("move-caches");
        let game = game_with_caches(&d);
        let to = d.join("other-library").join("Game");
        move_dir(&game, &to, &|_, _| {}).unwrap();
        assert!(has_caches(&to));
        assert!(!game.exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_never_moves_into_a_folder_inside_itself() {
        // A library picked inside the game's own folder: refused before anything is copied, since
        // the copy would walk into what it's writing and copy itself again and again.
        let d = tmp("move-into-itself");
        let game = game_with_caches(&d);
        let to = game.join("recompdata").join("Game");
        let copied = std::cell::Cell::new(0u64);
        let r = move_dir(&game, &to, &|done, _| copied.set(done));
        assert_eq!(r.unwrap_err().to_string(), INTO_ITSELF);
        assert_eq!(copied.get(), 0);
        assert!(!to.exists());
        assert!(has_caches(&game));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn a_game_never_moves_into_itself_through_a_link() {
        // The place written through a link to the game's folder (on Bazzite /home is a link to
        // /var/home): still inside it.
        let d = tmp("move-into-itself-link");
        let game = game_with_caches(&d);
        std::os::unix::fs::symlink(&game, d.join("link")).unwrap();
        let to = d.join("link").join("recompdata").join("Game");
        let r = move_dir(&game, &to, &|_, _| {});
        assert_eq!(r.unwrap_err().to_string(), INTO_ITSELF);
        assert!(has_caches(&game));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn paste_refuses_a_folder_into_a_subfolder_of_itself() {
        // The file browser's Paste asks with the path it would make: the folder's name in `dir`.
        let d = tmp("paste-into-itself");
        let from = game_with_caches(&d);
        let to = from.join("recompdata").join("Game");
        assert!(goes_inside(&to, &from));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(windows)]
    fn paste_refuses_a_folder_into_itself_written_in_other_letter_case() {
        // Windows paths ignore letter case, so GAME\recompdata is still inside Game.
        let d = tmp("paste-into-itself-case");
        let from = game_with_caches(&d);
        let to = d.join("GAME").join("recompdata").join("Game");
        assert!(goes_inside(&to, &from));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn paste_refuses_a_folder_into_itself_through_a_link() {
        let d = tmp("paste-into-itself-link");
        let from = game_with_caches(&d);
        std::os::unix::fs::symlink(&from, d.join("link")).unwrap();
        let to = d.join("link").join("recompdata").join("Game");
        assert!(goes_inside(&to, &from));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_folder_beside_the_game_with_a_name_like_its_own_isnt_inside_it() {
        let d = tmp("move-beside");
        let game = game_with_caches(&d);
        let to = d.join("Game-old").join("Game");
        move_dir(&game, &to, &|_, _| {}).unwrap();
        assert!(has_caches(&to));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn copying_a_game_to_another_drive_carries_its_caches() {
        // What a move to another drive does: every file, the caches in {data} too.
        let d = tmp("copy-caches");
        let game = game_with_caches(&d);
        let to = d.join("other-drive").join("Game");
        let total = dir_size(&game);
        let mut done = 0;
        copy_tree(&game, &to, &mut done, total, &|_, _| {}).unwrap();
        assert!(has_caches(&to));
        assert_eq!(done, total);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn a_game_moves_into_a_deep_library_folder() {
        // Past Windows' old 260-character limit, the launcher's own copying still goes through.
        let d = tmp("deep");
        let game = game_with_caches(&d);
        let mut lib = d.join("libraries");
        while lib.as_os_str().len() < 300 {
            lib = lib.join("a-library-folder-with-a-long-name");
        }
        let to = lib.join("Game");
        let mut done = 0;
        copy_tree(&game, &to, &mut done, dir_size(&game), &|_, _| {}).unwrap();
        assert!(has_caches(&to));
        move_dir(&game, &lib.join("Game2"), &|_, _| {}).unwrap();
        assert!(has_caches(&lib.join("Game2")));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn nothing_to_back_up_makes_no_backup() {
        let d = tmp("bk-none");
        assert!(backup(&d.join("game"), &[], &d.join("backups"), 2).unwrap().is_none());
        assert!(!d.join("backups").exists());
    }

    #[test]
    fn keeps_the_newest_few() {
        let d = tmp("keep");
        let b = d.join("backups");
        fs::create_dir_all(&b).unwrap();
        for t in [100u64, 200, 300] {
            fs::write(b.join(format!("{t}.zip")), b"").unwrap();
        }
        let game = d.join("g");
        fs::create_dir_all(&game).unwrap();
        fs::write(game.join("s.sav"), b"x").unwrap();
        backup(&game, &[PathBuf::from("s.sav")], &b, 2).unwrap();
        let left: Vec<u64> = list_backups(&b).iter().map(|x| x.when).collect();
        assert_eq!(left.len(), 2);
        assert!(!left.contains(&100) && !left.contains(&200));
    }

    /// A game with one save and one older backup, for a backup that can't be finished.
    fn game_with_a_backup(name: &str) -> (PathBuf, PathBuf) {
        let d = tmp(name);
        let (game, backups) = (d.join("g"), d.join("backups"));
        fs::create_dir_all(&game).unwrap();
        fs::create_dir_all(&backups).unwrap();
        fs::write(game.join("a.sav"), b"progress").unwrap();
        fs::write(backups.join("100.zip"), b"").unwrap();
        (game, backups)
    }

    #[test]
    fn a_backup_that_breaks_off_is_not_kept_and_the_good_one_stays() {
        let (game, backups) = game_with_a_backup("broke-off");
        let files = [PathBuf::from("a.sav"), PathBuf::from("gone.sav")];
        assert!(backup(&game, &files, &backups, 1).is_err());
        let left: Vec<u64> = list_backups(&backups).iter().map(|x| x.when).collect();
        assert_eq!(left, [100]);
        assert_eq!(fs::read_dir(&backups).unwrap().count(), 1, "nothing half made is left behind");
    }

    #[test]
    fn a_finished_backup_holds_every_save() {
        let (game, backups) = game_with_a_backup("finished");
        let made = backup(&game, &[PathBuf::from("a.sav")], &backups, 5).unwrap().unwrap();
        fs::write(game.join("a.sav"), b"later").unwrap();
        assert_eq!(restore(&made.file, &game).unwrap(), 1);
        assert_eq!(fs::read(game.join("a.sav")).unwrap(), b"progress");
        assert!(!backups.join(format!("{}.part", made.when)).exists());
    }

    /// The game's save changed to `progress` and backed up, under an older time than the next backup gets.
    fn backed_up_at(game: &Path, backups: &Path, when: u64, progress: &str) {
        fs::write(game.join("a.sav"), progress).unwrap();
        let made = backup(game, &[PathBuf::from("a.sav")], backups, 5).unwrap().unwrap();
        fs::rename(made.file, backups.join(format!("{when}.zip"))).unwrap();
    }

    /// The save changed to `progress` and backed up now: when that was, and the times of all kept.
    fn backed_up_now(game: &Path, backups: &Path, progress: &str) -> (u64, Vec<u64>) {
        fs::write(game.join("a.sav"), progress).unwrap();
        let made = backup(game, &[PathBuf::from("a.sav")], backups, 5).unwrap().unwrap();
        (made.when, list_backups(backups).iter().map(|x| x.when).collect())
    }

    /// A game with one save and no backups yet.
    fn game_without_backups(name: &str) -> (PathBuf, PathBuf) {
        let (game, backups) = game_with_a_backup(name);
        fs::remove_file(backups.join("100.zip")).unwrap();
        (game, backups)
    }

    #[test]
    fn saves_that_didnt_change_are_kept_once_with_the_new_date() {
        let (game, backups) = game_without_backups("same-once");
        backed_up_at(&game, &backups, 200, "one");
        let (now, left) = backed_up_now(&game, &backups, "one");
        assert_eq!(left, [now]);
    }

    #[test]
    fn saves_that_went_back_to_older_ones_are_kept_once() {
        let (game, backups) = game_without_backups("back-to-older");
        backed_up_at(&game, &backups, 200, "one");
        backed_up_at(&game, &backups, 300, "two");
        let (now, left) = backed_up_now(&game, &backups, "one");
        assert_eq!(left, [now, 300]);
    }

    /// Back Up Now pressed twice: the one that ends last must not take the newer one away.
    #[test]
    fn a_newer_backup_of_the_same_saves_stays() {
        let (game, backups) = game_without_backups("newer-stays");
        let newer = crate::library::now() + 1000;
        backed_up_at(&game, &backups, newer, "one");
        let (now, left) = backed_up_now(&game, &backups, "one");
        assert_eq!(left, [newer, now]);
    }

    #[test]
    fn no_backup_that_differs_goes_while_one_is_kept_twice() {
        let (game, backups) = game_without_backups("differ-first");
        for n in 1..=5u64 {
            backed_up_at(&game, &backups, n * 100, &format!("save {n}"));
        }
        let (now, left) = backed_up_now(&game, &backups, "save 5");
        assert_eq!(left, [now, 400, 300, 200, 100]);
    }

    #[test]
    fn a_changed_save_of_the_same_size_isnt_the_same() {
        let (game, backups) = game_without_backups("same-size");
        backed_up_at(&game, &backups, 200, "one");
        let (now, left) = backed_up_now(&game, &backups, "two");
        assert_eq!(left, [now, 200]);
    }

    #[test]
    fn a_backup_with_one_more_file_isnt_the_same() {
        let (game, backups) = game_without_backups("one-more-file");
        fs::write(game.join("b.sav"), b"other").unwrap();
        let both = [PathBuf::from("a.sav"), PathBuf::from("b.sav")];
        let made = backup(&game, &both, &backups, 5).unwrap().unwrap();
        fs::rename(made.file, backups.join("200.zip")).unwrap();
        let (now, left) = backed_up_now(&game, &backups, "progress");
        assert_eq!(left, [now, 200]);
    }

    #[test]
    fn a_backup_that_cant_be_read_isnt_taken_for_the_same() {
        let (game, backups) = game_with_a_backup("unreadable-stays");
        let (now, left) = backed_up_now(&game, &backups, "one");
        assert_eq!(left, [now, 100]);
    }

    #[test]
    fn a_skipped_backup_removes_nothing() {
        let (game, backups) = game_without_backups("skipped");
        backed_up_at(&game, &backups, 200, "one");
        let skip = std::sync::atomic::AtomicBool::new(true);
        assert!(backup_unless(&skip, &game, &[PathBuf::from("a.sav")], &backups, 5).unwrap().is_none());
        let left: Vec<u64> = list_backups(&backups).iter().map(|x| x.when).collect();
        assert_eq!(left, [200]);
    }

    #[test]
    fn the_same_saves_in_the_saves_folder_stay() {
        let (game, backups) = game_without_backups("saves-folder");
        backed_up_at(&game, &backups, 200, "one");
        fs::create_dir_all(backups.join("saves")).unwrap();
        fs::copy(backups.join("200.zip"), backups.join("saves/200.zip")).unwrap();
        backed_up_now(&game, &backups, "one");
        assert!(backups.join("saves/200.zip").is_file());
    }

    /// A file last written this many hours ago.
    fn written_hours_ago(file: &Path, hours: u64) {
        fs::write(file, b"half").unwrap();
        let then = std::time::SystemTime::now() - std::time::Duration::from_secs(hours * 60 * 60);
        fs::File::options().write(true).open(file).unwrap().set_modified(then).unwrap();
    }

    #[test]
    fn only_a_part_nobody_writes_anymore_is_cleared() {
        let d = tmp("clear-parts");
        fs::create_dir_all(&d).unwrap();
        written_hours_ago(&d.join("100.part"), 48);
        written_hours_ago(&d.join("200.part"), 1);
        written_hours_ago(&d.join("notes.part"), 48);
        written_hours_ago(&d.join("100.zip"), 48);
        clear_broken_off(&d);
        let mut left: Vec<String> = fs::read_dir(&d).unwrap().flatten().map(|f| f.file_name().to_string_lossy().to_string()).collect();
        left.sort();
        assert_eq!(left, ["100.zip", "200.part", "notes.part"]);
    }

    #[test]
    fn the_next_backup_clears_one_that_broke_off() {
        let (game, backups) = game_with_a_backup("next-clears");
        written_hours_ago(&backups.join("90.part"), 48);
        backup(&game, &[PathBuf::from("a.sav")], &backups, 5).unwrap();
        assert!(!backups.join("90.part").exists());
    }

    #[test]
    fn moves_folders() {
        let d = tmp("mv");
        let a = d.join("a/game");
        fs::create_dir_all(a.join("sub")).unwrap();
        fs::write(a.join("sub/f.txt"), b"hello").unwrap();
        move_dir(&a, &d.join("b/game"), &|_, _| {}).unwrap();
        assert!(!a.exists());
        assert_eq!(fs::read(d.join("b/game/sub/f.txt")).unwrap(), b"hello");
        let mut done = 0;
        copy_tree(&d.join("b/game"), &d.join("c/game"), &mut done, 5, &|_, _| {}).unwrap();
        assert_eq!(done, 5);
    }

    /// A Mac app's framework, the way it ships: a version folder and links to it.
    #[cfg(unix)]
    fn app_with_framework(d: &Path) -> PathBuf {
        use std::os::unix::fs::symlink;
        let app = d.join("source/Game.app");
        let framework = app.join("Contents/Frameworks/Engine.framework");
        fs::create_dir_all(framework.join("Versions/A")).unwrap();
        fs::write(framework.join("Versions/A/Engine"), b"library").unwrap();
        symlink("A", framework.join("Versions/Current")).unwrap();
        symlink("Versions/Current/Engine", framework.join("Engine")).unwrap();
        app
    }

    #[test]
    #[cfg(unix)]
    fn copying_to_another_drive_keeps_links_as_links() {
        let d = tmp("copy-links");
        let app = app_with_framework(&d);
        let to = d.join("dest/Game.app");
        let mut done = 0;
        copy_tree(&app, &to, &mut done, dir_size(&app), &|_, _| {}).unwrap();
        let framework = to.join("Contents/Frameworks/Engine.framework");
        assert_eq!(fs::read_link(framework.join("Versions/Current")).unwrap(), PathBuf::from("A"));
        assert_eq!(fs::read_link(framework.join("Engine")).unwrap(), PathBuf::from("Versions/Current/Engine"));
        assert_eq!(fs::read(framework.join("Engine")).unwrap(), b"library");
        assert_eq!(done, 7, "what a link points to is copied once, not again through the link");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn a_link_that_points_nowhere_is_copied_too() {
        let d = tmp("copy-dangling");
        let game = d.join("game");
        fs::create_dir_all(&game).unwrap();
        std::os::unix::fs::symlink("missing", game.join("optional")).unwrap();
        let mut done = 0;
        copy_tree(&game, &d.join("dest"), &mut done, 0, &|_, _| {}).unwrap();
        assert_eq!(fs::read_link(d.join("dest/optional")).unwrap(), PathBuf::from("missing"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn a_link_into_the_game_by_full_path_points_at_the_new_place() {
        let d = tmp("copy-full-link");
        let game = d.join("game");
        fs::create_dir_all(game.join("lib")).unwrap();
        fs::write(game.join("lib/libgame.so.1"), b"library").unwrap();
        std::os::unix::fs::symlink(game.join("lib/libgame.so.1"), game.join("libgame.so")).unwrap();
        let to = d.join("dest");
        let mut done = 0;
        copy_tree(&game, &to, &mut done, 0, &|_, _| {}).unwrap();
        assert_eq!(fs::read_link(to.join("libgame.so")).unwrap(), to.join("lib/libgame.so.1"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn a_link_into_the_games_real_path_points_at_the_new_place() {
        // The game is reached through a link (Bazzite's /home), its link names the real path.
        let d = fs::canonicalize(tmp("copy-real-link")).unwrap();
        let game = d.join("real/game");
        fs::create_dir_all(&game).unwrap();
        fs::write(game.join("data.pak"), b"data").unwrap();
        std::os::unix::fs::symlink(game.join("data.pak"), game.join("current.pak")).unwrap();
        std::os::unix::fs::symlink(d.join("real"), d.join("home")).unwrap();
        let to = d.join("dest");
        let mut done = 0;
        copy_tree(&d.join("home/game"), &to, &mut done, 0, &|_, _| {}).unwrap();
        assert_eq!(fs::read_link(to.join("current.pak")).unwrap(), to.join("data.pak"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn a_link_outside_the_game_stays_as_it_is() {
        let d = tmp("copy-outside-link");
        let game = d.join("game");
        fs::create_dir_all(&game).unwrap();
        std::os::unix::fs::symlink("/", game.join("z:")).unwrap();
        let mut done = 0;
        copy_tree(&game, &d.join("dest"), &mut done, 0, &|_, _| {}).unwrap();
        assert_eq!(fs::read_link(d.join("dest/z:")).unwrap(), PathBuf::from("/"));
        let _ = fs::remove_dir_all(&d);
    }

    /// A game beside a Shared folder, its asset.dat a relative link into it (../Shared/asset.dat).
    #[cfg(unix)]
    fn game_linking_beside_it(d: &Path) -> PathBuf {
        fs::create_dir_all(d.join("source/Shared")).unwrap();
        fs::write(d.join("source/Shared/asset.dat"), b"shared").unwrap();
        let game = d.join("source/Game");
        fs::create_dir_all(&game).unwrap();
        std::os::unix::fs::symlink("../Shared/asset.dat", game.join("asset.dat")).unwrap();
        game
    }

    #[test]
    #[cfg(unix)]
    fn a_relative_link_out_of_the_game_still_reaches_its_file() {
        let d = tmp("copy-relative-out");
        let game = game_linking_beside_it(&d);
        let mut done = 0;
        copy_tree(&game, &d.join("dest/Game"), &mut done, 0, &|_, _| {}).unwrap();
        assert_eq!(fs::read(d.join("dest/Game/asset.dat")).unwrap(), b"shared");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn a_relative_link_out_of_the_game_points_there_by_full_path() {
        // The real path: on a Mac the temp folder is reached through /var, a link to /private/var.
        let d = fs::canonicalize(tmp("copy-relative-full")).unwrap();
        let game = game_linking_beside_it(&d);
        let mut done = 0;
        copy_tree(&game, &d.join("dest/Game"), &mut done, 0, &|_, _| {}).unwrap();
        assert_eq!(fs::read_link(d.join("dest/Game/asset.dat")).unwrap(), d.join("source/Shared/asset.dat"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn a_relative_link_up_and_back_into_the_game_stays_relative() {
        let d = tmp("copy-relative-in");
        let game = d.join("game");
        fs::create_dir_all(game.join("lib")).unwrap();
        fs::create_dir_all(game.join("data")).unwrap();
        fs::write(game.join("data/level.pak"), b"level").unwrap();
        std::os::unix::fs::symlink("../data/level.pak", game.join("lib/level.pak")).unwrap();
        let mut done = 0;
        copy_tree(&game, &d.join("dest"), &mut done, 0, &|_, _| {}).unwrap();
        assert_eq!(fs::read_link(d.join("dest/lib/level.pak")).unwrap(), PathBuf::from("../data/level.pak"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    #[cfg(unix)]
    fn a_copied_program_can_still_run() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("copy-mode");
        let game = d.join("game");
        fs::create_dir_all(&game).unwrap();
        fs::write(game.join("Game"), b"program").unwrap();
        fs::set_permissions(game.join("Game"), fs::Permissions::from_mode(0o755)).unwrap();
        let mut done = 0;
        copy_tree(&game, &d.join("dest"), &mut done, 0, &|_, _| {}).unwrap();
        assert_eq!(fs::metadata(d.join("dest/Game")).unwrap().permissions().mode() & 0o777, 0o755);
        let _ = fs::remove_dir_all(&d);
    }
}
