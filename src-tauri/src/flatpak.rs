//! Builds released as a Flatpak bundle (a `.flatpak` file): Linux can't run the file itself, so
//! Play installs it for this user and starts it through Flatpak. The version it starts is the one
//! whose bundle is in the game's folder: after an update, or going back to an older version, Play
//! puts that one in first. Also what the launcher itself running as a Flatpak changes.

use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Stdio;

/// What a bundle file says it holds.
pub struct Bundle {
    pub file: PathBuf,
    /// The app (`io.github.example.Game`).
    pub id: String,
    /// The app with its processor and branch (`io.github.example.Game/x86_64/stable`): two branches
    /// of an app can be installed side by side, and this names one.
    pub name: String,
    /// Its version, as `flatpak info --show-commit` gives an installed one's. None: it can't be read.
    pub version: Option<String>,
}

impl Bundle {
    pub fn read(file: &Path) -> Option<Bundle> {
        let mut f = File::open(file).ok()?;
        let mut head = vec![];
        f.by_ref().take(1 << 20).read_to_end(&mut head).ok()?;
        let (id, name) = ref_in(&head)?;
        Some(Bundle { file: file.to_path_buf(), id, name, version: version_in(&mut f) })
    }
}

/// The app a bundle holds, from its ref (`app/<id>/<arch>/<branch>`), which it keeps near its start.
fn ref_in(bytes: &[u8]) -> Option<(String, String)> {
    let text = String::from_utf8_lossy(bytes);
    let re = regex_lite::Regex::new(r"app/(([A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+){2,})/(?:x86_64|aarch64|i386|arm)/[A-Za-z0-9_.-]+)").ok()?;
    re.captures(&text).map(|c| (c[2].to_string(), c[1].to_string()))
}

/// The version a bundle holds. A bundle is an OSTree static delta, one GVariant:
/// `(a{sv} t ay ay (a{sv}aya(say)sstayay) ay a(uayttay) a(yaytt))`: notes about it, the time, the
/// version it builds on (none), the version it holds, that version's commit, and the files. A
/// GVariant tuple ends in a table of where its parts end, the last part first: one number for each
/// part without a fixed size but the last (six here), as wide as the whole file's size needs.
/// A version is the SHA-256 of its commit, which is in the file too: anything else read by mistake
/// doesn't match, and is None.
fn version_in(f: &mut File) -> Option<String> {
    const TABLE: u64 = 6;
    const LARGEST_COMMIT: u64 = 16 << 20;
    let size = f.metadata().ok()?.len();
    let width = match size {
        0..=0xff => 1,
        0x100..=0xffff => 2,
        0x1_0000..=0xffff_ffff => 4,
        _ => 8,
    };
    let table = read_at(f, size.checked_sub(TABLE * width)?, TABLE * width)?;
    let ends: Vec<u64> = table.rchunks(width as usize).map(|n| n.iter().rev().fold(0, |sum, b| sum << 8 | u64::from(*b))).collect();
    let (builds_on, version, commit) = (ends[1], ends[2], ends[3]);
    if version.checked_sub(builds_on)? != 32 {
        return None;
    }
    let named = read_at(f, builds_on, 32)?;
    let commit_at = version.checked_next_multiple_of(8)?;
    let length = commit.checked_sub(commit_at).filter(|n| *n <= LARGEST_COMMIT)?;
    let is_its_commit = Sha256::digest(read_at(f, commit_at, length)?)[..] == named[..];
    is_its_commit.then(|| hex::encode(named))
}

fn read_at(f: &mut File, at: u64, length: u64) -> Option<Vec<u8>> {
    let mut bytes = vec![0; length as usize];
    f.seek(SeekFrom::Start(at)).ok()?;
    f.read_exact(&mut bytes).ok()?;
    Some(bytes)
}

/// The launcher itself runs as a Flatpak (built from packaging/flatpak). Its sandbox has no `flatpak` of its own:
/// the PC's is reached through `flatpak-spawn --host`.
pub fn sandboxed() -> bool {
    cfg!(target_os = "linux") && (std::env::var_os("FLATPAK_ID").is_some() || Path::new("/.flatpak-info").exists())
}

