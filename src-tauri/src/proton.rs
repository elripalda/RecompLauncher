//! Windows recomps on Linux: started through Proton (Steam's, or a GE-Proton in
//! compatibilitytools.d), umu-run when it's installed, or Wine. Every game shares one prefix in
//! the launcher's own folder, so nothing is set up twice.

use std::path::{Path, PathBuf};

/// What starts a Windows program here.
#[derive(Debug, Clone, PartialEq)]
pub enum Runner {
    /// umu-run, with the Proton it should use when one was found.
    Umu(PathBuf, Option<PathBuf>),
    /// A Proton folder (with its `proton` script) and the Steam folder it belongs to.
    Proton(PathBuf, PathBuf),
    Wine(PathBuf),
}

impl Runner {
    pub fn name(&self) -> String {
        match self {
            Runner::Umu(_, Some(p)) | Runner::Proton(p, _) => p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "Proton".into()),
            Runner::Umu(_, None) => "umu-run".into(),
            Runner::Wine(_) => "Wine".into(),
        }
    }
}

/// The launcher's data folder, where the shared prefix lives.
static DATA: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn set_data(dir: &Path) {
    let _ = DATA.set(dir.to_path_buf());
}

/// The Windows user folder inside the shared prefix: where a Windows game played here keeps its
/// AppData and Documents. Where Proton (or Wine) will make it when nothing has been played yet.
pub fn windows_user() -> Option<PathBuf> {
    #[cfg(test)]
    if let Some(user) = TEST_USER.with_borrow(Clone::clone) {
        return Some(user);
    }
    windows_user_in(&DATA.get()?.join("proton"), runner().as_ref())
}

fn windows_user_in(base: &Path, r: Option<&Runner>) -> Option<PathBuf> {
    let pfx = base.join("pfx/drive_c/users/steamuser");
    // The two keep their own Windows folders: what plays games now says which one has the saves.
    let wine = matches!(r, Some(Runner::Wine(_)));
    if !wine && (r.is_some() || pfx.is_dir()) {
        return Some(pfx);
    }
    let users = base.join("wine/drive_c/users");
    let me = std::env::var("USER").ok().filter(|u| !u.is_empty()).map(|u| users.join(u));
    if users.is_dir() {
        if let Some(m) = me.clone().filter(|m| m.is_dir()) {
            return Some(m);
        }
        let other = std::fs::read_dir(&users).into_iter().flatten().flatten().map(|e| e.path()).find(|p| p.is_dir() && p.file_name().map(|n| n != "Public").unwrap_or(false));
        if other.is_some() {
            return other;
        }
    }
    if wine {
        return me;
    }
    // Nothing plays Windows games yet, and nothing has: Proton will, once it's there. (Never on a
    // Mac, where only Wine can.)
    cfg!(target_os = "linux").then_some(pfx)
}

/// Documents of a prefix's Windows user. On its first start Wine makes it a link to the player's own
/// (`own`), but not when the folder is there already: until then it's the player's own, so a file put
/// there first doesn't take the link's place. Proton makes a folder of its own.
pub fn documents_in(user: &Path, own: Option<PathBuf>) -> PathBuf {
    let there = user.join("Documents");
    let wines = user.ancestors().any(|a| a.ends_with("wine/drive_c"));
    let will_link = wines && !there.exists();
    own.filter(|d| will_link && d.is_dir()).unwrap_or(there)
}

/// The C: drive of the prefix that Windows user folder is in.
fn c_drive(user: &Path) -> Option<&Path> {
    user.ancestors().find(|a| a.ends_with("drive_c"))
}

/// A path as a Windows program of that user folder's prefix names it: C:\users\... in the prefix, and
/// Z:\... anywhere else on this PC, also in another Wine prefix.
pub fn windows_path(p: &Path, user: &Path) -> String {
    let Some(on_c) = c_drive(user).and_then(|c| p.strip_prefix(c).ok()) else { return crate::profile::wine_path(&p.to_string_lossy()) };
    let parts: Vec<_> = on_c.iter().map(|x| x.to_string_lossy()).collect();
    format!("C:\\{}", parts.join("\\"))
}

/// The other way: a file a Windows program of that user folder's prefix named, on this PC. A name
/// without a drive stays as it is.
pub fn on_this_pc(name: &str, user: &Path) -> PathBuf {
    if let Some(p) = linux_path(name) {
        return PathBuf::from(p);
    }
    let on_c = name.strip_prefix("C:").or_else(|| name.strip_prefix("c:")).zip(c_drive(user));
    let Some((rest, drive)) = on_c else { return PathBuf::from(name) };
    drive.join(rest.replace('\\', "/").trim_start_matches('/'))
}

#[cfg(test)]
thread_local! {
    static TEST_USER: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}

/// While it's alive, the prefix's Windows user folder is this one for the test's thread.
#[cfg(test)]
pub struct TestUser;
#[cfg(test)]
impl TestUser {
    pub fn new(user: &Path) -> Self {
        TEST_USER.set(Some(user.to_path_buf()));
        TestUser
    }
}
#[cfg(test)]
impl Drop for TestUser {
    fn drop(&mut self) {
        TEST_USER.set(None);
    }
}

/// The folders of the shared prefixes that are the system's or the player's, not one game's: Wine's
/// own, and each Windows user's Documents, Saved Games and AppData.
pub fn shared_folders() -> Vec<PathBuf> {
    DATA.get().map(|d| shared_folders_in(&d.join("proton"))).unwrap_or_default()
}

pub(crate) fn shared_folders_in(base: &Path) -> Vec<PathBuf> {
    let mut out = vec![base.to_path_buf()];
    for prefix in ["pfx", "wine"].map(|n| base.join(n)) {
        let drive = prefix.join("drive_c");
        let users = drive.join("users");
        // A prefix that isn't made yet has none: the one Proton makes.
        let made = std::fs::read_dir(&users).into_iter().flatten().flatten().map(|e| e.path());
        for user in made.chain([users.join("steamuser"), users.join("Public")]) {
            out.extend(["Documents", "Saved Games", "AppData", "AppData/Local", "AppData/LocalLow", "AppData/Roaming"].map(|n| user.join(n)));
            out.push(user);
        }
        out.extend(["ProgramData", "Program Files", "Program Files (x86)", "windows"].map(|n| drive.join(n)));
        out.extend([prefix, drive, users]);
    }
    out
}

fn on_path(name: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|p| std::env::split_paths(&p).map(|d| d.join(name)).find(|f| f.is_file()))
}

fn steam_roots() -> Vec<PathBuf> {
    let Some(home) = dirs::home_dir() else { return vec![] };
    [".steam/steam", ".local/share/Steam", ".var/app/com.valvesoftware.Steam/data/Steam", ".steam/root"]
        .iter()
        .map(|p| home.join(p))
        .filter(|p| p.is_dir())
        .collect()
}

/// How new a Proton is, from its folder's name: GE-Proton10-4 > Proton 9.0 (Beta) > Proton 8.0.
/// Experimental counts as newest of Valve's own.
pub fn rank(name: &str) -> (u32, u32, u32) {
    let n = name.to_lowercase();
    let nums: Vec<u32> = n.split(|c: char| !c.is_ascii_digit()).filter(|s| !s.is_empty()).filter_map(|s| s.parse().ok()).collect();
    let ge = n.contains("ge-proton") || n.starts_with("proton-ge") || n.contains("-ge-");
    let (a, b) = (nums.first().copied().unwrap_or(0), nums.get(1).copied().unwrap_or(0));
    if ge {
        (2, a, b)
    } else if n.contains("experimental") {
        (1, 999, 0)
    } else {
        (1, a, b)
    }
}