/// GTK names the windows after the binary (`recomplauncher`), which matches no desktop file in
/// the Flatpak: X11 desktops and Wayland ones that don't ask Flatpak (Sway, Hyprland) then show a
/// generic icon. Named after the Flatpak's ID, they match its desktop file everywhere.
#[cfg(target_os = "linux")]
pub fn name_windows_after_app() {
    let Ok(id) = std::env::var("FLATPAK_ID") else {
        return;
    };
    webkit2gtk::glib::set_prgname(Some(&id));
}

/// Earlier versions of the Flatpak kept AppImages unpacked for Play in its cache, and let them
/// unpack themselves there. Every game plays from its own plain folder now, so that's all
/// leftovers: removed once, at start.
pub fn forget_old_unpacked() {
    if !sandboxed() {
        return;
    }
    let Some(old) = dirs::cache_dir().map(|d| d.join("appimage-run")) else { return };
    if old.is_dir() && std::fs::remove_dir_all(&old).is_ok() {
        crate::trail::note("Flatpak: removed the AppImages earlier versions kept unpacked in the cache");
    }
}

fn on_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(name)).find(|p| p.is_file())
}

/// The sandbox may talk to the PC's Flatpak (`flatpak override --user --talk-name=org.freedesktop.Flatpak <app>`):
/// the session bus rules in /.flatpak-info say so.
fn may_use_host_flatpak() -> bool {
    talks_to_flatpak(&std::fs::read_to_string("/.flatpak-info").unwrap_or_default())
}

fn talks_to_flatpak(info: &str) -> bool {
    let mut in_policy = false;
    for line in info.lines().map(str::trim) {
        if line.starts_with('[') {
            in_policy = line == "[Session Bus Policy]";
        } else if in_policy {
            if let Some(level) = line.strip_prefix("org.freedesktop.Flatpak=") {
                return matches!(level.trim(), "talk" | "own");
            }
        }
    }
    false
}

/// In the sandbox, and the PC's Flatpak is out of reach until the player allows it.
pub fn host_flatpak_blocked() -> bool {
    sandboxed() && !may_use_host_flatpak()
}

/// The PC's `flatpak`: the program that runs it, and what goes before its arguments.
pub struct Flatpak {
    program: PathBuf,
    before: Vec<String>,
}

/// Why a bundle didn't go in.
pub struct NotInstalled {
    /// What Flatpak said last.
    pub said: String,
    /// Another version is installed, and still is.
    pub had_one: bool,
}

impl Flatpak {
    /// None: Flatpak isn't on this PC, or out of the launcher's reach.
    pub fn here() -> Option<Flatpak> {
        if sandboxed() {
            let spawn = on_path("flatpak-spawn").filter(|_| may_use_host_flatpak())?;
            return Some(Flatpak { program: spawn, before: vec!["--host".into(), "flatpak".into()] });
        }
        Some(Flatpak { program: on_path("flatpak")?, before: vec![] })
    }

    fn cmd(&self) -> std::process::Command {
        let mut c = std::process::Command::new(&self.program);
        c.args(&self.before);
        crate::sysenv::clean_std(&mut c);
        c
    }