/// The processor a program was built for, from its ELF header: "x64", "arm64", or None when it
/// isn't a Linux program (or is for something else).
pub fn elf_arch(p: &Path) -> Option<&'static str> {
    use std::io::Read;
    let mut h = [0u8; 20];
    std::fs::File::open(p).and_then(|mut f| f.read_exact(&mut h)).ok()?;
    if &h[..4] != b"\x7fELF" {
        return None;
    }
    match u16::from_le_bytes([h[18], h[19]]) {
        0x3E => Some("x64"),
        0xB7 => Some("arm64"),
        _ => None,
    }
}

/// Whether a 64-bit ELF file is a program the system starts: the code it starts at is in the file,
/// and it's built to load at a fixed place or names the loader that starts it
/// ("/lib64/ld-linux-x86-64.so.2"). A library's header is the same but for the loader, and a file of
/// debug symbols lists the code and the loader of its program without holding them.
/// One that loads anywhere and needs no loader isn't told from a library: a game needs the loader
/// for its graphics driver.
pub fn elf_starts(p: &Path) -> bool {
    use std::io::{Read, Seek, SeekFrom};
    const FIXED: u16 = 2;
    const ANYWHERE: u16 = 3;
    const LOADED: [u8; 4] = [1, 0, 0, 0];
    const LOADER: [u8; 4] = [3, 0, 0, 0];
    let Ok(mut f) = std::fs::File::open(p) else { return false };
    let mut h = [0u8; 64];
    if f.read_exact(&mut h).is_err() || !h.starts_with(b"\x7fELF\x02\x01") {
        return false;
    }
    let number = |bytes: &[u8], at: usize| u64::from_le_bytes(bytes[at..at + 8].try_into().unwrap());
    // Its parts, 56 bytes each: what a part is comes first, where it starts in the file at 8, its
    // address once loaded at 16, and how much of it the file holds at 32.
    let count = u16::from_le_bytes([h[56], h[57]]).min(256);
    let mut parts = vec![0u8; count as usize * 56];
    if f.seek(SeekFrom::Start(number(&h, 32))).and_then(|_| f.read_exact(&mut parts)).is_err() {
        return false;
    }
    let start = number(&h, 24);
    let holds_start = |part: &[u8]| part.starts_with(&LOADED) && start.checked_sub(number(part, 16)).is_some_and(|at| at < number(part, 32));
    if !parts.chunks_exact(56).any(holds_start) {
        return false;
    }
    let kind = u16::from_le_bytes([h[16], h[17]]);
    if kind != ANYWHERE {
        return kind == FIXED;
    }
    let Some(loader) = parts.chunks_exact(56).find(|part| part.starts_with(&LOADER)) else { return false };
    let mut first = [0u8; 1];
    f.seek(SeekFrom::Start(number(loader, 8))).and_then(|_| f.read_exact(&mut first)).is_ok() && &first == b"/"
}

/// The processor a Proton folder's own programs are built for, when that can be read.
fn built_for(dir: &Path) -> Option<&'static str> {
    ["files/bin/wineserver", "files/bin/wine64", "files/bin/wine", "dist/bin/wineserver", "dist/bin/wine64", "dist/bin/wine"].iter().find_map(|b| elf_arch(&dir.join(b)))
}

/// A Proton built for another processor (an ARM64 one on a normal PC needs a runtime this PC can't
/// run): by the programs inside it, else its name or the Steam runtime its manifest asks for.
fn other_arch(dir: &Path, name: &str) -> bool {
    let here = if crate::assets::arch_now() == "arm64" { "arm64" } else { "x64" };
    if let Some(a) = built_for(dir) {
        return a != here;
    }
    let manifest = std::fs::read_to_string(dir.join("toolmanifest.vdf")).unwrap_or_default().to_lowercase();
    let arm = name.contains("arm64") || name.contains("aarch64") || manifest.contains("arm64") || manifest.contains("aarch64");
    arm != (here == "arm64")
}

/// Every Proton found, newest first, with its Steam folder.
pub fn protons() -> Vec<(PathBuf, PathBuf)> {
    let mut out = vec![];
    for root in steam_roots() {
        for parent in [root.join("steamapps/common"), root.join("compatibilitytools.d")] {
            for e in std::fs::read_dir(&parent).into_iter().flatten().flatten() {
                let p = e.path();
                let name = e.file_name().to_string_lossy().to_lowercase();
                if p.join("proton").is_file() && name.contains("proton") && !other_arch(&p, &name) {
                    out.push((p, root.clone()));
                }
            }
        }
    }
    out.sort_by(|a, b| rank(&b.0.file_name().unwrap_or_default().to_string_lossy()).cmp(&rank(&a.0.file_name().unwrap_or_default().to_string_lossy())));
    out.dedup_by(|a, b| a.0 == b.0);
    out
}

/// Where a downloaded Proton goes: the compatibilitytools.d of the Steam on this PC (the one
/// installed normally before the Flatpak one), or of a Steam folder made for it when there's none.
pub fn tools_dir() -> Option<PathBuf> {
    let roots = steam_roots();
    let real = roots.iter().find(|r| r.join("steamapps").is_dir() && !r.to_string_lossy().contains("/.var/app/")).or_else(|| roots.iter().find(|r| r.join("steamapps").is_dir())).or(roots.first());
    let root = real.cloned().or_else(|| dirs::home_dir().map(|h| h.join(".local/share/Steam")))?;
    Some(std::fs::canonicalize(&root).unwrap_or(root).join("compatibilitytools.d"))
}

/// The newest GE-Proton from its GitHub, unpacked where Steam and the launcher both find it.
/// Its name when it's in place (also when it already was).
pub async fn install_ge(
    http: &reqwest::Client,
    cache: &Path,
    cancel: std::sync::Arc<std::sync::atomic::AtomicBool>,
    report: &(dyn Fn(crate::install::Progress) + Send + Sync),
) -> Result<String, crate::Error> {
    use crate::Error;
    if crate::assets::arch_now() == "arm64" {
        return Err(Error::Msg("GE-Proton is only made for x86-64 PCs.".into()));
    }
    let to = tools_dir().ok_or_else(|| Error::Msg("Couldn't find your home folder.".into()))?;
    const REPO: &str = "https://github.com/GloriousEggroll/proton-ge-custom";
    // The newest one's name, from where GitHub's "latest release" page leads (not its API, which
    // turns players away after a few asks an hour).
    let ok_tag = |t: &str| t.starts_with("GE-Proton") && !t.contains("..") && t.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c));
    let from_page = match http.get(format!("{REPO}/releases/latest")).timeout(std::time::Duration::from_secs(30)).send().await {
        Ok(r) if r.status().is_success() => r.url().path().rsplit('/').next().map(str::to_string).filter(|t| ok_tag(t)),
        _ => None,
    };
    // When that page doesn't answer: GitHub's API, once.
    let tag = match from_page {
        Some(t) => t,
        None => {
            let v: serde_json::Value = http
                .get("https://api.github.com/repos/GloriousEggroll/proton-ge-custom/releases/latest")
                .header("Accept", "application/vnd.github+json")
                .timeout(std::time::Duration::from_secs(30))
                .send()
                .await
                .map_err(|e| Error::Msg(format!("GitHub didn't answer about GE-Proton: {e}")))?
                .error_for_status()
                .map_err(|e| Error::Msg(format!("GitHub didn't answer about GE-Proton: {e}")))?
                .json()
                .await?;
            v.get("tag_name").and_then(|t| t.as_str()).unwrap_or("").to_string()
        }
    };
    if !ok_tag(&tag) {
        return Err(Error::Msg("GitHub's answer about GE-Proton didn't make sense. Try again later.".into()));
    }
    // Already here, and built for this PC: nothing to do. One built for another processor (an
    // earlier version of this button picked the ARM64 download) is replaced.
    if to.join(&tag).join("proton").is_file() && !other_arch(&to.join(&tag), &tag.to_lowercase()) {
        return Ok(tag);
    }
    // The x86-64 download, by the names GE-Proton gives its files (newer releases say so in the
    // name; older ones had only the one).
    let mut pick = None;
    for name in [format!("{tag}-x86_64"), tag.clone()] {
        let url = format!("{REPO}/releases/download/{tag}/{name}.tar.gz");
        let ok = http.head(&url).timeout(std::time::Duration::from_secs(30)).send().await.map(|r| r.status().is_success()).unwrap_or(false);
        if ok {
            pick = Some(name);
            break;
        }
    }
    let name = pick.ok_or_else(|| Error::Msg(format!("{tag} has no download for this PC yet. Try again later.")))?;
    // Its checksum, published beside it.
    let sum = http.get(format!("{REPO}/releases/download/{tag}/{name}.sha512sum")).timeout(std::time::Duration::from_secs(30)).send().await.ok().filter(|r| r.status().is_success());
    let want = match sum {
        Some(r) => r.text().await.ok().and_then(|t| t.split_whitespace().next().map(str::to_lowercase)).filter(|h| h.len() == 128),
        None => None,
    };
    let asset = crate::assets::Asset { name: format!("{name}.tar.gz"), size: 0, digest: None, browser_download_url: format!("{REPO}/releases/download/{tag}/{name}.tar.gz"), url: None };
    let dl = crate::install::download(http, &asset, &cache.join("ge-proton"), "ge-proton", cancel, report).await?;
    report(crate::install::Progress::new("ge-proton", "unpack", 0, 0));
    let (file, to2, tag2) = (dl.file.clone(), to.clone(), tag.clone());
    tokio::task::spawn_blocking(move || -> Result<(), Error> {
        if let Some(want) = want {
            use sha2::Digest;
            let mut h = sha2::Sha512::new();
            std::io::copy(&mut std::fs::File::open(&file)?, &mut h)?;
            if hex::encode(h.finalize()) != want {
                let _ = std::fs::remove_file(&file);
                return Err(Error::Msg("The GE-Proton download didn't match its checksum. Try again.".into()));
            }
        }
        std::fs::create_dir_all(&to2)?;
        // GE-Protons an earlier version of this button put here built for ARM64 under a normal
        // name: they can't run on this PC, so they go.
        for e in std::fs::read_dir(&to2).into_iter().flatten().flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            let p = e.path();
            if n.starts_with("GE-Proton") && !n.to_lowercase().contains("aarch64") && !n.to_lowercase().contains("arm64") && built_for(&p).map(|a| a == "arm64").unwrap_or(false) {
                crate::trail::note(format!("GE-Proton: {n} is built for ARM64, taken out"));
                let _ = std::fs::remove_dir_all(&p);
            }
        }
        // Unpacked beside where it goes, then moved in whole: Steam never sees half a Proton.
        let part = to2.join(".recomplauncher-part");
        let _ = std::fs::remove_dir_all(&part);
        std::fs::create_dir_all(&part)?;
        let mut t = tar::Archive::new(flate2::read::GzDecoder::new(std::fs::File::open(&file)?));
        t.set_preserve_permissions(true);
        t.unpack(&part)?;
        let top = part.join(&tag2);
        let top = if top.join("proton").is_file() { top } else { std::fs::read_dir(&part)?.flatten().map(|e| e.path()).find(|p| p.join("proton").is_file()).ok_or_else(|| Error::Msg("The GE-Proton download didn't have Proton in it.".into()))? };
        let _ = std::fs::remove_dir_all(to2.join(&tag2));
        std::fs::rename(&top, to2.join(&tag2))?;
        let _ = std::fs::remove_dir_all(&part);
        let _ = std::fs::remove_file(&file);
        Ok(())
    })
    .await
    .map_err(|e| Error::Msg(e.to_string()))??;
    Ok(tag)
}

/// The version an umu-run says it is ("umu-launcher version 1.2.9 (…)"), asked once.
fn umu_version(umu: &Path) -> Option<(u32, u32, u32)> {
    static V: std::sync::OnceLock<Option<(u32, u32, u32)>> = std::sync::OnceLock::new();
    *V.get_or_init(|| {
        let mut cmd = std::process::Command::new(umu);
        // The probe needs the same host environment as the eventual game launch. An AppImage's
        // Python or libraries can otherwise break umu-run before it prints its version.
        crate::sysenv::clean_std(&mut cmd);
        let out = cmd.arg("--version").stdin(std::process::Stdio::null()).output().ok()?;
        version_in(&format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)))
    })
}

fn version_in(text: &str) -> Option<(u32, u32, u32)> {
    let i = text.find("version")?;
    let mut n = text[i + 7..].trim_start().split(|c: char| !c.is_ascii_digit() && c != '.').next()?.split('.').map(|x| x.parse::<u32>().ok());
    Some((n.next()??, n.next().flatten().unwrap_or(0), n.next().flatten().unwrap_or(0)))
}

/// A Proton built for a newer Steam runtime than Proton 9's ("soldier" and "sniper"): its
/// toolmanifest asks for another one (GE-Proton 11 asks for steamrt4).
fn newer_runtime(proton: &Path) -> bool {
    let Ok(m) = std::fs::read_to_string(proton.join("toolmanifest.vdf")) else { return false };
    let id = m.lines().find(|l| l.contains("require_tool_appid")).and_then(|l| l.split('"').filter(|x| !x.is_empty() && x.chars().all(|c| c.is_ascii_digit())).next().map(str::to_string));
    matches!(id.as_deref(), Some(x) if x != "1628350" && x != "1391110")
}

/// Before 1.4, umu-run needs the runtime's compatibility entry point (umu). Newer versions can
/// use the original _v2-entry-point too, so its missing compatibility link needs no repair.
/// No folder at all is fine: umu-run fetches it.
fn umu_runtime_broken(dir: &Path, version: Option<(u32, u32, u32)>) -> bool {
    let has_files = std::fs::read_dir(dir).map(|mut d| d.next().is_some()).unwrap_or(false);
    let original_entry = version.is_some_and(|v| v >= (1, 4, 0)) && dir.join("_v2-entry-point").is_file();
    has_files && !dir.join("umu").exists() && !original_entry
}

/// Whether nothing starts through umu-run with this runtime of its: half there (a download that
/// failed its checksum, or parts missing). Settings and Play both ask this.
fn umu_cant_use(dir: &Path, version: Option<(u32, u32, u32)>) -> bool {
    umu_runtime_broken(dir, version) || has_bad_download(dir)
}

/// umu-run's Steam runtime folder when it's half there: Settings offers to repair it. None when umu-run isn't used or the runtime is fine.
pub fn umu_broken_runtime() -> Option<PathBuf> {
    let umu = on_path("umu-run")?;
    let version = umu_version(&umu);
    let base = dirs::data_dir()?.join("umu");
    ["steamrt4", "steamrt3"].into_iter().map(|n| base.join(n)).find(|d| umu_cant_use(d, version))
}

/// A download umu-run gave up on leaves its archive next to the runtime (a "Digest mismatched"):
/// the runtime folder is then missing files it lists.
fn has_bad_download(dir: &Path) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else { return false };
    let names: Vec<String> = rd.flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
    !names.is_empty() && !names.iter().any(|n| n == "_v2-entry-point") && names.iter().any(|n| n.ends_with(".tar.xz") || n.ends_with(".tar.xz.part"))
}

/// Repair: the broken runtime is moved aside (not deleted, in case the player wants it), and
/// umu-run downloads it again the next time a game starts. UMU_RUNTIME_UPDATE stays on.
pub fn umu_repair() -> Result<String, String> {
    let Some(dir) = umu_broken_runtime() else { return Ok("umu-run's Steam runtime looks complete.".into()) };
    let aside = dir.with_file_name(format!("{}.broken-{}", dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), crate::library::now()));
    std::fs::rename(&dir, &aside).map_err(|e| format!("Couldn't move the broken runtime aside: {e}"))?;
    crate::trail::note(format!("Proton: moved umu-run's incomplete runtime aside to {}", aside.display()));
    Ok("Repaired. umu-run downloads its Steam runtime again the next time a Windows recomp starts.".into())
}