    /// What it answers to a question, None when it has no answer.
    fn answer(&self, args: &[&str]) -> Option<String> {
        let out = self.cmd().args(args).stderr(Stdio::null()).output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    /// The version of an app it would start: this user's own, else the one for the whole system.
    fn version(&self, name: &str) -> Option<String> {
        self.answer(&["info", "--show-commit", name])
    }

    /// Makes the bundle's version the one that starts. Nothing to do, and no network asked, when it
    /// is already. `installing` is told when it isn't, with whether another version is there.
    ///
    /// A bundle that didn't take the installed one's place isn't tried again at every Play: `left`
    /// keeps which one it was (see left_note), and what's installed starts, as for a bundle whose
    /// version can't be read.
    pub fn ready(&self, b: &Bundle, left: &Path, installing: impl Fn(bool)) -> Result<(), NotInstalled> {
        let has = self.version(&b.name);
        if has.is_some() && (b.version.is_none() || b.version == has || self.was_left(b, left)) {
            return Ok(());
        }
        let had_one = has.is_some() || !self.branches(&b.id).is_empty();
        installing(had_one);
        if let Err(said) = self.install(&b.file) {
            if !self.refused(&b.name, &said) {
                return Err(NotInstalled { said: said.chars().take(200).collect(), had_one });
            }
            crate::trail::note(format!("Flatpak: {} came from a remote whose signature Flatpak checks, so the bundle can't replace it ({said}); the installed one starts", b.name));
        }
        if self.version(&b.name) == b.version {
            let _ = std::fs::remove_file(left);
            return Ok(());
        }
        if let Some(note) = self.left_note(b) {
            let _ = left.parent().map(std::fs::create_dir_all);
            let _ = std::fs::write(left, note);
        }
        Ok(())
    }

    /// The version of a bundle that was left out, and of this user's own copy that stayed (empty:
    /// none). When either is another one, or the copy is gone, the bundle is tried again.
    fn left_note(&self, b: &Bundle) -> Option<String> {
        let stayed = self.answer(&["info", "--user", "--show-commit", &b.name]).unwrap_or_default();
        b.version.as_ref().map(|left_out| format!("{left_out}\n{stayed}"))
    }

    fn was_left(&self, b: &Bundle, left: &Path) -> bool {
        std::fs::read_to_string(left).is_ok_and(|note| self.left_note(b) == Some(note))
    }

    /// Installs the bundle for this user, over another version of it, with what it needs from its
    /// usual place (Flathub, for most). The app's data stays. What Flatpak said last when it didn't:
    /// what was installed before is still there then.
    fn install(&self, bundle: &Path) -> Result<(), String> {
        let out = self.cmd().args(["install", "--user", "--noninteractive", "-y", "--bundle"]).arg(bundle).output().map_err(|e| e.to_string())?;
        if out.status.success() {
            return Ok(());
        }
        let stderr = String::from_utf8_lossy(&out.stderr);
        let last = stderr.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
        let said = last.trim_start_matches("error: ").trim_start_matches("Error: ");
        Err(if said.is_empty() { format!("it stopped with code {}", out.status.code().unwrap_or(-1)) } else { said.to_string() })
    }

    /// The bundle can't replace the app because the player installed that from a remote whose
    /// signature Flatpak checks (Flathub, say): Flatpak then takes other versions of it from there
    /// only. Any other failure there is one like everywhere else. Its words for this one are never
    /// translated. The remote it makes for a bundle isn't on its list.
    fn refused(&self, name: &str, said: &str) -> bool {
        if !said.contains("GPG") {
            return false;
        }
        let Some(origin) = self.answer(&["info", "--user", "--show-origin", name]) else { return false };
        let remotes = self.answer(&["remotes", "--user", "--columns=name,options"]).unwrap_or_default();
        remotes.lines().map(|l| l.split_once('\t').unwrap_or((l, ""))).any(|(remote, options)| remote == origin && !options.contains("no-gpg-verify"))
    }

    /// This user's installed branches of an app, each by its full name.
    fn branches(&self, id: &str) -> Vec<String> {
        let all = self.answer(&["list", "--user", "--app", "--columns=ref"]).unwrap_or_default();
        all.lines().map(str::trim).filter(|name| name.split('/').next() == Some(id)).map(str::to_string).collect()
    }

    /// Starts it. Flatpak stays open until the game closes, so its exit code is the game's.
    pub fn run(&self, b: &Bundle) -> tokio::process::Command {
        let mut c = tokio::process::Command::new(&self.program);
        c.args(&self.before).arg("run").arg(&b.name);
        c
    }

    /// Taken off again with the game. Each branch by its own name: Flatpak refuses the app's when
    /// there are two (a release can move to another branch).
    pub fn remove(&self, id: &str) {
        for name in self.branches(id) {
            let _ = self.cmd().args(["uninstall", "--user", "--noninteractive", "-y", &name]).stdout(Stdio::null()).stderr(Stdio::null()).status();
        }
    }
}

pub fn is_bundle(file: &Path) -> bool {
    file.extension().is_some_and(|x| x.eq_ignore_ascii_case("flatpak"))
}

/// The bundle files right in a folder.
pub fn bundles_in(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| is_bundle(p)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_flatpak_permission() {
        let info = "[Application]
name=a.b.C

[Session Bus Policy]
org.freedesktop.Flatpak=talk
org.kde.StatusNotifierWatcher=talk
";
        assert!(talks_to_flatpak(info));
        assert!(!talks_to_flatpak("[Session Bus Policy]
org.kde.StatusNotifierWatcher=talk
"));
        assert!(!talks_to_flatpak("[Session Bus Policy]
org.freedesktop.Flatpak=none
"));
        // Only the session bus rules count.
        assert!(!talks_to_flatpak("[System Bus Policy]
org.freedesktop.Flatpak=talk
"));
        assert!(!talks_to_flatpak(""));
    }

    #[test]
    fn the_app_in_a_bundle() {
        let mut b = b"\x00\x01flatpak\x00metadata\x00".to_vec();
        b.extend_from_slice(b"\x00\x00ref\x00app/io.github.hedge_dev.unleashedrecomp/x86_64/stable\x00\x00runtime=org.freedesktop.Platform/x86_64/24.08");
        let (id, name) = ref_in(&b).unwrap();
        assert_eq!(id, "io.github.hedge_dev.unleashedrecomp");
        assert_eq!(name, "io.github.hedge_dev.unleashedrecomp/x86_64/stable");
        assert_eq!(ref_in(b"runtime/org.freedesktop.Platform/x86_64/24.08"), None);
        assert_eq!(ref_in(b"app/notanid/x86_64/stable"), None);
    }

    const APP: &str = "io.example.Harbor/x86_64/stable";

    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("rl-flatpak-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// The version of a bundle that holds `commit`.
    fn version_of(commit: &str) -> String {
        hex::encode(Sha256::digest(commit))
    }

    /// A bundle as Flatpak writes one (see version_in), with `files` bytes of files.
    fn bundle_bytes(commit: &str, files: usize) -> Vec<u8> {
        let mut b = format!("flatpak\0ref\0app/{APP}\0").into_bytes();
        let mut ends = vec![b.len()];
        let next_eight = |b: &mut Vec<u8>| b.resize(b.len().next_multiple_of(8), 0);
        next_eight(&mut b);
        b.extend([7; 8]);
        ends.push(b.len());
        b.extend(Sha256::digest(commit));
        ends.push(b.len());
        next_eight(&mut b);
        b.extend(commit.as_bytes());
        ends.push(b.len());
        ends.push(b.len());
        b.resize(b.len() + files, 1);
        ends.push(b.len());
        let width = [1, 2, 4].into_iter().find(|w| b.len() + 6 * w < 1 << (8 * w)).unwrap();
        for end in ends.iter().rev() {
            b.extend(&end.to_le_bytes()[..width]);
        }
        b
    }

    fn bundle(d: &Path, commit: &str) -> Bundle {
        let file = d.join("harbor.flatpak");
        std::fs::write(&file, bundle_bytes(commit, 400)).unwrap();
        Bundle::read(&file).unwrap()
    }

    #[test]
    fn a_bundles_version_is_read_whatever_its_size() {
        let d = folder("sizes");
        for files in [0, 400, 70_000] {
            std::fs::write(d.join("b.flatpak"), bundle_bytes("version 1", files)).unwrap();
            let b = Bundle::read(&d.join("b.flatpak")).unwrap();
            assert_eq!(b.version, Some(version_of("version 1")), "{files}");
        }
    }

    #[test]
    fn a_version_that_isnt_its_commits_isnt_believed() {
        let d = folder("wrong");
        let mut bytes = bundle_bytes("version 1", 400);
        let at = bytes.windows(9).position(|w| w == b"version 1").unwrap();
        bytes[at] = b'V';
        std::fs::write(d.join("b.flatpak"), bytes).unwrap();
        assert_eq!(Bundle::read(&d.join("b.flatpak")).unwrap().version, None);
    }

    #[test]
    fn a_bundle_cut_short_has_no_version() {
        let d = folder("cut");
        let bytes = bundle_bytes("version 1", 400);
        std::fs::write(d.join("b.flatpak"), &bytes[..bytes.len() - 100]).unwrap();
        assert_eq!(Bundle::read(&d.join("b.flatpak")).unwrap().version, None);
    }

    /// What Flatpak 1.18 says when a bundle would replace an app from a remote whose signature it checks.
    #[cfg(unix)]
    const REFUSED: &str = "Error: Failed to install bundle io.example.Harbor: GPG verification enabled, but no signatures found (use gpg-verify=false in remote config to disable)";

    /// A stand-in for the PC's `flatpak`. It writes down what it's asked in `calls`; `user` is the
    /// version installed for this user, `system` the one for the whole system, `gives` what an
    /// install puts in (no such file: it fails, saying what `says` holds).
    #[cfg(unix)]
    const STAND_IN: &str = r#"
cd "$(dirname "$0")"
echo "$*" >> calls
case "$1 $2" in
  "info --show-commit") cat user 2>/dev/null || cat system 2>/dev/null ;;
  "info --user") case "$3" in --show-origin) [ -f user ] && cat origin ;; *) cat user 2>/dev/null ;; esac ;;
  "remotes --user") printf 'shop\t\nopen-shop\tno-gpg-verify\n' ;;
  "list --user") cat branches 2>/dev/null; true ;;
  "install --user") if [ -f gives ]; then cp gives user; else cat says >&2; exit 1; fi ;;
esac
"#;

    #[cfg(unix)]
    struct StandIn(PathBuf);

    #[cfg(unix)]
    impl StandIn {
        fn new(name: &str) -> StandIn {
            let d = folder(name);
            std::fs::write(d.join("flatpak.sh"), STAND_IN).unwrap();
            let s = StandIn(d);
            s.set("origin", "harbor-origin");
            s.set("says", "error: no network");
            s
        }

        fn set(&self, file: &str, text: &str) {
            std::fs::write(self.0.join(file), text).unwrap();
        }

        /// Play up to the start: what the player is told, and how it ended.
        fn play(&self, b: &Bundle) -> (Vec<bool>, Result<(), NotInstalled>) {
            let told = std::cell::RefCell::new(vec![]);
            let pc = Flatpak { program: "sh".into(), before: vec![self.0.join("flatpak.sh").display().to_string()] };
            let end = pc.ready(b, &self.0.join("left/harbor"), |had_one| told.borrow_mut().push(had_one));
            (told.into_inner(), end)
        }

        fn installs(&self) -> usize {
            let calls = std::fs::read_to_string(self.0.join("calls")).unwrap_or_default();
            calls.lines().filter(|l| l.starts_with("install ")).count()
        }

        fn remove(&self) -> String {
            Flatpak { program: "sh".into(), before: vec![self.0.join("flatpak.sh").display().to_string()] }.remove("io.example.Harbor");
            std::fs::read_to_string(self.0.join("calls")).unwrap()
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_first_play_installs_the_bundle() {
        let pc = StandIn::new("first");
        pc.set("gives", &version_of("version 1"));
        let (told, end) = pc.play(&bundle(&pc.0, "version 1"));
        assert!(end.is_ok());
        assert_eq!((told, pc.installs()), (vec![false], 1));
    }

    #[cfg(unix)]
    #[test]
    fn the_same_version_only_asks_which_one_is_installed() {
        let pc = StandIn::new("same");
        pc.set("user", &version_of("version 1"));
        let (told, end) = pc.play(&bundle(&pc.0, "version 1"));
        assert!(end.is_ok() && told.is_empty());
        let calls = std::fs::read_to_string(pc.0.join("calls")).unwrap();
        assert_eq!(calls, format!("info --show-commit {APP}\n"));
    }

    #[cfg(unix)]
    #[test]
    fn another_version_in_the_folder_is_installed_once() {
        let pc = StandIn::new("update");
        pc.set("user", &version_of("version 1"));
        pc.set("gives", &version_of("version 2"));
        let b = bundle(&pc.0, "version 2");
        assert_eq!(pc.play(&b).0, vec![true]);
        assert!(pc.play(&b).0.is_empty());
        assert_eq!(pc.installs(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_install_stops_play_and_is_tried_again_next_time() {
        let pc = StandIn::new("failed");
        pc.set("user", &version_of("version 1"));
        let b = bundle(&pc.0, "version 2");
        let e = pc.play(&b).1.unwrap_err();
        assert_eq!((e.said.as_str(), e.had_one), ("no network", true));
        assert!(pc.play(&b).1.is_err());
        assert_eq!(pc.installs(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_first_install_has_no_version_from_before() {
        let pc = StandIn::new("failed-first");
        let e = pc.play(&bundle(&pc.0, "version 1")).1.unwrap_err();
        assert!(!e.had_one);
    }

    #[cfg(unix)]
    #[test]
    fn an_old_system_wide_one_gets_the_folders_version_beside_it() {
        let pc = StandIn::new("system");
        pc.set("system", &version_of("version 1"));
        pc.set("gives", &version_of("version 2"));
        assert!(pc.play(&bundle(&pc.0, "version 2")).1.is_ok());
        assert_eq!(pc.installs(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn one_from_a_signed_remote_starts_as_it_is_and_isnt_tried_again() {
        let pc = StandIn::new("shop");
        pc.set("user", &version_of("version 1"));
        pc.set("origin", "shop");
        pc.set("says", REFUSED);
        let b = bundle(&pc.0, "version 2");
        assert!(pc.play(&b).1.is_ok());
        assert!(pc.play(&b).1.is_ok());
        assert_eq!(pc.installs(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_failure_with_an_unsigned_remote_still_stops_play() {
        let pc = StandIn::new("open-shop");
        pc.set("user", &version_of("version 1"));
        pc.set("origin", "open-shop");
        assert!(pc.play(&bundle(&pc.0, "version 2")).1.is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_version_the_install_doesnt_lead_to_isnt_installed_at_every_play() {
        let pc = StandIn::new("odd");
        pc.set("user", &version_of("version 1"));
        pc.set("gives", &version_of("something else"));
        let b = bundle(&pc.0, "version 2");
        assert!(pc.play(&b).1.is_ok());
        assert!(pc.play(&b).1.is_ok());
        assert_eq!(pc.installs(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_version_left_out_goes_in_once_nothing_is_installed() {
        let pc = StandIn::new("odd-gone");
        pc.set("user", &version_of("version 1"));
        pc.set("origin", "shop");
        pc.set("says", REFUSED);
        let b = bundle(&pc.0, "version 2");
        assert!(pc.play(&b).1.is_ok());
        std::fs::remove_file(pc.0.join("user")).unwrap();
        pc.set("gives", &version_of("version 2"));
        assert!(pc.play(&b).1.is_ok());
        assert!(!pc.0.join("left/harbor").exists());
    }

    #[cfg(unix)]
    #[test]
    fn another_failure_with_a_signed_remote_stops_play_and_is_tried_again() {
        let pc = StandIn::new("shop-offline");
        pc.set("user", &version_of("version 1"));
        pc.set("origin", "shop");
        let b = bundle(&pc.0, "version 2");
        assert!(pc.play(&b).1.is_err());
        assert!(pc.play(&b).1.is_err());
        assert_eq!(pc.installs(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn a_version_left_out_goes_in_once_only_the_system_wide_one_is_left() {
        let pc = StandIn::new("system-left");
        pc.set("system", &version_of("version 1"));
        pc.set("user", &version_of("version 1"));
        pc.set("origin", "shop");
        pc.set("says", REFUSED);
        let b = bundle(&pc.0, "version 2");
        assert!(pc.play(&b).1.is_ok());
        std::fs::remove_file(pc.0.join("user")).unwrap();
        pc.set("gives", &version_of("version 2"));
        assert!(pc.play(&b).1.is_ok());
        assert_eq!(pc.installs(), 2);
    }

    #[cfg(unix)]
    #[test]
    fn a_bundle_without_a_readable_version_is_installed_only_when_there_is_none() {
        let pc = StandIn::new("unread");
        pc.set("gives", &version_of("version 1"));
        let b = Bundle { version: None, ..bundle(&pc.0, "version 1") };
        assert!(pc.play(&b).1.is_ok());
        assert!(pc.play(&b).1.is_ok());
        assert_eq!(pc.installs(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn every_branch_of_the_app_is_taken_off_with_the_game() {
        let pc = StandIn::new("remove");
        pc.set("branches", "io.example.Harbor/x86_64/stable\nio.example.Harbor/x86_64/beta\nio.example.HarborTools/x86_64/stable\n");
        let calls = pc.remove();
        assert!(calls.contains("-y io.example.Harbor/x86_64/stable\n") && calls.contains("-y io.example.Harbor/x86_64/beta\n"));
        assert!(!calls.contains("HarborTools"));
    }
}