/// The best way to start a Windows program on this PC, if there's one.
pub fn runner() -> Option<Runner> {
    let proton = protons().into_iter().next();
    if let Some(umu) = on_path("umu-run") {
        // An umu-run older than 1.4 can't set up the runtime a newer Proton needs ("Failed to
        // match … with a container runtime"): that Proton runs on its own instead.
        let newer = proton.as_ref().map(|p| newer_runtime(&p.0)).unwrap_or(false);
        let old = newer && umu_version(&umu).map(|v| v < (1, 4, 0)).unwrap_or(false);
        // Its Steam runtime half there: a Proton of the PC's own runs on its own instead.
        let broken = proton.is_some()
            && dirs::data_dir().map(|d| umu_cant_use(&d.join("umu").join(if newer { "steamrt4" } else { "steamrt3" }), umu_version(&umu))).unwrap_or(false);
        if !old && !broken {
            return Some(Runner::Umu(umu, proton.map(|p| p.0)));
        }
        static SAID: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if !SAID.swap(true, std::sync::atomic::Ordering::Relaxed) {
            crate::trail::note(if broken {
                "Proton: umu-run's Steam runtime is incomplete (missing umu or umu-shim), so Proton runs on its own"
            } else {
                "Proton: this PC's umu-run is too old for the newest Proton, so Proton runs on its own"
            });
        }
    }
    if let Some((p, root)) = proton {
        return Some(Runner::Proton(p, root));
    }
    on_path("wine").map(Runner::Wine)
}

/// Proton's controller helper for desktop windows (Xalia) crashes some games' start ("An item with
/// the same key has already been added"). Off, unless the player turned it on themselves.
fn no_xalia(c: &mut std::process::Command) {
    if std::env::var_os("PROTON_USE_XALIA").is_none() {
        c.env("PROTON_USE_XALIA", "0");
    }
}

/// A shared library in `dir` matching `soname` (`libSDL2-2.0.so.0` or its versioned file
/// `libSDL2-2.0.so.0.*`). Permanent Steam runtime folders keep only the versioned filenames;
/// pressure-vessel creates the unversioned soname links in a temporary folder while Steam runs.
#[cfg(target_os = "linux")]
fn find_soname(dir: &Path, soname: &str) -> Option<PathBuf> {
    let exact = dir.join(soname);
    if exact.is_file() {
        return Some(exact);
    }
    let prefix = format!("{soname}.");
    let mut matches: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| {
                    n.starts_with(&prefix)
                        && n.len() > prefix.len()
                        && n[prefix.len()..].bytes().all(|b| b.is_ascii_digit() || b == b'.')
                })
                && p.is_file()
        })
        .collect();
    matches.sort_by_key(|p| {
        p.file_name()
            .and_then(|n| n.to_str())
            .map(|n| n[prefix.len()..].split('.').filter_map(|s| s.parse::<u32>().ok()).collect::<Vec<_>>())
            .unwrap_or_default()
    });
    matches.pop()
}

/// Newer Steam Linux Runtime library apps first: 4 / medic > sniper (3) > soldier (2) > others.
#[cfg(target_os = "linux")]
fn steam_runtime_rank(path: &Path) -> u8 {
    let name = path.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if name.contains("medic") || name.ends_with("_4") || name.contains(" 4") {
        3
    } else if name.contains("sniper") || name.ends_with("_3") || name.contains(" 3") {
        2
    } else if name.contains("soldier") || name.ends_with("_2") || name.contains(" 2") {
        1
    } else {
        0
    }
}

/// Finds Steam runtime's SDL2 library (and paired SDL3 library when SDL2 is sdl2-compat) for
/// `arch` (`x86_64-linux-gnu` or `i386-linux-gnu`) under `steam_root`.
/// Skips temporary `var/` mounts so symlinks stay valid when Steam isn't running.
#[cfg(target_os = "linux")]
fn steam_sdl_libs(steam_root: &Path, arch: &str) -> Option<(PathBuf, Option<PathBuf>)> {
    fn find(base: &Path, arch: &str, depth: u32) -> Option<(PathBuf, Option<PathBuf>)> {
        let dir = base.join(arch);
        if dir.is_dir() {
            if let Some(sdl2) = find_soname(&dir, "libSDL2-2.0.so.0") {
                return Some((sdl2, find_soname(&dir, "libSDL3.so.0")));
            }
        }
        if depth == 0 {
            return None;
        }
        let mut entries: Vec<PathBuf> = std::fs::read_dir(base)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
            .filter(|e| {
                !matches!(
                    e.file_name().to_str(),
                    Some("var" | "share" | "include" | "bin" | "sbin" | "etc" | "db" | "libexec")
                )
            })
            .map(|e| e.path())
            .collect();
        // Newest runtime platform directory first.
        entries.sort();
        entries.reverse();
        for p in entries {
            if let Some(found) = find(&p, arch, depth - 1) {
                return Some(found);
            }
        }
        None
    }
    if let Some(found) = find(&steam_root.join("steamrt64/pv-runtime"), arch, 5) {
        return Some(found);
    }
    let mut runtimes: Vec<PathBuf> = std::fs::read_dir(steam_root.join("steamapps/common"))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_ascii_lowercase();
            (name.starts_with("steamlinuxruntime") || name.starts_with("steam linux runtime"))
                && e.file_type().is_ok_and(|t| t.is_dir())
        })
        .map(|e| e.path())
        .collect();
    runtimes.sort_by(|a, b| steam_runtime_rank(b).cmp(&steam_runtime_rank(a)).then_with(|| b.cmp(a)));
    for rt in runtimes {
        if let Some(found) = find(&rt, arch, 4) {
            return Some(found);
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn link_soname(dir: &Path, name: &str, target: &Path) -> bool {
    let link = dir.join(name);
    if std::fs::read_link(&link).is_ok_and(|cur| cur == target) {
        return true;
    }
    // Create a unique temporary link and rename it into place atomically so concurrent game
    // launches neither race on AlreadyExists nor see the soname link temporarily missing.
    static SEQ: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = dir.join(format!(".{name}.{}.{n}.tmp", std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    if std::os::unix::fs::symlink(target, &tmp).is_err() {
        return false;
    }
    if std::fs::rename(&tmp, &link).is_ok() {
        return true;
    }
    let _ = std::fs::remove_file(&tmp);
    std::fs::read_link(&link).is_ok_and(|cur| cur == target)
}

/// Stages isolated soname symlinks (`libSDL2-2.0.so.0` and, when paired, `libSDL3.so.0`) under
/// `base/sdl-libs/{x86_64,i386}`. Pointing `LD_LIBRARY_PATH` at the whole Steam runtime folder
/// instead would expose Steam's other libraries (like `libpulse.so.0`, whose private
/// `libpulsecommon` doesn't exist outside the container) and still break SDL3 loading.
#[cfg(target_os = "linux")]
fn stage_steam_sdl(base: &Path, steam_root: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    for (arch, sub) in [("x86_64-linux-gnu", "x86_64"), ("i386-linux-gnu", "i386")] {
        let Some((sdl2, sdl3)) = steam_sdl_libs(steam_root, arch) else { continue };
        let dir = base.join("sdl-libs").join(sub);
        if std::fs::create_dir_all(&dir).is_err() {
            continue;
        }
        if !link_soname(&dir, "libSDL2-2.0.so.0", &sdl2) {
            continue;
        }
        match sdl3 {
            Some(ref p) => {
                if !link_soname(&dir, "libSDL3.so.0", p) {
                    continue;
                }
            }
            None => {
                let _ = std::fs::remove_file(dir.join("libSDL3.so.0"));
            }
        }
        dirs.push(dir);
    }
    dirs
}

#[cfg(target_os = "linux")]
fn prepend_ld_path(ld: Option<std::ffi::OsString>, extra: Vec<PathBuf>) -> Option<std::ffi::OsString> {
    let mut paths = extra;
    if let Some(ld) = ld {
        for p in std::env::split_paths(&ld) {
            if !p.as_os_str().is_empty() && !paths.contains(&p) {
                paths.push(p);
            }
        }
    }
    std::env::join_paths(paths).ok()
}

/// Supplies Steam's SDL2/SDL3 libraries to a direct Proton launch so Wine's `winebus` doesn't fail
/// to load SDL (missing host `libSDL2`, or host `libSDL3` needing a newer `libxkbcommon` than the
/// one Proton prepends) and leave gamepads invisible to games.
#[cfg(target_os = "linux")]
fn with_steam_sdl(c: &mut std::process::Command, base: &Path, steam_root: &Path) {
    let staged = stage_steam_sdl(base, steam_root);
    if !staged.is_empty() {
        if let Some(joined) = prepend_ld_path(crate::sysenv::for_games("LD_LIBRARY_PATH"), staged) {
            c.env("LD_LIBRARY_PATH", joined);
        }
    }
}

/// The command that starts `exe` through `r`, with the shared prefix in `data`.
pub fn command(r: &Runner, data: &Path, exe: &Path) -> tokio::process::Command {
    tokio::process::Command::from(std_command(r, data, exe))
}

/// The same, as a plain (not async) command.
pub fn std_command(r: &Runner, data: &Path, exe: &Path) -> std::process::Command {
    let base = data.join("proton");
    let _ = std::fs::create_dir_all(&base);
    match r {
        Runner::Umu(umu, proton) => {
            let mut c = std::process::Command::new(umu);
            c.arg(exe).env("WINEPREFIX", base.join("pfx")).env("GAMEID", "umu-default");
            no_xalia(&mut c);
            if let Some(p) = proton {
                c.env("PROTONPATH", p);
            }
            c
        }
        Runner::Proton(p, root) => {
            let mut c = std::process::Command::new(p.join("proton"));
            c.arg("run").arg(exe).env("STEAM_COMPAT_DATA_PATH", &base).env("STEAM_COMPAT_CLIENT_INSTALL_PATH", root);
            no_xalia(&mut c);
            #[cfg(target_os = "linux")]
            with_steam_sdl(&mut c, &base, root);
            c
        }
        Runner::Wine(w) => {
            let mut c = std::process::Command::new(w);
            c.arg(exe).env("WINEPREFIX", base.join("wine"));
            c
        }
    }
}

/// The command that runs a game's own setup step (`prepare`) through `r`, in the same prefix, so
/// what it prints and its own exit code come back. Started the way a game is, Proton gives it a
/// console of its own (its umu.exe, steam.exe or start.exe does), and what it prints is lost.
/// Named the Windows way (Z:\...), under umu-run, Proton's Wine starts it directly instead.
pub fn setup_command(r: &Runner, data: &Path, exe: &Path) -> std::process::Command {
    let as_game = std_command(r, data, exe);
    let mut c = std::process::Command::new(as_game.get_program());
    for (k, v) in as_game.get_envs() {
        match v {
            Some(v) => c.env(k, v),
            None => c.env_remove(k),
        };
    }
    match r {
        // umu-run can't tell the program's folder from a Windows path, and needs it to let the
        // program see the drive it's on.
        Runner::Umu(..) => c.env("STEAM_COMPAT_INSTALL_PATH", exe.parent().unwrap_or(exe)),
        // GE-Proton on its own does the same when it's told umu-run started it. Valve's Proton
        // doesn't look at this: the step runs there, and what it prints is still lost.
        Runner::Proton(..) => c.arg("run").env("UMU_ID", "umu-default"),
        Runner::Wine(_) => return as_game,
    };
    c.arg(crate::profile::wine_path(&exe.to_string_lossy()));
    c
}

/// The shared prefix's folder (its drive_c is inside), for the player to look in.
pub fn prefix_dir(r: &Runner, data: &Path) -> PathBuf {
    let base = data.join("proton");
    match r {
        Runner::Wine(_) => base.join("wine"),
        _ => base.join("pfx"),
    }
}

/// Winetricks on the shared prefix, with the Wine the games run with, so what the player adds
/// there is there for every Windows game played here. umu-run brings its own Winetricks; with
/// Proton or Wine, `winetricks` is the one on this PC (or the one the launcher keeps, `own`).
pub fn winetricks_command(r: &Runner, data: &Path, own: Option<&Path>) -> Result<std::process::Command, String> {
    let base = data.join("proton");
    let _ = std::fs::create_dir_all(&base);
    if !matches!(r, Runner::Umu(..)) && on_path("zenity").is_none() && on_path("kdialog").is_none() {
        return Err("Winetricks needs zenity or kdialog to show its window. Install zenity from your distro's packages, then try again.".into());
    }
    let tricks = || on_path("winetricks").or_else(|| own.filter(|p| p.is_file()).map(Path::to_path_buf)).ok_or_else(|| "Winetricks isn't on this PC. Install winetricks from your distro's packages, then try again.".to_string());
    match r {
        Runner::Umu(umu, proton) => {
            let mut c = std::process::Command::new(umu);
            c.arg("winetricks").arg("--gui").env("WINEPREFIX", base.join("pfx")).env("GAMEID", "umu-default");
            if let Some(p) = proton {
                c.env("PROTONPATH", p);
            }
            Ok(c)
        }
        Runner::Proton(p, _) => {
            // Proton makes the prefix the first time it runs something: before that there's nothing to change.
            if !base.join("pfx").is_dir() {
                return Err("Play a Windows game here once first: that makes the Wine prefix Winetricks works on.".into());
            }
            let bin = ["files/bin", "dist/bin"].iter().map(|b| p.join(b)).find(|b| b.join("wine").is_file()).ok_or("This Proton's own Wine couldn't be found.")?;
            let wine = if bin.join("wine64").is_file() { bin.join("wine64") } else { bin.join("wine") };
            // Proton's own Wine, set up the way Protontricks does it.
            let top = bin.parent().unwrap_or(&bin).to_path_buf();
            let dlls = std::env::join_paths([top.join("lib64/wine"), top.join("lib/wine")]).unwrap_or_default();
            let mut c = std::process::Command::new(tricks()?);
            c.arg("--gui").env("WINEPREFIX", base.join("pfx")).env("WINE", &wine).env("WINELOADER", &wine).env("WINESERVER", bin.join("wineserver")).env("WINEDLLPATH", dlls);
            Ok(c)
        }
        Runner::Wine(w) => {
            let mut c = std::process::Command::new(tricks()?);
            c.arg("--gui").env("WINEPREFIX", base.join("wine")).env("WINE", w);
            Ok(c)
        }
    }
}

/// The launcher's data folder (where the shared prefix is), once it's known.
pub fn data_dir() -> Option<PathBuf> {
    DATA.get().cloned()
}

/// A Windows program by its file (.exe, .bat, .cmd, .msi).
pub fn is_windows_program(p: &Path) -> bool {
    matches!(p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).as_deref(), Some("exe" | "bat" | "cmd" | "msi"))
}

/// Whether Play starts this program through Proton (or Wine): a Windows program or script, on a
/// PC that isn't Windows.
pub fn needed_for(exe: &Path) -> bool {
    let ext = exe.extension().map(|e| e.to_string_lossy().to_ascii_lowercase());
    !cfg!(windows) && matches!(ext.as_deref(), Some("exe" | "cmd" | "bat"))
}

/// The file of a Windows program that Wine runs: Linux only sees Wine's own loader, and the program
/// is the first word of its command line, as Windows writes it.
#[cfg(target_os = "linux")]
pub fn windows_program_file(pid: u32) -> Option<PathBuf> {
    let line = std::fs::read(format!("/proc/{pid}/cmdline")).ok()?;
    let word = String::from_utf8_lossy(line.split(|b| *b == 0).next()?).into_owned();
    Some(Path::new(&format!("/proc/{pid}/cwd")).join(linux_path(&word)?))
}

/// A Windows path as Linux has it: Wine's Z: is the whole PC. None on another drive. One without a
/// drive stays relative.
fn linux_path(windows: &str) -> Option<String> {
    let path = windows.replace('\\', "/");
    match path.split_once(':') {
        Some(("Z" | "z", rest)) => Some(rest.to_string()),
        Some(_) => None,
        None => Some(path),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_wine_path_on_z_is_the_pcs_own() {
        assert_eq!(super::linux_path(r"Z:\home\p\Games\Game.exe").as_deref(), Some("/home/p/Games/Game.exe"));
        assert_eq!(super::linux_path(r"bin\Game.exe").as_deref(), Some("bin/Game.exe"));
        assert_eq!(super::linux_path(r"C:\windows\explorer.exe"), None);
    }

    #[cfg(unix)]
    #[test]
    fn umu_version_probe_uses_the_host_environment() {
        // Keep process-wide environment and OnceLock caches isolated from the other tests.
        const PROBE: &str = "RL_TEST_UMU_VERSION_PROBE";
        if let Some(umu) = std::env::var_os(PROBE) {
            assert_eq!(super::umu_version(Path::new(&umu)), Some((1, 3, 0)));
            return;
        }
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("rl-umu-version-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let umu = dir.join("umu-run");
        std::fs::write(&umu, br#"#!/bin/sh
[ "$1" = "--version" ] || exit 2
if [ -n "${APPDIR:-}" ] || [ -n "${APPIMAGE:-}" ] || [ -n "${PYTHONHOME:-}" ]; then
    echo "AppImage environment leaked into umu-run" >&2
    exit 1
fi
[ "${LD_LIBRARY_PATH:-}" = "/host/lib" ] || exit 3
[ "${PATH:-}" = "/usr/bin:/bin" ] || exit 4
[ "${UMU_RUNTIME_UPDATE:-}" = "0" ] || exit 5
printf '%s\n' 'umu-launcher version 1.3.0'
"#).unwrap();
        std::fs::set_permissions(&umu, std::fs::Permissions::from_mode(0o755)).unwrap();
        let appdir = dir.join("AppDir");
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "proton::tests::umu_version_probe_uses_the_host_environment", "--nocapture"])
            .env(PROBE, &umu)
            .env("APPDIR", &appdir)
            .env("APPIMAGE", dir.join("launcher.AppImage"))
            .env("PYTHONHOME", appdir.join("usr"))
            .env("LD_LIBRARY_PATH", format!("{}/usr/lib:/host/lib", appdir.display()))
            .env("PATH", format!("{}/usr/bin:/usr/bin:/bin", appdir.display()))
            .env("UMU_RUNTIME_UPDATE", "0")
            .output().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(out.status.success(), "isolated probe failed:\n{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    }

    #[test]
    fn a_half_downloaded_umu_runtime_is_noticed() {
        let d = std::env::temp_dir().join(format!("rl-umu-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let rt = d.join("steamrt4");
        // Not downloaded yet: umu-run fetches it itself.
        assert!(!super::umu_runtime_broken(&rt, Some((1, 3, 0))));
        std::fs::create_dir_all(&rt).unwrap();
        assert!(!super::umu_runtime_broken(&rt, Some((1, 3, 0))));
        // Unpacked by hand: the entry point is still called _v2-entry-point.
        std::fs::write(rt.join("_v2-entry-point"), b"").unwrap();
        assert!(super::umu_runtime_broken(&rt, Some((1, 3, 0))));
        std::fs::write(rt.join("umu"), b"").unwrap();
        assert!(!super::umu_runtime_broken(&rt, Some((1, 3, 0))));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_runtime_whose_download_failed_its_check_cant_be_used() {
        let d = std::env::temp_dir().join(format!("rl-umu-digest-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("SteamLinuxRuntime_4.tar.xz"), b"half").unwrap();
        std::fs::write(d.join("umu"), b"").unwrap();
        assert!(super::umu_cant_use(&d, Some((1, 4, 0))));
        std::fs::write(d.join("_v2-entry-point"), b"").unwrap();
        assert!(!super::umu_cant_use(&d, Some((1, 4, 0))));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_modern_umu_runtime_can_use_its_original_entry_point() {
        let dir = std::env::temp_dir().join(format!("rl-umu-modern-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("_v2-entry-point"), b"#!/bin/sh\n").unwrap();
        assert!(!super::umu_runtime_broken(&dir, Some((1, 4, 0))), "modern umu can launch this runtime without the compatibility link");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_unknown_umu_version_still_needs_the_compatibility_entry_point() {
        let dir = std::env::temp_dir().join(format!("rl-umu-unknown-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("_v2-entry-point"), b"#!/bin/sh\n").unwrap();
        assert!(super::umu_runtime_broken(&dir, None));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_modern_runtime_without_either_entry_point_still_needs_repair() {
        let dir = std::env::temp_dir().join(format!("rl-umu-no-entry-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("VERSIONS.txt"), b"incomplete runtime").unwrap();
        assert!(super::umu_runtime_broken(&dir, Some((1, 4, 0))));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn umu_versions_and_runtimes() {
        assert_eq!(super::version_in("umu-launcher version 1.2.9 (3.14.2 (main, Dec 5 2025))"), Some((1, 2, 9)));
        assert_eq!(super::version_in("umu-launcher version 1.4.4"), Some((1, 4, 4)));
        assert_eq!(super::version_in("nothing here"), None);
        let d = std::env::temp_dir().join("rl-proton-manifest");
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("toolmanifest.vdf"), "\"manifest\"\n{\n  \"version\" \"2\"\n  \"commandline\" \"/proton %verb%\"\n  \"require_tool_appid\" \"1628350\"\n}\n").unwrap();
        assert!(!super::newer_runtime(&d));
        std::fs::write(d.join("toolmanifest.vdf"), "\"manifest\"\n{\n  \"require_tool_appid\" \"3810310\"\n}\n").unwrap();
        assert!(super::newer_runtime(&d));
        std::fs::remove_dir_all(&d).unwrap();
    }

    use super::*;

    /// The variables a command sets, by name.
    #[cfg(unix)]
    fn vars(c: &std::process::Command) -> std::collections::BTreeMap<String, String> {
        c.get_envs().filter_map(|(k, v)| Some((k.to_str()?.to_string(), v?.to_str()?.to_string()))).collect()
    }

    #[cfg(unix)]
    fn args(c: &std::process::Command) -> Vec<&str> {
        c.get_args().filter_map(|a| a.to_str()).collect()
    }

    #[cfg(unix)]
    #[test]
    fn a_game_through_umu_run_starts_by_its_linux_path() {
        let data = std::env::temp_dir().join(format!("rl-game-umu-{}", std::process::id()));
        let r = Runner::Umu("/usr/bin/umu-run".into(), Some("/p/GE-Proton11-12".into()));
        let c = std_command(&r, &data, Path::new("/games/My Game/game.exe"));
        assert_eq!(c.get_program(), "/usr/bin/umu-run");
        assert_eq!(args(&c), ["/games/My Game/game.exe"]);
        let names: Vec<String> = vars(&c).into_keys().filter(|k| k != "PROTON_USE_XALIA").collect();
        assert_eq!(names, ["GAMEID", "PROTONPATH", "WINEPREFIX"]);
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_game_through_proton_starts_with_run() {
        let data = std::env::temp_dir().join(format!("rl-game-proton-{}", std::process::id()));
        let r = Runner::Proton("/p/GE-Proton11-12".into(), "/steam".into());
        let c = std_command(&r, &data, Path::new("/games/My Game/game.exe"));
        assert_eq!(c.get_program(), "/p/GE-Proton11-12/proton");
        assert_eq!(args(&c), ["run", "/games/My Game/game.exe"]);
        let names: Vec<String> = vars(&c).into_keys().filter(|k| k != "PROTON_USE_XALIA").collect();
        assert_eq!(names, ["STEAM_COMPAT_CLIENT_INSTALL_PATH", "STEAM_COMPAT_DATA_PATH"]);
        std::fs::remove_dir_all(&data).unwrap();
    }

    /// umu-run gets the setup program the Windows way, and its folder, which it can't tell from
    /// that. The rest is what a game gets.
    #[cfg(unix)]
    #[test]
    fn a_setup_step_through_umu_run_is_named_the_windows_way() {
        let data = std::env::temp_dir().join(format!("rl-setup-umu-{}", std::process::id()));
        let r = Runner::Umu("/usr/bin/umu-run".into(), Some("/p/GE-Proton11-12".into()));
        let exe = Path::new("/games/My Game/setup.exe");
        let c = setup_command(&r, &data, exe);
        assert_eq!(c.get_program(), "/usr/bin/umu-run");
        assert_eq!(args(&c), [r"Z:\games\My Game\setup.exe"]);
        let mut expected = vars(&std_command(&r, &data, exe));
        expected.insert("STEAM_COMPAT_INSTALL_PATH".into(), "/games/My Game".into());
        assert_eq!(vars(&c), expected);
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_setup_step_through_wine_starts_like_a_game() {
        let data = std::env::temp_dir().join(format!("rl-setup-wine-{}", std::process::id()));
        let r = Runner::Wine("/usr/bin/wine".into());
        let exe = Path::new("/games/setup.exe");
        let c = setup_command(&r, &data, exe);
        assert_eq!(args(&c), ["/games/setup.exe"]);
        assert_eq!(vars(&c), vars(&std_command(&r, &data, exe)));
        std::fs::remove_dir_all(&data).unwrap();
    }

    /// GE-Proton on its own is told umu-run started it, which makes it start the program directly.
    #[cfg(unix)]
    #[test]
    fn a_setup_step_through_proton_is_named_the_windows_way() {
        let data = std::env::temp_dir().join(format!("rl-setup-proton-{}", std::process::id()));
        let r = Runner::Proton("/p/GE-Proton11-12".into(), "/steam".into());
        let exe = Path::new("/games/My Game/setup.exe");
        let c = setup_command(&r, &data, exe);
        assert_eq!(c.get_program(), "/p/GE-Proton11-12/proton");
        assert_eq!(args(&c), ["run", r"Z:\games\My Game\setup.exe"]);
        let mut expected = vars(&std_command(&r, &data, exe));
        expected.insert("UMU_ID".into(), "umu-default".into());
        assert_eq!(vars(&c), expected);
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn winetricks_works_on_the_shared_prefix() {
        let base = std::env::temp_dir().join(format!("rl-wt-{}", std::process::id()));
        let proton = base.join("GE-Proton10");
        std::fs::create_dir_all(proton.join("files/bin")).unwrap();
        std::fs::write(proton.join("files/bin/wine"), b"").unwrap();
        let r = Runner::Proton(proton.clone(), base.join("steam"));
        assert_eq!(prefix_dir(&r, &base), base.join("proton/pfx"));
        assert_eq!(prefix_dir(&Runner::Wine(PathBuf::from("/usr/bin/wine")), &base), base.join("proton/wine"));
        // umu-run brings its own Winetricks, on the same prefix the games use.
        if let Ok(c) = winetricks_command(&Runner::Umu(PathBuf::from("/usr/bin/umu-run"), Some(proton.clone())), &base, None) {
            let env: Vec<_> = c.get_envs().filter_map(|(k, v)| Some((k.to_string_lossy().to_string(), v?.to_string_lossy().to_string()))).collect();
            // Compared as paths: Windows writes the separator its own way.
            assert!(env.iter().any(|(k, v)| k.eq_ignore_ascii_case("WINEPREFIX") && Path::new(v) == base.join("proton").join("pfx")));
            assert_eq!(c.get_args().next().map(|a| a.to_string_lossy().to_string()).as_deref(), Some("winetricks"));
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn saves_are_looked_for_where_games_are_played_now() {
        let base = std::env::temp_dir().join(format!("rl-pfx-both-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let (pfx, wine) = (base.join("pfx/drive_c/users/steamuser"), base.join("wine/drive_c/users/player"));
        std::fs::create_dir_all(&pfx).unwrap();
        std::fs::create_dir_all(&wine).unwrap();
        // Played through Proton once, and Wine plays them now.
        assert_eq!(windows_user_in(&base, Some(&Runner::Wine(PathBuf::from("/usr/bin/wine")))), Some(wine));
        assert_eq!(windows_user_in(&base, Some(&Runner::Proton(PathBuf::from("/p"), PathBuf::from("/s")))), Some(pfx));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn a_folder_of_the_prefix_has_its_windows_name() {
        let user = Path::new("/data/proton/pfx/drive_c/users/steamuser");
        assert_eq!(windows_path(&user.join("Documents"), user), r"C:\users\steamuser\Documents");
        assert_eq!(windows_path(Path::new("/games/x"), user), r"Z:\games\x");
    }

    #[test]
    fn a_game_in_another_wine_prefix_isnt_on_this_ones_c_drive() {
        let user = Path::new("/data/proton/pfx/drive_c/users/steamuser");
        assert_eq!(windows_path(Path::new("/home/deck/.wine/drive_c/Games/x"), user), r"Z:\home\deck\.wine\drive_c\Games\x");
    }

    #[test]
    fn a_folder_named_drive_c_around_the_launcher_isnt_the_prefixs() {
        let user = Path::new("/mnt/drive_c/Launcher/data/proton/pfx/drive_c/users/steamuser");
        assert_eq!(windows_path(&user.join("Documents"), user), r"C:\users\steamuser\Documents");
    }

    /// A folder of the player's own with a translated name, and Wine's user folder beside it.
    fn wine_user(name: &str) -> (PathBuf, PathBuf) {
        let d = std::env::temp_dir().join(format!("rl-wine-docs-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Dokumente")).unwrap();
        (d.join("Dokumente"), d.join("wine/drive_c/users/player"))
    }

    #[test]
    fn documents_of_a_new_wine_prefix_are_the_players_own() {
        let (own, user) = wine_user("new");
        assert_eq!(documents_in(&user, Some(own.clone())), own);
    }

    #[test]
    fn documents_of_a_wine_prefix_that_has_them_are_the_prefixs() {
        let (own, user) = wine_user("made");
        std::fs::create_dir_all(user.join("Documents")).unwrap();
        assert_eq!(documents_in(&user, Some(own)), user.join("Documents"));
    }

    #[test]
    fn documents_of_a_new_wine_prefix_are_its_own_when_the_player_has_none() {
        let (own, user) = wine_user("none");
        std::fs::remove_dir(&own).unwrap();
        assert_eq!(documents_in(&user, Some(own)), user.join("Documents"));
    }

    #[test]
    fn documents_of_a_new_proton_prefix_are_the_prefixs() {
        let (own, _) = wine_user("proton");
        let user = own.with_file_name("pfx").join("drive_c/users/steamuser");
        assert_eq!(documents_in(&user, Some(own)), user.join("Documents"));
    }

    #[test]
    fn a_windows_name_is_found_on_this_pc() {
        let user = Path::new("/data/proton/pfx/drive_c/users/steamuser");
        assert_eq!(on_this_pc(r"C:\users\steamuser\a.ini", user), Path::new("/data/proton/pfx/drive_c/users/steamuser/a.ini"));
        assert_eq!(on_this_pc(r"Z:\games\a.ini", user), Path::new("/games/a.ini"));
        assert_eq!(on_this_pc("/games/a.ini", user), Path::new("/games/a.ini"));
    }

    #[test]
    fn finds_the_windows_user_folder() {
        let base = std::env::temp_dir().join(format!("rl-pfx-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let proton = Runner::Proton(PathBuf::from("/p"), PathBuf::from("/s"));
        // Nothing played yet: where Proton will make it.
        assert_eq!(windows_user_in(&base, Some(&proton)), Some(base.join("pfx/drive_c/users/steamuser")));
        // No Proton or Wine yet either: the same place on Linux, never Linux's own folders.
        let later = cfg!(target_os = "linux").then(|| base.join("pfx/drive_c/users/steamuser"));
        assert_eq!(windows_user_in(&base, None), later);
        std::fs::create_dir_all(base.join("pfx/drive_c/users/steamuser")).unwrap();
        assert_eq!(windows_user_in(&base, None), Some(base.join("pfx/drive_c/users/steamuser")));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn an_arm_proton_under_a_normal_name_is_skipped() {
        let d = std::env::temp_dir().join("rl-ge-arch");
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("files/bin")).unwrap();
        let mut elf = vec![0u8; 64];
        elf[..4].copy_from_slice(b"\x7fELF");
        elf[18] = 0xB7;
        std::fs::write(d.join("files/bin/wineserver"), &elf).unwrap();
        assert_eq!(super::elf_arch(&d.join("files/bin/wineserver")), Some("arm64"));
        if crate::assets::arch_now() != "arm64" {
            assert!(super::other_arch(&d, "ge-proton11-12"));
        }
        elf[18] = 0x3E;
        std::fs::write(d.join("files/bin/wineserver"), &elf).unwrap();
        if crate::assets::arch_now() != "arm64" {
            assert!(!super::other_arch(&d, "ge-proton11-12"));
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn newest_proton_first() {
        let mut v = vec!["Proton 8.0", "Proton - Experimental", "GE-Proton9-20", "Proton 9.0 (Beta)", "GE-Proton10-4"];
        v.sort_by(|a, b| rank(b).cmp(&rank(a)));
        assert_eq!(v, vec!["GE-Proton10-4", "GE-Proton9-20", "Proton - Experimental", "Proton 9.0 (Beta)", "Proton 8.0"]);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn direct_proton_stages_isolated_steam_sdl_links() {
        let root = std::env::temp_dir().join(format!("rl-steam-sdl-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let steam = root.join("steam");
        let data = root.join("data");
        let old64 = steam.join("steamrt64/pv-runtime/steam-runtime-steamrt/steamrt3c_platform_20260824/files/lib/x86_64-linux-gnu");
        let new64 = steam.join("steamrt64/pv-runtime/steam-runtime-steamrt/steamrt3c_platform_20261110/files/lib/x86_64-linux-gnu");
        let new32 = steam.join("steamrt64/pv-runtime/steam-runtime-steamrt/steamrt3c_platform_20261110/files/lib/i386-linux-gnu");
        let tmp_var = steam.join("steamrt64/pv-runtime/steam-runtime-steamrt/var/tmp-X/usr/lib/x86_64-linux-gnu");
        for d in [&old64, &new64, &new32, &tmp_var] {
            std::fs::create_dir_all(d).unwrap();
        }
        std::fs::write(old64.join("libSDL2-2.0.so.0.3200.50"), b"").unwrap();
        std::fs::write(tmp_var.join("libSDL2-2.0.so.0"), b"").unwrap();
        std::fs::write(tmp_var.join("libSDL3.so.0"), b"").unwrap();
        let sdl2_64 = new64.join("libSDL2-2.0.so.0.3200.74");
        let sdl3_64 = new64.join("libSDL3.so.0.4.18");
        let sdl2_32 = new32.join("libSDL2-2.0.so.0.3200.74");
        let sdl3_32 = new32.join("libSDL3.so.0.4.18");
        for f in [&sdl2_64, &sdl3_64, &sdl2_32, &sdl3_32, &new64.join("libpulse.so.0")] {
            std::fs::write(f, b"").unwrap();
        }

        let r = Runner::Proton(PathBuf::from("/p/GE-Proton11-20"), steam.clone());
        let c = std_command(&r, &data, Path::new("/games/game.exe"));
        let env = vars(&c);
        let ld = env.get("LD_LIBRARY_PATH").expect("direct Proton should set LD_LIBRARY_PATH");
        let parts: Vec<PathBuf> = std::env::split_paths(ld).collect();
        let staged64 = data.join("proton/sdl-libs/x86_64");
        let staged32 = data.join("proton/sdl-libs/i386");
        assert_eq!(&parts[..2], &[staged64.clone(), staged32.clone()]);
        assert_eq!(std::fs::read_link(staged64.join("libSDL2-2.0.so.0")).unwrap(), sdl2_64);
        assert_eq!(std::fs::read_link(staged64.join("libSDL3.so.0")).unwrap(), sdl3_64);
        assert_eq!(std::fs::read_link(staged32.join("libSDL2-2.0.so.0")).unwrap(), sdl2_32);
        assert_eq!(std::fs::read_link(staged32.join("libSDL3.so.0")).unwrap(), sdl3_32);
        // Other Steam runtime libraries stay out of LD_LIBRARY_PATH.
        assert!(!staged64.join("libpulse.so.0").exists());

        let joined = prepend_ld_path(Some(format!(":/host/lib:{}", staged64.display()).into()), vec![staged64.clone()]).unwrap();
        assert_eq!(std::env::split_paths(&joined).collect::<Vec<_>>(), vec![staged64, PathBuf::from("/host/lib")]);
        // A staged path containing a colon cannot be joined on Unix: fail cleanly instead of blanking LD_LIBRARY_PATH.
        assert!(prepend_ld_path(Some("/host/lib".into()), vec![PathBuf::from("/games/Launcher:Portable/sdl-libs")]).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn steam_linux_runtime_app_prefers_newer_runtime_and_clears_stale_sdl3_link() {
        let root = std::env::temp_dir().join(format!("rl-steam-slr-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let steam = root.join("steam");
        let base = root.join("proton");
        let soldier64 = steam.join("steamapps/common/SteamLinuxRuntime_soldier/soldier_platform_0.2024/files/lib/x86_64-linux-gnu");
        let sniper64 = steam.join("steamapps/common/SteamLinuxRuntime_sniper/sniper_platform_0.2025/files/lib/x86_64-linux-gnu");
        std::fs::create_dir_all(&soldier64).unwrap();
        std::fs::create_dir_all(&sniper64).unwrap();
        std::fs::write(soldier64.join("libSDL2-2.0.so.0.2800.0"), b"").unwrap();
        let sniper_sdl2 = sniper64.join("libSDL2-2.0.so.0.3000.10");
        std::fs::write(&sniper_sdl2, b"").unwrap();
        let staged64 = base.join("sdl-libs/x86_64");
        std::fs::create_dir_all(&staged64).unwrap();
        std::os::unix::fs::symlink("/old/libSDL3.so.0", staged64.join("libSDL3.so.0")).unwrap();

        // Sniper (3.0) wins over soldier (2.0), even though "soldier" sorts after "sniper".
        let staged = stage_steam_sdl(&base, &steam);
        assert_eq!(staged, vec![staged64.clone()]);
        assert_eq!(std::fs::read_link(staged64.join("libSDL2-2.0.so.0")).unwrap(), sniper_sdl2);
        assert!(std::fs::symlink_metadata(staged64.join("libSDL3.so.0")).is_err());

        // Steam Linux Runtime 4 wins over sniper (3.0).
        let rt4_64 = steam.join("steamapps/common/SteamLinuxRuntime_4/steamrt4_platform_4.0/files/lib/x86_64-linux-gnu");
        std::fs::create_dir_all(&rt4_64).unwrap();
        let rt4_sdl2 = rt4_64.join("libSDL2-2.0.so.0.3200.74");
        let rt4_sdl3 = rt4_64.join("libSDL3.so.0.4.18");
        std::fs::write(&rt4_sdl2, b"").unwrap();
        std::fs::write(&rt4_sdl3, b"").unwrap();

        let staged = stage_steam_sdl(&base, &steam);
        assert_eq!(staged, vec![staged64.clone()]);
        assert_eq!(std::fs::read_link(staged64.join("libSDL2-2.0.so.0")).unwrap(), rt4_sdl2);
        assert_eq!(std::fs::read_link(staged64.join("libSDL3.so.0")).unwrap(), rt4_sdl3);
        let _ = std::fs::remove_dir_all(&root);
    }
}
